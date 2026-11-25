/** ── Reusable Pixel-Art Floor Tile Library ────────────────────────────────
 *  Constructs modular, pixel-aligned (16×16 native logical pixels per 1.0u)
 *  flooring assets on integer pixel buffers with zero anti-aliasing and zero
 *  uncontrolled Math.random().
 *
 *  Assets provided per material:
 *    · Structural tiles (Layer 02): 8 vertical wood plank variants,
 *      6 horizontal corridor plank variants, 6 stone paver variants,
 *      4 woven carpet variants, 4 walnut parquet variants
 *    · Surface variation overlays (Layer 03): grain accents, wood knots,
 *      stone mineral speckles, carpet twill texture, Atelier 'A' vestibule
 *      emblem, Brain Core concentric lavender rings
 *    · Edge & transition tiles (Layer 04): wall-edge borders, inner/outer
 *      corners, 45° chamfer border strips, doorway threshold sills,
 *      inset border trim frames
 *    · Combined Phaser-compatible Floor Tileset Atlas (createFloorTilesetAtlas) */

import { P2 } from './palette';
import { FLOOR_MATERIALS, LOGICAL_FLOOR_PPU } from './floorMaterials';
import type { FloorColorRamp, FloorMaterialDef } from './floorMaterials';

export const TILE_PX = LOGICAL_FLOOR_PPU; // 16×16 native tile dimensions

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = parseInt(clean.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Deterministic integer hash for pixel-art tile details */
export function hashInt(a: number, b: number, c = 0): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

interface ParsedRamp {
  base: RGB;
  alt: RGB;
  light: RGB;
  highlight: RGB;
  shadow: RGB;
  seam: RGB;
  deepSeam: RGB;
  grain: RGB;
  knot: RGB;
}

function parseRamp(r: FloorColorRamp): ParsedRamp {
  return {
    base: hexToRgb(r.base),
    alt: hexToRgb(r.alt),
    light: hexToRgb(r.light),
    highlight: hexToRgb(r.highlight),
    shadow: hexToRgb(r.shadow),
    seam: hexToRgb(r.seam),
    deepSeam: hexToRgb(r.deepSeam),
    grain: hexToRgb(r.grain),
    knot: hexToRgb(r.knot),
  };
}

/** Integer pixel buffer that flushes into an offscreen 16×16 canvas */
class PixelCanvas {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray;

  constructor(w = TILE_PX, h = TILE_PX) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  set(x: number, y: number, rgb: RGB, alpha = 255): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.data[i] = rgb[0];
    this.data[i + 1] = rgb[1];
    this.data[i + 2] = rgb[2];
    this.data[i + 3] = alpha;
  }

  blend(x: number, y: number, rgb: RGB, alphaFrac: number): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    const a = this.data[i + 3] / 255;
    if (a === 0) {
      this.set(x, y, rgb, Math.round(alphaFrac * 255));
      return;
    }
    this.data[i] = Math.round(this.data[i] * (1 - alphaFrac) + rgb[0] * alphaFrac);
    this.data[i + 1] = Math.round(this.data[i + 1] * (1 - alphaFrac) + rgb[1] * alphaFrac);
    this.data[i + 2] = Math.round(this.data[i + 2] * (1 - alphaFrac) + rgb[2] * alphaFrac);
    this.data[i + 3] = Math.min(255, Math.max(this.data[i + 3], Math.round(alphaFrac * 255)));
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: RGB, alpha = 255): void {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        this.set(xx, yy, rgb, alpha);
      }
    }
  }

  toCanvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    const img = ctx.createImageData(this.w, this.h);
    img.data.set(this.data);
    ctx.putImageData(img, 0, 0);
    return c;
  }
}

export interface TilePair {
  structural: HTMLCanvasElement;
  variation: HTMLCanvasElement;
}

// ── Vertical Wood Plank Generator (Two 8px Planks per 16×16 Tile) ───────
interface WoodPlankSpec {
  leftCuts: number[];
  rightCuts: number[];
  leftTones: ('base' | 'alt' | 'light' | 'shadow')[];
  rightTones: ('base' | 'alt' | 'light' | 'shadow')[];
  hasKnot?: { x: number; y: number };
  extraGrain?: boolean;
}

