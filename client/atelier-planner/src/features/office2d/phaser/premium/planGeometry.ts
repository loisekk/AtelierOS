/** ── Canonical Plan Geometry (Reconstructed from AtelierOS Pixel 2d-v1.png) ──
 *  Derived directly from AtelierOS Pixel 2d-v1.png (1522 x 1033 px) at
 *  originPx = (724.5, 480.0), scale = 20.0 px per world unit.
 *
 *  Phase D — Problem 01 Architectural Blueprint Fidelity:
 *    · Exact outer building silhouette including NW/NE corner jogs, upper-to-mid
 *      outward West/East side wall jogs, and north roof buttress cornices
 *    · Exact 10-room proportions, 0.56u–0.62u coping walls, and ~1.5u spine corridors
 *    · Elliptical perspective-matched CEO Brain Core rotunda & concave niche wall
 *    · Concave arched Reception dome, stepped entrance balustrade & twin stairs
 *    · Exact 8 visible arched doorway positions + 10 logical corridor portals */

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

export interface ButtressDef {
  x: number;
  zTop: number;
  zBot: number;
  width: number;
}

export interface CorniceDef {
  fromX: number;
  toX: number;
  zTop: number;
  zBot: number;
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
  minX: -22.55,
  minXUpper: -22.05,
  westJogZ: -12.40,
  maxX: 24.55,
  maxXUpper: 24.00,
  eastJogZ: -11.60,
  minZ: -20.60,
  nwStepX: -19.70,
  neStepX: 22.10,
  northStepDrop: 0.72,
  maxZ: 21.85,
  southWingWallZ: 17.15,
  southPlinthBottomZ: 20.50,
} as const;

export const CHAMFER_SW_2D = {
  x1: -22.55,
  z1: 13.45,
  x2: -19.15,
  z2: 17.15,
} as const;

export const CHAMFER_SE_2D = {
  x1: 24.55,
  z1: 13.50,
  x2: 21.15,
  z2: 17.15,
} as const;

export const EXTERIOR_STAIRS_2D = {
  west: { minX: -9.82, maxX: -8.02, minZ: 17.15, maxZ: 22.15 },
  east: { minX: 7.98, maxX: 9.78, minZ: 17.15, maxZ: 22.15 },
} as const;

export const NORTH_BUTTRESSES_2D: ButtressDef[] = [
  { x: -16.00, zTop: -21.80, zBot: -19.60, width: 0.72 },
  { x: -12.25, zTop: -21.80, zBot: -19.60, width: 0.72 },
  { x: 14.20, zTop: -21.80, zBot: -19.60, width: 0.72 },
  { x: 18.80, zTop: -21.80, zBot: -19.60, width: 0.72 },
];

export const NORTH_CORNICES_2D: CorniceDef[] = [
  { fromX: -16.00, toX: -12.25, zTop: -21.55, zBot: -20.60 },
  { fromX: 14.20, toX: 18.80, zTop: -21.55, zBot: -20.60 },
];

export const ROTUNDA_2D = {
  cx: -0.05,
  cz: -13.80,
  rOuter: 7.55,
  rxOuter: 7.55,
  ryOuter: 6.50,
  rWallThickness: 0.66,
  rDais: 4.30,
  rxDais: 4.30,
  ryDais: 3.30,
  daisCz: -13.38,
  rCore: 2.55,
  northClipZ: -20.45,
  southClipZ: -7.28,
} as const;

export const RECEPTION_ARCH_2D = {
  cx: -0.02,
  cz: 20.29,
  rxArch: 9.19,
  ryArch: 9.19,
  archRadius: 9.19,
  sideXLeft: -6.32,
  sideXRight: 6.28,
  shoulderZ: 13.60,
  sideEndZ: 18.85,
  gateHalfW: 2.35,
  gateZ: 21.35,
  thickness: 0.56,
} as const;

