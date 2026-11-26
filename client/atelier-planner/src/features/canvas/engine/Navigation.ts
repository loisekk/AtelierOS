import * as THREE from 'three';

// Helper function to create Vector3s from arrays
const V = (arr: [number, number, number]) => new THREE.Vector3(arr[0], arr[1], arr[2]);

/**
 * Calibrated navigation waypoints corresponding to the 10-room AtelierOS building
 * Bounds: X in [-22.5, 22.5], Z in [-16.5, 16.5], Floor Y = 0.
 * Reception Gate at [18.5, 0, 0] is the authoritative arrival entry portal.
 */
export const WAYPOINT_SEEDS: Record<string, [number, number, number]> = {
  // Main Reception Arrival Gate & Portal (routed clear of reception desk (17.6,0) & Robin (16.1,0))
  reception_gate:   [ 19.6, 0,   1.8 ],
  reception_door:   [ 14.2, 0,   2.45 ],

  // Central Corridor Spine (north-south oak aisle at x=-0.3 and east-west meeting aisle at z=2.4)
  meeting_door:     [  1.6, 0,   2.45 ],
  meeting_table:    [  6.0, 0,   0.0 ],
  spine_center:     [ -0.3, 0,   2.2 ],

  // Front Wing - Knowledge Hub (Left, +Z) — doorway clears z=7 corner pier
  knowledge_door:   [  1.5, 0,   9.2 ],
  knowledge_center: [  6.0, 0,  12.0 ],

  // Front Wing - AI Club Lounge (Right, -Z)
  club_door:        [  1.5, 0,  -9.2 ],
  club_center:      [  6.0, 0, -12.0 ],

  // Mid Wing - Agent Space / Engineering (+Z) — doorway opens east at (-0.4, 9.0) into spine
  agent_door:       [ -0.4, 0,   9.0 ],
  agent_center:     [ -4.5, 0,  11.8 ],

  // Mid Wing - Command Hub (Center)
  command_door:     [ -1.8, 0,   0.0 ],
  command_center:   [ -4.5, 0,   0.0 ],

  // Mid Wing - Office Floor / Cross-functional (-Z) — doorway opens east at (-0.4, -9.0) into spine
  office_door:      [ -0.4, 0,  -9.0 ],
  office_center:    [ -4.5, 0, -11.9 ],

  // Rear Wing - CEO Brain Chamber Rotunda (east archway opens from Command Hub)
  ceo_door:         [ -7.2, 0,   0.0 ],
  ceo_center:       [-11.1, 0,  -0.3 ],

  // Rear Wing - Home Workspace (CEO Private Studio, +Z) — doorway opens east into Agent Space
  home_door:        [ -9.2, 0,  11.5 ],
  home_center:      [-14.0, 0,  12.0 ],

  // Rear Wing - Workspace Showcase (-Z) — doorway opens east into Office Floor
  showcase_door:    [ -9.2, 0, -11.5 ],
  showcase_center:  [-14.0, 0, -12.0 ],
};

// Convert seeds into actual THREE.Vector3 objects
export const WAYPOINTS: Record<string, THREE.Vector3> = Object.fromEntries(
  Object.entries(WAYPOINT_SEEDS).map(([key, pos]) => [key, V(pos)])
);

// Bidirectional corridor and doorway graph matching actual building openings
const EDGES: Record<string, string[]> = {
  reception_gate:   ['reception_door'],
  reception_door:   ['reception_gate', 'meeting_door'],

  meeting_door:     ['reception_door', 'meeting_table', 'spine_center'],
  meeting_table:    ['meeting_door'],

  spine_center:     ['meeting_door', 'agent_door', 'knowledge_door', 'command_door', 'office_door', 'club_door'],

  knowledge_door:   ['spine_center', 'knowledge_center'],
  knowledge_center: ['knowledge_door'],

  club_door:        ['spine_center', 'club_center'],
  club_center:      ['club_door'],

  agent_door:       ['spine_center', 'agent_center'],
  agent_center:     ['agent_door', 'home_door'],

  command_door:     ['spine_center', 'command_center'],
  command_center:   ['command_door', 'ceo_door'],

  office_door:      ['spine_center', 'office_center'],
  office_center:    ['office_door', 'showcase_door'],

  ceo_door:         ['command_center', 'ceo_center'],
  ceo_center:       ['ceo_door'],

  home_door:        ['agent_center', 'home_center'],
  home_center:      ['home_door'],

  showcase_door:    ['office_center', 'showcase_center'],
  showcase_center:  ['showcase_door'],
};

/**
 * BFS shortest-path finder between graph waypoints
 */
export function findPath(startKey: string, endKey: string): THREE.Vector3[] {
  if (startKey === endKey) {
    return [WAYPOINTS[startKey] ? WAYPOINTS[startKey].clone() : new THREE.Vector3(0, 0, 0)];
  }

  const queue: string[] = [startKey];
  const visited: Record<string, boolean> = { [startKey]: true };
  const parent: Record<string, string | null> = { [startKey]: null };

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === endKey) break;
    (EDGES[current] || []).forEach(neighbor => {
      if (!visited[neighbor]) {
        visited[neighbor] = true;
        parent[neighbor] = current;
        queue.push(neighbor);
      }
    });
  }

  const path: THREE.Vector3[] = [];
  let current: string | null = endKey;
  while (current) {
    if (WAYPOINTS[current]) {
      path.unshift(WAYPOINTS[current].clone());
    }
    current = parent[current];
  }

  return path.length > 0 && path[0].equals(WAYPOINTS[startKey]) ? path : [];
}

/**
 * Returns the closest waypoint key to any arbitrary world-space coordinate
 */
export function getClosestWaypoint(pos: THREE.Vector3): string {
  let closestWaypoint = 'spine_center';
  let minDist = Infinity;
  
  Object.entries(WAYPOINTS).forEach(([key, p]) => {
    const d = pos.distanceTo(p);
    if (d < minDist) { 
      minDist = d; 
      closestWaypoint = key; 
    }
  });
  
  return closestWaypoint;
}

/**
 * Computes an end-to-end corridor path between arbitrary 3D world coordinates,
 * routing through graph doorways and waypoints.
 */
export function findCoordinatePath(startPos: THREE.Vector3, targetPos: THREE.Vector3): THREE.Vector3[] {
  const startKey = getClosestWaypoint(startPos);
  const endKey = getClosestWaypoint(targetPos);
  const path = findPath(startKey, endKey);

  if (path.length === 0) {
    return [targetPos.clone()];
  }

  // Prepend start position if distinct from the first waypoint
  const first = path[0];
  if (first && startPos.distanceTo(first) > 0.4) {
    path.unshift(startPos.clone());
  }

  // Append target position to reach the exact desk / destination
  const last = path[path.length - 1];
  if (last && targetPos.distanceTo(last) > 0.3) {
    path.push(targetPos.clone());
  }

  return path;
}

