import * as THREE from 'three';
import { AUTHORITATIVE_DOORS, doorRegistry } from '../../simulation/doorGraph';
import type { CarveVolume3D, DoorSpec } from '../../simulation/types';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import { glassLibrary } from '../materials/GlassPresets';
import { getPBRTextures } from './PBRTextures';
import { BRAIN_ANCHOR } from './SpatialConfig';
import {
  addAnnularFloorSeal,
  addBaseboardRunSeal,
  addFloorSlabSeal,
  addFoundationSkirtSeal,
  addPolygonFloorSlabSeal,
  addGlassFrameJunctionSeal,
  addPillarBasePlinthSeal,
  addWallSectionWithWainscotSeal,
  getArchitecturalSealMaterials,
} from './ArchitecturalSeals';

interface PolyVertex {
  pos: [number, number, number];
  norm?: [number, number, number];
  uv?: [number, number];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVertex(a: PolyVertex, b: PolyVertex, t: number): PolyVertex {
  const out: PolyVertex = {
    pos: [lerp(a.pos[0], b.pos[0], t), lerp(a.pos[1], b.pos[1], t), lerp(a.pos[2], b.pos[2], t)],
  };
  if (a.norm && b.norm) {
    const nx = lerp(a.norm[0], b.norm[0], t);
    const ny = lerp(a.norm[1], b.norm[1], t);
    const nz = lerp(a.norm[2], b.norm[2], t);
    const len = Math.hypot(nx, ny, nz) || 1;
    out.norm = [nx / len, ny / len, nz / len];
  }
  if (a.uv && b.uv) {
    out.uv = [lerp(a.uv[0], b.uv[0], t), lerp(a.uv[1], b.uv[1], t)];
  }
  return out;
}

/**
 * Split a convex polygon across plane `coord[axis] = val`.
 * Returns `[belowOrEqual, aboveOrEqual]`.
 */
function splitPolygonByPlane(
  poly: PolyVertex[],
  axis: 0 | 1 | 2,
  val: number,
): [PolyVertex[], PolyVertex[]] {
  if (poly.length < 3) return [[], []];
  const below: PolyVertex[] = [];
  const above: PolyVertex[] = [];
  const EPS = 1e-5;

  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const nxt = poly[(i + 1) % poly.length];
    const dc = cur.pos[axis] - val;
    const dn = nxt.pos[axis] - val;
    const curInBelow = dc <= EPS;
    const curInAbove = dc >= -EPS;
    const nxtInBelow = dn <= EPS;
    const nxtInAbove = dn >= -EPS;

    if (curInBelow) below.push(cur);
    if (curInAbove) above.push(cur);

    if ((dc < -EPS && dn > EPS) || (dc > EPS && dn < -EPS)) {
      const t = (val - cur.pos[axis]) / (nxt.pos[axis] - cur.pos[axis]);
      const mid = lerpVertex(cur, nxt, t);
      below.push(mid);
      above.push(mid);
    } else if (Math.abs(dc) <= EPS && !nxtInBelow) {
      // boundary stays valid
    } else if (Math.abs(dc) <= EPS && !nxtInAbove) {
      // boundary stays valid
    }
  }

  return [below.length >= 3 ? below : [], above.length >= 3 ? above : []];
}

/**
 * Subtract an axis-aligned world-space box from a convex polygon,
 * returning 0..N kept convex polygons completely outside `box`.
 */
function subtractBoxFromPolygon(poly: PolyVertex[], box: CarveVolume3D): PolyVertex[][] {
  // Quick AABB reject
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of poly) {
    minX = Math.min(minX, v.pos[0]);
    maxX = Math.max(maxX, v.pos[0]);
    minY = Math.min(minY, v.pos[1]);
    maxY = Math.max(maxY, v.pos[1]);
    minZ = Math.min(minZ, v.pos[2]);
    maxZ = Math.max(maxZ, v.pos[2]);
  }
  if (
    maxX <= box.minX ||
    minX >= box.maxX ||
    maxY <= box.minYRel ||
    minY >= box.maxYRel ||
    maxZ <= box.minZ ||
    minZ >= box.maxZ
  ) {
    return [poly];
  }

  const kept: PolyVertex[][] = [];
  let rem: PolyVertex[] = poly;

  const cut = (axis: 0 | 1 | 2, bound: number, keepSide: 'below' | 'above') => {
    if (rem.length < 3) return;
    const [b, a] = splitPolygonByPlane(rem, axis, bound);
    if (keepSide === 'below') {
      if (b.length >= 3) kept.push(b);
      rem = a;
    } else {
      if (a.length >= 3) kept.push(a);
      rem = b;
    }
  };

  cut(0, box.minX, 'below');
  cut(0, box.maxX, 'above');
  cut(1, box.minYRel, 'below');
  cut(1, box.maxYRel, 'above');
  cut(2, box.minZ, 'below');
  cut(2, box.maxZ, 'above');
  // Whatever remains in `rem` is strictly inside `box` -> discarded cleanly.
  return kept;
}

function carveMeshGeometry(
  mesh: THREE.Mesh,
  worldCarveBoxes: CarveVolume3D[],
): number {
  const geom = mesh.geometry as THREE.BufferGeometry;
  const posAttr = geom.getAttribute('position');
  if (!posAttr || worldCarveBoxes.length === 0) return 0;

  mesh.updateWorldMatrix(true, false);
  const mw = mesh.matrixWorld;
  const me = mw.elements;
  const affine = me[3] === 0 && me[7] === 0 && me[11] === 0 && me[15] === 1;
  const mwInv = mw.clone().invert();
  const normMatWorld = new THREE.Matrix3().getNormalMatrix(mw);
  const normMatLocal = new THREE.Matrix3().getNormalMatrix(mwInv);

  const normAttr = geom.getAttribute('normal');
  const uvAttr = geom.getAttribute('uv');
  const idx = geom.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount === 0) return 0;

  let unionMinX = Infinity, unionMaxX = -Infinity;
  let unionMinY = Infinity, unionMaxY = -Infinity;
  let unionMinZ = Infinity, unionMaxZ = -Infinity;
  for (const box of worldCarveBoxes) {
    if (box.minX < unionMinX) unionMinX = box.minX;
    if (box.maxX > unionMaxX) unionMaxX = box.maxX;
    if (box.minYRel < unionMinY) unionMinY = box.minYRel;
    if (box.maxYRel > unionMaxY) unionMaxY = box.maxYRel;
    if (box.minZ < unionMinZ) unionMinZ = box.minZ;
    if (box.maxZ > unionMaxZ) unionMaxZ = box.maxZ;
  }

  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  // Keep untouched triangles indexed instead of de-indexing the entire mesh (~1.88M tris).
  const keptIndices = new Uint32Array(triCount * 3);
  let keptCount = 0;

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  let carvedCount = 0;

  const readVertWorld = (vi: number): PolyVertex => {
    vTmp.set(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi)).applyMatrix4(mw);
    const pv: PolyVertex = { pos: [vTmp.x, vTmp.y, vTmp.z] };
    if (normAttr) {
      nTmp.set(normAttr.getX(vi), normAttr.getY(vi), normAttr.getZ(vi)).applyMatrix3(normMatWorld).normalize();
      pv.norm = [nTmp.x, nTmp.y, nTmp.z];
    }
    if (uvAttr) {
      pv.uv = [uvAttr.getX(vi), uvAttr.getY(vi)];
    }
    return pv;
  };

  const emitVertexLocal = (pv: PolyVertex) => {
    vTmp.set(pv.pos[0], pv.pos[1], pv.pos[2]).applyMatrix4(mwInv);
    outPos.push(vTmp.x, vTmp.y, vTmp.z);
    if (normAttr) {
      if (pv.norm) {
        nTmp.set(pv.norm[0], pv.norm[1], pv.norm[2]).applyMatrix3(normMatLocal).normalize();
        outNorm.push(nTmp.x, nTmp.y, nTmp.z);
      } else {
        outNorm.push(0, 1, 0);
      }
    }
    if (uvAttr) {
      outUv.push(pv.uv?.[0] ?? 0, pv.uv?.[1] ?? 0);
    }
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    let ax: number, ay: number, az: number;
    let bx: number, by: number, bz: number;
    let cx: number, cy: number, cz: number;

    if (affine) {
      const x0 = posAttr.getX(i0), y0 = posAttr.getY(i0), z0 = posAttr.getZ(i0);
      const x1 = posAttr.getX(i1), y1 = posAttr.getY(i1), z1 = posAttr.getZ(i1);
      const x2 = posAttr.getX(i2), y2 = posAttr.getY(i2), z2 = posAttr.getZ(i2);
      ax = me[0] * x0 + me[4] * y0 + me[8] * z0 + me[12];
      ay = me[1] * x0 + me[5] * y0 + me[9] * z0 + me[13];
      az = me[2] * x0 + me[6] * y0 + me[10] * z0 + me[14];
      bx = me[0] * x1 + me[4] * y1 + me[8] * z1 + me[12];
      by = me[1] * x1 + me[5] * y1 + me[9] * z1 + me[13];
      bz = me[2] * x1 + me[6] * y1 + me[10] * z1 + me[14];
      cx = me[0] * x2 + me[4] * y2 + me[8] * z2 + me[12];
      cy = me[1] * x2 + me[5] * y2 + me[9] * z2 + me[13];
      cz = me[2] * x2 + me[6] * y2 + me[10] * z2 + me[14];
    } else {
      vTmp.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)).applyMatrix4(mw);
      ax = vTmp.x; ay = vTmp.y; az = vTmp.z;
      vTmp.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1)).applyMatrix4(mw);
      bx = vTmp.x; by = vTmp.y; bz = vTmp.z;
      vTmp.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2)).applyMatrix4(mw);
      cx = vTmp.x; cy = vTmp.y; cz = vTmp.z;
    }

    const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    const minY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    const maxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
    const minZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    const maxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);

    let overlapsAny = false;
    if (
      maxX > unionMinX && minX < unionMaxX &&
      maxY > unionMinY && minY < unionMaxY &&
      maxZ > unionMinZ && minZ < unionMaxZ
    ) {
      for (let bIdx = 0; bIdx < worldCarveBoxes.length; bIdx++) {
        const box = worldCarveBoxes[bIdx];
        if (
          maxX > box.minX && minX < box.maxX &&
          maxY > box.minYRel && minY < box.maxYRel &&
          maxZ > box.minZ && minZ < box.maxZ
        ) {
          overlapsAny = true;
          break;
        }
      }
    }

    if (!overlapsAny) {
      keptIndices[keptCount++] = i0;
      keptIndices[keptCount++] = i1;
      keptIndices[keptCount++] = i2;
      continue;
    }

    let polys: PolyVertex[][] = [[readVertWorld(i0), readVertWorld(i1), readVertWorld(i2)]];

    for (const box of worldCarveBoxes) {
      const nextPolys: PolyVertex[][] = [];
      let changed = false;
      for (const p of polys) {
        const res = subtractBoxFromPolygon(p, box);
        if (res.length !== 1 || res[0] !== p) changed = true;
        nextPolys.push(...res);
      }
      if (changed) carvedCount++;
      polys = nextPolys;
      if (polys.length === 0) break;
    }

    for (const poly of polys) {
      for (let k = 1; k + 1 < poly.length; k++) {
        emitVertexLocal(poly[0]);
        emitVertexLocal(poly[k]);
        emitVertexLocal(poly[k + 1]);
      }
    }
  }

  if (carvedCount === 0 && keptCount === triCount * 3) {
    return 0;
  }

  const origVertCount = posAttr.count;
  const extraVertCount = Math.floor(outPos.length / 3);
  const totalVertCount = origVertCount + extraVertCount;

  const finalPos = new Float32Array(totalVertCount * 3);
  for (let i = 0; i < origVertCount; i++) {
    const o = i * 3;
    finalPos[o] = posAttr.getX(i);
    finalPos[o + 1] = posAttr.getY(i);
    finalPos[o + 2] = posAttr.getZ(i);
  }
  finalPos.set(outPos, origVertCount * 3);

  const nextGeom = new THREE.BufferGeometry();
  nextGeom.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));

  if (normAttr && outNorm.length === outPos.length) {
    const finalNorm = new Float32Array(totalVertCount * 3);
    for (let i = 0; i < origVertCount; i++) {
      const o = i * 3;
      finalNorm[o] = normAttr.getX(i);
      finalNorm[o + 1] = normAttr.getY(i);
      finalNorm[o + 2] = normAttr.getZ(i);
    }
    finalNorm.set(outNorm, origVertCount * 3);
    nextGeom.setAttribute('normal', new THREE.BufferAttribute(finalNorm, 3));
  } else {
    nextGeom.computeVertexNormals();
  }

  if (uvAttr) {
    const finalUv = new Float32Array(totalVertCount * 2);
    for (let i = 0; i < origVertCount; i++) {
      const o = i * 2;
      finalUv[o] = uvAttr.getX(i);
      finalUv[o + 1] = uvAttr.getY(i);
    }
    if (outUv.length === extraVertCount * 2) {
      finalUv.set(outUv, origVertCount * 2);
    }
    nextGeom.setAttribute('uv', new THREE.BufferAttribute(finalUv, 2));
  }

  const totalIdxCount = keptCount + extraVertCount;
  const finalIdx = totalVertCount <= 65535
    ? new Uint16Array(totalIdxCount)
    : new Uint32Array(totalIdxCount);
  finalIdx.set(keptIndices.subarray(0, keptCount), 0);
  for (let i = 0; i < extraVertCount; i++) {
    finalIdx[keptCount + i] = origVertCount + i;
  }
  nextGeom.setIndex(new THREE.BufferAttribute(finalIdx, 1));
  nextGeom.computeBoundingBox();
  nextGeom.computeBoundingSphere();

  geom.dispose();
  mesh.geometry = nextGeom;
  return carvedCount;
}

