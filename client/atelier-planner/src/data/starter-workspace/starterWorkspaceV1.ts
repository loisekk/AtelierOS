import rawStarterManifest from './atelieros-starter-workspace-v1.json';
import { ITEM_CATALOG } from '../../features/furniture/catalog';
import type { LayoutEntry } from '../../features/canvas/architecture/layout/layoutTypes';
import type {
  PersistedWorkspaceItem,
  StarterWorkspaceManifest,
} from './types';

export const STARTER_WORKSPACE_V1_MANIFEST =
  rawStarterManifest as unknown as StarterWorkspaceManifest;

export interface StarterLayoutEntry extends LayoutEntry {
  id: string;
}

export const STARTER_WORKSPACE_V1_FURNITURE: readonly StarterLayoutEntry[] =
  STARTER_WORKSPACE_V1_MANIFEST.furniture.map((item) => ({
    id: item.id,
    type: item.type,
    x: item.x,
    z: item.z,
    r: item.rotation,
    ws: item.ws,
    dy: item.dy,
  }));

export const STARTER_WORKSPACE_V1_STAFF = STARTER_WORKSPACE_V1_MANIFEST.staff;

export function computeStarterCatalogTotals(): {
  totalObjects: number;
  furnitureObjects: number;
  staffObjects: number;
  seats: number;
  estimatedTotalUsd: number;
} {
  let seats = 0;
  let estimatedTotalUsd = 0;
  for (const item of STARTER_WORKSPACE_V1_MANIFEST.furniture) {
    const cat = ITEM_CATALOG[item.type];
    if (cat) {
      seats += cat.seats;
      estimatedTotalUsd += cat.price;
    }
  }
  for (const member of STARTER_WORKSPACE_V1_MANIFEST.staff) {
    const cat = ITEM_CATALOG[member.type];
    if (cat) {
      seats += cat.seats;
      estimatedTotalUsd += cat.price;
    }
  }
  return {
    totalObjects: STARTER_WORKSPACE_V1_MANIFEST.furniture.length + STARTER_WORKSPACE_V1_MANIFEST.staff.length,
    furnitureObjects: STARTER_WORKSPACE_V1_MANIFEST.furniture.length,
    staffObjects: STARTER_WORKSPACE_V1_MANIFEST.staff.length,
    seats,
    estimatedTotalUsd,
  };
}

export function buildStarterWorkspaceItems(): PersistedWorkspaceItem[] {
  const furnitureItems: PersistedWorkspaceItem[] = STARTER_WORKSPACE_V1_MANIFEST.furniture.map((item) => ({
    id: item.id,
    type: item.type,
    x: item.x,
    z: item.z,
    rotation: item.rotation,
    dy: item.dy,
    ws: item.ws,
  }));

  const staffItems: PersistedWorkspaceItem[] = STARTER_WORKSPACE_V1_MANIFEST.staff.map((member) => ({
    id: member.id,
    type: member.type,
    x: member.x,
    z: member.z,
    rotation: member.rotation,
    dy: member.dy,
    role: member.role,
    status: member.type === 'ceo_desk' ? 'working' : 'idle',
    config: { ...member.config },
  }));

  return [...furnitureItems, ...staffItems];
}
