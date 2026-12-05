import fs from 'node:fs';
import path from 'node:path';
import * as THREE from '../client/atelier-planner/node_modules/three/build/three.module.js';
import { MeshoptDecoder } from '../client/atelier-planner/node_modules/three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  carveDoorwaysInPlace,
  detectFloorHeight,
} from '../client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts';
import { ROOM_ZONES } from '../client/atelier-planner/src/features/canvas/architecture/SpatialConfig.ts';
import { WallSurfaceIndex } from '../client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts';
import { AUTHORITATIVE_DOORS } from '../client/atelier-planner/src/features/simulation/doorGraph.ts';

const REPO_ROOT = path.resolve(import.meta.dir, '..');
const SRC_GLB = path.join(REPO_ROOT, 'client', 'atelier-planner', 'assets-src', 'models', 'agent-build-v1.glb');
const OPT_GLB = path.join(REPO_ROOT, 'client', 'atelier-planner', 'public', 'models', 'agent-build-v1-opt.glb');
const META_JSON = path.join(REPO_ROOT, 'client', 'atelier-planner', 'public', 'models', 'agent-build-v1-opt.meta.json');
const OUT_JSON = path.join(REPO_ROOT, 'docs', 'performance', 'phase2_data', 'wall_proxy_validation.json');

interface Probe {
  category: string;
  label: string;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dz: number;
  maxDist: number;
}

function readGlb(filePath: string) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error(`Invalid GLB magic in ${filePath}`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binHeaderOffset = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHeaderOffset);
  const bin = new Uint8Array(buf.buffer, buf.byteOffset + binHeaderOffset + 8, binLen);
  return { gltf, bin };
}

function decodeGeometry(parsed: { gltf: any; bin: Uint8Array }) {
  const { gltf, bin } = parsed;
  const prim = gltf.meshes[0].primitives[0];
  const decodeBv = (bvIdx: number): Uint8Array => {
    const bv = gltf.bufferViews[bvIdx];
    const ext = bv.extensions?.EXT_meshopt_compression;
    if (!ext) return bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const src = bin.subarray(ext.byteOffset || 0, (ext.byteOffset || 0) + ext.byteLength);
    const dst = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(dst, ext.count, ext.byteStride, src, ext.mode, ext.filter || 'NONE');
    return dst;
  };
  const posAcc = gltf.accessors[prim.attributes.POSITION];
  const posBv = gltf.bufferViews[posAcc.bufferView];
  const posRaw = decodeBv(posAcc.bufferView);
  const strideBytes = posBv.byteStride || (posAcc.componentType === 5123 ? 8 : 12);
  let positions: Float32Array;
  if (posAcc.componentType === 5126 && strideBytes === 12) {
    positions = new Float32Array(posRaw.buffer, posRaw.byteOffset + (posAcc.byteOffset || 0), posAcc.count * 3).slice();
  } else if (posAcc.componentType === 5123) {
    positions = new Float32Array(posAcc.count * 3);
    const dv = new DataView(posRaw.buffer, posRaw.byteOffset + (posAcc.byteOffset || 0));
    const node = (gltf.nodes || []).find((n: any) => n.mesh === 0) || {};
    const sx = node.scale?.[0] ?? 1;
    const sy = node.scale?.[1] ?? 1;
    const sz = node.scale?.[2] ?? 1;
    const tx = node.translation?.[0] ?? 0;
    const ty = node.translation?.[1] ?? 0;
    const tz = node.translation?.[2] ?? 0;
    for (let i = 0; i < posAcc.count; i++) {
      const off = i * strideBytes;
      positions[i * 3] = dv.getUint16(off, true) * sx + tx;
      positions[i * 3 + 1] = dv.getUint16(off + 2, true) * sy + ty;
      positions[i * 3 + 2] = dv.getUint16(off + 4, true) * sz + tz;
    }
  } else {
    throw new Error(`Unsupported posAcc componentType=${posAcc.componentType}`);
  }
  const idxAcc = gltf.accessors[prim.indices];
  const idxRaw = decodeBv(idxAcc.bufferView);
  const indices =
    idxAcc.componentType === 5125
      ? new Uint32Array(idxRaw.buffer, idxRaw.byteOffset, idxAcc.count).slice()
      : Uint32Array.from(new Uint16Array(idxRaw.buffer, idxRaw.byteOffset, idxAcc.count));
  return { positions, indices };
}

