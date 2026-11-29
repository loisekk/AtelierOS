import type {
  BoxXZ,
  DoorMotionState,
  DoorRuntimeState,
  DoorSpec,
  RoomArchitectureSpec,
  RoomId,
  Vec2XZ,
  ZoneId,
} from './types';

/**
 * Real physical architectural room & hallway zones inside agent-build-v1.glb
 * (measured directly from chest-height cross-sections of the scaled GLB).
 */
export const ZONE_BOUNDS_3D: Record<ZoneId, BoxXZ> = {
  // West Wing (North: Showcase + Office Floor; South: Home Workspace + Agent Space)
  showcase: { minX: -16.2, maxX: -9.8, minZ: -16.0, maxZ: -7.5 },
  office_floor: { minX: -9.8, maxX: -3.1, minZ: -16.0, maxZ: -7.5 },
  home_workspace: { minX: -16.2, maxX: -9.8, minZ: 6.7, maxZ: 15.8 },
  agent_space: { minX: -9.8, maxX: -3.1, minZ: 6.7, maxZ: 15.8 },

  // West Center Rotunda (Raised dais +0.73m)
  brain_chamber: { minX: -16.2, maxX: -3.2, minZ: -5.8, maxZ: 5.2 },

  // Central N-S Corridor Spine running full building height between X=-2.7 and X=+1.35
  corridor_spine: { minX: -2.7, maxX: 1.35, minZ: -16.2, maxZ: 16.0 },
  corridor_west: { minX: -2.7, maxX: -0.6, minZ: -16.2, maxZ: 16.0 },
  corridor_east: { minX: -0.6, maxX: 1.35, minZ: -16.2, maxZ: 16.0 },

  // East Hallways connecting spine to outer wing rooms & flat Reception foyer
  hall_north_east: { minX: 1.35, maxX: 20.4, minZ: -6.9, maxZ: -4.8 },
  hall_south_east: { minX: 1.35, maxX: 20.4, minZ: 4.3, maxZ: 6.1 },

  // East Wings (North: AI Club; Center: Command Hub -> Meeting Room -> Reception; South: Knowledge Hub)
  ai_club: { minX: 1.7, maxX: 20.2, minZ: -16.2, maxZ: -7.4 },
  command_hub: { minX: 1.7, maxX: 10.35, minZ: -4.6, maxZ: 3.7 },
  meeting_room: { minX: 10.65, maxX: 16.2, minZ: -4.6, maxZ: 3.7 },
  reception: { minX: 16.3, maxX: 21.8, minZ: -4.8, maxZ: 4.8 },
  knowledge_hub: { minX: 1.7, maxX: 20.2, minZ: 6.5, maxZ: 15.8 },

  exterior_plaza: { minX: 21.8, maxX: 36.0, minZ: -20.0, maxZ: 20.0 },
};

export const ROOM_WAYPOINTS_3D: Record<ZoneId, Vec2XZ> = {
  home_workspace: { x: -12.8, z: 11.4 },
  agent_space: { x: -6.2, z: 11.4 },
  showcase: { x: -12.8, z: -11.8 },
  office_floor: { x: -6.2, z: -12.2 },
  brain_chamber: { x: -11.1, z: -0.3 },
  command_hub: { x: 5.8, z: -0.3 },
  meeting_room: { x: 14.6, z: 0.0 },
  reception: { x: 20.2, z: 0.0 },
  ai_club: { x: 9.0, z: -11.4 },
  knowledge_hub: { x: 9.0, z: 11.4 },
  corridor_spine: { x: -0.8, z: 0.0 },
  corridor_west: { x: -1.3, z: 0.0 },
  corridor_east: { x: 0.2, z: 0.0 },
  hall_north_east: { x: 8.0, z: -5.85 },
  hall_south_east: { x: 8.0, z: 5.2 },
  exterior_plaza: { x: 23.2, z: 0.0 },
};

/**
 * Centralized single source of truth enforcing:
 *   1 enclosed architectural room/bay = 1 physical 3D entrance door.
 * Wing pairs (`showcase`/`office_floor` and `home_workspace`/`agent_space`)
 * occupy continuous open wings without dividing walls in agent-build-v1.glb
 * and share one spine entrance door.
 */
