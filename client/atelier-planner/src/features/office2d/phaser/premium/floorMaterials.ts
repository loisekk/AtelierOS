/** ── Canonical Floor Material Definitions & Room Mapping ──────────────────
 *  Single source of truth mapping all 10 AtelierOS rooms and circulation
 *  corridors to their reference-accurate pixel-art flooring material specs,
 *  shading ramps, tile dimensions, pattern configs, and transition rules.
 *
 *  Source reference: AtelierOS Pixel 2d.png + research/atelieros-2d/reference-palette.json */

import { P2 } from './palette';
import { ROOM_ZONES_2D } from './planGeometry';

export type FloorMaterialCategory = 'wood' | 'stone' | 'carpet' | 'specialized';

export type FloorPatternKind =
  | 'vertical_planks'
  | 'horizontal_planks'
  | 'stone_pavers'
  | 'woven_carpet'
  | 'walnut_parquet'
  | 'rotunda_dais';

export interface FloorColorRamp {
  base: string;
  alt: string;
  light: string;
  highlight: string;
  shadow: string;
  seam: string;
  deepSeam: string;
  grain: string;
  knot: string;
}

export interface FloorPatternConfig {
  kind: FloorPatternKind;
  plankWidthPx: number;
  plankLengthRangePx: [number, number];
  staggerStepPx: number;
  grainDensity: number;
  knotDensity: number;
}

export interface FloorTransitionRule {
  perimeterTrim: boolean;
  doorwayThreshold: 'wood_sill' | 'stone_sill' | 'rotunda_step';
  cornerTreatment: 'square' | 'chamfer_45' | 'circular';
  ambientShadeStrength: number;
}

export interface FloorInsetOverlaySpec {
  id: string;
  materialId: FloorMaterialId;
  shape: 'rect' | 'chamfer_rect' | 'vestibule';
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  chamferSize?: number;
  borderOuterColor: string;
  borderInnerColor: string;
  hasAtelierEmblem?: boolean;
}

export type FloorMaterialId =
  | 'wood_home_workspace'
  | 'wood_showcase'
  | 'wood_agent_space'
  | 'wood_command_hub'
  | 'wood_office_floor'
  | 'wood_knowledge_hub'
  | 'wood_meeting_room'
  | 'wood_ai_club'
  | 'wood_reception'
  | 'wood_corridor'
  | 'carpet_command_mat'
  | 'parquet_meeting_inlay'
  | 'stone_reception_vestibule'
  | 'specialized_brain_rotunda';

export interface FloorMaterialDef {
  id: FloorMaterialId;
  label: string;
  category: FloorMaterialCategory;
  baseColorToken: string;
  ramp: FloorColorRamp;
  tileWidthPx: number;
  tileHeightPx: number;
  tileWorldSize: number;
  pattern: FloorPatternConfig;
  tileVariantKeys: string[];
  roomAssignments: string[];
  transitions: FloorTransitionRule;
  insetOverlay?: FloorInsetOverlaySpec;
}

export const LOGICAL_FLOOR_PPU = 16; // 16×16 logical pixels per 1.0 world unit

const WOOD_V_VARIANTS = [
  'v_std_a',
  'v_std_b',
  'v_long',
  'v_split',
  'v_light',
  'v_shadow',
  'v_grain',
  'v_knot',
];

const WOOD_H_VARIANTS = [
  'h_std_a',
  'h_std_b',
  'h_long',
  'h_split',
  'h_light',
  'h_shadow',
];

const STONE_VARIANTS = [
  'stone_std_a',
  'stone_std_b',
  'stone_light',
  'stone_shadow',
  'stone_speckle',
  'stone_seam',
];

const CARPET_VARIANTS = [
  'carpet_a',
  'carpet_b',
  'carpet_weave',
  'carpet_soft',
];

const PARQUET_VARIANTS = [
  'parquet_a',
  'parquet_b',
  'parquet_light',
  'parquet_shadow',
];

