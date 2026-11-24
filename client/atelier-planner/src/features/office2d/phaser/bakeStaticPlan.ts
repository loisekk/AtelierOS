import { BOUNDS_2D } from './premium/planGeometry';
import { paintPremiumPlan, paintLayeredPlan } from './premium/paintPremiumPlan';
import type { LayeredPlanRender } from './premium/paintPremiumPlan';
import type { PlacedItemMeta } from '../../ai-agents/types';

/** ── Reference A Static Plan Bake ───────────────────────────────────────
 *  paintPremiumPlan renders the complete architectural MODEL:
 *    · 3-column office geometry strictly aligned with AtelierOS Pixel 2d.png
 *    · circular CEO rotunda dais at (0.0, -12.86)
 *    · grand entrance stairs extending south from Reception
 *    · room floors with authentic wood / carpet / tile materials
 *    · two-face extruded walls with door openings & beveled corners
 *    · lush exterior landscaping, cobblestone courtyard, and surrounding trees
 *  into an offscreen canvas once, displayed by Phaser as a single high-performance image. */

export const PLAN_PPU = 48;      // bake px per world unit
export const PLAN_MARGIN = 8.5;  // world units margin for exterior trees and pavement

const w = (BOUNDS_2D.maxX - BOUNDS_2D.minX) + PLAN_MARGIN * 2;
const h = (BOUNDS_2D.maxZ - BOUNDS_2D.minZ) + PLAN_MARGIN * 2;
export const PLAN_WORLD = {
  minX: BOUNDS_2D.minX - PLAN_MARGIN,
  minZ: BOUNDS_2D.minZ - PLAN_MARGIN,
  w,
  h,
  maxX: BOUNDS_2D.maxX + PLAN_MARGIN,
  maxZ: BOUNDS_2D.maxZ + PLAN_MARGIN,
};

export function bakeStaticPlan(items: PlacedItemMeta[]): HTMLCanvasElement {
  const bw = Math.round(PLAN_WORLD.w * PLAN_PPU);
  const bh = Math.round(PLAN_WORLD.h * PLAN_PPU);
  const c = document.createElement('canvas');
  c.width = bw;
  c.height = bh;
  paintPremiumPlan(c.getContext('2d')!, items, PLAN_PPU, PLAN_WORLD);
  return c;
}

export function bakeLayeredStaticPlan(): LayeredPlanRender {
  return paintLayeredPlan(PLAN_PPU, PLAN_WORLD);
}