/** Computes the Z coordinate along Reception's concave north elliptical arch at world X */
export function receptionArchZAtX(x: number): number {
  const nx = Math.min(1, Math.abs(x - RECEPTION_ARCH_2D.cx) / RECEPTION_ARCH_2D.rxArch);
  return RECEPTION_ARCH_2D.cz - RECEPTION_ARCH_2D.ryArch * Math.sqrt(Math.max(0, 1 - nx * nx));
}

// 10 reference rooms strictly aligned with AtelierOS Pixel 2d-v1.png
export const ROOM_ZONES_2D: RoomZone[] = [
  // West Column
  { id: 'home_workspace', label: 'Home Workspace',     minX: -22.05, maxX: -8.32, minZ: -20.60, maxZ: -8.15 },
  { id: 'agent_space',    label: 'Agent Space',        minX: -22.55, maxX: -7.75, minZ: -8.15,  maxZ: 4.25 },
  { id: 'knowledge_hub',  label: 'Knowledge Hub',      minX: -22.55, maxX: -8.32, minZ: 4.25,   maxZ: 17.15 },

  // Center Column
  { id: 'brain_chamber',  label: 'CEO Brain Core',     minX: -8.32,  maxX: 8.15,  minZ: -20.60, maxZ: -7.28 },
  { id: 'command_hub',    label: 'Command Hub',        minX: -5.35,  maxX: 5.35,  minZ: -7.28,  maxZ: 2.45 },
  { id: 'meeting_room',   label: 'Meeting Room',       minX: -5.35,  maxX: 5.35,  minZ: 2.45,   maxZ: 12.15 },
  { id: 'reception',      label: 'Reception',          minX: -6.32,  maxX: 6.28,  minZ: 11.05,  maxZ: 21.85 },

  // East Column
  { id: 'showcase',       label: 'Workspace Showcase', minX: 8.15,   maxX: 24.00, minZ: -20.60, maxZ: -7.45 },
  { id: 'office_floor',   label: 'Office Floor',       minX: 7.80,   maxX: 24.55, minZ: -7.45,  maxZ: 3.55 },
  { id: 'ai_club',        label: 'AI Club Lounge',     minX: 8.42,   maxX: 24.55, minZ: 3.55,   maxZ: 17.15 },
];

export const CORRIDOR_ZONES_2D: RoomZone[] = [
  { id: 'corridor_west', label: 'West Spine Corridor', minX: -8.32, maxX: -5.35, minZ: -7.28, maxZ: 17.15 },
  { id: 'corridor_east', label: 'East Spine Corridor', minX: 5.35,  maxX: 8.42,  minZ: -7.28, maxZ: 17.15 },
];

// Preserved for 3D backwards compatibility
export const ROTUNDA = {
  cx: ROTUNDA_2D.cx,
  cz: ROTUNDA_2D.cz,
  rOuter: ROTUNDA_2D.rOuter,
  rDais: ROTUNDA_2D.rDais,
};

export const ENV_T = 0.62; // exterior sandstone coping thickness
export const INT_T = 0.56; // interior dividing wall coping thickness