export const FLOOR_MATERIALS: Record<FloorMaterialId, FloorMaterialDef> = {
  wood_home_workspace: {
    id: 'wood_home_workspace',
    label: 'Home Workspace Warm Honey Oak',
    category: 'wood',
    baseColorToken: P2.rooms.home_workspace,
    ramp: P2.floorRamps.home_workspace,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 5,
      grainDensity: 0.16,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['home_workspace'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.14,
    },
  },

  specialized_brain_rotunda: {
    id: 'specialized_brain_rotunda',
    label: 'CEO Brain Core Cosmic Violet Dais',
    category: 'specialized',
    baseColorToken: P2.rooms.brain_chamber,
    ramp: P2.floorRamps.brain_dais,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'rotunda_dais',
      plankWidthPx: 8,
      plankLengthRangePx: [8, 8],
      staggerStepPx: 4,
      grainDensity: 0.14,
      knotDensity: 0,
    },
    tileVariantKeys: ['rotunda_dais_grid', 'rotunda_ring_outer', 'rotunda_ring_inner'],
    roomAssignments: ['brain_chamber'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'rotunda_step',
      cornerTreatment: 'circular',
      ambientShadeStrength: 0.12,
    },
  },

  wood_showcase: {
    id: 'wood_showcase',
    label: 'Workspace Showcase Warm Oak',
    category: 'wood',
    baseColorToken: P2.rooms.showcase,
    ramp: P2.floorRamps.showcase,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 6,
      grainDensity: 0.16,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['showcase'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.14,
    },
  },

  wood_agent_space: {
    id: 'wood_agent_space',
    label: 'Agent Space Studio Oak',
    category: 'wood',
    baseColorToken: P2.rooms.agent_space,
    ramp: P2.floorRamps.agent_space,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 5,
      grainDensity: 0.16,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['agent_space'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.14,
    },
  },

  wood_command_hub: {
    id: 'wood_command_hub',
    label: 'Command Hub Warm Timber & Dispatch Mat',
    category: 'wood',
    baseColorToken: P2.rooms.command_hub,
    ramp: P2.floorRamps.command_hub_wood,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 5,
      grainDensity: 0.16,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['command_hub'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.14,
    },
    insetOverlay: {
      id: 'command_hub_central_mat',
      materialId: 'carpet_command_mat',
      shape: 'chamfer_rect',
      bounds: { minX: -3.45, maxX: 3.45, minZ: -0.65, maxZ: 1.72 },
      chamferSize: 0.30,
      borderOuterColor: '#36272B',
      borderInnerColor: '#967F85',
    },
  },

  carpet_command_mat: {
    id: 'carpet_command_mat',
    label: 'Command Hub Woven Control Mat',
    category: 'carpet',
    baseColorToken: P2.floorRamps.command_hub_mat.base,
    ramp: P2.floorRamps.command_hub_mat,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'woven_carpet',
      plankWidthPx: 4,
      plankLengthRangePx: [4, 4],
      staggerStepPx: 2,
      grainDensity: 0.30,
      knotDensity: 0,
    },
    tileVariantKeys: CARPET_VARIANTS,
    roomAssignments: [],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.08,
    },
  },

  wood_office_floor: {
    id: 'wood_office_floor',
    label: 'Office Floor Warm Parquet',
    category: 'wood',
    baseColorToken: P2.rooms.office_floor,
    ramp: P2.floorRamps.office_floor,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 6,
      grainDensity: 0.16,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['office_floor'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.14,
    },
  },

  wood_knowledge_hub: {
    id: 'wood_knowledge_hub',
    label: 'Knowledge Hub Deep Library Oak',
    category: 'wood',
    baseColorToken: P2.rooms.knowledge_hub,
    ramp: P2.floorRamps.knowledge_hub,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 5,
      grainDensity: 0.16,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['knowledge_hub'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'chamfer_45',
      ambientShadeStrength: 0.15,
    },
  },

  wood_meeting_room: {
    id: 'wood_meeting_room',
    label: 'Meeting Room Honey Oak & Walnut Inlay',
    category: 'wood',
    baseColorToken: P2.rooms.meeting_room,
    ramp: P2.floorRamps.meeting_room_wood,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 5,
      grainDensity: 0.16,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['meeting_room'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.12,
    },
    insetOverlay: {
      id: 'meeting_room_walnut_inlay',
      materialId: 'parquet_meeting_inlay',
      shape: 'chamfer_rect',
      bounds: { minX: -3.85, maxX: 3.85, minZ: 4.40, maxZ: 10.35 },
      chamferSize: 0.50,
      borderOuterColor: '#693B1A',
      borderInnerColor: '#EAA86A',
    },
  },

  parquet_meeting_inlay: {
    id: 'parquet_meeting_inlay',
    label: 'Boardroom Chamfered Walnut Parquet',
    category: 'wood',
    baseColorToken: P2.floorRamps.meeting_room_inlay.base,
    ramp: P2.floorRamps.meeting_room_inlay,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'walnut_parquet',
      plankWidthPx: 8,
      plankLengthRangePx: [8, 14],
      staggerStepPx: 4,
      grainDensity: 0.24,
      knotDensity: 0.04,
    },
    tileVariantKeys: PARQUET_VARIANTS,
    roomAssignments: [],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'chamfer_45',
      ambientShadeStrength: 0.08,
    },
  },

  wood_ai_club: {
    id: 'wood_ai_club',
    label: 'AI Club Dark Burgundy-Walnut Floor',
    category: 'carpet',
    baseColorToken: P2.rooms.ai_club,
    ramp: P2.floorRamps.ai_club,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'vertical_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [9, 16],
      staggerStepPx: 6,
      grainDensity: 0.26,
      knotDensity: 0.06,
    },
    tileVariantKeys: WOOD_V_VARIANTS,
    roomAssignments: ['ai_club'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'chamfer_45',
      ambientShadeStrength: 0.14,
    },
  },

  wood_reception: {
    id: 'wood_reception',
    label: 'Reception Sandstone Oak & Stone Vestibule',
    category: 'stone',
    baseColorToken: P2.rooms.reception,
    ramp: P2.floorRamps.reception_wood,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 5,
      grainDensity: 0.15,
      knotDensity: 0.03,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['reception'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'stone_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.12,
    },
    insetOverlay: {
      id: 'reception_stone_vestibule',
      materialId: 'stone_reception_vestibule',
      shape: 'chamfer_rect',
      bounds: { minX: -2.10, maxX: 2.10, minZ: 17.05, maxZ: 19.85 },
      chamferSize: 0.65,
      borderOuterColor: '#4A3B3D',
      borderInnerColor: '#E4D2C1',
      hasAtelierEmblem: true,
    },
  },

  stone_reception_vestibule: {
    id: 'stone_reception_vestibule',
    label: 'Reception Slate Limestone Stone Vestibule',
    category: 'stone',
    baseColorToken: P2.rooms.reception,
    ramp: P2.floorRamps.reception_stone,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'stone_pavers',
      plankWidthPx: 8,
      plankLengthRangePx: [8, 8],
      staggerStepPx: 4,
      grainDensity: 0.25,
      knotDensity: 0,
    },
    tileVariantKeys: STONE_VARIANTS,
    roomAssignments: [],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'stone_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.08,
    },
  },

  wood_corridor: {
    id: 'wood_corridor',
    label: 'Longitudinal & Transverse Corridor Cross-Planks',
    category: 'wood',
    baseColorToken: P2.corridor,
    ramp: P2.floorRamps.corridor,
    tileWidthPx: 16,
    tileHeightPx: 16,
    tileWorldSize: 1.0,
    pattern: {
      kind: 'horizontal_planks',
      plankWidthPx: 8,
      plankLengthRangePx: [10, 16],
      staggerStepPx: 5,
      grainDensity: 0.20,
      knotDensity: 0.04,
    },
    tileVariantKeys: WOOD_H_VARIANTS,
    roomAssignments: ['corridor_west', 'corridor_east', 'passage_ch_mr', 'passage_mr_rec', 'brain_spandrels'],
    transitions: {
      perimeterTrim: true,
      doorwayThreshold: 'wood_sill',
      cornerTreatment: 'square',
      ambientShadeStrength: 0.14,
    },
  },
};

const ROOM_TO_MATERIAL: Record<string, FloorMaterialId> = (() => {
  const map: Record<string, FloorMaterialId> = {};
  for (const mat of Object.values(FLOOR_MATERIALS)) {
    for (const rid of mat.roomAssignments) {
      map[rid] = mat.id;
    }
  }
  return map;
})();

export function getRoomFloorMaterial(roomId: string): FloorMaterialDef {
  const id = ROOM_TO_MATERIAL[roomId] ?? 'wood_corridor';
  return FLOOR_MATERIALS[id];
}

export function validateRoomMaterialCoverage(): string[] {
  const missing: string[] = [];
  for (const r of ROOM_ZONES_2D) {
    if (!ROOM_TO_MATERIAL[r.id]) {
      missing.push(r.id);
    }
  }
  return missing;
}
