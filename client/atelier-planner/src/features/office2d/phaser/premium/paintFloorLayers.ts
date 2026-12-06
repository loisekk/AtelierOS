/** ── 5-Layer Pixel-Art Floor Rendering System ─────────────────────────────
 *  Renders all AtelierOS flooring across 5 independently managed layers
 *  on a crisp 16×16 logical pixel-per-world-unit buffer, then scales with
 *  nearest-neighbor filtering (`imageSmoothingEnabled = false`) to match
 *  PLAN_PPU:
 *
 *    Layer 01 — Base material (room, corridor, dais, mat, vestibule fills)
 *    Layer 02 — Structural tile construction (non-repeating modular 16×16
 *               planks, stone pavers, woven carpet, walnut parquet)
 *    Layer 03 — Surface variations (wood grain, knots, stone speckles,
 *               Brain Core rings, Reception Atelier emblem, AI Club accents)
 *    Layer 04 — Floor transitions (perimeter trim, corner miters, chamfer
 *               edges, inset frames, dais rim, doorway threshold sills)
 *    Layer 05 — Surface shading (subtle contact ambient edge shading without
 *               duplicating Problem 01 architectural drop shadows) */

import { P2 } from './palette';
import {
  BOUNDS_2D,
  CHAMFER_SE_2D,
  CHAMFER_SW_2D,
  RECEPTION_ARCH_2D,
  ROTUNDA_2D,
  computePlanGeometry,
  receptionArchZAtX,
} from './planGeometry';
import type { RoomZone } from './planGeometry';
import {
  FLOOR_MATERIALS,
  LOGICAL_FLOOR_PPU,
  getRoomFloorMaterial,
} from './floorMaterials';
import type { FloorInsetOverlaySpec, FloorMaterialDef } from './floorMaterials';
import {
  TILE_PX,
  buildReceptionEmblemTile,
  buildRotundaFloorBuffers,
  floorTileLibrary,
  hashInt,
} from './floorTileLibrary';

export type FloorLayerId =
  | 'floor_layer_01_base'
  | 'floor_layer_02_tiles'
  | 'floor_layer_03_variations'
  | 'floor_layer_04_transitions'
  | 'floor_layer_05_shading';

export interface FloorLayerCanvas {
  id: FloorLayerId;
  label: string;
  depth: number;
  canvas: HTMLCanvasElement;
}

export interface WorldRect {
  minX: number;
  minZ: number;
  w: number;
  h: number;
}

/** Traces the exact v1 chamfered building floor interior polygon in logical pixel space */
function traceChamferedBuildingPath(ctx: CanvasRenderingContext2D, ppu: number): void {
  const {
    minX, minXUpper, westJogZ, maxX, maxXUpper, eastJogZ,
    minZ, nwStepX, neStepX, northStepDrop, southWingWallZ,
  } = BOUNDS_2D;
  ctx.beginPath();
  ctx.moveTo(minXUpper * ppu, (minZ + northStepDrop) * ppu);
  ctx.lineTo(nwStepX * ppu, (minZ + northStepDrop) * ppu);
  ctx.lineTo(nwStepX * ppu, minZ * ppu);
  ctx.lineTo(neStepX * ppu, minZ * ppu);
  ctx.lineTo(neStepX * ppu, (minZ + northStepDrop) * ppu);
  ctx.lineTo(maxXUpper * ppu, (minZ + northStepDrop) * ppu);
  ctx.lineTo(maxXUpper * ppu, eastJogZ * ppu);
  ctx.lineTo(maxX * ppu, eastJogZ * ppu);
  ctx.lineTo(maxX * ppu, CHAMFER_SE_2D.z1 * ppu);
  ctx.lineTo(CHAMFER_SE_2D.x2 * ppu, southWingWallZ * ppu);
  ctx.lineTo(RECEPTION_ARCH_2D.sideXRight * ppu, southWingWallZ * ppu);
  ctx.lineTo(RECEPTION_ARCH_2D.sideXRight * ppu, RECEPTION_ARCH_2D.sideEndZ * ppu);
  ctx.lineTo(RECEPTION_ARCH_2D.gateHalfW * ppu, RECEPTION_ARCH_2D.gateZ * ppu);
  ctx.lineTo(-RECEPTION_ARCH_2D.gateHalfW * ppu, RECEPTION_ARCH_2D.gateZ * ppu);
  ctx.lineTo(RECEPTION_ARCH_2D.sideXLeft * ppu, RECEPTION_ARCH_2D.sideEndZ * ppu);
  ctx.lineTo(RECEPTION_ARCH_2D.sideXLeft * ppu, southWingWallZ * ppu);
  ctx.lineTo(CHAMFER_SW_2D.x2 * ppu, southWingWallZ * ppu);
  ctx.lineTo(minX * ppu, CHAMFER_SW_2D.z1 * ppu);
  ctx.lineTo(minX * ppu, westJogZ * ppu);
  ctx.lineTo(minXUpper * ppu, westJogZ * ppu);
  ctx.closePath();
}

