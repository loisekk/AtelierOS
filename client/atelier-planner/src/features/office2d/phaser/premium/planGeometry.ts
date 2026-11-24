/** ── Canonical Plan Geometry (Reconstructed from AtelierOS Pixel 2d-v1.png) ──
 *  Derived directly from AtelierOS Pixel 2d-v1.png (1522 x 1033 px) at
 *  originPx = (724.5, 480.0), scale = 20.0 px per world unit.
 *
 *  Encodes:
 *    · Complete outdoor campus bounds (76.10u x 51.65u, exact 1522:1033 aspect)
 *    · Authentic non-uniform room proportions & staggered interior dividers
 *    · True circular CEO Brain Core rotunda (rOuter = 7.55u clipped cleanly at N/S)
 *    · Concave arched Reception north dome (rArch = 8.55u) & twin exterior stairs
 *    · Complete architectural DoorDef registry + collision bounds + navigation graph */

export interface RoomZone {
  id: string;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface DoorGap {
  at: number;
  half: number;
}

export interface PillarDef {
  x: number;
  z: number;
  size: number;
  type?: 'corner' | 'junction' | 'door_jamb' | 'rotunda' | 'facade';
}

export interface WallSeg {
  axis: 'x' | 'z';
  at: number;
  from: number;
  to: number;
  t: number;
  doors: DoorGap[];
  exterior?: boolean;
}

export interface DoorDef {
  id: string;
  label: string;
  fromRoom: string;
  toRoom: string;
  axis: 'x' | 'z';
  x: number;
  z: number;
  facing: 'north' | 'south' | 'east' | 'west';
  kind: 'single' | 'double' | 'side_portal' | 'arch_step';
  width: number;
  height: number;
  defaultState: 'closed' | 'open';
  collisionBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  interactionPoint: { x: number; z: number };
  navEdge: [string, string];
}

export interface PlanGeometry {
  rooms: RoomZone[];
  corridors: RoomZone[];
  walls: WallSeg[];
  pillars: PillarDef[];
  doors: DoorDef[];
}

export const REF_V1_MAPPING = {
  widthPx: 1522,
  heightPx: 1033,
  originPxX: 724.5,
  originPxY: 480.0,
  pxPerUnit: 20.0,
} as const;

export const CAMPUS_WORLD = {
  minX: -36.225,
  maxX: 39.875,
  minZ: -23.80,
  maxZ: 27.85,
  w: 76.10,
  h: 51.65,
} as const;

export const BOUNDS_2D = {
  minX: -22.35,
  maxX: 24.55,
  minZ: -20.45,
  maxZ: 20.55,
  southWingWallZ: 17.20,
  southPlinthBottomZ: 19.35,
} as const;

export const CHAMFER_SW_2D = {
  x1: -22.35,
  z1: 13.75,
  x2: -19.15,
  z2: 17.20,
} as const;

export const CHAMFER_SE_2D = {
  x1: 24.55,
  z1: 13.75,
  x2: 21.35,
  z2: 17.20,
} as const;

export const EXTERIOR_STAIRS_2D = {
  west: { minX: -9.85, maxX: -7.85, minZ: 17.20, maxZ: 20.55 },
  east: { minX: 7.80, maxX: 9.80, minZ: 17.20, maxZ: 20.55 },
} as const;

export const ROTUNDA_2D = {
  cx: -0.05,
  cz: -13.45,
  rOuter: 7.45,
  rWallThickness: 0.48,
  rDais: 4.95,
  rCore: 2.55,
  northClipZ: -20.45,
  southClipZ: -6.48,
} as const;

export const RECEPTION_ARCH_2D = {
  cx: 0.0,
  cz: 20.15,
  archRadius: 8.55,
  sideXLeft: -6.50,
  sideXRight: 6.45,
  shoulderZ: 14.60,
  sideEndZ: 19.30,
  gateHalfW: 3.10,
  gateZ: 20.50,
  thickness: 0.44,
} as const;

/** Computes the Z coordinate along Reception's curved north wall at world X */
export function receptionArchZAtX(x: number): number {
  const dx = x - RECEPTION_ARCH_2D.cx;
  const r2 = RECEPTION_ARCH_2D.archRadius * RECEPTION_ARCH_2D.archRadius;
  return RECEPTION_ARCH_2D.cz - Math.sqrt(Math.max(0, r2 - dx * dx));
}

// 10 reference rooms strictly aligned with AtelierOS Pixel 2d-v1.png
export const ROOM_ZONES_2D: RoomZone[] = [
  // West Column
  { id: 'home_workspace', label: 'Home Workspace',     minX: -22.35, maxX: -8.35, minZ: -20.45, maxZ: -7.75 },
  { id: 'agent_space',    label: 'Agent Space',        minX: -22.35, maxX: -7.75, minZ: -7.75,  maxZ: 4.30 },
  { id: 'knowledge_hub',  label: 'Knowledge Hub',      minX: -22.35, maxX: -8.35, minZ: 4.30,   maxZ: 17.20 },

  // Center Column
  { id: 'brain_chamber',  label: 'CEO Brain Core',     minX: -8.35,  maxX: 8.20,  minZ: -20.45, maxZ: -6.48 },
  { id: 'command_hub',    label: 'Command Hub',        minX: -5.35,  maxX: 5.35,  minZ: -6.48,  maxZ: 2.45 },
  { id: 'meeting_room',   label: 'Meeting Room',       minX: -5.35,  maxX: 5.35,  minZ: 2.45,   maxZ: 11.65 },
  { id: 'reception',      label: 'Reception',          minX: -6.50,  maxX: 6.45,  minZ: 11.60,  maxZ: 20.55 },

  // East Column
  { id: 'showcase',       label: 'Workspace Showcase', minX: 8.20,   maxX: 24.55, minZ: -20.45, maxZ: -7.42 },
  { id: 'office_floor',   label: 'Office Floor',       minX: 7.85,   maxX: 24.55, minZ: -7.42,  maxZ: 3.62 },
  { id: 'ai_club',        label: 'AI Club Lounge',     minX: 8.20,   maxX: 24.55, minZ: 3.62,   maxZ: 17.20 },
];

export const CORRIDOR_ZONES_2D: RoomZone[] = [
  { id: 'corridor_west', label: 'West Spine Corridor', minX: -8.35, maxX: -5.35, minZ: -6.48, maxZ: 17.20 },
  { id: 'corridor_east', label: 'East Spine Corridor', minX: 5.35,  maxX: 8.20,  minZ: -6.48, maxZ: 17.20 },
];

// Preserved for 3D backwards compatibility
export const ROTUNDA = {
  cx: ROTUNDA_2D.cx,
  cz: ROTUNDA_2D.cz,
  rOuter: ROTUNDA_2D.rOuter,
  rDais: ROTUNDA_2D.rDais,
};

export const ENV_T = 0.48; // exterior coping wall thickness
export const INT_T = 0.36; // interior dividing wall thickness

export const DOOR_DEFS_2D: DoorDef[] = [
  // Primary visible front-facing arched wooden doors (from AtelierOS Pixel 2d-v1.png)
  {
    id: 'door_rec_entrance',
    label: 'Reception Main Entrance',
    fromRoom: 'exterior_plaza',
    toRoom: 'reception',
    axis: 'x',
    x: 0.0,
    z: RECEPTION_ARCH_2D.gateZ,
    facing: 'south',
    kind: 'double',
    width: 2.50,
    height: 1.55,
    defaultState: 'closed',
    collisionBounds: { minX: -1.25, maxX: 1.25, minZ: 19.9, maxZ: 21.1 },
    interactionPoint: { x: 0.0, z: 19.65 },
    navEdge: ['exterior_plaza', 'reception'],
  },
  {
    id: 'door_rec_meeting',
    label: 'Reception to Meeting Room Door',
    fromRoom: 'reception',
    toRoom: 'meeting_room',
    axis: 'x',
    x: 0.0,
    z: 11.66,
    facing: 'south',
    kind: 'single',
    width: 2.15,
    height: 1.45,
    defaultState: 'closed',
    collisionBounds: { minX: -1.08, maxX: 1.08, minZ: 11.15, maxZ: 12.2 },
    interactionPoint: { x: 0.0, z: 12.45 },
    navEdge: ['reception', 'meeting_room'],
  },
  {
    id: 'door_mr_command',
    label: 'Meeting Room to Command Hub Door',
    fromRoom: 'meeting_room',
    toRoom: 'command_hub',
    axis: 'x',
    x: 0.0,
    z: 2.45,
    facing: 'south',
    kind: 'single',
    width: 2.15,
    height: 1.45,
    defaultState: 'closed',
    collisionBounds: { minX: -1.08, maxX: 1.08, minZ: 1.95, maxZ: 3.05 },
    interactionPoint: { x: 0.0, z: 3.25 },
    navEdge: ['meeting_room', 'command_hub'],
  },
  {
    id: 'door_ch_brain',
    label: 'Command Hub to CEO Brain Core Door',
    fromRoom: 'command_hub',
    toRoom: 'brain_chamber',
    axis: 'x',
    x: 0.0,
    z: -6.48,
    facing: 'south',
    kind: 'single',
    width: 2.25,
    height: 1.50,
    defaultState: 'closed',
    collisionBounds: { minX: -1.12, maxX: 1.12, minZ: -7.0, maxZ: -5.9 },
    interactionPoint: { x: 0.0, z: -5.70 },
    navEdge: ['command_hub', 'brain_chamber'],
  },
  {
    id: 'door_hw_agent',
    label: 'Home Workspace to Agent Space Door',
    fromRoom: 'home_workspace',
    toRoom: 'agent_space',
    axis: 'x',
    x: -14.80,
    z: -7.75,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.45,
    defaultState: 'closed',
    collisionBounds: { minX: -15.90, maxX: -13.70, minZ: -8.25, maxZ: -7.20 },
    interactionPoint: { x: -14.80, z: -6.95 },
    navEdge: ['home_workspace', 'agent_space'],
  },
  {
    id: 'door_agent_know',
    label: 'Agent Space to Knowledge Hub Door',
    fromRoom: 'agent_space',
    toRoom: 'knowledge_hub',
    axis: 'x',
    x: -14.60,
    z: 4.30,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.45,
    defaultState: 'closed',
    collisionBounds: { minX: -15.70, maxX: -13.50, minZ: 3.75, maxZ: 4.85 },
    interactionPoint: { x: -14.60, z: 5.15 },
    navEdge: ['agent_space', 'knowledge_hub'],
  },
  {
    id: 'door_sc_office',
    label: 'Showcase to Office Floor Door',
    fromRoom: 'showcase',
    toRoom: 'office_floor',
    axis: 'x',
    x: 16.35,
    z: -7.42,
    facing: 'south',
    kind: 'single',
    width: 2.15,
    height: 1.45,
    defaultState: 'closed',
    collisionBounds: { minX: 15.27, maxX: 17.43, minZ: -7.95, maxZ: -6.88 },
    interactionPoint: { x: 16.35, z: -6.60 },
    navEdge: ['showcase', 'office_floor'],
  },
  {
    id: 'door_office_aiclub',
    label: 'Office Floor to AI Club Door',
    fromRoom: 'office_floor',
    toRoom: 'ai_club',
    axis: 'x',
    x: 15.75,
    z: 3.62,
    facing: 'south',
    kind: 'single',
    width: 2.15,
    height: 1.45,
    defaultState: 'closed',
    collisionBounds: { minX: 14.67, maxX: 16.83, minZ: 3.08, maxZ: 4.18 },
    interactionPoint: { x: 15.75, z: 4.45 },
    navEdge: ['office_floor', 'ai_club'],
  },

  // Corridor side-portal doors & architectural passages ensuring full 10-room navigation
  {
    id: 'door_corr_w_agent',
    label: 'West Corridor to Agent Space Portal',
    fromRoom: 'corridor_west',
    toRoom: 'agent_space',
    axis: 'z',
    x: -7.75,
    z: -1.80,
    facing: 'east',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: -8.05, maxX: -7.45, minZ: -2.68, maxZ: -0.92 },
    interactionPoint: { x: -6.70, z: -1.80 },
    navEdge: ['corridor_west', 'agent_space'],
  },
  {
    id: 'door_corr_w_know',
    label: 'West Corridor to Knowledge Hub Portal',
    fromRoom: 'corridor_west',
    toRoom: 'knowledge_hub',
    axis: 'z',
    x: -8.35,
    z: 10.60,
    facing: 'east',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: -8.65, maxX: -8.05, minZ: 9.72, maxZ: 11.48 },
    interactionPoint: { x: -7.20, z: 10.60 },
    navEdge: ['corridor_west', 'knowledge_hub'],
  },
  {
    id: 'door_corr_w_command',
    label: 'West Corridor to Command Hub Portal',
    fromRoom: 'corridor_west',
    toRoom: 'command_hub',
    axis: 'z',
    x: -5.35,
    z: -1.80,
    facing: 'west',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: -5.65, maxX: -5.05, minZ: -2.68, maxZ: -0.92 },
    interactionPoint: { x: -6.20, z: -1.80 },
    navEdge: ['corridor_west', 'command_hub'],
  },
  {
    id: 'door_corr_w_meeting',
    label: 'West Corridor to Meeting Room Portal',
    fromRoom: 'corridor_west',
    toRoom: 'meeting_room',
    axis: 'z',
    x: -5.35,
    z: 7.40,
    facing: 'west',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: -5.65, maxX: -5.05, minZ: 6.52, maxZ: 8.28 },
    interactionPoint: { x: -6.20, z: 7.40 },
    navEdge: ['corridor_west', 'meeting_room'],
  },
  {
    id: 'door_corr_w_rec',
    label: 'West Corridor to Reception Terrace Portal',
    fromRoom: 'corridor_west',
    toRoom: 'reception',
    axis: 'z',
    x: -6.50,
    z: 16.00,
    facing: 'west',
    kind: 'side_portal',
    width: 0.48,
    height: 1.70,
    defaultState: 'open',
    collisionBounds: { minX: -6.80, maxX: -6.20, minZ: 15.15, maxZ: 16.85 },
    interactionPoint: { x: -7.15, z: 16.00 },
    navEdge: ['corridor_west', 'reception'],
  },
  {
    id: 'door_corr_e_office',
    label: 'East Corridor to Office Floor Portal',
    fromRoom: 'corridor_east',
    toRoom: 'office_floor',
    axis: 'z',
    x: 7.85,
    z: -1.80,
    facing: 'west',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: 7.55, maxX: 8.15, minZ: -2.68, maxZ: -0.92 },
    interactionPoint: { x: 6.80, z: -1.80 },
    navEdge: ['corridor_east', 'office_floor'],
  },
  {
    id: 'door_corr_e_aiclub',
    label: 'East Corridor to AI Club Portal',
    fromRoom: 'corridor_east',
    toRoom: 'ai_club',
    axis: 'z',
    x: 8.20,
    z: 10.60,
    facing: 'west',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: 7.90, maxX: 8.50, minZ: 9.72, maxZ: 11.48 },
    interactionPoint: { x: 7.10, z: 10.60 },
    navEdge: ['corridor_east', 'ai_club'],
  },
  {
    id: 'door_corr_e_command',
    label: 'East Corridor to Command Hub Portal',
    fromRoom: 'corridor_east',
    toRoom: 'command_hub',
    axis: 'z',
    x: 5.35,
    z: -1.80,
    facing: 'east',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: 5.05, maxX: 5.65, minZ: -2.68, maxZ: -0.92 },
    interactionPoint: { x: 6.20, z: -1.80 },
    navEdge: ['corridor_east', 'command_hub'],
  },
  {
    id: 'door_corr_e_meeting',
    label: 'East Corridor to Meeting Room Portal',
    fromRoom: 'corridor_east',
    toRoom: 'meeting_room',
    axis: 'z',
    x: 5.35,
    z: 7.40,
    facing: 'east',
    kind: 'side_portal',
    width: 0.42,
    height: 1.75,
    defaultState: 'open',
    collisionBounds: { minX: 5.05, maxX: 5.65, minZ: 6.52, maxZ: 8.28 },
    interactionPoint: { x: 6.20, z: 7.40 },
    navEdge: ['corridor_east', 'meeting_room'],
  },
  {
    id: 'door_corr_e_rec',
    label: 'East Corridor to Reception Terrace Portal',
    fromRoom: 'corridor_east',
    toRoom: 'reception',
    axis: 'z',
    x: 6.45,
    z: 16.00,
    facing: 'east',
    kind: 'side_portal',
    width: 0.48,
    height: 1.70,
    defaultState: 'open',
    collisionBounds: { minX: 6.15, maxX: 6.75, minZ: 15.15, maxZ: 16.85 },
    interactionPoint: { x: 7.10, z: 16.00 },
    navEdge: ['corridor_east', 'reception'],
  },
];