const VERTICAL_SPECS: Record<string, WoodPlankSpec> = {
  v_std_a: {
    leftCuts: [5],
    rightCuts: [12],
    leftTones: ['base', 'alt'],
    rightTones: ['light', 'base'],
  },
  v_std_b: {
    leftCuts: [11],
    rightCuts: [3],
    leftTones: ['alt', 'light'],
    rightTones: ['shadow', 'base'],
  },
  v_long: {
    leftCuts: [],
    rightCuts: [14],
    leftTones: ['light'],
    rightTones: ['base', 'alt'],
    extraGrain: true,
  },
  v_split: {
    leftCuts: [3, 12],
    rightCuts: [7],
    leftTones: ['shadow', 'base', 'light'],
    rightTones: ['alt', 'shadow'],
  },
  v_light: {
    leftCuts: [8],
    rightCuts: [1],
    leftTones: ['light', 'base'],
    rightTones: ['base', 'light'],
  },
  v_shadow: {
    leftCuts: [14],
    rightCuts: [6],
    leftTones: ['shadow', 'alt'],
    rightTones: ['alt', 'shadow'],
  },
  v_grain: {
    leftCuts: [],
    rightCuts: [9],
    leftTones: ['base'],
    rightTones: ['alt', 'light'],
    extraGrain: true,
  },
  v_knot: {
    leftCuts: [4],
    rightCuts: [11],
    leftTones: ['base', 'light'],
    rightTones: ['alt', 'base'],
    hasKnot: { x: 4, y: 10 },
    extraGrain: true,
  },
};

function renderVerticalWoodTile(ramp: ParsedRamp, spec: WoodPlankSpec, seed: number): TilePair {
  const s = new PixelCanvas(TILE_PX, TILE_PX);
  const v = new PixelCanvas(TILE_PX, TILE_PX);

  const pickTone = (t: 'base' | 'alt' | 'light' | 'shadow'): RGB => ramp[t];

  const paintColumnPlank = (x0: number, cuts: number[], tones: ('base' | 'alt' | 'light' | 'shadow')[], colIdx: number) => {
    const boundaries = [0, ...cuts, TILE_PX];
    for (let seg = 0; seg < boundaries.length - 1; seg++) {
      const y0 = boundaries[seg];
      const y1 = boundaries[seg + 1];
      const bodyRgb = pickTone(tones[seg % tones.length]);

      for (let y = y0; y < y1; y++) {
        for (let dx = 0; dx < 8; dx++) {
          const x = x0 + dx;
          if (dx === 0) {
            // Left vertical plank seam (1px soft seam)
            s.set(x, y, mixRgb(bodyRgb, ramp.seam, 0.72));
          } else if (dx === 1) {
            // Subtle warm left bevel broken gently along board
            const bevel = hashInt(x, y, seed + colIdx) % 2 === 0 ? bodyRgb : mixRgb(bodyRgb, ramp.light, 0.28);
            s.set(x, y, bevel);
          } else if (dx === 7) {
            // Right edge gentle plank shade
            s.set(x, y, mixRgb(bodyRgb, ramp.shadow, 0.28));
          } else {
            s.set(x, y, bodyRgb);
          }
        }
      }

      // Horizontal board end-joint seam & delicate upper bevel highlight
      if (seg > 0) {
        for (let dx = 0; dx < 8; dx++) {
          const x = x0 + dx;
          if (dx === 0) {
            s.set(x, y0, mixRgb(ramp.seam, ramp.deepSeam, 0.45));
          } else if (dx === 7) {
            s.set(x, y0, ramp.seam);
          } else {
            s.set(x, y0, ramp.seam);
            if (y0 + 1 < TILE_PX) {
              v.set(x, y0 + 1, mixRgb(bodyRgb, ramp.highlight, 0.30), 115);
            }
          }
        }
      }
    }
  };

  paintColumnPlank(0, spec.leftCuts, spec.leftTones, 0);
  paintColumnPlank(8, spec.rightCuts, spec.rightTones, 1);

  // Layer 03: Controlled subtle wood grain streaks
  const streakCount = spec.extraGrain ? 4 : 2;
  for (let i = 0; i < streakCount; i++) {
    const h = hashInt(seed, i, 77);
    const col = h % 2 === 0 ? 0 : 8;
    const gx = col + 2 + ((h >>> 3) % 4);
    const gy = (h >>> 6) % (TILE_PX - 3);
    const len = 2 + ((h >>> 10) % 2);
    const gColor = (h >>> 12) % 3 === 0 ? ramp.light : ramp.grain;
    for (let dy = 0; dy < len; dy++) {
      if (gy + dy < TILE_PX) {
        v.set(gx, gy + dy, gColor, 95);
      }
    }
  }

  // Optional subtle wood knot imperfection
  if (spec.hasKnot) {
    const { x, y } = spec.hasKnot;
    v.set(x, y, ramp.knot, 125);
    v.set(x + 1, y, ramp.grain, 110);
    v.set(x, y + 1, ramp.grain, 100);
  }

  return { structural: s.toCanvas(), variation: v.toCanvas() };
}