function traceInsetShapePath(
  ctx: CanvasRenderingContext2D,
  spec: FloorInsetOverlaySpec,
  ppu: number,
): void {
  const { minX, maxX, minZ, maxZ } = spec.bounds;
  const c = spec.chamferSize ?? 0;
  ctx.beginPath();
  if (spec.shape === 'chamfer_rect' && c > 0) {
    ctx.moveTo((minX + c) * ppu, minZ * ppu);
    ctx.lineTo((maxX - c) * ppu, minZ * ppu);
    ctx.lineTo(maxX * ppu, (minZ + c) * ppu);
    ctx.lineTo(maxX * ppu, (maxZ - c) * ppu);
    ctx.lineTo((maxX - c) * ppu, maxZ * ppu);
    ctx.lineTo((minX + c) * ppu, maxZ * ppu);
    ctx.lineTo(minX * ppu, (maxZ - c) * ppu);
    ctx.lineTo(minX * ppu, (minZ + c) * ppu);
  } else if (spec.shape === 'vestibule' && c > 0) {
    ctx.moveTo((minX + c) * ppu, minZ * ppu);
    ctx.lineTo((maxX - c) * ppu, minZ * ppu);
    ctx.lineTo(maxX * ppu, (minZ + c) * ppu);
    ctx.lineTo(maxX * ppu, maxZ * ppu);
    ctx.lineTo(minX * ppu, maxZ * ppu);
    ctx.lineTo(minX * ppu, (minZ + c) * ppu);
  } else {
    ctx.rect(minX * ppu, minZ * ppu, (maxX - minX) * ppu, (maxZ - minZ) * ppu);
  }
  ctx.closePath();
}

/** Deterministic non-repeating tile selector: avoids identical adjacent tiles */
function selectTileVariant(
  regionId: string,
  variants: string[],
  gx: number,
  gz: number,
  prevRow: Map<number, string>,
  prevLeft: string | null,
): string {
  if (variants.length === 0) return 'v_std_a';
  if (variants.length === 1) return variants[0];

  let seed = 0;
  for (let i = 0; i < regionId.length; i++) {
    seed = (Math.imul(seed, 31) + regionId.charCodeAt(i)) | 0;
  }

  // Keep wood knots sparse (~7%)
  const nonKnot = variants.filter(v => v !== 'v_knot');
  const pool =
    variants.includes('v_knot') && hashInt(seed, gx, gz + 701) % 14 === 0
      ? ['v_knot']
      : nonKnot.length > 0
        ? nonKnot
        : variants;

  const up = prevRow.get(gx);
  const upLeft = prevRow.get(gx - 1);
  const baseIdx = hashInt(seed, gx * 7 + 3, gz * 13 + 5) % pool.length;

  for (let attempt = 0; attempt < pool.length; attempt++) {
    const candidate = pool[(baseIdx + attempt) % pool.length];
    if (candidate !== prevLeft && candidate !== up && candidate !== upLeft) {
      return candidate;
    }
  }
  return pool[baseIdx];
}

