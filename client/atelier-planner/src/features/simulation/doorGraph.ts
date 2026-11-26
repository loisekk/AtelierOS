import type { BoxXZ, DoorSpec, RoomId, Vec2XZ, ZoneId } from './types';

/**
 * Real physical architectural room & hallway zones inside agent-build-v1.glb
 * (measured directly from chest-height cross-sections of the scaled GLB).
 * Note: used by unified 3D navigation & door graph so routes match true walls.
 */
export const ZONE_BOUNDS_3D: Record<ZoneId, BoxXZ> = {
  // West Wing (North: Showcase + Office Floor; South: Home Workspace + Agent Space)
  showcase: { minX: -16.0, maxX: -9.5, minZ: -16.0, maxZ: -7.6 },
  office_floor: { minX: -9.5, maxX: -3.2, minZ: -16.0, maxZ: -7.6 },
  home_workspace: { minX: -16.0, maxX: -9.5, minZ: 6.8, maxZ: 15.8 },
  agent_space: { minX: -9.5, maxX: -3.2, minZ: 6.8, maxZ: 15.8 },

  // West Center Rotunda (Raised dais +0.73m)
  brain_chamber: { minX: -16.2, maxX: -4.8, minZ: -5.8, maxZ: 5.2 },

  // Central N-S Corridor Spine running full building height between X=-2.5 and X=+0.9
  corridor_spine: { minX: -2.6, maxX: 0.9, minZ: -16.2, maxZ: 16.0 },
  corridor_west: { minX: -2.6, maxX: -0.9, minZ: -16.2, maxZ: 16.0 },
  corridor_east: { minX: -0.9, maxX: 0.9, minZ: -16.2, maxZ: 16.0 },

  // East Hallways connecting spine to center & outer rooms
  hall_north_east: { minX: 1.2, maxX: 18.5, minZ: -6.8, maxZ: -5.0 },
  hall_south_east: { minX: 1.2, maxX: 18.5, minZ: 4.3, maxZ: 6.0 },

  // East Wings (North: AI Club; Center: Command Hub + Meeting Room + Reception; South: Knowledge Hub)
  ai_club: { minX: 1.8, maxX: 19.2, minZ: -16.2, maxZ: -7.5 },
  command_hub: { minX: 1.8, maxX: 9.8, minZ: -4.4, maxZ: 3.4 },
  meeting_room: { minX: 10.7, maxX: 14.2, minZ: -4.4, maxZ: 3.4 },
  reception: { minX: 14.25, maxX: 20.4, minZ: -4.4, maxZ: 4.0 },
  knowledge_hub: { minX: 1.8, maxX: 19.2, minZ: 6.6, maxZ: 15.8 },

  exterior_plaza: { minX: 19.6, maxX: 36.0, minZ: -20.0, maxZ: 20.0 },
};

export const ROOM_WAYPOINTS_3D: Record<ZoneId, Vec2XZ> = {
  home_workspace: { x: -12.8, z: 11.4 },
  agent_space: { x: -6.2, z: 11.4 },
  showcase: { x: -12.8, z: -11.8 },
  office_floor: { x: -6.2, z: -12.2 },
  brain_chamber: { x: -11.1, z: -0.3 },
  command_hub: { x: 5.8, z: -0.5 },
  meeting_room: { x: 13.0, z: -0.5 },
  reception: { x: 16.2, z: 2.1 },
  ai_club: { x: 10.6, z: -11.4 },
  knowledge_hub: { x: 10.6, z: 11.4 },
  corridor_spine: { x: -0.9, z: 0.0 },
  corridor_west: { x: -1.3, z: 0.0 },
  corridor_east: { x: 0.1, z: 0.0 },
  hall_north_east: { x: 6.0, z: -5.9 },
  hall_south_east: { x: 6.0, z: 5.15 },
  exterior_plaza: { x: 22.0, z: 2.2 },
};

/**
 * Authoritative 18-door graph preserving every logical ID from DOOR_DEFS_2D
 * while providing synchronized 2D + 3D architectural geometry, collision
 * bounds, and carve volumes for enclosed GLB interior rooms.
 */
