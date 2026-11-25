import { BOUNDS_2D, CAMPUS_WORLD } from './planGeometry';

/**
 * Tile indices inside outdoor_tileset.png (16x8 grid of 16x16 tiles, 256x128 px).
 * Zero gradients: every tile is pure crisp pixel-art clusters rendered via a
 * standalone Phaser Tilemap + TilemapLayer (NOT nested inside a Container).
 */
export const OUTDOOR_TILE = {
  GRASS_A: 0,
  GRASS_B: 1,
  GRASS_SUN: 2,
  GRASS_DEEP: 3,
  GRASS_FLOWER: 4,
  DIRT_WARM: 5,
  DIRT_DEEP: 6,
  ABUTMENT_OCHRE: 7,
  SLAB_TL: 8,
  SLAB_TR: 9,
  SLAB_BL: 10,
  SLAB_BR: 11,
  CURB_N: 12,
  CURB_S: 13,
  CURB_W: 14,
  CURB_E: 15,
  PLAZA_A: 16,
  PLAZA_B: 17,
  PLAZA_C: 18,
  STEP_TRAIL_A: 20,
  STEP_TRAIL_B: 21,
  STEP_TRAIL_C: 22,
  BOARDWALK: 24,
  SOUTH_CURB_DIVIDER: 25,
  SLAB_ALT_COOL: 28,
  SLAB_ALT_WARM: 29,
} as const;

export const CAMPUS_TILEMAP_CONFIG = {
  tileSizePx: 32,
  tileMarginPx: 1,
  tileSpacingPx: 2,
  tileWorldSize: 1.0, // scale = 1 / 32 -> 1.0u per 32x32 extruded tile
  originX: -68.0,
  originZ: -46.0,
  cols: 140, // [-68.0, +72.0] seamless woodland fill behind sidebars & widescreen viewports
  rows: 96,  // [-46.0, +50.0]
} as const;

export const EXTENDED_CAMPUS_BOUNDS = {
  minX: CAMPUS_TILEMAP_CONFIG.originX,
  minZ: CAMPUS_TILEMAP_CONFIG.originZ,
  maxX: CAMPUS_TILEMAP_CONFIG.originX + CAMPUS_TILEMAP_CONFIG.cols * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
  maxZ: CAMPUS_TILEMAP_CONFIG.originZ + CAMPUS_TILEMAP_CONFIG.rows * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
  w: CAMPUS_TILEMAP_CONFIG.cols * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
  h: CAMPUS_TILEMAP_CONFIG.rows * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
} as const;

export const DEPTH_BAND = {
  TILEMAP_GROUND: 0.02,
  POND_WATER: 0.14,
  POND_DETAILS: 0.18,
  BRIDGE_DECK: 0.46,
  FLOOR_ART: 0.65,
  WALL_MOUNT_MIN: 1.55,
  WALL_MOUNT_MAX: 1.92,
  ENTITY_MIN: 2.00,
  ENTITY_MAX: 6.00,
  CANOPY_MIN: 6.50,
  CANOPY_MAX: 6.95,
  LAMP_GLOW: 7.20,
  UI_LABELS: 7.50,
} as const;

/** Map ground-contact Z coordinate cleanly onto continuous depth band [2.00, 6.00]. */
export function groundContactDepth(bottomZ: number, bias = 0): number {
  const t = Math.max(0, Math.min(1, (bottomZ - CAMPUS_WORLD.minZ) / CAMPUS_WORLD.h));
  return DEPTH_BAND.ENTITY_MIN + t * (DEPTH_BAND.ENTITY_MAX - DEPTH_BAND.ENTITY_MIN) + bias;
}

export function canopyDepth(bottomZ: number): number {
  const t = Math.max(0, Math.min(1, (bottomZ - CAMPUS_WORLD.minZ) / CAMPUS_WORLD.h));
  return DEPTH_BAND.CANOPY_MIN + t * (DEPTH_BAND.CANOPY_MAX - DEPTH_BAND.CANOPY_MIN);
}

export function wallMountDepth(z: number): number {
  const t = Math.max(0, Math.min(1, (z - CAMPUS_WORLD.minZ) / CAMPUS_WORLD.h));
  return DEPTH_BAND.WALL_MOUNT_MIN + t * (DEPTH_BAND.WALL_MOUNT_MAX - DEPTH_BAND.WALL_MOUNT_MIN);
}

function hashCell(c: number, r: number, seed = 0): number {
  const n = ((c * 374761393 + r * 668265263 + seed * 1442695041) | 0) >>> 0;
  const x = (n ^ (n >>> 13)) >>> 0;
  return ((x * 1274126177) >>> 0) / 4294967295;
}

function pointInsideWestTrail(x: number, z: number): boolean {
  if (z < 2.2 || z > 46.0) return false;
  // Slightly meandering cobblestone footpath south of west_info_kiosk
  const center = -31.35 + Math.sin((z - 2.2) * 0.22) * 1.15 - Math.max(0, Math.min(z, 28) - 16) * 0.08;
  const halfW = z > 18 ? 2.15 : 1.75;
  return Math.abs(x - center) <= halfW;
}