function evalProbes(probes: Probe[], refIdx: WallSurfaceIndex, candIdx: WallSurfaceIndex) {
  const byCategory: Record<string, any> = {};
  const errs: number[] = [];
  let bothHit = 0;
  let bothMiss = 0;
  let mismatchHitVsMiss = 0;
  const outliers: any[] = [];

  for (const p of probes) {
    const bucket = (byCategory[p.category] ??= {
      count: 0,
      bothHit: 0,
      bothMiss: 0,
      mismatchHitVsMiss: 0,
      errs: [] as number[],
      normalDots: [] as number[],
      outliers: [] as any[],
    });
    bucket.count++;

    const hr = refIdx.raycastHorizontal(p.ox, p.oy, p.oz, p.dx, p.dz, p.maxDist);
    const hc = candIdx.raycastHorizontal(p.ox, p.oy, p.oz, p.dx, p.dz, p.maxDist);

    if (!hr && !hc) {
      bothMiss++;
      bucket.bothMiss++;
    } else if (hr && hc) {
      bothHit++;
      bucket.bothHit++;
      const errCm = Math.abs(hr.dist - hc.dist) * 100;
      const ndot = hr.normal.dot(hc.normal);
      errs.push(errCm);
      bucket.errs.push(errCm);
      bucket.normalDots.push(ndot);
      if (errCm > 5.0 || ndot < 0.85) {
        const rec = {
          category: p.category,
          label: p.label,
          origin: [Number(p.ox.toFixed(2)), Number(p.oy.toFixed(2)), Number(p.oz.toFixed(2))],
          dir: [Number(p.dx.toFixed(3)), Number(p.dz.toFixed(3))],
          refDist: Number(hr.dist.toFixed(4)),
          candDist: Number(hc.dist.toFixed(4)),
          errCm: Number(errCm.toFixed(2)),
          normalDot: Number(ndot.toFixed(3)),
        };
        outliers.push(rec);
        bucket.outliers.push(rec);
      }
    } else {
      mismatchHitVsMiss++;
      bucket.mismatchHitVsMiss++;
      const rec = {
        category: p.category,
        label: p.label,
        origin: [Number(p.ox.toFixed(2)), Number(p.oy.toFixed(2)), Number(p.oz.toFixed(2))],
        dir: [Number(p.dx.toFixed(3)), Number(p.dz.toFixed(3))],
        refDist: hr ? Number(hr.dist.toFixed(4)) : null,
        candDist: hc ? Number(hc.dist.toFixed(4)) : null,
        errCm: null,
        mismatchType: hr ? 'ref_hit_cand_miss' : 'ref_miss_cand_hit',
      };
      outliers.push(rec);
      bucket.outliers.push(rec);
    }
  }

  const summarize = (arr: number[]) => {
    if (arr.length === 0) return { mean: 0, p50: 0, p95: 0, max: 0 };
    const s = [...arr].sort((a, b) => a - b);
    return {
      mean: Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)),
      p50: Number(s[Math.floor(s.length * 0.5)].toFixed(2)),
      p95: Number(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(2)),
      max: Number(s[s.length - 1].toFixed(2)),
    };
  };

  const categorySummary: Record<string, any> = {};
  for (const [k, b] of Object.entries(byCategory)) {
    const nd = b.normalDots as number[];
    categorySummary[k] = {
      count: b.count,
      bothHit: b.bothHit,
      bothMiss: b.bothMiss,
      mismatchHitVsMiss: b.mismatchHitVsMiss,
      errCm: summarize(b.errs),
      minNormalDot: nd.length ? Number(Math.min(...nd).toFixed(3)) : null,
      outlierCount: b.outliers.length,
      sampleOutliers: b.outliers.slice(0, 8),
    };
  }

  return {
    totalProbes: probes.length,
    bothHit,
    bothMiss,
    mismatchHitVsMiss,
    errCm: summarize(errs),
    outlierCount: outliers.length,
    byCategory: categorySummary,
    topOutliers: outliers
      .sort((a, b) => (b.errCm ?? 9999) - (a.errCm ?? 9999))
      .slice(0, 20),
  };
}

