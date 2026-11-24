/** ── Premium sheet painter (Reference A Reconstruction) ───────────────────
 *  Strictly aligned with AtelierOS Pixel 2d.png:
 *    1. Dark slate background (#201F2B) matching application shell
 *    2. Exterior landscaping: lush pixel-art tree groves, shrubs, cobblestone
 *       courtyard, and grand limestone entrance stairs
 *    3. Beveled 45-degree chamfers at southwest and southeast corners
 *    4. Rich, warm per-room floors: authentic oak planks, tile, and carpet
 *    5. High-tech violet CEO Brain rotunda with concentric purple rings and spokes
 *    6. Two-face extruded stone walls with warm sandstone coping and decorative piers
 *    7. Clean doorway portals into the longitudinal corridor spine
 *
 *  Furniture is rendered exclusively by the Phaser sprite layer from canonical
 *  hybrid assets, avoiding duplicate or misaligned 3D procedural shapes. */

import type { PlacedItemMeta } from '../../../ai-agents/types';
import { P2 } from './palette';
import { computePlanGeometry, ROTUNDA_2D, BOUNDS_2D } from './planGeometry';
import {
  drawWallSegment,
  drawStructuralPillar,
  drawDoorwayThreshold,
  drawBeveledCornerWall,
  drawRotundaWall,
  drawFoundationSlab,
  WALL_HEIGHT,
} from './architecturalComponents';
import { buildFloorLayers, compositeFloorLayersToContext } from './paintFloorLayers';
import type { FloorLayerCanvas } from './paintFloorLayers';

const TAU = Math.PI * 2;

export interface PlanWorldRect { minX: number; minZ: number; w: number; h: number }

export interface LayeredPlanRender {
  exteriorCanvas: HTMLCanvasElement;
  floorLayers: FloorLayerCanvas[];
  architectureCanvas: HTMLCanvasElement;
}

// ════════════════════════════════════════════════════════════════════
// 6-LAYER ARCHITECTURAL + 5-LAYER FLOOR ASSEMBLY
// ════════════════════════════════════════════════════════════════════

export function paintExteriorAndFoundation(
  ctx: CanvasRenderingContext2D,
  ppu: number,
  world: PlanWorldRect,
): void {
  const W = Math.round(world.w * ppu);
  const H = Math.round(world.h * ppu);

  ctx.fillStyle = P2.paper;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.setTransform(ppu, 0, 0, ppu, -world.minX * ppu, -world.minZ * ppu);
  paintExteriorCourtyard(ctx);
  paintGrandEntranceStairs(ctx);
  paintExteriorTrees(ctx);
  drawFoundationSlab(ctx, BOUNDS_2D.minX, BOUNDS_2D.maxX, BOUNDS_2D.minZ, BOUNDS_2D.maxZ, 4.3);
  ctx.restore();
}

export function paintArchitectureOverlay(
  ctx: CanvasRenderingContext2D,
  ppu: number,
  world: PlanWorldRect,
): void {
  const plan = computePlanGeometry();

  ctx.save();
  ctx.setTransform(ppu, 0, 0, ppu, -world.minX * ppu, -world.minZ * ppu);

  // ── LAYER 03 (Arch): Doorway Threshold Floor Plates ─────────────────
  for (const w of plan.walls) {
    for (const d of w.doors) {
      drawDoorwayThreshold(ctx, d, w);
    }
  }

  // ── LAYER 04 & 05 (Arch): Wall Structures, Bevels & Rotunda ─────────
  const sortedWalls = [...plan.walls].sort((a, b) => a.at - b.at);
  for (const w of sortedWalls) {
    drawWallSegment(ctx, w, WALL_HEIGHT);
  }

  drawBeveledCornerWall(ctx, BOUNDS_2D.minX, BOUNDS_2D.maxZ - 4.3, BOUNDS_2D.minX + 4.3, BOUNDS_2D.maxZ, 0.44, WALL_HEIGHT);
  drawBeveledCornerWall(ctx, BOUNDS_2D.maxX, BOUNDS_2D.maxZ - 4.3, BOUNDS_2D.maxX - 4.3, BOUNDS_2D.maxZ, 0.44, WALL_HEIGHT);
  drawRotundaWall(ctx, ROTUNDA_2D.cx, ROTUNDA_2D.cz, ROTUNDA_2D.rOuter, 0.46, WALL_HEIGHT);

  // ── LAYER 06 (Arch): Structural Columns & Piers ─────────────────────
  const sortedPillars = [...plan.pillars].sort((a, b) => a.z - b.z);
  for (const pillar of sortedPillars) {
    drawStructuralPillar(ctx, pillar, WALL_HEIGHT);
  }

  ctx.restore();
}

