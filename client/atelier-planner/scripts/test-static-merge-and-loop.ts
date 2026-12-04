import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  StaticBatcher,
  mergeStaticGroupByMaterial,
  resolvePlacedIdFromIntersection,
} from '../src/features/canvas/engine/StaticBatcher';
import { WorkstationRegistry } from '../src/features/canvas/architecture/WorkstationRegistry';
import type { PlacedItemMeta } from '../src/features/ai-agents/types';

// 1. Verify mergeStaticGroupByMaterial collapses matching static meshes while preserving dynamic/skipped children
const root = new THREE.Group();
const sharedMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
const skippedMat = new THREE.MeshStandardMaterial({ color: 0x00ff00 });

for (let i = 0; i < 4; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
  m.position.set(i * 2, 0, 0);
  root.add(m);
}
const dynamicPivot = new THREE.Group();
dynamicPivot.userData.isDoorLeaf = true;
dynamicPivot.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1), sharedMat));
root.add(dynamicPivot);

const hiddenHitBox = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.5), skippedMat);
hiddenHitBox.visible = false;
hiddenHitBox.userData.isDoorHitBox = true;
root.add(hiddenHitBox);

const eliminated = mergeStaticGroupByMaterial(root, {
  shouldSkipObject: (obj) => Boolean(obj.userData.isDoorLeaf || obj.userData.isDoorHitBox),
});
assert.equal(eliminated, 3, '4 identical static meshes merge into 1 (3 eliminated)');
assert.equal(dynamicPivot.children.length, 1, 'dynamic door leaf subtree untouched');
assert.equal(hiddenHitBox.visible, false, 'invisible hitbox preserved');

// 2. Verify StaticBatcher singleton merging + faceIndex triangleRanges picking
const batcher = new StaticBatcher();
const itemA: PlacedItemMeta = {
  id: 'desk_a',
  type: 'desk',
  name: 'Desk A',
  price: 100,
  seats: 1,
  position: { x: 0, z: 0 },
  rotation: 0,
};
const itemB: PlacedItemMeta = {
  id: 'cabinet_b',
  type: 'cabinet',
  name: 'Cabinet B',
  price: 80,
  seats: 0,
  position: { x: 4, z: 0 },
  rotation: 0,
};
const gA = new THREE.Group();
gA.position.set(0, 0, 0);
gA.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat));
const gB = new THREE.Group();
gB.position.set(4, 0, 0);
gB.add(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 8), sharedMat));

const meshMap = new Map<string, THREE.Object3D>([
  ['desk_a', gA],
  ['cabinet_b', gB],
]);
batcher.rebuild([itemA, itemB], meshMap);
assert.equal(batcher.group.children.length, 1, '2 singleton meshes sharing material merge into 1 batch mesh');
const mergedBatchMesh = batcher.group.children[0] as THREE.Mesh;
assert.equal(
  resolvePlacedIdFromIntersection({
    distance: 1,
    point: new THREE.Vector3(),
    object: mergedBatchMesh,
    faceIndex: 0,
  }),
  'desk_a',
  'first triangles resolve to desk_a',
);
assert.equal(
  resolvePlacedIdFromIntersection({
    distance: 1,
    point: new THREE.Vector3(),
    object: mergedBatchMesh,
    faceIndex: 20,
  }),
  'cabinet_b',
  'later triangles resolve to cabinet_b',
);
batcher.dispose();

// 3. Verify WorkstationRegistry cached array reference + invalidation on mutators
const reg = new WorkstationRegistry(new THREE.Group(), new THREE.Group());
reg.registerManualWorkstation(new THREE.Vector3(1, 10.68, 2), 0, 'item_1');
const firstRef = reg.getAllWorkstations();
const secondRef = reg.getAllWorkstations();
assert.equal(firstRef, secondRef, 'unmutated WorkstationRegistry returns stable cached array reference');
assert.equal(firstRef.length, 1);

reg.claimWorkstation(firstRef[0].id, 'agent_1');
const afterClaim = reg.getAllWorkstations();
assert.notEqual(afterClaim, firstRef, 'claimWorkstation invalidates cached array');
assert.equal(afterClaim[0].occupiedByAgentId, 'agent_1');

reg.removeByDesk('item_1');
assert.equal(reg.getAllWorkstations().length, 0, 'removeByDesk invalidates cache and removes anchor');

console.log('✅ test-static-merge-and-loop: static batching, singleton picking, and workstation cache checks passed.');
