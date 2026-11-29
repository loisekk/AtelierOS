import {
  BOUNDS_2D,
  CAMPUS_WORLD,
  CHAMFER_SE_2D,
  CHAMFER_SW_2D,
  DOOR_DEFS_2D,
  RECEPTION_ARCH_2D,
  ROOM_ZONES_2D,
  ROTUNDA_2D,
  computePlanGeometry,
  receptionArchZAtX,
  type DoorDef,
  type WallSeg,
} from './premium/planGeometry';
import { isPointBlockedByClosedDoor } from './premium/doorSystem';
import { isCampusPointWalkable } from './premium/campusExterior';
import type { EditableFurnitureItem } from '../assets/atelierAssetRegistry';

export interface WorldPoint2D {
  x: number;
  z: number;
}

export interface ObstacleBox2D {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface PathResult2D {
  reachable: boolean;
  blockedReason: string | null;
  blockingDoorId: string | null;
  snappedGoal: boolean;
  goal: WorldPoint2D;
  waypoints: WorldPoint2D[];
}

export const NAV_GRID = {
  step: 0.5,
  minX: -35.5,
  minZ: -23.0,
  cols: 150, // [-35.5 .. +39.0]
  rows: 100, // [-23.0 .. +26.5]
} as const;

const AGENT_PAD = 0.24;

function isInsideBuildingInterior(x: number, z: number): boolean {
  if (x >= BOUNDS_2D.minX && x <= BOUNDS_2D.maxX && z >= BOUNDS_2D.minZ && z <= BOUNDS_2D.southWingWallZ) {
    // Exclude outside diagonal chamfers
    const swSlope = (x - CHAMFER_SW_2D.x1) * (CHAMFER_SW_2D.z2 - CHAMFER_SW_2D.z1) - (z - CHAMFER_SW_2D.z1) * (CHAMFER_SW_2D.x2 - CHAMFER_SW_2D.x1);
    if (x < CHAMFER_SW_2D.x2 && z > CHAMFER_SW_2D.z1 && swSlope < 0) return false;
    const seSlope = (x - CHAMFER_SE_2D.x1) * (CHAMFER_SE_2D.z2 - CHAMFER_SE_2D.z1) - (z - CHAMFER_SE_2D.z1) * (CHAMFER_SE_2D.x2 - CHAMFER_SE_2D.x1);
    if (x > CHAMFER_SE_2D.x2 && z > CHAMFER_SE_2D.z1 && seSlope > 0) return false;
    return true;
  }
  return x >= RECEPTION_ARCH_2D.sideXLeft && x <= RECEPTION_ARCH_2D.sideXRight && z >= 11.2 && z <= BOUNDS_2D.maxZ;
}

function pointNearDiagonalSeg(x: number, z: number, x1: number, z1: number, x2: number, z2: number, dist: number): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return false;
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / lenSq));
  return Math.hypot(x - (x1 + t * dx), z - (z1 + t * dz)) <= dist;
}

/** Build obstacle boxes from static room furniture (excluding seating, rugs, wall art & floor medallions). */
export function buildFurnitureObstacleBoxes(furniture: EditableFurnitureItem[]): ObstacleBox2D[] {
  const boxes: ObstacleBox2D[] = [];
  for (const it of furniture) {
    if (it.collisionWidth <= 0 || it.collisionHeight <= 0) continue;
    const role = it.role ?? 'prop';
    if (
      role === 'rug' ||
      role === 'floor_art' ||
      role === 'wall_art' ||
      role === 'branding' ||
      role === 'seating' ||
      role === 'npc' ||
      role === 'companion' ||
      it.assetId === 'p2_ai_bot_npc'
    ) {
      continue;
    }
    const hw = it.collisionWidth * 0.44;
    const hh = it.collisionHeight * 0.42;
    boxes.push({
      id: it.id,
      minX: it.x - hw,
      maxX: it.x + hw,
      minZ: it.z - hh,
      maxZ: it.z + hh,
    });
  }
  return boxes;
}