let cached: PlanGeometry | null = null;

export function computePlanGeometry(): PlanGeometry {
  if (cached) return cached;

  const walls: WallSeg[] = [
    // ── Exterior North Wall (with stepped NW/NE corner jogs matching v1) ──
    { axis: 'x', at: BOUNDS_2D.minZ, from: -20.85, to: 23.05, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.minZ + 0.85, from: BOUNDS_2D.minX, to: -20.85, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.minZ + 0.85, from: 23.05, to: BOUNDS_2D.maxX, t: ENV_T, doors: [], exterior: true },

    // ── Exterior West & East Walls (stopping cleanly at 45° chamfer tops) ─
    { axis: 'z', at: BOUNDS_2D.minX, from: BOUNDS_2D.minZ + 0.85, to: CHAMFER_SW_2D.z1, t: ENV_T, doors: [], exterior: true },
    { axis: 'z', at: BOUNDS_2D.maxX, from: BOUNDS_2D.minZ + 0.85, to: CHAMFER_SE_2D.z1, t: ENV_T, doors: [], exterior: true },

    // ── Exterior Wing South Walls (Knowledge Hub & AI Club) ────────────────
    { axis: 'x', at: BOUNDS_2D.southWingWallZ, from: CHAMFER_SW_2D.x2, to: -8.35, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.southWingWallZ, from: 8.20, to: CHAMFER_SE_2D.x2, t: ENV_T, doors: [], exterior: true },

    // ── Reception Side Piers & Stepped Front Gate Wall ─────────────────────
    {
      axis: 'z', at: RECEPTION_ARCH_2D.sideXLeft, from: RECEPTION_ARCH_2D.shoulderZ, to: RECEPTION_ARCH_2D.sideEndZ, t: ENV_T,
      doors: [{ at: 16.00, half: 0.85 }], exterior: true,
    },
    {
      axis: 'z', at: RECEPTION_ARCH_2D.sideXRight, from: RECEPTION_ARCH_2D.shoulderZ, to: RECEPTION_ARCH_2D.sideEndZ, t: ENV_T,
      doors: [{ at: 16.00, half: 0.85 }], exterior: true,
    },
    // Inner terrace wing turns & main entrance portico wall
    { axis: 'x', at: RECEPTION_ARCH_2D.sideEndZ, from: RECEPTION_ARCH_2D.sideXLeft, to: -RECEPTION_ARCH_2D.gateHalfW, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: RECEPTION_ARCH_2D.sideEndZ, from: RECEPTION_ARCH_2D.gateHalfW, to: RECEPTION_ARCH_2D.sideXRight, t: ENV_T, doors: [], exterior: true },
    { axis: 'z', at: -RECEPTION_ARCH_2D.gateHalfW, from: RECEPTION_ARCH_2D.sideEndZ, to: RECEPTION_ARCH_2D.gateZ, t: ENV_T, doors: [], exterior: true },
    { axis: 'z', at: RECEPTION_ARCH_2D.gateHalfW, from: RECEPTION_ARCH_2D.sideEndZ, to: RECEPTION_ARCH_2D.gateZ, t: ENV_T, doors: [], exterior: true },
    {
      axis: 'x', at: RECEPTION_ARCH_2D.gateZ, from: -RECEPTION_ARCH_2D.gateHalfW, to: RECEPTION_ARCH_2D.gateHalfW, t: ENV_T,
      doors: [{ at: 0.0, half: 1.25 }], exterior: true,
    },

    // ── Wing <-> Central Corridor Vertical Dividers ────────────────────────
    // West Wing (steps slightly east to -7.75 along Agent Space!)
    { axis: 'z', at: -8.35, from: BOUNDS_2D.minZ, to: -7.75, t: INT_T, doors: [] },
    { axis: 'z', at: -7.75, from: -7.75, to: 4.30, t: INT_T, doors: [{ at: -1.80, half: 0.88 }] },
    { axis: 'z', at: -8.35, from: 4.30, to: 17.20, t: INT_T, doors: [{ at: 10.60, half: 0.88 }] },
    { axis: 'x', at: -7.75, from: -8.35, to: -7.75, t: INT_T, doors: [] },
    { axis: 'x', at: 4.30, from: -8.35, to: -7.75, t: INT_T, doors: [] },

    // East Wing (steps slightly west to 7.85 along Office Floor!)
    { axis: 'z', at: 8.20, from: BOUNDS_2D.minZ, to: -7.42, t: INT_T, doors: [] },
    { axis: 'z', at: 7.85, from: -7.42, to: 3.62, t: INT_T, doors: [{ at: -1.80, half: 0.88 }] },
    { axis: 'z', at: 8.20, from: 3.62, to: 17.20, t: INT_T, doors: [{ at: 10.60, half: 0.88 }] },
    { axis: 'x', at: -7.42, from: 7.85, to: 8.20, t: INT_T, doors: [] },
    { axis: 'x', at: 3.62, from: 7.85, to: 8.20, t: INT_T, doors: [] },

    // ── Central Column Corridor Walls (x = -5.35 & x = 5.35) ───────────────
    {
      axis: 'z', at: -5.35, from: -6.48, to: 13.05, t: INT_T,
      doors: [{ at: -1.80, half: 0.88 }, { at: 7.40, half: 0.88 }],
    },
    {
      axis: 'z', at: 5.35, from: -6.48, to: 13.05, t: INT_T,
      doors: [{ at: -1.80, half: 0.88 }, { at: 7.40, half: 0.88 }],
    },

    // ── Horizontal Room Dividing Walls (with real wooden doors) ────────────
    // West wing
    { axis: 'x', at: -7.75, from: BOUNDS_2D.minX, to: -8.35, t: INT_T, doors: [{ at: -14.80, half: 1.10 }] },
    { axis: 'x', at: 4.30,  from: BOUNDS_2D.minX, to: -7.75, t: INT_T, doors: [{ at: -14.60, half: 1.10 }] },

    // East wing
    { axis: 'x', at: -7.42, from: 8.20, to: BOUNDS_2D.maxX, t: INT_T, doors: [{ at: 16.35, half: 1.08 }] },
    { axis: 'x', at: 3.62,  from: 7.85, to: BOUNDS_2D.maxX, t: INT_T, doors: [{ at: 15.75, half: 1.08 }] },

    // Center column (Brain <-> Command hub wall spans Brain spandrel box -8.35..8.20 leaving corridor stairs clear)
    { axis: 'x', at: -6.48, from: -8.35, to: -7.65, t: INT_T, doors: [] },
    { axis: 'x', at: -6.48, from: -5.35, to: 5.35,  t: INT_T, doors: [{ at: 0.0, half: 1.12 }] },
    { axis: 'x', at: -6.48, from: 7.65,  to: 8.20,  t: INT_T, doors: [] },
    { axis: 'x', at: 2.45,  from: -5.35, to: 5.35,  t: INT_T, doors: [{ at: 0.0, half: 1.08 }] },
  ];

  cached = {
    rooms: ROOM_ZONES_2D,
    corridors: CORRIDOR_ZONES_2D,
    walls,
    pillars: STRUCTURAL_PILLARS_2D,
    doors: DOOR_DEFS_2D,
  };
  return cached;
}

