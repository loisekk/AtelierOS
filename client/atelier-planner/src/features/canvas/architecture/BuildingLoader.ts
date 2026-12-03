import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { applyMaterialTheme } from './MaterialTheme';
import { carveDoorwaysAndBakeWalls } from './BuildingDoorCarver';
import { WORLD } from './SpatialConfig';

/**
 * Shoots rays down from above the open-top interior rooms to locate the
 * visible main floor slab (ignoring lower structural cavities & wall tops).
 */
function detectFloorHeight(model: THREE.Object3D): number {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const meshes: THREE.Mesh[] = [];
  model.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh);
  });

  // Sample open interior rooms away from partition walls & lower cavities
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
        break; // highest upward-facing floor surface under this open room probe
      }
    }
  }

  if (samples.length > 0) {
    samples.sort((a, b) => a - b);
    const medianY = samples[Math.floor(samples.length / 2)];
    console.log(`🎯 Multi-raycast floor detection found Y: ${medianY.toFixed(3)} (from ${samples.length} room probes)`);
    return medianY;
  }

  const fallbackY = box.min.y + size.y * 0.547;
  console.warn(`⚠️ Raycast failed, using calibrated fallback Y: ${fallbackY.toFixed(3)}`);
  return fallbackY;
}

export interface LoadBuildingOptions {
  softwareRenderer?: boolean;
}

export async function loadBuildingGLB(url: string, options?: LoadBuildingOptions): Promise<THREE.Group> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;

        // 1. Apply Scale FIRST
        const originalBox = new THREE.Box3().setFromObject(model);
        const originalSize = originalBox.getSize(new THREE.Vector3());
        const targetWidth = 45;
        const scale = targetWidth / originalSize.x;
        model.scale.setScalar(scale);

        // 2. Recalculate Bounding Box AFTER scaling
        const scaledBox = new THREE.Box3().setFromObject(model);
        const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

        // 3. Center (X, Z) and drop to plinth (Y=0)
        model.position.x -= scaledCenter.x;
        model.position.z -= scaledCenter.z;
        model.position.y -= scaledBox.min.y;

        // 4. Detect the visible open-top interior floor height FIRST so MaterialTheme aligns cleanly
        const detectedY = detectFloorHeight(model);
        WORLD.floorY = detectedY;
        model.userData.floorY = detectedY;

        // 5. Carve genuine architectural openings for enclosed middle rooms & Brain Rotunda,
        //    then slice post-carved chest-height wall geometry into UnifiedNavGrid
        const carveStats = carveDoorwaysAndBakeWalls(model, detectedY);
        model.userData.navWallsBaked = true;
        console.log(
          `🚪 Carved ${carveStats.carvedTriangles} doorway tris & baked ${carveStats.wallSegments} wall slices.`,
        );

        // 6. Apply PBR Material Theme (sandstone walls, oak/walnut floors, coping, Brain Core stone)
        applyMaterialTheme(model, detectedY, options);

        console.log(`🏗️ Building loaded. Interior floor height detected: ${detectedY.toFixed(3)}`);

        resolve(model);
      },
      undefined,
      (error) => reject(error),
    );
  });
}
