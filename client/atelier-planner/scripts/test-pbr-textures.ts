/**
 * Regression check for lazy PBR material registry and pre-baked WebP PBR assets.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  disposeAtelierWarmMaterials,
  getAtelierWarmMaterials,
  hasAtelierWarmMaterials,
} from '../src/features/canvas/architecture/MaterialTheme';
import { ITEM_CATALOG } from '../src/features/furniture/catalog';

const pbrDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'textures', 'pbr');
const kinds = [
  'sandstone',
  'coping',
  'stoneDark',
  'brainStone',
  'oak',
  'walnut',
  'fabric',
  'grass',
  'stonePath',
  'foliage',
  'soil',
  'granite',
];

for (const k of kinds) {
  for (const suffix of ['map', 'normal', 'rough']) {
    const file = path.join(pbrDir, `${k}_${suffix}.webp`);
    assert(fs.existsSync(file) && fs.statSync(file).size > 100, `Missing/empty WebP PBR asset: ${file}`);
  }
}

// Importing MaterialTheme & ITEM_CATALOG must NOT initialize PBR materials eagerly
assert.equal(hasAtelierWarmMaterials(), false, 'PBR materials should initialize lazily, not at import time');
assert(Object.keys(ITEM_CATALOG).length >= 25);
assert.equal(hasAtelierWarmMaterials(), false, 'Accessing catalog metadata must stay lazy');

const mats = getAtelierWarmMaterials();
assert.equal(hasAtelierWarmMaterials(), true);
assert(Boolean(mats.wall && mats.deskTop && mats.brainStone), 'Expected lazy material registry');

disposeAtelierWarmMaterials();
assert.equal(hasAtelierWarmMaterials(), false, 'disposeAtelierWarmMaterials should reset lazy cache');

console.log(`✓ Pre-baked 36 WebP PBR assets & lazy material lifecycle verified`);