export const AUTHORITATIVE_DOORS: readonly DoorSpec[] = [
  // ── 8 Arched Wooden / Double Interior Doors ───────────────────────────
  {
    id: 'door_rec_entrance',
    label: 'Reception Main Entrance',
    roomA: 'exterior_plaza',
    roomB: 'reception',
    kind: 'double',
    pos2D: { x: -0.02, z: 21.35, axis: 'x', width: 2.75, facing: 'south' },
    pos3D: {
      x: 18.6,
      z: 2.35,
      axis: 'z',
      width: 2.3,
      height: 2.4,
      facing: 'east',
      mode: 'carved_door',
      carveBoxes: [
        // Cut grand side-entrance through East portico mullions & wall cavity at Z=[+1.25..+3.45]
        { minX: 16.0, maxX: 20.6, minZ: 1.25, maxZ: 3.45, minYRel: 0.05, maxYRel: 2.45 },
      ],
    },
    walkableThreshold2D: { minX: -1.4, maxX: 1.36, minZ: 20.65, maxZ: 22.1 },
    walkableThreshold3D: { minX: 15.8, maxX: 20.8, minZ: 1.1, maxZ: 3.6 },
    interactionPoint2D: { x: -0.02, z: 20.2 },
    interactionPoint3DA: { x: 21.1, z: 2.35 },
    interactionPoint3DB: { x: 15.6, z: 2.35 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['exterior_plaza', 'reception'],
  },
  {
    id: 'door_rec_meeting',
    label: 'Reception to Meeting Room Door',
    roomA: 'reception',
    roomB: 'meeting_room',
    kind: 'single',
    pos2D: { x: -0.02, z: 11.15, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: 15.6,
      z: -0.4,
      axis: 'z',
      width: 2.1,
      height: 2.3,
      facing: 'west',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: -1.12, maxX: 1.08, minZ: 10.6, maxZ: 11.7 },
    walkableThreshold3D: { minX: 14.8, maxX: 16.4, minZ: -1.4, maxZ: 0.6 },
    interactionPoint2D: { x: -0.02, z: 10.1 },
    interactionPoint3DA: { x: 16.5, z: -0.4 },
    interactionPoint3DB: { x: 14.6, z: -0.4 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['reception', 'meeting_room'],
  },
  {
    id: 'door_mr_command',
    label: 'Meeting Room to Command Hub Door',
    roomA: 'meeting_room',
    roomB: 'command_hub',
    kind: 'single',
    pos2D: { x: -0.02, z: 2.45, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: 10.35,
      z: -0.35,
      axis: 'z',
      width: 2.1,
      height: 2.3,
      facing: 'west',
      mode: 'carved_door',
      carveBoxes: [
        { minX: 9.65, maxX: 11.05, minZ: -1.4, maxZ: 0.7, minYRel: 0.05, maxYRel: 2.35 },
      ],
    },
    walkableThreshold2D: { minX: -1.12, maxX: 1.08, minZ: 1.9, maxZ: 3.0 },
    walkableThreshold3D: { minX: 9.45, maxX: 11.25, minZ: -1.6, maxZ: 0.9 },
    interactionPoint2D: { x: -0.02, z: 1.4 },
    interactionPoint3DA: { x: 11.4, z: -0.35 },
    interactionPoint3DB: { x: 9.2, z: -0.35 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['meeting_room', 'command_hub'],
  },
  {
    id: 'door_ch_brain',
    label: 'Command Spine to CEO Brain Rotunda Door',
    roomA: 'corridor_spine',
    roomB: 'brain_chamber',
    kind: 'single',
    pos2D: { x: -0.02, z: -7.35, axis: 'x', width: 2.25, facing: 'south' },
    pos3D: {
      x: -2.95,
      z: -0.3,
      axis: 'z',
      width: 2.2,
      height: 2.35,
      facing: 'west',
      mode: 'carved_door',
      carveBoxes: [
        // Cut cleanly through spine wall (-3.3..-2.0) and rotunda east lip (-5.6..-3.3)
        { minX: -5.65, maxX: -1.85, minZ: -1.4, maxZ: 0.8, minYRel: 0.05, maxYRel: 2.38 },
      ],
    },
    walkableThreshold2D: { minX: -1.15, maxX: 1.1, minZ: -7.9, maxZ: -6.8 },
    walkableThreshold3D: { minX: -5.85, maxX: -1.65, minZ: -1.6, maxZ: 1.0 },
    interactionPoint2D: { x: -0.02, z: -8.45 },
    interactionPoint3DA: { x: -1.4, z: -0.3 },
    interactionPoint3DB: { x: -6.2, z: -0.3 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['command_hub', 'brain_chamber'],
  },
  {
    id: 'door_hw_agent',
    label: 'Home Workspace to Agent Space Door',
    roomA: 'home_workspace',
    roomB: 'agent_space',
    kind: 'single',
    pos2D: { x: -12.625, z: -8.15, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: -10.2,
      z: 11.4,
      axis: 'z',
      width: 2.2,
      height: 2.3,
      facing: 'east',
      mode: 'corridor_portal',
    },
    walkableThreshold2D: { minX: -13.73, maxX: -11.53, minZ: -8.7, maxZ: -7.6 },
    walkableThreshold3D: { minX: -10.8, maxX: -9.6, minZ: 10.3, maxZ: 12.5 },
    interactionPoint2D: { x: -12.625, z: -7.1 },
    interactionPoint3DA: { x: -11.1, z: 11.4 },
    interactionPoint3DB: { x: -9.2, z: 11.4 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['home_workspace', 'agent_space'],
  },
  {
    id: 'door_agent_know',
    label: 'South-East Hallway to Knowledge Hub Door',
    roomA: 'hall_south_east',
    roomB: 'knowledge_hub',
    kind: 'single',
    pos2D: { x: -10.925, z: 4.25, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      // Real GLB opening in Z=+6.25 wall at X=[10.0..11.25]
      x: 10.6,
      z: 6.25,
      axis: 'x',
      width: 1.5,
      height: 2.25,
      facing: 'south',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: -12.03, maxX: -9.83, minZ: 3.7, maxZ: 4.8 },
    walkableThreshold3D: { minX: 9.85, maxX: 11.35, minZ: 5.5, maxZ: 7.0 },
    interactionPoint2D: { x: -10.925, z: 5.3 },
    interactionPoint3DA: { x: 10.6, z: 5.2 },
    interactionPoint3DB: { x: 10.6, z: 7.4 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['agent_space', 'knowledge_hub'],
  },
  {
    id: 'door_sc_office',
    label: 'Showcase to Office Floor Door',
    roomA: 'showcase',
    roomB: 'office_floor',
    kind: 'single',
    pos2D: { x: 15.075, z: -7.45, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      x: -10.2,
      z: -12.0,
      axis: 'z',
      width: 2.2,
      height: 2.3,
      facing: 'east',
      mode: 'corridor_portal',
    },
    walkableThreshold2D: { minX: 13.98, maxX: 16.18, minZ: -8.0, maxZ: -6.9 },
    walkableThreshold3D: { minX: -10.8, maxX: -9.6, minZ: -13.1, maxZ: -10.9 },
    interactionPoint2D: { x: 15.075, z: -6.4 },
    interactionPoint3DA: { x: -11.1, z: -12.0 },
    interactionPoint3DB: { x: -9.2, z: -12.0 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['showcase', 'office_floor'],
  },
  {
    id: 'door_office_aiclub',
    label: 'North-East Hallway to AI Club Door',
    roomA: 'hall_north_east',
    roomB: 'ai_club',
    kind: 'single',
    pos2D: { x: 16.175, z: 3.55, axis: 'x', width: 2.2, facing: 'south' },
    pos3D: {
      // Real GLB opening in Z=-7.25 wall at X=[10.0..11.25]
      x: 10.6,
      z: -7.25,
      axis: 'x',
      width: 1.5,
      height: 2.25,
      facing: 'north',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: 15.08, maxX: 17.28, minZ: 3.0, maxZ: 4.1 },
    walkableThreshold3D: { minX: 9.85, maxX: 11.35, minZ: -8.0, maxZ: -6.5 },
    interactionPoint2D: { x: 16.175, z: 4.6 },
    interactionPoint3DA: { x: 10.6, z: -6.1 },
    interactionPoint3DB: { x: 10.6, z: -8.4 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['office_floor', 'ai_club'],
  },

  // ── 10 Corridor Side-Portals & Cross-Hallways ─────────────────────────
  {
    id: 'door_corr_w_agent',
    label: 'Central Spine to Agent Space Portal',
    roomA: 'corridor_spine',
    roomB: 'agent_space',
    kind: 'side_portal',
    pos2D: { x: -7.75, z: -1.8, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      // Real GLB opening in X=-3.0 wall at Z=[10.5..12.25]
      x: -3.0,
      z: 11.35,
      axis: 'z',
      width: 1.75,
      height: 2.25,
      facing: 'west',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: -8.05, maxX: -7.45, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: -3.7, maxX: -2.3, minZ: 10.5, maxZ: 12.2 },
    interactionPoint2D: { x: -6.8, z: -1.8 },
    interactionPoint3DA: { x: -2.0, z: 11.35 },
    interactionPoint3DB: { x: -4.0, z: 11.35 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_west', 'agent_space'],
  },
  {
    id: 'door_corr_w_know',
    label: 'Central Spine to South-East Hallway Portal (Knowledge Hub)',
    roomA: 'corridor_spine',
    roomB: 'hall_south_east',
    kind: 'side_portal',
    pos2D: { x: -8.32, z: 10.6, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      // Real GLB opening in X=+1.5 wall at Z=[4.5..6.25]
      x: 1.5,
      z: 5.3,
      axis: 'z',
      width: 1.75,
      height: 2.25,
      facing: 'east',
      mode: 'glb_opening',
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
  {
    id: 'door_corr_w_command',
    label: 'Central Spine to Command Hub West Portal',
    roomA: 'corridor_spine',
    roomB: 'command_hub',
    kind: 'side_portal',
    pos2D: { x: -5.35, z: -1.8, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      x: 1.55,
      z: -0.35,
      axis: 'z',
      width: 2.1,
      height: 2.3,
      facing: 'east',
      mode: 'carved_door',
      carveBoxes: [
        { minX: 0.9, maxX: 2.25, minZ: -1.4, maxZ: 0.7, minYRel: 0.05, maxYRel: 2.35 },
      ],
    },
    walkableThreshold2D: { minX: -5.65, maxX: -5.05, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: 0.75, maxX: 2.4, minZ: -1.6, maxZ: 0.9 },
    interactionPoint2D: { x: -6.2, z: -1.8 },
    interactionPoint3DA: { x: 0.4, z: -0.35 },
    interactionPoint3DB: { x: 2.7, z: -0.35 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_west', 'command_hub'],
  },
  {
    id: 'door_corr_w_meeting',
    label: 'South-East Hallway to Meeting Room Portal',
    roomA: 'hall_south_east',
    roomB: 'meeting_room',
    kind: 'side_portal',
    pos2D: { x: -5.35, z: 7.4, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      x: 13.6,
      z: 3.9,
      axis: 'x',
      width: 2.1,
      height: 2.3,
      facing: 'north',
      mode: 'carved_door',
      carveBoxes: [
        { minX: 12.55, maxX: 14.65, minZ: 3.2, maxZ: 4.55, minYRel: 0.05, maxYRel: 2.35 },
      ],
    },
    walkableThreshold2D: { minX: -5.65, maxX: -5.05, minZ: 6.55, maxZ: 8.25 },
    walkableThreshold3D: { minX: 12.35, maxX: 14.85, minZ: 3.0, maxZ: 4.75 },
    interactionPoint2D: { x: -6.2, z: 7.4 },
    interactionPoint3DA: { x: 13.6, z: 4.95 },
    interactionPoint3DB: { x: 13.6, z: 2.8 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_west', 'meeting_room'],
  },
  {
    id: 'door_corr_w_rec',
    label: 'North-East Hallway to Command Hub Portal',
    roomA: 'hall_north_east',
    roomB: 'command_hub',
    kind: 'side_portal',
    pos2D: { x: -6.32, z: 15.8, axis: 'z', width: 0.48, facing: 'west' },
    pos3D: {
      x: 6.0,
      z: -4.75,
      axis: 'x',
      width: 2.1,
      height: 2.3,
      facing: 'south',
      mode: 'carved_door',
      carveBoxes: [
        { minX: 4.95, maxX: 7.05, minZ: -5.35, maxZ: -4.05, minYRel: 0.05, maxYRel: 2.35 },
      ],
    },
    walkableThreshold2D: { minX: -6.62, maxX: -6.02, minZ: 14.95, maxZ: 16.65 },
    walkableThreshold3D: { minX: 4.75, maxX: 7.25, minZ: -5.5, maxZ: -3.85 },
    interactionPoint2D: { x: -7.1, z: 15.8 },
    interactionPoint3DA: { x: 6.0, z: -5.75 },
    interactionPoint3DB: { x: 6.0, z: -3.6 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_west', 'reception'],
  },
  {
    id: 'door_corr_e_office',
    label: 'Central Spine to Office Floor Portal',
    roomA: 'corridor_spine',
    roomB: 'office_floor',
    kind: 'side_portal',
    pos2D: { x: 7.8, z: -1.8, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      // Real GLB opening in X=-3.0 wall at Z=[-13.0..-11.25]
      x: -3.0,
      z: -12.1,
      axis: 'z',
      width: 1.75,
      height: 2.25,
      facing: 'west',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: 7.5, maxX: 8.1, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: -3.7, maxX: -2.3, minZ: -12.95, maxZ: -11.25 },
    interactionPoint2D: { x: 6.8, z: -1.8 },
    interactionPoint3DA: { x: -2.0, z: -12.1 },
    interactionPoint3DB: { x: -4.0, z: -12.1 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_east', 'office_floor'],
  },
  {
    id: 'door_corr_e_aiclub',
    label: 'Central Spine to North-East Hallway Portal (AI Club)',
    roomA: 'corridor_spine',
    roomB: 'hall_north_east',
    kind: 'side_portal',
    pos2D: { x: 8.42, z: 10.6, axis: 'z', width: 0.42, facing: 'west' },
    pos3D: {
      // Real GLB opening in X=+1.5 wall at Z=[-7.0..-5.25]
      x: 1.5,
      z: -6.1,
      axis: 'z',
      width: 1.75,
      height: 2.25,
      facing: 'east',
      mode: 'glb_opening',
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
  {
    id: 'door_corr_e_command',
    label: 'South-East Hallway to Command Hub Portal',
    roomA: 'hall_south_east',
    roomB: 'command_hub',
    kind: 'side_portal',
    pos2D: { x: 5.35, z: -1.8, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      x: 6.0,
      z: 3.9,
      axis: 'x',
      width: 2.1,
      height: 2.3,
      facing: 'north',
      mode: 'carved_door',
      carveBoxes: [
        { minX: 4.95, maxX: 7.05, minZ: 3.2, maxZ: 4.55, minYRel: 0.05, maxYRel: 2.35 },
      ],
    },
    walkableThreshold2D: { minX: 5.05, maxX: 5.65, minZ: -2.65, maxZ: -0.95 },
    walkableThreshold3D: { minX: 4.75, maxX: 7.25, minZ: 3.0, maxZ: 4.75 },
    interactionPoint2D: { x: 6.2, z: -1.8 },
    interactionPoint3DA: { x: 6.0, z: 4.95 },
    interactionPoint3DB: { x: 6.0, z: 2.8 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_east', 'command_hub'],
  },
  {
    id: 'door_corr_e_meeting',
    label: 'North-East Hallway to Meeting Room Portal',
    roomA: 'hall_north_east',
    roomB: 'meeting_room',
    kind: 'side_portal',
    pos2D: { x: 5.35, z: 7.4, axis: 'z', width: 0.42, facing: 'east' },
    pos3D: {
      x: 13.6,
      z: -4.75,
      axis: 'x',
      width: 2.1,
      height: 2.3,
      facing: 'south',
      mode: 'carved_door',
      carveBoxes: [
        { minX: 12.55, maxX: 14.65, minZ: -5.35, maxZ: -4.05, minYRel: 0.05, maxYRel: 2.35 },
      ],
    },
    walkableThreshold2D: { minX: 5.05, maxX: 5.65, minZ: 6.55, maxZ: 8.25 },
    walkableThreshold3D: { minX: 12.35, maxX: 14.85, minZ: -5.5, maxZ: -3.85 },
    interactionPoint2D: { x: 6.2, z: 7.4 },
    interactionPoint3DA: { x: 13.6, z: -5.75 },
    interactionPoint3DB: { x: 13.6, z: -3.6 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'solid_when_closed',
    navConnection: ['corridor_east', 'meeting_room'],
  },
  {
    id: 'door_corr_e_rec',
    label: 'Exterior East Plaza to Hallway Terrace Portal',
    roomA: 'hall_south_east',
    roomB: 'reception',
    kind: 'side_portal',
    pos2D: { x: 6.28, z: 15.8, axis: 'z', width: 0.48, facing: 'east' },
    pos3D: {
      x: 16.4,
      z: 2.35,
      axis: 'z',
      width: 1.9,
      height: 2.25,
      facing: 'west',
      mode: 'glb_opening',
    },
    walkableThreshold2D: { minX: 5.98, maxX: 6.58, minZ: 14.95, maxZ: 16.65 },
    walkableThreshold3D: { minX: 15.7, maxX: 17.1, minZ: 1.35, maxZ: 3.35 },
    interactionPoint2D: { x: 7.05, z: 15.8 },
    interactionPoint3DA: { x: 15.2, z: 2.35 },
    interactionPoint3DB: { x: 17.3, z: 2.35 },
    open: true,
    defaultOpen: true,
    autoOpenForAgents: true,
    collisionBehavior: 'open_passage',
    navConnection: ['corridor_east', 'reception'],
  },
];

export type DoorStateListener = (doorId: string, isOpen: boolean) => void;

/**
 * Shared singleton synchronization store for all 18 doors across 2D and 3D engines.
 */
class SharedDoorRegistry {
  private states = new Map<string, boolean>();
  private listeners = new Set<DoorStateListener>();

  constructor() {
    for (const d of AUTHORITATIVE_DOORS) {
      this.states.set(d.id, d.defaultOpen);
    }
  }

  getAll(): DoorSpec[] {
    return AUTHORITATIVE_DOORS.map((d) => ({
      ...d,
      open: this.isOpen(d.id),
    }));
  }

  get(doorId: string): DoorSpec | undefined {
    const base = AUTHORITATIVE_DOORS.find((d) => d.id === doorId);
    if (!base) return undefined;
    return { ...base, open: this.isOpen(doorId) };
  }

  isOpen(doorId: string): boolean {
    return this.states.get(doorId) ?? true;
  }

  setOpen(doorId: string, open: boolean): boolean {
    if (!this.states.has(doorId)) return false;
    const prev = this.states.get(doorId);
    if (prev === open) return false;
    this.states.set(doorId, open);
    for (const cb of this.listeners) cb(doorId, open);
    return true;
  }

  toggle(doorId: string): boolean {
    const next = !this.isOpen(doorId);
    this.setOpen(doorId, next);
    return next;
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
  // Prefer strict enclosed/named rooms before corridor fallback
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
  return x > 18 ? 'exterior_plaza' : 'corridor_spine';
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
    // Nearest primary room fallback
    if (x < -3 && z < -4) return 'office_floor';
    if (x < -3 && z > 4) return 'agent_space';
    if (x > 1 && z < -5) return 'ai_club';
    if (x > 1 && z > 5) return 'knowledge_hub';
    if (x > 14) return 'reception';
    if (x > 9) return 'meeting_room';
    return 'command_hub';
  }
  return zId;
}
