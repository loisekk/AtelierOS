/**
 * Offline GLB Preparation, Carver, Wall-Proxy & Simplification Pipeline for AtelierOS.
 *
 * Reads the unmodified source GLB (`client/atelier-planner/public/models/agent-build-v1.glb`),
 * normalizes world scale/origin identically to BuildingLoader, executes offline doorway
 * and floor-curb carving cleanly via BuildingDoorCarver helpers, compacts navigation wall runs
 * with 0-cell rasterization delta vs raw slicing, constructs a low-poly wall proxy for
 * WallSurfaceIndex, precomputes architectural metadata (`*.meta.json`), and builds/measures
 * `gltfpack` simplification & texture candidates (100%, 50%, 25%, 15%).
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from '../client/atelier-planner/node_modules/three/build/three.module.js';
import { MeshoptDecoder } from '../client/atelier-planner/node_modules/three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  carveDoorwaysInPlace,
  detectFloorHeight,
  extractNavWallSegments,
} from '../client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts';
import { ROOM_ZONES } from '../client/atelier-planner/src/features/canvas/architecture/SpatialConfig.ts';
import { WallSurfaceIndex } from '../client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts';
import { UnifiedNavGrid } from '../client/atelier-planner/src/features/simulation/unifiedNav.ts';

const REPO_ROOT = path.resolve(import.meta.dir, '..');
const SRC_GLB_ARCHIVE = path.join(REPO_ROOT, 'client', 'atelier-planner', 'assets-src', 'models', 'agent-build-v1.glb');
const SRC_GLB_PUBLIC = path.join(REPO_ROOT, 'client', 'atelier-planner', 'public', 'models', 'agent-build-v1.glb');
const SRC_GLB = fs.existsSync(SRC_GLB_ARCHIVE) ? SRC_GLB_ARCHIVE : SRC_GLB_PUBLIC;
const WORK_DIR =
  process.env.GLB_WORK_DIR ||
  path.join(
    'C:',
    'Users',
    'yashb',
    '.gemini',
    'antigravity',
    'brain',
    '439b58c0-1e30-4995-9292-96d4eca8fc6b',
    'scratch',
    'glb_work',
  );

interface ParsedGlb {
  gltf: any;
  bin: Uint8Array;
}

function readGlb(filePath: string): ParsedGlb {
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

function packGlbFromJsonAndChunks(gltf: any, chunks: Uint8Array[]): Buffer {
  const align4 = (n: number) => (n + 3) & ~3;
  const totalBinLen = chunks.reduce((s, c) => s + c.byteLength, 0);
  gltf.buffers = [{ byteLength: totalBinLen }];
  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPaddedLen = align4(jsonRaw.byteLength);
  const jsonChunk = Buffer.alloc(jsonPaddedLen, 0x20);
  jsonRaw.copy(jsonChunk);

  const totalLen = 12 + 8 + jsonPaddedLen + 8 + totalBinLen;
  const out = Buffer.allocUnsafe(totalLen);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonPaddedLen, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonChunk.copy(out, 20);
  const binHead = 20 + jsonPaddedLen;
  out.writeUInt32LE(totalBinLen, binHead);
  out.writeUInt32LE(0x004e4942, binHead + 4);
  let writePos = binHead + 8;
  for (const ch of chunks) {
    Buffer.from(ch.buffer, ch.byteOffset, ch.byteLength).copy(out, writePos);
    writePos += ch.byteLength;
  }
  return out;
}

function writeUncompressedGlb(params: {
  outPath: string;
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  indices: Uint32Array | null;
  imageBytes?: Uint8Array;
  imageMime?: string;
  imageName?: string;
  nodeName?: string;
}): void {
  const { positions, normals, uvs, indices, imageBytes, imageMime, imageName, nodeName } = params;
  const posBytes = new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength);
  const normBytes = normals ? new Uint8Array(normals.buffer, normals.byteOffset, normals.byteLength) : null;
  const uvBytes = uvs ? new Uint8Array(uvs.buffer, uvs.byteOffset, uvs.byteLength) : null;
  const idxBytes = indices ? new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength) : null;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const vCount = Math.floor(positions.length / 3);
  for (let i = 0; i < vCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  const align4 = (n: number) => (n + 3) & ~3;
  const bufferViews: any[] = [];
  const accessors: any[] = [];
  const chunks: Uint8Array[] = [];
  let offset = 0;

  const appendPart = (bytes: Uint8Array, target?: number) => {
    const start = offset;
    const padded = align4(bytes.byteLength);
    chunks.push(bytes);
    if (padded > bytes.byteLength) {
      chunks.push(new Uint8Array(padded - bytes.byteLength));
    }
    const bvIdx = bufferViews.length;
    const bv: any = { buffer: 0, byteOffset: start, byteLength: bytes.byteLength };
    if (target) bv.target = target;
    bufferViews.push(bv);
    offset += padded;
    return bvIdx;
  };

  let imgBv = -1;
  if (imageBytes && imageBytes.byteLength > 0) {
    imgBv = appendPart(imageBytes);
  }

  const posBv = appendPart(posBytes, 34962);
  const posAcc = accessors.length;
  accessors.push({
    bufferView: posBv,
    componentType: 5126,
    count: vCount,
    type: 'VEC3',
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  });
  const attributes: Record<string, number> = { POSITION: posAcc };

  if (normBytes) {
    const normBv = appendPart(normBytes, 34962);
    const normAcc = accessors.length;
    accessors.push({ bufferView: normBv, componentType: 5126, count: vCount, type: 'VEC3' });
    attributes.NORMAL = normAcc;
  }
  if (uvBytes) {
    const uvBv = appendPart(uvBytes, 34962);
    const uvAcc = accessors.length;
    accessors.push({ bufferView: uvBv, componentType: 5126, count: vCount, type: 'VEC2' });
    attributes.TEXCOORD_0 = uvAcc;
  }

  let idxAcc: number | undefined;
  if (idxBytes && indices) {
    const idxBv = appendPart(idxBytes, 34963);
    idxAcc = accessors.length;
    accessors.push({ bufferView: idxBv, componentType: 5125, count: indices.length, type: 'SCALAR' });
  }

  const gltf: any = {
    asset: { version: '2.0', generator: 'AtelierOS prepare_building_glb.ts' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: nodeName || 'atelier_building_opt', mesh: 0 }],
    meshes: [{ primitives: [{ attributes, ...(idxAcc !== undefined ? { indices: idxAcc } : {}), material: 0 }] }],
    materials: [
      {
        pbrMetallicRoughness: {
          metallicFactor: 0.0,
          roughnessFactor: 0.9,
          ...(imgBv >= 0 ? { baseColorTexture: { index: 0 } } : {}),
        },
        doubleSided: true,
      },
    ],
    buffers: [{ byteLength: offset }],
    bufferViews,
    accessors,
  };

  if (imgBv >= 0) {
    gltf.images = [{ bufferView: imgBv, mimeType: imageMime || 'image/jpeg', name: imageName || 'building_albedo' }];
    gltf.textures = [{ sampler: 0, source: 0 }];
    gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  }

  fs.mkdirSync(path.dirname(params.outPath), { recursive: true });
  fs.writeFileSync(params.outPath, packGlbFromJsonAndChunks(gltf, chunks));
}

function swapGlbImageToWebp(inPath: string, outPath: string, webpBytes: Uint8Array): void {
  const { gltf, bin } = readGlb(inPath);
  const align4 = (n: number) => (n + 3) & ~3;
  const imgBvIdx = gltf.images[0].bufferView;

  const chunks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < gltf.bufferViews.length; i++) {
    const bv = gltf.bufferViews[i];
    const ext = bv.extensions?.EXT_meshopt_compression;
    const raw =
      i === imgBvIdx
        ? webpBytes
        : ext
          ? bin.subarray(ext.byteOffset || 0, (ext.byteOffset || 0) + ext.byteLength)
          : bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);

    if (i === imgBvIdx) {
      bv.byteOffset = offset;
      bv.byteLength = raw.byteLength;
    } else if (ext) {
      ext.byteOffset = offset;
    } else {
      bv.byteOffset = offset;
    }

    chunks.push(raw);
    const padded = align4(raw.byteLength);
    if (padded > raw.byteLength) chunks.push(new Uint8Array(padded - raw.byteLength));
    offset += padded;
  }

  gltf.images[0].mimeType = 'image/webp';
  delete gltf.textures[0].source;
  gltf.textures[0].extensions = { EXT_texture_webp: { source: 0 } };
  const used: string[] = Array.isArray(gltf.extensionsUsed) ? gltf.extensionsUsed : [];
  if (!used.includes('EXT_texture_webp')) used.push('EXT_texture_webp');
  gltf.extensionsUsed = used;
  // Also preserve extensionsRequired only for meshopt/quantization (WebP is widely supported in WebView2/Chrome)
  fs.writeFileSync(outPath, packGlbFromJsonAndChunks(gltf, chunks));
}

function decodeSourceGeometry(parsed: ParsedGlb) {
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
  const posRaw = decodeBv(posAcc.bufferView);
  const positions = new Float32Array(posRaw.buffer, posRaw.byteOffset, posAcc.count * 3).slice();

  let normals: Float32Array | null = null;
  if (prim.attributes.NORMAL !== undefined) {
    const nAcc = gltf.accessors[prim.attributes.NORMAL];
    const nRaw = decodeBv(nAcc.bufferView);
    if (nAcc.componentType === 5120) {
      const i8 = new Int8Array(nRaw.buffer, nRaw.byteOffset, nRaw.byteLength);
      const stride = nRaw.byteLength / nAcc.count;
      normals = new Float32Array(nAcc.count * 3);
      for (let i = 0; i < nAcc.count; i++) {
        const nx = i8[i * stride] / 127;
        const ny = i8[i * stride + 1] / 127;
        const nz = i8[i * stride + 2] / 127;
        const len = Math.hypot(nx, ny, nz) || 1;
        normals[i * 3] = nx / len;
        normals[i * 3 + 1] = ny / len;
        normals[i * 3 + 2] = nz / len;
      }
    } else if (nAcc.componentType === 5126) {
      normals = new Float32Array(nRaw.buffer, nRaw.byteOffset, nAcc.count * 3).slice();
    }
  }

  let uvs: Float32Array | null = null;
  if (prim.attributes.TEXCOORD_0 !== undefined) {
    const uvAcc = gltf.accessors[prim.attributes.TEXCOORD_0];
    const uvRaw = decodeBv(uvAcc.bufferView);
    uvs = new Float32Array(uvRaw.buffer, uvRaw.byteOffset, uvAcc.count * 2).slice();
  }

  const idxAcc = gltf.accessors[prim.indices];
  const idxRaw = decodeBv(idxAcc.bufferView);
  const indices =
    idxAcc.componentType === 5125
      ? new Uint32Array(idxRaw.buffer, idxRaw.byteOffset, idxAcc.count).slice()
      : Uint32Array.from(new Uint16Array(idxRaw.buffer, idxRaw.byteOffset, idxAcc.count));

  let imageBytes: Uint8Array | undefined;
  let imageMime: string | undefined;
  let imageName: string | undefined;
  if (gltf.images?.[0]) {
    const img = gltf.images[0];
    const bv = gltf.bufferViews[img.bufferView];
    imageBytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength).slice();
    imageMime = img.mimeType;
    imageName = img.name;
  }
  return { positions, normals, uvs, indices, imageBytes, imageMime, imageName, nodeName: gltf.nodes?.[0]?.name };
}

function inspectGlbStats(filePath: string) {
  const { gltf } = readGlb(filePath);
  const prim = gltf.meshes[0].primitives[0];
  const posAcc = gltf.accessors[prim.attributes.POSITION];
  const idxAcc = prim.indices !== undefined ? gltf.accessors[prim.indices] : null;
  const imgBv = gltf.images?.[0] ? gltf.bufferViews[gltf.images[0].bufferView] : null;
  return {
    file: path.basename(filePath),
    bytes: fs.statSync(filePath).size,
    vertices: posAcc.count,
    triangles: idxAcc ? Math.floor(idxAcc.count / 3) : Math.floor(posAcc.count / 3),
    imageMime: gltf.images?.[0]?.mimeType ?? null,
    imageBytes: imgBv?.byteLength ?? 0,
    extensionsUsed: gltf.extensionsUsed ?? [],
  };
}

function runGltfpack(args: string[]): { ok: boolean; stderr: string } {
  const res = Bun.spawnSync(['bunx', '--bun', 'gltfpack', ...args], {
    cwd: path.join(REPO_ROOT, 'client', 'atelier-planner'),
    stderr: 'pipe',
    stdout: 'pipe',
  });
  return { ok: res.exitCode === 0, stderr: res.stderr.toString() };
}

/**
 * Compact raw wall-slice segments into exact grid-equivalent horizontal runs (`diffCells === 0`)
 * matching UnifiedNavGrid.bakeWallMaskFromSegments rasterization bit-for-bit.
 */