/** Stamps a single logical region across Layer 02 (structural) and Layer 03 (variation) */
function stampTiledRegion(
  l2Ctx: CanvasRenderingContext2D,
  l3Ctx: CanvasRenderingContext2D,
  regionId: string,
  material: FloorMaterialDef,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  clipPathFn?: (ctx: CanvasRenderingContext2D) => void,
): void {
  const gx0 = Math.floor(bounds.minX);
  const gx1 = Math.ceil(bounds.maxX);
  const gz0 = Math.floor(bounds.minZ);
  const gz1 = Math.ceil(bounds.maxZ);

  l2Ctx.save();
  l3Ctx.save();
  if (clipPathFn) {
    clipPathFn(l2Ctx);
    l2Ctx.clip();
    clipPathFn(l3Ctx);
    l3Ctx.clip();
  } else {
    const rx = Math.round(bounds.minX * TILE_PX);
    const rz = Math.round(bounds.minZ * TILE_PX);
    const rw = Math.round((bounds.maxX - bounds.minX) * TILE_PX);
    const rh = Math.round((bounds.maxZ - bounds.minZ) * TILE_PX);
    l2Ctx.beginPath();
    l2Ctx.rect(rx, rz, rw, rh);
    l2Ctx.clip();
    l3Ctx.beginPath();
    l3Ctx.rect(rx, rz, rw, rh);
    l3Ctx.clip();
  }

  let prevRow = new Map<number, string>();
  for (let gz = gz0; gz < gz1; gz++) {
    const curRow = new Map<number, string>();
    let prevLeft: string | null = null;
    for (let gx = gx0; gx < gx1; gx++) {
      const vk = selectTileVariant(regionId, material.tileVariantKeys, gx, gz, prevRow, prevLeft);
      curRow.set(gx, vk);
      prevLeft = vk;

      const pair = floorTileLibrary.getTile(material, vk);
      const px = gx * TILE_PX;
      const py = gz * TILE_PX;
      l2Ctx.drawImage(pair.structural, px, py);
      l3Ctx.drawImage(pair.variation, px, py);
    }
    prevRow = curRow;
  }

  l2Ctx.restore();
  l3Ctx.restore();
}

/** Creates an offscreen logical-pixel canvas (16 px/u) transformed into world px */
function makeLogicalCanvas(world: WorldRect): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
} {
  const w = Math.round(world.w * LOGICAL_FLOOR_PPU);
  const h = Math.round(world.h * LOGICAL_FLOOR_PPU);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(1, 0, 0, 1, Math.round(-world.minX * LOGICAL_FLOOR_PPU), Math.round(-world.minZ * LOGICAL_FLOOR_PPU));
  return { canvas, ctx, w, h };
}

/** Resamples a logical-pixel buffer cleanly with nearest-neighbor to PLAN_PPU */
function upscaleLogicalLayer(
  logicalCanvas: HTMLCanvasElement,
  targetW: number,
  targetH: number,
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(logicalCanvas, 0, 0, targetW, targetH);
  return out;
}

function expandedBounds(r: RoomZone, pad = 0.14): { minX: number; maxX: number; minZ: number; maxZ: number } {
  return {
    minX: Math.max(BOUNDS_2D.minX, r.minX - pad),
    maxX: Math.min(BOUNDS_2D.maxX, r.maxX + pad),
    minZ: Math.max(BOUNDS_2D.minZ, r.minZ - pad),
    maxZ: Math.min(BOUNDS_2D.maxZ, r.maxZ + pad),
  };
}

