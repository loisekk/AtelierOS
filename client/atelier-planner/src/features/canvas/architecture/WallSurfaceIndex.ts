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

export interface WallProxyPayload {
  triangles: number;
  vertices: number;
  posScale: number;
  indexType: 'u16' | 'u32';
  posI16Base64: string;
  idxBase64: string;
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Fast XZ spatial triangle index for non-architectural meshes of `buildingRoot`.
 * Replaces O(N) Three.js unindexed Raycaster traversals (~100ms/ray) with O(1)
 * 2D DDA cell lookups (<0.05ms/ray) for perimeter glazing and corridor artwork anchoring.
 */
export class WallSurfaceIndex {
  private readonly cellSize = 0.65;
  private readonly bins = new Map<string, TriData[]>();

  static fromPrecomputedProxy(proxy: WallProxyPayload, floorY: number): WallSurfaceIndex {
    const idx = new WallSurfaceIndex(null, floorY);
    const posBytes = decodeBase64Bytes(proxy.posI16Base64);
    const idxBytes = decodeBase64Bytes(proxy.idxBase64);
    const posI16 = new Int16Array(posBytes.buffer, posBytes.byteOffset, posBytes.byteLength / 2);
    const indices =
      proxy.indexType === 'u16'
        ? new Uint16Array(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength / 2)
        : new Uint32Array(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength / 4);
    const invScale = 1 / (proxy.posScale || 1000);
    const yMinBand = floorY + 0.1;
    const yMaxBand = floorY + 4.4;
    const triCount = Math.floor(indices.length / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3] * 3;
      const i1 = indices[t * 3 + 1] * 3;
      const i2 = indices[t * 3 + 2] * 3;
      idx.indexTriangle(
        posI16[i0] * invScale, posI16[i0 + 1] * invScale, posI16[i0 + 2] * invScale,
        posI16[i1] * invScale, posI16[i1 + 1] * invScale, posI16[i1 + 2] * invScale,
        posI16[i2] * invScale, posI16[i2 + 1] * invScale, posI16[i2 + 2] * invScale,
        yMinBand, yMaxBand,
      );
    }
    return idx;
  }

