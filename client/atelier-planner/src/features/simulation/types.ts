export type RoomId =
  | 'home_workspace'
  | 'brain_chamber'
  | 'showcase'
  | 'agent_space'
  | 'command_hub'
  | 'office_floor'
  | 'knowledge_hub'
  | 'meeting_room'
  | 'ai_club'
  | 'reception';

export type ZoneId =
  | RoomId
  | 'corridor_spine'
  | 'corridor_west'
  | 'corridor_east'
  | 'hall_north_east'
  | 'hall_south_east'
  | 'exterior_plaza';

export type CardinalFacing = 'north' | 'south' | 'east' | 'west';
export type SpriteFacing2D = 'up' | 'down' | 'left' | 'right';

export type SitAnimationState =
  | 'approaching'
  | 'aligning'
  | 'turning'
  | 'sitting_down'
  | 'seated_idle'
  | 'seated_work'
  | 'standing_up'
  | 'walking_away';

export type AgentNavStatus =
  | 'idle'
  | 'navigating'
  | 'paused_door'
  | 'blocked'
  | 'arrived';

export interface Vec2XZ {
  x: number;
  z: number;
}

export interface Vec3XYZ {
  x: number;
  y: number;
  z: number;
}

export interface BoxXZ {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CarveVolume3D extends BoxXZ {
  minYRel: number;
  maxYRel: number;
}

export interface WorkstationSpec {
  id: string;
  roomId: RoomId;
  label: string;
  roleHint?: string;
  deskType: string;
  deskItemId?: string;
  hasMonitor: boolean;
  deskPosition: Vec3XYZ;
  deskOrientationRad: number;
  monitorPosition: Vec3XYZ;
  monitorFacingDirection: Vec2XZ;
  chairPosition: Vec3XYZ;
  seatAnchor: Vec3XYZ;
  approachAnchor: Vec3XYZ;
  alternateApproachAnchors: Vec3XYZ[];
  characterFacingDirection: Vec2XZ;
  /** World Y-rotation for Three.js CharacterRig (+Z native forward). */
  characterTargetYaw3D: number;
  /** Local Y-rotation for Three.js mkChair / mkAgentSeatGroup (-Z native forward). */
  chairTargetYaw3D: number;
  /** Equivalent 2D cardinal sprite direction derived from monitor vector. */
  facing2D: SpriteFacing2D;
  sitAnimationState: SitAnimationState;
  collisionFootprint: BoxXZ;
  occupied: boolean;
  occupiedByAgentId: string | null;
  manual?: boolean;
}

export type DoorCollisionBehavior = 'solid_when_closed' | 'open_passage';

export type DoorMotionState = 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING';

export interface DoorRuntimeState {
  doorId: string;
  state: DoorMotionState;
  open: boolean;
  openFraction: number;
  userHoldOpen: boolean;
  activeAgentCount: number;
}

export interface RoomArchitectureSpec {
  roomId: RoomId;
  wingGroup?: string;
  boundaries: BoxXZ;
  entranceDoorId: string | null;
  wallSide: 'left' | 'right' | 'bottom' | 'top' | 'none';
}

export interface DoorSpec {
  id: string;
  label: string;
  roomA: ZoneId;
  roomB: ZoneId;
  kind: 'double' | 'single' | 'side_portal';
  pos2D: {
    x: number;
    z: number;
    axis: 'x' | 'z';
    width: number;
    facing: CardinalFacing;
  };
  pos3D: {
    x: number;
    z: number;
    axis: 'x' | 'z';
    width: number;
    height: number;
    facing: CardinalFacing;
    yOffset?: number;
    /** Sign of hinge swing in local door group Y rotation (+1 or -1). */
    swingSign?: 1 | -1;
    /** Door visual leaf construction style (default 'wood'). */
    doorStyle?: 'wood' | 'framed_glass';
    carveBoxes?: CarveVolume3D[];
    mode: 'glb_opening' | 'carved_door' | 'glass_partition_door' | 'corridor_portal' | 'removed';
  };
  walkableThreshold2D: BoxXZ;
  walkableThreshold3D: BoxXZ;
  interactionPoint2D: Vec2XZ;
  interactionPoint3DA: Vec2XZ;
  interactionPoint3DB: Vec2XZ;
  open: boolean;
  defaultOpen: boolean;
  autoOpenForAgents: boolean;
  collisionBehavior: DoorCollisionBehavior;
  navConnection: [ZoneId, ZoneId];
}

export interface ObstacleBox extends BoxXZ {
  id: string;
  kind: 'wall' | 'door' | 'furniture' | 'vegetation' | 'water' | 'boundary';
  roomId?: ZoneId;
  workstationId?: string;
}

export interface NavRouteResult {
  reachable: boolean;
  status: AgentNavStatus;
  waypoints: Vec2XZ[];
  doorIds: string[];
  blockedByDoorId?: string;
  reason?: string;
}