function pointInsideWalkwayRing(x: number, z: number): boolean {
  // North, West, East, SW/SE bevel-adjacent, and South stone walkways
  if (x >= -26.4 && x <= 29.0 && z >= -23.0 && z <= 24.4) {
    // Keep strictly outside building polygon footprint + subtle chamfer buffer
    const inMainRect = x >= BOUNDS_2D.minX && x <= BOUNDS_2D.maxX && z >= BOUNDS_2D.minZ && z <= BOUNDS_2D.maxZ;
    if (!inMainRect) return true;
    // Chamfer cut corners outside SW and SE walls become exterior walkways
    if (x < -19.1 && z > 13.7 && (x - (-22.35)) * 1.08 - (17.20 - z) < -0.1) return true;
    if (x > 21.3 && z > 13.7 && (24.55 - x) * 1.08 - (17.20 - z) < -0.1) return true;
    return true;
  }
  return false;
}

export type TreeVariant =
  | 'tree_oak_lg'
  | 'tree_oak_md'
  | 'tree_oak_sm'
  | 'pine_fab_01'
  | 'pine_fab_03'
  | 'pine_fab_05'
  | 'willow_fab_24'
  | 'sapling_fab_47'
  | 'sapling_fab_48'
  | 'oak_fab_09'
  | 'oak_fab_12'
  | 'oak_fab_15'
  | 'oak_fab_18'
  | 'oak_fab_52'
  | 'oak_fab_53'
  | 'oak_fab_54'
  | 'oak_fab_57'
  | 'oak_fab_58'
  | 'oak_fab_59'
  | 'oak_fab_62'
  | 'oak_fab_63'
  | 'oak_fab_64'
  | 'oak_fab_67'
  | 'oak_fab_68';

export interface TreeDef {
  id: string;
  size: 'lg' | 'md' | 'sm';
  x: number;
  z: number; // ground-contact root center
  variant?: TreeVariant;
}

export const FAB_CAMPUS_TEXTURES: string[] = [
  'pine_fab_01_trunk', 'pine_fab_01_canopy',
  'pine_fab_03_trunk', 'pine_fab_03_canopy',
  'pine_fab_05_trunk', 'pine_fab_05_canopy',
  'willow_fab_24_trunk', 'willow_fab_24_canopy',
  'sapling_fab_47_trunk', 'sapling_fab_47_canopy',
  'sapling_fab_48_trunk', 'sapling_fab_48_canopy',
  'oak_fab_09_trunk', 'oak_fab_09_canopy',
  'oak_fab_12_trunk', 'oak_fab_12_canopy',
  'oak_fab_15_trunk', 'oak_fab_15_canopy',
  'oak_fab_18_trunk', 'oak_fab_18_canopy',
  'oak_fab_52_trunk', 'oak_fab_52_canopy',
  'oak_fab_53_trunk', 'oak_fab_53_canopy',
  'oak_fab_54_trunk', 'oak_fab_54_canopy',
  'oak_fab_57_trunk', 'oak_fab_57_canopy',
  'oak_fab_58_trunk', 'oak_fab_58_canopy',
  'oak_fab_59_trunk', 'oak_fab_59_canopy',
  'oak_fab_62_trunk', 'oak_fab_62_canopy',
  'oak_fab_63_trunk', 'oak_fab_63_canopy',
  'oak_fab_64_trunk', 'oak_fab_64_canopy',
  'oak_fab_67_trunk', 'oak_fab_67_canopy',
  'oak_fab_68_trunk', 'oak_fab_68_canopy',
  'shrub_fab_36', 'shrub_fab_38',
];

export interface CampusEntityDef {
  id: string;
  texture: string;
  x: number;
  z: number;
  w: number;
  h: number;
  depthMode: 'fixed' | 'ground' | 'canopy' | 'glow';
  fixedDepth?: number;
  alpha?: number;
  lampPulsePhase?: number;
}

/**
 * Hand-calibrated perimeter forest placement matching AtelierOS Pixel 2d-v1.png
 * Integrates ALL 21 compatible summer green Fab tree species (conifers #01/#03/#05,
 * weeping willow #24, broadleaf & fruiting oaks, and young saplings) cleanly outside pond & paths.
 */
