/** ── Plan geometry (Reference A Reconstruction) ──────────────────────────
 *  Derives the architectural plan for the AtelierOS 2D reference-accurate office:
 *    · 3-column architectural partition matching AtelierOS Pixel 2d.png
 *    · circular CEO Brain rotunda centered at (0.0, -12.86)
 *    · west and east longitudinal corridors (x in [-8.4, -6.4] and [6.4, 8.4])
 *    · 10 rooms with authentic proportions and beveled southern corners
 *    · grand entrance stairs extending south from Reception
 *    · doorway openings into the corridor spine
 *
 *  Pure data, deterministic, memoized. */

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
  type?: 'corner' | 'junction' | 'door_jamb' | 'rotunda';
}

export interface WallSeg {
  axis: 'x' | 'z';
  at: number;
  from: number;
  to: number;
  t: number;
  doors: DoorGap[];
}

export interface PlanGeometry {
  rooms: RoomZone[];
  walls: WallSeg[];
  pillars: PillarDef[];
}

export const BOUNDS_2D = {
  minX: -22.7,
  maxX: 22.7,
  minZ: -19.4,
  maxZ: 19.4,
} as const;

export const ROTUNDA_2D = {
  cx: 0.0,
  cz: -12.86,
  rOuter: 6.28,
  rDais: 4.85,
  rCore: 2.28,
};

// 10 reference rooms strictly aligned with AtelierOS Pixel 2d.png
export const ROOM_ZONES_2D: RoomZone[] = [
  // West Column (Left)
  { id: 'home_workspace', label: 'Home Workspace',     minX: -22.7, maxX: -8.4, minZ: -19.4, maxZ: -7.0 },
  { id: 'agent_space',    label: 'Agent Space',        minX: -22.7, maxX: -8.4, minZ: -6.6,  maxZ: 4.4 },
  { id: 'knowledge_hub',  label: 'Knowledge Hub',      minX: -22.7, maxX: -8.4, minZ: 4.6,   maxZ: 19.4 },

  // Center Column
  { id: 'brain_chamber',  label: 'CEO Brain Core',     minX: -6.4,  maxX: 6.4,  minZ: -19.4, maxZ: -6.6 },
  { id: 'command_hub',    label: 'Command Hub',        minX: -6.4,  maxX: 6.4,  minZ: -6.6,  maxZ: 2.7 },
  { id: 'meeting_room',   label: 'Meeting Room',       minX: -6.4,  maxX: 6.4,  minZ: 3.0,   maxZ: 12.1 },
  { id: 'reception',      label: 'Reception',          minX: -6.4,  maxX: 6.4,  minZ: 12.3,  maxZ: 19.4 },

  // East Column (Right)
  { id: 'showcase',       label: 'Workspace Showcase', minX: 8.4,   maxX: 22.7, minZ: -19.4, maxZ: -7.0 },
  { id: 'office_floor',   label: 'Office Floor',       minX: 8.4,   maxX: 22.7, minZ: -6.6,  maxZ: 4.4 },
  { id: 'ai_club',        label: 'AI Club Lounge',     minX: 8.4,   maxX: 22.7, minZ: 4.6,   maxZ: 19.4 },
];

// Preserved for 3D backwards compatibility
export const ROTUNDA = { cx: ROTUNDA_2D.cx, cz: ROTUNDA_2D.cz, rOuter: ROTUNDA_2D.rOuter, rDais: ROTUNDA_2D.rDais };

const ENV_T = 0.44;       // envelope outer wall thickness
const INT_T = 0.32;       // interior dividing wall thickness
const DOOR_HALF = 1.0;    // standard door opening half-width (2.0 u wide clear)

let cached: PlanGeometry | null = null;

