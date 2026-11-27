import * as THREE from 'three';

interface TriData {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
}

export interface HorizontalRayHit {
  dist: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

/**
 * Fast XZ spatial triangle index for non-architectural meshes of `buildingRoot`.
 * Replaces O(N) Three.js unindexed Raycaster traversals (~100ms/ray) with O(1)
 * 2D DDA cell lookups (<0.05ms/ray) for perimeter glazing and corridor artwork anchoring.
 */
export class WallSurfaceIndex {
  private readonly cellSize = 0.65;
  private readonly bins = new Map<string, TriData[]>();

  constructor(buildingRoot: THREE.Object3D, floorY: number) {
    buildingRoot.updateMatrixWorld(true);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const n = new THREE.Vector3();

    const yMinBand = floorY + 0.1;
    const yMaxBand = floorY + 4.4;

    buildingRoot.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh || obj.userData.isArchitecturalAddition) return;
      const mesh = obj as THREE.Mesh;
      const pos = mesh.geometry.getAttribute('position');
      if (!pos) return;
      const idx = mesh.geometry.getIndex();
      const mw = mesh.matrixWorld;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

        a.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0)).applyMatrix4(mw);
        b.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1)).applyMatrix4(mw);
        c.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2)).applyMatrix4(mw);

        const maxY = Math.max(a.y, b.y, c.y);
        const minY = Math.min(a.y, b.y, c.y);
        if (maxY < yMinBand || minY > yMaxBand) continue;

        ab.subVectors(b, a);
        ac.subVectors(c, a);
        n.crossVectors(ab, ac);
        const len = n.length();
        if (len < 1e-6) continue;
        n.divideScalar(len);
        // Skip purely horizontal floor/roof ceiling triangles
        if (Math.abs(n.y) > 0.72) continue;

        const tri: TriData = {
          ax: a.x, ay: a.y, az: a.z,
          bx: b.x, by: b.y, bz: b.z,
          cx: c.x, cy: c.y, cz: c.z,
          nx: n.x, ny: n.y, nz: n.z,
        };

        const minC = Math.floor(Math.min(a.x, b.x, c.x) / this.cellSize);
        const maxC = Math.floor(Math.max(a.x, b.x, c.x) / this.cellSize);
        const minR = Math.floor(Math.min(a.z, b.z, c.z) / this.cellSize);
        const maxR = Math.floor(Math.max(a.z, b.z, c.z) / this.cellSize);
        for (let cc = minC; cc <= maxC; cc++) {
          for (let rr = minR; rr <= maxR; rr++) {
            const key = `${cc},${rr}`;
            let bucket = this.bins.get(key);
            if (!bucket) {
              bucket = [];
              this.bins.set(key, bucket);
            }
            bucket.push(tri);
          }
        }
      }
    });
  }

  /** Cast a horizontal XZ ray at fixed Y (`oy`) up to `maxDist`, returning nearest hit. */
  raycastHorizontal(
    ox: number,
    oy: number,
    oz: number,
    dxRaw: number,
    dzRaw: number,
    maxDist = 14.0,
  ): HorizontalRayHit | null {
    const len = Math.hypot(dxRaw, dzRaw);
    if (len < 1e-6) return null;
    const dx = dxRaw / len;
    const dz = dzRaw / len;

    let bestT = maxDist;
    let bestTri = null as TriData | null;
    const seen = new Set<TriData>();

    const stepSample = this.cellSize * 0.65;
    let prevKey = '';
    for (let s = 0; s <= maxDist; s += stepSample) {
      const cx = Math.floor((ox + dx * s) / this.cellSize);
      const cz = Math.floor((oz + dz * s) / this.cellSize);
      for (let oxCell = -1; oxCell <= 1; oxCell++) {
        for (let ozCell = -1; ozCell <= 1; ozCell++) {
          const key = `${cx + oxCell},${cz + ozCell}`;
          if (oxCell === 0 && ozCell === 0) {
            if (key === prevKey) continue;
            prevKey = key;
          }
          const bucket = this.bins.get(key);
          if (!bucket) continue;

          for (const tri of bucket) {
            if (seen.has(tri)) continue;
            seen.add(tri);

            // Fast Y-band reject before Möller–Trumbore
            if (
              (tri.ay < oy && tri.by < oy && tri.cy < oy) ||
              (tri.ay > oy && tri.by > oy && tri.cy > oy)
            ) {
              continue;
            }

            const e1x = tri.bx - tri.ax;
            const e1y = tri.by - tri.ay;
            const e1z = tri.bz - tri.az;
            const e2x = tri.cx - tri.ax;
            const e2y = tri.cy - tri.ay;
            const e2z = tri.cz - tri.az;

            // h = dir x e2 (dir.y === 0)
            const hx = -dz * e2y;
            const hy = dz * e2x - dx * e2z;
            const hz = dx * e2y;
            const a = e1x * hx + e1y * hy + e1z * hz;
            if (Math.abs(a) < 1e-7) continue;

            const f = 1 / a;
            const sx = ox - tri.ax;
            const sy = oy - tri.ay;
            const sz = oz - tri.az;
            const u = f * (sx * hx + sy * hy + sz * hz);
            if (u < -0.0001 || u > 1.0001) continue;

            const qx = sy * e1z - sz * e1y;
            const qy = sz * e1x - sx * e1z;
            const qz = sx * e1y - sy * e1x;
            const v = f * (dx * qx + dz * qz);
            if (v < -0.0001 || u + v > 1.0002) continue;

            const t = f * (e2x * qx + e2y * qy + e2z * qz);
            if (t > 0.01 && t < bestT) {
              bestT = t;
              bestTri = tri;
            }
          }
        }
      }
      if (bestTri && s > bestT + this.cellSize) break;
    }

    const hit = bestTri;
    if (!hit) return null;
    // Flip normal so it points back toward ray origin (double-sided GLB support)
    const dot = hit.nx * dx + hit.nz * dz;
    const sign = dot > 0 ? -1 : 1;
    return {
      dist: bestT,
      point: new THREE.Vector3(ox + dx * bestT, oy, oz + dz * bestT),
      normal: new THREE.Vector3(hit.nx * sign, hit.ny * sign, hit.nz * sign).normalize(),
    };
  }
}