export function paintLayeredPlan(
  ppu: number,
  world: PlanWorldRect,
): LayeredPlanRender {
  const W = Math.round(world.w * ppu);
  const H = Math.round(world.h * ppu);

  const exteriorCanvas = document.createElement('canvas');
  exteriorCanvas.width = W;
  exteriorCanvas.height = H;
  paintExteriorAndFoundation(exteriorCanvas.getContext('2d')!, ppu, world);

  const floorLayers = buildFloorLayers(ppu, world);

  const architectureCanvas = document.createElement('canvas');
  architectureCanvas.width = W;
  architectureCanvas.height = H;
  paintArchitectureOverlay(architectureCanvas.getContext('2d')!, ppu, world);

  return { exteriorCanvas, floorLayers, architectureCanvas };
}

export function paintPremiumPlan(
  ctx: CanvasRenderingContext2D,
  _items: PlacedItemMeta[], // Unused: 3D procedural furniture disabled in 2D
  ppu: number,
  world: PlanWorldRect,
): void {
  paintExteriorAndFoundation(ctx, ppu, world);
  compositeFloorLayersToContext(ctx, ppu, world);
  paintArchitectureOverlay(ctx, ppu, world);
}

// ── Exterior Cobblestone Courtyard ───────────────────────────────────
function paintExteriorCourtyard(ctx: CanvasRenderingContext2D): void {
  const pad = 3.6;
  const minX = BOUNDS_2D.minX - pad;
  const maxX = BOUNDS_2D.maxX + pad;
  const minZ = BOUNDS_2D.minZ - pad;
  const maxZ = BOUNDS_2D.maxZ + pad;

  // Outer Cobblestone Apron with 45° beveled southern corners
  ctx.fillStyle = P2.exterior.cobble;
  ctx.beginPath();
  ctx.moveTo(minX, minZ);
  ctx.lineTo(maxX, minZ);
  ctx.lineTo(maxX, maxZ - 5.0);
  ctx.lineTo(maxX - 5.0, maxZ);
  ctx.lineTo(minX + 5.0, maxZ);
  ctx.lineTo(minX, maxZ - 5.0);
  ctx.closePath();
  ctx.fill();

  // Cobblestone Joint Grid Pattern
  ctx.strokeStyle = P2.exterior.cobbleJoint;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  for (let x = Math.ceil(minX); x <= maxX; x += 1.0) {
    ctx.moveTo(x, minZ); ctx.lineTo(x, maxZ);
  }
  for (let z = Math.ceil(minZ); z <= maxZ; z += 1.0) {
    ctx.moveTo(minX, z); ctx.lineTo(maxX, z);
  }
  ctx.stroke();

  // Stone Curb Border
  ctx.strokeStyle = P2.exterior.curb;
  ctx.lineWidth = 0.22;
  ctx.stroke();
}