export function computePlanGeometry(): PlanGeometry {
  if (cached) return cached;

  const walls: WallSeg[] = [
    // ── Exterior Envelope Walls ──────────────────────────────────
    // North outer wall (split around rotunda crown)
    { axis: 'x', at: BOUNDS_2D.minZ, from: BOUNDS_2D.minX, to: -6.4, t: ENV_T, doors: [] },
    { axis: 'x', at: BOUNDS_2D.minZ, from: 6.4, to: BOUNDS_2D.maxX, t: ENV_T, doors: [] },

    // South outer wall (with reception gate at center)
    { axis: 'x', at: BOUNDS_2D.maxZ, from: BOUNDS_2D.minX, to: -2.0, t: ENV_T, doors: [] },
    { axis: 'x', at: BOUNDS_2D.maxZ, from: 2.0, to: BOUNDS_2D.maxX, t: ENV_T, doors: [] },

    // West outer wall
    { axis: 'z', at: BOUNDS_2D.minX, from: BOUNDS_2D.minZ, to: BOUNDS_2D.maxZ - 4.3, t: ENV_T, doors: [] },

    // East outer wall
    { axis: 'z', at: BOUNDS_2D.maxX, from: BOUNDS_2D.minZ, to: BOUNDS_2D.maxZ - 4.3, t: ENV_T, doors: [] },

    // ── West Wing Longitudinal Corridor (x = -8.4 & x = -6.4) ───
    {
      axis: 'z', at: -8.4, from: BOUNDS_2D.minZ, to: BOUNDS_2D.maxZ, t: INT_T,
      doors: [
        { at: -13.2, half: DOOR_HALF }, // Home Workspace door
        { at: -1.1,  half: DOOR_HALF }, // Agent Space door
        { at: 12.0,  half: DOOR_HALF }, // Knowledge Hub door
      ]
    },
    {
      axis: 'z', at: -6.4, from: -6.6, to: BOUNDS_2D.maxZ, t: INT_T,
      doors: []
    },

    // ── East Wing Longitudinal Corridor (x = 6.4 & x = 8.4) ─────
    {
      axis: 'z', at: 6.4, from: -6.6, to: BOUNDS_2D.maxZ, t: INT_T,
      doors: []
    },
    {
      axis: 'z', at: 8.4, from: BOUNDS_2D.minZ, to: BOUNDS_2D.maxZ, t: INT_T,
      doors: [
        { at: -13.2, half: DOOR_HALF }, // Showcase door
        { at: -1.1,  half: DOOR_HALF }, // Office Floor door
        { at: 12.0,  half: DOOR_HALF }, // AI Club door
      ]
    },

    // ── Horizontal Dividing Walls ────────────────────────────────
    // West wing dividers
    { axis: 'x', at: -6.8, from: BOUNDS_2D.minX, to: -8.4, t: INT_T, doors: [] }, // Home vs Agent Space
    { axis: 'x', at: 4.5,  from: BOUNDS_2D.minX, to: -8.4, t: INT_T, doors: [] }, // Agent vs Knowledge Hub

    // East wing dividers
    { axis: 'x', at: -6.8, from: 8.4, to: BOUNDS_2D.maxX, t: INT_T, doors: [] }, // Showcase vs Office Floor
    { axis: 'x', at: 4.5,  from: 8.4, to: BOUNDS_2D.maxX, t: INT_T, doors: [] }, // Office Floor vs AI Club

    // Central column dividers
    {
      axis: 'x', at: 2.85, from: -6.4, to: 6.4, t: INT_T,
      doors: [{ at: 0.0, half: 1.2 }] // Command Hub -> Meeting Room
    },
    {
      axis: 'x', at: 12.2, from: -6.4, to: 6.4, t: INT_T,
      doors: [{ at: 0.0, half: 1.2 }] // Meeting Room -> Reception
    },
  ];

  cached = { rooms: ROOM_ZONES_2D, walls, pillars: STRUCTURAL_PILLARS_2D };
  return cached;
}