// ── Horizontal Wood Plank Generator (For Corridors & Passages) ──────────
interface HPlankSpec {
  topCuts: number[];
  botCuts: number[];
  topTones: ('base' | 'alt' | 'light' | 'shadow')[];
  botTones: ('base' | 'alt' | 'light' | 'shadow')[];
}

const HORIZONTAL_SPECS: Record<string, HPlankSpec> = {
  h_std_a: { topCuts: [5], botCuts: [12], topTones: ['base', 'alt'], botTones: ['light', 'base'] },
  h_std_b: { topCuts: [11], botCuts: [3], topTones: ['light', 'base'], botTones: ['shadow', 'alt'] },
  h_long: { topCuts: [], botCuts: [14], topTones: ['base'], botTones: ['alt', 'light'] },
  h_split: { topCuts: [3, 12], botCuts: [8], topTones: ['shadow', 'base', 'light'], botTones: ['base', 'shadow'] },
  h_light: { topCuts: [7], botCuts: [1], topTones: ['light', 'base'], botTones: ['base', 'light'] },
  h_shadow: { topCuts: [13], botCuts: [6], topTones: ['shadow', 'alt'], botTones: ['alt', 'shadow'] },
};

function renderHorizontalWoodTile(ramp: ParsedRamp, spec: HPlankSpec, seed: number): TilePair {
  const s = new PixelCanvas(TILE_PX, TILE_PX);
  const v = new PixelCanvas(TILE_PX, TILE_PX);

  const paintRowPlank = (y0: number, cuts: number[], tones: ('base' | 'alt' | 'light' | 'shadow')[], rowIdx: number) => {
    const boundaries = [0, ...cuts, TILE_PX];
    for (let seg = 0; seg < boundaries.length - 1; seg++) {
      const x0 = boundaries[seg];
      const x1 = boundaries[seg + 1];
      const bodyRgb = ramp[tones[seg % tones.length]];

      for (let x = x0; x < x1; x++) {
        for (let dy = 0; dy < 8; dy++) {
          const y = y0 + dy;
          if (dy === 0) {
            s.set(x, y, mixRgb(bodyRgb, ramp.seam, 0.36));
          } else if (dy === 1) {
            const bevel = hashInt(x, y, seed + rowIdx) % 3 === 0 ? bodyRgb : mixRgb(bodyRgb, ramp.light, 0.18);
            s.set(x, y, bevel);
          } else if (dy === 7) {
            s.set(x, y, mixRgb(bodyRgb, ramp.shadow, 0.18));
          } else {
            s.set(x, y, bodyRgb);
          }
        }
      }

      if (seg > 0) {
        for (let dy = 0; dy < 8; dy++) {
          const y = y0 + dy;
          s.set(x0, y, mixRgb(bodyRgb, ramp.seam, 0.44));
          if (dy > 0 && dy < 7 && x0 + 1 < TILE_PX) {
            v.set(x0 + 1, y, mixRgb(bodyRgb, ramp.highlight, 0.20), 85);
          }
        }
      }
    }
  };

  paintRowPlank(0, spec.topCuts, spec.topTones, 0);
  paintRowPlank(8, spec.botCuts, spec.botTones, 1);

  for (let i = 0; i < 2; i++) {
    const h = hashInt(seed, i, 91);
    const row = h % 2 === 0 ? 0 : 8;
    const gy = row + 2 + ((h >>> 3) % 4);
    const gx = (h >>> 6) % (TILE_PX - 3);
    const len = 2 + ((h >>> 10) % 2);
    for (let dx = 0; dx < len; dx++) {
      v.set(gx + dx, gy, (h >>> 12) % 2 === 0 ? ramp.grain : ramp.light, 90);
    }
  }

  return { structural: s.toCanvas(), variation: v.toCanvas() };
}