/** Exact continuous check whether `(x, z)` is walkable given currently open doors, walls, furniture & outdoor pond/bridge. */
export function isNavPointWalkable(
  x: number,
  z: number,
  openDoors: ReadonlySet<string>,
  furnBoxes: readonly ObstacleBox2D[],
  walls: readonly WallSeg[] = computePlanGeometry().walls,
): boolean {
  if (
    x < CAMPUS_WORLD.minX + 0.6 ||
    x > CAMPUS_WORLD.maxX - 0.6 ||
    z < CAMPUS_WORLD.minZ + 0.6 ||
    z > CAMPUS_WORLD.maxZ - 0.6
  ) {
    return false;
  }

  // 1. Closed doors block ALWAYS
  if (isPointBlockedByClosedDoor(x, z, openDoors, DOOR_DEFS_2D)) {
    return false;
  }

  // 2. Inside OPEN door frame -> clear passageway through the wall boundary
  const insideOpenDoor = DOOR_DEFS_2D.some(
    (d) =>
      openDoors.has(d.id) &&
      x >= d.collisionBounds.minX - 0.1 &&
      x <= d.collisionBounds.maxX + 0.1 &&
      z >= d.collisionBounds.minZ - 0.1 &&
      z <= d.collisionBounds.maxZ + 0.1,
  );
  if (insideOpenDoor) return true;

  // 3. Exterior campus (blocks pond water EXCEPT wooden bridge, blocks kiosk & heavy tree trunks)
  if (!isInsideBuildingInterior(x, z)) {
    return isCampusPointWalkable(x, z);
  }

  // 4. Orthogonal masonry walls
  for (const w of walls) {
    const halfT = w.t * 0.5 + AGENT_PAD;
    if (w.axis === 'x') {
      if (Math.abs(z - w.at) < halfT && x >= w.from - 0.12 && x <= w.to + 0.12) {
        const inGap = w.doors.some((g) => Math.abs(x - g.at) < Math.max(0.45, g.half - 0.14));
        if (!inGap) return false;
      }
    } else {
      if (Math.abs(x - w.at) < halfT && z >= w.from - 0.12 && z <= w.to + 0.12) {
        const inGap = w.doors.some((g) => Math.abs(z - g.at) < Math.max(0.45, g.half - 0.14));
        if (!inGap) return false;
      }
    }
  }

  // 5. Diagonal SW & SE chamfer outer masonry
  if (pointNearDiagonalSeg(x, z, CHAMFER_SW_2D.x1, CHAMFER_SW_2D.z1, CHAMFER_SW_2D.x2, CHAMFER_SW_2D.z2, 0.42)) {
    return false;
  }
  if (pointNearDiagonalSeg(x, z, CHAMFER_SE_2D.x1, CHAMFER_SE_2D.z1, CHAMFER_SE_2D.x2, CHAMFER_SE_2D.z2, 0.42)) {
    return false;
  }

  // 6. Rotunda elliptical perimeter masonry shell (except south Brain Core entrance)
  if (x >= ROTUNDA_2D.cx - ROTUNDA_2D.rxOuter - 0.4 && x <= ROTUNDA_2D.cx + ROTUNDA_2D.rxOuter + 0.4 && z <= -7.1) {
    const nr = Math.hypot((x - ROTUNDA_2D.cx) / ROTUNDA_2D.rxOuter, (z - ROTUNDA_2D.cz) / ROTUNDA_2D.ryOuter);
    const inSouthDoor = Math.abs(x - (-0.02)) <= 1.0 && z >= -8.0 && z <= -6.8;
    if (!inSouthDoor && nr >= 0.87 && nr <= 1.05) {
      return false;
    }
  }

  // 7. Reception curved concave arch masonry shell (except central Meeting->Reception doorway)
  if (x >= RECEPTION_ARCH_2D.sideXLeft - 0.1 && x <= RECEPTION_ARCH_2D.sideXRight + 0.1 && z >= 10.7 && z <= 14.2) {
    const archZ = receptionArchZAtX(x);
    const inArchDoor = Math.abs(x - (-0.02)) <= 1.05;
    if (!inArchDoor && Math.abs(z - archZ) <= 0.44) {
      return false;
    }
  }

  // 8. Furniture obstacles
  for (const box of furnBoxes) {
    if (
      x >= box.minX - AGENT_PAD &&
      x <= box.maxX + AGENT_PAD &&
      z >= box.minZ - AGENT_PAD &&
      z <= box.maxZ + AGENT_PAD
    ) {
      return false;
    }
  }

  return true;
}

