import * as THREE from 'three';
import type { PlacedItemMeta } from '../../ai-agents/types';

interface BatchBucket {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  entries: Array<{ mesh: THREE.Mesh; itemId: string; matrix: THREE.Matrix4 }>;
}

/**
 * Collapses repeated static furniture sub-meshes sharing identical (geometry, material)
 * into GPU `THREE.InstancedMesh` batches while keeping source `Group` anchors, bounds,
 * seat registries, and selection/drag picking 100% intact.
 */
export class StaticBatcher {
  public readonly group = new THREE.Group();
  private hiddenSources: THREE.Mesh[] = [];
  private instancedMeshes: THREE.InstancedMesh[] = [];
  private dirty = false;

  constructor() {
    this.group.name = 'static_furniture_instanced_batches';
  }

  public markDirty(): void {
    this.dirty = true;
  }

  public isDirty(): boolean {
    return this.dirty;
  }

  public clearBatches(): void {
    for (const m of this.hiddenSources) {
      m.visible = true;
    }
    this.hiddenSources = [];

    for (const im of this.instancedMeshes) {
      this.group.remove(im);
      im.dispose();
    }
    this.instancedMeshes = [];
  }

  public rebuild(
    placedItems: readonly PlacedItemMeta[],
    meshes: ReadonlyMap<string, THREE.Object3D>,
    excludedIds?: ReadonlySet<string>,
  ): void {
    this.clearBatches();
    this.dirty = false;

    const buckets = new Map<string, BatchBucket>();

    const collectVisibleStaticMeshes = (node: THREE.Object3D, itemId: string): void => {
      if (!node.visible) return;
      if (node.userData.isScreen || node.userData.isAvatar || node.userData.isDynamicDoorLeaf) return;

      if (node instanceof THREE.Mesh && !Array.isArray(node.material) && node.geometry && node.material) {
        // Only batch geometry instances when a real catalog asset or single-material mesh exists
        const key = `${node.geometry.uuid}:${node.material.uuid}:${node.castShadow ? 1 : 0}:${node.receiveShadow ? 1 : 0}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            geometry: node.geometry,
            material: node.material,
            castShadow: node.castShadow,
            receiveShadow: node.receiveShadow,
            entries: [],
          };
          buckets.set(key, bucket);
        }
        bucket.entries.push({ mesh: node, itemId, matrix: node.matrixWorld.clone() });
        return;
      }

      for (const child of node.children) {
        collectVisibleStaticMeshes(child, itemId);
      }
    };

    for (const item of placedItems) {
      if (item.role || excludedIds?.has(item.id)) continue;
      const root = meshes.get(item.id);
      if (!root || !root.visible) continue;
      root.updateWorldMatrix(true, true);
      collectVisibleStaticMeshes(root, item.id);
    }

    for (const bucket of buckets.values()) {
      if (bucket.entries.length < 2) continue;
      const im = new THREE.InstancedMesh(bucket.geometry, bucket.material, bucket.entries.length);
      im.castShadow = bucket.castShadow;
      im.receiveShadow = bucket.receiveShadow;
      im.frustumCulled = true;
      const itemIds: string[] = new Array(bucket.entries.length);
      for (let i = 0; i < bucket.entries.length; i++) {
        const entry = bucket.entries[i];
        im.setMatrixAt(i, entry.matrix);
        itemIds[i] = entry.itemId;
        entry.mesh.visible = false;
        this.hiddenSources.push(entry.mesh);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingBox();
      im.computeBoundingSphere();
      im.userData.instanceItemIds = itemIds;
      this.group.add(im);
      this.instancedMeshes.push(im);
    }
  }

  public dispose(): void {
    this.clearBatches();
  }
}

export function resolvePlacedIdFromIntersection(hit: THREE.Intersection): string | null {
  if (typeof hit.instanceId === 'number' && Array.isArray(hit.object.userData.instanceItemIds)) {
    return (hit.object.userData.instanceItemIds[hit.instanceId] as string | undefined) ?? null;
  }
  let n: THREE.Object3D | null = hit.object;
  while (n) {
    if (typeof n.userData.placedId === 'string') return n.userData.placedId;
    n = n.parent;
  }
  return null;
}