// ── Grand Limestone Entrance Stairs (South of Reception) ────────────
function paintGrandEntranceStairs(ctx: CanvasRenderingContext2D): void {
  const stairW = 10.8;
  const steps = 5;
  const startZ = 19.4;
  const stepDepth = 0.58;

  for (let s = 0; s < steps; s++) {
    const sw = stairW - s * 0.45;
    const sz = startZ + s * stepDepth;

    // Step side shadow
    ctx.fillStyle = P2.exterior.stairSide;
    ctx.fillRect(-sw / 2, sz + stepDepth - 0.12, sw, 0.12);

    // Step top tread
    ctx.fillStyle = s % 2 === 0 ? P2.exterior.stairTop : '#CFC0A7';
    ctx.fillRect(-sw / 2, sz, sw, stepDepth - 0.12);

    // Step border
    ctx.strokeStyle = P2.exterior.stairBorder;
    ctx.lineWidth = 0.04;
    ctx.strokeRect(-sw / 2, sz, sw, stepDepth);
  }

  // Flanking Stone Balustrades with Planters
  for (const side of [-1, 1]) {
    const bx = side * (stairW / 2 + 0.35);
    ctx.fillStyle = P2.walls.side;
    ctx.fillRect(bx - 0.45, startZ, 0.9, steps * stepDepth);
    ctx.fillStyle = P2.walls.top;
    ctx.fillRect(bx - 0.45, startZ, 0.9, 0.4);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.04;
    ctx.strokeRect(bx - 0.45, startZ, 0.9, steps * stepDepth);

    // Entrance stone urn planter
    drawOrnamentalPlanter(ctx, bx, startZ + 2.0);
  }
}

// ── Exterior Pixel-Art Tree Groves & Shrubbery ───────────────────────
function paintExteriorTrees(ctx: CanvasRenderingContext2D): void {
  // Organic, naturally clustered trees matching Reference A (not repetitive lines)
  const trees = [
    // Northwest cluster (3 trees framing corner)
    { x: -25.2, z: -21.0, r: 2.2 },
    { x: -23.4, z: -18.5, r: 1.7 },
    { x: -25.5, z: -15.8, r: 2.0 },

    // West central cluster (2 trees)
    { x: -25.0, z: -5.0,  r: 2.3 },
    { x: -23.6, z: -1.5,  r: 1.8 },

    // Southwest corner cluster (3 trees framing beveled chamfer)
    { x: -25.2, z: 15.5,  r: 2.2 },
    { x: -23.5, z: 19.0,  r: 1.9 },
    { x: -21.0, z: 22.5,  r: 2.0 },

    // North trees crowning rotunda
    { x: -18.0, z: -22.5, r: 1.9 },
    { x: -12.0, z: -22.8, r: 1.8 },
    { x: 12.0,  z: -22.8, r: 1.8 },
    { x: 18.0,  z: -22.5, r: 1.9 },

    // South entrance trees flanking grand stairs
    { x: -12.0, z: 23.0,  r: 2.0 },
    { x: -8.5,  z: 23.6,  r: 1.7 },
    { x: 8.5,   z: 23.6,  r: 1.7 },
    { x: 12.0,  z: 23.0,  r: 2.0 },

    // East corner clusters framing building
    { x: 23.5,  z: -19.0, r: 1.9 },
    { x: 25.2,  z: -21.0, r: 2.2 },
    { x: 21.0,  z: 22.5,  r: 2.0 },
    { x: 23.5,  z: 19.0,  r: 1.9 },
  ];

  for (const t of trees) {
    drawPixelTree(ctx, t.x, t.z, t.r);
  }

  // Small bushes and shrubs nestled between trees
  const shrubs = [
    { x: -23.0, z: -16.5, r: 0.9 },
    { x: -23.2, z: -10.5, r: 0.8 },
    { x: -23.1, z: -4.5,  r: 0.85 },
    { x: -23.0, z: 3.5,   r: 0.9 },
    { x: -23.2, z: 10.5,  r: 0.8 },
    { x: -23.1, z: 16.5,  r: 0.85 },
    { x: 23.0,  z: -16.5, r: 0.9 },
    { x: 23.2,  z: -10.5, r: 0.8 },
    { x: 23.1,  z: -4.5,  r: 0.85 },
    { x: 23.0,  z: 3.5,   r: 0.9 },
    { x: 23.2,  z: 10.5,  r: 0.8 },
    { x: 23.1,  z: 16.5,  r: 0.85 },
  ];
  for (const s of shrubs) {
    drawPixelShrub(ctx, s.x, s.z, s.r);
  }
}