/** Identify which closed door blocks straight access when path fails (to inform UI + highlight door). */
export function findClosedDoorHint(
  from: WorldPoint2D,
  to: WorldPoint2D,
  openDoors: ReadonlySet<string>,
  doors: readonly DoorDef[] = DOOR_DEFS_2D,
): DoorDef | null {
  let best: DoorDef | null = null;
  let bestScore = Infinity;
  const midX = (from.x + to.x) * 0.5;
  const midZ = (from.z + to.z) * 0.5;

  for (const d of doors) {
    if (openDoors.has(d.id)) continue;
    // Check if door lies near segment or separates source/dest room bounds
    const segDist = Math.hypot(d.x - midX, d.z - midZ);
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    const proj = Math.max(0, Math.min(1, ((d.x - from.x) * dx + (d.z - from.z) * dz) / (len * len)));
    const closestX = from.x + dx * proj;
    const closestZ = from.z + dz * proj;
    const lineDist = Math.hypot(d.x - closestX, d.z - closestZ);
    const score = lineDist * 2.2 + segDist * 0.25;
    if (score < bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return bestScore < 14 ? best : null;
}

export function resolveRoomOrAreaLabel(x: number, z: number): string {
  const room = ROOM_ZONES_2D.find((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ);
  if (room) return room.label;
  if (x >= 31.4 && x <= 40.2 && z >= -8.6 && z <= -5.5) return 'Pond Wooden Bridge';
  if (x >= 29.0 && z >= -18.5 && z <= 2.5) return 'East Pondshore';
  if (x <= -24.0) return 'West Garden Trail';
  return 'Campus Grounds';
}

function toGrid(x: number, z: number): { c: number; r: number } {
  const c = Math.max(0, Math.min(NAV_GRID.cols - 1, Math.round((x - NAV_GRID.minX) / NAV_GRID.step)));
  const r = Math.max(0, Math.min(NAV_GRID.rows - 1, Math.round((z - NAV_GRID.minZ) / NAV_GRID.step)));
  return { c, r };
}

function toWorld(c: number, r: number): WorldPoint2D {
  return {
    x: NAV_GRID.minX + c * NAV_GRID.step,
    z: NAV_GRID.minZ + r * NAV_GRID.step,
  };
}

/** Find nearest walkable grid point around `(x, z)` up to `maxRadius` world units. */
export function findNearestWalkablePoint(
  x: number,
  z: number,
  openDoors: ReadonlySet<string>,
  furnBoxes: readonly ObstacleBox2D[],
  maxRadius = 3.5,
  walls: readonly WallSeg[] = computePlanGeometry().walls,
): WorldPoint2D | null {
  if (isNavPointWalkable(x, z, openDoors, furnBoxes, walls)) {
    return { x, z };
  }
  const steps = Math.ceil(maxRadius / NAV_GRID.step);
  const start = toGrid(x, z);
  let best: WorldPoint2D | null = null;
  let bestD = Infinity;

  for (let rad = 1; rad <= steps; rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
        const c = start.c + dc;
        const r = start.r + dr;
        if (c < 0 || r < 0 || c >= NAV_GRID.cols || r >= NAV_GRID.rows) continue;
        const wp = toWorld(c, r);
        const d = Math.hypot(wp.x - x, wp.z - z);
        if (d < bestD && isNavPointWalkable(wp.x, wp.z, openDoors, furnBoxes, walls)) {
          bestD = d;
          best = wp;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function isLineClear2D(
  a: WorldPoint2D,
  b: WorldPoint2D,
  openDoors: ReadonlySet<string>,
  furnBoxes: readonly ObstacleBox2D[],
  walls: readonly WallSeg[],
): boolean {
  const dist = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(2, Math.ceil(dist / 0.25));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    if (!isNavPointWalkable(x, z, openDoors, furnBoxes, walls)) return false;
  }
  return true;
}

/**
 * Compute collision-aware A* path across rooms, open doorways/portals, corridors,
 * outdoor stone paths, and the East wooden pond bridge while strictly avoiding
 * walls, furniture, closed doors, pond basin, trees, and crowding other characters.
 */
export function findGridPath2D(
  rawStart: WorldPoint2D,
  rawGoal: WorldPoint2D,
  openDoors: ReadonlySet<string>,
  furnBoxes: readonly ObstacleBox2D[],
  otherOccupants: readonly WorldPoint2D[] = [],
): PathResult2D {
  const walls = computePlanGeometry().walls;
  const start = findNearestWalkablePoint(rawStart.x, rawStart.z, openDoors, furnBoxes, 2.5, walls);
  if (!start) {
    return {
      reachable: false,
      blockedReason: 'Origin is inside an obstacle',
      blockingDoorId: null,
      snappedGoal: false,
      goal: rawGoal,
      waypoints: [],
    };
  }

  const snappedGoalPt = findNearestWalkablePoint(rawGoal.x, rawGoal.z, openDoors, furnBoxes, 3.0, walls);
  if (!snappedGoalPt) {
    return {
      reachable: false,
      blockedReason: 'Destination blocked by solid obstacle or pond',
      blockingDoorId: null,
      snappedGoal: false,
      goal: rawGoal,
      waypoints: [],
    };
  }
  const snappedGoal = Math.hypot(snappedGoalPt.x - rawGoal.x, snappedGoalPt.z - rawGoal.z) > 0.15;

  const sCell = toGrid(start.x, start.z);
  const gCell = toGrid(snappedGoalPt.x, snappedGoalPt.z);

  if (sCell.c === gCell.c && sCell.r === gCell.r) {
    return {
      reachable: true,
      blockedReason: null,
      blockingDoorId: null,
      snappedGoal,
      goal: snappedGoalPt,
      waypoints: [snappedGoalPt],
    };
  }

  const total = NAV_GRID.cols * NAV_GRID.rows;
  const walkableCache = new Int8Array(total); // 0 unknown, 1 ok, -1 blocked
  const occPenalty = new Float32Array(total);

  for (const occ of otherOccupants) {
    const oc = toGrid(occ.x, occ.z);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const nc = oc.c + dc;
        const nr = oc.r + dr;
        if (nc >= 0 && nr >= 0 && nc < NAV_GRID.cols && nr < NAV_GRID.rows) {
          occPenalty[nr * NAV_GRID.cols + nc] += dr === 0 && dc === 0 ? 4.5 : 1.5;
        }
      }
    }
  }

  const startInsideBuilding = isInsideBuildingInterior(start.x, start.z);
  const goalInsideBuilding = isInsideBuildingInterior(snappedGoalPt.x, snappedGoalPt.z);
  const restrictToInterior = startInsideBuilding && goalInsideBuilding;

  const isCellWalkable = (c: number, r: number): boolean => {
    if (c < 0 || r < 0 || c >= NAV_GRID.cols || r >= NAV_GRID.rows) return false;
    const idx = r * NAV_GRID.cols + c;
    if (walkableCache[idx] !== 0) return walkableCache[idx] === 1;
    const wp = toWorld(c, r);
    const ok =
      (!restrictToInterior || isInsideBuildingInterior(wp.x, wp.z)) &&
      isNavPointWalkable(wp.x, wp.z, openDoors, furnBoxes, walls);
    walkableCache[idx] = ok ? 1 : -1;
    return ok;
  };

  // Ensure start and goal cells are passable
  walkableCache[sCell.r * NAV_GRID.cols + sCell.c] = 1;
  walkableCache[gCell.r * NAV_GRID.cols + gCell.c] = 1;

  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = sCell.r * NAV_GRID.cols + sCell.c;
  const goalIdx = gCell.r * NAV_GRID.cols + gCell.c;
  gScore[startIdx] = 0;

  // Binary min-heap storing [fScore, cellIdx]
  const heapF: number[] = [Math.hypot(gCell.c - sCell.c, gCell.r - sCell.r)];
  const heapIdx: number[] = [startIdx];

  const pushHeap = (f: number, idx: number) => {
    heapF.push(f);
    heapIdx.push(idx);
    let i = heapF.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      [heapF[p], heapF[i]] = [heapF[i], heapF[p]];
      [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
      i = p;
    }
  };

  const popHeap = (): number => {
    const top = heapIdx[0];
    const lastF = heapF.pop()!;
    const lastIdx = heapIdx.pop()!;
    if (heapF.length > 0) {
      heapF[0] = lastF;
      heapIdx[0] = lastIdx;
      let i = 0;
      const n = heapF.length;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let sm = i;
        if (l < n && heapF[l] < heapF[sm]) sm = l;
        if (r < n && heapF[r] < heapF[sm]) sm = r;
        if (sm === i) break;
        [heapF[i], heapF[sm]] = [heapF[sm], heapF[i]];
        [heapIdx[i], heapIdx[sm]] = [heapIdx[sm], heapIdx[i]];
        i = sm;
      }
    }
    return top;
  };

  const DIRS: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414],
  ];

  let found = false;
  let expanded = 0;
  while (heapIdx.length > 0 && expanded < 14000) {
    const cur = popHeap();
    if (cur === goalIdx) {
      found = true;
      break;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;
    expanded++;

    const cc = cur % NAV_GRID.cols;
    const cr = Math.floor(cur / NAV_GRID.cols);

    for (const [dc, dr, stepCost] of DIRS) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (!isCellWalkable(nc, nr)) continue;
      // Prevent corner clipping when moving diagonally
      if (dc !== 0 && dr !== 0 && (!isCellWalkable(cc + dc, cr) || !isCellWalkable(cc, cr + dr))) {
        continue;
      }
      const nIdx = nr * NAV_GRID.cols + nc;
      if (closed[nIdx]) continue;
      const tentG = gScore[cur] + stepCost + occPenalty[nIdx];
      if (tentG < gScore[nIdx]) {
        cameFrom[nIdx] = cur;
        gScore[nIdx] = tentG;
        const h = Math.hypot(gCell.c - nc, gCell.r - nr);
        pushHeap(tentG + h, nIdx);
      }
    }
  }

  if (!found) {
    const blockingDoor = findClosedDoorHint(start, snappedGoalPt, openDoors, DOOR_DEFS_2D);
    return {
      reachable: false,
      blockedReason: blockingDoor
        ? `Blocked by closed door: ${blockingDoor.label}`
        : 'No passable path around walls/pond to destination',
      blockingDoorId: blockingDoor?.id ?? null,
      snappedGoal,
      goal: snappedGoalPt,
      waypoints: [],
    };
  }

  // Reconstruct raw grid path
  const rawPts: WorldPoint2D[] = [];
  let trace = goalIdx;
  while (trace !== -1 && trace !== startIdx) {
    const c = trace % NAV_GRID.cols;
    const r = Math.floor(trace / NAV_GRID.cols);
    rawPts.push(toWorld(c, r));
    trace = cameFrom[trace];
  }
  rawPts.reverse();
  if (rawPts.length > 0) {
    rawPts[rawPts.length - 1] = snappedGoalPt;
  } else {
    rawPts.push(snappedGoalPt);
  }

  // Line-of-sight string-pull smoothing so employees walk smooth diagonal lines across rooms
  const smoothed: WorldPoint2D[] = [];
  let anchor: WorldPoint2D = start;
  let i = 0;
  while (i < rawPts.length) {
    let farthest = i;
    for (let j = rawPts.length - 1; j > i; j--) {
      if (isLineClear2D(anchor, rawPts[j], openDoors, furnBoxes, walls)) {
        farthest = j;
        break;
      }
    }
    smoothed.push(rawPts[farthest]);
    anchor = rawPts[farthest];
    i = farthest + 1;
  }

  return {
    reachable: true,
    blockedReason: null,
    blockingDoorId: null,
    snappedGoal,
    goal: snappedGoalPt,
    waypoints: smoothed,
  };
}