function compactNavRunsExact(
  rawSegments: Array<{ ax: number; az: number; bx: number; bz: number }>,
): Array<[number, number, number, number]> {
  const refGrid = new UnifiedNavGrid();
  const cols = refGrid.cols;
  const rows = refGrid.rows;
  const mask = new Uint8Array(cols * rows);
  for (const seg of rawSegments) {
    const dist = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az);
    const steps = Math.max(1, Math.ceil(dist / 0.12));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = seg.ax + (seg.bx - seg.ax) * t;
      const z = seg.az + (seg.bz - seg.az) * t;
      const c = Math.round((x - refGrid.minX) / refGrid.cellSize);
      const r = Math.round((z - refGrid.minZ) / refGrid.cellSize);
      if (c >= 0 && c < cols && r >= 0 && r < rows) {
        mask[r * cols + c] = 1;
      }
    }
  }

  const compacted: Array<[number, number, number, number]> = [];
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      if (mask[r * cols + c] === 0) {
        c++;
        continue;
      }
      const cStart = c;
      while (c + 1 < cols && mask[r * cols + c + 1] === 1) c++;
      const cEnd = c;
      compacted.push([
        Number(refGrid.toWorldX(cStart).toFixed(2)),
        Number(refGrid.toWorldZ(r).toFixed(2)),
        Number(refGrid.toWorldX(cEnd).toFixed(2)),
        Number(refGrid.toWorldZ(r).toFixed(2)),
      ]);
      c++;
    }
  }

  // Verify zero rasterization divergence vs rawSegments
  const gRaw = new UnifiedNavGrid();
  const gComp = new UnifiedNavGrid();
  gRaw.bakeWallMaskFromSegments(rawSegments);
  gComp.bakeWallMaskFromSegments(compacted.map(([ax, az, bx, bz]) => ({ ax, az, bx, bz })));
  const rawMask = (gRaw as any).wallMask as Uint8Array;
  const compMask = (gComp as any).wallMask as Uint8Array;
  let diffCells = 0;
  for (let i = 0; i < rawMask.length; i++) {
    if (rawMask[i] !== compMask[i]) diffCells++;
  }
  if (diffCells !== 0) {
    throw new Error(`Nav compaction assertion failed: ${diffCells} cells differ!`);
  }
  return compacted;
}