export const ROOM_ARCHITECTURE_3D: Record<RoomId, RoomArchitectureSpec> = {
  brain_chamber: {
    roomId: 'brain_chamber',
    boundaries: ZONE_BOUNDS_3D.brain_chamber,
    entranceDoorId: 'door_ch_brain',
    wallSide: 'right',
  },
  office_floor: {
    roomId: 'office_floor',
    wingGroup: 'nw_wing',
    boundaries: ZONE_BOUNDS_3D.office_floor,
    entranceDoorId: 'door_corr_e_office',
    wallSide: 'right',
  },
  showcase: {
    roomId: 'showcase',
    wingGroup: 'nw_wing',
    boundaries: ZONE_BOUNDS_3D.showcase,
    entranceDoorId: 'door_sc_office',
    wallSide: 'right',
  },
  agent_space: {
    roomId: 'agent_space',
    wingGroup: 'sw_wing',
    boundaries: ZONE_BOUNDS_3D.agent_space,
    entranceDoorId: 'door_corr_w_agent',
    wallSide: 'right',
  },
  home_workspace: {
    roomId: 'home_workspace',
    wingGroup: 'sw_wing',
    boundaries: ZONE_BOUNDS_3D.home_workspace,
    entranceDoorId: 'door_hw_agent',
    wallSide: 'right',
  },
  command_hub: {
    roomId: 'command_hub',
    boundaries: ZONE_BOUNDS_3D.command_hub,
    entranceDoorId: 'door_corr_w_command',
    wallSide: 'left',
  },
  meeting_room: {
    roomId: 'meeting_room',
    boundaries: ZONE_BOUNDS_3D.meeting_room,
    entranceDoorId: 'door_corr_w_meeting',
    wallSide: 'bottom',
  },
  reception: {
    roomId: 'reception',
    boundaries: ZONE_BOUNDS_3D.reception,
    entranceDoorId: 'door_rec_entrance',
    wallSide: 'right',
  },
  ai_club: {
    roomId: 'ai_club',
    boundaries: ZONE_BOUNDS_3D.ai_club,
    entranceDoorId: 'door_office_aiclub',
    wallSide: 'bottom',
  },
  knowledge_hub: {
    roomId: 'knowledge_hub',
    boundaries: ZONE_BOUNDS_3D.knowledge_hub,
    entranceDoorId: 'door_agent_know',
    wallSide: 'top',
  },
};

export function isPhysical3DDoor(door: DoorSpec): boolean {
  return (
    door.pos3D.mode === 'carved_door' ||
    door.pos3D.mode === 'glb_opening' ||
    door.pos3D.mode === 'glass_partition_door'
  );
}

/**
 * Authoritative door catalog maintaining full 2D DOOR_DEFS_2D ID compatibility
 * while enforcing strict 1-room = 1-door topology in 3D:
 *   - Exactly 7 physical 3D room doors (all starting CLOSED on boot)
 *   - Unobstructed open passages where corridors / wing sections flow continuously
 *   - Redundant/top-wall/curved-location carves explicitly marked `'removed'` in 3D
 */
