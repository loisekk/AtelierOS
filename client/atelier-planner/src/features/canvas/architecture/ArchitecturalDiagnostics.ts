import * as THREE from 'three';
import { BRAIN_ANCHOR, ROOM_ZONES } from './SpatialConfig';
import { AUTHORITATIVE_DOORS, doorRegistry } from '../../simulation/doorGraph';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import {
  ArchitecturalSpatialIndex,
  type MeshGeometryHealth,
} from './WallSurfaceIndex';
import { ArchitecturalOpeningRegistry } from './ArchitecturalOpeningRegistry';

export interface ArchitecturalAuditReport {
  checkedPoints: number;
  floorDropPoints: Array<{ x: number; z: number; yRel: number }>;
  receptionDropPoints: Array<{ x: number; z: number; yRel: number }>;
  doorConnectivity: Array<{ id: string; walkableOpen: boolean; centerBlockedWhenClosed: boolean }>;
  brainPathReachable: boolean;
}

/**
 * Development-only architectural diagnostics overlay & raycast geometry auditor.
 * Kept strictly off by default in production; toggleable on demand via
 * `window.atelierEngine.setArchitecturalDiagnostics(true)`.
 */
export function buildArchitecturalDiagnosticsGroup(
  floorY: number,
  buildingRoot: THREE.Object3D,
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'architecturalDiagnosticsOverlay';

  // 1. Room boundary outlines
  for (const z of ROOM_ZONES) {
    const w = z.maxX - z.minX;
    const d = z.maxZ - z.minZ;
    const cx = (z.minX + z.maxX) * 0.5;
    const cz = (z.minZ + z.maxZ) * 0.5;
    const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.04, d));
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 }),
    );
    line.position.set(cx, floorY + 0.06, cz);
    root.add(line);
  }

  // 2. Doorway openings & walkable threshold footprints
  for (const door of AUTHORITATIVE_DOORS) {
    if (door.pos3D.mode === 'removed') continue;
    const b = door.walkableThreshold3D;
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const isOpen = doorRegistry.hasPassableClearance(door.id) || door.collisionBehavior === 'open_passage';
    const geo = new THREE.PlaneGeometry(w, d);
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: isOpen ? 0x22c55e : 0xf59e0b,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((b.minX + b.maxX) * 0.5, floorY + 0.09, (b.minZ + b.maxZ) * 0.5);
    root.add(mesh);
  }

  // 3. Nav-grid blocked cells (wall / furniture / water collision)
  const pts: number[] = [];
  for (let row = 0; row < unifiedNav3D.rows; row++) {
    for (let col = 0; col < unifiedNav3D.cols; col++) {
      const wx = unifiedNav3D.toWorldX(col);
      const wz = unifiedNav3D.toWorldZ(row);
      if (wx < -23.5 || wx > 24.0 || wz < -17.5 || wz > 17.5) continue;
      if (!unifiedNav3D.isPointWalkable(wx, wz)) {
        pts.push(wx, floorY + 0.14, wz);
      }
    }
  }
  if (pts.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const cloud = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ color: 0xef4444, size: 0.18, transparent: true, opacity: 0.75 }),
    );
    root.add(cloud);
  }

  // 4. Exterior building ground-plane reference perimeter
  const bBox = new THREE.Box3().setFromObject(buildingRoot);
  if (!bBox.isEmpty()) {
    const helper = new THREE.Box3Helper(bBox, 0xa855f7);
    root.add(helper);
  }

  return root;
}

/**
 * Inspect actual triangle floor continuity at interior grid stations and Reception/Brain junctions.
 */