export const DOOR_DEFS_2D: DoorDef[] = [
  // 8 visible arched wooden doors directly measured from AtelierOS Pixel 2d-v1.png
  {
    id: 'door_rec_entrance',
    label: 'Reception Main Entrance',
    fromRoom: 'exterior_plaza',
    toRoom: 'reception',
    axis: 'x',
    x: -0.02,
    z: RECEPTION_ARCH_2D.gateZ,
    facing: 'south',
    kind: 'double',
    width: 2.75,
    height: 2.10,
    defaultState: 'closed',
    collisionBounds: { minX: -1.40, maxX: 1.36, minZ: 20.65, maxZ: 22.10 },
    interactionPoint: { x: -0.02, z: 20.20 },
    navEdge: ['exterior_plaza', 'reception'],
  },
  {
    id: 'door_rec_meeting',
    label: 'Reception to Meeting Room Door',
    fromRoom: 'reception',
    toRoom: 'meeting_room',
    axis: 'x',
    x: -0.02,
    z: 11.15,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.95,
    defaultState: 'closed',
    collisionBounds: { minX: -1.12, maxX: 1.08, minZ: 10.65, maxZ: 11.75 },
    interactionPoint: { x: -0.02, z: 12.15 },
    navEdge: ['reception', 'meeting_room'],
  },
  {
    id: 'door_mr_command',
    label: 'Meeting Room to Command Hub Door',
    fromRoom: 'meeting_room',
    toRoom: 'command_hub',
    axis: 'x',
    x: -0.02,
    z: 2.45,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.90,
    defaultState: 'closed',
    collisionBounds: { minX: -1.12, maxX: 1.08, minZ: 1.90, maxZ: 3.10 },
    interactionPoint: { x: -0.02, z: 3.35 },
    navEdge: ['meeting_room', 'command_hub'],
  },
  {
    id: 'door_ch_brain',
    label: 'Command Hub to CEO Brain Core Door',
    fromRoom: 'command_hub',
    toRoom: 'brain_chamber',
    axis: 'x',
    x: -0.02,
    z: -7.35,
    facing: 'south',
    kind: 'single',
    width: 2.25,
    height: 1.90,
    defaultState: 'closed',
    collisionBounds: { minX: -1.14, maxX: 1.10, minZ: -7.85, maxZ: -6.75 },
    interactionPoint: { x: -0.02, z: -6.45 },
    navEdge: ['command_hub', 'brain_chamber'],
  },
  {
    id: 'door_hw_agent',
    label: 'Home Workspace to Agent Space Door',
    fromRoom: 'home_workspace',
    toRoom: 'agent_space',
    axis: 'x',
    x: -12.625,
    z: -8.15,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.90,
    defaultState: 'closed',
    collisionBounds: { minX: -13.72, maxX: -11.52, minZ: -8.70, maxZ: -7.55 },
    interactionPoint: { x: -12.625, z: -7.25 },
    navEdge: ['home_workspace', 'agent_space'],
  },
  {
    id: 'door_agent_know',
    label: 'Agent Space to Knowledge Hub Door',
    fromRoom: 'agent_space',
    toRoom: 'knowledge_hub',
    axis: 'x',
    x: -10.925,
    z: 4.25,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.90,
    defaultState: 'closed',
    collisionBounds: { minX: -12.02, maxX: -9.82, minZ: 3.70, maxZ: 4.85 },
    interactionPoint: { x: -10.925, z: 5.15 },
    navEdge: ['agent_space', 'knowledge_hub'],
  },
  {
    id: 'door_sc_office',
    label: 'Showcase to Office Floor Door',
    fromRoom: 'showcase',
    toRoom: 'office_floor',
    axis: 'x',
    x: 15.075,
    z: -7.45,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.90,
    defaultState: 'closed',
    collisionBounds: { minX: 13.98, maxX: 16.18, minZ: -8.00, maxZ: -6.85 },
    interactionPoint: { x: 15.075, z: -6.55 },
    navEdge: ['showcase', 'office_floor'],
  },
  {
    id: 'door_office_aiclub',
    label: 'Office Floor to AI Club Door',
    fromRoom: 'office_floor',
    toRoom: 'ai_club',
    axis: 'x',
    x: 16.175,
    z: 3.55,
    facing: 'south',
    kind: 'single',
    width: 2.20,
    height: 1.90,
    defaultState: 'closed',
    collisionBounds: { minX: 15.08, maxX: 17.28, minZ: 3.00, maxZ: 4.15 },
    interactionPoint: { x: 16.175, z: 4.45 },
    navEdge: ['office_floor', 'ai_club'],
  },

  // Logical corridor circulation portals (flush architectural passages; no visual coping breaks)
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
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: -8.05, maxX: -7.45, minZ: -2.65, maxZ: -0.95 },
    interactionPoint: { x: -6.70, z: -1.80 },
    navEdge: ['corridor_west', 'agent_space'],
  },
  {
    id: 'door_corr_w_know',
    label: 'West Corridor to Knowledge Hub Portal',
    fromRoom: 'corridor_west',
    toRoom: 'knowledge_hub',
    axis: 'z',
    x: -8.32,
    z: 10.60,
    facing: 'east',
    kind: 'side_portal',
    width: 0.42,
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: -8.62, maxX: -8.02, minZ: 9.75, maxZ: 11.45 },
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
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: -5.65, maxX: -5.05, minZ: -2.65, maxZ: -0.95 },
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
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: -5.65, maxX: -5.05, minZ: 6.55, maxZ: 8.25 },
    interactionPoint: { x: -6.20, z: 7.40 },
    navEdge: ['corridor_west', 'meeting_room'],
  },
  {
    id: 'door_corr_w_rec',
    label: 'West Corridor to Reception Terrace Portal',
    fromRoom: 'corridor_west',
    toRoom: 'reception',
    axis: 'z',
    x: -6.32,
    z: 15.80,
    facing: 'west',
    kind: 'side_portal',
    width: 0.48,
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: -6.62, maxX: -6.02, minZ: 14.95, maxZ: 16.65 },
    interactionPoint: { x: -7.10, z: 15.80 },
    navEdge: ['corridor_west', 'reception'],
  },
  {
    id: 'door_corr_e_office',
    label: 'East Corridor to Office Floor Portal',
    fromRoom: 'corridor_east',
    toRoom: 'office_floor',
    axis: 'z',
    x: 7.80,
    z: -1.80,
    facing: 'west',
    kind: 'side_portal',
    width: 0.42,
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: 7.50, maxX: 8.10, minZ: -2.65, maxZ: -0.95 },
    interactionPoint: { x: 6.80, z: -1.80 },
    navEdge: ['corridor_east', 'office_floor'],
  },
  {
    id: 'door_corr_e_aiclub',
    label: 'East Corridor to AI Club Portal',
    fromRoom: 'corridor_east',
    toRoom: 'ai_club',
    axis: 'z',
    x: 8.42,
    z: 10.60,
    facing: 'west',
    kind: 'side_portal',
    width: 0.42,
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: 8.12, maxX: 8.72, minZ: 9.75, maxZ: 11.45 },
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
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: 5.05, maxX: 5.65, minZ: -2.65, maxZ: -0.95 },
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
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: 5.05, maxX: 5.65, minZ: 6.55, maxZ: 8.25 },
    interactionPoint: { x: 6.20, z: 7.40 },
    navEdge: ['corridor_east', 'meeting_room'],
  },
  {
    id: 'door_corr_e_rec',
    label: 'East Corridor to Reception Terrace Portal',
    fromRoom: 'corridor_east',
    toRoom: 'reception',
    axis: 'z',
    x: 6.28,
    z: 15.80,
    facing: 'east',
    kind: 'side_portal',
    width: 0.48,
    height: 1.65,
    defaultState: 'open',
    collisionBounds: { minX: 5.98, maxX: 6.58, minZ: 14.95, maxZ: 16.65 },
    interactionPoint: { x: 7.05, z: 15.80 },
    navEdge: ['corridor_east', 'reception'],
  },
];

