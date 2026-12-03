import { CAMPUS_WORLD } from './premium/planGeometry';
import { paintPremiumPlan, paintLayeredPlan } from './premium/paintPremiumPlan';
import type { LayeredPlanRender } from './premium/paintPremiumPlan';
import type { PlacedItemMeta } from '../../ai-agents/types';

/** ── Static Plan Bake (v1 Master Campus Grid) ───────────────────────────
 *  Uses PLAN_PPU = 32 (exact 2x integer multiple of 16x16 logical tiles) over
 *  the complete AtelierOS Pixel 2d-v1.png campus bounds (76.10u x 51.65u). */

export const PLAN_PPU = 32; // exact 2x nearest-neighbor multiple of LOGICAL_FLOOR_PPU (16)
export const PLAN_MARGIN = 0;

export const PLAN_WORLD = {
  minX: CAMPUS_WORLD.minX,
  minZ: CAMPUS_WORLD.minZ,
  w: CAMPUS_WORLD.w,
  h: CAMPUS_WORLD.h,
  maxX: CAMPUS_WORLD.maxX,
  maxZ: CAMPUS_WORLD.maxZ,
};

export function bakeStaticPlan(items: PlacedItemMeta[], ppu = PLAN_PPU): HTMLCanvasElement {
  const bw = Math.round(PLAN_WORLD.w * ppu);
  const bh = Math.round(PLAN_WORLD.h * ppu);
  const c = document.createElement('canvas');
  c.width = bw;
  c.height = bh;
  paintPremiumPlan(c.getContext('2d')!, items, ppu, PLAN_WORLD);
  return c;
}

export function bakeLayeredStaticPlan(): LayeredPlanRender {
  return paintLayeredPlan(PLAN_PPU, PLAN_WORLD);
}