export function runArchitecturalSurfaceAudit(
  floorY: number,
  roots: THREE.Object3D[],
): ArchitecturalAuditReport {
  const cellSize = 1.0;
  type Tri = { ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number };
  const bins = new Map<string, Tri[]>();

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (const root of roots) {
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.geometry || !m.visible || m.userData.isDoorLeaf) return;
      m.updateWorldMatrix(true, false);
      const mw = m.matrixWorld;
      const pos = m.geometry.attributes.position;
      if (!pos) return;
      const idx = m.geometry.index;
      const n = idx ? idx.count : pos.count;
      for (let k = 0; k + 2 < n; k += 3) {
        const i0 = idx ? idx.getX(k) : k;
        const i1 = idx ? idx.getX(k + 1) : k + 1;
        const i2 = idx ? idx.getX(k + 2) : k + 2;
        a.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0)).applyMatrix4(mw);
        b.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1)).applyMatrix4(mw);
        c.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2)).applyMatrix4(mw);
        const tri: Tri = {
          ax: a.x, ay: a.y, az: a.z,
          bx: b.x, by: b.y, bz: b.z,
          cx: c.x, cy: c.y, cz: c.z,
        };
        const minX = Math.floor(Math.min(a.x, b.x, c.x) / cellSize);
        const maxX = Math.floor(Math.max(a.x, b.x, c.x) / cellSize);
        const minZ = Math.floor(Math.min(a.z, b.z, c.z) / cellSize);
        const maxZ = Math.floor(Math.max(a.z, b.z, c.z) / cellSize);
        for (let ix = minX; ix <= maxX; ix++) {
          for (let iz = minZ; iz <= maxZ; iz++) {
            const key = `${ix},${iz}`;
            let list = bins.get(key);
            if (!list) { list = []; bins.set(key, list); }
            list.push(tri);
          }
        }
      }
    });
  }

  const sampleTopYRel = (px: number, pz: number): number => {
    const list = bins.get(`${Math.floor(px / cellSize)},${Math.floor(pz / cellSize)}`);
    if (!list) return -99;
    let bestY = -Infinity;
    const maxY = floorY + 5.5;
    for (const t of list) {
      const v0x = t.cx - t.ax, v0z = t.cz - t.az;
      const v1x = t.bx - t.ax, v1z = t.bz - t.az;
      const v2x = px - t.ax, v2z = pz - t.az;
      const dot00 = v0x * v0x + v0z * v0z;
      const dot01 = v0x * v1x + v0z * v1z;
      const dot02 = v0x * v2x + v0z * v2z;
      const dot11 = v1x * v1x + v1z * v1z;
      const dot12 = v1x * v2x + v1z * v2z;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) < 1e-10) continue;
      const u = (dot11 * dot02 - dot01 * dot12) / denom;
      const v = (dot00 * dot12 - dot01 * dot02) / denom;
      if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0001) {
        const y = t.ay + u * (t.cy - t.ay) + v * (t.by - t.ay);
        if (y <= maxY && y > bestY) bestY = y;
      }
    }
    return bestY === -Infinity ? -99 : bestY - floorY;
  };

  const floorDropPoints: Array<{ x: number; z: number; yRel: number }> = [];
  const receptionDropPoints: Array<{ x: number; z: number; yRel: number }> = [];
  let checkedPoints = 0;

  const isInsideBuildingFootprint = (x: number, z: number): boolean => {
    // Building footprint is a 45x33 rectangle with 4 chamfered outer corners and ±X extensions
    if (Math.abs(x) <= 16.0 && Math.abs(z) <= 15.5) return true;
    if (x > 16.0 && x <= 21.5 && Math.abs(z) <= 5.0) return true;
    if (x > 16.0 && x <= 18.8 && Math.abs(z) <= 13.5) return true;
    return false;
  };

  for (let x = -17.0; x <= 21.5; x += 0.5) {
    for (let z = -15.0; z <= 15.0; z += 0.5) {
      if (!isInsideBuildingFootprint(x, z)) continue;
      if (Math.abs(z) <= 5.0 && x >= 16.5 && x <= 21.8) {
        checkedPoints++;
        const topYRel = sampleTopYRel(x, z);
        if (topYRel < -0.1) {
          receptionDropPoints.push({ x, z, yRel: Number(topYRel.toFixed(3)) });
        }
        continue;
      }
      if (!unifiedNav3D.isPointWalkable(x, z)) continue;
      checkedPoints++;
      const topYRel = sampleTopYRel(x, z);
      if (topYRel < -0.15) {
        floorDropPoints.push({ x, z, yRel: Number(topYRel.toFixed(3)) });
      }
    }
  }

  const doorConnectivity = AUTHORITATIVE_DOORS.filter((d) => d.pos3D.mode !== 'removed').map((door) => {
    const cx = door.pos3D.x;
    const cz = door.pos3D.z;
    const passable = doorRegistry.hasPassableClearance(door.id);
    return {
      id: door.id,
      walkableOpen: door.collisionBehavior === 'open_passage' || passable,
      centerBlockedWhenClosed:
        door.collisionBehavior === 'solid_when_closed' ? !unifiedNav3D.isPointWalkable(cx, cz) : false,
    };
  });

  const route = unifiedNav3D.findPath({ x: 3.5, z: 1.85 }, { x: -7.5, z: -0.3 }, { allowAutoOpenDoors: true });

  return {
    checkedPoints,
    floorDropPoints,
    receptionDropPoints,
    doorConnectivity,
    brainPathReachable: route.reachable,
  };
}

export type DefectCategory =
  | 'A_WALL_MISSING_FACE'
  | 'B_FLOOR_WALL_GAP'
  | 'C_CORNER_JUNCTION_SEAM'
  | 'D_THRESHOLD_ARCHITECTURAL_LEAK'
  | 'E_BACKFACE_CULL_OR_NORMAL_LEAK'
  | 'F_MISSING_STRUCTURAL_CLOSURE';

export type DefectSeverity = 'critical' | 'major' | 'minor';

export type ScanPassSource =
  | 'exterior_perimeter'
  | 'floor_continuity'
  | 'room_boundary'
  | 'eye_level_rayfan'
  | 'closed_door_opacity'
  | 'buffer_geometry';

export interface ArchitecturalLeakDefect {
  id: string;
  category: DefectCategory;
  severity: DefectSeverity;
  source: ScanPassSource;
  roomId: string;
  location: { x: number; yRel: number; z: number };
  rayOrigin?: { x: number; yRel: number; z: number };
  rayDir?: { x: number; y: number; z: number };
  exposureTarget: 'lower_building' | 'exterior_void' | 'adjacent_room' | 'backface_culled' | 'invalid_geometry';
  observedGapYRel?: number;
  message: string;
  clusterCount: number;
}

export interface WholeBuildingLeakReport {
  timestampIso: string;
  scanComplete: boolean;
  floorY: number;
  meshCount: number;
  triangleCount: number;
  roomsScanned: number;
  roomIdsScanned: string[];
  exteriorSidesScanned: string[];
  registeredOpenings: {
    total: number;
    byType: Record<string, number>;
  };
  geometryHealthIssues: MeshGeometryHealth[];
  defects: ArchitecturalLeakDefect[];
  clusteredSummary: {
    totalRawLeaks: number;
    clusteredLeakGroups: number;
    critical: number;
    major: number;
    minor: number;
    byCategory: Record<DefectCategory, number>;
    bySource: Record<ScanPassSource, number>;
    byRoom: Record<string, number>;
  };
  passed: boolean;
}

interface RawDefectCandidate {
  category: DefectCategory;
  severity: DefectSeverity;
  source: ScanPassSource;
  roomId: string;
  x: number;
  yRel: number;
  z: number;
  rayOrigin?: { x: number; yRel: number; z: number };
  rayDir?: { x: number; y: number; z: number };
  exposureTarget: ArchitecturalLeakDefect['exposureTarget'];
  observedGapYRel?: number;
  message: string;
}