function compareProxyAccuracy(fullIdx: WallSurfaceIndex, proxyIdx: WallSurfaceIndex, floorY: number) {
  const probes: Array<[number, number, number, number, number]> = [];
  for (let x = -14; x <= 18; x += 3) {
    probes.push([x, floorY + 1.5, -12, 0, -1]);
    probes.push([x, floorY + 1.5, 12, 0, 1]);
  }
  for (let z = -12; z <= 12; z += 3) {
    probes.push([-12, floorY + 1.5, z, -1, 0]);
    probes.push([15, floorY + 1.5, z, 1, 0]);
  }
  let matched = 0;
  let maxErr = 0;
  let sumErr = 0;
  let missCount = 0;
  for (const [ox, oy, oz, dx, dz] of probes) {
    const hFull = fullIdx.raycastHorizontal(ox, oy, oz, dx, dz, 14.0);
    const hProxy = proxyIdx.raycastHorizontal(ox, oy, oz, dx, dz, 14.0);
    if (!hFull && !hProxy) {
      matched++;
    } else if (hFull && hProxy) {
      const err = Math.abs(hFull.dist - hProxy.dist);
      matched++;
      sumErr += err;
      if (err > maxErr) maxErr = err;
    } else {
      missCount++;
    }
  }
  return {
    probeCount: probes.length,
    matched,
    missCount,
    meanDistErrMeters: Number((matched > 0 ? sumErr / matched : 0).toFixed(4)),
    maxDistErrMeters: Number(maxErr.toFixed(4)),
  };
}

