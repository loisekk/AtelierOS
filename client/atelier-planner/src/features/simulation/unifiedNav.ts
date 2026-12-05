import { AUTHORITATIVE_DOORS, doorRegistry, isPhysical3DDoor } from './doorGraph';
import type { BoxXZ, DoorSpec, NavRouteResult, ObstacleBox, Vec2XZ } from './types';

const DEFAULT_MIN_X = -24.5;
const DEFAULT_MAX_X = 36.0;
const DEFAULT_MIN_Z = -22.5;
const DEFAULT_MAX_Z = 22.5;
const CELL_SIZE = 0.4;
const OBSTACLE_BUCKET_SIZE = 2.0;
const OBSTACLE_BUCKET_PAD = 0.85;

const PHYSICAL_3D_DOORS = AUTHORITATIVE_DOORS.filter(isPhysical3DDoor);
const SOLID_WHEN_CLOSED_DOORS = PHYSICAL_3D_DOORS.filter(
  (d) => d.collisionBehavior === 'solid_when_closed',
);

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

/**
 * Authoritative interior envelope of the 3D building (`agent-build-v1.glb`).
 * Used to guarantee indoor-to-indoor navigation NEVER steps outside the facade
 * onto the campus perimeter, while still allowing outdoor trips (e.g. pond/plaza)
 * when start or goal originates outside the building via `door_rec_entrance`.
 */
export function isInsideBuildingInterior3D(x: number, z: number): boolean {
  // West Brain Core rotunda projection along -X near Z=0
  if (x >= -17.65 && x <= -15.6 && z >= -5.6 && z <= 5.6) {
    return true;
  }
  // Reception east portico foyer up to main entrance line (X=21.15)
  if (x >= 16.2 && x <= 21.15 && z >= -4.8 && z <= 4.8) {
    return true;
  }
  // Main building rectangle (excluding diagonal NE/SE wing corner chamfers)
  if (x >= -16.3 && x <= 20.5 && z >= -16.8 && z <= 16.55) {
    if (x > 16.3 && Math.abs(z) > 4.8 && Math.abs(z) > 16.4 - (x - 16.3) * 0.96) {
      return false;
    }
    return true;
  }
  return false;
}

function boxContains(box: BoxXZ, x: number, z: number, pad = 0): boolean {
  return (
    x >= box.minX - pad &&
    x <= box.maxX + pad &&
    z >= box.minZ - pad &&
    z <= box.maxZ + pad
  );
}

/**
 * True only when path segment [a, b] physically traverses the doorway opening plane,
 * preventing corridor-parallel walks nearby from false-triggering closed doors.
 */