export const CAMPUS_TREES_2D: TreeDef[] = [
  // Northwest oak & pine grove
  { id: 'tree_nw_01', size: 'lg', x: -34.0, z: -20.8, variant: 'pine_fab_01' },
  { id: 'tree_nw_02', size: 'lg', x: -28.6, z: -19.8, variant: 'oak_fab_09' },
  { id: 'tree_nw_03', size: 'md', x: -25.4, z: -21.2, variant: 'oak_fab_18' },
  { id: 'tree_nw_04', size: 'md', x: -25.8, z: -16.8, variant: 'oak_fab_62' },
  { id: 'tree_nw_05', size: 'lg', x: -33.2, z: -14.2, variant: 'oak_fab_15' },
  { id: 'tree_nw_06', size: 'md', x: -30.2, z: -9.4, variant: 'oak_fab_53' },
  { id: 'tree_nw_07', size: 'lg', x: -34.2, z: -3.2, variant: 'oak_fab_57' },
  { id: 'tree_nw_08', size: 'md', x: -29.2, z: -4.2, variant: 'sapling_fab_47' },
  { id: 'tree_nw_09', size: 'md', x: -35.6, z: -17.4, variant: 'pine_fab_03' },
  { id: 'tree_w_curb_1', size: 'sm', x: -23.7, z: -13.2, variant: 'oak_fab_67' },
  { id: 'tree_w_curb_2', size: 'sm', x: -23.7, z: -9.5, variant: 'oak_fab_68' },

  // North forest wall backdrop
  { id: 'tree_n_01', size: 'lg', x: -20.6, z: -22.5, variant: 'oak_fab_12' },
  { id: 'tree_n_02', size: 'md', x: -16.0, z: -22.8, variant: 'oak_fab_54' },
  { id: 'tree_n_03', size: 'lg', x: -12.6, z: -22.3, variant: 'pine_fab_05' },
  { id: 'tree_n_04', size: 'md', x: -7.8, z: -22.5, variant: 'oak_fab_52' },
  { id: 'tree_n_05', size: 'md', x: -2.0, z: -22.6, variant: 'sapling_fab_48' },
  { id: 'tree_n_06', size: 'md', x: 3.4, z: -22.5, variant: 'oak_fab_63' },
  { id: 'tree_n_07', size: 'lg', x: 8.8, z: -22.4, variant: 'oak_fab_58' },
  { id: 'tree_n_08', size: 'lg', x: 14.8, z: -22.3, variant: 'oak_fab_15' },
  { id: 'tree_n_09', size: 'md', x: 20.8, z: -22.4, variant: 'oak_fab_64' },
  { id: 'tree_n_10', size: 'lg', x: 26.8, z: -22.2, variant: 'pine_fab_01' },
  { id: 'tree_n_11', size: 'md', x: 32.0, z: -22.4, variant: 'oak_fab_52' },
  { id: 'tree_n_12', size: 'lg', x: 37.8, z: -21.6, variant: 'oak_fab_59' },

  // Northeast & East pondside grove (all coordinates verified strictly clear of pond basin & bridge!)
  { id: 'tree_ne_01', size: 'md', x: 27.2, z: -18.8, variant: 'oak_fab_62' },
  { id: 'tree_ne_02', size: 'lg', x: 28.4, z: -14.8, variant: 'willow_fab_24' },
  { id: 'tree_ne_03', size: 'md', x: 28.6, z: -10.8, variant: 'sapling_fab_47' },
  { id: 'tree_ne_04', size: 'lg', x: 41.2, z: -14.5, variant: 'pine_fab_03' },
  { id: 'tree_ne_05', size: 'md', x: 40.6, z: -19.2, variant: 'oak_fab_18' },
  { id: 'tree_e_pond_1', size: 'md', x: 29.2, z: -1.8, variant: 'oak_fab_53' },
  { id: 'tree_e_pond_2', size: 'lg', x: 36.2, z: 3.4, variant: 'willow_fab_24' },
  { id: 'tree_e_pond_3', size: 'md', x: 33.4, z: 5.8, variant: 'oak_fab_62' },
  { id: 'tree_e_pond_4', size: 'lg', x: 41.4, z: -2.2, variant: 'oak_fab_09' },
  { id: 'tree_e_curb_1', size: 'sm', x: 26.2, z: -9.2, variant: 'oak_fab_67' },
  { id: 'tree_e_curb_2', size: 'sm', x: 26.2, z: 2.2, variant: 'oak_fab_68' },
  { id: 'tree_e_curb_3', size: 'sm', x: 26.4, z: 9.8, variant: 'sapling_fab_48' },
  { id: 'tree_e_curb_4', size: 'sm', x: 25.4, z: 18.8, variant: 'tree_oak_sm' },

  // West stair trail & SW woodland
  { id: 'tree_w_trail_0', size: 'md', x: -34.8, z: -10.2, variant: 'pine_fab_05' },
  { id: 'tree_w_trail_1', size: 'lg', x: -34.5, z: 6.2, variant: 'oak_fab_12' },
  { id: 'tree_w_trail_2', size: 'md', x: -33.8, z: 12.0, variant: 'oak_fab_63' },
  { id: 'tree_w_trail_3', size: 'lg', x: -34.4, z: 17.5, variant: 'oak_fab_09' },
  { id: 'tree_w_trail_4', size: 'lg', x: -33.2, z: 22.8, variant: 'pine_fab_01' },
  { id: 'tree_w_trail_5', size: 'md', x: -35.6, z: 2.0, variant: 'oak_fab_54' },
  { id: 'tree_sw_01', size: 'md', x: -29.4, z: 24.5, variant: 'oak_fab_64' },
  { id: 'tree_sw_02', size: 'sm', x: -23.9, z: 3.0, variant: 'oak_fab_67' },
  { id: 'tree_sw_03', size: 'sm', x: -24.1, z: 15.8, variant: 'oak_fab_68' },
  { id: 'tree_sw_04', size: 'sm', x: -21.2, z: 19.8, variant: 'sapling_fab_47' },
  { id: 'tree_sw_05', size: 'sm', x: -10.8, z: 19.8, variant: 'tree_oak_sm' },
  { id: 'tree_sw_06', size: 'lg', x: -26.8, z: 26.2, variant: 'oak_fab_59' },

  // South-East patio & pondside woods
  { id: 'tree_se_01', size: 'sm', x: 10.8, z: 19.8, variant: 'oak_fab_67' },
  { id: 'tree_se_02', size: 'sm', x: 19.2, z: 19.8, variant: 'tree_oak_sm' },
  { id: 'tree_se_03', size: 'lg', x: 34.4, z: 9.5, variant: 'pine_fab_03' },
  { id: 'tree_se_04', size: 'lg', x: 37.6, z: 15.2, variant: 'oak_fab_58' },
  { id: 'tree_se_05', size: 'md', x: 32.2, z: 18.2, variant: 'oak_fab_18' },
  { id: 'tree_se_06', size: 'lg', x: 37.0, z: 24.8, variant: 'willow_fab_24' },
  { id: 'tree_se_07', size: 'md', x: 29.8, z: 25.6, variant: 'oak_fab_52' },
  { id: 'tree_se_08', size: 'lg', x: 24.0, z: 25.6, variant: 'oak_fab_57' },
  { id: 'tree_se_09', size: 'md', x: 38.4, z: 19.5, variant: 'oak_fab_62' },
  { id: 'tree_se_10', size: 'md', x: 31.0, z: 12.2, variant: 'sapling_fab_48' },

  // Outer perimeter woodland ring (fills behind translucent UI panels & 16:9/21:9 edges)
  { id: 'tree_outer_w01', size: 'lg', x: -40.5, z: -21.5, variant: 'oak_fab_15' },
  { id: 'tree_outer_w02', size: 'md', x: -43.5, z: -15.5, variant: 'pine_fab_05' },
  { id: 'tree_outer_w03', size: 'lg', x: -41.0, z: -8.5, variant: 'oak_fab_09' },
  { id: 'tree_outer_w04', size: 'md', x: -44.2, z: -1.5, variant: 'oak_fab_53' },
  { id: 'tree_outer_w05', size: 'lg', x: -41.5, z: 5.5, variant: 'oak_fab_57' },
  { id: 'tree_outer_w06', size: 'md', x: -43.0, z: 13.0, variant: 'willow_fab_24' },
  { id: 'tree_outer_w07', size: 'lg', x: -40.8, z: 20.5, variant: 'oak_fab_12' },
  { id: 'tree_outer_w08', size: 'md', x: -45.5, z: 26.0, variant: 'oak_fab_54' },
  { id: 'tree_outer_n01', size: 'lg', x: -30.5, z: -26.8, variant: 'oak_fab_57' },
  { id: 'tree_outer_n02', size: 'md', x: -18.0, z: -27.2, variant: 'pine_fab_03' },
  { id: 'tree_outer_n03', size: 'lg', x: -5.0, z: -27.0, variant: 'oak_fab_59' },
  { id: 'tree_outer_n04', size: 'lg', x: 11.5, z: -26.8, variant: 'oak_fab_12' },
  { id: 'tree_outer_n05', size: 'md', x: 24.5, z: -27.0, variant: 'oak_fab_63' },
  { id: 'tree_outer_e01', size: 'lg', x: 43.2, z: -19.5, variant: 'pine_fab_01' },
  { id: 'tree_outer_e02', size: 'md', x: 45.8, z: -11.5, variant: 'oak_fab_18' },
  { id: 'tree_outer_e03', size: 'lg', x: 44.5, z: -3.5, variant: 'willow_fab_24' },
  { id: 'tree_outer_e04', size: 'md', x: 43.8, z: 4.5, variant: 'oak_fab_64' },
  { id: 'tree_outer_e05', size: 'lg', x: 44.2, z: 12.8, variant: 'oak_fab_58' },
  { id: 'tree_outer_e06', size: 'lg', x: 43.0, z: 21.0, variant: 'pine_fab_05' },
  { id: 'tree_outer_s01', size: 'md', x: -20.5, z: 29.8, variant: 'oak_fab_52' },
  { id: 'tree_outer_s02', size: 'lg', x: -8.5, z: 30.2, variant: 'oak_fab_15' },
  { id: 'tree_outer_s03', size: 'lg', x: 11.5, z: 30.0, variant: 'oak_fab_09' },
  { id: 'tree_outer_s04', size: 'md', x: 22.0, z: 29.8, variant: 'oak_fab_62' },
  { id: 'tree_outer_fw1', size: 'lg', x: -49.5, z: -14.0, variant: 'oak_fab_12' },
  { id: 'tree_outer_fw2', size: 'lg', x: -49.0, z: 0.0, variant: 'pine_fab_01' },
  { id: 'tree_outer_fw3', size: 'lg', x: -49.5, z: 14.0, variant: 'oak_fab_57' },
  { id: 'tree_outer_fe1', size: 'lg', x: 50.5, z: -13.0, variant: 'oak_fab_15' },
  { id: 'tree_outer_fe2', size: 'lg', x: 50.0, z: 1.5, variant: 'pine_fab_03' },
  { id: 'tree_outer_fe3', size: 'lg', x: 50.5, z: 16.0, variant: 'oak_fab_59' },
];