export const GLASS_PARTITION_NAV_SEGMENTS: ReadonlyArray<{ ax: number; az: number; bx: number; bz: number }> = [
  { ax: -9.65, az: 6.35, bx: -9.65, bz: 10.47 },
  { ax: -9.65, az: 12.33, bx: -9.65, bz: 17.05 },
  { ax: -9.65, az: -17.75, bx: -9.65, bz: -12.93 },
  { ax: -9.65, az: -11.07, bx: -9.65, bz: -7.15 },
];

/**
 * Shoots rays down from above open-top interior rooms to locate the main floor slab.
 */
export function detectFloorHeight(model: THREE.Object3D): number {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const meshes: THREE.Mesh[] = [];
  model.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh);
  });

  const probeOffsets: Array<[number, number]> = [
    [0, 0],
    [7.5, 0],
    [-5.5, 11.5],
    [-5.5, -11.5],
    [8.0, 11.5],
    [8.0, -11.5],
    [16.5, 0],
  ];

  const samples: number[] = [];
  const down = new THREE.Vector3(0, -1, 0);
  const worldNormal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  const minValidFloorY = box.min.y + size.y * 0.35;
  const maxValidFloorY = box.min.y + size.y * 0.72;

  for (const [ox, oz] of probeOffsets) {
    const rayPos = new THREE.Vector3(center.x + ox, box.max.y + 10, center.z + oz);
    const raycaster = new THREE.Raycaster(rayPos, down);
    const intersects = raycaster.intersectObjects(meshes, false);

    for (const hit of intersects) {
      if (!hit.face) continue;
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      worldNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
      if (worldNormal.y > 0.75 && hit.point.y >= minValidFloorY && hit.point.y <= maxValidFloorY) {
        samples.push(hit.point.y);
        break;
      }
    }
  }

  if (samples.length > 0) {
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)];
  }
  return box.min.y + size.y * 0.547;
}

/**
 * Carve permanent 3D doorway openings & spine/reception slab reliefs in place.
 */
export function carveDoorwaysInPlace(
  buildingGroup: THREE.Object3D,
  floorY: number,
  doors: readonly DoorSpec[] = AUTHORITATIVE_DOORS,
): number {
  const worldCarveBoxes: CarveVolume3D[] = [];
  for (const d of doors) {
    if (d.pos3D.mode === 'carved_door' && d.pos3D.carveBoxes) {
      for (const b of d.pos3D.carveBoxes) {
        worldCarveBoxes.push({
          minX: b.minX,
          maxX: b.maxX,
          minZ: b.minZ,
          maxZ: b.maxZ,
          minYRel: floorY + b.minYRel,
          maxYRel: floorY + b.maxYRel,
        });
      }
    }
  }

  // Unobstructed internal wing archways in NE (AI Club) & SE (Knowledge Hub) across X=11.0 divider
  worldCarveBoxes.push(
    { minX: 10.3, maxX: 11.75, minZ: -13.1, maxZ: -10.9, minYRel: floorY + 0.04, maxYRel: floorY + 2.38 },
    { minX: 10.3, maxX: 11.75, minZ: 8.30, maxZ: 10.50, minYRel: floorY + 0.04, maxYRel: floorY + 2.38 },
  );

  // Carve protruding 0.34m threshold floor curbs beneath Central Spine glass corridor openings & Spine East bevel tabs
  worldCarveBoxes.push(
    { minX: -3.28, maxX: -2.54, minZ: 10.26, maxZ: 12.54, minYRel: floorY + 0.03, maxYRel: floorY + 0.45 },
    { minX: -3.28, maxX: -2.54, minZ: -13.26, maxZ: -10.98, minYRel: floorY + 0.03, maxYRel: floorY + 0.45 },
    { minX: 1.08, maxX: 1.56, minZ: 4.12, maxZ: 4.35, minYRel: floorY + 0.03, maxYRel: floorY + 0.45 },
  );

  // Carve raised 0.34m floor steps & irregular chamfered corridor walls at North/South ends of Central Spine
  worldCarveBoxes.push(
    { minX: -2.84, maxX: 1.24, minZ: 15.72, maxZ: 17.45, minYRel: floorY + 0.03, maxYRel: floorY + 3.85 },
    { minX: -2.84, maxX: 1.24, minZ: -18.05, maxZ: -15.72, minYRel: floorY + 0.03, maxYRel: floorY + 3.85 },
  );

  // Completely remove unwanted curved raised floor steps & mound inside Reception
  worldCarveBoxes.push(
    { minX: 16.55, maxX: 22.45, minZ: -4.22, maxZ: 4.22, minYRel: floorY - 0.05, maxYRel: floorY + 4.8 },
    { minX: 20.55, maxX: 22.45, minZ: -5.45, maxZ: -4.22, minYRel: floorY - 0.05, maxYRel: floorY + 0.22 },
    { minX: 20.55, maxX: 22.45, minZ: 4.22, maxZ: 5.45, minYRel: floorY - 0.05, maxYRel: floorY + 0.22 },
  );

  buildingGroup.updateMatrixWorld(true);
  let carvedTriangles = 0;

  buildingGroup.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      if (mesh.userData.isArchitecturalAddition) return;
      carvedTriangles += carveMeshGeometry(mesh, worldCarveBoxes);
    }
  });
  return carvedTriangles;
}

/**
 * Extract chest-height wall slice segments (+ glazed partitions) for UnifiedNavGrid baking.
 */
export function extractNavWallSegments(
  buildingGroup: THREE.Object3D,
  floorY: number,
): Array<{ ax: number; az: number; bx: number; bz: number }> {
  const segments: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
  const sliceYs = [floorY + 0.42, floorY + 0.92, floorY + 1.38];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  buildingGroup.updateMatrixWorld(true);
  buildingGroup.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    if (mesh.userData.isArchitecturalAddition) return;
    const geom = mesh.geometry as THREE.BufferGeometry;
    const posAttr = geom.getAttribute('position');
    if (!posAttr) return;
    const idx = geom.getIndex();
    const mw = mesh.matrixWorld;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)).applyMatrix4(mw);
      b.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1)).applyMatrix4(mw);
      c.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2)).applyMatrix4(mw);

      const minY = Math.min(a.y, b.y, c.y);
      const maxY = Math.max(a.y, b.y, c.y);
      const verts = [a, b, c];

      for (const sliceY of sliceYs) {
        if (minY > sliceY || maxY < sliceY) continue;
        const pts: [number, number][] = [];
        for (let e = 0; e < 3; e++) {
          const p0 = verts[e];
          const p1 = verts[(e + 1) % 3];
          if ((p0.y <= sliceY && p1.y >= sliceY) || (p1.y <= sliceY && p0.y >= sliceY)) {
            const dy = p1.y - p0.y;
            if (Math.abs(dy) > 1e-5) {
              const frac = (sliceY - p0.y) / dy;
              pts.push([lerp(p0.x, p1.x, frac), lerp(p0.z, p1.z, frac)]);
            }
          }
        }
        if (pts.length >= 2) {
          segments.push({ ax: pts[0][0], az: pts[0][1], bx: pts[1][0], bz: pts[1][1] });
        }
      }
    }
  });

  segments.push(...GLASS_PARTITION_NAV_SEGMENTS);
  return segments;
}

/**
 * Carve architectural doorway openings, internal open archways, and remove unwanted
 * curved/raised floor steps in agent-build-v1.glb prior to material theming, then
 * slice post-carved chest-height wall geometry into UnifiedNavGrid.
 */
export function carveDoorwaysAndBakeWalls(
  buildingGroup: THREE.Object3D,
  floorY: number,
  doors: readonly DoorSpec[] = AUTHORITATIVE_DOORS,
): { carvedTriangles: number; wallSegments: number } {
  const carvedTriangles = carveDoorwaysInPlace(buildingGroup, floorY, doors);
  const segments = extractNavWallSegments(buildingGroup, floorY);
  unifiedNav3D.bakeWallMaskFromSegments(segments);
  return { carvedTriangles, wallSegments: segments.length };
}

function applyWorldPlanarBoxUVs(
  geom: THREE.BoxGeometry,
  originX: number,
  originY: number,
  originZ: number,
  scale: number,
): void {
  const pos = geom.getAttribute('position');
  const norm = geom.getAttribute('normal');
  const uv = geom.getAttribute('uv');
  if (!pos || !norm || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + originX;
    const wy = pos.getY(i) + originY;
    const wz = pos.getZ(i) + originZ;
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    if (ay >= ax && ay >= az) {
      uv.setXY(i, wx * scale, wz * scale);
    } else if (ax >= az) {
      uv.setXY(i, wz * scale, wy * scale);
    } else {
      uv.setXY(i, wx * scale, wy * scale);
    }
  }
  uv.needsUpdate = true;
}

