import { ATELIER_ASSET_TABLE } from './atelierAssetData';
import type { AtelierAsset } from './atelierAssetData';

export type { AtelierAsset };

export type FurnitureLayerCategory =
  | 'fixed_architecture'
  | 'movable_furniture'
  | 'decorative_prop'
  | 'interactive_workstation'
  | 'character_entity'
  | 'pet_entity';

/** Customization-ready world object schema prepared for Problem 05 Layout Editor. */
export interface EditableFurnitureItem {
  id: string;
  roomId: string;
  assetId: string;
  name: string;
  x: number;
  z: number;
  width: number;
  height: number;
  rotation: number;
  anchorX: number;
  anchorY: number;
  collisionWidth: number;
  collisionHeight: number;
  movable: boolean;
  rotatable: boolean;
  groupId: string | null;
  locked: boolean;
  layerCategory: FurnitureLayerCategory;
  interactable: boolean;
  depth?: number;
  mountZ?: number;
  role?: string;
  facing?: 'up' | 'down' | 'left' | 'right';
  replacesRole?: string;
  anim?: string;
  isHologram?: boolean;
  isNeon?: boolean;
}

const ASSET_BY_ID = new Map<string, AtelierAsset>(
  ATELIER_ASSET_TABLE.map(entry => [entry.id, entry]),
);

export function getAssetDef(id: string): AtelierAsset | undefined {
  return ASSET_BY_ID.get(id);
}

export function getAllAssets(): readonly AtelierAsset[] {
  return ATELIER_ASSET_TABLE;
}

export function getMovableAssets(): AtelierAsset[] {
  return ATELIER_ASSET_TABLE.filter(a => a.movable);
}

export function getAssetsByCategory(category: string): AtelierAsset[] {
  return ATELIER_ASSET_TABLE.filter(a => a.category === category);
}

export function getAssetsBySource(sourceId: string): AtelierAsset[] {
  return ATELIER_ASSET_TABLE.filter(a => a.sourceId === sourceId);
}

export function getAssetTextureKeysForPreload(): Array<{ id: string; url: string }> {
  return ATELIER_ASSET_TABLE
    .filter(a => !a.animated)
    .map(a => ({ id: a.id, url: `/${a.sourceFile}` }));
}

export function getLayoutAssetTexturesForPreload(
  layout: { rooms?: Array<{ furniture?: Array<{ assetId?: string; asset?: string }> }> } | null | undefined,
  alreadyHandledKeys?: ReadonlySet<string>,
): Array<{ id: string; url: string }> {
  const needed = new Set<string>();
  for (const room of layout?.rooms ?? []) {
    for (const item of room.furniture ?? []) {
      const k = item.assetId || item.asset;
      if (k) needed.add(k);
    }
  }
  const out: Array<{ id: string; url: string }> = [];
  for (const id of needed) {
    if (alreadyHandledKeys?.has(id)) continue;
    const asset = ASSET_BY_ID.get(id);
    if (asset && !asset.animated) {
      out.push({ id: asset.id, url: `/${asset.sourceFile}` });
    }
  }
  return out;
}

export function getLicenseRegistrySummary(): Array<{ sourceId: string; count: number; license: string }> {
  const map = new Map<string, { count: number; license: string }>();
  for (const a of ATELIER_ASSET_TABLE) {
    const cur = map.get(a.sourceId);
    if (cur) cur.count += 1;
    else map.set(a.sourceId, { count: 1, license: a.license });
  }
  return Array.from(map.entries()).map(([sourceId, v]) => ({
    sourceId,
    count: v.count,
    license: v.license,
  }));
}