export function buildCampusTilemapData(): number[][] {
  const { cols, rows, originX, originZ, tileWorldSize } = CAMPUS_TILEMAP_CONFIG;
  const grid: number[][] = [];

  for (let r = 0; r < rows; r++) {
    const row: number[] = [];
    const z = originZ + (r + 0.5) * tileWorldSize;

    for (let c = 0; c < cols; c++) {
      const x = originX + (c + 0.5) * tileWorldSize;
      const h = hashCell(c, r, 19);

      // 1. Central cream-sandstone Reception Plaza south approach
      if (Math.abs(x) <= 2.15 && z >= 21.3 && z <= 46.0) {
        const idx = (c + r) % 3;
        row.push(idx === 0 ? OUTDOOR_TILE.PLAZA_A : idx === 1 ? OUTDOOR_TILE.PLAZA_B : OUTDOOR_TILE.PLAZA_C);
        continue;
      }

      // 2. South sidewalk curb divider along z in [24.4, 24.9] outside central plaza
      if (x >= -26.4 && x <= 29.0 && z >= 24.4 && z <= 24.9) {
        row.push(OUTDOOR_TILE.SOUTH_CURB_DIVIDER);
        continue;
      }

      // 3. West meandering cobblestone trail (south of info kiosk)
      if (pointInsideWestTrail(x, z)) {
        const mod = (r + (c % 2)) % 3;
        row.push(mod === 0 ? OUTDOOR_TILE.STEP_TRAIL_A : mod === 1 ? OUTDOOR_TILE.STEP_TRAIL_B : OUTDOOR_TILE.STEP_TRAIL_C);
        continue;
      }

      // 4. East pond abutment sandy stone approach (connecting East walkway onto Wooden Bridge)
      if (x >= 28.5 && x <= 32.5 && z >= -9.8 && z <= -4.6) {
        row.push(OUTDOOR_TILE.ABUTMENT_OCHRE);
        continue;
      }

      // 5. East wooden garden boardwalk beside pond/path
      if (x >= 29.8 && x <= 31.3 && z >= 2.2 && z <= 9.2) {
        row.push(OUTDOOR_TILE.BOARDWALK);
        continue;
      }

      // 6. Main perimeter stone paver ring
      if (pointInsideWalkwayRing(x, z)) {
        if (Math.abs(x + 26.0) < 0.55 && z > -22.5 && z < 24.5) {
          row.push(OUTDOOR_TILE.CURB_W);
        } else if (Math.abs(x - 28.6) < 0.55 && z > -22.5 && z < 24.5) {
          row.push(OUTDOOR_TILE.CURB_E);
        } else {
          const mod = ((c + r) % 4);
          row.push(mod === 0 ? OUTDOOR_TILE.SLAB_TL : mod === 1 ? OUTDOOR_TILE.SLAB_TR : mod === 2 ? OUTDOOR_TILE.SLAB_BL : OUTDOOR_TILE.SLAB_BR);
        }
        continue;
      }

      // 7. Soft shaded moss-grass blend under canopy overhangs (ZERO square dirt rectangles!)
      const nearBigTree = CAMPUS_TREES_2D.some(
        t => t.size !== 'sm' && Math.hypot(x - t.x, z - t.z) < (t.size === 'lg' ? 1.85 : 1.15),
      );
      if (nearBigTree) {
        row.push(h > 0.35 ? OUTDOOR_TILE.GRASS_DEEP : OUTDOOR_TILE.GRASS_B);
        continue;
      }

      // 8. Lush grass, wildflower patches & forest edge turf (soft clustered outer ring)
      const inOuterExtension = x < -36.5 || x > 40.0 || z < -24.0 || z > 28.0;
      if (inOuterExtension) {
        const grove = hashCell(c >> 1, r >> 1, 11);
        row.push(grove > 0.72 ? OUTDOOR_TILE.GRASS_DEEP : h > 0.45 ? OUTDOOR_TILE.GRASS_B : OUTDOOR_TILE.GRASS_A);
        continue;
      }
      const isDeepBorder = x < -33.2 || z < -22.0 || (x > 36.5 && z > 8.0);
      if (isDeepBorder) {
        row.push(h > 0.25 ? OUTDOOR_TILE.GRASS_DEEP : OUTDOOR_TILE.GRASS_A);
      } else if (h > 0.90) {
        row.push(OUTDOOR_TILE.GRASS_FLOWER);
      } else if (h > 0.62) {
        row.push(OUTDOOR_TILE.GRASS_SUN);
      } else if (h > 0.30) {
        row.push(OUTDOOR_TILE.GRASS_B);
      } else {
        row.push(OUTDOOR_TILE.GRASS_A);
      }
    }
    grid.push(row);
  }
  return grid;
}

