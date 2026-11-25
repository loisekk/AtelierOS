/** ── Premium sheet painter (AtelierOS Pixel 2d-v1 Reconstruction) ──────────
 *  Strictly aligned with AtelierOS Pixel 2d-v1.png:
 *    1. Foundation slab & drop shadows beneath chamfered campus footprint
 *    2. 5-layer pixel-art room & corridor floors
 *    3. Doorway thresholds & corridor north terrace steps
 *    4. Multi-tier south facade plinths with recessed basement windows
 *    5. Two-face extruded sandstone walls (`0.72u` vertical elevation)
 *       with NW/NE corner jogs, outward West/East mid-wall jogs, and
 *       north roof buttresses + cornices
 *    6. Elliptical perspective-matched CEO Brain Core rotunda & concave
 *       niche wall + Reception arched dome & stepped forecourt balustrades */

import type { PlacedItemMeta } from '../../../ai-agents/types';
import {
  computePlanGeometry,
  ROTUNDA_2D,
  BOUNDS_2D,
  CHAMFER_SW_2D,
  CHAMFER_SE_2D,
  EXTERIOR_STAIRS_2D,
  NORTH_BUTTRESSES_2D,
  NORTH_CORNICES_2D,
  ENV_T,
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
  drawNorthRoofCorniceAndButtresses,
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

export function paintExteriorAndFoundation(
  ctx: CanvasRenderingContext2D,
  ppu: number,
  world: PlanWorldRect,
): void {
  const W = Math.round(world.w * ppu);
  const H = Math.round(world.h * ppu);

  ctx.clearRect(0, 0, W, H);

  ctx.save();
  ctx.setTransform(ppu, 0, 0, ppu, -world.minX * ppu, -world.minZ * ppu);
  drawFoundationSlab(
    ctx,
    BOUNDS_2D.minX,
    BOUNDS_2D.maxX,
    BOUNDS_2D.minZ,
    BOUNDS_2D.southWingWallZ,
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
  drawCorridorStepTransition(ctx, -7.45, -5.65, -6.75, 4);
  drawCorridorStepTransition(ctx, 5.65, 7.50, -6.75, 4);

  // ── LAYER 04 & 05 (Arch): North Cornices, South Plinths, Walls, Bevels, Arch & Rotunda ─
  drawNorthRoofCorniceAndButtresses(ctx, NORTH_CORNICES_2D, NORTH_BUTTRESSES_2D);

  // Multi-tier south plinth facades beneath SW chamfer, west wing, SE chamfer, east wing
  drawSouthFacadePlinth(ctx, CHAMFER_SW_2D.x1, CHAMFER_SW_2D.z1, CHAMFER_SW_2D.x2, CHAMFER_SW_2D.z2, 2.65, 2);
  drawSouthFacadePlinth(ctx, CHAMFER_SW_2D.x2, CHAMFER_SW_2D.z2, -9.82, BOUNDS_2D.southWingWallZ, 2.65, 4);
  drawSouthFacadePlinth(ctx, 9.78, BOUNDS_2D.southWingWallZ, CHAMFER_SE_2D.x2, CHAMFER_SE_2D.z2, 2.65, 4);
  drawSouthFacadePlinth(ctx, CHAMFER_SE_2D.x2, CHAMFER_SE_2D.z2, CHAMFER_SE_2D.x1, CHAMFER_SE_2D.z1, 2.65, 2);

  // Stepped corner wing walls closing NW/NE jogs cleanly
  drawWallSegment(ctx, { axis: 'z', at: BOUNDS_2D.nwStepX, from: BOUNDS_2D.minZ, to: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, t: ENV_T, doors: [] }, WALL_HEIGHT);
  drawWallSegment(ctx, { axis: 'z', at: BOUNDS_2D.neStepX, from: BOUNDS_2D.minZ, to: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, t: ENV_T, doors: [] }, WALL_HEIGHT);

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
    ENV_T,
    WALL_HEIGHT,
  );
  drawBeveledCornerWall(
    ctx,
    CHAMFER_SE_2D.x1,
    CHAMFER_SE_2D.z1,
    CHAMFER_SE_2D.x2,
    CHAMFER_SE_2D.z2,
    ENV_T,
    WALL_HEIGHT,
  );

  // Reception Concave Arched North Dome, Stepped Forecourt & Twin Exterior Staircases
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

  // Elliptical perspective-matched CEO Brain Core Rotunda
  drawRotundaWall(
    ctx,
    ROTUNDA_2D.cx,
    ROTUNDA_2D.cz,
    ROTUNDA_2D.rxOuter,
    ROTUNDA_2D.rWallThickness,
    WALL_HEIGHT,
    ROTUNDA_2D.ryOuter,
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
  _items: PlacedItemMeta[],
  ppu: number,
  world: PlanWorldRect,
): void {
  paintExteriorAndFoundation(ctx, ppu, world);
  compositeFloorLayersToContext(ctx, ppu, world);
  paintArchitectureOverlay(ctx, ppu, world);
}