export const STRUCTURAL_PILLARS_2D: PillarDef[] = [
  // ── Exterior Envelope Corners & Bevel Junctions ───────────────────
  { x: BOUNDS_2D.minX, z: BOUNDS_2D.minZ, size: 0.58, type: 'corner' }, // NW outer
  { x: BOUNDS_2D.maxX, z: BOUNDS_2D.minZ, size: 0.58, type: 'corner' }, // NE outer
  { x: BOUNDS_2D.minX, z: -6.8, size: 0.52, type: 'junction' },         // West T-junction (Home / Agent)
  { x: BOUNDS_2D.minX, z: 4.5,  size: 0.52, type: 'junction' },         // West T-junction (Agent / Knowledge)
  { x: BOUNDS_2D.minX, z: 15.1, size: 0.58, type: 'corner' },           // SW bevel top
  { x: BOUNDS_2D.minX + 4.3, z: BOUNDS_2D.maxZ, size: 0.58, type: 'corner' }, // SW bevel bottom (-18.4, 19.4)
  { x: BOUNDS_2D.maxX - 4.3, z: BOUNDS_2D.maxZ, size: 0.58, type: 'corner' }, // SE bevel bottom (18.4, 19.4)
  { x: BOUNDS_2D.maxX, z: 15.1, size: 0.58, type: 'corner' },           // SE bevel top
  { x: BOUNDS_2D.maxX, z: 4.5,  size: 0.52, type: 'junction' },         // East T-junction (Office / AI Club)
  { x: BOUNDS_2D.maxX, z: -6.8, size: 0.52, type: 'junction' },         // East T-junction (Showcase / Office)

  // ── North Rotunda Wall Junctions ──────────────────────────────────
  { x: -6.4, z: BOUNDS_2D.minZ, size: 0.54, type: 'junction' },
  { x: 6.4,  z: BOUNDS_2D.minZ, size: 0.54, type: 'junction' },

  // ── West Wing Longitudinal Corridor (x = -8.4) ────────────────────
  { x: -8.4, z: BOUNDS_2D.minZ, size: 0.52, type: 'corner' },
  { x: -8.4, z: -6.8, size: 0.48, type: 'junction' },
  { x: -8.4, z: 4.5,  size: 0.48, type: 'junction' },
  { x: -8.4, z: BOUNDS_2D.maxZ, size: 0.52, type: 'corner' },

  // ── East Wing Longitudinal Corridor (x = 8.4) ─────────────────────
  { x: 8.4, z: BOUNDS_2D.minZ, size: 0.52, type: 'corner' },
  { x: 8.4, z: -6.8, size: 0.48, type: 'junction' },
  { x: 8.4, z: 4.5,  size: 0.48, type: 'junction' },
  { x: 8.4, z: BOUNDS_2D.maxZ, size: 0.52, type: 'corner' },

  // ── Central Column Longitudinal Walls (x = -6.4 and x = 6.4) ──────
  { x: -6.4, z: -6.6, size: 0.50, type: 'junction' },
  { x: -6.4, z: 2.85, size: 0.48, type: 'junction' },
  { x: -6.4, z: 12.2, size: 0.48, type: 'junction' },
  { x: -6.4, z: BOUNDS_2D.maxZ, size: 0.52, type: 'corner' },

  { x: 6.4, z: -6.6, size: 0.50, type: 'junction' },
  { x: 6.4, z: 2.85, size: 0.48, type: 'junction' },
  { x: 6.4, z: 12.2, size: 0.48, type: 'junction' },
  { x: 6.4, z: BOUNDS_2D.maxZ, size: 0.52, type: 'corner' },

  // ── Grand Entrance Gate Pillars Flanking Reception Stairs ─────────
  { x: -2.0, z: BOUNDS_2D.maxZ, size: 0.60, type: 'door_jamb' },
  { x: 2.0,  z: BOUNDS_2D.maxZ, size: 0.60, type: 'door_jamb' },

  // ── Doorway Jamb Pillars Flanking Room Ingress/Egress ─────────────
  // West wing doors
  { x: -8.4, z: -14.2, size: 0.38, type: 'door_jamb' },
  { x: -8.4, z: -12.2, size: 0.38, type: 'door_jamb' },
  { x: -8.4, z: -2.1,  size: 0.38, type: 'door_jamb' },
  { x: -8.4, z: -0.1,  size: 0.38, type: 'door_jamb' },
  { x: -8.4, z: 11.0,  size: 0.38, type: 'door_jamb' },
  { x: -8.4, z: 13.0,  size: 0.38, type: 'door_jamb' },

  // East wing doors
  { x: 8.4, z: -14.2, size: 0.38, type: 'door_jamb' },
  { x: 8.4, z: -12.2, size: 0.38, type: 'door_jamb' },
  { x: 8.4, z: -2.1,  size: 0.38, type: 'door_jamb' },
  { x: 8.4, z: -0.1,  size: 0.38, type: 'door_jamb' },
  { x: 8.4, z: 11.0,  size: 0.38, type: 'door_jamb' },
  { x: 8.4, z: 13.0,  size: 0.38, type: 'door_jamb' },

  // Center column interior doors
  { x: -1.2, z: 2.85, size: 0.40, type: 'door_jamb' },
  { x: 1.2,  z: 2.85, size: 0.40, type: 'door_jamb' },
  { x: -1.2, z: 12.2, size: 0.40, type: 'door_jamb' },
  { x: 1.2,  z: 12.2, size: 0.40, type: 'door_jamb' },
];