export const STRUCTURAL_PILLARS_2D: PillarDef[] = [
  // ── Outer Envelope Corners, Stepped Jogs & Chamfers ────────────────────
  { x: -20.85, z: BOUNDS_2D.minZ, size: 0.62, type: 'corner' },
  { x: -22.35, z: BOUNDS_2D.minZ + 0.85, size: 0.60, type: 'corner' },
  { x: 23.05,  z: BOUNDS_2D.minZ, size: 0.62, type: 'corner' },
  { x: BOUNDS_2D.maxX, z: BOUNDS_2D.minZ + 0.85, size: 0.60, type: 'corner' },
  { x: -0.05,  z: BOUNDS_2D.minZ, size: 0.64, type: 'rotunda' }, // North Brain Keystone Pier

  // West & East exterior wall T-junctions
  { x: BOUNDS_2D.minX, z: -7.75, size: 0.56, type: 'junction' },
  { x: BOUNDS_2D.minX, z: 4.30,  size: 0.56, type: 'junction' },
  { x: BOUNDS_2D.maxX, z: -7.42, size: 0.56, type: 'junction' },
  { x: BOUNDS_2D.maxX, z: 3.62,  size: 0.56, type: 'junction' },

  // SW & SE 45-degree chamfer corner piers
  { x: CHAMFER_SW_2D.x1, z: CHAMFER_SW_2D.z1, size: 0.60, type: 'corner' },
  { x: CHAMFER_SW_2D.x2, z: CHAMFER_SW_2D.z2, size: 0.60, type: 'corner' },
  { x: CHAMFER_SE_2D.x1, z: CHAMFER_SE_2D.z1, size: 0.60, type: 'corner' },
  { x: CHAMFER_SE_2D.x2, z: CHAMFER_SE_2D.z2, size: 0.60, type: 'corner' },

  // Wing south buttresses & stair flanking piers
  { x: -13.60, z: BOUNDS_2D.southWingWallZ, size: 0.56, type: 'facade' },
  { x: -8.35,  z: BOUNDS_2D.southWingWallZ, size: 0.60, type: 'corner' },
  { x: 8.20,   z: BOUNDS_2D.southWingWallZ, size: 0.60, type: 'corner' },
  { x: 14.20,  z: BOUNDS_2D.southWingWallZ, size: 0.56, type: 'facade' },

  // ── Brain / Wing North & Corridor Junction Piers ──────────────────────
  { x: -8.35, z: BOUNDS_2D.minZ, size: 0.58, type: 'junction' },
  { x: 8.20,  z: BOUNDS_2D.minZ, size: 0.58, type: 'junction' },
  { x: -8.35, z: -7.75, size: 0.52, type: 'junction' },
  { x: -7.75, z: -6.48, size: 0.52, type: 'junction' },
  { x: -7.75, z: 4.30,  size: 0.52, type: 'junction' },
  { x: -8.35, z: 4.30,  size: 0.50, type: 'junction' },

  { x: 8.20, z: -7.42, size: 0.52, type: 'junction' },
  { x: 7.85, z: -6.48, size: 0.52, type: 'junction' },
  { x: 7.85, z: 3.62,  size: 0.52, type: 'junction' },
  { x: 8.20, z: 3.62,  size: 0.50, type: 'junction' },

  // ── Center Column Spine Piers ──────────────────────────────────────────
  { x: -5.35, z: -6.48, size: 0.54, type: 'junction' },
  { x: 5.35,  z: -6.48, size: 0.54, type: 'junction' },
  { x: -5.35, z: 2.45,  size: 0.50, type: 'junction' },
  { x: 5.35,  z: 2.45,  size: 0.50, type: 'junction' },
  { x: -5.35, z: 12.60, size: 0.50, type: 'junction' },
  { x: 5.35,  z: 12.60, size: 0.50, type: 'junction' },

  // ── Reception Arch & Main Entrance Gate Pillars ────────────────────────
  { x: RECEPTION_ARCH_2D.sideXLeft,  z: RECEPTION_ARCH_2D.shoulderZ, size: 0.56, type: 'corner' },
  { x: RECEPTION_ARCH_2D.sideXRight, z: RECEPTION_ARCH_2D.shoulderZ, size: 0.56, type: 'corner' },
  { x: RECEPTION_ARCH_2D.sideXLeft,  z: RECEPTION_ARCH_2D.sideEndZ,  size: 0.54, type: 'corner' },
  { x: RECEPTION_ARCH_2D.sideXRight, z: RECEPTION_ARCH_2D.sideEndZ,  size: 0.54, type: 'corner' },
  { x: -RECEPTION_ARCH_2D.gateHalfW, z: RECEPTION_ARCH_2D.gateZ, size: 0.58, type: 'corner' },
  { x: RECEPTION_ARCH_2D.gateHalfW,  z: RECEPTION_ARCH_2D.gateZ, size: 0.58, type: 'corner' },
  { x: -1.35, z: RECEPTION_ARCH_2D.gateZ, size: 0.52, type: 'door_jamb' },
  { x: 1.35,  z: RECEPTION_ARCH_2D.gateZ, size: 0.52, type: 'door_jamb' },
];
