import * as THREE from 'three';
import { ROOM_ZONES } from './SpatialConfig';
import { AUTHORITATIVE_DOORS, doorRegistry } from '../../simulation/doorGraph';
import { unifiedNav3D } from '../../simulation/unifiedNav';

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
