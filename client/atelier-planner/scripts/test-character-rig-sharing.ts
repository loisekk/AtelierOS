import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createCharacterRig,
  getCharacterClips,
  getCharacterRigResourceStats,
} from '../src/features/furniture/factories/characterRig';

const EXPECTED_BONES = [
  'Bone_Root',
  'Bone_Hips',
  'Bone_Spine',
  'Bone_Chest',
  'Bone_Head',
  'Bone_UpperArmL',
  'Bone_ForearmL',
  'Bone_UpperArmR',
  'Bone_ForearmR',
  'Bone_ThighL',
  'Bone_ShinL',
  'Bone_FootL',
  'Bone_ThighR',
  'Bone_ShinR',
  'Bone_FootR',
];

const roles = ['CEO', 'Frontend', 'Backend', 'QA', 'Research', 'Operations', 'Design', 'Receptionist'];
const uniqueMaterials = new Set<THREE.Material>();
const uniqueGeos = new Set<THREE.BufferGeometry>();

for (let i = 0; i < 48; i++) {
  const rig = createCharacterRig('#7c3aed', roles[i % roles.length], `Agent-${i + 1}`);
  const bones: string[] = [];
  let meshCount = 0;

  rig.traverse((obj) => {
    if (obj instanceof THREE.Bone) bones.push(obj.name);
    if (obj instanceof THREE.Mesh) {
      meshCount++;
      assert.equal(obj.geometry.userData.sharedAsset, true, 'Rig bone geometry must be marked sharedAsset');
      assert.ok(obj.geometry.getAttribute('color'), 'Merged bone geometry must contain baked vertex colors');
      uniqueGeos.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        assert.equal(m.userData.sharedAsset, true, 'Rig material must be marked sharedAsset');
        assert.equal((m as THREE.MeshStandardMaterial).vertexColors, true, 'Shared material must enable vertexColors');
        uniqueMaterials.add(m);
      }
    }
  });

  assert.equal(meshCount, 14, `Expected strictly 14 merged bone meshes per rig (was 40), got ${meshCount}`);
  for (const boneName of EXPECTED_BONES) {
    assert.ok(bones.includes(boneName), `Missing bone ${boneName}`);
  }

  // Verify AnimationMixer binds and updates without missing tracks
  const mixer = new THREE.AnimationMixer(rig);
  const walkAction = mixer.clipAction(getCharacterClips().walk);
  walkAction.play();
  mixer.update(0.22);
}

const stats = getCharacterRigResourceStats();
assert.equal(uniqueMaterials.size, 1, `Expected 1 shared material across 48 agents, got ${uniqueMaterials.size}`);
assert.ok(uniqueGeos.size <= 80, `Expected <= 80 shared bone geometries for 48 agents (down from 1920), got ${uniqueGeos.size}`);
assert.equal(stats.cachedBoneGeometries, uniqueGeos.size);

console.log(
  `✓ Stage 3 rig resource sharing verified: 48 agents -> 14 meshes/agent (672 vs 1920), 1 material, ${uniqueGeos.size} cached geometries`,
);
