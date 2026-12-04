import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlacedItemMeta } from '../../ai-agents/types';

interface BatchBucket {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  entries: Array<{ mesh: THREE.Mesh; itemId: string; matrix: THREE.Matrix4 }>;
}

interface TriangleItemRange {
  endTri: number;
  itemId: string;
}

export interface StaticMergeOptions {
  shouldSkipObject?: (obj: THREE.Object3D) => boolean;
  onMergedBucket?: (mergedMesh: THREE.Mesh, sourceMeshes: THREE.Mesh[]) => void;
}

function getGeometryAttrKey(geo: THREE.BufferGeometry): string {
  return Object.keys(geo.attributes).sort().join(',');
}

function prepareTransformedClone(
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  forceNonIndexed: boolean,
): THREE.BufferGeometry {
  const cloned = forceNonIndexed && geo.index ? geo.toNonIndexed() : geo.clone();
  cloned.morphAttributes = {};
  cloned.applyMatrix4(matrix);
  return cloned;
}

/**
 * Merges static sibling meshes inside `root` sharing identical material, shadow flags,
 * renderOrder, glassPreset, and attribute layout into single draw calls while leaving
 * animated, invisible, Skinned/Instanced, or explicitly skipped objects intact.
 */
export function mergeStaticGroupByMaterial(
  root: THREE.Object3D,
  options: StaticMergeOptions = {},
): number {
  root.updateWorldMatrix(true, true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMat = new THREE.Matrix4();

  interface MergeBucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    renderOrder: number;
    glassPreset: unknown;
    hasIndexed: boolean;
    hasNonIndexed: boolean;
    entries: Array<{ mesh: THREE.Mesh; matrix: THREE.Matrix4 }>;
  }

  const buckets = new Map<string, MergeBucket>();

  const walk = (obj: THREE.Object3D): void => {
    if (!obj.visible) return;
    if (options.shouldSkipObject?.(obj)) return;
    if (obj instanceof THREE.InstancedMesh || obj instanceof THREE.SkinnedMesh) return;
    if (obj instanceof THREE.Points || obj instanceof THREE.Sprite) return;

    if (
      obj instanceof THREE.Mesh &&
      !Array.isArray(obj.material) &&
      obj.geometry &&
      obj.material &&
      !obj.morphTargetInfluences
    ) {
      relMat.multiplyMatrices(rootInv, obj.matrixWorld);
      if (relMat.determinant() < 0) return;

      const attrKey = getGeometryAttrKey(obj.geometry);
      const glassPreset = obj.userData.glassPreset ?? '';
      const key = `${obj.material.uuid}:${obj.castShadow ? 1 : 0}:${obj.receiveShadow ? 1 : 0}:${obj.renderOrder}:${String(glassPreset)}:${attrKey}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: obj.material,
          castShadow: obj.castShadow,
          receiveShadow: obj.receiveShadow,
          renderOrder: obj.renderOrder,
          glassPreset: obj.userData.glassPreset,
          hasIndexed: false,
          hasNonIndexed: false,
          entries: [],
        };
        buckets.set(key, bucket);
      }
      if (obj.geometry.index) bucket.hasIndexed = true;
      else bucket.hasNonIndexed = true;
      bucket.entries.push({ mesh: obj, matrix: relMat.clone() });
      return;
    }

    for (const child of obj.children) {
      walk(child);
    }
  };

  walk(root);

  let eliminated = 0;
  for (const bucket of buckets.values()) {
    if (bucket.entries.length < 2) continue;
    const forceNonIndexed = bucket.hasIndexed && bucket.hasNonIndexed;
    const clones: THREE.BufferGeometry[] = [];
    for (const entry of bucket.entries) {
      clones.push(prepareTransformedClone(entry.mesh.geometry, entry.matrix, forceNonIndexed));
    }
    const mergedGeo = mergeGeometries(clones, false);
    for (const c of clones) c.dispose();
    if (!mergedGeo) continue;

    mergedGeo.computeBoundingBox();
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(mergedGeo, bucket.material);
    mergedMesh.castShadow = bucket.castShadow;
    mergedMesh.receiveShadow = bucket.receiveShadow;
    mergedMesh.renderOrder = bucket.renderOrder;
    mergedMesh.userData.mergedFromStatic = true;
    if (bucket.glassPreset !== undefined) {
      mergedMesh.userData.glassPreset = bucket.glassPreset;
    }

    const sources: THREE.Mesh[] = [];
    for (const entry of bucket.entries) {
      entry.mesh.parent?.remove(entry.mesh);
      sources.push(entry.mesh);
    }
    root.add(mergedMesh);
    options.onMergedBucket?.(mergedMesh, sources);
    eliminated += sources.length - 1;
  }

  return eliminated;
}

/**
 * Collapses repeated static furniture sub-meshes sharing identical (geometry, material)
 * into GPU `THREE.InstancedMesh` batches and merges remaining singleton furniture sub-meshes
 * by material, while keeping source `Group` anchors, bounds, seat registries, and
 * selection/drag picking (via `instanceId` and `faceIndex` triangle ranges) 100% intact.
 */
export class StaticBatcher {
  public readonly group = new THREE.Group();
  private hiddenSources: THREE.Mesh[] = [];
  private instancedMeshes: THREE.InstancedMesh[] = [];
  private mergedMeshes: THREE.Mesh[] = [];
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

    for (const mm of this.mergedMeshes) {
      this.group.remove(mm);
      mm.geometry.dispose();
    }
    this.mergedMeshes = [];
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

    const singletonBuckets = new Map<
      string,
      {
        material: THREE.Material;
        castShadow: boolean;
        receiveShadow: boolean;
        renderOrder: number;
        entries: Array<{ mesh: THREE.Mesh; itemId: string; matrix: THREE.Matrix4 }>;
      }
    >();

    for (const bucket of buckets.values()) {
      if (bucket.entries.length >= 2) {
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
        continue;
      }

      const entry = bucket.entries[0];
      if (!entry || entry.matrix.determinant() < 0) continue;
      const m = entry.mesh;
      const sKey = `${bucket.material.uuid}:${bucket.castShadow ? 1 : 0}:${bucket.receiveShadow ? 1 : 0}:${m.renderOrder}:${getGeometryAttrKey(m.geometry)}`;
      let sb = singletonBuckets.get(sKey);
      if (!sb) {
        sb = {
          material: bucket.material,
          castShadow: bucket.castShadow,
          receiveShadow: bucket.receiveShadow,
          renderOrder: m.renderOrder,
          entries: [],
        };
        singletonBuckets.set(sKey, sb);
      }
      sb.entries.push(entry);
    }

    for (const sb of singletonBuckets.values()) {
      if (sb.entries.length < 2) continue;
      const clones: THREE.BufferGeometry[] = [];
      const triangleRanges: TriangleItemRange[] = [];
      let cumulativeTris = 0;

      for (const entry of sb.entries) {
        const clone = prepareTransformedClone(entry.mesh.geometry, entry.matrix, true);
        const triCount = Math.floor((clone.getAttribute('position')?.count ?? 0) / 3);
        clones.push(clone);
        cumulativeTris += triCount;
        const prev = triangleRanges[triangleRanges.length - 1];
        if (prev && prev.itemId === entry.itemId) {
          prev.endTri = cumulativeTris;
        } else {
          triangleRanges.push({ endTri: cumulativeTris, itemId: entry.itemId });
        }
      }

      const mergedGeo = mergeGeometries(clones, false);
      for (const c of clones) c.dispose();
      if (!mergedGeo) continue;

      mergedGeo.computeBoundingBox();
      mergedGeo.computeBoundingSphere();
      const mm = new THREE.Mesh(mergedGeo, sb.material);
      mm.castShadow = sb.castShadow;
      mm.receiveShadow = sb.receiveShadow;
      mm.renderOrder = sb.renderOrder;
      mm.frustumCulled = true;
      mm.userData.triangleRanges = triangleRanges;

      for (const entry of sb.entries) {
        entry.mesh.visible = false;
        this.hiddenSources.push(entry.mesh);
      }
      this.group.add(mm);
      this.mergedMeshes.push(mm);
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
  if (typeof hit.faceIndex === 'number' && Array.isArray(hit.object.userData.triangleRanges)) {
    const ranges = hit.object.userData.triangleRanges as TriangleItemRange[];
    for (const r of ranges) {
      if (hit.faceIndex < r.endTri) return r.itemId;
    }
  }
  let n: THREE.Object3D | null = hit.object;
  while (n) {
    if (typeof n.userData.placedId === 'string') return n.userData.placedId;
    n = n.parent;
  }
  return null;
}
