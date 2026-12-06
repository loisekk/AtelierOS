import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { applyMaterialTheme } from './MaterialTheme';
import { carveDoorwaysAndBakeWalls, detectFloorHeight } from './BuildingDoorCarver';
import { WORLD } from './SpatialConfig';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import { WallSurfaceIndex, type WallProxyPayload } from './WallSurfaceIndex';

export interface BuildingMeta {
  version: number;
  normalized: boolean;
  floorY: number;
  navWallSegments: Array<[number, number, number, number]>;
  wallProxy?: WallProxyPayload;
}

export interface LoadBuildingOptions {
  softwareRenderer?: boolean;
  fastPBR?: boolean;
  metaUrl?: string;
}

async function fetchBuildingMeta(metaUrl: string): Promise<BuildingMeta | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const res = await fetch(metaUrl);
    if (!res.ok) return null;
    return (await res.json()) as BuildingMeta;
  } catch {
    return null;
  }
}

export async function loadBuildingGLB(url: string, options?: LoadBuildingOptions): Promise<THREE.Group> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  const inferredMetaUrl =
    options?.metaUrl ?? (url.endsWith('-opt.glb') ? url.replace(/\.glb$/i, '.meta.json') : null);
  const metaPromise = inferredMetaUrl ? fetchBuildingMeta(inferredMetaUrl) : Promise.resolve(null);

  const gltf = await new Promise<GLTF>((resolve, reject) => {
    loader.load(
      url,
      resolve,
      (xhr) => {
        if (xhr.total > 0) {
          console.log(`Loading Atelier HQ: ${Math.round((xhr.loaded / xhr.total) * 100)}%`);
        }
      },
      reject,
    );
  });

  const meta = await metaPromise;
  const model: THREE.Group = gltf.scene;

  if (meta?.normalized) {
    WORLD.floorY = meta.floorY;
    model.userData.floorY = meta.floorY;
    model.userData.buildingMeta = meta;
    model.userData.navWallsBaked = true;
    unifiedNav3D.bakeWallMaskFromSegments(
      meta.navWallSegments.map(([ax, az, bx, bz]) => ({ ax, az, bx, bz })),
    );
    if (meta.wallProxy) {
      model.userData.wallSurfaceIndex = WallSurfaceIndex.fromPrecomputedProxy(meta.wallProxy, meta.floorY);
    }
    applyMaterialTheme(model, meta.floorY, options);
    return model;
  }

  // Fallback path for unbaked source GLB
  const originalBox = new THREE.Box3().setFromObject(model);
  const originalSize = originalBox.getSize(new THREE.Vector3());
  const targetWidth = 45;
  const scale = targetWidth / originalSize.x;
  model.scale.setScalar(scale);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
  model.position.x -= scaledCenter.x;
  model.position.z -= scaledCenter.z;
  model.position.y -= scaledBox.min.y;

  const detectedY = detectFloorHeight(model);
  WORLD.floorY = detectedY;
  model.userData.floorY = detectedY;

  const carveStats = carveDoorwaysAndBakeWalls(model, detectedY);
  model.userData.navWallsBaked = true;
  console.log(
    `🚪 Carved ${carveStats.carvedTriangles} doorway tris & baked ${carveStats.wallSegments} wall slices.`,
  );

  applyMaterialTheme(model, detectedY, options);
  console.log(`🏗️ Building loaded. Interior floor height detected: ${detectedY.toFixed(3)}`);
  return model;
}