interface DoorVisualHandle {
  doorId: string;
  group: THREE.Group;
  pivots: Array<{ pivot: THREE.Group; openAngleRad: number; currentAngleRad: number }>;
  hitBox: THREE.Mesh;
}

/**
 * Constructs:
 *   1) Clean, planar stone-tiled Reception floor slab & sandstone East portico piers
 *   2) 4-step Brain Rotunda stone/brass access stairs
 *   3) The 7 physical 3D room doors (1 room = 1 door, initialized CLOSED), driven smoothly
 *      by SharedDoorRegistry state transitions (`CLOSED -> OPENING -> OPEN -> CLOSING`).
 */
export class DoorMeshManager {
  readonly group = new THREE.Group();
  private readonly floorY: number;
  private handles = new Map<string, DoorVisualHandle>();
  private unsubscribe: (() => void) | null = null;

  constructor(floorY: number) {
    this.floorY = floorY;
    this.group.name = 'AtelierArchitecturalDoors';
    this.buildAll();
    this.unsubscribe = doorRegistry.subscribe((doorId, isOpen) => {
      this.onDoorStateChanged(doorId, isOpen);
    });
  }

  private buildAll(): void {
    const pbr = getPBRTextures();
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xe6dac4,
      roughness: 0.78,
      metalness: 0.04,
    });
    const timberFrameMat = new THREE.MeshStandardMaterial({
      color: 0x5c3d28,
      roughness: 0.52,
      metalness: 0.12,
    });
    const doorLeafMat = new THREE.MeshStandardMaterial({
      color: 0x734b30,
      roughness: 0.44,
      metalness: 0.14,
    });
    const glassPanelMat = new THREE.MeshStandardMaterial({
      color: 0xaad4ec,
      transparent: true,
      opacity: 0.38,
      roughness: 0.18,
      metalness: 0.25,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4a449,
      roughness: 0.28,
      metalness: 0.82,
    });
    const thresholdMat = new THREE.MeshStandardMaterial({
      color: 0xc2b29b,
      roughness: 0.65,
      metalness: 0.15,
    });

    // ── Reconstructed Planar Reception Floor & Portico Wing Piers ──
    const recFloorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.stonePath.map,
      normalMap: pbr.stonePath.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.stonePath.roughnessMap,
      roughness: 0.72,
      metalness: 0.02,
      envMapIntensity: 0.28,
    });
    const sandstoneMat = new THREE.MeshStandardMaterial({
      color: 0xfff3e4,
      map: pbr.sandstone.map,
      normalMap: pbr.sandstone.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.sandstone.roughnessMap,
      roughness: 0.88,
      envMapIntensity: 0.25,
    });
    const walnutWainscotMat = new THREE.MeshStandardMaterial({
      color: 0xdfc4ae,
      map: pbr.walnut.map,
      normalMap: pbr.walnut.normalMap,
      roughness: 0.68,
      envMapIntensity: 0.26,
    });
    const copingCapMat = new THREE.MeshStandardMaterial({
      color: 0xfff7ea,
      map: pbr.coping.map,
      normalMap: pbr.coping.normalMap,
      roughness: 0.80,
      envMapIntensity: 0.28,
    });
    const oakFloorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.oak.map,
      normalMap: pbr.oak.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.oak.roughnessMap,
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.30,
    });

    const archGroup = new THREE.Group();
    archGroup.userData.isArchitecturalAddition = true;
    archGroup.name = 'AtelierPlanarReceptionArchitecture';

    const addMasonrySegment = (
      target: THREE.Group,
      cx: number,
      cz: number,
      w: number,
      d: number,
      hTotal: number,
      wainscotH = 0.72,
    ): void => {
      const capH = 0.14;
      const bodyH = Math.max(0.2, hTotal - wainscotH - capH);
      if (wainscotH > 0.05) {
        const bGeo = new THREE.BoxGeometry(w, wainscotH, d);
        applyWorldPlanarBoxUVs(bGeo, cx, this.floorY + wainscotH * 0.5, cz, 0.17);
        const bMesh = new THREE.Mesh(bGeo, walnutWainscotMat);
        bMesh.position.set(cx, this.floorY + wainscotH * 0.5, cz);
        bMesh.castShadow = true;
        bMesh.receiveShadow = true;
        target.add(bMesh);
      }
      const wGeo = new THREE.BoxGeometry(Math.max(0.08, w - 0.02), bodyH, Math.max(0.08, d - 0.02));
      const bodyY = this.floorY + wainscotH + bodyH * 0.5;
      applyWorldPlanarBoxUVs(wGeo, cx, bodyY, cz, 0.17);
      const wMesh = new THREE.Mesh(wGeo, sandstoneMat);
      wMesh.position.set(cx, bodyY, cz);
      wMesh.castShadow = true;
      wMesh.receiveShadow = true;
      target.add(wMesh);

      const cGeo = new THREE.BoxGeometry(w + 0.08, capH, d + 0.08);
      const capY = this.floorY + hTotal - capH * 0.5;
      applyWorldPlanarBoxUVs(cGeo, cx, capY, cz, 0.22);
      const cMesh = new THREE.Mesh(cGeo, copingCapMat);
      cMesh.position.set(cx, capY, cz);
      cMesh.castShadow = true;
      cMesh.receiveShadow = true;
      target.add(cMesh);
    };

    // Flat planar stone floor slab seamlessly tiling across X=[16.15..22.35], Z=[-5.48..+5.48] at floorY
    const recSlabW = 6.2;
    const recSlabH = 0.42;
    const recSlabD = 10.96;
    const recSlabX = 16.15 + recSlabW / 2;
    const recSlabY = this.floorY - recSlabH / 2;
    const recSlabGeo = new THREE.BoxGeometry(recSlabW, recSlabH, recSlabD);
    applyWorldPlanarBoxUVs(recSlabGeo, recSlabX, recSlabY, 0, 0.30);
    const recFloorMesh = new THREE.Mesh(recSlabGeo, recFloorMat);
    recFloorMesh.name = 'rec_planar_stone_floor';
    recFloorMesh.position.set(recSlabX, recSlabY, 0);
    recFloorMesh.receiveShadow = true;
    archGroup.add(recFloorMesh);

    const sealMats = getArchitecturalSealMaterials();

    // Clean flanking sandstone/walnut East entrance piers framing wide 4.3m open front portico (|Z| in [2.18..4.25])
    // plus sealed outer corner returns (|Z| in [4.25..5.15]) & front apron curbs so zero gaps remain at Reception flanks
    for (const sideZ of [-1, 1] as const) {
      const pz = sideZ * 3.215;
      const pw = 0.64;
      const pd = 2.07;
      const px = 20.55;

      const baseGeo = new THREE.BoxGeometry(pw + 0.02, 0.72, pd + 0.02);
      applyWorldPlanarBoxUVs(baseGeo, px, this.floorY + 0.36, pz, 0.17);
      const baseMesh = new THREE.Mesh(baseGeo, walnutWainscotMat);
      baseMesh.position.set(px, this.floorY + 0.36, pz);
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      archGroup.add(baseMesh);

      const wallGeo = new THREE.BoxGeometry(pw, 2.02, pd);
      applyWorldPlanarBoxUVs(wallGeo, px, this.floorY + 1.73, pz, 0.17);
      const wallMesh = new THREE.Mesh(wallGeo, sandstoneMat);
      wallMesh.position.set(px, this.floorY + 1.73, pz);
      wallMesh.castShadow = true;
      wallMesh.receiveShadow = true;
      archGroup.add(wallMesh);

      const capGeo = new THREE.BoxGeometry(pw + 0.12, 0.16, pd + 0.08);
      applyWorldPlanarBoxUVs(capGeo, px, this.floorY + 2.82, pz, 0.22);
      const capMesh = new THREE.Mesh(capGeo, copingCapMat);
      capMesh.position.set(px, this.floorY + 2.82, pz);
      capMesh.castShadow = true;
      capMesh.receiveShadow = true;
      archGroup.add(capMesh);

      // Portico pier base plinth collar seating pier solidly into stone slab
      addPillarBasePlinthSeal(archGroup, sealMats, {
        id: `rec_portico_pier_${sideZ < 0 ? 'nw' : 'sw'}`,
        floorY: this.floorY,
        cx: px,
        cz: pz,
        width: pw + 0.10,
        depth: pd + 0.10,
        bottomYRel: -0.30,
        topYRel: 0.16,
      });

      // Corner return bridge connecting each Portico Pier (px=20.55, |Z|=4.25) cleanly into the GLB chamfer flank wall
      const rx = 20.42;
      const rz = sideZ * 4.78;
      const rw = 2.68;
      const rd = 1.18;
      const rBaseGeo = new THREE.BoxGeometry(rw, 0.72, rd);
      applyWorldPlanarBoxUVs(rBaseGeo, rx, this.floorY + 0.36, rz, 0.17);
      const rBase = new THREE.Mesh(rBaseGeo, walnutWainscotMat);
      rBase.position.set(rx, this.floorY + 0.36, rz);
      rBase.castShadow = true;
      rBase.receiveShadow = true;
      archGroup.add(rBase);

      const rWallGeo = new THREE.BoxGeometry(rw - 0.04, 2.02, rd - 0.04);
      applyWorldPlanarBoxUVs(rWallGeo, rx, this.floorY + 1.73, rz, 0.17);
      const rWall = new THREE.Mesh(rWallGeo, sandstoneMat);
      rWall.position.set(rx, this.floorY + 1.73, rz);
      rWall.castShadow = true;
      rWall.receiveShadow = true;
      archGroup.add(rWall);

      const rCapGeo = new THREE.BoxGeometry(rw + 0.08, 0.16, rd + 0.08);
      applyWorldPlanarBoxUVs(rCapGeo, rx, this.floorY + 2.82, rz, 0.22);
      const rCap = new THREE.Mesh(rCapGeo, copingCapMat);
      rCap.position.set(rx, this.floorY + 2.82, rz);
      rCap.castShadow = true;
      rCap.receiveShadow = true;
      archGroup.add(rCap);
    }

    // Flush outer Reception terrace perimeter curbs & foundation skirts along East apron & N/S flanks
    for (const sideZ of [-1, 1] as const) {
      const curbGeo = new THREE.BoxGeometry(2.15, 0.42, 1.48);
      applyWorldPlanarBoxUVs(curbGeo, 21.32, this.floorY - 0.21, sideZ * 4.78, 0.28);
      const curbMesh = new THREE.Mesh(curbGeo, recFloorMat);
      curbMesh.position.set(21.32, this.floorY - 0.21, sideZ * 4.78);
      curbMesh.receiveShadow = true;
      archGroup.add(curbMesh);

      // Corner & base seals between Reception West (X=16.39) and Meeting Room N/S walls.
      // NW aligns inside the thicker north GLB pier (Z=-4.98..-2.61), whereas SW stops flush
      // with the Meeting Room south wall & GLB SW pier (Z<=4.23) so South-East Hallway stays unobstructed.
      const isSwCorner = sideZ > 0;
      const seamBaseD = isSwCorner ? 0.84 : 1.58;
      const seamBaseZ = isSwCorner ? 3.81 : sideZ * 4.18;
      const seamBaseGeo = new THREE.BoxGeometry(1.06, 0.88, seamBaseD);
      applyWorldPlanarBoxUVs(seamBaseGeo, 16.40, this.floorY + 0.30, seamBaseZ, 0.17);
      const seamBase = new THREE.Mesh(seamBaseGeo, walnutWainscotMat);
      seamBase.position.set(16.40, this.floorY + 0.30, seamBaseZ);
      seamBase.castShadow = true;
      seamBase.receiveShadow = true;
      archGroup.add(seamBase);

      const seamWallD = isSwCorner ? 0.65 : 1.24;
      const seamWallZ = isSwCorner ? 3.885 : sideZ * 4.18;
      const seamWallGeo = new THREE.BoxGeometry(0.64, 2.02, seamWallD);
      applyWorldPlanarBoxUVs(seamWallGeo, 16.41, this.floorY + 1.73, seamWallZ, 0.17);
      const seamWall = new THREE.Mesh(seamWallGeo, sandstoneMat);
      seamWall.position.set(16.41, this.floorY + 1.73, seamWallZ);
      seamWall.castShadow = true;
      seamWall.receiveShadow = true;
      archGroup.add(seamWall);

      const seamCapD = isSwCorner ? 0.70 : 1.32;
      const seamCapZ = isSwCorner ? 3.87 : sideZ * 4.18;
      const seamCapGeo = new THREE.BoxGeometry(0.72, 0.16, seamCapD);
      applyWorldPlanarBoxUVs(seamCapGeo, 16.41, this.floorY + 2.82, seamCapZ, 0.22);
      const seamCap = new THREE.Mesh(seamCapGeo, copingCapMat);
      seamCap.position.set(16.41, this.floorY + 2.82, seamCapZ);
      seamCap.castShadow = true;
      seamCap.receiveShadow = true;
      archGroup.add(seamCap);

      addFloorSlabSeal(archGroup, sealMats, {
        id: `rec_hall_corner_subfloor_${sideZ < 0 ? 'nw' : 'sw'}`,
        floorY: this.floorY,
        minX: 15.45,
        maxX: 16.65,
        minZ: sideZ < 0 ? -5.65 : 3.70,
        maxZ: sideZ < 0 ? -3.70 : 5.65,
        yTopRel: -0.014,
        thickness: 0.44,
        material: 'stone_tile',
      });
    }

    // Reception terrace foundation skirt down to underlying masonry mass so outer edge never reveals open air underneath
    addFoundationSkirtSeal(archGroup, sealMats, {
      id: 'rec_east_terrace_skirt_north',
      bottomY: this.floorY - 6.6,
      topY: this.floorY - 0.02,
      minX: 21.85,
      maxX: 22.40,
      minZ: -5.50,
      maxZ: -1.85,
      material: 'sandstone',
    });
    addFoundationSkirtSeal(archGroup, sealMats, {
      id: 'rec_east_terrace_skirt_south',
      bottomY: this.floorY - 6.6,
      topY: this.floorY - 0.02,
      minX: 21.85,
      maxX: 22.40,
      minZ: 1.85,
      maxZ: 5.50,
      material: 'sandstone',
    });

    // ── Proportionate Architectural Switchback Entrance Terrace (X=22.15..26.75, Z=-1.90..+9.70) ──
    // Replaces the oversized 18m monolith with an airy open-stringer switchback stair + glass guardrails.
    {
      const deckX0 = 22.15;
      const deckX1 = 24.45;
      const midX0 = 22.25;
      const lowerX0 = 24.60;
      const outerX1 = 26.75;
      const midY = 6.08;
      const groundY = 0.03;

      const treadMat = recFloorMat;
      const columnMat = timberFrameMat;
      const railPostMat = glassLibrary.bronzeFrameMat;
      const railGlassMat = glassLibrary.getMaterial('clear');
      const slabT = 0.28;

      const addGuardSegment = (
        ax: number,
        az: number,
        ay: number,
        bx: number,
        bz: number,
        by: number,
        railH = 0.98,
      ) => {
        const dx = bx - ax;
        const dz = bz - az;
        const dy = by - ay;
        const planLen = Math.hypot(dx, dz);
        if (planLen < 0.2) return;
        const slopeLen = Math.hypot(planLen, dy);
        const angleY = Math.atan2(dx, dz);
        const pitchX = Math.atan2(-dy, planLen);
        const rg = new THREE.Group();
        rg.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
        rg.rotation.y = angleY;
        const postCount = Math.max(2, Math.round(planLen / 1.45) + 1);
        for (let i = 0; i < postCount; i++) {
          const frac = i / (postCount - 1) - 0.5;
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, railH, 0.055), railPostMat);
          post.position.set(0, frac * dy + railH * 0.5, frac * planLen);
          post.castShadow = true;
          rg.add(post);
        }
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.055, slopeLen + 0.06), railPostMat);
        topRail.position.set(0, railH, 0);
        topRail.rotation.x = pitchX;
        rg.add(topRail);
        const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.032, slopeLen), railPostMat);
        midRail.position.set(0, railH * 0.16, 0);
        midRail.rotation.x = pitchX;
        rg.add(midRail);
        const gPane = new THREE.Mesh(new THREE.BoxGeometry(0.02, railH - 0.20, slopeLen - 0.08), railGlassMat);
        gPane.position.set(0, railH * 0.54, 0);
        gPane.rotation.x = pitchX;
        glassLibrary.registerGlassMesh(gPane, 'clear');
        rg.add(gPane);
        archGroup.add(rg);
      };

      const addColumn = (cx: number, cz: number, topY: number) => {
        const h = topY - groundY;
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.32, h, 0.32), columnMat);
        col.position.set(cx, groundY + h * 0.5, cz);
        col.castShadow = true;
        col.receiveShadow = true;
        archGroup.add(col);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.42), sandstoneMat);
        cap.position.set(cx, groundY + 0.06, cz);
        archGroup.add(cap);
      };

      // 1. Upper Reception Balcony Deck (X=22.15..24.45, Z=-2.25..+2.25, Y=floorY)
      const deckW = deckX1 - deckX0;
      const deckGeo = new THREE.BoxGeometry(deckW, slabT, 4.5);
      applyWorldPlanarBoxUVs(deckGeo, (deckX0 + deckX1) * 0.5, this.floorY - slabT * 0.5, 0, 0.30);
      const deckMesh = new THREE.Mesh(deckGeo, treadMat);
      deckMesh.position.set((deckX0 + deckX1) * 0.5, this.floorY - slabT * 0.5, 0);
      deckMesh.castShadow = true;
      deckMesh.receiveShadow = true;
      archGroup.add(deckMesh);

      addColumn(deckX1 - 0.25, -2.02, this.floorY - slabT);
      addColumn(deckX1 - 0.25, 2.02, this.floorY - slabT);
      addGuardSegment(deckX0, -2.20, this.floorY, deckX1, -2.20, this.floorY);
      addGuardSegment(deckX1 - 0.04, -2.20, this.floorY, deckX1 - 0.04, 2.10, this.floorY);

      // 2. Upper Open-Stringer Flight (X=22.25..24.35, Z=+2.10 -> +7.60, floorY -> midY)
      const upperSteps = 12;
      const uRun = (7.60 - 2.10) / upperSteps;
      const uRise = (this.floorY - midY) / upperSteps;
      const uWidth = 2.10;
      const uCx = (midX0 + deckX1 - 0.10) * 0.5;
      for (let s = 0; s < upperSteps; s++) {
        const tz = 2.10 + (s + 0.5) * uRun;
        const ty = this.floorY - (s + 1) * uRise;
        const stepGeo = new THREE.BoxGeometry(uWidth, 0.14, uRun + 0.05);
        applyWorldPlanarBoxUVs(stepGeo, uCx, ty - 0.07, tz, 0.28);
        const stepMesh = new THREE.Mesh(stepGeo, treadMat);
        stepMesh.position.set(uCx, ty - 0.07, tz);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        archGroup.add(stepMesh);
      }
      // Twin slim stringer beams strictly beneath steps (+ continuous sloped glass-and-bronze guardrails)
      const uDiagLen = Math.hypot(7.60 - 2.10, this.floorY - midY);
      const uSlope = Math.atan2(this.floorY - midY, 7.60 - 2.10);
      for (const sx of [midX0 + 0.24, deckX1 - 0.30]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, uDiagLen), railPostMat);
        beam.position.set(sx, (this.floorY + midY) * 0.5 - 0.68, (2.10 + 7.60) * 0.5);
        beam.rotation.x = uSlope;
        beam.castShadow = true;
        archGroup.add(beam);
      }
      addGuardSegment(midX0 + 0.04, 2.10, this.floorY, midX0 + 0.04, 7.60, midY, 1.0);
      addGuardSegment(deckX1 - 0.04, 2.10, this.floorY, deckX1 - 0.04, 7.60, midY, 1.0);

      // 3. Mid-Terrace Overlook Landing (X=22.25..26.75, Z=+7.60..+9.70, Y=midY)
      const midW = outerX1 - midX0;
      const midD = 2.10;
      const midCx = (midX0 + outerX1) * 0.5;
      const midCz = 8.65;
      const midGeo = new THREE.BoxGeometry(midW, slabT, midD);
      applyWorldPlanarBoxUVs(midGeo, midCx, midY - slabT * 0.5, midCz, 0.30);
      const midMesh = new THREE.Mesh(midGeo, treadMat);
      midMesh.position.set(midCx, midY - slabT * 0.5, midCz);
      midMesh.castShadow = true;
      midMesh.receiveShadow = true;
      archGroup.add(midMesh);
      addColumn(midX0 + 0.25, 9.45, midY - slabT);
      addColumn(outerX1 - 0.25, 9.45, midY - slabT);
      addColumn(outerX1 - 0.25, 7.75, midY - slabT);
      addColumn(midX0 + 0.25, 7.75, midY - slabT);
      addGuardSegment(midX0 + 0.05, 9.65, midY, outerX1 - 0.05, 9.65, midY);
      addGuardSegment(midX0 + 0.05, 7.60, midY, midX0 + 0.05, 9.65, midY);
      addGuardSegment(outerX1 - 0.05, 7.60, midY, outerX1 - 0.05, 9.65, midY);

      // 4. Lower Open-Stringer Flight (X=24.60..26.75, Z=+7.60 -> -1.90, midY -> groundY)
      const lowerSteps = 16;
      const lRun = (7.60 - -1.90) / lowerSteps;
      const lRise = (midY - groundY) / lowerSteps;
      const lW = outerX1 - lowerX0;
      const lCx = (lowerX0 + outerX1) * 0.5;
      for (let s = 0; s < lowerSteps; s++) {
        const tz = 7.60 - (s + 0.5) * lRun;
        const ty = midY - (s + 1) * lRise;
        const stepGeo = new THREE.BoxGeometry(lW, 0.14, lRun + 0.05);
        applyWorldPlanarBoxUVs(stepGeo, lCx, ty - 0.07, tz, 0.28);
        const stepMesh = new THREE.Mesh(stepGeo, treadMat);
        stepMesh.position.set(lCx, ty - 0.07, tz);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        archGroup.add(stepMesh);
      }
      const lDiagLen = Math.hypot(9.50, midY - groundY);
      const lSlope = Math.atan2(midY - groundY, 9.50);
      for (const sx of [lowerX0 + 0.24, outerX1 - 0.24]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, lDiagLen), railPostMat);
        beam.position.set(sx, (midY + groundY) * 0.5 - 0.66, (7.60 + -1.90) * 0.5);
        beam.rotation.x = -lSlope;
        beam.castShadow = true;
        archGroup.add(beam);
      }
      addGuardSegment(outerX1 - 0.05, 7.60, midY, outerX1 - 0.05, -1.90, groundY, 0.98);
      addGuardSegment(lowerX0 + 0.05, 7.60, midY, lowerX0 + 0.05, 2.0, midY * 0.41, 0.98);

      // 5. East Courtyard Arrival Plaza Apron connecting Stair Foot (-1.90..-4.2) cleanly into main walkway
      const apronGeo = new THREE.BoxGeometry(4.4, 0.07, 6.4);
      applyWorldPlanarBoxUVs(apronGeo, 26.6, groundY - 0.005, -0.6, 0.30);
      const apronMesh = new THREE.Mesh(apronGeo, treadMat);
      apronMesh.position.set(26.6, groundY - 0.005, -0.6);
      apronMesh.receiveShadow = true;
      archGroup.add(apronMesh);
    }

    // ── Integrated Brain Core Entrance Vestibule, Sandstone Portal & Unburied Staircase ──
    const vestGroup = new THREE.Group();
    vestGroup.name = 'BrainCoreEntranceVestibule';
    vestGroup.userData.isArchitecturalAddition = true;

    // 1. Solid continuous vestibule base floor at floorY spanning door threshold (-2.02) to Dais edge (-5.55)
    const vestFloorGeo = new THREE.BoxGeometry(3.55, 0.22, 2.46);
    applyWorldPlanarBoxUVs(vestFloorGeo, -3.79, this.floorY - 0.11, -0.3, 0.30);
    const vestFloor = new THREE.Mesh(vestFloorGeo, recFloorMat);
    vestFloor.position.set(-3.79, this.floorY - 0.11, -0.3);
    vestFloor.receiveShadow = true;
    vestGroup.add(vestFloor);

    // 2. Left & Right finished vestibule walls: open-top stepped balustrade by the Brain Dais (-5.45..-2.95)
    // transitioning into full portal jamb walls around door_ch_brain (-2.95..-1.32)
    const stairCheekW = 2.54;
    const stairCheekX = -4.22;
    const portalCheekW = 1.66;
    const portalCheekX = -2.14;
    const cheekThick = 0.28;
    for (const sideZ of [-1, 1] as const) {
      const cz = -0.3 + sideZ * 1.18; // Z = -1.48 & +0.88 (flush outside 2.15m clear passage)
      // Stair-side terraced dwarf wall (h = 1.45m, open-top views down onto steps from Rotunda)
      const sBaseGeo = new THREE.BoxGeometry(stairCheekW, 0.74, cheekThick);
      applyWorldPlanarBoxUVs(sBaseGeo, stairCheekX, this.floorY + 0.37, cz, 0.17);
      const sBase = new THREE.Mesh(sBaseGeo, walnutWainscotMat);
      sBase.position.set(stairCheekX, this.floorY + 0.37, cz);
      sBase.castShadow = true;
      sBase.receiveShadow = true;
      vestGroup.add(sBase);

      const sWallGeo = new THREE.BoxGeometry(stairCheekW - 0.02, 0.96, cheekThick - 0.02);
      applyWorldPlanarBoxUVs(sWallGeo, stairCheekX, this.floorY + 1.22, cz, 0.17);
      const sWall = new THREE.Mesh(sWallGeo, sandstoneMat);
      sWall.position.set(stairCheekX, this.floorY + 1.22, cz);
      sWall.castShadow = true;
      sWall.receiveShadow = true;
      vestGroup.add(sWall);

      const sCapGeo = new THREE.BoxGeometry(stairCheekW + 0.06, 0.12, cheekThick + 0.06);
      applyWorldPlanarBoxUVs(sCapGeo, stairCheekX, this.floorY + 1.76, cz, 0.22);
      const sCap = new THREE.Mesh(sCapGeo, copingCapMat);
      sCap.position.set(stairCheekX, this.floorY + 1.76, cz);
      sCap.castShadow = true;
      vestGroup.add(sCap);

      // Doorway-side full-height jamb enclosure sealing Spine/Rotunda cut (-2.95..-1.32)
      const pBaseGeo = new THREE.BoxGeometry(portalCheekW, 0.74, cheekThick);
      applyWorldPlanarBoxUVs(pBaseGeo, portalCheekX, this.floorY + 0.37, cz, 0.17);
      const pBase = new THREE.Mesh(pBaseGeo, walnutWainscotMat);
      pBase.position.set(portalCheekX, this.floorY + 0.37, cz);
      pBase.castShadow = true;
      pBase.receiveShadow = true;
      vestGroup.add(pBase);

      const pWallGeo = new THREE.BoxGeometry(portalCheekW - 0.02, 2.02, cheekThick - 0.02);
      applyWorldPlanarBoxUVs(pWallGeo, portalCheekX, this.floorY + 1.75, cz, 0.17);
      const pWall = new THREE.Mesh(pWallGeo, sandstoneMat);
      pWall.position.set(portalCheekX, this.floorY + 1.75, cz);
      pWall.castShadow = true;
      pWall.receiveShadow = true;
      vestGroup.add(pWall);

      const pCapGeo = new THREE.BoxGeometry(portalCheekW + 0.08, 0.16, cheekThick + 0.08);
      applyWorldPlanarBoxUVs(pCapGeo, portalCheekX, this.floorY + 2.84, cz, 0.22);
      const pCap = new THREE.Mesh(pCapGeo, copingCapMat);
      pCap.position.set(portalCheekX, this.floorY + 2.84, cz);
      pCap.castShadow = true;
      vestGroup.add(pCap);
    }

    // 3. Rotunda-side sandstone entry piers (no ceiling canopy over stairs!) + overhead lintel over door_ch_brain only
    for (const sideZ of [-1, 1] as const) {
      const pz = -0.3 + sideZ * 1.15;
      const pilasterGeo = new THREE.BoxGeometry(0.38, 1.92, 0.34);
      applyWorldPlanarBoxUVs(pilasterGeo, -5.22, this.floorY + 0.96, pz, 0.17);
      const pilaster = new THREE.Mesh(pilasterGeo, sandstoneMat);
      pilaster.position.set(-5.22, this.floorY + 0.96, pz);
      pilaster.castShadow = true;
      pilaster.receiveShadow = true;
      vestGroup.add(pilaster);
    }
    const headerSpanGeo = new THREE.BoxGeometry(1.68, 0.44, 2.66);
    applyWorldPlanarBoxUVs(headerSpanGeo, portalCheekX, this.floorY + 2.68, -0.3, 0.20);
    const headerSpan = new THREE.Mesh(headerSpanGeo, sandstoneMat);
    headerSpan.position.set(portalCheekX, this.floorY + 2.68, -0.3);
    headerSpan.castShadow = true;
    headerSpan.receiveShadow = true;
    vestGroup.add(headerSpan);

    const headerCapGeo = new THREE.BoxGeometry(1.78, 0.14, 2.74);
    applyWorldPlanarBoxUVs(headerCapGeo, portalCheekX, this.floorY + 2.95, -0.3, 0.22);
    const headerCap = new THREE.Mesh(headerCapGeo, copingCapMat);
    headerCap.position.set(portalCheekX, this.floorY + 2.95, -0.3);
    vestGroup.add(headerCap);

    // 4. Clean 4-step stone staircase ascending from X=-3.05 (flat landing behind door at -2.05) to Dais X=-5.25
    const stairCount = 4;
    const stairStartX = -3.05;
    const stairEndX = -5.25;
    const totalRise = 0.73;
    const runPerStep = (stairStartX - stairEndX) / stairCount; // +0.55m
    for (let i = 0; i < stairCount; i++) {
      const stepH = (totalRise / stairCount) * (i + 1);
      const stepGeom = new THREE.BoxGeometry(runPerStep + 0.08, stepH, 2.08);
      applyWorldPlanarBoxUVs(stepGeom, stairStartX - runPerStep * (i + 0.5), this.floorY + stepH / 2, -0.3, 0.25);
      const stepMesh = new THREE.Mesh(stepGeom, stoneMat);
      stepMesh.position.set(stairStartX - runPerStep * (i + 0.5), this.floorY + stepH / 2, -0.3);
      stepMesh.castShadow = true;
      stepMesh.receiveShadow = true;
      vestGroup.add(stepMesh);

      const nosingGeom = new THREE.BoxGeometry(0.05, 0.03, 2.09);
      const nosing = new THREE.Mesh(nosingGeom, brassMat);
      nosing.position.set(stairStartX - runPerStep * i, this.floorY + stepH + 0.005, -0.3);
      vestGroup.add(nosing);
    }
    // Top dais threshold plate sealing X=-5.25..-5.55 cleanly at +0.73m
    const daisSillGeo = new THREE.BoxGeometry(0.36, 0.04, 2.12);
    const daisSill = new THREE.Mesh(daisSillGeo, thresholdMat);
    daisSill.position.set(-5.38, this.floorY + totalRise - 0.015, -0.3);
    daisSill.receiveShadow = true;
    vestGroup.add(daisSill);

    archGroup.add(vestGroup);

    // ── Clean Sandstone + Walnut Archway Casings for NE & SE Wing Dividers (seals open carve ends) ──
    for (const arch of [
      { x: 11.0, z: -12.0, w: 2.24, h: 2.42 },
      { x: 11.0, z: 9.40, w: 2.18, h: 2.42 },
    ]) {
      const ag = new THREE.Group();
      ag.name = `wing_archway_${arch.z < 0 ? 'ne' : 'se'}`;
      ag.position.set(arch.x, this.floorY, arch.z);
      ag.rotation.y = Math.PI / 2;
      const archDepth = 0.62;
      const jambT = 0.14;
      for (const side of [-1, 1] as const) {
        const jz = side * (arch.w * 0.5 - jambT * 0.5);
        const jBase = new THREE.Mesh(new THREE.BoxGeometry(jambT, 0.72, archDepth), walnutWainscotMat);
        jBase.position.set(jz, 0.36, 0);
        jBase.castShadow = true;
        jBase.receiveShadow = true;
        ag.add(jBase);
        const jTop = new THREE.Mesh(new THREE.BoxGeometry(jambT, arch.h - 0.72, archDepth), sandstoneMat);
        jTop.position.set(jz, 0.72 + (arch.h - 0.72) * 0.5, 0);
        jTop.castShadow = true;
        jTop.receiveShadow = true;
        ag.add(jTop);
      }
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(arch.w + 0.16, 0.24, archDepth + 0.04), sandstoneMat);
      lintel.position.set(0, arch.h + 0.10, 0);
      lintel.castShadow = true;
      ag.add(lintel);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(arch.w + 0.22, 0.12, archDepth + 0.10), copingCapMat);
      cap.position.set(0, arch.h + 0.26, 0);
      ag.add(cap);
      archGroup.add(ag);
    }

    // ── WP02 Clean 90-Degree Rectilinear Spine End Walls, Corner Pocket Seals & T-Junction Seals ──
    const corrGroup = new THREE.Group();
    corrGroup.name = 'AtelierRectilinearCorridors';
    corrGroup.userData.isArchitecturalAddition = true;

    // 1. Central Spine Mid-Junction 90-degree corner pocket seals (eliminates diagonal Rotunda cheek pockets)
    for (const signZ of [-1, 1] as const) {
      addMasonrySegment(corrGroup, -1.91, signZ * 5.40, 0.38, 3.38, 3.70);
      addMasonrySegment(corrGroup, -2.40, signZ * 6.96, 1.36, 0.38, 3.68);
      // Spine East Hallway crisp 90-degree jamb piers flanking NE & SE hallway portals
      addMasonrySegment(corrGroup, 1.35, signZ < 0 ? -6.96 : 6.30, 0.38, 0.44, 3.04);
      addMasonrySegment(corrGroup, 1.35, signZ < 0 ? -4.90 : 4.05, 0.38, 0.38, 3.02);
    }

    // 2. North & South Spine End planar oak floor slabs & crisp 90-degree rectangular end facades
    for (const endSpec of [
      { id: 'south', zWall: 16.65, zFloorMin: 15.72, zFloorMax: 17.24, subMin: 15.42, subMax: 15.92 },
      { id: 'north', zWall: -17.05, zFloorMin: -17.45, zFloorMax: -15.72, subMin: -15.92, subMax: -15.42 },
    ]) {
      const fDepth = endSpec.zFloorMax - endSpec.zFloorMin;
      const fCenterZ = (endSpec.zFloorMin + endSpec.zFloorMax) * 0.5;
      const fGeo = new THREE.BoxGeometry(4.92, 0.26, fDepth);
      applyWorldPlanarBoxUVs(fGeo, -0.78, this.floorY - 0.13, fCenterZ, 0.35);
      const fMesh = new THREE.Mesh(fGeo, oakFloorMat);
      fMesh.position.set(-0.78, this.floorY - 0.13, fCenterZ);
      fMesh.receiveShadow = true;
      corrGroup.add(fMesh);

      // Zero-Z-fighting overlapping subfloor collar bridging GLB Spine floor to carved end slab
      addFloorSlabSeal(corrGroup, sealMats, {
        id: `spine_${endSpec.id}_subfloor_seam`,
        floorY: this.floorY,
        minX: -3.28,
        maxX: 1.72,
        minZ: endSpec.subMin,
        maxZ: endSpec.subMax,
        yTopRel: -0.015,
        thickness: 0.30,
        material: 'oak',
      });

      // Left pier (X = -3.12..-1.66), Right jamb pier (X = 0.26..0.56), East return pier (X = 0.52..1.64)
      addMasonrySegment(corrGroup, -2.39, endSpec.zWall, 1.46, 0.42, 3.64);
      addMasonrySegment(corrGroup, 0.41, endSpec.zWall, 0.30, 0.42, 3.64);
      addMasonrySegment(corrGroup, 1.08, endSpec.zWall, 1.12, 0.42, 3.05);

      // Continuous corner return closure & baseboard skirt down below slab (fixes Spine N/S exposed corner slitting)
      addWallSectionWithWainscotSeal(corrGroup, sealMats, {
        id: `spine_${endSpec.id}_west_corner`,
        floorY: this.floorY,
        minX: -3.22,
        maxX: -2.68,
        minZ: endSpec.zWall - 0.45,
        maxZ: endSpec.zWall + 0.45,
        bottomYRel: -0.35,
        topYRel: 3.62,
        includeCoping: true,
      });
      addWallSectionWithWainscotSeal(corrGroup, sealMats, {
        id: `spine_${endSpec.id}_east_corner`,
        floorY: this.floorY,
        minX: 1.14,
        maxX: 1.66,
        minZ: endSpec.id === 'north' ? -17.30 : 15.60,
        maxZ: endSpec.id === 'north' ? -15.60 : 17.02,
        bottomYRel: -0.35,
        topYRel: 3.05,
        includeCoping: true,
      });

      // Window header lintel spanning X = -1.68..+0.28 above Y = 2.74m up to 3.64m
      const headH = 0.76;
      const hGeo = new THREE.BoxGeometry(1.98, headH, 0.36);
      applyWorldPlanarBoxUVs(hGeo, -0.70, this.floorY + 2.74 + headH * 0.5, endSpec.zWall, 0.17);
      const hMesh = new THREE.Mesh(hGeo, sandstoneMat);
      hMesh.position.set(-0.70, this.floorY + 2.74 + headH * 0.5, endSpec.zWall);
      hMesh.castShadow = true;
      corrGroup.add(hMesh);
      const hCap = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.14, 0.46), copingCapMat);
      hCap.position.set(-0.70, this.floorY + 3.57, endSpec.zWall);
      hCap.castShadow = true;
      corrGroup.add(hCap);
    }

    // 3. KH South (Z=+6.35) & AI Club North (Z=-7.05) T-junction corner seals + stepped portal surrounds around doors
    for (const wingZ of [6.35, -7.05] as const) {
      const nSign = wingZ > 0 ? 1 : -1;
      // Seal vertical wall slit between X=10.35 and X=11.82 plus return leg into X=11.0 divider
      addMasonrySegment(corrGroup, 11.08, wingZ, 1.46, 0.46, 3.05);
      addMasonrySegment(corrGroup, 11.00, wingZ + nSign * 0.58, 0.44, 1.18, 3.05);
      // Seal small SW/NW hallway-to-wing corner slit at X=1.78
      addMasonrySegment(corrGroup, 1.78, wingZ, 0.52, 0.46, 2.95);
      // Portal piers + coping lintel cleanly framing door_agent_know / door_office_aiclub (centered X=9.45) above low 1.84m cutaway wall
      addMasonrySegment(corrGroup, 8.48, wingZ, 0.28, 0.46, 2.34);
      addMasonrySegment(corrGroup, 10.42, wingZ, 0.28, 0.46, 2.34);
      const pLintel = new THREE.Mesh(new THREE.BoxGeometry(2.20, 0.16, 0.46), sandstoneMat);
      applyWorldPlanarBoxUVs(pLintel.geometry as THREE.BoxGeometry, 9.45, this.floorY + 2.18, wingZ, 0.17);
      pLintel.position.set(9.45, this.floorY + 2.18, wingZ);
      pLintel.castShadow = true;
      corrGroup.add(pLintel);
      const pCap = new THREE.Mesh(new THREE.BoxGeometry(2.30, 0.10, 0.52), copingCapMat);
      pCap.position.set(9.45, this.floorY + 2.30, wingZ);
      pCap.castShadow = true;
      corrGroup.add(pCap);
    }

    archGroup.add(corrGroup);

    // 4. Whole-building Phase H structural seals (Thresholds, Archways, Brain Rotunda Deck, Glass Channels, Wall Subfloor)
    this.buildPhaseHArchitecturalSeals(archGroup);

    this.group.add(archGroup);

    // Build all physical room doors (initialized strictly CLOSED), counting framed glass doors
    glassLibrary.resetMeshes();
    let glassDoors = 0;
    for (const d of doorRegistry.getPhysical3D()) {
      if (d.pos3D.doorStyle === 'framed_glass') glassDoors++;
      this.buildDoorAssembly(d, {
        timberFrameMat,
        doorLeafMat,
        glassPanelMat,
        brassMat,
        thresholdMat,
        oakFloorMat,
      });
    }
    glassLibrary.setCounts({ doors: glassDoors });
  }

  private buildGlassPartitionWing(
    dg: THREE.Group,
    door: DoorSpec,
    h: number,
  ): void {
    const spans: Array<[number, number]> =
      door.id === 'door_hw_agent'
        ? [
          [6.42, door.pos3D.z - door.pos3D.width * 0.5],
          [door.pos3D.z + door.pos3D.width * 0.5, 16.95],
        ]
        : [
          [-17.45, door.pos3D.z - door.pos3D.width * 0.5],
          [door.pos3D.z + door.pos3D.width * 0.5, -7.25],
        ];

    const bronze = glassLibrary.bronzeFrameMat;
    const mullion = glassLibrary.bronzeMullionMat;

    for (const [z0, z1] of spans) {
      const len = z1 - z0;
      if (len <= 0.25) continue;
      // In dg local space (rotation.y = +PI/2): worldZ = door.pos3D.z - localX  => localX = -(worldZ - door.pos3D.z)
      const zMid = (z0 + z1) * 0.5;
      const lxMid = -(zMid - door.pos3D.z);

      const baseTrack = new THREE.Mesh(new THREE.BoxGeometry(len, 0.055, 0.08), bronze);
      baseTrack.position.set(lxMid, 0.028, 0);
      dg.add(baseTrack);

      const topTrack = new THREE.Mesh(new THREE.BoxGeometry(len, 0.065, 0.085), bronze);
      topTrack.position.set(lxMid, h + 0.01, 0);
      dg.add(topTrack);

      const bayCount = Math.max(1, Math.round(len / 1.45));
      const bayW = len / bayCount;
      for (let i = 0; i <= bayCount; i++) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, h, 0.075), i === 0 || i === bayCount ? bronze : mullion);
        post.position.set(lxMid - len * 0.5 + i * bayW, h * 0.5, 0);
        post.castShadow = true;
        dg.add(post);
      }

      const glassMesh = new THREE.Mesh(
        new THREE.BoxGeometry(len - 0.04, h - 0.09, 0.022),
        glassLibrary.getMaterial('clear'),
      );
      glassMesh.position.set(lxMid, h * 0.5, 0);
      glassLibrary.registerGlassMesh(glassMesh, 'clear');
      dg.add(glassMesh);

      const safetyStrip = new THREE.Mesh(
        new THREE.BoxGeometry(len - 0.06, 0.075, 0.026),
        glassLibrary.getMaterial('frosted'),
      );
      safetyStrip.position.set(lxMid, 1.08, 0);
      glassLibrary.registerGlassMesh(safetyStrip, 'frosted');
      dg.add(safetyStrip);
    }
  }

  private buildDoorAssembly(
    door: DoorSpec,
    mats: {
      timberFrameMat: THREE.Material;
      doorLeafMat: THREE.Material;
      glassPanelMat: THREE.Material;
      brassMat: THREE.Material;
      thresholdMat: THREE.Material;
      oakFloorMat: THREE.Material;
    },
  ): void {
    const isGlassDoor = door.pos3D.doorStyle === 'framed_glass';
    const isGlbOpening = door.pos3D.mode === 'glb_opening';
    const frameMat = isGlassDoor ? glassLibrary.bronzeFrameMat : mats.timberFrameMat;

    const dg = new THREE.Group();
    dg.name = `door_assembly_${door.id}`;
    dg.userData.doorId = door.id;
    dg.userData.doorStyle = isGlassDoor ? 'framed_glass' : 'wood';
    dg.userData.isArchitecturalAddition = true;

    const w = door.pos3D.width;
    const h = door.pos3D.height;
    const totalOpeningH = isGlbOpening ? 3.58 : h;
    const yBase = this.floorY + (door.pos3D.yOffset ?? 0);
    dg.position.set(door.pos3D.x, yBase, door.pos3D.z);
    if (door.pos3D.axis === 'z') {
      dg.rotation.y = Math.PI / 2;
    }

    if (door.pos3D.mode === 'glass_partition_door') {
      this.buildGlassPartitionWing(dg, door, h);
    }

    // Flush oak threshold fill under carved glb_opening curbs (full curb carve depth so floor continues seamlessly)
    if (isGlbOpening) {
      const flushFloor = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.14, 0.98), mats.oakFloorMat);
      applyWorldPlanarBoxUVs(flushFloor.geometry, 0, -0.07, 0, 0.35);
      flushFloor.position.set(0, -0.07, 0);
      flushFloor.receiveShadow = true;
      dg.add(flushFloor);
    }

    // Threshold sill plate flush at base
    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.12, 0.026, door.pos3D.mode === 'glass_partition_door' ? 0.18 : 0.44),
      isGlassDoor ? glassLibrary.bronzeMullionMat : mats.thresholdMat,
    );
    sill.position.set(0, 0.013, 0);
    sill.receiveShadow = true;
    dg.add(sill);

    // Left & right jambs + top lintel header casing (extending up to GLB soffit on glb_opening doors)
    const jambT = isGlassDoor ? 0.08 : 0.11;
    const jambD =
      door.pos3D.mode === 'glass_partition_door'
        ? 0.11
        : isGlbOpening
          ? 0.42
          : 0.46;
    const leftJamb = new THREE.Mesh(new THREE.BoxGeometry(jambT, totalOpeningH, jambD), frameMat);
    leftJamb.position.set(-w / 2 + jambT / 2, totalOpeningH / 2, 0);
    leftJamb.castShadow = true;
    dg.add(leftJamb);

    const rightJamb = new THREE.Mesh(new THREE.BoxGeometry(jambT, totalOpeningH, jambD), frameMat);
    rightJamb.position.set(w / 2 - jambT / 2, totalOpeningH / 2, 0);
    rightJamb.castShadow = true;
    dg.add(rightJamb);

    const header = new THREE.Mesh(new THREE.BoxGeometry(w + (isGlassDoor ? 0.04 : 0.12), isGlassDoor ? 0.09 : 0.14, jambD + 0.02), frameMat);
    header.position.set(0, h + 0.025, 0);
    header.castShadow = true;
    dg.add(header);

    // Full-height glazed transom spanning door header -> GLB lintel soffit on full-height corridor openings
    if (isGlbOpening && totalOpeningH > h + 0.25) {
      const transomH = totalOpeningH - h - 0.08;
      const transomCenterY = h + 0.04 + transomH * 0.5;
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.08, jambD + 0.02), frameMat);
      topRail.position.set(0, totalOpeningH - 0.04, 0);
      dg.add(topRail);

      const centerMullion = new THREE.Mesh(new THREE.BoxGeometry(0.055, transomH, jambD * 0.45), glassLibrary.bronzeMullionMat);
      centerMullion.position.set(0, transomCenterY, 0);
      dg.add(centerMullion);

      const transomPane = new THREE.Mesh(
        new THREE.BoxGeometry(w - jambT * 2, transomH - 0.04, 0.026),
        glassLibrary.getMaterial('clear'),
      );
      transomPane.position.set(0, transomCenterY, 0);
      glassLibrary.registerGlassMesh(transomPane, 'clear');
      dg.add(transomPane);
    }

    const pivots: DoorVisualHandle['pivots'] = [];
    const clearW = w - jambT * 2;
    const leafH = h - 0.04;
    const swingSign = door.pos3D.swingSign ?? -1;

    const addFramedGlassLeaf = (targetPivot: THREE.Group, leafW: number, dirSign: 1 | -1) => {
      const center = dirSign * (leafW / 2);
      const stileW = 0.07;
      const railH = 0.085;
      // Bronze outer stile & rail perimeter
      for (const sx of [-1, 1] as const) {
        const stile = new THREE.Mesh(new THREE.BoxGeometry(stileW, leafH, 0.052), glassLibrary.bronzeFrameMat);
        stile.position.set(center + sx * (leafW * 0.5 - stileW * 0.5), leafH * 0.5, 0);
        stile.castShadow = true;
        targetPivot.add(stile);
      }
      for (const ry of [railH * 0.5, leafH - railH * 0.5]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(leafW - 0.01, railH, 0.052), glassLibrary.bronzeFrameMat);
        rail.position.set(center, ry, 0);
        targetPivot.add(rail);
      }
      // Mid transom bar + safety manifestation line (IOC visual reference aesthetic)
      const midRail = new THREE.Mesh(new THREE.BoxGeometry(leafW - stileW * 2, 0.042, 0.044), glassLibrary.bronzeMullionMat);
      midRail.position.set(center, leafH * 0.62, 0);
      targetPivot.add(midRail);

      const pane = new THREE.Mesh(
        new THREE.BoxGeometry(leafW - stileW * 2, leafH - railH * 2, 0.022),
        glassLibrary.getMaterial('clear'),
      );
      pane.position.set(center, leafH * 0.5, 0);
      glassLibrary.registerGlassMesh(pane, 'clear');
      targetPivot.add(pane);

      const safetyBand = new THREE.Mesh(
        new THREE.BoxGeometry(leafW - stileW * 2 - 0.02, 0.072, 0.026),
        glassLibrary.getMaterial('frosted'),
      );
      safetyBand.position.set(center, 1.05, 0);
      glassLibrary.registerGlassMesh(safetyBand, 'frosted');
      targetPivot.add(safetyBand);

      // Brushed champagne-brass vertical tubular pull handle on both faces
      const pullX = dirSign * (leafW - stileW - 0.08);
      for (const zSide of [-0.052, 0.052]) {
        const bar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.016, 0.016, 0.56, 10),
          glassLibrary.brushedBrassPullMat,
        );
        bar.position.set(pullX, 1.05, zSide);
        targetPivot.add(bar);
      }
    };

    if (door.kind === 'double') {
      const halfW = clearW / 2 - 0.01;
      for (const side of [-1, 1] as const) {
        const pivot = new THREE.Group();
        pivot.userData.isDoorLeaf = true;
        pivot.position.set(side * (clearW / 2), 0.03, 0);
        if (isGlassDoor) {
          addFramedGlassLeaf(pivot, halfW, (-side) as 1 | -1);
        } else {
          const leaf = new THREE.Mesh(new THREE.BoxGeometry(halfW, leafH, 0.055), mats.doorLeafMat);
          leaf.position.set(-side * (halfW / 2), leafH / 2, 0);
          leaf.castShadow = true;
          pivot.add(leaf);

          const glass = new THREE.Mesh(new THREE.BoxGeometry(halfW * 0.56, leafH * 0.54, 0.065), mats.glassPanelMat);
          glass.position.set(-side * (halfW / 2), leafH * 0.58, 0);
          pivot.add(glass);

          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.11), mats.brassMat);
          handle.position.set(-side * (halfW - 0.11), 1.0, 0);
          pivot.add(handle);
        }

        const openAng = side * swingSign * (Math.PI * 0.48);
        const frac = doorRegistry.getOpenFraction(door.id);
        pivot.rotation.y = openAng * frac;
        dg.add(pivot);
        pivots.push({ pivot, openAngleRad: openAng, currentAngleRad: openAng * frac });
      }
    } else {
      const pivot = new THREE.Group();
      pivot.userData.isDoorLeaf = true;
      pivot.position.set(-clearW / 2, 0.03, 0);
      if (isGlassDoor) {
        addFramedGlassLeaf(pivot, clearW - 0.02, 1);
      } else {
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(clearW - 0.02, leafH, 0.062), mats.doorLeafMat);
        leaf.position.set(clearW / 2, leafH / 2, 0);
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        pivot.add(leaf);

        // Crafted solid paneled timber molding (warm oak inner inset panel on both faces + brass handle)
        const panelMat = new THREE.MeshStandardMaterial({
          color: 0x8f5d38,
          roughness: 0.42,
          metalness: 0.04,
        });
        for (const py of [leafH * 0.30, leafH * 0.72]) {
          const panel = new THREE.Mesh(new THREE.BoxGeometry(clearW * 0.62, leafH * 0.28, 0.072), panelMat);
          panel.position.set(clearW / 2, py, 0);
          pivot.add(panel);
        }

        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.115), mats.brassMat);
        handle.position.set(clearW - 0.14, 1.0, 0);
        pivot.add(handle);
      }

      const openAng = swingSign * (Math.PI * 0.48);
      const frac = doorRegistry.getOpenFraction(door.id);
      pivot.rotation.y = openAng * frac;
      dg.add(pivot);
      pivots.push({ pivot, openAngleRad: openAng, currentAngleRad: openAng * frac });
    }

    // Raycast click hitbox scoped tightly to door leaf aperture so nearby walls never trigger falsely
    const hitBox = new THREE.Mesh(
      new THREE.BoxGeometry(clearW, h, 0.46),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitBox.position.set(0, h / 2, 0);
    hitBox.userData.doorId = door.id;
    hitBox.userData.isDoorHitBox = true;
    dg.add(hitBox);

    this.group.add(dg);
    this.handles.set(door.id, { doorId: door.id, group: dg, pivots, hitBox });
  }

  private buildPhaseHArchitecturalSeals(parent: THREE.Group): void {
    const mats = getArchitecturalSealMaterials();
    const sealGroup = new THREE.Group();
    sealGroup.name = 'PhaseH_ArchitecturalSeals';
    sealGroup.userData.isArchitecturalAddition = true;

    // 1. Flush doorway & internal archway threshold subfloor slabs across full carve footprints
    const doorwayFloorSeals: Array<{
      id: string;
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      yTopRel?: number;
      material?: 'oak' | 'walnut_floor' | 'granite' | 'stone_tile';
    }> = [
      // NE & SE internal X=11.0 wing archways: subfloor seal at -0.015 (no GLB floor Z-fighting) + proud granite saddle across partition gap
      { id: 'arch_ne_x11', minX: 10.05, maxX: 11.95, minZ: -13.30, maxZ: -10.70, yTopRel: -0.015, material: 'walnut_floor' },
      { id: 'arch_ne_x11_saddle', minX: 10.66, maxX: 11.34, minZ: -13.10, maxZ: -10.90, yTopRel: 0.005, material: 'granite' },
      { id: 'arch_se_x11', minX: 10.05, maxX: 11.95, minZ: 8.10, maxZ: 10.70, yTopRel: -0.015, material: 'oak' },
      { id: 'arch_se_x11_saddle', minX: 10.66, maxX: 11.34, minZ: 8.30, maxZ: 10.50, yTopRel: 0.005, material: 'granite' },
      // Carved & GLB doorway thresholds (Screenshots 3, 4, 6; -0.012 under GLB overlap for zero coplanar shimmer)
      { id: 'door_corr_w_agent', minX: -3.42, maxX: -2.35, minZ: 10.15, maxZ: 12.65, yTopRel: -0.012, material: 'oak' },
      { id: 'door_corr_e_office', minX: -3.42, maxX: -2.35, minZ: -13.38, maxZ: -10.88, yTopRel: -0.012, material: 'oak' },
      { id: 'door_ch_brain_vestibule', minX: -5.75, maxX: -1.05, minZ: -1.55, maxZ: 0.95, yTopRel: -0.018, material: 'oak' },
      { id: 'door_ch_brain_east', minX: -2.20, maxX: -1.05, minZ: -1.50, maxZ: 0.90, yTopRel: -0.012, material: 'oak' },
      { id: 'door_corr_w_command', minX: 0.70, maxX: 2.20, minZ: 0.75, maxZ: 2.95, yTopRel: -0.012, material: 'oak' },
      { id: 'door_corr_w_meeting', minX: 13.35, maxX: 15.35, minZ: 3.15, maxZ: 4.65, yTopRel: -0.012, material: 'oak' },
      { id: 'door_agent_know', minX: 8.35, maxX: 10.55, minZ: 5.65, maxZ: 7.15, yTopRel: -0.012, material: 'oak' },
      { id: 'door_office_aiclub', minX: 8.35, maxX: 10.55, minZ: -7.75, maxZ: -6.25, yTopRel: -0.012, material: 'walnut_floor' },
      // Spine East bevel cutout near Command Hub SE corner
      { id: 'spine_east_bevel', minX: 0.98, maxX: 1.68, minZ: 3.98, maxZ: 4.52, yTopRel: -0.004, material: 'oak' },
    ];
    for (const s of doorwayFloorSeals) {
      addFloorSlabSeal(sealGroup, mats, {
        id: s.id,
        floorY: this.floorY,
        minX: s.minX,
        maxX: s.maxX,
        minZ: s.minZ,
        maxZ: s.maxZ,
        yTopRel: s.yTopRel ?? -0.004,
        thickness: 0.34,
        material: s.material ?? 'oak',
      });
    }

    // 2. Knowledge Hub X=11.0 South end missing wall corner + baseboard closure (Z=15.22..16.36)
    addWallSectionWithWainscotSeal(sealGroup, mats, {
      id: 'kh_x11_south_corner',
      floorY: this.floorY,
      minX: 10.76,
      maxX: 11.24,
      minZ: 15.22,
      maxZ: 16.36,
      bottomYRel: -0.35,
      topYRel: 3.55,
      includeCoping: true,
    });

    // 2b. Spine-to-Wing corner T-junction vertical seals (X=-2.9, Z=-7.4 & Z=+6.65) + West facade narrow window sills
    addWallSectionWithWainscotSeal(sealGroup, mats, {
      id: 'spine_office_nw_corner_seam',
      floorY: this.floorY,
      minX: -3.18,
      maxX: -2.62,
      minZ: -7.72,
      maxZ: -6.72,
      bottomYRel: -0.35,
      topYRel: 3.66,
      includeCoping: true,
    });
    addWallSectionWithWainscotSeal(sealGroup, mats, {
      id: 'spine_agent_sw_corner_seam',
      floorY: this.floorY,
      minX: -3.18,
      maxX: -2.62,
      minZ: 6.22,
      maxZ: 7.08,
      bottomYRel: -0.35,
      topYRel: 3.66,
      includeCoping: true,
    });
    for (const westSill of [
      { id: 'west_showcase_window_sill', minZ: -9.35, maxZ: -8.35 },
      { id: 'west_hw_window_sill', minZ: 7.75, maxZ: 8.75 },
    ]) {
      addBaseboardRunSeal(sealGroup, mats, {
        id: westSill.id,
        floorY: this.floorY,
        minX: -16.25,
        maxX: -15.72,
        minZ: westSill.minZ,
        maxZ: westSill.maxZ,
        bottomYRel: -0.15,
        topYRel: 0.56,
        material: 'wainscot',
      });
    }

    // 3. Reception East portico outer return lower-base seals (closing 0.1m underside slits at X=20.75..21.95)
    for (const sideZ of [-1, 1] as const) {
      addBaseboardRunSeal(sealGroup, mats, {
        id: `rec_portico_outer_base_${sideZ < 0 ? 'north' : 'south'}`,
        floorY: this.floorY,
        minX: 20.75,
        maxX: 21.95,
        minZ: sideZ < 0 ? -5.42 : 4.22,
        maxZ: sideZ < 0 ? -4.22 : 5.42,
        bottomYRel: -0.36,
        topYRel: 0.45,
        material: 'wainscot',
      });
    }

    // 4. Brain Chamber perimeter ring & corner spandrel deck (seals circular moat & spandrel pockets cleanly under +0.73 dais)
    addAnnularFloorSeal(sealGroup, mats, {
      id: 'brain_rotunda_moat_ring',
      floorY: this.floorY,
      centerX: BRAIN_ANCHOR.x,
      centerZ: BRAIN_ANCHOR.z,
      innerRadius: 4.40,
      outerRadius: 6.50,
      yTopRel: -0.014,
      thickness: 0.36,
      material: 'granite',
    });
    addFloorSlabSeal(sealGroup, mats, {
      id: 'brain_chamber_spandrel_subfloor',
      floorY: this.floorY,
      minX: -17.45,
      maxX: -2.85,
      minZ: -6.85,
      maxZ: 6.55,
      yTopRel: -0.024,
      thickness: 0.36,
      material: 'oak',
    });

    // 5. Glass partition base tracks & flush doorway subfloors along X=-9.65 (Home/Agent & Showcase/Office)
    const glassTrackRuns: Array<{ id: string; minZ: number; maxZ: number }> = [
      { id: 'hw_agent_south', minZ: 6.30, maxZ: 10.48 },
      { id: 'hw_agent_north', minZ: 12.32, maxZ: 16.85 },
      { id: 'sc_office_north', minZ: -17.15, maxZ: -12.92 },
      { id: 'sc_office_south', minZ: -11.08, maxZ: -6.95 },
    ];
    for (const tr of glassTrackRuns) {
      addGlassFrameJunctionSeal(sealGroup, mats, {
        id: tr.id,
        floorY: this.floorY,
        minX: -9.76,
        maxX: -9.54,
        minZ: tr.minZ,
        maxZ: tr.maxZ,
        bottomYRel: -0.24,
        topYRel: 0.055,
      });
    }
    addFloorSlabSeal(sealGroup, mats, {
      id: 'hw_agent_partition_subfloor',
      floorY: this.floorY,
      minX: -9.95,
      maxX: -9.35,
      minZ: 6.30,
      maxZ: 16.85,
      yTopRel: -0.012,
      thickness: 0.34,
      material: 'oak',
    });
    addFloorSlabSeal(sealGroup, mats, {
      id: 'sc_office_partition_subfloor',
      floorY: this.floorY,
      minX: -9.95,
      maxX: -9.35,
      minZ: -17.15,
      maxZ: -6.95,
      yTopRel: -0.012,
      thickness: 0.34,
      material: 'oak',
    });

    // 6. Continuous Structural Subfloor Strips beneath all GLB walls & chamfered perimeter aprons
    // Sits cleanly at yRel=-0.022 (zero Z-fighting with finished planks at 0.0, eliminates all -9m wall-base crevices)
    const structuralSubfloors: Array<{
      id: string;
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      material?: 'oak' | 'walnut_floor' | 'granite' | 'stone_tile';
    }> = [
      // North-South Structural Wall Bands
      { id: 'wall_band_west_perim', minX: -16.45, maxX: -15.35, minZ: -16.85, maxZ: 16.45, material: 'oak' },
      { id: 'wall_band_spine_west', minX: -3.40, maxX: -1.55, minZ: -17.25, maxZ: 16.85, material: 'oak' },
      { id: 'wall_band_spine_east', minX: 0.90, maxX: 2.15, minZ: -17.25, maxZ: 16.85, material: 'oak' },
      { id: 'wall_band_front_divider', minX: 9.55, maxX: 11.55, minZ: -16.65, maxZ: 16.45, material: 'oak' },
      { id: 'wall_band_reception_west', minX: 15.35, maxX: 16.75, minZ: -7.45, maxZ: 7.05, material: 'stone_tile' },
      // East-West Structural Wall Bands
      { id: 'wall_band_north_perim', minX: -15.85, maxX: 16.35, minZ: -16.35, maxZ: -15.40, material: 'oak' },
      { id: 'wall_band_south_perim', minX: -15.85, maxX: 16.35, minZ: 15.25, maxZ: 16.20, material: 'oak' },
      { id: 'wall_band_sc_office_brain', minX: -16.25, maxX: -2.80, minZ: -7.65, maxZ: -6.70, material: 'oak' },
      { id: 'wall_band_hw_agent_brain', minX: -16.25, maxX: -2.80, minZ: 6.00, maxZ: 6.85, material: 'oak' },
      { id: 'wall_band_aiclub_hall', minX: 1.25, maxX: 18.85, minZ: -7.85, maxZ: -6.45, material: 'walnut_floor' },
      { id: 'wall_band_kh_hall', minX: 1.25, maxX: 18.85, minZ: 5.85, maxZ: 7.12, material: 'oak' },
      { id: 'wall_band_command_north', minX: 1.25, maxX: 21.65, minZ: -5.25, maxZ: -4.45, material: 'oak' },
      { id: 'wall_band_command_south', minX: 1.25, maxX: 21.65, minZ: 3.60, maxZ: 4.40, material: 'oak' },
      // East Wing straight perimeter overlaps Reception portico terrace safely inside east wall (maxX 21.05)
    ];
    for (const sb of structuralSubfloors) {
      addFloorSlabSeal(sealGroup, mats, {
        id: sb.id,
        floorY: this.floorY,
        minX: sb.minX,
        maxX: sb.maxX,
        minZ: sb.minZ,
        maxZ: sb.maxZ,
        yTopRel: -0.022,
        thickness: 0.38,
        material: sb.material ?? 'granite',
      });
    }

    // 6b. Exact 45-degree chamfered East Wing polygonal subfloors (zero exterior corner protrusion & zero interior gap)
    addPolygonFloorSlabSeal(sealGroup, mats, {
      id: 'east_wing_ne_subfloor',
      floorY: this.floorY,
      pointsXZ: [
        [15.50, -5.20],
        [21.05, -5.20],
        [21.05, -12.50],
        [17.10, -16.45],
        [15.50, -16.45],
      ],
      yTopRel: -0.022,
      thickness: 0.38,
      material: 'walnut_floor',
    });
    addPolygonFloorSlabSeal(sealGroup, mats, {
      id: 'east_wing_se_subfloor',
      floorY: this.floorY,
      pointsXZ: [
        [15.50, 5.20],
        [21.05, 5.20],
        [21.05, 11.90],
        [16.75, 16.20],
        [15.50, 16.20],
      ],
      yTopRel: -0.022,
      thickness: 0.38,
      material: 'oak',
    });

    // 7. Continuous Walnut Baseboard Shoes along West exterior wall seams inside Showcase & Home Workspace
    for (const seg of [
      { id: 'west_baseboard_showcase', minX: -16.12, maxX: -15.68, minZ: -15.40, maxZ: -7.10 },
      { id: 'west_baseboard_hw', minX: -16.12, maxX: -15.68, minZ: 6.50, maxZ: 15.40 },
    ]) {
      addBaseboardRunSeal(sealGroup, mats, {
        id: seg.id,
        floorY: this.floorY,
        minX: seg.minX,
        maxX: seg.maxX,
        minZ: seg.minZ,
        maxZ: seg.maxZ,
        bottomYRel: -0.24,
        topYRel: 0.14,
        material: 'wainscot',
      });
    }

    parent.add(sealGroup);
  }

  private onDoorStateChanged(_doorId: string, _isOpen: boolean): void {
    // Visual hinge angle smoothly animates in update(dt) driven by doorRegistry.step(dt)
  }

  getInteractiveMeshes(): THREE.Object3D[] {
    return Array.from(this.handles.values()).map((h) => h.hitBox);
  }

  update(_dt: number): void {
    for (const handle of this.handles.values()) {
      const frac = doorRegistry.getOpenFraction(handle.doorId);
      for (const p of handle.pivots) {
        const target = p.openAngleRad * frac;
        if (Math.abs(target - p.currentAngleRad) > 0.001) {
          p.currentAngleRad = target;
          p.pivot.rotation.y = target;
        }
      }
    }
  }

  dispose(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }
}