function segmentCrossesDoor3D(a: Vec2XZ, b: Vec2XZ, door: DoorSpec): boolean {
  const { x: dx, z: dz, axis, width } = door.pos3D;
  const halfSpan = width * 0.5 + 0.25;
  if (Math.hypot(b.x - dx, b.z - dz) <= 0.35 || Math.hypot(a.x - dx, a.z - dz) <= 0.35) {
    return true;
  }
  if (axis === 'z') {
    const da = a.x - dx;
    const db = b.x - dx;
    if (da * db > 1e-4) return false;
    const span = Math.abs(b.x - a.x);
    const t = span > 1e-5 ? (dx - a.x) / (b.x - a.x) : 0.5;
    const iz = a.z + (b.z - a.z) * t;
    return Math.abs(iz - dz) <= halfSpan;
  }
  const da = a.z - dz;
  const db = b.z - dz;
  if (da * db > 1e-4) return false;
  const span = Math.abs(b.z - a.z);
  const t = span > 1e-5 ? (dz - a.z) / (b.z - a.z) : 0.5;
  const ix = a.x + (b.x - a.x) * t;
  return Math.abs(ix - dx) <= halfSpan;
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
  private obstaclesDirty = true;
  private readonly bucketCols: number;
  private readonly bucketRows: number;
  private readonly obstacleBuckets: ObstacleBox[][];
  /** Workstation-specific desk footprints that only block non-owners/general travel, or block when not inside allowed exemptions */
  private agentPositions = new Map<string, Vec2XZ>();
  private readonly agentXZScratch: number[] = [];

  // Pooled generation-stamped A* buffers (zero allocation & O(1) reset per path search)
  private readonly astarSeenGen: Uint32Array;
  private readonly astarGScore: Float32Array;
  private readonly astarFScore: Float32Array;
  private readonly astarParent: Int32Array;
  private readonly astarClosed: Uint8Array;
  private readonly astarInOpen: Uint8Array;
  private readonly astarHeap: number[] = [];
  private astarGenId = 0;

  constructor() {
    this.cols = Math.ceil((this.maxX - this.minX) / this.cellSize) + 1;
    this.rows = Math.ceil((this.maxZ - this.minZ) / this.cellSize) + 1;
    this.wallMask = new Uint8Array(this.cols * this.rows);

    this.bucketCols = Math.ceil((this.maxX - this.minX) / OBSTACLE_BUCKET_SIZE) + 1;
    this.bucketRows = Math.ceil((this.maxZ - this.minZ) / OBSTACLE_BUCKET_SIZE) + 1;
    this.obstacleBuckets = Array.from({ length: this.bucketCols * this.bucketRows }, () => []);

    const totalCells = this.cols * this.rows;
    this.astarSeenGen = new Uint32Array(totalCells);
    this.astarGScore = new Float32Array(totalCells);
    this.astarFScore = new Float32Array(totalCells);
    this.astarParent = new Int32Array(totalCells);
    this.astarClosed = new Uint8Array(totalCells);
    this.astarInOpen = new Uint8Array(totalCells);

    for (const obs of CAMPUS_STATIC_OBSTACLES) {
      this.dynamicObstacles.set(obs.id, { ...obs });
    }
    this.obstaclesDirty = true;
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
    // Reinforce perimeter exterior walls, full-height interior glass partitions (X=-9.65),
    // and interior masonry dividers before clearing exact AUTHORITATIVE_DOORS openings so
    // GLB window voids or short partition edges never become accidental shortcuts.
    const solidWalls: BoxXZ[] = [
      // West outer walls (North & South wings) + Brain Core west outer arc cap
      { minX: -16.25, maxX: -15.65, minZ: -17.5, maxZ: -5.2 },
      { minX: -16.25, maxX: -15.65, minZ: 5.2, maxZ: 17.2 },
      { minX: -17.85, maxX: -17.2, minZ: -5.6, maxZ: 5.6 },
      // North & South outer walls
      { minX: -16.25, maxX: 16.6, minZ: 16.1, maxZ: 17.2 },
      { minX: -16.25, maxX: 16.6, minZ: -17.85, maxZ: -16.65 },
      // East wing outer walls leaving ONLY door_rec_entrance (|Z| <= 2.1) open
      { minX: 20.1, maxX: 20.9, minZ: -14.2, maxZ: -2.15 },
      { minX: 20.1, maxX: 20.9, minZ: 2.15, maxZ: 14.2 },
      // Reception flanking masonry piers & SE/NE meeting corner seams + terrace perimeter guardrails
      { minX: 16.18, maxX: 16.72, minZ: 3.35, maxZ: 4.23 },
      { minX: 16.18, maxX: 16.72, minZ: -4.95, maxZ: -3.35 },
      { minX: 20.5, maxX: 22.35, minZ: -5.5, maxZ: -1.95 },
      { minX: 20.5, maxX: 22.35, minZ: 2.05, maxZ: 5.5 },
      // Exterior switchback Reception entrance guardrails (>= 2 cells thick so outdoor agents descend cleanly via flights)
      { minX: 21.8, maxX: 24.75, minZ: -2.65, maxZ: -1.95 },
      { minX: 24.15, maxX: 24.75, minZ: -2.55, maxZ: 7.55 },
      { minX: 21.75, maxX: 22.35, minZ: 2.0, maxZ: 9.9 },
      { minX: 21.85, maxX: 26.95, minZ: 9.45, maxZ: 10.05 },
      { minX: 26.55, maxX: 27.15, minZ: -1.95, maxZ: 9.9 },
      // Full-height internal glass partitions separating West rooms (`X = -9.65`)
      { minX: -9.85, maxX: -9.45, minZ: 6.25, maxZ: 17.0 },
      { minX: -9.85, maxX: -9.45, minZ: -17.7, maxZ: -7.1 },
      // Knowledge Hub south divider & AI Club north divider (+ T-junction X=11.0 seam piers)
      { minX: 1.35, maxX: 20.4, minZ: 5.95, maxZ: 6.72 },
      { minX: 1.35, maxX: 20.4, minZ: -7.45, maxZ: -6.68 },
      { minX: 10.65, maxX: 11.35, minZ: 6.3, maxZ: 7.5 },
      { minX: 10.65, maxX: 11.35, minZ: -7.5, maxZ: -6.3 },
      // Central Spine west dividing walls (`X = -2.95`), Rotunda pocket seals (`X = -1.91`), & rectilinear N/S ends
      { minX: -3.2, maxX: -2.65, minZ: -17.1, maxZ: -7.0 },
      { minX: -3.2, maxX: -2.65, minZ: 6.8, maxZ: 16.8 },
      { minX: -2.12, maxX: -1.68, minZ: -7.1, maxZ: -3.7 },
      { minX: -2.12, maxX: -1.68, minZ: 3.7, maxZ: 7.1 },
      { minX: -3.1, maxX: 1.5, minZ: 16.45, maxZ: 17.05 },
      { minX: -3.1, maxX: 1.5, minZ: -17.35, maxZ: -16.75 },
    ];
    for (const wall of solidWalls) {
      const c0 = this.toCol(wall.minX);
      const c1 = this.toCol(wall.maxX);
      const r0 = this.toRow(wall.minZ);
      const r1 = this.toRow(wall.maxZ);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          this.wallMask[r * this.cols + c] = 1;
        }
      }
    }

    // Clear exact pass-through apertures for every active doorway/portal while keeping jambs solid.
    for (const door of AUTHORITATIVE_DOORS) {
      if (door.pos3D.mode === 'removed') continue;
      if (door.pos3D.mode === 'carved_door' && door.pos3D.carveBoxes) {
        for (const box of door.pos3D.carveBoxes) {
          const isZSpanOpening = door.pos3D.axis === 'z'; // passage runs along X, jambs sit at minZ/maxZ
          const c0 = this.toCol(isZSpanOpening ? box.minX - 0.28 : box.minX + 0.22);
          const c1 = this.toCol(isZSpanOpening ? box.maxX + 0.28 : box.maxX - 0.22);
          const r0 = this.toRow(isZSpanOpening ? box.minZ + 0.22 : box.minZ - 0.28);
          const r1 = this.toRow(isZSpanOpening ? box.maxZ - 0.22 : box.maxZ + 0.28);
          for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
              this.wallMask[r * this.cols + c] = 0;
            }
          }
        }
      } else {
        // Clear glass_partition_door, glb_opening, and corridor_portal within physical width
        const { x: dx, z: dz, axis, width } = door.pos3D;
        const halfClearSpan = Math.max(0.45, width * 0.5 - 0.14);
        const crossHalf = 0.72;
        const c0 = this.toCol(axis === 'z' ? dx - crossHalf : dx - halfClearSpan);
        const c1 = this.toCol(axis === 'z' ? dx + crossHalf : dx + halfClearSpan);
        const r0 = this.toRow(axis === 'z' ? dz - halfClearSpan : dz - crossHalf);
        const r1 = this.toRow(axis === 'z' ? dz + halfClearSpan : dz + crossHalf);
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            this.wallMask[r * this.cols + c] = 0;
          }
        }
      }
    }

    // Clear unobstructed internal wing archways inside NE (AI Club) and SE (Knowledge Hub) at X=11.0
    const archClears = [
      { minX: 10.2, maxX: 11.8, minZ: -12.9, maxZ: -11.1 },
      { minX: 10.2, maxX: 11.8, minZ: 8.45, maxZ: 10.35 },
      // Clear carved Spine end curb zones so oak floor runs flush up to rectilinear North/South end walls
      { minX: -2.62, maxX: 1.05, minZ: 15.60, maxZ: 16.35 },
      { minX: -2.62, maxX: 1.05, minZ: -16.75, maxZ: -15.65 },
      // Clear reconstructed flat planar Reception foyer, front opening & switchback stairs
      { minX: 16.55, maxX: 23.95, minZ: -1.65, maxZ: 1.95 },
      { minX: 16.55, maxX: 20.4, minZ: -4.15, maxZ: 4.15 },
      { minX: 22.45, maxX: 23.95, minZ: 1.95, maxZ: 9.25 },
      { minX: 24.95, maxX: 26.35, minZ: -1.65, maxZ: 9.25 },
    ];
    for (const area of archClears) {
      const c0 = this.toCol(area.minX);
      const c1 = this.toCol(area.maxX);
      const r0 = this.toRow(area.minZ);
      const r1 = this.toRow(area.maxZ);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          this.wallMask[r * this.cols + c] = 0;
        }
      }
    }
  }

  setObstacle(box: ObstacleBox): void {
    this.dynamicObstacles.set(box.id, { ...box });
    this.obstaclesDirty = true;
  }

  removeObstacle(id: string): void {
    if (this.dynamicObstacles.delete(id)) {
      this.obstaclesDirty = true;
    }
  }

  clearObstaclesByKind(kind: ObstacleBox['kind']): void {
    let changed = false;
    for (const [k, v] of this.dynamicObstacles.entries()) {
      if (v.kind === kind) {
        this.dynamicObstacles.delete(k);
        changed = true;
      }
    }
    if (changed) this.obstaclesDirty = true;
  }

  private ensureObstacleBuckets(): void {
    if (!this.obstaclesDirty) return;
    for (let i = 0; i < this.obstacleBuckets.length; i++) {
      this.obstacleBuckets[i].length = 0;
    }
    for (const obs of this.dynamicObstacles.values()) {
      const c0 = Math.max(0, Math.min(this.bucketCols - 1, Math.floor((obs.minX - OBSTACLE_BUCKET_PAD - this.minX) / OBSTACLE_BUCKET_SIZE)));
      const c1 = Math.max(0, Math.min(this.bucketCols - 1, Math.floor((obs.maxX + OBSTACLE_BUCKET_PAD - this.minX) / OBSTACLE_BUCKET_SIZE)));
      const r0 = Math.max(0, Math.min(this.bucketRows - 1, Math.floor((obs.minZ - OBSTACLE_BUCKET_PAD - this.minZ) / OBSTACLE_BUCKET_SIZE)));
      const r1 = Math.max(0, Math.min(this.bucketRows - 1, Math.floor((obs.maxZ + OBSTACLE_BUCKET_PAD - this.minZ) / OBSTACLE_BUCKET_SIZE)));
      for (let br = r0; br <= r1; br++) {
        const rowBase = br * this.bucketCols;
        for (let bc = c0; bc <= c1; bc++) {
          this.obstacleBuckets[rowBase + bc].push(obs);
        }
      }
    }
    this.obstaclesDirty = false;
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
    opts?: {
      ignoreClosedDoors?: boolean;
      ignoreObstacleIds?: Set<string>;
      pad?: number;
      checkWalls?: boolean;
      restrictToInterior?: boolean;
    },
  ): boolean {
    if (x < this.minX + 0.3 || x > this.maxX - 0.3 || z < this.minZ + 0.3 || z > this.maxZ - 0.3) {
      return false;
    }
    if (opts?.restrictToInterior && !isInsideBuildingInterior3D(x, z)) {
      return false;
    }
    const pad = opts?.pad ?? AGENT_CLEARANCE_RADIUS;
    if (opts?.checkWalls !== false && this.isWallNear(x, z, pad * 0.72)) {
      return false;
    }
    if (!opts?.ignoreClosedDoors) {
      for (let i = 0; i < SOLID_WHEN_CLOSED_DOORS.length; i++) {
        const d = SOLID_WHEN_CLOSED_DOORS[i];
        if (!doorRegistry.hasPassableClearance(d.id)) {
          if (boxContains(d.walkableThreshold3D, x, z, pad * 0.4)) {
            return false;
          }
        }
      }
    }
    const obsPad = pad * 0.65;
    if (obsPad <= OBSTACLE_BUCKET_PAD) {
      this.ensureObstacleBuckets();
      const bc = Math.max(0, Math.min(this.bucketCols - 1, Math.floor((x - this.minX) / OBSTACLE_BUCKET_SIZE)));
      const br = Math.max(0, Math.min(this.bucketRows - 1, Math.floor((z - this.minZ) / OBSTACLE_BUCKET_SIZE)));
      const bucket = this.obstacleBuckets[br * this.bucketCols + bc];
      for (let i = 0; i < bucket.length; i++) {
        const obs = bucket[i];
        if (opts?.ignoreObstacleIds?.has(obs.id)) continue;
        if (boxContains(obs, x, z, obsPad)) return false;
      }
    } else {
      for (const obs of this.dynamicObstacles.values()) {
        if (opts?.ignoreObstacleIds?.has(obs.id)) continue;
        if (boxContains(obs, x, z, obsPad)) return false;
      }
    }
    return true;
  }

  findNearestWalkable(
    x: number,
    z: number,
    opts?: { ignoreClosedDoors?: boolean; ignoreObstacleIds?: Set<string>; maxRadius?: number; restrictToInterior?: boolean },
  ): Vec2XZ {
    const checkOpts = { ...opts, pad: Math.max(AGENT_CLEARANCE_RADIUS, 0.24) };
    const snapC = this.toCol(x);
    const snapR = this.toRow(z);
    if (
      this.isPointWalkable(x, z, checkOpts) &&
      this.isPointWalkable(this.toWorldX(snapC), this.toWorldZ(snapR), checkOpts)
    ) {
      return { x, z };
    }
    const maxStep = Math.ceil((opts?.maxRadius ?? 3.6) / this.cellSize);
    let best: Vec2XZ | null = null;
    let bestDist = Infinity;
    for (let ring = 0; ring <= maxStep; ring++) {
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (ring > 0 && Math.abs(dc) !== ring && Math.abs(dr) !== ring) continue;
          const nc = snapC + dc;
          const nr = snapR + dr;
          if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
          const cx = this.toWorldX(nc);
          const cz = this.toWorldZ(nr);
          if (this.isPointWalkable(cx, cz, checkOpts)) {
            // Ensure cell is connected to at least one orthogonal walkable neighbor (avoid isolated pockets)
            const hasNeighbor =
              this.isPointWalkable(cx + this.cellSize, cz, checkOpts) ||
              this.isPointWalkable(cx - this.cellSize, cz, checkOpts) ||
              this.isPointWalkable(cx, cz + this.cellSize, checkOpts) ||
              this.isPointWalkable(cx, cz - this.cellSize, checkOpts);
            if (!hasNeighbor) continue;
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
   * When both endpoints are inside the building, enforces strict interior containment
   * so agents NEVER detour outdoors around perimeter walls.
   */
  findPath(
    startRaw: Vec2XZ,
    goalRaw: Vec2XZ,
    opts?: { ignoreObstacleIds?: Set<string>; agentId?: string; allowAutoOpenDoors?: boolean },
  ): NavRouteResult {
    const startInside = isInsideBuildingInterior3D(startRaw.x, startRaw.z);
    const goalInside = isInsideBuildingInterior3D(goalRaw.x, goalRaw.z);
    const restrictToInterior = startInside && goalInside;

    const start = this.findNearestWalkable(startRaw.x, startRaw.z, {
      ignoreClosedDoors: opts?.allowAutoOpenDoors,
      ignoreObstacleIds: opts?.ignoreObstacleIds,
      restrictToInterior: startInside,
    });
    const goal = this.findNearestWalkable(goalRaw.x, goalRaw.z, {
      ignoreClosedDoors: opts?.allowAutoOpenDoors,
      ignoreObstacleIds: opts?.ignoreObstacleIds,
      restrictToInterior: goalInside,
    });

    const direct = this.runAStar(start, goal, false, opts?.ignoreObstacleIds, opts?.agentId, restrictToInterior);
    if (direct.reachable) {
      return {
        reachable: true,
        status: 'navigating',
        waypoints: direct.waypoints,
        doorIds: direct.doorIds,
      };
    }

    // Check route assuming closed auto-openable doors can be operated
    const ghost = this.runAStar(start, goal, true, opts?.ignoreObstacleIds, opts?.agentId, restrictToInterior);
    if (ghost.reachable) {
      if (opts?.allowAutoOpenDoors) {
        const blockedByManualLock = ghost.doorIds.find((id) => !doorRegistry.get(id)?.autoOpenForAgents);
        if (!blockedByManualLock) {
          return {
            reachable: true,
            status: 'navigating',
            waypoints: ghost.waypoints,
            doorIds: ghost.doorIds,
          };
        }
      }
      const closedDoor = ghost.doorIds.find((id) => !doorRegistry.hasPassableClearance(id));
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
    restrictToInterior = false,
  ): { reachable: boolean; waypoints: Vec2XZ[]; doorIds: string[] } {
    const sc = this.toCol(start.x);
    const sr = this.toRow(start.z);
    const gc = this.toCol(goal.x);
    const gr = this.toRow(goal.z);

    if (sc === gc && sr === gr) {
      return { reachable: true, waypoints: [goal], doorIds: [] };
    }

    this.ensureObstacleBuckets();

    this.astarGenId = (this.astarGenId + 1) >>> 0;
    if (this.astarGenId === 0) {
      this.astarSeenGen.fill(0);
      this.astarGenId = 1;
    }
    const gen = this.astarGenId;
    const seenGen = this.astarSeenGen;
    const gScore = this.astarGScore;
    const fScore = this.astarFScore;
    const parent = this.astarParent;
    const closed = this.astarClosed;
    const inOpen = this.astarInOpen;

    const startIdx = sr * this.cols + sc;
    const goalIdx = gr * this.cols + gc;

    const otherAgents = this.agentXZScratch;
    otherAgents.length = 0;
    if (agentId && this.agentPositions.size > 0) {
      for (const [otherId, apos] of this.agentPositions) {
        if (otherId === agentId) continue;
        otherAgents.push(apos.x, apos.z);
      }
    }

    // Binary min-heap reusing class array across searches
    const heap = this.astarHeap;
    heap.length = 0;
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
    seenGen[startIdx] = gen;
    gScore[startIdx] = 0;
    fScore[startIdx] = h(sc, sr);
    parent[startIdx] = -1;
    closed[startIdx] = 0;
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
      if (seenGen[cur] === gen && closed[cur]) continue;
      seenGen[cur] = gen;
      closed[cur] = 1;

      const cc = cur % this.cols;
      const cr = (cur / this.cols) | 0;

      for (const [dc, dr, stepCost] of dirs) {
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
        const ni = nr * this.cols + nc;
        if (seenGen[ni] === gen) {
          if (closed[ni]) continue;
        } else {
          seenGen[ni] = gen;
          gScore[ni] = Infinity;
          fScore[ni] = Infinity;
          parent[ni] = -1;
          closed[ni] = 0;
          inOpen[ni] = 0;
        }

        const wx = this.toWorldX(nc);
        const wz = this.toWorldZ(nr);

        // Prevent corner-cutting through walls or diagonal corners
        if (dc !== 0 && dr !== 0) {
          if (
            !this.isPointWalkable(this.toWorldX(cc + dc), this.toWorldZ(cr), {
              ignoreClosedDoors,
              ignoreObstacleIds,
              pad: 0.16,
              restrictToInterior,
            }) ||
            !this.isPointWalkable(this.toWorldX(cc), this.toWorldZ(cr + dr), {
              ignoreClosedDoors,
              ignoreObstacleIds,
              pad: 0.16,
              restrictToInterior,
            })
          ) {
            continue;
          }
        }

        if (!this.isPointWalkable(wx, wz, { ignoreClosedDoors, ignoreObstacleIds, pad: 0.22, restrictToInterior })) {
          continue;
        }

        // Gentle crowd repulsion cost near other stationary/walking agents (without blocking completely)
        let crowdPenalty = 0;
        for (let a = 0; a < otherAgents.length; a += 2) {
          const adx = Math.abs(wx - otherAgents[a]);
          const adz = Math.abs(wz - otherAgents[a + 1]);
          if (adx < 0.75 && adz < 0.75) {
            const d = Math.hypot(adx, adz);
            if (d < 0.75) crowdPenalty += 0.65 * (0.75 - d);
          }
        }

        const tentative = gScore[cur] + stepCost + crowdPenalty;
        if (tentative < gScore[ni]) {
          parent[ni] = cur;
          gScore[ni] = tentative;
          fScore[ni] = tentative + h(nc, nr);
          inOpen[ni] = 1;
          pushHeap(ni);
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

    const smoothed = this.smoothPath(start, rawPts, ignoreClosedDoors, ignoreObstacleIds, restrictToInterior);

    // Collect physical 3D doorways whose plane segment is genuinely traversed along rawPts
    const doorIds: string[] = [];
    let prevPt: Vec2XZ = start;
    for (const pt of rawPts) {
      for (const d of PHYSICAL_3D_DOORS) {
        if (segmentCrossesDoor3D(prevPt, pt, d)) {
          if (!doorIds.includes(d.id)) doorIds.push(d.id);
        }
      }
      prevPt = pt;
    }

    return { reachable: true, waypoints: smoothed, doorIds };
  }

  hasLineOfSight(
    a: Vec2XZ,
    b: Vec2XZ,
    ignoreClosedDoors: boolean,
    ignoreObstacleIds?: Set<string>,
    restrictToInterior = false,
  ): boolean {
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(2, Math.ceil(dist / 0.16));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      if (!this.isPointWalkable(x, z, { ignoreClosedDoors, ignoreObstacleIds, pad: 0.22, restrictToInterior })) {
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
    restrictToInterior = false,
  ): Vec2XZ[] {
    if (pts.length <= 2) return pts;
    const out: Vec2XZ[] = [];
    let anchor = start;
    let i = 0;
    while (i < pts.length) {
      let furthest = i;
      for (let j = pts.length - 1; j > i; j--) {
        if (this.hasLineOfSight(anchor, pts[j], ignoreClosedDoors, ignoreObstacleIds, restrictToInterior)) {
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