async function main() {
  await MeshoptDecoder.ready;
  fs.mkdirSync(WORK_DIR, { recursive: true });

  console.log('1) Decoding unmodified source GLB:', SRC_GLB);
  const parsed = readGlb(SRC_GLB);
  const decoded = decodeSourceGeometry(parsed);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const vCount = decoded.positions.length / 3;
  for (let i = 0; i < vCount; i++) {
    const x = decoded.positions[i * 3];
    const y = decoded.positions[i * 3 + 1];
    const z = decoded.positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const scale = 45 / (maxX - minX);
  const offX = -((minX + maxX) * 0.5) * scale;
  const offY = -minY * scale;
  const offZ = -((minZ + maxZ) * 0.5) * scale;
  for (let i = 0; i < vCount; i++) {
    decoded.positions[i * 3] = decoded.positions[i * 3] * scale + offX;
    decoded.positions[i * 3 + 1] = decoded.positions[i * 3 + 1] * scale + offY;
    decoded.positions[i * 3 + 2] = decoded.positions[i * 3 + 2] * scale + offZ;
  }

  // Re-encode texture cleanly into 1024x1024 JPEG and 1024x1024 WebP via Python Pillow
  const origJpgPath = path.join(WORK_DIR, 'orig_4096.jpg');
  const jpg1024Path = path.join(WORK_DIR, 'albedo_1024.jpg');
  const webp1024Path = path.join(WORK_DIR, 'albedo_1024.webp');
  fs.writeFileSync(origJpgPath, decoded.imageBytes!);
  const pyRes = Bun.spawnSync(
    [
      'python',
      '-c',
      `from PIL import Image; im=Image.open(r'${origJpgPath}'); im1k=im.resize((1024,1024), Image.Resampling.LANCZOS); im1k.save(r'${jpg1024Path}', 'JPEG', quality=88, optimize=True); im1k.save(r'${webp1024Path}', 'WEBP', quality=86, method=6)`,
    ],
    { stderr: 'pipe', stdout: 'pipe' },
  );
  if (pyRes.exitCode !== 0) throw new Error(`Pillow resize failed: ${pyRes.stderr.toString()}`);
  const jpg1024Bytes = new Uint8Array(fs.readFileSync(jpg1024Path));
  const webp1024Bytes = new Uint8Array(fs.readFileSync(webp1024Path));
  console.log(`Texture sizes: orig4096.jpg=${decoded.imageBytes!.byteLength}, 1024.jpg=${jpg1024Bytes.byteLength}, 1024.webp=${webp1024Bytes.byteLength}`);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(decoded.positions, 3));
  if (decoded.normals) geom.setAttribute('normal', new THREE.BufferAttribute(decoded.normals, 3));
  if (decoded.uvs) geom.setAttribute('uv', new THREE.BufferAttribute(decoded.uvs, 2));
  geom.setIndex(new THREE.BufferAttribute(decoded.indices, 1));

  const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial());
  mesh.name = decoded.nodeName || 'atelier_building';
  const group = new THREE.Group();
  group.add(mesh);

  const floorY = detectFloorHeight(group);
  const carvedTriangles = carveDoorwaysInPlace(group, floorY);
  const rawNavSegs = extractNavWallSegments(group, floorY);
  const compactedNavRuns = compactNavRunsExact(rawNavSegs);
  console.log(`FloorY=${floorY.toFixed(6)}, carvedTris=${carvedTriangles}, navSegs=${rawNavSegs.length} -> runs=${compactedNavRuns.length} (0 cell diff verified)`);

  const carvedGeom = mesh.geometry as THREE.BufferGeometry;
  const carvedPos = carvedGeom.getAttribute('position').array as Float32Array;
  const carvedNorm = carvedGeom.getAttribute('normal')?.array as Float32Array | null;
  const carvedUv = carvedGeom.getAttribute('uv')?.array as Float32Array | null;
  const carvedIdx = carvedGeom.getIndex()?.array as Uint32Array;

  const rawCarvedOrigPath = path.join(WORK_DIR, 'carved_raw_orig4k.glb');
  const rawCarved1kPath = path.join(WORK_DIR, 'carved_raw_1kjpg.glb');
  writeUncompressedGlb({
    outPath: rawCarvedOrigPath,
    positions: carvedPos,
    normals: carvedNorm,
    uvs: carvedUv,
    indices: carvedIdx,
    imageBytes: decoded.imageBytes,
    imageMime: 'image/jpeg',
    imageName: decoded.imageName,
    nodeName: mesh.name,
  });
  writeUncompressedGlb({
    outPath: rawCarved1kPath,
    positions: carvedPos,
    normals: carvedNorm,
    uvs: carvedUv,
    indices: carvedIdx,
    imageBytes: jpg1024Bytes,
    imageMime: 'image/jpeg',
    imageName: decoded.imageName,
    nodeName: mesh.name,
  });

  // Extract wall-band triangles for low-poly proxy
  const wallTriIndices: number[] = [];
  const yMinBand = floorY + 0.1;
  const yMaxBand = floorY + 4.4;
  const triCount = Math.floor(carvedIdx.length / 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const i0 = carvedIdx[t * 3], i1 = carvedIdx[t * 3 + 1], i2 = carvedIdx[t * 3 + 2];
    a.set(carvedPos[i0 * 3], carvedPos[i0 * 3 + 1], carvedPos[i0 * 3 + 2]);
    b.set(carvedPos[i1 * 3], carvedPos[i1 * 3 + 1], carvedPos[i1 * 3 + 2]);
    c.set(carvedPos[i2 * 3], carvedPos[i2 * 3 + 1], carvedPos[i2 * 3 + 2]);
    if (Math.max(a.y, b.y, c.y) < yMinBand || Math.min(a.y, b.y, c.y) > yMaxBand) continue;
    ab.subVectors(b, a); ac.subVectors(c, a);
    n.crossVectors(ab, ac);
    const len = n.length();
    if (len < 1e-6 || Math.abs(n.y / len) > 0.72) continue;
    wallTriIndices.push(i0, i1, i2);
  }
  const remap = new Int32Array(carvedPos.length / 3).fill(-1);
  const wPosList: number[] = [];
  const wIdx = new Uint32Array(wallTriIndices.length);
  for (let k = 0; k < wallTriIndices.length; k++) {
    const oldVi = wallTriIndices[k];
    let newVi = remap[oldVi];
    if (newVi === -1) {
      newVi = wPosList.length / 3;
      remap[oldVi] = newVi;
      wPosList.push(carvedPos[oldVi * 3], carvedPos[oldVi * 3 + 1], carvedPos[oldVi * 3 + 2]);
    }
    wIdx[k] = newVi;
  }
  const wallBandRawPath = path.join(WORK_DIR, 'wall_band_raw.glb');
  writeUncompressedGlb({
    outPath: wallBandRawPath,
    positions: new Float32Array(wPosList),
    normals: null,
    uvs: null,
    indices: wIdx,
    nodeName: 'wall_proxy',
  });

  const fullWallIndex = new WallSurfaceIndex(group, floorY);
  const proxyCandidates: any[] = [];
  for (const [label, flags] of [
    ['proxy_sa_03', ['-si', '0.03', '-sa', '-vpf', '-noq']],
    ['proxy_si_03', ['-si', '0.03', '-se', '0.05', '-vpf', '-noq']],
    ['proxy_sa_05', ['-si', '0.05', '-sa', '-vpf', '-noq']],
  ] as const) {
    const pOut = path.join(WORK_DIR, `${label}.glb`);
    const r = runGltfpack(['-i', wallBandRawPath, '-o', pOut, ...flags]);
    if (!r.ok) {
      console.warn(label, r.stderr);
      continue;
    }
    const gp = decodeSourceGeometry(readGlb(pOut));
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(gp.positions, 3));
    pg.setIndex(new THREE.BufferAttribute(gp.indices, 1));
    const pm = new THREE.Mesh(pg, new THREE.MeshBasicMaterial());
    const pGroup = new THREE.Group();
    pGroup.add(pm);
    const pIdx = new WallSurfaceIndex(pGroup, floorY);
    const acc = compareProxyAccuracy(fullWallIndex, pIdx, floorY);
    proxyCandidates.push({
      label,
      file: pOut,
      triangles: Math.floor(gp.indices.length / 3),
      vertices: Math.floor(gp.positions.length / 3),
      ...acc,
    });
  }
  console.log('Proxy evaluation:', JSON.stringify(proxyCandidates, null, 2));

  // Build candidate GLBs: 100%, 50%, 25%, 15% (using 1024 JPEG and 1024 WebP variants, plus 100% 4k orig JPEG reference)
  const candidates: Array<{ name: string; baseInput: string; args: string[]; makeWebp?: boolean }> = [
    { name: 'carved_100pct_4kjpg', baseInput: rawCarvedOrigPath, args: ['-c', '-kn', '-ke'] },
    { name: 'carved_100pct_1kjpg', baseInput: rawCarved1kPath, args: ['-c', '-kn', '-ke'], makeWebp: true },
    { name: 'carved_50pct_1kjpg', baseInput: rawCarved1kPath, args: ['-si', '0.50', '-slb', '-c', '-kn', '-ke'], makeWebp: true },
    { name: 'carved_25pct_1kjpg', baseInput: rawCarved1kPath, args: ['-si', '0.25', '-slb', '-c', '-kn', '-ke'], makeWebp: true },
    { name: 'carved_15pct_1kjpg', baseInput: rawCarved1kPath, args: ['-si', '0.15', '-slb', '-c', '-kn', '-ke'], makeWebp: true },
    { name: 'carved_15pct_sa_1kjpg', baseInput: rawCarved1kPath, args: ['-si', '0.15', '-sa', '-slb', '-c', '-kn', '-ke'], makeWebp: true },
  ];

  const reportStats: any[] = [];
  for (const spec of candidates) {
    const outPath = path.join(WORK_DIR, `${spec.name}.glb`);
    const res = runGltfpack(['-i', spec.baseInput, '-o', outPath, ...spec.args]);
    if (!res.ok) {
      reportStats.push({ name: spec.name, error: res.stderr.trim() });
      continue;
    }
    reportStats.push({ name: spec.name, ...inspectGlbStats(outPath) });
    if (spec.makeWebp) {
      const webpName = spec.name.replace('1kjpg', '1kwebp');
      const webpOut = path.join(WORK_DIR, `${webpName}.glb`);
      swapGlbImageToWebp(outPath, webpOut, webp1024Bytes);
      reportStats.push({ name: webpName, ...inspectGlbStats(webpOut) });
    }
  }
  console.log('GLB candidate matrix:', JSON.stringify(reportStats, null, 2));

  const chosenProxy = proxyCandidates.find((c) => c.label === 'proxy_sa_05') ?? proxyCandidates[0];
  const proxyDec = decodeSourceGeometry(readGlb(chosenProxy.file));
  // Quantize vertex positions to 16-bit ints (-32.768..+32.767 -> mm exact!) + Uint16 indices if <65535 verts
  const vLen = proxyDec.positions.length;
  const posI16 = new Int16Array(vLen);
  for (let i = 0; i < vLen; i++) posI16[i] = Math.round(proxyDec.positions[i] * 1000);
  const useU16 = vLen / 3 < 65535;
  const idxPacked = useU16 ? Uint16Array.from(proxyDec.indices) : proxyDec.indices;

  const meta = {
    version: 1,
    sourceModel: 'agent-build-v1.glb',
    normalized: true,
    normalization: { scale, offset: [offX, offY, offZ] },
    floorY: Number(floorY.toFixed(6)),
    carvedTriangles,
    bounds: {
      minX: -22.5,
      maxX: 22.5,
      minY: 0,
      maxY: Number(((maxY - minY) * scale).toFixed(4)),
      minZ: Number((minZ * scale + offZ).toFixed(4)),
      maxZ: Number((maxZ * scale + offZ).toFixed(4)),
    },
    rooms: ROOM_ZONES.map((z) => ({ id: z.id, label: z.label, minX: z.minX, maxX: z.maxX, minZ: z.minZ, maxZ: z.maxZ })),
    navWallSegments: compactedNavRuns,
    wallProxy: {
      triangles: Math.floor(idxPacked.length / 3),
      vertices: Math.floor(posI16.length / 3),
      posScale: 1000,
      indexType: useU16 ? 'u16' : 'u32',
      posI16Base64: Buffer.from(posI16.buffer).toString('base64'),
      idxBase64: Buffer.from(idxPacked.buffer).toString('base64'),
    },
  };

  const metaPath = path.join(WORK_DIR, 'agent-build-v1-opt.meta.json');
  fs.writeFileSync(metaPath, JSON.stringify(meta));
  fs.writeFileSync(path.join(WORK_DIR, 'candidates_report.json'), JSON.stringify({ carvedTriangles, floorY, reportStats, proxyCandidates }, null, 2));
  console.log(`Compact Meta JSON bytes: ${fs.statSync(metaPath).size}`);

  if (process.argv.includes('--install')) {
    const publicModelsDir = path.join(REPO_ROOT, 'client', 'atelier-planner', 'public', 'models');
    fs.mkdirSync(publicModelsDir, { recursive: true });
    fs.copyFileSync(path.join(WORK_DIR, 'carved_15pct_1kwebp.glb'), path.join(publicModelsDir, 'agent-build-v1-opt.glb'));
    fs.copyFileSync(metaPath, path.join(publicModelsDir, 'agent-build-v1-opt.meta.json'));
    console.log('Installed winning 15% WebP GLB + precomputed meta into public/models/');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