function drawPixelShrub(ctx: CanvasRenderingContext2D, x: number, z: number, r: number): void {
  ctx.fillStyle = 'rgba(16, 12, 8, 0.35)';
  ctx.beginPath();
  ctx.ellipse(x, z + r * 0.4, r, r * 0.5, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = P2.exterior.treeDark;
  ctx.beginPath(); ctx.arc(x, z, r, 0, TAU); ctx.fill();
  ctx.fillStyle = P2.exterior.treeMid;
  ctx.beginPath(); ctx.arc(x - 0.05, z - 0.05, r * 0.8, 0, TAU); ctx.fill();
  ctx.fillStyle = P2.exterior.treeLight;
  ctx.beginPath(); ctx.arc(x - 0.1, z - 0.1, r * 0.55, 0, TAU); ctx.fill();
}

function drawPixelTree(ctx: CanvasRenderingContext2D, x: number, z: number, r: number): void {
  // Tree Trunk & Ground Shadow
  ctx.fillStyle = 'rgba(16, 12, 8, 0.45)';
  ctx.beginPath();
  ctx.ellipse(x + 0.25, z + r * 0.75, r * 0.85, r * 0.45, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = P2.exterior.trunk;
  ctx.fillRect(x - 0.25, z, 0.5, r * 0.75);
  ctx.fillStyle = P2.exterior.trunkShadow;
  ctx.fillRect(x, z, 0.25, r * 0.75);

  // Multi-tier Foliage Canopy (Shadow → Mid → Light → Highlight)
  const lobes = [
    { ox: 0,     oz: 0,      rad: r },
    { ox: -0.4,  oz: -0.2,   rad: r * 0.85 },
    { ox: 0.4,   oz: -0.2,   rad: r * 0.85 },
    { ox: 0,     oz: -0.45,  rad: r * 0.75 },
    { ox: -0.25, oz: 0.25,   rad: r * 0.8 },
    { ox: 0.25,  oz: 0.25,   rad: r * 0.8 },
  ];

  // Base outline & dark shadow
  ctx.fillStyle = P2.exterior.treeDark;
  ctx.strokeStyle = P2.exterior.treeBorder;
  ctx.lineWidth = 0.08;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox, z + l.oz, l.rad, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }

  // Mid foliage
  ctx.fillStyle = P2.exterior.treeMid;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox - 0.08, z + l.oz - 0.08, l.rad * 0.85, 0, TAU);
    ctx.fill();
  }

  // Light green sunlight layer
  ctx.fillStyle = P2.exterior.treeLight;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox - 0.16, z + l.oz - 0.16, l.rad * 0.65, 0, TAU);
    ctx.fill();
  }

  // Sunlight highlight glint (NW facing)
  ctx.fillStyle = P2.exterior.treeHighlight;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox - 0.24, z + l.oz - 0.24, l.rad * 0.35, 0, TAU);
    ctx.fill();
  }
}

function drawOrnamentalPlanter(ctx: CanvasRenderingContext2D, x: number, z: number): void {
  // Stone pedestal
  ctx.fillStyle = P2.walls.side;
  ctx.fillRect(x - 0.35, z - 0.35, 0.7, 0.7);
  ctx.fillStyle = P2.walls.top;
  ctx.fillRect(x - 0.35, z - 0.35, 0.7, 0.2);
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.04;
  ctx.strokeRect(x - 0.35, z - 0.35, 0.7, 0.7);

  // Potted Ficus
  ctx.fillStyle = P2.exterior.treeDark;
  ctx.beginPath(); ctx.arc(x, z - 0.3, 0.45, 0, TAU); ctx.fill();
  ctx.fillStyle = P2.exterior.treeLight;
  ctx.beginPath(); ctx.arc(x - 0.1, z - 0.4, 0.3, 0, TAU); ctx.fill();
}