function classifyRoomAtXZ(x: number, z: number): string {
  for (const rz of ROOM_ZONES) {
    if (x >= rz.minX && x <= rz.maxX && z >= rz.minZ && z <= rz.maxZ) {
      return rz.id;
    }
  }
  if (x >= -3.3 && x <= 1.5 && z >= -17.3 && z <= 17.0) return 'corridor_spine';
  if (x > 1.4 && x <= 16.3 && z > 3.8 && z < 6.4) return 'hall_south_east';
  if (x > 1.4 && x <= 16.3 && z > -7.2 && z < -4.8) return 'hall_north_east';
  return 'exterior';
}

function isInsideBuildingFloorPolygon(x: number, z: number): boolean {
  // Main structural block with 4 corner chamfers trimmed
  if (Math.abs(x) <= 16.35 && Math.abs(z) <= 16.05) {
    // Exclude outer corners outside building octagonal bevel walls
    if (Math.abs(x) > 13.8 && Math.abs(z) > 13.4 && Math.abs(x) + Math.abs(z) > 29.4) {
      return false;
    }
    return true;
  }
  // North & South Central Spine end extensions
  if (x >= -2.90 && x <= 1.35 && z >= -17.05 && z <= 16.65) return true;
  // East Reception wing
  if (x > 16.25 && x <= 22.15 && Math.abs(z) <= 5.38) return true;
  // East NE & SE projecting wing bays (chamfered corners at |Z| > 11.5)
  if (x > 16.25 && x <= 20.85 && Math.abs(z) >= 5.5 && Math.abs(z) <= 15.8) {
    if (x + Math.abs(z) <= 33.1) return true;
    return false;
  }
  // West Brain Core curved rotunda projection
  if (Math.hypot(x - BRAIN_ANCHOR.x, z - BRAIN_ANCHOR.z) <= 5.6) return true;
  return false;
}

function isNearDoorOrArch(x: number, z: number, margin = 0.75): boolean {
  for (const d of AUTHORITATIVE_DOORS) {
    if (d.pos3D.mode === 'removed') continue;
    const b = d.walkableThreshold3D;
    if (x >= b.minX - margin && x <= b.maxX + margin && z >= b.minZ - margin && z <= b.maxZ + margin) {
      return true;
    }
  }
  if (x >= 10.2 && x <= 11.8 && ((z >= -13.2 && z <= -10.8) || (z >= 8.2 && z <= 10.6))) return true;
  return false;
}

function addRawCandidate(
  clusters: Map<string, ArchitecturalLeakDefect>,
  totalCounter: { count: number },
  cand: RawDefectCandidate,
): void {
  totalCounter.count++;
  const qx = Math.round(cand.x / 0.85);
  const qy = Math.round(cand.yRel / 0.85);
  const qz = Math.round(cand.z / 0.85);
  const key = `${cand.source}|${cand.category}|${cand.exposureTarget}|${cand.roomId}|${qx},${qy},${qz}`;
  const existing = clusters.get(key);
  if (existing) {
    existing.clusterCount++;
    if (
      (cand.severity === 'critical' && existing.severity !== 'critical') ||
      (cand.severity === 'major' && existing.severity === 'minor')
    ) {
      existing.severity = cand.severity;
    }
    return;
  }
  clusters.set(key, {
    id: `${cand.category.slice(0, 1)}_${cand.source}_${clusters.size + 1}`,
    category: cand.category,
    severity: cand.severity,
    source: cand.source,
    roomId: cand.roomId,
    location: {
      x: Number(cand.x.toFixed(3)),
      yRel: Number(cand.yRel.toFixed(3)),
      z: Number(cand.z.toFixed(3)),
    },
    rayOrigin: cand.rayOrigin
      ? {
          x: Number(cand.rayOrigin.x.toFixed(3)),
          yRel: Number(cand.rayOrigin.yRel.toFixed(3)),
          z: Number(cand.rayOrigin.z.toFixed(3)),
        }
      : undefined,
    rayDir: cand.rayDir
      ? {
          x: Number(cand.rayDir.x.toFixed(3)),
          y: Number(cand.rayDir.y.toFixed(3)),
          z: Number(cand.rayDir.z.toFixed(3)),
        }
      : undefined,
    exposureTarget: cand.exposureTarget,
    observedGapYRel: cand.observedGapYRel !== undefined ? Number(cand.observedGapYRel.toFixed(3)) : undefined,
    message: cand.message,
    clusterCount: 1,
  });
}

interface WallBarrierSpec {
  name: string;
  roomA: string;
  roomB: string;
  /** Fixed axis of wall ('x' means wall runs along Z at X=coord; 'z' means wall runs along X at Z=coord). */
  axis: 'x' | 'z';
  wallCoord: number;
  spanMin: number;
  spanMax: number;
  sideAOffset: number;
  sideBOffset: number;
}

