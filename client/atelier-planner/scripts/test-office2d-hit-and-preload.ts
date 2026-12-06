import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getAssetTextureKeysForPreload,
  getLayoutAssetTexturesForPreload,
} from '../src/features/office2d/assets/atelierAssetRegistry';
import {
  hitTestWorldPoint,
  projectAgents3DTo2D,
  projectItems3DTo2D,
} from '../src/features/office2d/renderer/hitTest';
import { ROOM_ZONES_2D } from '../src/features/office2d/phaser/premium/planGeometry';
import { map3DTo2DCeoPose } from '../src/features/simulation/ceoSync';
import type { PlacedItemMeta } from '../src/features/ai-agents/types';

// 1. Verify layout-driven asset preloading skips unused/duplicate sprites (~160+ fewer PNGs)
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const layoutPath = path.resolve(scriptDir, '../public/data/atelieros-2d-layout.json');
const layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
const fullRegistryCount = getAssetTextureKeysForPreload().length;
const campusHandled = new Set<string>(['outdoor_tileset', 'pond_water', 'pond_lilies_koi', 'bridge_wooden']);
const layoutOnly = getLayoutAssetTexturesForPreload(layout, campusHandled);
assert.ok(layoutOnly.length > 50, `Expected >50 layout assets, got ${layoutOnly.length}`);
assert.ok(
  layoutOnly.length <= fullRegistryCount - 150,
  `Expected >=150 fewer preloads vs full registry (${fullRegistryCount}), got ${layoutOnly.length}`,
);

// 2. Verify 3D workstation + agent items project accurately into 2D plan hit-test coordinates
const commandWs3D: PlacedItemMeta = {
  id: 'ws_command_1',
  type: 'command_console',
  name: 'Command Console',
  price: 500,
  seats: 1,
  ws: true,
  position: { x: 5.8, z: -0.5 },
  rotation: 0,
};
const projectedItems = projectItems3DTo2D([commandWs3D]);
const expectedPos = map3DTo2DCeoPose(5.8, -0.5, 0);
const chRect = ROOM_ZONES_2D.find((r) => r.id === 'command_hub')!;
assert.ok(
  expectedPos.x >= chRect.minX && expectedPos.x <= chRect.maxX &&
  expectedPos.z >= chRect.minZ && expectedPos.z <= chRect.maxZ,
  'Projected command_hub workstation lands inside 2D command_hub bounds',
);

const hit2D = hitTestWorldPoint(
  { items: projectedItems, agents: [] },
  expectedPos.x + 0.15,
  expectedPos.z - 0.15,
);
assert.equal(hit2D?.kind, 'workstation', '2D click near projected workstation resolves to workstation hit');
assert.equal(hit2D?.id, 'ws_command_1');

// Verify raw unprojected 3D coords would NOT mistakenly hit at 2D position
const unprojectedHit = hitTestWorldPoint(
  { items: [commandWs3D], agents: [] },
  expectedPos.x,
  expectedPos.z,
);
assert.notEqual(unprojectedHit?.kind, 'workstation', 'unprojected 3D position misses 2D pointer coordinate');

// 3. Verify 3D agent fallback projection hits in 2D space
const projectedAgents = projectAgents3DTo2D([
  { id: 'agent_ceo', name: 'CEO', role: 'CEO', status: 'working', x: -11.1, z: -0.3, seated: true },
]);
const agentPos2D = map3DTo2DCeoPose(-11.1, -0.3, 0);
const agentHit = hitTestWorldPoint({ items: [], agents: projectedAgents }, agentPos2D.x, agentPos2D.z);
assert.equal(agentHit?.kind, 'agent');
assert.equal(agentHit?.id, 'agent_ceo');

console.log(
  `✅ test-office2d-hit-and-preload: layout preload=${layoutOnly.length}/${fullRegistryCount}, 2D coordinate projection & hit-test passed.`,
);
