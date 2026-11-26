import { AUTHORITATIVE_DOORS, doorRegistry } from './doorGraph';
import type { BoxXZ, NavRouteResult, ObstacleBox, Vec2XZ } from './types';

const DEFAULT_MIN_X = -24.5;
const DEFAULT_MAX_X = 36.0;
const DEFAULT_MIN_Z = -22.5;
const DEFAULT_MAX_Z = 22.5;
const CELL_SIZE = 0.4;

// Approximate static exterior terrain blockers matching CampusEnvironment pond & outer water
export const CAMPUS_STATIC_OBSTACLES: readonly ObstacleBox[] = [
  {
    id: 'pond_basin',
    kind: 'water',
    minX: 25.4,
    maxX: 36.5,
    minZ: -20.2,
    maxZ: -5.4,
  },
];

// Explicit structural fallback barriers where stairwell / raised parapet / exterior deck borders exist
const AGENT_CLEARANCE_RADIUS = 0.24;

function boxContains(box: BoxXZ, x: number, z: number, pad = 0): boolean {
  return (
    x >= box.minX - pad &&
    x <= box.maxX + pad &&
    z >= box.minZ - pad &&
    z <= box.maxZ + pad
  );
}

/**
 * Collision-aware 2D XZ A* navigator shared by 3D AtelierEngine and 2D adapters.
 * Combines:
 *  1) Static architectural wall bitmap sliced from agent-build-v1.glb (minus carved doorways)
 *  2) Dynamic door blockers from SharedDoorRegistry
 *  3) Dynamic furniture, shelving, tree, and water obstacles (updated on add/move/rotate/delete)
 */
export class UnifiedNavGrid {
  readonly cellSize = CELL_SIZE;
  readonly minX = DEFAULT_MIN_X;
  readonly maxX = DEFAULT_MAX_X;
  readonly minZ = DEFAULT_MIN_Z;
  readonly maxZ = DEFAULT_MAX_Z;
  readonly cols: number;
  readonly rows: number;

  /** 1 = permanent architectural GLB wall at waist/chest height */
  private wallMask: Uint8Array;
  /** Dynamic furniture + vegetation + pond boxes keyed by id */
  private dynamicObstacles = new Map<string, ObstacleBox>();
  /** Workstation-specific desk footprints that only block non-owners/general travel, or block when not inside allowed exemptions */
  private agentPositions = new Map<string, Vec2XZ>();

  constructor() {
    this.cols = Math.ceil((this.maxX - this.minX) / this.cellSize) + 1;
    this.rows = Math.ceil((this.maxZ - this.minZ) / this.cellSize) + 1;
    this.wallMask = new Uint8Array(this.cols * this.rows);
    for (const obs of CAMPUS_STATIC_OBSTACLES) {
      this.dynamicObstacles.set(obs.id, { ...obs });
    }
  }

  toCol(x: number): number {
    return Math.max(0, Math.min(this.cols - 1, Math.round((x - this.minX) / this.cellSize)));
  }

  toRow(z: number): number {
    return Math.max(0, Math.min(this.rows - 1, Math.round((z - this.minZ) / this.cellSize)));
  }

  toWorldX(c: number): number {
    return this.minX + c * this.cellSize;
  }

  toWorldZ(r: number): number {
    return this.minZ + r * this.cellSize;
  }