// ── Stone Tile Generator (Ashlar Slate-Limestone Pavers) ────────────────
function renderStoneTile(ramp: ParsedRamp, variant: string, seed: number): TilePair {
  const s = new PixelCanvas(TILE_PX, TILE_PX);
  const v = new PixelCanvas(TILE_PX, TILE_PX);

  const toneForBlock = (bx: number, by: number): RGB => {
    const idx = (bx + by * 2 + seed) % 4;
    if (variant === 'stone_light') return idx % 2 === 0 ? ramp.light : ramp.base;
    if (variant === 'stone_shadow') return idx % 2 === 0 ? ramp.shadow : ramp.alt;
    if (idx === 0) return ramp.base;
    if (idx === 1) return ramp.alt;
    if (idx === 2) return mixRgb(ramp.base, ramp.light, 0.45);
    return mixRgb(ramp.alt, ramp.shadow, 0.45);
  };

  // Top row blocks: x in [0..7] and [8..15], Bottom row staggered by 4px
  const paintBlock = (x0: number, y0: number, bw: number, bh: number, rgb: RGB) => {
    for (let dy = 0; dy < bh; dy++) {
      for (let dx = 0; dx < bw; dx++) {
        const x = (x0 + dx) % TILE_PX;
        const y = y0 + dy;
        if (dx === 0 || dy === 0) {
          s.set(x, y, ramp.seam);
        } else if (dy === 1 || dx === 1) {
          s.set(x, y, mixRgb(rgb, ramp.light, 0.42));
        } else if (dy === bh - 1 || dx === bw - 1) {
          s.set(x, y, mixRgb(rgb, ramp.shadow, 0.45));
        } else {
          s.set(x, y, rgb);
        }
      }
    }
  };

  paintBlock(0, 0, 8, 8, toneForBlock(0, 0));
  paintBlock(8, 0, 8, 8, toneForBlock(1, 0));
  paintBlock(4, 8, 8, 8, toneForBlock(0, 1));
  paintBlock(12, 8, 8, 8, toneForBlock(1, 1));

  // Subtle mineral speckles & micro seam wear in variation layer
  const count = variant === 'stone_speckle' ? 6 : 3;
  for (let i = 0; i < count; i++) {
    const h = hashInt(seed, i, 33);
    const px = 2 + (h % 12);
    const py = 2 + ((h >>> 4) % 12);
    if (px % 8 > 1 && py % 8 > 1) {
      v.set(px, py, (h >>> 8) % 2 === 0 ? ramp.light : ramp.shadow, 130);
    }
  }
  if (variant === 'stone_seam') {
    v.set(5, 3, ramp.seam, 180);
    v.set(6, 4, ramp.seam, 160);
    v.set(11, 11, ramp.seam, 175);
  }

  return { structural: s.toCanvas(), variation: v.toCanvas() };
}

// ── Woven Carpet Generator (Command Hub Central Mat) ────────────────────
function renderCarpetTile(ramp: ParsedRamp, variant: string, seed: number): TilePair {
  const s = new PixelCanvas(TILE_PX, TILE_PX);
  const v = new PixelCanvas(TILE_PX, TILE_PX);

  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      // Subtle 2×2 basketweave / twill structural pattern
      const cell = ((x >> 1) + (y >> 1)) % 2;
      const stripe = (x + y) % 4 === 0;
      let col = cell === 0 ? ramp.base : ramp.alt;
      if (variant === 'carpet_b' && stripe) col = mixRgb(col, ramp.shadow, 0.35);
      s.set(x, y, col);

      if (variant === 'carpet_weave' && (x + y * 2) % 4 === 0) {
        v.set(x, y, mixRgb(ramp.base, ramp.light, 0.35), 75);
      } else if (variant === 'carpet_soft' && hashInt(x, y, seed) % 7 === 0) {
        v.set(x, y, ramp.shadow, 70);
      }
    }
  }

  return { structural: s.toCanvas(), variation: v.toCanvas() };
}