  constructor(buildingRoot: THREE.Object3D | null, floorY: number) {
    if (!buildingRoot) return;
    buildingRoot.updateMatrixWorld(true);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();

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
        this.indexTriangle(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, yMinBand, yMaxBand);
      }
    });
  }

  private indexTriangle(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    yMinBand: number, yMaxBand: number,
  ): void {
    const maxY = Math.max(ay, by, cy);
    const minY = Math.min(ay, by, cy);
    if (maxY < yMinBand || minY > yMaxBand) return;

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nxRaw = aby * acz - abz * acy;
    const nyRaw = abz * acx - abx * acz;
    const nzRaw = abx * acy - aby * acx;
    const len = Math.hypot(nxRaw, nyRaw, nzRaw);
    if (len < 1e-6) return;
    const ny = nyRaw / len;
    if (Math.abs(ny) > 0.72) return;

    const tri: TriData = {
      ax, ay, az,
      bx, by, bz,
      cx, cy, cz,
      nx: nxRaw / len, ny, nz: nzRaw / len,
    };

    const minC = Math.floor(Math.min(ax, bx, cx) / this.cellSize);
    const maxC = Math.floor(Math.max(ax, bx, cx) / this.cellSize);
    const minR = Math.floor(Math.min(az, bz, cz) / this.cellSize);
    const maxR = Math.floor(Math.max(az, bz, cz) / this.cellSize);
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

export interface MeshGeometryHealth {
  meshName: string;
  vertexCount: number;
  triangleCount: number;
  indexed: boolean;
  nonFiniteVertexCount: number;
  outOfRangeIndexCount: number;
  degenerateTriangleCount: number;
  missingNormals: boolean;
  invalidBounds: boolean;
  side: THREE.Side;
  role: 'glb' | 'addition' | 'glass' | 'door_leaf' | 'plinth_ground';
}

export interface IndexedMeshMeta {
  id: string;
  meshName: string;
  role: 'glb' | 'addition' | 'glass' | 'door_leaf' | 'plinth_ground';
  isGlass: boolean;
  isDoorLeaf: boolean;
  isAddition: boolean;
  isPlinthOrGround: boolean;
  side: THREE.Side;
}

export interface SpatialHit3D {
  dist: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  faceNormal: THREE.Vector3;
  frontFacing: boolean;
  mesh: IndexedMeshMeta;
}

export interface SpatialRayOptions {
  includeGlass?: boolean;
  includeDoorLeaves?: boolean;
  includePlinthOrGround?: boolean;
  /** Default true: single-sided triangles reject rays hitting their invisible back side. */
  respectCulling?: boolean;
  minT?: number;
}

interface FullTriData {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
  minY: number;
  maxY: number;
  meshIdx: number;
}

function classifyStructuralMesh(mesh: THREE.Mesh): IndexedMeshMeta | null {
  let curr: THREE.Object3D | null = mesh;
  let isAddition = false;
  let isDoorLeaf = false;
  let isPlinthOrGround = false;
  let glassByName = false;
  const chainNames: string[] = [];

  while (curr) {
    if (!curr.visible) return null;
    const ud = curr.userData as Record<string, unknown>;
    if (
      ud.ignoreArchitecturalAudit === true ||
      ud.isFurniture === true ||
      ud.isWorkstation === true ||
      ud.isAgent === true ||
      ud.isCharacter === true ||
      typeof ud.furnitureId === 'string'
    ) {
      return null;
    }
    const lower = (curr.name || '').toLowerCase();
    const isNamedDoor = typeof ud.doorId === 'string' || lower.startsWith('door_assembly_');
    if (
      !isNamedDoor &&
      (lower.includes('diagnostics') ||
        lower.includes('navoverlay') ||
        lower.includes('selectionring') ||
        lower.includes('fireegress') ||
        lower.startsWith('workstation_') ||
        lower.startsWith('agent_') ||
        lower.startsWith('ceo_player'))
    ) {
      return null;
    }
    if (ud.isArchitecturalAddition === true) isAddition = true;
    if (ud.isDoorLeaf === true || lower.includes('door_leaf') || lower === 'leaf') isDoorLeaf = true;
    if (ud.isPlinthOrGround === true || lower.includes('plinth') || lower === 'campus_ground') {
      isPlinthOrGround = true;
    }
    if (
      (lower.includes('glass') || lower.includes('pane') || lower.includes('glaze')) &&
      !lower.includes('frame') &&
      !lower.includes('mullion') &&
      !lower.includes('track') &&
      !lower.includes('seal') &&
      !lower.includes('handle')
    ) {
      glassByName = true;
    }
    if (curr.name) chainNames.push(curr.name);
    curr = curr.parent;
  }

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const anyVisibleMat = mats.some((m) => m && m.visible !== false);
  if (!anyVisibleMat) return null;

  let side: THREE.Side = THREE.FrontSide;
  let isGlassMat = false;
  for (const m of mats) {
    if (!m || m.visible === false) continue;
    if (m.side === THREE.DoubleSide) side = THREE.DoubleSide;
    else if (m.side === THREE.BackSide && side !== THREE.DoubleSide) side = THREE.BackSide;
    const physical = m as THREE.MeshPhysicalMaterial;
    if ((typeof physical.transmission === 'number' && physical.transmission > 0.1) || (m.transparent && m.opacity < 0.9)) {
      isGlassMat = true;
    }
  }

  const isGlass = isGlassMat || glassByName;
  const role: IndexedMeshMeta['role'] = isPlinthOrGround
    ? 'plinth_ground'
    : isDoorLeaf
      ? 'door_leaf'
      : isGlass
        ? 'glass'
        : isAddition
          ? 'addition'
          : 'glb';

  return {
    id: chainNames.slice().reverse().join('/') || mesh.uuid,
    meshName: mesh.name || '(unnamed_mesh)',
    role,
    isGlass,
    isDoorLeaf,
    isAddition,
    isPlinthOrGround,
    side,
  };
}

/**
 * Complete 3D spatial triangle index across GLB building + procedural additions + glazing.
 * Performs full 3D DDA raycasting with backface-culling awareness and BufferGeometry validation.
 */
export class ArchitecturalSpatialIndex {
  private readonly cellSize = 0.65;
  private readonly tris: FullTriData[] = [];
  private readonly bins = new Map<string, number[]>();
  private readonly meshMetas: IndexedMeshMeta[] = [];
  private readonly geometryHealthList: MeshGeometryHealth[] = [];
  public readonly buildingBounds = new THREE.Box3();
  private visitedEpoch = new Uint32Array(0);
  private epoch = 0;

  constructor(roots: readonly THREE.Object3D[]) {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const n = new THREE.Vector3();

    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const meta = classifyStructuralMesh(obj);
        if (!meta) return;

        const geom = obj.geometry as THREE.BufferGeometry | undefined;
        if (!geom) return;
        const pos = geom.getAttribute('position');
        if (!pos) return;

        const idxAttr = geom.getIndex();
        const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(pos.count / 3);
        const normalAttr = geom.getAttribute('normal');

        let nonFiniteVertexCount = 0;
        for (let vi = 0; vi < pos.count; vi++) {
          const px = pos.getX(vi);
          const py = pos.getY(vi);
          const pz = pos.getZ(vi);
          if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
            nonFiniteVertexCount++;
          }
        }

        let outOfRangeIndexCount = 0;
        if (idxAttr) {
          for (let ii = 0; ii < idxAttr.count; ii++) {
            const iv = idxAttr.getX(ii);
            if (iv < 0 || iv >= pos.count) outOfRangeIndexCount++;
          }
        }

        if (!geom.boundingBox) geom.computeBoundingBox();
        const bb = geom.boundingBox;
        const invalidBounds =
          !bb ||
          !Number.isFinite(bb.min.x) || !Number.isFinite(bb.min.y) || !Number.isFinite(bb.min.z) ||
          !Number.isFinite(bb.max.x) || !Number.isFinite(bb.max.y) || !Number.isFinite(bb.max.z);

        const meshIdx = this.meshMetas.length;
        this.meshMetas.push(meta);
        const wm = obj.matrixWorld;
        let degenerateTriangleCount = 0;

        for (let t = 0; t < triCount; t++) {
          const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
          const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
          if (i0 >= pos.count || i1 >= pos.count || i2 >= pos.count || i0 < 0 || i1 < 0 || i2 < 0) {
            continue;
          }

          a.fromBufferAttribute(pos, i0).applyMatrix4(wm);
          b.fromBufferAttribute(pos, i1).applyMatrix4(wm);
          c.fromBufferAttribute(pos, i2).applyMatrix4(wm);

          if (!Number.isFinite(a.x + a.y + a.z + b.x + b.y + b.z + c.x + c.y + c.z)) {
            continue;
          }

          ab.subVectors(b, a);
          ac.subVectors(c, a);
          n.crossVectors(ab, ac);
          const lenSq = n.lengthSq();
          if (lenSq < 1e-12) {
            degenerateTriangleCount++;
            continue;
          }
          n.divideScalar(Math.sqrt(lenSq));

          const minY = Math.min(a.y, b.y, c.y);
          const maxY = Math.max(a.y, b.y, c.y);

          if (!meta.isPlinthOrGround) {
            this.buildingBounds.expandByPoint(a);
            this.buildingBounds.expandByPoint(b);
            this.buildingBounds.expandByPoint(c);
          }

          const triIndex = this.tris.length;
          this.tris.push({
            ax: a.x, ay: a.y, az: a.z,
            bx: b.x, by: b.y, bz: b.z,
            cx: c.x, cy: c.y, cz: c.z,
            nx: n.x, ny: n.y, nz: n.z,
            minY, maxY,
            meshIdx,
          });

          const minGx = Math.floor(Math.min(a.x, b.x, c.x) / this.cellSize);
          const maxGx = Math.floor(Math.max(a.x, b.x, c.x) / this.cellSize);
          const minGz = Math.floor(Math.min(a.z, b.z, c.z) / this.cellSize);
          const maxGz = Math.floor(Math.max(a.z, b.z, c.z) / this.cellSize);
          for (let gx = minGx; gx <= maxGx; gx++) {
            for (let gz = minGz; gz <= maxGz; gz++) {
              const key = `${gx},${gz}`;
              let bucket = this.bins.get(key);
              if (!bucket) {
                bucket = [];
                this.bins.set(key, bucket);
              }
              bucket.push(triIndex);
            }
          }
        }

        this.geometryHealthList.push({
          meshName: meta.id,
          vertexCount: pos.count,
          triangleCount: triCount,
          indexed: Boolean(idxAttr),
          nonFiniteVertexCount,
          outOfRangeIndexCount,
          degenerateTriangleCount,
          missingNormals: !normalAttr,
          invalidBounds,
          side: meta.side,
          role: meta.role,
        });
      });
    }

    this.visitedEpoch = new Uint32Array(this.tris.length);
  }

  public get triangleCount(): number {
    return this.tris.length;
  }

  public get meshCount(): number {
    return this.meshMetas.length;
  }

  public get geometryHealth(): readonly MeshGeometryHealth[] {
    return this.geometryHealthList;
  }

  private isMeshIncluded(meshIdx: number, opts: SpatialRayOptions): boolean {
    const meta = this.meshMetas[meshIdx];
    if (meta.isGlass && !opts.includeGlass) return false;
    if (meta.isDoorLeaf && !opts.includeDoorLeaves) return false;
    if (meta.isPlinthOrGround && opts.includePlinthOrGround === false) return false;
    return true;
  }

  private testTriangle(
    triIdx: number,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    minT: number, maxT: number,
    respectCulling: boolean,
  ): { t: number; frontFacing: boolean } | null {
    const tri = this.tris[triIdx];
    const meta = this.meshMetas[tri.meshIdx];
    const dotN = tri.nx * dx + tri.ny * dy + tri.nz * dz;
    const frontFacing = dotN < 0;

    if (respectCulling && meta.side !== THREE.DoubleSide) {
      if (meta.side === THREE.FrontSide && dotN >= -1e-6) return null;
      if (meta.side === THREE.BackSide && dotN <= 1e-6) return null;
    }

    const e1x = tri.bx - tri.ax;
    const e1y = tri.by - tri.ay;
    const e1z = tri.bz - tri.az;
    const e2x = tri.cx - tri.ax;
    const e2y = tri.cy - tri.ay;
    const e2z = tri.cz - tri.az;

    const hx = dy * e2z - dz * e2y;
    const hy = dz * e2x - dx * e2z;
    const hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-8) return null;

    const f = 1.0 / det;
    const sx = ox - tri.ax;
    const sy = oy - tri.ay;
    const sz = oz - tri.az;
    const u = f * (sx * hx + sy * hy + sz * hz);
    if (u < -0.0002 || u > 1.0002) return null;

    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = f * (dx * qx + dy * qy + dz * qz);
    if (v < -0.0002 || u + v > 1.0004) return null;

    const t = f * (e2x * qx + e2y * qy + e2z * qz);
    if (t < minT || t > maxT) return null;
    return { t, frontFacing };
  }

  public raycastNearest(
    ox: number, oy: number, oz: number,
    dxIn: number, dyIn: number, dzIn: number,
    maxDist: number,
    opts: SpatialRayOptions = {},
  ): SpatialHit3D | null {
    const hits = this.raycastInternal(ox, oy, oz, dxIn, dyIn, dzIn, maxDist, opts, false);
    return hits.length > 0 ? hits[0] : null;
  }

  public raycastAll(
    ox: number, oy: number, oz: number,
    dxIn: number, dyIn: number, dzIn: number,
    maxDist: number,
    opts: SpatialRayOptions = {},
  ): SpatialHit3D[] {
    return this.raycastInternal(ox, oy, oz, dxIn, dyIn, dzIn, maxDist, opts, true);
  }

  /** Fast vertical downward column probe returning all hit Ys from highest to lowest. */
  public probeVerticalColumn(
    x: number,
    z: number,
    fromY: number,
    minY: number,
    opts: SpatialRayOptions = {},
  ): SpatialHit3D[] {
    if (fromY <= minY) return [];
    return this.raycastInternal(x, fromY, z, 0, -1, 0, fromY - minY, opts, true);
  }

  private raycastInternal(
    ox: number, oy: number, oz: number,
    dxIn: number, dyIn: number, dzIn: number,
    maxDist: number,
    opts: SpatialRayOptions,
    collectAll: boolean,
  ): SpatialHit3D[] {
    const dLen = Math.hypot(dxIn, dyIn, dzIn);
    if (dLen < 1e-8 || this.tris.length === 0) return [];
    const dx = dxIn / dLen;
    const dy = dyIn / dLen;
    const dz = dzIn / dLen;
    const minT = opts.minT ?? 0.015;
    const respectCulling = opts.respectCulling ?? true;

    this.epoch++;
    if (this.epoch >= 0xfffffff0) {
      this.visitedEpoch.fill(0);
      this.epoch = 1;
    }
    const ep = this.epoch;

    const results: Array<{ t: number; triIdx: number; frontFacing: boolean }> = [];
    let bestT = maxDist;
    let bestTriIdx = -1;
    let bestFrontFacing = true;

    const horizLen = Math.hypot(dx, dz);
    if (horizLen < 1e-5) {
      const gx = Math.floor(ox / this.cellSize);
      const gz = Math.floor(oz / this.cellSize);
      const bucket = this.bins.get(`${gx},${gz}`);
      if (bucket) {
        const yMinRay = Math.min(oy, oy + dy * maxDist) - 0.03;
        const yMaxRay = Math.max(oy, oy + dy * maxDist) + 0.03;
        for (let bi = 0; bi < bucket.length; bi++) {
          const triIdx = bucket[bi];
          if (this.visitedEpoch[triIdx] === ep) continue;
          const tri = this.tris[triIdx];
          if (tri.maxY < yMinRay || tri.minY > yMaxRay) continue;
          if (!this.isMeshIncluded(tri.meshIdx, opts)) continue;
          this.visitedEpoch[triIdx] = ep;
          const res = this.testTriangle(triIdx, ox, oy, oz, dx, dy, dz, minT, collectAll ? maxDist : bestT, respectCulling);
          if (!res) continue;
          if (collectAll) {
            results.push({ t: res.t, triIdx, frontFacing: res.frontFacing });
          } else if (res.t < bestT) {
            bestT = res.t;
            bestTriIdx = triIdx;
            bestFrontFacing = res.frontFacing;
          }
        }
      }
    } else {
      const steps = Math.ceil((maxDist * horizLen) / (this.cellSize * 0.45)) + 2;
      const stepD = maxDist / steps;
      // Bounding Y margin must cover any triangle inside the 3x3 neighboring cell footprint
      const yPad = Math.abs(dy) * ((this.cellSize * 2.5) / Math.max(0.15, horizLen)) + 0.65;
      let prevGx = Number.NaN;
      let prevGz = Number.NaN;

      for (let s = 0; s <= steps; s++) {
        const tApprox = Math.min(s * stepD, maxDist);
        if (!collectAll && bestTriIdx >= 0 && tApprox - stepD > bestT) break;

        const px = ox + dx * tApprox;
        const py = oy + dy * tApprox;
        const pz = oz + dz * tApprox;
        const cx = Math.floor(px / this.cellSize);
        const cz = Math.floor(pz / this.cellSize);
        if (cx === prevGx && cz === prevGz) continue;
        prevGx = cx;
        prevGz = cz;

        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          for (let gz = cz - 1; gz <= cz + 1; gz++) {
            const bucket = this.bins.get(`${gx},${gz}`);
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const triIdx = bucket[bi];
              if (this.visitedEpoch[triIdx] === ep) continue;
              const tri = this.tris[triIdx];
              if (tri.maxY < py - yPad || tri.minY > py + yPad) continue;
              if (!this.isMeshIncluded(tri.meshIdx, opts)) continue;
              this.visitedEpoch[triIdx] = ep;
              const res = this.testTriangle(
                triIdx,
                ox, oy, oz,
                dx, dy, dz,
                minT,
                collectAll ? maxDist : bestT,
                respectCulling,
              );
              if (!res) continue;
              if (collectAll) {
                results.push({ t: res.t, triIdx, frontFacing: res.frontFacing });
              } else if (res.t < bestT) {
                bestT = res.t;
                bestTriIdx = triIdx;
                bestFrontFacing = res.frontFacing;
              }
            }
          }
        }
      }
    }

    const toHit = (t: number, triIdx: number, frontFacing: boolean): SpatialHit3D => {
      const tri = this.tris[triIdx];
      const meta = this.meshMetas[tri.meshIdx];
      const dot = tri.nx * dx + tri.ny * dy + tri.nz * dz;
      const sign = dot > 0 ? -1 : 1;
      return {
        dist: t,
        point: new THREE.Vector3(ox + dx * t, oy + dy * t, oz + dz * t),
        normal: new THREE.Vector3(tri.nx * sign, tri.ny * sign, tri.nz * sign),
        faceNormal: new THREE.Vector3(tri.nx, tri.ny, tri.nz),
        frontFacing,
        mesh: meta,
      };
    };

    if (!collectAll) {
      return bestTriIdx >= 0 ? [toHit(bestT, bestTriIdx, bestFrontFacing)] : [];
    }

    results.sort((a, b) => a.t - b.t);
    return results.map((r) => toHit(r.t, r.triIdx, r.frontFacing));
  }
}