export function buildCampusEntities(): CampusEntityDef[] {
  const out: CampusEntityDef[] = [];

  // 1. East Pond & Wooden Bridge (modular layered composition)
  out.push(
    { id: 'campus_pond_water', texture: 'pond_water', x: 34.9, z: -7.8, w: 11.0, h: 19.0, depthMode: 'fixed', fixedDepth: DEPTH_BAND.POND_WATER },
    { id: 'campus_pond_lilies', texture: 'pond_lilies_koi', x: 34.9, z: -7.8, w: 11.0, h: 19.0, depthMode: 'fixed', fixedDepth: DEPTH_BAND.POND_DETAILS },
    { id: 'campus_bridge', texture: 'bridge_wooden', x: 35.8, z: -7.05, w: 8.2, h: 3.9, depthMode: 'fixed', fixedDepth: DEPTH_BAND.BRIDGE_DECK },
    { id: 'campus_north_trellis', texture: 'north_trellis_arch', x: 32.8, z: -18.5, w: 4.2, h: 2.2, depthMode: 'ground' },
  );

  // 2. West Info Kiosk
  out.push({ id: 'campus_west_kiosk', texture: 'west_info_kiosk', x: -31.1, z: 0.7, w: 3.0, h: 3.2, depthMode: 'ground' });

  // 3. Facade Raised Flowerbeds & South Hedge Perimeter
  out.push(
    { id: 'campus_flowerbed_sw', texture: 'flowerbed_planter', x: -14.7, z: 21.6, w: 6.8, h: 1.9, depthMode: 'ground' },
    { id: 'campus_flowerbed_se', texture: 'flowerbed_planter', x: 14.7, z: 21.6, w: 6.8, h: 1.9, depthMode: 'ground' },
  );
  for (const [id, hx] of [
    ['hedge_sw_1', -24.0], ['hedge_sw_2', -19.2], ['hedge_sw_3', -14.4], ['hedge_sw_4', -9.6], ['hedge_sw_5', -5.1],
    ['hedge_se_1', 5.1], ['hedge_se_2', 9.8], ['hedge_se_3', 14.6], ['hedge_se_4', 19.4], ['hedge_se_5', 24.2],
  ] as const) {
    out.push({ id, texture: 'flower_hedge_strip', x: hx, z: 26.2, w: 4.8, h: 1.7, depthMode: 'ground' });
  }

  // 4. Park Benches & Boulders
  out.push(
    { id: 'bench_sw', texture: 'park_bench_h', x: -23.0, z: 21.0, w: 2.1, h: 1.1, depthMode: 'ground' },
    { id: 'bench_se', texture: 'park_bench_h', x: 22.8, z: 21.8, w: 2.1, h: 1.1, depthMode: 'ground' },
    { id: 'bench_pond_se', texture: 'park_bench_h', x: 36.4, z: 22.6, w: 2.4, h: 1.1, depthMode: 'ground' },
    { id: 'bench_east_walk', texture: 'park_bench_v', x: 30.8, z: 5.5, w: 1.1, h: 2.3, depthMode: 'ground' },
    { id: 'boulder_nw', texture: 'campus_boulder', x: -31.8, z: -19.8, w: 1.8, h: 1.4, depthMode: 'ground' },
    { id: 'boulder_ne', texture: 'campus_boulder', x: 35.5, z: -17.3, w: 1.8, h: 1.4, depthMode: 'ground' },
    { id: 'boulder_south', texture: 'campus_boulder', x: -21.0, z: 26.4, w: 1.7, h: 1.3, depthMode: 'ground' },
  );

  // 5. Outdoor Lamp Posts + Warm Glowing Halo Overlays
  const lamps: Array<{ id: string; mode: 'amber' | 'white'; x: number; z: number; phase: number }> = [
    { id: 'lamp_rec_in_w', mode: 'amber', x: -5.35, z: 16.4, phase: 0.0 },
    { id: 'lamp_rec_in_e', mode: 'amber', x: 5.30, z: 16.4, phase: 1.2 },
    { id: 'lamp_rec_out_w', mode: 'amber', x: -5.15, z: 20.6, phase: 0.6 },
    { id: 'lamp_rec_out_e', mode: 'amber', x: 5.10, z: 20.6, phase: 1.9 },
    { id: 'lamp_w_north', mode: 'white', x: -27.2, z: -7.2, phase: 0.4 },
    { id: 'lamp_w_mid_1', mode: 'white', x: -27.2, z: 12.8, phase: 1.4 },
    { id: 'lamp_w_mid_2', mode: 'white', x: -27.2, z: 15.2, phase: 2.2 },
    { id: 'lamp_w_south', mode: 'amber', x: -26.8, z: 21.8, phase: 0.9 },
    { id: 'lamp_e_mid_1', mode: 'amber', x: 29.8, z: 3.6, phase: 0.3 },
    { id: 'lamp_e_mid_2', mode: 'amber', x: 31.2, z: 5.8, phase: 1.7 },
    { id: 'lamp_e_s1', mode: 'white', x: 29.8, z: 13.0, phase: 2.5 },
    { id: 'lamp_e_s2', mode: 'white', x: 29.8, z: 15.4, phase: 3.1 },
  ];
  for (const l of lamps) {
    out.push({ id: l.id, texture: `lamp_post_${l.mode}`, x: l.x, z: l.z, w: 0.9, h: 2.3, depthMode: 'ground' });
    out.push({
      id: `${l.id}_glow`,
      texture: 'lamp_glow',
      x: l.x,
      z: l.z - 0.65,
      w: 2.4,
      h: 2.4,
      depthMode: 'glow',
      fixedDepth: DEPTH_BAND.LAMP_GLOW,
      alpha: l.mode === 'amber' ? 0.56 : 0.40,
      lampPulsePhase: l.phase,
    });
  }

  // 6. Decorative Shrubs & Bushes (around Kiosk, Pond Banks, Stairs, Reception Hedges)
  type ShrubTex = 'bush_cluster' | 'shrub_small' | 'shrub_fab_36' | 'shrub_fab_38';
  const bushes: Array<[string, ShrubTex, number, number]> = [
    ['bush_kiosk_n', 'shrub_fab_36', -31.1, -1.6],
    ['bush_kiosk_e', 'shrub_fab_38', -29.2, 1.8],
    ['bush_sw_1', 'shrub_fab_36', -18.6, 20.7],
    ['bush_sw_2', 'bush_cluster', -12.6, 20.7],
    ['bush_se_1', 'bush_cluster', 12.6, 20.7],
    ['bush_se_2', 'shrub_fab_36', 18.6, 20.7],
    ['bush_rec_w', 'shrub_fab_38', -5.4, 20.6],
    ['bush_rec_e', 'shrub_fab_38', 5.4, 20.6],
    ['bush_pond_w1', 'shrub_fab_36', 28.9, -12.8],
    ['bush_pond_w2', 'bush_cluster', 29.6, -2.2],
    ['bush_walk_e1', 'shrub_small', 25.9, -4.5],
    ['bush_walk_w1', 'shrub_small', -24.1, -3.5],
    ['bush_nw_edge', 'shrub_fab_36', -27.2, -13.6],
    ['bush_ne_pond', 'shrub_fab_38', 29.2, -16.8],
  ];
  const shrubDims: Record<ShrubTex, { w: number; h: number }> = {
    bush_cluster: { w: 1.85, h: 1.35 },
    shrub_small: { w: 1.2, h: 0.95 },
    shrub_fab_36: { w: 2.15, h: 1.60 },
    shrub_fab_38: { w: 1.70, h: 1.50 },
  };
  for (const [id, tex, bx, bz] of bushes) {
    const dim = shrubDims[tex];
    out.push({
      id,
      texture: tex,
      x: bx,
      z: bz,
      w: dim.w,
      h: dim.h,
      depthMode: 'ground',
    });
  }

  // 7. Split Tree Trunks (ground depth) + Tree Canopies (overhead occlusion depth > agents!)
  // Every Fab variant's metrics use exact natural pixel aspect ratio from build_p2_assets.py.
  const variantMetrics: Record<TreeVariant, { tw: number; th: number; cw: number; ch: number; cyOff: number }> = {
    tree_oak_lg:    { tw: 3.6,  th: 2.4,  cw: 5.2,  ch: 4.2,  cyOff: -1.45 },
    tree_oak_md:    { tw: 2.2,  th: 1.7,  cw: 3.3,  ch: 2.8,  cyOff: -1.05 },
    tree_oak_sm:    { tw: 1.3,  th: 1.1,  cw: 2.0,  ch: 1.8,  cyOff: -0.68 },
    pine_fab_01:    { tw: 4.33, th: 2.14, cw: 4.33, ch: 4.28, cyOff: -2.53 },
    pine_fab_03:    { tw: 4.05, th: 2.08, cw: 4.05, ch: 4.22, cyOff: -2.48 },
    pine_fab_05:    { tw: 3.10, th: 2.08, cw: 3.10, ch: 4.10, cyOff: -2.42 },
    willow_fab_24:  { tw: 4.50, th: 2.53, cw: 4.50, ch: 3.65, cyOff: -2.42 },
    sapling_fab_47: { tw: 2.64, th: 1.92, cw: 2.64, ch: 2.52, cyOff: -1.50 },
    sapling_fab_48: { tw: 2.64, th: 1.62, cw: 2.64, ch: 2.82, cyOff: -1.50 },
    oak_fab_09:     { tw: 5.45, th: 2.33, cw: 5.45, ch: 3.37, cyOff: -2.23 },
    oak_fab_12:     { tw: 4.52, th: 2.34, cw: 4.52, ch: 3.31, cyOff: -2.18 },
    oak_fab_15:     { tw: 4.94, th: 1.91, cw: 4.94, ch: 3.72, cyOff: -2.18 },
    oak_fab_18:     { tw: 3.24, th: 2.16, cw: 3.24, ch: 2.88, cyOff: -1.80 },
    oak_fab_52:     { tw: 3.12, th: 2.10, cw: 3.12, ch: 2.82, cyOff: -1.74 },
    oak_fab_53:     { tw: 3.18, th: 1.80, cw: 3.18, ch: 3.24, cyOff: -1.80 },
    oak_fab_54:     { tw: 3.18, th: 2.16, cw: 3.18, ch: 2.88, cyOff: -1.80 },
    oak_fab_57:     { tw: 4.78, th: 2.39, cw: 4.78, ch: 3.38, cyOff: -2.23 },
    oak_fab_58:     { tw: 4.62, th: 1.91, cw: 4.62, ch: 3.75, cyOff: -2.18 },
    oak_fab_59:     { tw: 4.68, th: 2.34, cw: 4.68, ch: 3.31, cyOff: -2.18 },
    oak_fab_62:     { tw: 3.48, th: 1.80, cw: 3.48, ch: 3.24, cyOff: -1.80 },
    oak_fab_63:     { tw: 3.48, th: 2.16, cw: 3.48, ch: 2.88, cyOff: -1.80 },
    oak_fab_64:     { tw: 3.54, th: 2.16, cw: 3.54, ch: 3.00, cyOff: -1.86 },
    oak_fab_67:     { tw: 2.58, th: 1.80, cw: 2.58, ch: 2.28, cyOff: -1.32 },
    oak_fab_68:     { tw: 2.64, th: 1.56, cw: 2.64, ch: 2.64, cyOff: -1.38 },
  };

  for (const tree of CAMPUS_TREES_2D) {
    const texBase: TreeVariant = tree.variant ?? `tree_oak_${tree.size}`;
    const dim = variantMetrics[texBase];
    out.push({
      id: `${tree.id}_trunk`,
      texture: `${texBase}_trunk`,
      x: tree.x,
      z: tree.z,
      w: dim.tw,
      h: dim.th,
      depthMode: 'ground',
    });
    out.push({
      id: `${tree.id}_canopy`,
      texture: `${texBase}_canopy`,
      x: tree.x,
      z: tree.z + dim.cyOff,
      w: dim.cw,
      h: dim.ch,
      depthMode: 'canopy',
      fixedDepth: canopyDepth(tree.z),
    });
  }

  return out;
}