let cached: PlanGeometry | null = null;

export function computePlanGeometry(): PlanGeometry {
  if (cached) return cached;

  const walls: WallSeg[] = [
    // ── Exterior North Wall (with stepped NW/NE corner jogs matching v1) ──
    { axis: 'x', at: BOUNDS_2D.minZ, from: BOUNDS_2D.nwStepX, to: BOUNDS_2D.neStepX, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, from: BOUNDS_2D.minXUpper, to: BOUNDS_2D.nwStepX, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, from: BOUNDS_2D.neStepX, to: BOUNDS_2D.maxXUpper, t: ENV_T, doors: [], exterior: true },

    // ── Exterior West & East Walls (with outward mid-building jogs down to chamfers) ─
    { axis: 'z', at: BOUNDS_2D.minXUpper, from: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, to: BOUNDS_2D.westJogZ, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.westJogZ, from: BOUNDS_2D.minX, to: BOUNDS_2D.minXUpper, t: ENV_T, doors: [], exterior: true },
    { axis: 'z', at: BOUNDS_2D.minX, from: BOUNDS_2D.westJogZ, to: CHAMFER_SW_2D.z1, t: ENV_T, doors: [], exterior: true },

    { axis: 'z', at: BOUNDS_2D.maxXUpper, from: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, to: BOUNDS_2D.eastJogZ, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.eastJogZ, from: BOUNDS_2D.maxXUpper, to: BOUNDS_2D.maxX, t: ENV_T, doors: [], exterior: true },
    { axis: 'z', at: BOUNDS_2D.maxX, from: BOUNDS_2D.eastJogZ, to: CHAMFER_SE_2D.z1, t: ENV_T, doors: [], exterior: true },

    // ── Exterior Wing South Walls (Knowledge Hub & AI Club) ────────────────
    { axis: 'x', at: BOUNDS_2D.southWingWallZ, from: CHAMFER_SW_2D.x2, to: -8.32, t: ENV_T, doors: [], exterior: true },
    { axis: 'x', at: BOUNDS_2D.southWingWallZ, from: 8.42, to: CHAMFER_SE_2D.x2, t: ENV_T, doors: [], exterior: true },

    // ── Reception Side Piers & Portico Gate Wall ───────────────────────────
    { axis: 'z', at: RECEPTION_ARCH_2D.sideXLeft, from: RECEPTION_ARCH_2D.shoulderZ, to: RECEPTION_ARCH_2D.sideEndZ, t: ENV_T, doors: [], exterior: true },
    { axis: 'z', at: RECEPTION_ARCH_2D.sideXRight, from: RECEPTION_ARCH_2D.shoulderZ, to: RECEPTION_ARCH_2D.sideEndZ, t: ENV_T, doors: [], exterior: true },
    {
      axis: 'x', at: RECEPTION_ARCH_2D.gateZ, from: -RECEPTION_ARCH_2D.gateHalfW, to: RECEPTION_ARCH_2D.gateHalfW, t: ENV_T,
      doors: [{ at: -0.02, half: 1.38 }], exterior: true,
    },

    // ── Wing <-> Central Corridor Vertical Dividers (clean solid masonry matching v1) ──
    { axis: 'z', at: -8.32, from: BOUNDS_2D.minZ, to: -8.15, t: INT_T, doors: [] },
    { axis: 'z', at: -7.75, from: -8.15, to: 4.25, t: INT_T, doors: [] },
    { axis: 'z', at: -8.32, from: 4.25, to: 17.15, t: INT_T, doors: [] },
    { axis: 'x', at: -8.15, from: -8.32, to: -7.75, t: INT_T, doors: [] },
    { axis: 'x', at: 4.25, from: -8.32, to: -7.75, t: INT_T, doors: [] },

    { axis: 'z', at: 8.15, from: BOUNDS_2D.minZ, to: -7.45, t: INT_T, doors: [] },
    { axis: 'z', at: 7.80, from: -7.45, to: 3.55, t: INT_T, doors: [] },
    { axis: 'z', at: 8.42, from: 3.55, to: 17.15, t: INT_T, doors: [] },
    { axis: 'x', at: -7.45, from: 7.80, to: 8.15, t: INT_T, doors: [] },
    { axis: 'x', at: 3.55, from: 7.80, to: 8.42, t: INT_T, doors: [] },

    // ── Central Column Corridor Walls (x = -5.35 & x = 5.35) ───────────────
    { axis: 'z', at: -5.35, from: -7.28, to: 12.15, t: INT_T, doors: [] },
    { axis: 'z', at: 5.35, from: -7.28, to: 12.15, t: INT_T, doors: [] },

    // ── Horizontal Room Dividing Walls (with exact arched doorways) ────────
    { axis: 'x', at: -8.15, from: BOUNDS_2D.minX, to: -8.32, t: INT_T, doors: [{ at: -12.625, half: 1.10 }] },
    { axis: 'x', at: 4.25,  from: BOUNDS_2D.minX, to: -7.75, t: INT_T, doors: [{ at: -10.925, half: 1.10 }] },

    { axis: 'x', at: -7.45, from: 8.15, to: BOUNDS_2D.maxX, t: INT_T, doors: [{ at: 15.075, half: 1.10 }] },
    { axis: 'x', at: 3.55,  from: 7.80, to: BOUNDS_2D.maxX, t: INT_T, doors: [{ at: 16.175, half: 1.10 }] },

    // Center column horizontal walls
    { axis: 'x', at: -7.28, from: -8.32, to: -7.50, t: INT_T, doors: [] },
    { axis: 'x', at: -7.28, from: -5.35, to: 5.35,  t: INT_T, doors: [{ at: -0.02, half: 1.12 }] },
    { axis: 'x', at: -7.28, from: 7.45,  to: 8.15,  t: INT_T, doors: [] },
    { axis: 'x', at: 2.45,  from: -5.35, to: 5.35,  t: INT_T, doors: [{ at: -0.02, half: 1.10 }] },
    // Meeting Room south shoulders flanking the Reception dome curve
    { axis: 'x', at: 12.15, from: -5.35, to: -3.25, t: INT_T, doors: [] },
    { axis: 'x', at: 12.15, from: 3.25,  to: 5.35,  t: INT_T, doors: [] },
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
  { x: BOUNDS_2D.nwStepX, z: BOUNDS_2D.minZ, size: 0.68, type: 'corner' },
  { x: BOUNDS_2D.minXUpper, z: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, size: 0.66, type: 'corner' },
  { x: BOUNDS_2D.neStepX, z: BOUNDS_2D.minZ, size: 0.68, type: 'corner' },
  { x: BOUNDS_2D.maxXUpper, z: BOUNDS_2D.minZ + BOUNDS_2D.northStepDrop, size: 0.66, type: 'corner' },
  { x: BOUNDS_2D.minX, z: BOUNDS_2D.westJogZ, size: 0.64, type: 'corner' },
  { x: BOUNDS_2D.maxX, z: BOUNDS_2D.eastJogZ, size: 0.64, type: 'corner' },

  // North Brain Keystone Pier & South Flanking Rotunda Piers
  { x: -0.05, z: BOUNDS_2D.minZ + 0.16, size: 0.78, type: 'rotunda' },
  { x: -2.18, z: ROTUNDA_2D.southClipZ, size: 0.70, type: 'rotunda' },
  { x: 2.12,  z: ROTUNDA_2D.southClipZ, size: 0.70, type: 'rotunda' },

  // West & East exterior wall T-junctions
  { x: BOUNDS_2D.minX, z: -8.15, size: 0.66, type: 'junction' },
  { x: BOUNDS_2D.minX, z: 4.25,  size: 0.66, type: 'junction' },
  { x: BOUNDS_2D.maxX, z: -7.45, size: 0.66, type: 'junction' },
  { x: BOUNDS_2D.maxX, z: 3.55,  size: 0.66, type: 'junction' },

  // SW & SE 45-degree chamfer corner piers
  { x: CHAMFER_SW_2D.x1, z: CHAMFER_SW_2D.z1, size: 0.68, type: 'corner' },
  { x: CHAMFER_SW_2D.x2, z: CHAMFER_SW_2D.z2, size: 0.68, type: 'corner' },
  { x: CHAMFER_SE_2D.x1, z: CHAMFER_SE_2D.z1, size: 0.68, type: 'corner' },
  { x: CHAMFER_SE_2D.x2, z: CHAMFER_SE_2D.z2, size: 0.68, type: 'corner' },

  // Wing south facade pilasters & stair flanking piers
  { x: -13.55, z: BOUNDS_2D.southWingWallZ, size: 0.66, type: 'facade' },
  { x: -8.32,  z: BOUNDS_2D.southWingWallZ, size: 0.68, type: 'corner' },
  { x: 8.42,   z: BOUNDS_2D.southWingWallZ, size: 0.68, type: 'corner' },
  { x: 13.40,  z: BOUNDS_2D.southWingWallZ, size: 0.66, type: 'facade' },

  // ── Brain / Wing North & Corridor Junction Piers ──────────────────────
  { x: -8.32, z: BOUNDS_2D.minZ, size: 0.66, type: 'junction' },
  { x: 8.15,  z: BOUNDS_2D.minZ, size: 0.66, type: 'junction' },
  { x: -8.32, z: -8.15, size: 0.64, type: 'junction' },
  { x: -7.75, z: -7.28, size: 0.62, type: 'junction' },
  { x: -7.75, z: 4.25,  size: 0.62, type: 'junction' },
  { x: -8.32, z: 4.25,  size: 0.60, type: 'junction' },

  { x: 8.15, z: -7.45, size: 0.64, type: 'junction' },
  { x: 7.80, z: -7.28, size: 0.62, type: 'junction' },
  { x: 7.80, z: 3.55,  size: 0.62, type: 'junction' },
  { x: 8.42, z: 3.55,  size: 0.60, type: 'junction' },

  // Mid-corridor stone pilasters matching Reference v1
  { x: -7.75, z: -3.20, size: 0.62, type: 'facade' },
  { x: -8.32, z: 9.80,  size: 0.62, type: 'facade' },
  { x: 7.80,  z: -2.30, size: 0.62, type: 'facade' },
  { x: 8.42,  z: 4.80,  size: 0.62, type: 'facade' },

  // ── Center Column Spine Piers ──────────────────────────────────────────
  { x: -5.35, z: -7.28, size: 0.64, type: 'junction' },
  { x: 5.35,  z: -7.28, size: 0.64, type: 'junction' },
  { x: -5.35, z: 2.45,  size: 0.62, type: 'junction' },
  { x: 5.35,  z: 2.45,  size: 0.62, type: 'junction' },
  { x: -5.35, z: 12.15, size: 0.62, type: 'junction' },
  { x: 5.35,  z: 12.15, size: 0.62, type: 'junction' },

  // ── Reception Arch & Main Entrance Gate Pillars ────────────────────────
  { x: RECEPTION_ARCH_2D.sideXLeft,  z: RECEPTION_ARCH_2D.shoulderZ, size: 0.64, type: 'corner' },
  { x: RECEPTION_ARCH_2D.sideXRight, z: RECEPTION_ARCH_2D.shoulderZ, size: 0.64, type: 'corner' },
  { x: RECEPTION_ARCH_2D.sideXLeft,  z: RECEPTION_ARCH_2D.sideEndZ,  size: 0.62, type: 'corner' },
  { x: RECEPTION_ARCH_2D.sideXRight, z: RECEPTION_ARCH_2D.sideEndZ,  size: 0.62, type: 'corner' },
  { x: -RECEPTION_ARCH_2D.gateHalfW, z: RECEPTION_ARCH_2D.gateZ, size: 0.62, type: 'corner' },
  { x: RECEPTION_ARCH_2D.gateHalfW,  z: RECEPTION_ARCH_2D.gateZ, size: 0.62, type: 'corner' },
  { x: -1.45, z: RECEPTION_ARCH_2D.gateZ, size: 0.58, type: 'door_jamb' },
  { x: 1.41,  z: RECEPTION_ARCH_2D.gateZ, size: 0.58, type: 'door_jamb' },
];
