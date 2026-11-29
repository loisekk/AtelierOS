import { ROOM_ZONES_2D, CORRIDOR_ZONES_2D } from '../office2d/phaser/premium/planGeometry';
import { ZONE_BOUNDS_3D, inferRoomId3D, inferZone3D } from './doorGraph';
import type { RoomId, Vec2XZ, ZoneId } from './types';

export interface CeoExplorerSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  zoneId: ZoneId;
  roomId: RoomId | 'exterior';
  roomLabel: string;
  isFirstPerson: boolean;
  isSprinting: boolean;
  isMoving: boolean;
  pointerLocked: boolean;
  promptText: string | null;
  promptKind: 'door' | 'agent' | 'pet' | 'screen' | 'stairs' | null;
  interactionCount: number;
  pos2d: { x: number; z: number; yaw2d: number };
}

const ZONE_LABELS: Record<ZoneId, string> = {
  home_workspace: 'Home Workspace',
  brain_chamber: 'CEO Brain Core',
  showcase: 'Workspace Showcase',
  agent_space: 'Agent Space',
  command_hub: 'Command Hub',
  office_floor: 'Office Floor',
  knowledge_hub: 'Knowledge Hub',
  meeting_room: 'Meeting Room',
  ai_club: 'AI Club Lounge',
  reception: 'Reception',
  corridor_spine: 'Central Spine Corridor',
  corridor_west: 'West Spine Corridor',
  corridor_east: 'East Spine Corridor',
  hall_north_east: 'North-East Hallway',
  hall_south_east: 'South-East Hallway',
  exterior_plaza: 'Outdoor Campus',
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function getTarget2DRect(zoneId: ZoneId) {
  const roomRect = ROOM_ZONES_2D.find((r) => r.id === zoneId);
  if (roomRect) return roomRect;
  if (zoneId === 'corridor_west') return CORRIDOR_ZONES_2D[0];
  if (zoneId === 'corridor_east') return CORRIDOR_ZONES_2D[1];
  return null;
}

/**
 * Convert 3D Three.js character yaw (`0 = +Z`, `+PI/2 = +X`, `-PI/2 = -X`, `PI = -Z`)
 * and world `(x3, z3)` into synced 2D canvas `(x2, z2, yaw2d)` inside the matching
 * architectural room or exterior promenade.
 *
 * Notice the 2D canvas represents the building rotated +90 deg around Y relative to
 * the 3D GLB axes: +X_3D maps toward +Z_2D (Reception at bottom), while -Z_3D maps
 * toward +X_2D (Showcase / Office Floor / AI Club on East right).
 */
export function map3DTo2DCeoPose(
  x3: number,
  z3: number,
  yaw3: number,
): { x: number; z: number; yaw2d: number } {
  const forwardX3 = Math.sin(yaw3);
  const forwardZ3 = Math.cos(yaw3);
  const dir2X = -forwardZ3;
  const dir2Z = forwardX3;
  const yaw2d = Math.atan2(dir2Z, dir2X);

  // Exterior plaza / Compact Switchback Terrace / Campus grounds
  if (x3 >= 21.8 || Math.abs(z3) > 17.5 || x3 < -22.5) {
    if (x3 >= 21.8 && x3 <= 27.5 && z3 >= -4.5 && z3 <= 10.2) {
      // Compact Reception Switchback Terrace -> Reception South Courtyard promenade in 2D
      const x2 = THREE_CLAMP(-z3 * 0.9, -2.5, 2.5);
      const z2 = 21.4 + Math.min(4.5, (x3 - 21.8) * 0.78);
      return { x: x2, z: z2, yaw2d };
    }
    return {
      x: THREE_CLAMP(-z3 * 1.05, -35.0, 38.5),
      z: THREE_CLAMP(x3 * 0.65, -22.5, 26.8),
      yaw2d,
    };
  }

  const zoneId = inferZone3D(x3, z3);
  const b3 = ZONE_BOUNDS_3D[zoneId];
  const rect2 = getTarget2DRect(zoneId);
  if (b3 && rect2) {
    // 3D +X corresponds to 2D +Z; 3D -Z corresponds to 2D +X
    const uDepth = clamp01((x3 - b3.minX) / Math.max(0.1, b3.maxX - b3.minX));
    const vSide = clamp01((b3.maxZ - z3) / Math.max(0.1, b3.maxZ - b3.minZ));
    return {
      x: rect2.minX + vSide * (rect2.maxX - rect2.minX),
      z: rect2.minZ + uDepth * (rect2.maxZ - rect2.minZ),
      yaw2d,
    };
  }

  // Corridors / hallways fallback rotation
  return {
    x: THREE_CLAMP(-z3 * 0.92, -22.0, 24.0),
    z: THREE_CLAMP(x3 * 0.95, -20.0, 21.5),
    yaw2d,
  };
}

function THREE_CLAMP(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function describeCeoLocation3D(x: number, z: number): {
  zoneId: ZoneId;
  roomId: RoomId | 'exterior';
  roomLabel: string;
} {
  if (x > 27.2 || Math.abs(z) > 17.6 || x < -23.4) {
    if (Math.hypot(x - 31, z + 12.8) < 9.8) {
      return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Outdoor Campus · Koi Pond' };
    }
    if (x < -24.0 && Math.abs(z + 2.5) < 6.5) {
      return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Outdoor Campus · West Kiosk' };
    }
    return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Outdoor Campus' };
  }
  if (x >= 22.15 && z >= -2.35 && z <= 9.95) {
    return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Reception Entrance Terrace' };
  }
  const zoneId = inferZone3D(x, z);
  const roomId = zoneId === 'exterior_plaza' ? 'exterior' : inferRoomId3D(x, z);
  return {
    zoneId,
    roomId,
    roomLabel: ZONE_LABELS[zoneId] ?? 'AtelierOS HQ',
  };
}

export function buildCeoSnapshot(params: {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isFirstPerson: boolean;
  isSprinting: boolean;
  isMoving: boolean;
  pointerLocked: boolean;
  promptText: string | null;
  promptKind: CeoExplorerSnapshot['promptKind'];
  interactionCount: number;
}): CeoExplorerSnapshot {
  const loc = describeCeoLocation3D(params.x, params.z);
  const pos2d: Vec2XZ & { yaw2d: number } = map3DTo2DCeoPose(params.x, params.z, params.yaw);
  return {
    ...params,
    ...loc,
    pos2d: { x: pos2d.x, z: pos2d.z, yaw2d: pos2d.yaw2d },
  };
}