export const AUTHORITATIVE_DOORS: readonly DoorSpec[] = [
  // ── 1. Reception <-> Exterior Plaza: Clean open front portico archway (no curved door structure) ──
  {
    id: 'door_rec_entrance',
    label: 'Reception Main Portico Archway',
    roomA: 'exterior_plaza',
    roomB: 'reception',
    kind: 'double',
    pos2D: { x: -0.02, z: 21.35, axis: 'x', width: 2.75, facing: 'south' },
    pos3D: {
      x: 20.8,
      z: 0.0,
      axis: 'z',
      width: 4.2,
      height: 2.8,
      facing: 'east',
      mode: 'corridor_portal',
    },
    walkableThreshold2D: { minX: -1.4, maxX: 1.36, minZ: 20.65, maxZ: 22.1 },
    walkableThreshold3D: { minX: 20.2, maxX: 22.0, minZ: -2.1, maxZ: 2.1 },
    interactionPoint2D: { x: -0.02, z: 20.2 },
    interactionPoint3DA: { x: 22.4, z: 0.0 },
    interactionPoint3DB: { x: 19.8, z: 0.0 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['exterior_plaza', 'reception'],
  },

  // ── 2. Reception <-> Meeting Room: Shifted to LEFT (+Z) side of Reception rear wall (`X=16.38, Z=+2.75`)
  // keeping center wall open behind receptionist counter for backlit AtelierOS brand signage ──
  // ── 2. Reception <-> Meeting Room: REMOVED in 3D (restored wall with gallery art; Meeting Room enters from South Hallway) ──
  {
    id: 'door_rec_meeting',
    label: 'Reception West Wall (Restored Partition)',
    roomA: 'reception',
    roomB: 'meeting_room',
    kind: 'single',
    pos2D: { x: -0.02, z: 11.15, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: 16.38,
      z: 2.75,
      axis: 'z',
      width: 1.68,
      height: 2.35,
      facing: 'west',
      mode: 'removed',
    },
    walkableThreshold2D: { minX: -1.12, maxX: 1.08, minZ: 10.6, maxZ: 11.7 },
    walkableThreshold3D: { minX: 15.5, maxX: 17.05, minZ: 1.85, maxZ: 3.65 },
    interactionPoint2D: { x: -0.02, z: 10.1 },
    interactionPoint3DA: { x: 17.35, z: 2.75 },
    interactionPoint3DB: { x: 15.1, z: 2.75 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: false,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['reception', 'meeting_room'],
  },

  // ── 3. Meeting Room <-> Command Hub: REMOVED in 3D (keeps Command Hub & Meeting Room walls solid & clean) ──
  {
    id: 'door_mr_command',
    label: 'Meeting Room to Command Hub Partition (Closed in 3D)',
    roomA: 'meeting_room',
    roomB: 'command_hub',
    kind: 'single',
    pos2D: { x: -0.02, z: 2.45, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: 10.4,
      z: -0.35,
      axis: 'z',
      width: 2.0,
      height: 2.3,
      facing: 'west',
      mode: 'removed',
    },
    walkableThreshold2D: { minX: -1.12, maxX: 1.08, minZ: 1.9, maxZ: 3.0 },
    walkableThreshold3D: { minX: 10.1, maxX: 10.7, minZ: -1.0, maxZ: 0.3 },
    interactionPoint2D: { x: -0.02, z: 1.4 },
    interactionPoint3DA: { x: 11.4, z: -0.35 },
    interactionPoint3DB: { x: 9.2, z: -0.35 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: false,
    collisionBehavior: 'open_passage',
    navConnection: ['meeting_room', 'command_hub'],
  },

  // ── 4. CEO Brain Core <-> Central Spine: Integrated vestibule & sandstone portal connecting Rotunda to Command Hub ──
  {
    id: 'door_ch_brain',
    label: 'Central Spine to CEO Brain Rotunda Door',
    roomA: 'corridor_spine',
    roomB: 'brain_chamber',
    kind: 'single',
    pos2D: { x: -0.02, z: -7.35, axis: 'x', width: 2.25, facing: 'south' },
    pos3D: {
      x: -2.05,
      z: -0.3,
      axis: 'z',
      width: 2.15,
      height: 2.42,
      facing: 'east',
      swingSign: -1, // swings +X cleanly into wide Spine corridor facing Command Hub
      mode: 'carved_door',
      carveBoxes: [
        // Cut completely through both the Spine wall (-2.0..-1.35) and curved Rotunda opening (-5.6..-3.15),
        // removing protruding +0.73m dais nose inside the 2.2m stair channel so steps sit cleanly flush.
        { minX: -3.25, maxX: -1.15, minZ: -1.42, maxZ: 0.82, minYRel: 0.04, maxYRel: 2.46 },
        { minX: -5.65, maxX: -3.15, minZ: -1.42, maxZ: 0.82, minYRel: 0.04, maxYRel: 2.46 },
      ],
    },
    walkableThreshold2D: { minX: -1.15, maxX: 1.1, minZ: -7.9, maxZ: -6.8 },
    walkableThreshold3D: { minX: -2.65, maxX: -1.55, minZ: -1.45, maxZ: 0.85 },
    interactionPoint2D: { x: -0.02, z: -8.45 },
    interactionPoint3DA: { x: -1.0, z: -0.3 },
    interactionPoint3DB: { x: -3.75, z: -0.3 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['command_hub', 'brain_chamber'],
  },

  // ── 5. Home Workspace <-> Agent Space: Bronze-framed architectural glass partition & operable glass door ──
  {
    id: 'door_hw_agent',
    label: 'Home Workspace Framed Glass Door',
    roomA: 'home_workspace',
    roomB: 'agent_space',
    kind: 'single',
    pos2D: { x: -12.625, z: -8.15, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: -9.65,
      z: 11.4,
      axis: 'z',
      width: 1.85,
      height: 2.35,
      facing: 'east',
      swingSign: -1,
      doorStyle: 'framed_glass',
      mode: 'glass_partition_door',
    },
    walkableThreshold2D: { minX: -13.73, maxX: -11.53, minZ: -8.7, maxZ: -7.6 },
    walkableThreshold3D: { minX: -10.4, maxX: -8.9, minZ: 10.45, maxZ: 12.35 },
    interactionPoint2D: { x: -12.625, z: -7.1 },
    interactionPoint3DA: { x: -10.85, z: 11.4 },
    interactionPoint3DB: { x: -8.45, z: 11.4 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['home_workspace', 'agent_space'],
  },

  // ── 6. Knowledge Hub <-> South-East Hallway: Single entrance door (`10.1, +6.25`) ──
  {
    id: 'door_agent_know',
    label: 'South-East Hallway to Knowledge Hub Door',
    roomA: 'hall_south_east',
    roomB: 'knowledge_hub',
    kind: 'single',
    pos2D: { x: -10.925, z: 4.25, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: 9.45,
      z: 6.35,
      axis: 'x',
      width: 1.80,
      height: 2.12,
      facing: 'north',
      swingSign: -1, // swings +Z into Knowledge Hub aisle
      mode: 'carved_door',
      carveBoxes: [
        { minX: 8.50, maxX: 10.40, minZ: 5.75, maxZ: 7.05, minYRel: 0.04, maxYRel: 2.16 },
      ],
    },
    walkableThreshold2D: { minX: -12.03, maxX: -9.83, minZ: 3.7, maxZ: 4.8 },
    walkableThreshold3D: { minX: 8.45, maxX: 10.45, minZ: 5.5, maxZ: 7.15 },
    interactionPoint2D: { x: -10.925, z: 5.3 },
    interactionPoint3DA: { x: 9.45, z: 5.15 },
    interactionPoint3DB: { x: 9.45, z: 7.6 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['agent_space', 'knowledge_hub'],
  },

  // ── 7. Showcase <-> Office Floor: Bronze-framed architectural glass partition & operable glass door ──
  {
    id: 'door_sc_office',
    label: 'Workspace Showcase Framed Glass Door',
    roomA: 'showcase',
    roomB: 'office_floor',
    kind: 'single',
    pos2D: { x: 15.075, z: -7.45, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: -9.65,
      z: -12.0,
      axis: 'z',
      width: 1.85,
      height: 2.35,
      facing: 'east',
      swingSign: -1,
      doorStyle: 'framed_glass',
      mode: 'glass_partition_door',
    },
    walkableThreshold2D: { minX: 13.98, maxX: 16.18, minZ: -8.0, maxZ: -6.9 },
    walkableThreshold3D: { minX: -10.4, maxX: -8.9, minZ: -12.95, maxZ: -11.05 },
    interactionPoint2D: { x: 15.075, z: -6.4 },
    interactionPoint3DA: { x: -10.85, z: -12.0 },
    interactionPoint3DB: { x: -8.45, z: -12.0 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['showcase', 'office_floor'],
  },

  // ── 8. AI Club <-> North-East Hallway: Single entrance door (`9.85, -7.25`) ──
  {
    id: 'door_office_aiclub',
    label: 'North-East Hallway to AI Club Door',
    roomA: 'hall_north_east',
    roomB: 'ai_club',
    kind: 'single',
    pos2D: { x: 16.175, z: 3.55, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: 9.45,
      z: -7.05,
      axis: 'x',
      width: 1.80,
      height: 2.12,
      facing: 'south',
      swingSign: 1, // swings -Z into AI Club clear corner
      mode: 'carved_door',
      carveBoxes: [
        { minX: 8.50, maxX: 10.40, minZ: -7.65, maxZ: -6.35, minYRel: 0.04, maxYRel: 2.16 },
      ],
    },
    walkableThreshold2D: { minX: 15.08, maxX: 17.28, minZ: 3.0, maxZ: 4.1 },
    walkableThreshold3D: { minX: 8.45, maxX: 10.45, minZ: -7.85, maxZ: -6.2 },
    interactionPoint2D: { x: 16.175, z: 4.6 },
    interactionPoint3DA: { x: 9.45, z: -5.85 },
    interactionPoint3DB: { x: 9.45, z: -8.35 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['office_floor', 'ai_club'],
  },

  // ── 9. SW Wing (Agent Space + Home Workspace) <-> Central Spine: Single RIGHT wall entrance ──
  {
    id: 'door_corr_w_agent',
    label: 'Central Spine to Agent Space Door',
    roomA: 'corridor_spine',
    roomB: 'agent_space',
    kind: 'side_portal',
    pos2D: { x: -7.75, z: -1.8, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      x: -2.905,
      z: 11.40,
      axis: 'z',
      width: 2.34,
      height: 2.48,
      facing: 'east',
      swingSign: -1, // swings +X into Spine
      doorStyle: 'framed_glass',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: -8.05, maxX: -7.45, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: -3.65, maxX: -2.15, minZ: 10.28, maxZ: 12.52 },
    interactionPoint2D: { x: -6.8, z: -1.8 },
    interactionPoint3DA: { x: -1.85, z: 11.40 },
    interactionPoint3DB: { x: -3.95, z: 11.40 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_west', 'agent_space'],
  },

  // ── 10. Central Spine <-> South-East Hallway: Always-open unobstructed hallway junction ──
  {
    id: 'door_corr_w_know',
    label: 'Central Spine to South-East Hallway Passage',
    roomA: 'corridor_spine',
    roomB: 'hall_south_east',
    kind: 'side_portal',
    pos2D: { x: -8.32, z: 10.6, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      x: 1.5,
      z: 5.3,
      axis: 'z',
      width: 1.75,
      height: 2.25,
      facing: 'east',
      mode: 'corridor_portal',
    },
    walkableThreshold2D: { minX: -8.62, maxX: -8.02, minZ: 9.75, maxZ: 11.45 },
    walkableThreshold3D: { minX: 0.8, maxX: 2.2, minZ: 4.5, maxZ: 6.1 },
    interactionPoint2D: { x: -7.1, z: 10.6 },
    interactionPoint3DA: { x: 0.4, z: 5.3 },
    interactionPoint3DB: { x: 2.6, z: 5.3 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_west', 'knowledge_hub'],
  },

  // ── 11. Command Hub <-> Central Spine: Single LEFT wall entrance (`X=1.55, Z=+1.85`), clear of wall_screen & console ──
  {
    id: 'door_corr_w_command',
    label: 'Central Spine to Command Hub Door',
    roomA: 'corridor_spine',
    roomB: 'command_hub',
    kind: 'side_portal',
    pos2D: { x: -5.35, z: -1.8, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      x: 1.35,
      z: 1.85,
      axis: 'z',
      width: 1.95,
      height: 2.35,
      facing: 'west',
      swingSign: 1, // swings -X cleanly into wide Spine corridor away from Command Console & Lounge chairs
      mode: 'carved_door',
      carveBoxes: [
        { minX: 0.85, maxX: 2.05, minZ: 0.85, maxZ: 2.85, minYRel: 0.04, maxYRel: 2.38 },
      ],
    },
    walkableThreshold2D: { minX: -5.65, maxX: -5.05, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: 0.7, maxX: 2.35, minZ: 0.75, maxZ: 2.95 },
    interactionPoint2D: { x: -6.2, z: -1.8 },
    interactionPoint3DA: { x: 0.25, z: 1.85 },
    interactionPoint3DB: { x: 2.65, z: 1.85 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_west', 'command_hub'],
  },

  // ── 12. Meeting Room South Wall Entrance (`hall_south_east` <-> `meeting_room`, relocated wooden door) ──
  {
    id: 'door_corr_w_meeting',
    label: 'Meeting Room Wooden Entrance',
    roomA: 'hall_south_east',
    roomB: 'meeting_room',
    kind: 'single',
    pos2D: { x: -5.35, z: 7.4, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      x: 14.35,
      z: 3.95,
      axis: 'x',
      width: 1.68,
      height: 2.35,
      facing: 'south',
      swingSign: 1, // swings -Z into empty SE corner of Meeting Room, clear of round_table (maxX=13.15)
      doorStyle: 'wood',
      mode: 'carved_door',
      carveBoxes: [
        { minX: 13.49, maxX: 15.21, minZ: 3.25, maxZ: 4.55, minYRel: 0.04, maxYRel: 2.38 },
      ],
    },
    walkableThreshold2D: { minX: -5.65, maxX: -5.05, minZ: 6.55, maxZ: 8.25 },
    walkableThreshold3D: { minX: 13.55, maxX: 15.15, minZ: 3.2, maxZ: 4.65 },
    interactionPoint2D: { x: -6.2, z: 7.4 },
    interactionPoint3DA: { x: 14.35, z: 5.05 },
    interactionPoint3DB: { x: 14.35, z: 3.05 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_west', 'meeting_room'],
  },

  // ── 13. Reception North Hallway Open Walkway (`hall_north_east` <-> `reception`): Always-open unobstructed corridor ──
  {
    id: 'door_corr_w_rec',
    label: 'North-East Hallway to Reception Foyer Passage',
    roomA: 'hall_north_east',
    roomB: 'reception',
    kind: 'side_portal',
    pos2D: { x: -6.32, z: 15.8, axis: 'z', width: 0.48, facing: 'west' },
    pos3D: {
      x: 18.0,
      z: -5.2,
      axis: 'x',
      width: 2.4,
      height: 2.3,
      facing: 'south',
      mode: 'corridor_portal',
    },
    walkableThreshold2D: { minX: -6.62, maxX: -6.02, minZ: 14.95, maxZ: 16.65 },
    walkableThreshold3D: { minX: 16.5, maxX: 19.6, minZ: -5.9, maxZ: -4.4 },
    interactionPoint2D: { x: -7.1, z: 15.8 },
    interactionPoint3DA: { x: 18.0, z: -6.0 },
    interactionPoint3DB: { x: 18.0, z: -3.8 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_west', 'reception'],
  },

  // ── 14. NW Wing (Office Floor + Showcase) <-> Central Spine: Single RIGHT wall entrance ──
  {
    id: 'door_corr_e_office',
    label: 'Central Spine to Office Floor Door',
    roomA: 'corridor_spine',
    roomB: 'office_floor',
    kind: 'side_portal',
    pos2D: { x: 7.8, z: -1.8, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      x: -2.915,
      z: -12.12,
      axis: 'z',
      width: 2.34,
      height: 2.48,
      facing: 'east',
      swingSign: -1, // swings +X into Spine
      doorStyle: 'framed_glass',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: 7.5, maxX: 8.1, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: -3.65, maxX: -2.15, minZ: -13.24, maxZ: -11.00 },
    interactionPoint2D: { x: 6.8, z: -1.8 },
    interactionPoint3DA: { x: -1.85, z: -12.12 },
    interactionPoint3DB: { x: -3.95, z: -12.12 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_east', 'office_floor'],
  },

  // ── 15. Central Spine <-> North-East Hallway: Always-open unobstructed hallway junction ──
  {
    id: 'door_corr_e_aiclub',
    label: 'Central Spine to North-East Hallway Passage',
    roomA: 'corridor_spine',
    roomB: 'hall_north_east',
    kind: 'side_portal',
    pos2D: { x: 8.42, z: 10.6, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      x: 1.5,
      z: -6.1,
      axis: 'z',
      width: 1.75,
      height: 2.25,
      facing: 'east',
      mode: 'corridor_portal',
    },
    walkableThreshold2D: { minX: 8.12, maxX: 8.72, minZ: 9.75, maxZ: 11.45 },
    walkableThreshold3D: { minX: 0.8, maxX: 2.2, minZ: -6.95, maxZ: -5.25 },
    interactionPoint2D: { x: 7.1, z: 10.6 },
    interactionPoint3DA: { x: 0.4, z: -6.1 },
    interactionPoint3DB: { x: 2.6, z: -6.1 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_east', 'ai_club'],
  },

  // ── 16. Command Hub South Wall Door: REMOVED in 3D ──
  {
    id: 'door_corr_e_command',
    label: 'Command Hub South Wall (Closed Partition)',
    roomA: 'hall_south_east',
    roomB: 'command_hub',
    kind: 'side_portal',
    pos2D: { x: 5.35, z: -1.8, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      x: 6.0,
      z: 3.9,
      axis: 'x',
      width: 2.0,
      height: 2.3,
      facing: 'north',
      mode: 'removed',
    },
    walkableThreshold2D: { minX: 5.05, maxX: 5.65, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: 5.0, maxX: 7.0, minZ: 3.4, maxZ: 4.4 },
    interactionPoint2D: { x: 6.2, z: -1.8 },
    interactionPoint3DA: { x: 6.0, z: 4.95 },
    interactionPoint3DB: { x: 6.0, z: 2.8 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: false,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_east', 'command_hub'],
  },

  // ── 17. Meeting Room North (Top-Facing) Wall Door: REMOVED in 3D ──
  {
    id: 'door_corr_e_meeting',
    label: 'Meeting Room North Wall (Closed Partition)',
    roomA: 'hall_north_east',
    roomB: 'meeting_room',
    kind: 'side_portal',
    pos2D: { x: 5.35, z: 7.4, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      x: 13.6,
      z: -4.75,
      axis: 'x',
      width: 2.0,
      height: 2.3,
      facing: 'south',
      mode: 'removed',
    },
    walkableThreshold2D: { minX: 5.05, maxX: 5.65, minZ: 6.55, maxZ: 8.25 },
    walkableThreshold3D: { minX: 12.6, maxX: 14.6, minZ: -5.2, maxZ: -4.2 },
    interactionPoint2D: { x: 6.2, z: 7.4 },
    interactionPoint3DA: { x: 13.6, z: -5.75 },
    interactionPoint3DB: { x: 13.6, z: -3.6 },
    open: false,
    defaultOpen: false,
    autoOpenForAgents: false,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_east', 'meeting_room'],
  },

  // ── 18. Reception South Hallway Open Walkway (`hall_south_east` <-> `reception`): Always-open unobstructed corridor ──
  {
    id: 'door_corr_e_rec',
    label: 'South-East Hallway to Reception Foyer Passage',
    roomA: 'hall_south_east',
    roomB: 'reception',
    kind: 'side_portal',
    pos2D: { x: 6.28, z: 15.8, axis: 'z', width: 0.48, facing: 'east' },
    pos3D: {
      x: 18.0,
      z: 5.0,
      axis: 'x',
      width: 2.4,
      height: 2.3,
      facing: 'north',
      mode: 'corridor_portal',
    },
    walkableThreshold2D: { minX: 5.98, maxX: 6.58, minZ: 14.95, maxZ: 16.65 },
    walkableThreshold3D: { minX: 16.5, maxX: 19.6, minZ: 4.3, maxZ: 5.8 },
    interactionPoint2D: { x: 7.05, z: 15.8 },
    interactionPoint3DA: { x: 18.0, z: 5.9 },
    interactionPoint3DB: { x: 18.0, z: 3.6 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_east', 'reception'],
  },
];

export const PHYSICAL_3D_DOOR_IDS: ReadonlySet<string> = new Set(
  AUTHORITATIVE_DOORS.filter(isPhysical3DDoor).map((d) => d.id),
);

export type DoorStateListener = (doorId: string, isOpen: boolean) => void;

const DOOR_SWING_SPEED = 3.2; // openFraction/sec (~0.31s crisp swing)
const DOOR_AUTO_CLOSE_DELAY = 0.55; // seconds after last agent exits threshold

interface InternalDoorEntry {
  state: DoorMotionState;
  openFraction: number;
  userHoldOpen: boolean;
  activeAgents: Set<string>;
  closeTimer: number;
}

/**
 * Shared singleton synchronization & animation state machine for doors across 2D and 3D engines.
 * Every physical 3D room door boots strictly CLOSED (`state = 'CLOSED'`, `openFraction = 0`),
 * smoothly transitions CLOSED -> OPENING -> OPEN -> CLOSING on explicit user toggle or
 * multi-agent reference-counted doorway crossing, and blocks movement below clearance threshold.
 */
class SharedDoorRegistry {
  private entries = new Map<string, InternalDoorEntry>();
  private listeners = new Set<DoorStateListener>();

  constructor() {
    for (const d of AUTHORITATIVE_DOORS) {
      const startOpen = d.defaultOpen;
      this.entries.set(d.id, {
        state: startOpen ? 'OPEN' : 'CLOSED',
        openFraction: startOpen ? 1 : 0,
        userHoldOpen: false,
        activeAgents: new Set<string>(),
        closeTimer: 0,
      });
    }
  }

  getAll(): DoorSpec[] {
    return AUTHORITATIVE_DOORS.map((d) => ({
      ...d,
      open: this.isOpen(d.id),
    }));
  }

  getPhysical3D(): DoorSpec[] {
    return AUTHORITATIVE_DOORS.filter(isPhysical3DDoor).map((d) => ({
      ...d,
      open: this.isOpen(d.id),
    }));
  }

  get(doorId: string): DoorSpec | undefined {
    const base = AUTHORITATIVE_DOORS.find((d) => d.id === doorId);
    if (!base) return undefined;
    return { ...base, open: this.isOpen(doorId) };
  }

  getRuntimeState(doorId: string): DoorRuntimeState | undefined {
    const e = this.entries.get(doorId);
    if (!e) return undefined;
    return {
      doorId,
      state: e.state,
      open: e.state === 'OPEN' || e.state === 'OPENING',
      openFraction: e.openFraction,
      userHoldOpen: e.userHoldOpen,
      activeAgentCount: e.activeAgents.size,
    };
  }

  getAllRuntimeStates(): DoorRuntimeState[] {
    return AUTHORITATIVE_DOORS.filter(isPhysical3DDoor).map(
      (d) => this.getRuntimeState(d.id)!,
    );
  }

  isOpen(doorId: string): boolean {
    const e = this.entries.get(doorId);
    if (!e) return true;
    return e.state === 'OPEN' || e.state === 'OPENING';
  }

  isFullyClosed(doorId: string): boolean {
    const e = this.entries.get(doorId);
    if (!e) return false;
    return e.state === 'CLOSED' && e.openFraction <= 0.01;
  }

  hasPassableClearance(doorId: string): boolean {
    const base = AUTHORITATIVE_DOORS.find((d) => d.id === doorId);
    if (!base || !isPhysical3DDoor(base)) return true;
    const e = this.entries.get(doorId);
    if (!e) return true;
    return e.openFraction >= 0.72;
  }

  getOpenFraction(doorId: string): number {
    return this.entries.get(doorId)?.openFraction ?? 1;
  }

  /**
   * Explicitly open or close a door immediately or via smooth state machine.
   */
  setOpen(doorId: string, open: boolean, opts?: { instant?: boolean; userAction?: boolean }): boolean {
    const e = this.entries.get(doorId);
    if (!e) return false;
    const prevLogical = e.state === 'OPEN' || e.state === 'OPENING';
    if (opts?.userAction !== false) {
      e.userHoldOpen = open;
    }
    if (!open) {
      e.activeAgents.clear();
      e.closeTimer = 0;
    }
    if (opts?.instant) {
      e.state = open ? 'OPEN' : 'CLOSED';
      e.openFraction = open ? 1 : 0;
    } else {
      e.state = open ? (e.openFraction >= 0.99 ? 'OPEN' : 'OPENING') : (e.openFraction <= 0.01 ? 'CLOSED' : 'CLOSING');
    }
    if (prevLogical !== open) {
      for (const cb of this.listeners) cb(doorId, open);
      return true;
    }
    return false;
  }

  toggle(doorId: string): boolean {
    const next = !this.isOpen(doorId);
    this.setOpen(doorId, next, { userAction: true });
    return next;
  }

  /**
   * Called when an authorized agent approaches a closed or closing doorway.
   */
  requestAgentPass(doorId: string, agentId: string): void {
    const base = AUTHORITATIVE_DOORS.find((d) => d.id === doorId);
    const e = this.entries.get(doorId);
    if (!base || !e || !isPhysical3DDoor(base) || !base.autoOpenForAgents) return;
    e.activeAgents.add(agentId);
    e.closeTimer = 0;
    if (e.state === 'CLOSED' || e.state === 'CLOSING') {
      e.state = 'OPENING';
      for (const cb of this.listeners) cb(doorId, true);
    }
  }

  /**
   * Called once an agent has cleared the doorway threshold; starts auto-close delay
   * when no other agents are crossing and user hasn't pinned the door open.
   */
  releaseAgentPass(doorId: string, agentId: string): void {
    const e = this.entries.get(doorId);
    if (!e) return;
    if (!e.activeAgents.has(agentId)) return;
    e.activeAgents.delete(agentId);
    if (e.activeAgents.size === 0 && !e.userHoldOpen) {
      e.closeTimer = DOOR_AUTO_CLOSE_DELAY;
    }
  }

  /**
   * Clear all active agent doorway locks (used on scene reset or agent removal).
   */
  releaseAllForAgent(agentId: string): void {
    for (const [doorId, e] of this.entries.entries()) {
      if (e.activeAgents.has(agentId)) {
        this.releaseAgentPass(doorId, agentId);
      }
    }
  }

  /**
   * Advance smooth OPENING/CLOSING door transitions and auto-close countdowns.
   */
  step(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    for (const [doorId, e] of this.entries.entries()) {
      if (e.state === 'OPENING') {
        e.openFraction = Math.min(1, e.openFraction + safeDt * DOOR_SWING_SPEED);
        if (e.openFraction >= 1) {
          e.openFraction = 1;
          e.state = 'OPEN';
        }
      } else if (e.state === 'OPEN') {
        if (!e.userHoldOpen && e.activeAgents.size === 0 && e.closeTimer > 0) {
          e.closeTimer -= safeDt;
          if (e.closeTimer <= 0) {
            e.closeTimer = 0;
            e.state = 'CLOSING';
            for (const cb of this.listeners) cb(doorId, false);
          }
        }
      } else if (e.state === 'CLOSING') {
        e.openFraction = Math.max(0, e.openFraction - safeDt * DOOR_SWING_SPEED);
        if (e.openFraction <= 0) {
          e.openFraction = 0;
          e.state = 'CLOSED';
        }
      }
    }
  }

  resetDefaults(): void {
    for (const d of AUTHORITATIVE_DOORS) {
      const startOpen = d.defaultOpen;
      const e = this.entries.get(d.id);
      if (e) {
        e.state = startOpen ? 'OPEN' : 'CLOSED';
        e.openFraction = startOpen ? 1 : 0;
        e.userHoldOpen = false;
        e.activeAgents.clear();
        e.closeTimer = 0;
      }
    }
  }

  subscribe(cb: DoorStateListener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

export const doorRegistry = new SharedDoorRegistry();

/**
 * Infer a 3D zone ID strictly aligned to real GLB architecture walls.
 */
export function inferZone3D(x: number, z: number): ZoneId {
  const order: ZoneId[] = [
    'brain_chamber',
    'command_hub',
    'meeting_room',
    'reception',
    'ai_club',
    'knowledge_hub',
    'showcase',
    'office_floor',
    'home_workspace',
    'agent_space',
    'hall_north_east',
    'hall_south_east',
    'corridor_spine',
    'exterior_plaza',
  ];
  for (const id of order) {
    const b = ZONE_BOUNDS_3D[id];
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
      return id;
    }
  }
  return x > 21 ? 'exterior_plaza' : 'corridor_spine';
}

export function inferRoomId3D(x: number, z: number): RoomId {
  const zId = inferZone3D(x, z);
  if (
    zId === 'corridor_spine' ||
    zId === 'corridor_west' ||
    zId === 'corridor_east' ||
    zId === 'hall_north_east' ||
    zId === 'hall_south_east' ||
    zId === 'exterior_plaza'
  ) {
    if (x < -3 && z < -4) return 'office_floor';
    if (x < -3 && z > 4) return 'agent_space';
    if (x > 1 && z < -5) return 'ai_club';
    if (x > 1 && z > 5) return 'knowledge_hub';
    if (x > 16.25) return 'reception';
    if (x > 10.4) return 'meeting_room';
    return 'command_hub';
  }
  return zId;
}
