/**
 * Regression self-check for prebaked building metadata, compacted nav runs,
 * and low-poly WallSurfaceIndex proxy decoding.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WallSurfaceIndex } from '../src/features/canvas/architecture/WallSurfaceIndex';
import { UnifiedNavGrid } from '../src/features/simulation/unifiedNav';

const modelsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'models');
const glbPath = path.join(modelsDir, 'agent-build-v1-opt.glb');
const metaPath = path.join(modelsDir, 'agent-build-v1-opt.meta.json');

assert(fs.existsSync(glbPath), 'Missing optimized GLB');
assert(fs.existsSync(metaPath), 'Missing precomputed building meta JSON');

const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
assert.equal(meta.normalized, true);
assert(meta.floorY > 10.5 && meta.floorY < 11.0, `Unexpected floorY ${meta.floorY}`);
assert(Array.isArray(meta.navWallSegments) && meta.navWallSegments.length > 100, 'Expected compacted nav runs');
assert(meta.wallProxy?.triangles > 5000, 'Expected valid wallProxy mesh');

const t0 = performance.now();
const nav = new UnifiedNavGrid();
nav.bakeWallMaskFromSegments(
  meta.navWallSegments.map(([ax, az, bx, bz]: [number, number, number, number]) => ({ ax, az, bx, bz })),
);
const wallIdx = WallSurfaceIndex.fromPrecomputedProxy(meta.wallProxy, meta.floorY);
const initMs = performance.now() - t0;

// Verify cardinal horizontal wall hits & open window cutouts in low-poly proxy
const northHit = wallIdx.raycastHorizontal(-5, meta.floorY + 1.5, -12, 0, -1, 14);
const westBaseHit = wallIdx.raycastHorizontal(-12, meta.floorY + 0.3, 0, -1, 0, 14);
const southHit = wallIdx.raycastHorizontal(8, meta.floorY + 1.5, 12, 0, 1, 14);
assert(northHit !== null && northHit.dist > 0.2 && northHit.dist < 10, 'Missing north wall hit from proxy');
assert(westBaseHit !== null && westBaseHit.dist > 0.2 && westBaseHit.dist < 10, 'Missing rotunda base hit from proxy');
assert(southHit !== null && southHit.dist > 0.2 && southHit.dist < 10, 'Missing south wall hit from proxy');

console.log(`✓ Prebaked building meta verified (${meta.wallProxy.triangles} proxy tris, init=${initMs.toFixed(2)} ms)`);