/**
 * Determine whether an exterior world point is passable for walking agents.
 * - Blocks deep pond basin EXCEPT when crossing the East Wooden Bridge deck
 * - Blocks solid kiosk booth footprint & heavy tree trunk cores
 */
export function isCampusPointWalkable(x: number, z: number): boolean {
  // Outside campus bounds
  if (x < CAMPUS_WORLD.minX + 0.4 || x > CAMPUS_WORLD.maxX - 0.4 || z < CAMPUS_WORLD.minZ + 0.4 || z > CAMPUS_WORLD.maxZ - 0.4) {
    return false;
  }
  // Wooden bridge spans x in [31.5, 40.0], z in [-8.3, -5.7] -> ALWAYS walkable across pond!
  const onBridge = x >= 31.5 && x <= 40.0 && z >= -8.35 && z <= -5.65;
  if (onBridge) return true;

  // Pond water basin is non-walkable
  const dxPond = (x - 35.6) / 4.8;
  const dzPond = (z - (-7.8)) / 8.8;
  if (dxPond * dxPond + dzPond * dzPond <= 0.92) {
    return false;
  }

  // West kiosk solid booth core
  if (x >= -32.3 && x <= -29.9 && z >= -0.4 && z <= 1.9) {
    return false;
  }

  // Heavy tree trunk collision radii
  for (const t of CAMPUS_TREES_2D) {
    const r = t.size === 'lg' ? 0.72 : t.size === 'md' ? 0.46 : 0.28;
    if (Math.hypot(x - t.x, z - t.z) < r) return false;
  }

  return true;
}
