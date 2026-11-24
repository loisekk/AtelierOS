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
import {
  computePlanGeometry,
  ROTUNDA_2D,
  BOUNDS_2D,
  CHAMFER_SW_2D,
  CHAMFER_SE_2D,
  EXTERIOR_STAIRS_2D,
} from './planGeometry';
import {
  drawWallSegment,
  drawStructuralPillar,
  drawDoorwayThreshold,
  drawBeveledCornerWall,
  drawRotundaWall,
  drawReceptionArchedWall,
  drawSouthFacadePlinth,
  drawExteriorSideStaircase,
  drawCorridorStepTransition,
  drawFoundationSlab,
  WALL_HEIGHT,
} from './architecturalComponents';
import { buildFloorLayers, compositeFloorLayersToContext } from './paintFloorLayers';
import type { FloorLayerCanvas } from './paintFloorLayers';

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

  ctx.fillStyle = '#2B3624';
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.setTransform(ppu, 0, 0, ppu, -world.minX * ppu, -world.minZ * ppu);
  paintExteriorCourtyard(ctx);
  drawFoundationSlab(
    ctx,
    BOUNDS_2D.minX,
    BOUNDS_2D.maxX,
    BOUNDS_2D.minZ,
    BOUNDS_2D.southWingWallZ,
    3.20,
    3.45,
  );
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

  // ── LAYER 03 (Arch): Doorway Threshold Floor Plates & Corridor Steps ─
  for (const w of plan.walls) {
    for (const d of w.doors) {
      drawDoorwayThreshold(ctx, d, w);
    }
  }
  drawCorridorStepTransition(ctx, -7.65, -5.45, -6.48, 3);
  drawCorridorStepTransition(ctx, 5.45, 7.75, -6.48, 3);

  // ── LAYER 04 & 05 (Arch): Wall Structures, Bevels, South Plinth, Arch & Rotunda ─
  // South plinth facades beneath SW chamfer, west wing, SE chamfer, east wing
  drawSouthFacadePlinth(ctx, CHAMFER_SW_2D.x1, CHAMFER_SW_2D.z1, CHAMFER_SW_2D.x2, CHAMFER_SW_2D.z2, 1.95, 2);
  drawSouthFacadePlinth(ctx, CHAMFER_SW_2D.x2, CHAMFER_SW_2D.z2, -9.85, BOUNDS_2D.southWingWallZ, 1.95, 3);
  drawSouthFacadePlinth(ctx, 9.80, BOUNDS_2D.southWingWallZ, CHAMFER_SE_2D.x2, CHAMFER_SE_2D.z2, 1.95, 3);
  drawSouthFacadePlinth(ctx, CHAMFER_SE_2D.x2, CHAMFER_SE_2D.z2, CHAMFER_SE_2D.x1, CHAMFER_SE_2D.z1, 1.95, 2);

  // Stepped corner wing walls closing NW/NE jogs cleanly
  drawWallSegment(ctx, { axis: 'z', at: -20.85, from: BOUNDS_2D.minZ, to: BOUNDS_2D.minZ + 0.85, t: 0.48, doors: [] }, WALL_HEIGHT);
  drawWallSegment(ctx, { axis: 'z', at: 23.05, from: BOUNDS_2D.minZ, to: BOUNDS_2D.minZ + 0.85, t: 0.48, doors: [] }, WALL_HEIGHT);

  const sortedWalls = [...plan.walls].sort((a, b) => a.at - b.at);
  for (const w of sortedWalls) {
    drawWallSegment(ctx, w, WALL_HEIGHT);
  }

  drawBeveledCornerWall(
    ctx,
    CHAMFER_SW_2D.x1,
    CHAMFER_SW_2D.z1,
    CHAMFER_SW_2D.x2,
    CHAMFER_SW_2D.z2,
    0.48,
    WALL_HEIGHT,
  );
  drawBeveledCornerWall(
    ctx,
    CHAMFER_SE_2D.x1,
    CHAMFER_SE_2D.z1,
    CHAMFER_SE_2D.x2,
    CHAMFER_SE_2D.z2,
    0.48,
    WALL_HEIGHT,
  );

  // Reception Concave Arched North Wall + Twin Exterior Flanking Staircases
  drawReceptionArchedWall(ctx, WALL_HEIGHT);
  drawExteriorSideStaircase(
    ctx,
    EXTERIOR_STAIRS_2D.west.minX,
    EXTERIOR_STAIRS_2D.west.maxX,
    EXTERIOR_STAIRS_2D.west.minZ,
    EXTERIOR_STAIRS_2D.west.maxZ,
  );
  drawExteriorSideStaircase(
    ctx,
    EXTERIOR_STAIRS_2D.east.minX,
    EXTERIOR_STAIRS_2D.east.maxX,
    EXTERIOR_STAIRS_2D.east.minZ,
    EXTERIOR_STAIRS_2D.east.maxZ,
  );

  // True circular radial CEO Brain Core Rotunda
  drawRotundaWall(
    ctx,
    ROTUNDA_2D.cx,
    ROTUNDA_2D.cz,
    ROTUNDA_2D.rOuter,
    ROTUNDA_2D.rWallThickness,
    WALL_HEIGHT,
  );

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

// ── Exterior Cobblestone Courtyard Walkway Ring (Stage C extends full campus) ──
function paintExteriorCourtyard(ctx: CanvasRenderingContext2D): void {
  const minX = -26.5;
  const maxX = 29.0;
  const minZ = -22.2;
  const maxZ = 23.6;

  ctx.fillStyle = '#6A6562';
  ctx.fillRect(minX, minZ, maxX - minX, maxZ - minZ);

  // Subtle stone walkway joint lines at 2.2u spacing
  ctx.strokeStyle = '#4B4643';
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  for (let x = minX; x <= maxX; x += 2.2) {
    ctx.moveTo(x, minZ); ctx.lineTo(x, maxZ);
  }
  for (let z = minZ; z <= maxZ; z += 2.2) {
    ctx.moveTo(minX, z); ctx.lineTo(maxX, z);
  }
  ctx.stroke();

  // Sandstone south plaza apron outside Main Entrance
  ctx.fillStyle = '#C9A889';
  ctx.fillRect(-3.6, 20.5, 7.2, 7.35);

  ctx.strokeStyle = '#46413E';
  ctx.lineWidth = 0.16;
  ctx.strokeRect(minX, minZ, maxX - minX, maxZ - minZ);
}