  /**
   * Populate the architectural wall grid from GLB triangle segments (or fallback procedural walls)
   * while clearing any architectural doorway openings belonging to carved doors.
   */
  bakeWallMaskFromSegments(segments: Array<{ ax: number; az: number; bx: number; bz: number }>): void {
    this.wallMask.fill(0);
    for (const seg of segments) {
      const dist = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az);
      const steps = Math.max(1, Math.ceil(dist / 0.12));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = seg.ax + (seg.bx - seg.ax) * t;
        const z = seg.az + (seg.bz - seg.az) * t;
        const c = Math.round((x - this.minX) / this.cellSize);
        const r = Math.round((z - this.minZ) / this.cellSize);
        if (c >= 0 && c < this.cols && r >= 0 && r < this.rows) {
          this.wallMask[r * this.cols + c] = 1;
        }
      }
    }
    // Clear pass-through interior for every carved doorway while keeping side jambs solid.
    for (const door of AUTHORITATIVE_DOORS) {
      if (door.pos3D.mode === 'carved_door' && door.pos3D.carveBoxes) {
        for (const box of door.pos3D.carveBoxes) {
          const isZSpanOpening = door.pos3D.axis === 'z'; // passage runs along X, jambs sit at minZ/maxZ
          const c0 = this.toCol(isZSpanOpening ? box.minX - 0.25 : box.minX + 0.22);
          const c1 = this.toCol(isZSpanOpening ? box.maxX + 0.25 : box.maxX - 0.22);
          const r0 = this.toRow(isZSpanOpening ? box.minZ + 0.22 : box.minZ - 0.25);
          const r1 = this.toRow(isZSpanOpening ? box.maxZ - 0.22 : box.maxZ + 0.25);
          for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
              this.wallMask[r * this.cols + c] = 0;
            }
          }
        }
      }
    }
  }

  setObstacle(box: ObstacleBox): void {
    this.dynamicObstacles.set(box.id, { ...box });
  }

  removeObstacle(id: string): void {
    this.dynamicObstacles.delete(id);
  }

  clearObstaclesByKind(kind: ObstacleBox['kind']): void {
    for (const [k, v] of this.dynamicObstacles.entries()) {
      if (v.kind === kind) this.dynamicObstacles.delete(k);
    }
  }

  updateAgentPosition(agentId: string, pos: Vec2XZ): void {
    this.agentPositions.set(agentId, { ...pos });
  }

  removeAgent(agentId: string): void {
    this.agentPositions.delete(agentId);
  }

  isWallCell(c: number, r: number): boolean {
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return true;
    return this.wallMask[r * this.cols + c] === 1;
  }

  isWallNear(x: number, z: number, pad = AGENT_CLEARANCE_RADIUS): boolean {
    const cMin = this.toCol(x - pad);
    const cMax = this.toCol(x + pad);
    const rMin = this.toRow(z - pad);
    const rMax = this.toRow(z + pad);
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        if (this.wallMask[r * this.cols + c] === 1) return true;
      }
    }
    return false;
  }

  /**
   * Check whether a world point is blocked by architectural walls, closed doors, or furniture.
   */
  isPointWalkable(
    x: number,
    z: number,
    opts?: { ignoreClosedDoors?: boolean; ignoreObstacleIds?: Set<string>; pad?: number; checkWalls?: boolean },
  ): boolean {
    if (x < this.minX + 0.3 || x > this.maxX - 0.3 || z < this.minZ + 0.3 || z > this.maxZ - 0.3) {
      return false;
    }
    const pad = opts?.pad ?? AGENT_CLEARANCE_RADIUS;
    if (opts?.checkWalls !== false && this.isWallNear(x, z, pad * 0.72)) {
      return false;
    }
    if (!opts?.ignoreClosedDoors) {
      for (const d of AUTHORITATIVE_DOORS) {
        if (d.collisionBehavior === 'solid_when_closed' && !doorRegistry.isOpen(d.id)) {
          if (boxContains(d.walkableThreshold3D, x, z, pad * 0.4)) {
            return false;
          }
        }
      }
    }
    for (const obs of this.dynamicObstacles.values()) {
      if (opts?.ignoreObstacleIds?.has(obs.id)) continue;
      if (boxContains(obs, x, z, pad * 0.65)) return false;
    }
    return true;
  }

  findNearestWalkable(
    x: number,
    z: number,
    opts?: { ignoreClosedDoors?: boolean; ignoreObstacleIds?: Set<string>; maxRadius?: number },
  ): Vec2XZ {
    if (this.isPointWalkable(x, z, opts)) return { x, z };
    const maxStep = Math.ceil((opts?.maxRadius ?? 3.6) / this.cellSize);
    let best: Vec2XZ | null = null;
    let bestDist = Infinity;
    for (let ring = 1; ring <= maxStep; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
          const cx = x + dx * this.cellSize;
          const cz = z + dz * this.cellSize;
          if (this.isPointWalkable(cx, cz, opts)) {
            const d = Math.hypot(cx - x, cz - z);
            if (d < bestDist) {
              bestDist = d;
              best = { x: cx, z: cz };
            }
          }
        }
      }
      if (best) return best;
    }
    return { x, z };
  }

  /**
   * Find an A* grid path respecting walls, furniture, trees, pond, and door state.
   * When a destination is temporarily blocked only by a closed door, reports which
   * closed door(s) sit on the alternate unlocked route so the engine can request opening
   * or report `paused_door` / `blocked` deterministically.
   */
  findPath(
    startRaw: Vec2XZ,
    goalRaw: Vec2XZ,
    opts?: { ignoreObstacleIds?: Set<string>; agentId?: string },
  ): NavRouteResult {
    const start = this.findNearestWalkable(startRaw.x, startRaw.z, { ignoreObstacleIds: opts?.ignoreObstacleIds });
    const goal = this.findNearestWalkable(goalRaw.x, goalRaw.z, { ignoreObstacleIds: opts?.ignoreObstacleIds });

    const direct = this.runAStar(start, goal, false, opts?.ignoreObstacleIds, opts?.agentId);
    if (direct.reachable) {
      return {
        reachable: true,
        status: 'navigating',
        waypoints: direct.waypoints,
        doorIds: direct.doorIds,
      };
    }

    // Check if opening a closed door makes the route reachable (door recovery trigger)
    const ghost = this.runAStar(start, goal, true, opts?.ignoreObstacleIds, opts?.agentId);
    if (ghost.reachable) {
      const closedDoor = ghost.doorIds.find((id) => !doorRegistry.isOpen(id));
      return {
        reachable: false,
        status: 'paused_door',
        waypoints: [],
        doorIds: ghost.doorIds,
        blockedByDoorId: closedDoor,
        reason: closedDoor ? `Blocked by closed door: ${closedDoor}` : 'Door closed along path',
      };
    }

    return {
      reachable: false,
      status: 'blocked',
      waypoints: [],
      doorIds: [],
      reason: 'No navigable collision-free path between rooms/obstacles',
    };
  }

  private runAStar(
    start: Vec2XZ,
    goal: Vec2XZ,
    ignoreClosedDoors: boolean,
    ignoreObstacleIds?: Set<string>,
    agentId?: string,
  ): { reachable: boolean; waypoints: Vec2XZ[]; doorIds: string[] } {
    const sc = this.toCol(start.x);
    const sr = this.toRow(start.z);
    const gc = this.toCol(goal.x);
    const gr = this.toRow(goal.z);

    if (sc === gc && sr === gr) {
      return { reachable: true, waypoints: [goal], doorIds: [] };
    }

    const total = this.cols * this.rows;
    const gScore = new Float32Array(total).fill(Infinity);
    const fScore = new Float32Array(total).fill(Infinity);
    const parent = new Int32Array(total).fill(-1);
    const closed = new Uint8Array(total);
    const inOpen = new Uint8Array(total);

    const startIdx = sr * this.cols + sc;
    const goalIdx = gr * this.cols + gc;

    // Binary min-heap for fast A* across ~16,000 cells
    const heap: number[] = [];
    const pushHeap = (idx: number) => {
      heap.push(idx);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fScore[heap[p]] <= fScore[heap[i]]) break;
        const tmp = heap[p];
        heap[p] = heap[i];
        heap[i] = tmp;
        i = p;
      }
    };
    const popHeap = (): number => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        const n = heap.length;
        while (true) {
          let smallest = i;
          const l = i * 2 + 1;
          const r = i * 2 + 2;
          if (l < n && fScore[heap[l]] < fScore[heap[smallest]]) smallest = l;
          if (r < n && fScore[heap[r]] < fScore[heap[smallest]]) smallest = r;
          if (smallest === i) break;
          const tmp = heap[i];
          heap[i] = heap[smallest];
          heap[smallest] = tmp;
          i = smallest;
        }
      }
      return top;
    };

    const h = (c: number, r: number) => Math.hypot(gc - c, gr - r);
    gScore[startIdx] = 0;
    fScore[startIdx] = h(sc, sr);
    inOpen[startIdx] = 1;
    pushHeap(startIdx);

    const dirs: [number, number, number][] = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, Math.SQRT2],
      [1, -1, Math.SQRT2],
      [-1, 1, Math.SQRT2],
      [-1, -1, Math.SQRT2],
    ];

    let found = false;
    while (heap.length > 0) {
      const cur = popHeap();
      if (cur === goalIdx) {
        found = true;
        break;
      }
      if (closed[cur]) continue;
      closed[cur] = 1;

      const cc = cur % this.cols;
      const cr = (cur / this.cols) | 0;

      for (const [dc, dr, stepCost] of dirs) {
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
        const ni = nr * this.cols + nc;
        if (closed[ni]) continue;

        const wx = this.toWorldX(nc);
        const wz = this.toWorldZ(nr);

        // Prevent corner-cutting through walls or diagonal corners
        if (dc !== 0 && dr !== 0) {
          if (
            !this.isPointWalkable(this.toWorldX(cc + dc), this.toWorldZ(cr), { ignoreClosedDoors, ignoreObstacleIds, pad: 0.16 }) ||
            !this.isPointWalkable(this.toWorldX(cc), this.toWorldZ(cr + dr), { ignoreClosedDoors, ignoreObstacleIds, pad: 0.16 })
          ) {
            continue;
          }
        }

        if (!this.isPointWalkable(wx, wz, { ignoreClosedDoors, ignoreObstacleIds, pad: 0.22 })) {
          continue;
        }

        // Gentle crowd repulsion cost near other stationary/walking agents (without blocking completely)
        let crowdPenalty = 0;
        if (agentId) {
          for (const [otherId, apos] of this.agentPositions) {
            if (otherId === agentId) continue;
            const d = Math.hypot(wx - apos.x, wz - apos.z);
            if (d < 0.75) crowdPenalty += 0.65 * (0.75 - d);
          }
        }

        const tentative = gScore[cur] + stepCost + crowdPenalty;
        if (tentative < gScore[ni]) {
          parent[ni] = cur;
          gScore[ni] = tentative;
          fScore[ni] = tentative + h(nc, nr);
          if (!inOpen[ni]) {
            inOpen[ni] = 1;
            pushHeap(ni);
          } else {
            pushHeap(ni);
          }
        }
      }
    }

    if (!found) {
      return { reachable: false, waypoints: [], doorIds: [] };
    }

    const rawPts: Vec2XZ[] = [];
    let trace = goalIdx;
    while (trace !== -1 && trace !== startIdx) {
      rawPts.push({ x: this.toWorldX(trace % this.cols), z: this.toWorldZ((trace / this.cols) | 0) });
      trace = parent[trace];
    }
    rawPts.reverse();
    if (rawPts.length > 0) {
      rawPts[rawPts.length - 1] = { x: goal.x, z: goal.z };
    }

    const smoothed = this.smoothPath(start, rawPts, ignoreClosedDoors, ignoreObstacleIds);

    // Collect doorways crossed along the final path
    const doorIds: string[] = [];
    for (const pt of rawPts) {
      for (const d of AUTHORITATIVE_DOORS) {
        if (boxContains(d.walkableThreshold3D, pt.x, pt.z, 0.35)) {
          if (!doorIds.includes(d.id)) doorIds.push(d.id);
        }
      }
    }

    return { reachable: true, waypoints: smoothed, doorIds };
  }

  hasLineOfSight(
    a: Vec2XZ,
    b: Vec2XZ,
    ignoreClosedDoors: boolean,
    ignoreObstacleIds?: Set<string>,
  ): boolean {
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(2, Math.ceil(dist / 0.16));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      if (!this.isPointWalkable(x, z, { ignoreClosedDoors, ignoreObstacleIds, pad: 0.22 })) {
        return false;
      }
    }
    return true;
  }

  private smoothPath(
    start: Vec2XZ,
    pts: Vec2XZ[],
    ignoreClosedDoors: boolean,
    ignoreObstacleIds?: Set<string>,
  ): Vec2XZ[] {
    if (pts.length <= 2) return pts;
    const out: Vec2XZ[] = [];
    let anchor = start;
    let i = 0;
    while (i < pts.length) {
      let furthest = i;
      for (let j = pts.length - 1; j > i; j--) {
        if (this.hasLineOfSight(anchor, pts[j], ignoreClosedDoors, ignoreObstacleIds)) {
          furthest = j;
          break;
        }
      }
      out.push(pts[furthest]);
      anchor = pts[furthest];
      i = furthest + 1;
    }
    return out;
  }
}

export const unifiedNav3D = new UnifiedNavGrid();
