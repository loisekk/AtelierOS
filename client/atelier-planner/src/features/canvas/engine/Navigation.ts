import * as THREE from 'three';
import { WORLD } from '../architecture/SpatialConfig';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import type { AgentNavStatus } from '../../simulation/types';

export const WAYPOINTS: Record<string, THREE.Vector3> = {
  reception_gate: new THREE.Vector3(21.4, WORLD.floorY, 0.0),
  reception: new THREE.Vector3(19.8, WORLD.floorY, 0.0),
  meeting_table: new THREE.Vector3(14.5, WORLD.floorY, 0.0),
  command_hub: new THREE.Vector3(6.0, WORLD.floorY, -0.3),
  brain_core: new THREE.Vector3(-8.8, WORLD.floorY + 0.73, -0.3),
  ceo_center: new THREE.Vector3(-8.8, WORLD.floorY + 0.73, -0.3),
  knowledge_center: new THREE.Vector3(6.2, WORLD.floorY, 11.4),
  ai_club: new THREE.Vector3(14.0, WORLD.floorY, -11.4),
  agent_space: new THREE.Vector3(-6.2, WORLD.floorY, 12.0),
  office_floor: new THREE.Vector3(-6.2, WORLD.floorY, -12.2),
  home_workspace: new THREE.Vector3(-12.5, WORLD.floorY, 11.4),
  showcase: new THREE.Vector3(-12.5, WORLD.floorY, -12.0),
  pond_bridge: new THREE.Vector3(28.0, 0, -6.5),
};

export interface RouteQueryResult {
  points: THREE.Vector3[];
  reachable: boolean;
  status: AgentNavStatus;
  doorIds: string[];
  blockedByDoorId?: string;
}

/**
 * 3D Room-to-Room & Coordinate Navigation Adapter backed by UnifiedNavGrid
 * (real GLB wall geometry, carved & physical doorway openings, dynamic furniture
 * footprints, outdoor terrain/pond obstacles, and door state recovery).
 */
export const Navigation = {
  /**
   * Compute collision-free waypoints from `start` to `end` in 3D world space.
   * Always routes through open architectural doorways and around furniture.
   */
  findCoordinatePath(
    start: THREE.Vector3,
    end: THREE.Vector3,
    opts?: { ignoreObstacleIds?: Set<string>; agentId?: string },
  ): THREE.Vector3[] {
    const res = unifiedNav3D.findPath(
      { x: start.x, z: start.z },
      { x: end.x, z: end.z },
      opts,
    );
    if (!res.reachable) {
      return [];
    }
    return res.waypoints.map((w) => new THREE.Vector3(w.x, end.y ?? WORLD.floorY, w.z));
  },

  /**
   * Rich route query returning nav status (`navigating` | `paused_door` | `blocked`)
   * and ordered doors along the path so agents open them automatically upon arrival
   * at each doorway threshold (or block cleanly when `autoRequestOpenDoor` is false).
   */
  findRouteDetailed(
    start: THREE.Vector3,
    end: THREE.Vector3,
    opts?: { ignoreObstacleIds?: Set<string>; agentId?: string; autoRequestOpenDoor?: boolean },
  ): RouteQueryResult {
    const res = unifiedNav3D.findPath(
      { x: start.x, z: start.z },
      { x: end.x, z: end.z },
      {
        ignoreObstacleIds: opts?.ignoreObstacleIds,
        agentId: opts?.agentId,
        allowAutoOpenDoors: opts?.autoRequestOpenDoor ?? false,
      },
    );
    return {
      points: res.waypoints.map((w) => new THREE.Vector3(w.x, end.y ?? WORLD.floorY, w.z)),
      reachable: res.reachable,
      status: res.status,
      doorIds: res.doorIds,
      blockedByDoorId: res.blockedByDoorId,
    };
  },

  isWalkable(x: number, z: number, ignoreObstacleIds?: Set<string>, pad?: number): boolean {
    return unifiedNav3D.isPointWalkable(x, z, { ignoreObstacleIds, pad });
  },

  findNearestWalkable(x: number, z: number, ignoreObstacleIds?: Set<string>): THREE.Vector3 {
    const p = unifiedNav3D.findNearestWalkable(x, z, { ignoreObstacleIds });
    return new THREE.Vector3(p.x, WORLD.floorY, p.z);
  },

  hasLineOfSight(a: THREE.Vector3, b: THREE.Vector3, ignoreObstacleIds?: Set<string>): boolean {
    return unifiedNav3D.hasLineOfSight({ x: a.x, z: a.z }, { x: b.x, z: b.z }, false, ignoreObstacleIds);
  },
};