// ── Walnut Parquet Generator (Meeting Room Central Inlay) ────────────────
function renderParquetTile(ramp: ParsedRamp, variant: string, seed: number): TilePair {
  const specMap: Record<string, WoodPlankSpec> = {
    parquet_a: VERTICAL_SPECS.v_std_a,
    parquet_b: VERTICAL_SPECS.v_std_b,
    parquet_light: VERTICAL_SPECS.v_light,
    parquet_shadow: VERTICAL_SPECS.v_shadow,
  };
  return renderVerticalWoodTile(ramp, specMap[variant] ?? VERTICAL_SPECS.v_std_a, seed);
}

// ── Specialized Tile Library Cache ──────────────────────────────────────
export class FloorTileLibrary {
  private cache = new Map<string, TilePair>();
  private atlasCanvas: HTMLCanvasElement | null = null;

  getTile(material: FloorMaterialDef, variantKey: string): TilePair {
    const key = `${material.id}:${variantKey}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const ramp = parseRamp(material.ramp);
    const seed = hashInt(material.id.length, variantKey.charCodeAt(0) + variantKey.length * 17, 101);
    let pair: TilePair;

    if (material.pattern.kind === 'vertical_planks') {
      pair = renderVerticalWoodTile(ramp, VERTICAL_SPECS[variantKey] ?? VERTICAL_SPECS.v_std_a, seed);
    } else if (material.pattern.kind === 'horizontal_planks') {
      pair = renderHorizontalWoodTile(ramp, HORIZONTAL_SPECS[variantKey] ?? HORIZONTAL_SPECS.h_std_a, seed);
    } else if (material.pattern.kind === 'stone_pavers') {
      pair = renderStoneTile(ramp, variantKey, seed);
    } else if (material.pattern.kind === 'woven_carpet') {
      pair = renderCarpetTile(ramp, variantKey, seed);
    } else if (material.pattern.kind === 'walnut_parquet') {
      pair = renderParquetTile(ramp, variantKey, seed);
    } else {
      pair = renderStoneTile(ramp, 'stone_std_a', seed);
    }

    this.cache.set(key, pair);
    return pair;
  }

  /** Builds a reusable Phaser sprite-sheet atlas containing all 16×16 floor variants */
  createFloorTilesetAtlas(): HTMLCanvasElement {
    if (this.atlasCanvas) return this.atlasCanvas;
    const cols = 8;
    const matList = Object.values(FLOOR_MATERIALS).filter(m => m.pattern.kind !== 'rotunda_dais');
    const rows = matList.length;
    const atlas = document.createElement('canvas');
    atlas.width = cols * TILE_PX;
    atlas.height = rows * TILE_PX;
    const ctx = atlas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;

    matList.forEach((mat, row) => {
      mat.tileVariantKeys.slice(0, cols).forEach((vk, col) => {
        const pair = this.getTile(mat, vk);
        ctx.drawImage(pair.structural, col * TILE_PX, row * TILE_PX);
        ctx.drawImage(pair.variation, col * TILE_PX, row * TILE_PX);
      });
    });

    this.atlasCanvas = atlas;
    return atlas;
  }
}

export const floorTileLibrary = new FloorTileLibrary();

// ── Specialized Composite Pixel Buffers (Brain Core & Reception) ────────

/** Generates the 5-layer pixel buffers for the elliptical perspective CEO Brain Core dais */
export function buildRotundaFloorBuffers(
  cx: number,
  cz: number,
  rxWallInner: number,
  ryWallInner: number,
  rxDais: number,
  ryDais: number,
  daisCz: number,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
): {
  layer01: HTMLCanvasElement;
  layer02: HTMLCanvasElement;
  layer03: HTMLCanvasElement;
  layer04: HTMLCanvasElement;
  layer05: HTMLCanvasElement;
  widthPx: number;
  heightPx: number;
} {
  const widthPx = Math.round((bounds.maxX - bounds.minX) * TILE_PX);
  const heightPx = Math.round((bounds.maxZ - bounds.minZ) * TILE_PX);

  const l1 = new PixelCanvas(widthPx, heightPx);
  const l2 = new PixelCanvas(widthPx, heightPx);
  const l3 = new PixelCanvas(widthPx, heightPx);
  const l4 = new PixelCanvas(widthPx, heightPx);
  const l5 = new PixelCanvas(widthPx, heightPx);

  const daisRamp = parseRamp(FLOOR_MATERIALS.specialized_brain_rotunda.ramp);
  const ringRamp = parseRamp(P2.floorRamps.brain_outer_ring);
  const rimHighlight = hexToRgb('#D7B6C8');
  const rimMid = hexToRgb('#9B7587');
  const rimShadow = hexToRgb('#3D2733');
  const ringGold = hexToRgb('#F2C87B');
  const ringGlowSoft = hexToRgb('#D196F2');
  const ringGlowBright = hexToRgb('#F4C8FF');
  const coreViolet = hexToRgb('#BA66EF');

  const rimScaleOuter = 1.05;
  const rimScaleInner = 0.96;

  for (let py = 0; py < heightPx; py++) {
    const wz = bounds.minZ + (py + 0.5) / TILE_PX;
    for (let px = 0; px < widthPx; px++) {
      const wx = bounds.minX + (px + 0.5) / TILE_PX;
      const dx = wx - cx;
      const dzWall = wz - cz;
      const wallNorm = Math.hypot(dx / rxWallInner, dzWall / ryWallInner);
      if (wallNorm > 1.0) continue;

      const dzDais = wz - daisCz;
      const daisNorm = Math.hypot(dx / rxDais, dzDais / ryDais);

      const angle = Math.atan2(dzWall / ryWallInner, dx / rxWallInner);
      const segAngle = ((angle + Math.PI) / (Math.PI * 2)) * 28;
      const segIdx = Math.floor(segAngle);
      const isRadialJoint = Math.abs(segAngle - Math.round(segAngle)) < 0.055;

      // Layer 01: Base material
      if (daisNorm <= rimScaleInner) {
        const coreT = Math.max(0, 1 - daisNorm / rimScaleInner);
        const baseColor = mixRgb(daisRamp.deepSeam, daisRamp.base, 0.48 + 0.52 * coreT);
        l1.set(px, py, baseColor);

        // Layer 02: Crisp 8x8 pixel tiles inside dais with radiant center illumination
        const tileX = Math.floor(px / 8);
        const tileY = Math.floor(py / 8);
        const lx = px % 8;
        const ly = py % 8;
        const tileHash = hashInt(tileX, tileY, 404) % 4;
        let paver = tileHash === 0 ? daisRamp.base : tileHash === 1 ? daisRamp.alt : tileHash === 2 ? daisRamp.light : daisRamp.shadow;
        if (daisNorm < 0.78) {
          paver = mixRgb(paver, coreViolet, (1 - daisNorm / 0.78) * 0.48);
        }
        if (lx === 0 || ly === 0) {
          l2.set(px, py, mixRgb(paver, daisRamp.seam, 0.30), 220);
        } else {
          l2.set(px, py, paver, 230);
        }

        // Layer 03: Outer golden ring + inner concentric glowing lavender rings
        if (Math.abs(daisNorm - 0.88) < 0.015) {
          const isTick = (segIdx % 2 === 0) || Math.abs(daisNorm - 0.88) < 0.008;
          if (isTick) l3.set(px, py, ringGold, 205);
        }
        const ringFracs = [0.68, 0.48];
        for (let ri = 0; ri < ringFracs.length; ri++) {
          if (Math.abs(daisNorm - ringFracs[ri]) < 0.018) {
            const c = ri === 0 ? ringGlowSoft : ringGlowBright;
            l3.set(px, py, c, ri === 0 ? 160 : 185);
          }
        }
        if (daisNorm > 0.28 && daisNorm < 0.87 && (Math.abs(dx) < 0.045 || Math.abs(dzDais) < 0.045)) {
          l3.set(px, py, ringGlowSoft, 75);
        }
      } else if (daisNorm <= rimScaleOuter) {
        l1.set(px, py, ringRamp.base);
        const rimT = (daisNorm - rimScaleInner) / (rimScaleOuter - rimScaleInner);
        if (isRadialJoint) {
          l4.set(px, py, mixRgb(rimMid, rimShadow, 0.55), 225);
        } else if (rimT < 0.28) {
          l4.set(px, py, rimHighlight, 230);
        } else if (rimT < 0.72) {
          l4.set(px, py, rimMid, 230);
        } else {
          l4.set(px, py, rimShadow, 230);
        }
      } else {
        // Outer curved console gallery ring between dais rim and concave inner wall
        l1.set(px, py, ringRamp.base);
        const ringBandT = (daisNorm - rimScaleOuter) / Math.max(0.1, 1.45 - rimScaleOuter);
        const band = ringBandT > 0.5 ? 1 : 0;
        const blockHash = (segIdx + band) % 3;
        const col = blockHash === 0 ? ringRamp.base : blockHash === 1 ? ringRamp.alt : ringRamp.light;
        if (isRadialJoint || Math.abs(ringBandT - 0.5) < 0.03) {
          l2.set(px, py, ringRamp.seam, 235);
        } else {
          l2.set(px, py, col, 235);
        }
        if (daisNorm < rimScaleOuter + 0.08) {
          const sh = 1 - (daisNorm - rimScaleOuter) / 0.08;
          l5.set(px, py, [22, 14, 24], Math.round(sh * 95));
        }
      }

      if (wallNorm > 0.90) {
        const wallSh = (wallNorm - 0.90) / 0.10;
        l5.blend(px, py, [24, 15, 22], wallSh * 0.26);
      }
    }
  }

  return {
    layer01: l1.toCanvas(),
    layer02: l2.toCanvas(),
    layer03: l3.toCanvas(),
    layer04: l4.toCanvas(),
    layer05: l5.toCanvas(),
    widthPx,
    heightPx,
  };
}

/** Generates the 23x23 pixel-art Atelier chevron emblem for Reception stone mat */
export function buildReceptionEmblemTile(): HTMLCanvasElement {
  const W = 23;
  const H = 23;
  const buf = new PixelCanvas(W, H);
  const stoneLight = hexToRgb('#F2DEC6');
  const stoneWarm = hexToRgb('#DFC8AF');
  const stoneShadow = hexToRgb('#5A484B');

  const pattern = [
    '.......................',
    '..........HHH..........',
    '.........HWWWH.........',
    '........HHSSSHH........',
    '.......HHSS.SSHH.......',
    '......HHS.....SHH......',
    '.....HHS...H...SHH.....',
    '....HHS...HHH...SHH....',
    '....HS...HWWWH...SH....',
    '...HHS..HHSSSHH..SHH...',
    '...HS...HS...SH...SH...',
    '..HHS..HH..H..HH..SHH..',
    '..HS...HS.HHH.SH...SH..',
    '.HHS..HH.HSSSH.HH..SHH.',
    '.HS..HH..SSSSS..HH..SH.',
    '.HHHHH..HHHHHHH..HHHHH.',
    '.SSSSS..SSSSSSS..SSSSS.',
    '..HWWWH.HWW.WWWH.HWWWH.',
    '..SSSSS.SSS.SSSS.SSSSS.',
    '.......................',
    '.......................',
    '.......................',
    '.......................',
  ];

  for (let y = 0; y < H; y++) {
    const row = pattern[y] ?? '';
    for (let x = 0; x < W; x++) {
      const ch = row[x];
      if (ch === 'H') buf.set(x, y, stoneLight, 240);
      else if (ch === 'W') buf.set(x, y, stoneWarm, 235);
      else if (ch === 'S') buf.set(x, y, stoneShadow, 210);
    }
  }
  return buf.toCanvas();
}