function paintLogicalFloorLayers(world: WorldRect): Array<{
  id: FloorLayerId;
  label: string;
  depth: number;
  canvas: HTMLCanvasElement;
}> {
  const plan = computePlanGeometry();

  const l1 = makeLogicalCanvas(world);
  const l2 = makeLogicalCanvas(world);
  const l3 = makeLogicalCanvas(world);
  const l4 = makeLogicalCanvas(world);
  const l5 = makeLogicalCanvas(world);

  // Clip all 5 layers strictly inside the chamfered building interior envelope
  for (const l of [l1, l2, l3, l4, l5]) {
    l.ctx.save();
    traceChamferedBuildingPath(l.ctx, LOGICAL_FLOOR_PPU);
    l.ctx.clip();
  }

  // ── 1. Corridors & Transverse Passages (painted beneath room borders) ──
  const corridorMat = FLOOR_MATERIALS.wood_corridor;
  const corridorRects = [
    { id: 'corridor_west', minX: -8.40, maxX: -5.30, minZ: -7.28, maxZ: BOUNDS_2D.southWingWallZ },
    { id: 'corridor_east', minX: 5.30,  maxX: 8.50,  minZ: -7.28, maxZ: BOUNDS_2D.southWingWallZ },
    { id: 'passage_ch_mr', minX: -5.35, maxX: 5.35,  minZ: 2.15,  maxZ: 2.75 },
    // Spandrel corner floors outside the circular Brain Core rotunda
    { id: 'brain_spandrels', minX: -8.35, maxX: 8.15, minZ: BOUNDS_2D.minZ, maxZ: -7.20 },
  ];

  for (const cr of corridorRects) {
    l1.ctx.fillStyle = corridorMat.ramp.base;
    l1.ctx.fillRect(
      Math.round(cr.minX * LOGICAL_FLOOR_PPU),
      Math.round(cr.minZ * LOGICAL_FLOOR_PPU),
      Math.round((cr.maxX - cr.minX) * LOGICAL_FLOOR_PPU),
      Math.round((cr.maxZ - cr.minZ) * LOGICAL_FLOOR_PPU),
    );
    stampTiledRegion(l2.ctx, l3.ctx, cr.id, corridorMat, cr);
  }

  // Diagonal chamfer accents in Brain Core spandrel triangles matching v1 brain.png
  l4.ctx.save();
  l4.ctx.strokeStyle = corridorMat.ramp.seam;
  l4.ctx.lineWidth = 1;
  l4.ctx.beginPath();
  l4.ctx.moveTo(-8.2 * LOGICAL_FLOOR_PPU, -7.45 * LOGICAL_FLOOR_PPU);
  l4.ctx.lineTo(8.0 * LOGICAL_FLOOR_PPU, -7.45 * LOGICAL_FLOOR_PPU);
  l4.ctx.stroke();
  l4.ctx.restore();

  // ── 2. Ten Room Floors (excluding circular brain interior handled below) ──
  for (const room of plan.rooms) {
    if (room.id === 'brain_chamber') continue;
    const mat = getRoomFloorMaterial(room.id);
    const b = expandedBounds(room, 0.14);

    // Clip Reception strictly inside its concave curved north arch & stepped gate footprint
    // Clip Meeting Room strictly above Reception's arch so rooms never bleed across curved stone walls
    const traceRoomClip = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      if (room.id === 'reception') {
        const steps = 28;
        ctx.moveTo(RECEPTION_ARCH_2D.sideXLeft * LOGICAL_FLOOR_PPU, RECEPTION_ARCH_2D.sideEndZ * LOGICAL_FLOOR_PPU);
        for (let i = 0; i <= steps; i++) {
          const wx = RECEPTION_ARCH_2D.sideXLeft + ((RECEPTION_ARCH_2D.sideXRight - RECEPTION_ARCH_2D.sideXLeft) * i) / steps;
          const wz = receptionArchZAtX(wx);
          ctx.lineTo(wx * LOGICAL_FLOOR_PPU, wz * LOGICAL_FLOOR_PPU);
        }
        ctx.lineTo(RECEPTION_ARCH_2D.sideXRight * LOGICAL_FLOOR_PPU, RECEPTION_ARCH_2D.sideEndZ * LOGICAL_FLOOR_PPU);
        ctx.lineTo(4.2 * LOGICAL_FLOOR_PPU, 19.7 * LOGICAL_FLOOR_PPU);
        ctx.lineTo(RECEPTION_ARCH_2D.gateHalfW * LOGICAL_FLOOR_PPU, RECEPTION_ARCH_2D.gateZ * LOGICAL_FLOOR_PPU);
        ctx.lineTo(-RECEPTION_ARCH_2D.gateHalfW * LOGICAL_FLOOR_PPU, RECEPTION_ARCH_2D.gateZ * LOGICAL_FLOOR_PPU);
        ctx.lineTo(-4.2 * LOGICAL_FLOOR_PPU, 19.7 * LOGICAL_FLOOR_PPU);
      } else if (room.id === 'meeting_room') {
        ctx.moveTo(b.minX * LOGICAL_FLOOR_PPU, b.minZ * LOGICAL_FLOOR_PPU);
        ctx.lineTo(b.maxX * LOGICAL_FLOOR_PPU, b.minZ * LOGICAL_FLOOR_PPU);
        ctx.lineTo(b.maxX * LOGICAL_FLOOR_PPU, 12.6 * LOGICAL_FLOOR_PPU);
        const steps = 20;
        for (let i = steps; i >= 0; i--) {
          const wx = b.minX + ((b.maxX - b.minX) * i) / steps;
          ctx.lineTo(wx * LOGICAL_FLOOR_PPU, receptionArchZAtX(wx) * LOGICAL_FLOOR_PPU);
        }
      } else {
        ctx.rect(
          Math.round(b.minX * LOGICAL_FLOOR_PPU),
          Math.round(b.minZ * LOGICAL_FLOOR_PPU),
          Math.round((b.maxX - b.minX) * LOGICAL_FLOOR_PPU),
          Math.round((b.maxZ - b.minZ) * LOGICAL_FLOOR_PPU),
        );
      }
      ctx.closePath();
    };

    // Layer 01: Base Material fill
    l1.ctx.save();
    traceRoomClip(l1.ctx);
    l1.ctx.fillStyle = mat.ramp.base;
    l1.ctx.fill();
    l1.ctx.restore();

    // Layer 02 & 03: Structural tile construction & surface variations
    stampTiledRegion(l2.ctx, l3.ctx, room.id, mat, b, traceRoomClip);

    // Inset floor inlays (Command Hub mat, Meeting Room walnut parquet, Reception stone vestibule)
    if (mat.insetOverlay) {
      const ov = mat.insetOverlay;
      const ovMat = FLOOR_MATERIALS[ov.materialId];

      // Clear underlying room structural/variation pixels inside inset footprint
      // so wood grain never bleeds through carpet or stone tiles.
      for (const layerCtx of [l2.ctx, l3.ctx]) {
        layerCtx.save();
        traceInsetShapePath(layerCtx, ov, LOGICAL_FLOOR_PPU);
        layerCtx.globalCompositeOperation = 'destination-out';
        layerCtx.fillStyle = '#000000';
        layerCtx.fill();
        layerCtx.restore();
      }

      l1.ctx.save();
      traceInsetShapePath(l1.ctx, ov, LOGICAL_FLOOR_PPU);
      l1.ctx.fillStyle = ovMat.ramp.base;
      l1.ctx.fill();
      l1.ctx.restore();

      stampTiledRegion(
        l2.ctx,
        l3.ctx,
        ov.id,
        ovMat,
        ov.bounds,
        ctx => traceInsetShapePath(ctx, ov, LOGICAL_FLOOR_PPU),
      );

      // Layer 03: Reception Atelier Triangle Emblem centered in vestibule
      if (ov.hasAtelierEmblem) {
        const emblem = buildReceptionEmblemTile();
        const ex = Math.round(-0.02 * LOGICAL_FLOOR_PPU - emblem.width / 2);
        const ez = Math.round(18.45 * LOGICAL_FLOOR_PPU - emblem.height / 2);
        l3.ctx.drawImage(emblem, ex, ez);
      }

      // Layer 04: Inset Material Transition Border Frame
      l4.ctx.save();
      traceInsetShapePath(l4.ctx, ov, LOGICAL_FLOOR_PPU);
      l4.ctx.strokeStyle = ov.borderOuterColor;
      l4.ctx.lineWidth = 1.25;
      l4.ctx.stroke();
      l4.ctx.clip();
      l4.ctx.strokeStyle = ov.borderInnerColor;
      l4.ctx.lineWidth = 1.25;
      l4.ctx.stroke();
      l4.ctx.restore();

      // Layer 05: Subtle outer shadow drop from inset edge
      l5.ctx.save();
      traceInsetShapePath(l5.ctx, ov, LOGICAL_FLOOR_PPU);
      l5.ctx.strokeStyle = 'rgba(20, 12, 8, 0.18)';
      l5.ctx.lineWidth = 3;
      l5.ctx.stroke();
      l5.ctx.restore();
    }

    // AI Club subtle north-shelf accent & localized NE purple neon floor reflection (Layer 03)
    if (room.id === 'ai_club') {
      const neonGrad = l3.ctx.createRadialGradient(
        19.8 * LOGICAL_FLOOR_PPU,
        6.4 * LOGICAL_FLOOR_PPU,
        3,
        19.8 * LOGICAL_FLOOR_PPU,
        6.4 * LOGICAL_FLOOR_PPU,
        34,
      );
      neonGrad.addColorStop(0, 'rgba(168, 85, 247, 0.24)');
      neonGrad.addColorStop(0.6, 'rgba(130, 62, 195, 0.08)');
      neonGrad.addColorStop(1, 'rgba(130, 62, 195, 0)');
      l3.ctx.fillStyle = neonGrad;
      l3.ctx.fillRect(
        Math.round(16.0 * LOGICAL_FLOOR_PPU),
        Math.round(3.8 * LOGICAL_FLOOR_PPU),
        Math.round(8.2 * LOGICAL_FLOOR_PPU),
        Math.round(5.4 * LOGICAL_FLOOR_PPU),
      );
    }

    // Layer 04: Room perimeter board trim & 45° chamfer border strips
    if (mat.transitions.perimeterTrim) {
      l4.ctx.save();
      l4.ctx.strokeStyle = mat.ramp.seam;
      l4.ctx.lineWidth = 1;
      l4.ctx.strokeRect(
        Math.round(room.minX * LOGICAL_FLOOR_PPU) + 0.5,
        Math.round(room.minZ * LOGICAL_FLOOR_PPU) + 0.5,
        Math.round((room.maxX - room.minX) * LOGICAL_FLOOR_PPU) - 1,
        Math.round((room.maxZ - room.minZ) * LOGICAL_FLOOR_PPU) - 1,
      );
      if (mat.transitions.cornerTreatment === 'chamfer_45') {
        l4.ctx.strokeStyle = mat.ramp.light;
        l4.ctx.lineWidth = 2;
        l4.ctx.beginPath();
        if (room.id === 'knowledge_hub') {
          l4.ctx.moveTo(CHAMFER_SW_2D.x1 * LOGICAL_FLOOR_PPU + 3, CHAMFER_SW_2D.z1 * LOGICAL_FLOOR_PPU);
          l4.ctx.lineTo(CHAMFER_SW_2D.x2 * LOGICAL_FLOOR_PPU, CHAMFER_SW_2D.z2 * LOGICAL_FLOOR_PPU - 3);
        } else if (room.id === 'ai_club') {
          l4.ctx.moveTo(CHAMFER_SE_2D.x1 * LOGICAL_FLOOR_PPU - 3, CHAMFER_SE_2D.z1 * LOGICAL_FLOOR_PPU);
          l4.ctx.lineTo(CHAMFER_SE_2D.x2 * LOGICAL_FLOOR_PPU, CHAMFER_SE_2D.z2 * LOGICAL_FLOOR_PPU - 3);
        }
        l4.ctx.stroke();
      }
      l4.ctx.restore();
    }

    // Layer 05: Subtle localized wall-edge contact ambient occlusion (light & clean)
    const aoStrength = mat.transitions.ambientShadeStrength;
    const rx = Math.round(room.minX * LOGICAL_FLOOR_PPU);
    const rz = Math.round(room.minZ * LOGICAL_FLOOR_PPU);
    const rw = Math.round((room.maxX - room.minX) * LOGICAL_FLOOR_PPU);
    const rh = Math.round((room.maxZ - room.minZ) * LOGICAL_FLOOR_PPU);

    const topAo = l5.ctx.createLinearGradient(0, rz, 0, rz + 10);
    topAo.addColorStop(0, `rgba(24, 16, 12, ${aoStrength})`);
    topAo.addColorStop(1, 'rgba(24, 16, 12, 0)');
    l5.ctx.fillStyle = topAo;
    l5.ctx.fillRect(rx, rz, rw, 10);

    const leftAo = l5.ctx.createLinearGradient(rx, 0, rx + 7, 0);
    leftAo.addColorStop(0, `rgba(24, 16, 12, ${aoStrength * 0.85})`);
    leftAo.addColorStop(1, 'rgba(24, 16, 12, 0)');
    l5.ctx.fillStyle = leftAo;
    l5.ctx.fillRect(rx, rz, 7, rh);
  }

  // ── 3. CEO Brain Core Rotunda Floor (Elliptical Perspective Dais + Console Ring) ──
  const rotBounds = {
    minX: -8.32,
    maxX: 8.15,
    minZ: BOUNDS_2D.minZ,
    maxZ: ROTUNDA_2D.southClipZ,
  };
  const rotundaBuffers = buildRotundaFloorBuffers(
    ROTUNDA_2D.cx,
    ROTUNDA_2D.cz,
    ROTUNDA_2D.rxOuter - ROTUNDA_2D.rWallThickness,
    ROTUNDA_2D.ryOuter - ROTUNDA_2D.rWallThickness * 0.92,
    ROTUNDA_2D.rxDais,
    ROTUNDA_2D.ryDais,
    ROTUNDA_2D.daisCz,
    rotBounds,
  );
  const rotX = Math.round(rotBounds.minX * LOGICAL_FLOOR_PPU);
  const rotZ = Math.round(rotBounds.minZ * LOGICAL_FLOOR_PPU);
  for (const [ctx, buf] of [
    [l1.ctx, rotundaBuffers.layer01],
    [l2.ctx, rotundaBuffers.layer02],
    [l3.ctx, rotundaBuffers.layer03],
    [l4.ctx, rotundaBuffers.layer04],
    [l5.ctx, rotundaBuffers.layer05],
  ] as const) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      Math.round(rotBounds.minX * LOGICAL_FLOOR_PPU),
      Math.round(ROTUNDA_2D.northClipZ * LOGICAL_FLOOR_PPU),
      Math.round((rotBounds.maxX - rotBounds.minX) * LOGICAL_FLOOR_PPU),
      Math.round((ROTUNDA_2D.southClipZ - ROTUNDA_2D.northClipZ) * LOGICAL_FLOOR_PPU),
    );
    ctx.clip();
    ctx.drawImage(buf, rotX, rotZ);
    ctx.restore();
  }

  // ── 4. Layer 04: Doorway Threshold Floor Transitions ──────────────────
  // Render crisp transition strips at doorway axes beneath Problem 01 wall thresholds
  for (const wall of plan.walls) {
    for (const door of wall.doors) {
      const start = (door.at - door.half) * LOGICAL_FLOOR_PPU;
      const len = door.half * 2 * LOGICAL_FLOOR_PPU;
      if (wall.axis === 'x') {
        const z = Math.round((wall.at - 0.25) * LOGICAL_FLOOR_PPU);
        l4.ctx.fillStyle = P2.floorRamps.corridor.light;
        l4.ctx.fillRect(Math.round(start), z, Math.round(len), 8);
        l4.ctx.fillStyle = P2.floorRamps.corridor.seam;
        l4.ctx.fillRect(Math.round(start), z, Math.round(len), 1);
        l4.ctx.fillRect(Math.round(start), z + 7, Math.round(len), 1);
      } else {
        const x = Math.round((wall.at - 0.25) * LOGICAL_FLOOR_PPU);
        l4.ctx.fillStyle = P2.floorRamps.corridor.light;
        l4.ctx.fillRect(x, Math.round(start), 8, Math.round(len));
        l4.ctx.fillStyle = P2.floorRamps.corridor.seam;
        l4.ctx.fillRect(x, Math.round(start), 1, Math.round(len));
        l4.ctx.fillRect(x + 7, Math.round(start), 1, Math.round(len));
      }
    }
  }

  // Rotunda south threshold stone plate at Brain <-> Command Hub portal
  const archX = Math.round(-1.55 * LOGICAL_FLOOR_PPU);
  const archZ = Math.round((ROTUNDA_2D.southClipZ - 0.35) * LOGICAL_FLOOR_PPU);
  const archW = Math.round(3.1 * LOGICAL_FLOOR_PPU);
  l4.ctx.fillStyle = '#8E7B76';
  l4.ctx.fillRect(archX, archZ, archW, 8);
  l4.ctx.fillStyle = '#B5A29B';
  l4.ctx.fillRect(archX + 1, archZ + 1, archW - 2, 2);
  l4.ctx.fillStyle = '#4A3836';
  l4.ctx.fillRect(archX, archZ, archW, 1);
  l4.ctx.fillRect(archX, archZ + 7, archW, 1);

  for (const l of [l1, l2, l3, l4, l5]) {
    l.ctx.restore();
  }

  return [
    {
      id: 'floor_layer_01_base',
      label: 'Layer 01 — Base Material',
      depth: 0.10,
      canvas: l1.canvas,
    },
    {
      id: 'floor_layer_02_tiles',
      label: 'Layer 02 — Structural Tile Construction',
      depth: 0.15,
      canvas: l2.canvas,
    },
    {
      id: 'floor_layer_03_variations',
      label: 'Layer 03 — Surface Variations',
      depth: 0.20,
      canvas: l3.canvas,
    },
    {
      id: 'floor_layer_04_transitions',
      label: 'Layer 04 — Floor Transitions',
      depth: 0.25,
      canvas: l4.canvas,
    },
    {
      id: 'floor_layer_05_shading',
      label: 'Layer 05 — Surface Shading',
      depth: 0.30,
      canvas: l5.canvas,
    },
  ];
}

/** Builds all 5 independently managed floor layers upscaled to target PPU. */
export function buildFloorLayers(ppu: number, world: WorldRect): FloorLayerCanvas[] {
  const targetW = Math.round(world.w * ppu);
  const targetH = Math.round(world.h * ppu);
  const logical = paintLogicalFloorLayers(world);
  return logical.map((layer) => {
    const upscaled = upscaleLogicalLayer(layer.canvas, targetW, targetH);
    layer.canvas.width = 0;
    layer.canvas.height = 0;
    return {
      id: layer.id,
      label: layer.label,
      depth: layer.depth,
      canvas: upscaled,
    };
  });
}

/** Composites all 5 logical floor layers directly onto a target 2D canvas without allocating 5 full-world buffers. */
export function compositeFloorLayersToContext(
  ctx: CanvasRenderingContext2D,
  ppu: number,
  world: WorldRect,
): void {
  const layers = paintLogicalFloorLayers(world);
  const targetW = Math.round(world.w * ppu);
  const targetH = Math.round(world.h * ppu);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  for (const layer of layers) {
    ctx.drawImage(layer.canvas, 0, 0, targetW, targetH);
    layer.canvas.width = 0;
    layer.canvas.height = 0;
  }
  ctx.restore();
}