async function main() {
  await MeshoptDecoder.ready;
  const meta = JSON.parse(fs.readFileSync(META_JSON, 'utf8'));
  const floorY: number = meta.floorY;

  // 1. Reconstruct full carved 1.88M reference WallSurfaceIndex in memory (read-only)
  const srcDec = decodeGeometry(readGlb(SRC_GLB));
  const [scale] = [meta.normalization.scale];
  const [offX, offY, offZ] = meta.normalization.offset;
  for (let i = 0; i < srcDec.positions.length / 3; i++) {
    srcDec.positions[i * 3] = srcDec.positions[i * 3] * scale + offX;
    srcDec.positions[i * 3 + 1] = srcDec.positions[i * 3 + 1] * scale + offY;
    srcDec.positions[i * 3 + 2] = srcDec.positions[i * 3 + 2] * scale + offZ;
  }
  const srcGeom = new THREE.BufferGeometry();
  srcGeom.setAttribute('position', new THREE.BufferAttribute(srcDec.positions, 3));
  srcGeom.setIndex(new THREE.BufferAttribute(srcDec.indices, 1));
  const srcMesh = new THREE.Mesh(srcGeom, new THREE.MeshBasicMaterial());
  const srcGroup = new THREE.Group();
  srcGroup.add(srcMesh);
  carveDoorwaysInPlace(srcGroup, floorY);
  const fullCarvedIdx = new WallSurfaceIndex(srcGroup, floorY);

  // 2. Load shipped opt 271k GLB WallSurfaceIndex & shipped 26.5k WallProxy
  const optDec = decodeGeometry(readGlb(OPT_GLB));
  const optGeom = new THREE.BufferGeometry();
  optGeom.setAttribute('position', new THREE.BufferAttribute(optDec.positions, 3));
  optGeom.setIndex(new THREE.BufferAttribute(optDec.indices, 1));
  const optGroup = new THREE.Group();
  optGroup.add(new THREE.Mesh(optGeom, new THREE.MeshBasicMaterial()));
  const optGlbIdx = new WallSurfaceIndex(optGroup, floorY);
  const proxyIdx = WallSurfaceIndex.fromPrecomputedProxy(meta.wallProxy, floorY);

  // 3. Build Probe Batteries
  const probes: Probe[] = [];

  // Battery A: Original 40 cardinal probes from prepare_building_glb
  for (let x = -14; x <= 18; x += 3) {
    probes.push({ category: 'cardinal_baseline', label: `x=${x},N`, ox: x, oy: floorY + 1.5, oz: -12, dx: 0, dz: -1, maxDist: 14 });
    probes.push({ category: 'cardinal_baseline', label: `x=${x},S`, ox: x, oy: floorY + 1.5, oz: 12, dx: 0, dz: 1, maxDist: 14 });
  }
  for (let z = -12; z <= 12; z += 3) {
    probes.push({ category: 'cardinal_baseline', label: `z=${z},W`, ox: -12, oy: floorY + 1.5, oz: z, dx: -1, dz: 0, maxDist: 14 });
    probes.push({ category: 'cardinal_baseline', label: `z=${z},E`, ox: 15, oy: floorY + 1.5, oz: z, dx: 1, dz: 0, maxDist: 14 });
  }

  // Battery B: Oblique radial sweeps every 15 deg inside every RoomZone at y=1.4m & 2.3m
  for (const room of ROOM_ZONES) {
    const cx = (room.minX + room.maxX) * 0.5;
    const cz = (room.minZ + room.maxZ) * 0.5;
    for (const hOff of [1.4, 2.3]) {
      for (let deg = 0; deg < 360; deg += 15) {
        if (deg % 90 === 0) continue; // strict oblique angles 15..345
        const rad = (deg * Math.PI) / 180;
        probes.push({
          category: 'oblique_room_rays',
          label: `${room.id}@${deg}deg_y+${hOff}`,
          ox: cx,
          oy: floorY + hOff,
          oz: cz,
          dx: Math.cos(rad),
          dz: Math.sin(rad),
          maxDist: 14.0,
        });
      }
    }

    // Battery C: Room Corners diagonal shots from room center aimed toward NE, NW, SE, SW corners
    const corners: Array<[string, number, number]> = [
      ['NW', room.minX, room.minZ],
      ['NE', room.maxX, room.minZ],
      ['SW', room.minX, room.maxZ],
      ['SE', room.maxX, room.maxZ],
    ];
    for (const [cname, tx, tz] of corners) {
      for (const hOff of [1.2, 2.0]) {
        probes.push({
          category: 'room_corners',
          label: `${room.id}_${cname}_y+${hOff}`,
          ox: cx,
          oy: floorY + hOff,
          oz: cz,
          dx: tx - cx,
          dz: tz - cz,
          maxDist: 14.0,
        });
      }
    }
  }

  // Battery D: Exterior perimeter window height sweep (y = +0.5, +1.2, +1.7, +2.3)
  for (const hOff of [0.5, 1.2, 1.7, 2.3]) {
    for (const z of [-10, -5, 0, 5, 10]) {
      probes.push({ category: 'window_heights', label: `W_z=${z}_y+${hOff}`, ox: -14.5, oy: floorY + hOff, oz: z, dx: -1, dz: 0, maxDist: 12 });
      probes.push({ category: 'window_heights', label: `E_z=${z}_y+${hOff}`, ox: 14.5, oy: floorY + hOff, oz: z, dx: 1, dz: 0, maxDist: 12 });
    }
    for (const x of [-12, -4, 4, 12]) {
      probes.push({ category: 'window_heights', label: `S_x=${x}_y+${hOff}`, ox: x, oy: floorY + hOff, oz: 12.0, dx: 0, dz: 1, maxDist: 12 });
    }
  }

  // Battery E: Doorway openings & jambs across AUTHORITATIVE_DOORS
  for (const d of AUTHORITATIVE_DOORS) {
    const p = d.pos3D;
    const isEW = p.axis === 'x';
    const nx = isEW ? 1 : 0;
    const nz = isEW ? 0 : 1;
    // Shoot straight through doorway center at waist/chest height (1.1m) & jamb flanking (+- 0.65m)
    probes.push({
      category: 'doorway_openings',
      label: `${d.id}_center`,
      ox: p.x - nx * 2.0,
      oy: floorY + 1.1,
      oz: p.z - nz * 2.0,
      dx: nx,
      dz: nz,
      maxDist: 4.5,
    });
    const tx = isEW ? 0 : 1;
    const tz = isEW ? 1 : 0;
    for (const sign of [-1, 1]) {
      const jambOff = p.width * 0.5 + 0.35;
      probes.push({
        category: 'doorway_jambs',
        label: `${d.id}_jamb_${sign > 0 ? 'pos' : 'neg'}`,
        ox: p.x + tx * jambOff * sign - nx * 2.0,
        oy: floorY + 1.3,
        oz: p.z + tz * jambOff * sign - nz * 2.0,
        dx: nx,
        dz: nz,
        maxDist: 4.5,
      });
    }
  }

  const results = {
    timestamp: new Date().toISOString(),
    sourceCarvedTriangles: Math.floor(srcGeom.getIndex()!.count / 3),
    optGlbTriangles: Math.floor(optDec.indices.length / 3),
    proxyTriangles: meta.wallProxy.triangles,
    proxyVsFullCarved188M: evalProbes(probes, fullCarvedIdx, proxyIdx),
    optGlbVsFullCarved188M: evalProbes(probes, fullCarvedIdx, optGlbIdx),
  };

  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2));
  console.log('proxyVsFullCarved188M summary:', JSON.stringify({
    totalProbes: results.proxyVsFullCarved188M.totalProbes,
    bothHit: results.proxyVsFullCarved188M.bothHit,
    bothMiss: results.proxyVsFullCarved188M.bothMiss,
    mismatchHitVsMiss: results.proxyVsFullCarved188M.mismatchHitVsMiss,
    errCm: results.proxyVsFullCarved188M.errCm,
  }));
  for (const [k, v] of Object.entries(results.proxyVsFullCarved188M.byCategory)) {
    console.log(`  [${k}] n=${v.count} hit=${v.bothHit} miss=${v.bothMiss} mismatch=${v.mismatchHitVsMiss} errCm=${JSON.stringify(v.errCm)} minDot=${v.minNormalDot} outliers=${v.outlierCount}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