const INTERNAL_WALL_BARRIERS: readonly WallBarrierSpec[] = [
  { name: 'hw_agent_glass_partition', roomA: 'home_workspace', roomB: 'agent_space', axis: 'x', wallCoord: -9.65, spanMin: 6.7, spanMax: 16.0, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'sc_office_glass_partition', roomA: 'showcase', roomB: 'office_floor', axis: 'x', wallCoord: -9.65, spanMin: -16.0, spanMax: -7.4, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'hw_brain_south_wall', roomA: 'home_workspace', roomB: 'brain_chamber', axis: 'z', wallCoord: 6.3, spanMin: -15.4, spanMax: -10.4, sideAOffset: 0.9, sideBOffset: -0.9 },
  { name: 'agent_brain_south_wall', roomA: 'agent_space', roomB: 'brain_chamber', axis: 'z', wallCoord: 6.3, spanMin: -9.1, spanMax: -3.4, sideAOffset: 0.9, sideBOffset: -0.9 },
  { name: 'sc_brain_north_wall', roomA: 'showcase', roomB: 'brain_chamber', axis: 'z', wallCoord: -7.0, spanMin: -15.4, spanMax: -10.4, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'office_brain_north_wall', roomA: 'office_floor', roomB: 'brain_chamber', axis: 'z', wallCoord: -7.0, spanMin: -9.1, spanMax: -3.4, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'agent_spine_west_wall', roomA: 'agent_space', roomB: 'corridor_spine', axis: 'x', wallCoord: -2.9, spanMin: 6.7, spanMax: 15.8, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'office_spine_west_wall', roomA: 'office_floor', roomB: 'corridor_spine', axis: 'x', wallCoord: -2.9, spanMin: -15.8, spanMax: -7.4, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'brain_spine_west_wall', roomA: 'brain_chamber', roomB: 'corridor_spine', axis: 'x', wallCoord: -1.91, spanMin: -5.4, spanMax: 5.0, sideAOffset: -1.65, sideBOffset: 1.05 },
  { name: 'spine_command_east_wall', roomA: 'corridor_spine', roomB: 'command_hub', axis: 'x', wallCoord: 1.35, spanMin: -4.4, spanMax: 3.6, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'spine_kh_east_wall', roomA: 'corridor_spine', roomB: 'knowledge_hub', axis: 'x', wallCoord: 1.35, spanMin: 6.6, spanMax: 15.8, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'spine_aiclub_east_wall', roomA: 'corridor_spine', roomB: 'ai_club', axis: 'x', wallCoord: 1.35, spanMin: -15.8, spanMax: -7.4, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'command_meeting_divider', roomA: 'command_hub', roomB: 'meeting_room', axis: 'x', wallCoord: 10.35, spanMin: -4.4, spanMax: 3.6, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'command_hall_south_wall', roomA: 'command_hub', roomB: 'hall_south_east', axis: 'z', wallCoord: 3.9, spanMin: 1.8, spanMax: 9.8, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'command_hall_north_wall', roomA: 'command_hub', roomB: 'hall_north_east', axis: 'z', wallCoord: -4.9, spanMin: 1.8, spanMax: 9.8, sideAOffset: 0.9, sideBOffset: -0.9 },
  { name: 'meeting_hall_south_wall', roomA: 'meeting_room', roomB: 'hall_south_east', axis: 'z', wallCoord: 3.9, spanMin: 10.8, spanMax: 15.9, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'meeting_hall_north_wall', roomA: 'meeting_room', roomB: 'hall_north_east', axis: 'z', wallCoord: -4.9, spanMin: 10.8, spanMax: 15.9, sideAOffset: 0.9, sideBOffset: -0.9 },
  { name: 'kh_hall_wall', roomA: 'knowledge_hub', roomB: 'hall_south_east', axis: 'z', wallCoord: 6.35, spanMin: 2.0, spanMax: 15.8, sideAOffset: 0.9, sideBOffset: -0.9 },
  { name: 'aiclub_hall_wall', roomA: 'ai_club', roomB: 'hall_north_east', axis: 'z', wallCoord: -7.05, spanMin: 2.0, spanMax: 15.8, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'kh_x11_wing_divider', roomA: 'knowledge_hub', roomB: 'knowledge_hub', axis: 'x', wallCoord: 11.0, spanMin: 6.7, spanMax: 15.8, sideAOffset: -1.1, sideBOffset: 1.1 },
  { name: 'aiclub_x11_wing_divider', roomA: 'ai_club', roomB: 'ai_club', axis: 'x', wallCoord: 11.0, spanMin: -15.8, spanMax: -7.4, sideAOffset: -1.1, sideBOffset: 1.1 },
  { name: 'meeting_reception_wall', roomA: 'meeting_room', roomB: 'reception', axis: 'x', wallCoord: 16.35, spanMin: -4.6, spanMax: 3.6, sideAOffset: -0.9, sideBOffset: 1.0 },
  { name: 'hall_se_reception_portal_zone', roomA: 'hall_south_east', roomB: 'reception', axis: 'z', wallCoord: 4.9, spanMin: 16.85, spanMax: 19.2, sideAOffset: 0.9, sideBOffset: -0.9 },
  { name: 'hall_ne_reception_portal_zone', roomA: 'hall_north_east', roomB: 'reception', axis: 'z', wallCoord: -5.1, spanMin: 16.85, spanMax: 19.2, sideAOffset: -0.9, sideBOffset: 0.9 },
  { name: 'reception_south_flank_wall', roomA: 'reception', roomB: 'exterior', axis: 'z', wallCoord: 4.9, spanMin: 19.4, spanMax: 21.4, sideAOffset: -0.9, sideBOffset: 1.1 },
  { name: 'reception_north_flank_wall', roomA: 'reception', roomB: 'exterior', axis: 'z', wallCoord: -4.9, spanMin: 19.4, spanMax: 21.4, sideAOffset: 0.9, sideBOffset: -1.1 },
];

/**
 * Automated Whole-Building Architectural Gap & Visibility Leak Scanner (Phase C & G).
 * Evaluates all 10 canonical rooms, corridors, exterior perimeter, buffer geometries,
 * dense floor continuity, closed-door opacity, and realistic CEO eye-level cones
 * against `ArchitecturalOpeningRegistry` so intended apertures remain open/glazed
 * while unintended structural gaps are isolated and classified.
 */
export function runWholeBuildingLeakAudit(
  floorY: number,
  roots: readonly THREE.Object3D[],
  openingRegistry: ArchitecturalOpeningRegistry,
): WholeBuildingLeakReport {
  const index = new ArchitecturalSpatialIndex(roots);
  const clusters = new Map<string, ArchitecturalLeakDefect>();
  const rawCounter = { count: 0 };

  // 1. BufferGeometry integrity issues
  const geometryHealthIssues = index.geometryHealth.filter(
    (g) =>
      g.nonFiniteVertexCount > 0 ||
      g.outOfRangeIndexCount > 0 ||
      g.invalidBounds ||
      g.triangleCount === 0 ||
      (g.role === 'addition' && g.degenerateTriangleCount > 0),
  );
  for (const g of geometryHealthIssues) {
    addRawCandidate(clusters, rawCounter, {
      category: 'A_WALL_MISSING_FACE',
      severity: g.nonFiniteVertexCount > 0 || g.outOfRangeIndexCount > 0 || g.invalidBounds ? 'critical' : 'major',
      source: 'buffer_geometry',
      roomId: 'global',
      x: 0,
      yRel: 0,
      z: 0,
      exposureTarget: 'invalid_geometry',
      message: `BufferGeometry anomaly in ${g.meshName}: nonFinite=${g.nonFiniteVertexCount}, badIdx=${g.outOfRangeIndexCount}, degen=${g.degenerateTriangleCount}, invalidBounds=${g.invalidBounds}`,
    });
  }

  // 2. Dense Floor & Wall-Base Continuity Scan (0.15m grid across full interior polygon)
  const floorStep = 0.16;
  const wallProbeAngles = 8;
  for (let x = -17.2; x <= 22.15; x += floorStep) {
    for (let z = -17.05; z <= 16.65; z += floorStep) {
      if (!isInsideBuildingFloorPolygon(x, z)) continue;

      const nearBrainDais = Math.hypot(x - BRAIN_ANCHOR.x, z - BRAIN_ANCHOR.z) <= 4.9;
      const startY = floorY + (nearBrainDais ? 1.05 : 0.42);
      const colHits = index.probeVerticalColumn(x, z, startY, floorY - 11.5, {
        includeGlass: false,
        includeDoorLeaves: false,
        includePlinthOrGround: true,
        respectCulling: false,
      });

      const topYRel = colHits.length > 0 ? colHits[0].point.y - floorY : -12.0;
      if (topYRel < -0.10) {
        // Determine whether this missing floor slot is exposed to open interior space vs enclosed inside solid wall core
        let maxClearHoriz = 0;
        let maxClearDirX = 1;
        let maxClearDirZ = 0;
        for (let ai = 0; ai < wallProbeAngles; ai++) {
          const ang = (ai * Math.PI * 2) / wallProbeAngles;
          const dx = Math.cos(ang);
          const dz = Math.sin(ang);
          const h = index.raycastNearest(x, floorY + 0.08, z, dx, 0, dz, 1.05, {
            includeGlass: false,
            includeDoorLeaves: false,
            respectCulling: false,
            minT: 0.01,
          });
          const clear = h ? h.dist : 1.05;
          if (clear > maxClearHoriz) {
            maxClearHoriz = clear;
            maxClearDirX = dx;
            maxClearDirZ = dz;
          }
        }

        // Also test oblique upward sightline from adjacent floor/room into the void
        let obliqueExposed = false;
        for (let ai = 0; ai < 4; ai++) {
          const ang = (ai * Math.PI) / 2 + Math.PI * 0.25;
          const dx = Math.cos(ang);
          const dz = Math.sin(ang);
          const h = index.raycastNearest(x, floorY + 0.06, z, dx, 0.35, dz, 1.15, {
            includeGlass: false,
            includeDoorLeaves: false,
            respectCulling: false,
            minT: 0.01,
          });
          if (!h || h.dist > 0.72) {
            obliqueExposed = true;
            break;
          }
        }

        if (maxClearHoriz >= 0.32 || obliqueExposed) {
          const roomId = classifyRoomAtXZ(x, z);
          const isThreshold = isNearDoorOrArch(x, z, 0.9);
          addRawCandidate(clusters, rawCounter, {
            category: isThreshold ? 'D_THRESHOLD_ARCHITECTURAL_LEAK' : 'B_FLOOR_WALL_GAP',
            severity: 'critical',
            source: 'floor_continuity',
            roomId,
            x,
            yRel: 0,
            z,
            rayOrigin: { x, yRel: 0.08, z },
            rayDir: { x: maxClearDirX, y: 0, z: maxClearDirZ },
            exposureTarget: 'lower_building',
            observedGapYRel: topYRel,
            message: `Floor void drop (${topYRel.toFixed(2)}m below floorY) exposed to interior (${maxClearHoriz.toFixed(2)}m clear)`,
          });
        }
      }
    }
  }

  // 3. Bidirectional Room-to-Room & Corridor Barrier Multi-Height Scan (including corners & T-junctions)
  const heightsRel = [0.04, 0.14, 0.32, 0.72, 1.32, 2.02, 2.68];
  for (const wall of INTERNAL_WALL_BARRIERS) {
    const spanLen = wall.spanMax - wall.spanMin;
    const steps = Math.max(4, Math.ceil(spanLen / 0.28));
    for (let i = 0; i <= steps; i++) {
      const s = wall.spanMin + (spanLen * i) / steps;
      const isCornerZone = i <= 1 || i >= steps - 1;
      for (const yRel of heightsRel) {
        const y = floorY + yRel;
        const ax = wall.axis === 'x' ? wall.wallCoord + wall.sideAOffset : s;
        const az = wall.axis === 'z' ? wall.wallCoord + wall.sideAOffset : s;
        const bx = wall.axis === 'x' ? wall.wallCoord + wall.sideBOffset : s;
        const bz = wall.axis === 'z' ? wall.wallCoord + wall.sideBOffset : s;

        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;

        // Check both A->B and B->A
        const directions: Array<{ ox: number; oz: number; tx: number; tz: number; room: string }> = [
          { ox: ax, oz: az, tx: bx, tz: bz, room: wall.roomA },
          { ox: bx, oz: bz, tx: ax, tz: az, room: wall.roomB },
        ];

        for (const pair of directions) {
          const ddx = pair.tx - pair.ox;
          const ddz = pair.tz - pair.oz;
          const dist = Math.hypot(ddx, ddz);
          const dx = ddx / dist;
          const dz = ddz / dist;

          // Skip ray paths legitimately governed by registered openings (door aperture, glass-wall, open-arch, dwarf cutaway).
          // Note: closed-door leaf & frame opacity is audited explicitly in Pass 6 (`closed_door_opacity`).
          const reg = openingRegistry.rayIntersectsOpening(pair.ox, y, pair.oz, dx, 0, dz, dist, {
            includeOpaqueClosedDoors: true,
            includeCutaway: true,
            margin: 0.05,
          });
          if (reg) {
            continue;
          }

          const hitCulled = index.raycastNearest(pair.ox, y, pair.oz, dx, 0, dz, dist, {
            includeGlass: false,
            includeDoorLeaves: false,
            respectCulling: true,
          });

          if (!hitCulled) {
            // Check whether double-sided geometry exists (backface leak) vs true missing wall geometry
            const hitDouble = index.raycastNearest(pair.ox, y, pair.oz, dx, 0, dz, dist, {
              includeGlass: false,
              includeDoorLeaves: false,
              respectCulling: false,
            });
            const isBackface = Boolean(hitDouble);
            addRawCandidate(clusters, rawCounter, {
              category: isBackface
                ? 'E_BACKFACE_CULL_OR_NORMAL_LEAK'
                : isCornerZone
                  ? 'C_CORNER_JUNCTION_SEAM'
                  : 'A_WALL_MISSING_FACE',
              severity: yRel <= 0.35 || !isCornerZone ? 'critical' : 'major',
              source: 'room_boundary',
              roomId: pair.room,
              x: mx,
              yRel,
              z: mz,
              rayOrigin: { x: pair.ox, yRel, z: pair.oz },
              rayDir: { x: dx, y: 0, z: dz },
              exposureTarget: isBackface ? 'backface_culled' : 'adjacent_room',
              message: `${wall.name}: unobstructed ray across wall (${wall.roomA}<->${wall.roomB}) at yRel=${yRel.toFixed(2)}`,
            });
          } else if (hitCulled.point.y < floorY - 0.14) {
            addRawCandidate(clusters, rawCounter, {
              category: 'B_FLOOR_WALL_GAP',
              severity: 'critical',
              source: 'room_boundary',
              roomId: pair.room,
              x: hitCulled.point.x,
              yRel: hitCulled.point.y - floorY,
              z: hitCulled.point.z,
              rayOrigin: { x: pair.ox, yRel, z: pair.oz },
              rayDir: { x: dx, y: 0, z: dz },
              exposureTarget: 'lower_building',
              observedGapYRel: hitCulled.point.y - floorY,
              message: `${wall.name}: ray dropped to lower building (${(hitCulled.point.y - floorY).toFixed(2)}m)`,
            });
          }
        }
      }
    }
  }

  // 4. Exterior Perimeter Multi-Height Facade & Corner Scan (raycasting strictly from OUTSIDE true building footprint)
  const extSidesScanned = ['north', 'south', 'east_wings', 'east_reception', 'west', 'nw_corner', 'ne_corner', 'se_corner', 'sw_corner'];
  const extRays: Array<{ side: string; ox: number; oz: number; dx: number; dz: number; expectHitBeforeDist: number }> = [];

  for (let x = -14.2; x <= 14.2; x += 0.45) {
    // North facade (wall around Z = -16.2..-21.0)
    extRays.push({ side: 'north', ox: x, oz: -22.5, dx: 0, dz: 1, expectHitBeforeDist: 8.5 });
    // South facade (wall around Z = +15.9..+20.3)
    extRays.push({ side: 'south', ox: x, oz: 22.5, dx: 0, dz: -1, expectHitBeforeDist: 8.5 });
  }
  for (let z = -14.0; z <= 14.0; z += 0.45) {
    // West facade (wall around X = -15.98..-22.4)
    extRays.push({ side: 'west', ox: -24.5, oz: z, dx: 1, dz: 0, expectHitBeforeDist: 9.8 });
    // East NE/SE wing facades (wall around X = +18.2..+21.8)
    if (z <= -5.8 || z >= 5.6) {
      extRays.push({ side: 'east_wings', ox: 24.5, oz: z, dx: -1, dz: 0, expectHitBeforeDist: 8.5 });
    }
  }
  // Reception N/S exterior walls & East portico colonnade
  for (let x = 19.4; x <= 21.5; x += 0.45) {
    extRays.push({ side: 'east_reception', ox: x, oz: -7.2, dx: 0, dz: 1, expectHitBeforeDist: 3.4 });
    extRays.push({ side: 'east_reception', ox: x, oz: 7.2, dx: 0, dz: -1, expectHitBeforeDist: 3.4 });
  }
  for (let z = -4.6; z <= 4.6; z += 0.45) {
    extRays.push({ side: 'east_reception', ox: 24.5, oz: z, dx: -1, dz: 0, expectHitBeforeDist: 6.0 });
  }
  // 4 Building corner diagonal rays
  const diag = Math.SQRT1_2;
  extRays.push(
    { side: 'nw_corner', ox: -22.5, oz: -22.5, dx: diag, dz: diag, expectHitBeforeDist: 10.5 },
    { side: 'ne_corner', ox: 22.5, oz: -22.5, dx: -diag, dz: diag, expectHitBeforeDist: 10.5 },
    { side: 'se_corner', ox: 22.5, oz: 22.5, dx: -diag, dz: -diag, expectHitBeforeDist: 10.5 },
    { side: 'sw_corner', ox: -22.5, oz: 22.5, dx: diag, dz: -diag, expectHitBeforeDist: 10.5 },
  );

  const extHeights = [0.05, 0.16, 0.45, 0.90, 1.45, 2.15, 2.75];
  for (const r of extRays) {
    for (const yRel of extHeights) {
      // Reception N/S masonry/glass curtain ends at 2.8m; corner piers cap ~2.75m
      if (r.side === 'east_reception' && yRel > 2.45) continue;
      // Main wall chamfer corners & wing eaves stop around yRel=2.7-3.0 in places
      if (r.side === 'east_wings' && yRel > 2.65) continue;
      const y = floorY + yRel;
      const reg = openingRegistry.rayIntersectsOpening(r.ox, y, r.oz, r.dx, 0, r.dz, r.expectHitBeforeDist + 2.5, {
        includeOpaqueClosedDoors: true,
        includeCutaway: false,
        margin: 0.12,
      });
      if (reg && (reg.type === 'window' || reg.type === 'exterior-entrance' || reg.type === 'stair-opening')) {
        continue;
      }

      const hitCulled = index.raycastNearest(r.ox, y, r.oz, r.dx, 0, r.dz, r.expectHitBeforeDist, {
        includeGlass: false,
        includeDoorLeaves: false,
        includePlinthOrGround: false,
        respectCulling: true,
      });

      if (!hitCulled) {
        const hitDouble = index.raycastNearest(r.ox, y, r.oz, r.dx, 0, r.dz, r.expectHitBeforeDist, {
          includeGlass: false,
          includeDoorLeaves: false,
          includePlinthOrGround: false,
          respectCulling: false,
        });
        const px = r.ox + r.dx * (r.expectHitBeforeDist * 0.6);
        const pz = r.oz + r.dz * (r.expectHitBeforeDist * 0.6);
        const roomId = classifyRoomAtXZ(px, pz);
        addRawCandidate(clusters, rawCounter, {
          category: hitDouble ? 'E_BACKFACE_CULL_OR_NORMAL_LEAK' : 'F_MISSING_STRUCTURAL_CLOSURE',
          severity: r.side.includes('corner') || yRel <= 0.45 ? 'critical' : 'major',
          source: 'exterior_perimeter',
          roomId,
          x: px,
          yRel,
          z: pz,
          rayOrigin: { x: r.ox, yRel, z: r.oz },
          rayDir: { x: r.dx, y: 0, z: r.dz },
          exposureTarget: hitDouble ? 'backface_culled' : 'exterior_void',
          message: `Exterior ${r.side} perimeter opening at yRel=${yRel.toFixed(2)} not matched to registered window/entrance`,
        });
      }
    }
  }

  // 5. Realistic CEO Eye-Level Visibility-Leak Ray-Fan across all 10 rooms, corridors, doorways & corners
  const ceoViewpoints: Array<{ roomId: string; x: number; z: number; extraY?: number }> = [
    { roomId: 'home_workspace', x: -13.0, z: 11.2 },
    { roomId: 'home_workspace', x: -10.6, z: 8.5 },
    { roomId: 'agent_space', x: -6.2, z: 11.2 },
    { roomId: 'agent_space', x: -3.7, z: 11.4 },
    { roomId: 'showcase', x: -13.0, z: -11.8 },
    { roomId: 'showcase', x: -10.6, z: -12.0 },
    { roomId: 'office_floor', x: -6.2, z: -11.8 },
    { roomId: 'office_floor', x: -3.7, z: -12.1 },
    { roomId: 'brain_chamber', x: -11.1, z: -0.3, extraY: 0.73 },
    { roomId: 'brain_chamber', x: -6.8, z: -0.3, extraY: 0.73 },
    { roomId: 'brain_chamber', x: -3.8, z: -0.3 },
    { roomId: 'corridor_spine', x: -1.5, z: -0.3 },
    { roomId: 'corridor_spine', x: -0.8, z: -12.0 },
    { roomId: 'corridor_spine', x: -0.8, z: -15.4 },
    { roomId: 'corridor_spine', x: -0.8, z: 11.2 },
    { roomId: 'corridor_spine', x: -0.8, z: 15.0 },
    { roomId: 'command_hub', x: 4.5, z: 0.0, extraY: 0.73 },
    { roomId: 'command_hub', x: 2.3, z: 1.8 },
    { roomId: 'command_hub', x: 9.2, z: 1.8 },
    { roomId: 'meeting_room', x: 13.0, z: 0.0 },
    { roomId: 'meeting_room', x: 15.4, z: 2.8 },
    { roomId: 'meeting_room', x: 15.4, z: -3.2 },
    { roomId: 'reception', x: 18.0, z: 0.0 },
    { roomId: 'reception', x: 17.5, z: 3.3 },
    { roomId: 'reception', x: 17.5, z: -3.5 },
    { roomId: 'reception', x: 21.0, z: 3.8 },
    { roomId: 'reception', x: 21.0, z: -3.8 },
    { roomId: 'knowledge_hub', x: 5.5, z: 10.5 },
    { roomId: 'knowledge_hub', x: 9.6, z: 9.4 },
    { roomId: 'knowledge_hub', x: 13.5, z: 10.5 },
    { roomId: 'knowledge_hub', x: 9.4, z: 5.3 },
    { roomId: 'ai_club', x: 5.5, z: -11.5 },
    { roomId: 'ai_club', x: 9.6, z: -12.0 },
    { roomId: 'ai_club', x: 13.5, z: -11.5 },
    { roomId: 'ai_club', x: 9.4, z: -5.8 },
  ];

  const fanYaws = 24;
  const fanPitchesDeg = [-52, -36, -22, -11, -3, 4];
  for (const vp of ceoViewpoints) {
    const oy = floorY + 1.55 + (vp.extraY ?? 0);
    for (let yi = 0; yi < fanYaws; yi++) {
      const yaw = (yi * Math.PI * 2) / fanYaws;
      for (const pDeg of fanPitchesDeg) {
        const pitch = (pDeg * Math.PI) / 180;
        const cp = Math.cos(pitch);
        const dx = Math.cos(yaw) * cp;
        const dy = Math.sin(pitch);
        const dz = Math.sin(yaw) * cp;

        const hit = index.raycastNearest(vp.x, oy, vp.z, dx, dy, dz, 18.0, {
          includeGlass: false,
          includeDoorLeaves: false,
          includePlinthOrGround: true,
          respectCulling: true,
        });
        if (!hit) continue;

        const hitYRel = hit.point.y - floorY;
        // Detect any visible lower-building surface strictly beneath walkable floor inside building footprint
        if (hitYRel < -0.22 && isInsideBuildingFloorPolygon(hit.point.x, hit.point.z)) {
          // Allow Reception exterior stair aperture
          const inStair = openingRegistry.isPointInLegitimateOpening(hit.point.x, hit.point.y, hit.point.z, {
            allowBelowFloor: true,
          });
          if (inStair && inStair.type === 'stair-opening') continue;

          addRawCandidate(clusters, rawCounter, {
            category: isNearDoorOrArch(hit.point.x, hit.point.z, 0.9)
              ? 'D_THRESHOLD_ARCHITECTURAL_LEAK'
              : 'B_FLOOR_WALL_GAP',
            severity: 'critical',
            source: 'eye_level_rayfan',
            roomId: vp.roomId,
            x: hit.point.x,
            yRel: hitYRel,
            z: hit.point.z,
            rayOrigin: { x: vp.x, yRel: oy - floorY, z: vp.z },
            rayDir: { x: dx, y: dy, z: dz },
            exposureTarget: 'lower_building',
            observedGapYRel: hitYRel,
            message: `CEO view from ${vp.roomId} sees down to lower building (${hitYRel.toFixed(2)}m) at (${hit.point.x.toFixed(2)}, ${hit.point.z.toFixed(2)}) via ${hit.mesh.meshName}`,
          });
        }
      }
    }
  }

  // 6. Closed-Door Opacity & Jamb/Header/Threshold Seal Check
  for (const door of AUTHORITATIVE_DOORS) {
    if (door.pos3D.mode === 'removed') continue;
    if (door.collisionBehavior !== 'solid_when_closed') continue;
    if (door.pos3D.doorStyle === 'framed_glass') continue;

    const halfW = door.pos3D.width * 0.5 + 0.12;
    const isZWall = door.pos3D.axis === 'z';
    const dx = isZWall ? 1 : 0;
    const dz = isZWall ? 0 : 1;
    const maxDoorH = door.id === 'door_agent_know' || door.id === 'door_office_aiclub' ? 2.28 : 2.70;
    const doorHeights = [0.04, 0.15, 0.65, 1.35, 2.05, 2.38, 2.70].filter((h) => h <= maxDoorH);

    for (let u = -halfW; u <= halfW; u += 0.22) {
      for (const yRel of doorHeights) {
        const px = door.pos3D.x + (isZWall ? -0.75 : u);
        const pz = door.pos3D.z + (isZWall ? u : -0.75);
        const hit = index.raycastNearest(px, floorY + yRel, pz, dx, 0, dz, 1.5, {
          includeGlass: false,
          includeDoorLeaves: true,
          respectCulling: true,
        });
        if (!hit) {
          addRawCandidate(clusters, rawCounter, {
            category: 'D_THRESHOLD_ARCHITECTURAL_LEAK',
            severity: yRel <= 0.25 ? 'critical' : 'major',
            source: 'closed_door_opacity',
            roomId: door.roomA,
            x: door.pos3D.x + (isZWall ? 0 : u),
            yRel,
            z: door.pos3D.z + (isZWall ? u : 0),
            rayOrigin: { x: px, yRel, z: pz },
            rayDir: { x: dx, y: 0, z: dz },
            exposureTarget: 'adjacent_room',
            message: `Closed solid door ${door.id} leaks around leaf/frame/header at u=${u.toFixed(2)}, yRel=${yRel.toFixed(2)}`,
          });
        }
      }
    }
  }

  const defects = Array.from(clusters.values()).sort((a, b) => {
    const rank = { critical: 0, major: 1, minor: 2 };
    const rDiff = rank[a.severity] - rank[b.severity];
    if (rDiff !== 0) return rDiff;
    return b.clusterCount - a.clusterCount;
  });

  const byCategory: Record<DefectCategory, number> = {
    A_WALL_MISSING_FACE: 0,
    B_FLOOR_WALL_GAP: 0,
    C_CORNER_JUNCTION_SEAM: 0,
    D_THRESHOLD_ARCHITECTURAL_LEAK: 0,
    E_BACKFACE_CULL_OR_NORMAL_LEAK: 0,
    F_MISSING_STRUCTURAL_CLOSURE: 0,
  };
  const bySource: Record<ScanPassSource, number> = {
    exterior_perimeter: 0,
    floor_continuity: 0,
    room_boundary: 0,
    eye_level_rayfan: 0,
    closed_door_opacity: 0,
    buffer_geometry: 0,
  };
  const byRoom: Record<string, number> = {};
  let critical = 0;
  let major = 0;
  let minor = 0;

  for (const d of defects) {
    if (d.severity === 'critical') critical++;
    else if (d.severity === 'major') major++;
    else minor++;
    byCategory[d.category]++;
    bySource[d.source]++;
    byRoom[d.roomId] = (byRoom[d.roomId] ?? 0) + 1;
  }

  const roomIdsScanned = ROOM_ZONES.map((z) => z.id);
  return {
    timestampIso: new Date().toISOString(),
    scanComplete: true,
    floorY: Number(floorY.toFixed(4)),
    meshCount: index.meshCount,
    triangleCount: index.triangleCount,
    roomsScanned: roomIdsScanned.length,
    roomIdsScanned,
    exteriorSidesScanned: extSidesScanned,
    registeredOpenings: openingRegistry.getSummary(),
    geometryHealthIssues,
    defects,
    clusteredSummary: {
      totalRawLeaks: rawCounter.count,
      clusteredLeakGroups: defects.length,
      critical,
      major,
      minor,
      byCategory,
      bySource,
      byRoom,
    },
    passed: critical === 0 && major === 0,
  };
}
