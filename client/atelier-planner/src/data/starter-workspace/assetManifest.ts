import { ITEM_CATALOG } from '../../features/furniture/catalog';
import { BOUNDS } from '../../features/canvas/architecture/SpatialConfig';
import type { StarterWorkspaceManifest } from './types';

export const STARTER_V1_REQUIRED_PUBLIC_ASSETS = [
  'models/agent-build-v1-opt.glb',
  'models/agent-build-v1-opt.meta.json',
  'data/atelieros-2d-layout.json',
] as const;

export const STARTER_V1_CATALOG_TYPES = [
  'archive_server',
  'backend_desk',
  'bookshelf_large',
  'ceo_desk',
  'chair',
  'coffee_table',
  'command_console',
  'conference_table',
  'entrance_mat',
  'filing_cabinet',
  'frontend_desk',
  'laptop',
  'lounge_chair',
  'lounge_sofa',
  'operations_desk',
  'path_light',
  'pendant',
  'plant',
  'plant_large',
  'projector_screen',
  'qa_desk',
  'reading_table',
  'reception_desk',
  'receptionist_desk',
  'research_desk',
  'round_table',
  'waiting_bench',
  'wall_screen',
  'whiteboard',
  'workstation_set',
] as const;

export interface StarterManifestValidationResult {
  valid: boolean;
  totalObjects: number;
  furnitureObjects: number;
  staffObjects: number;
  computedSeats: number;
  computedTotalUsd: number;
  missingCatalogTypes: string[];
  duplicateIds: string[];
  outOfBoundsIds: string[];
  errors: string[];
}

export function validateStarterWorkspaceManifest(
  manifest: StarterWorkspaceManifest,
): StarterManifestValidationResult {
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];
  const missingCatalogTypes = new Set<string>();
  const outOfBoundsIds: string[] = [];
  const errors: string[] = [];

  let computedSeats = 0;
  let computedTotalUsd = 0;

  const inspectEntry = (entry: { id: string; type: string; x: number; z: number; rotation: number; dy: number }) => {
    if (!entry.id) {
      errors.push(`Missing deterministic ID on ${entry.type}`);
    } else if (seenIds.has(entry.id)) {
      duplicateIds.push(entry.id);
    } else {
      seenIds.add(entry.id);
    }

    const cat = ITEM_CATALOG[entry.type];
    if (!cat) {
      missingCatalogTypes.add(entry.type);
    } else {
      computedSeats += cat.seats;
      computedTotalUsd += cat.price;
    }

    if (
      !Number.isFinite(entry.x) ||
      !Number.isFinite(entry.z) ||
      !Number.isFinite(entry.rotation) ||
      !Number.isFinite(entry.dy)
    ) {
      errors.push(`Non-finite transform on ${entry.id} (${entry.type})`);
    } else if (
      entry.x < BOUNDS.minX ||
      entry.x > BOUNDS.maxX ||
      entry.z < BOUNDS.minZ ||
      entry.z > BOUNDS.maxZ
    ) {
      outOfBoundsIds.push(entry.id);
    }
  };

  for (const item of manifest.furniture) inspectEntry(item);
  for (const member of manifest.staff) inspectEntry(member);

  const totalObjects = manifest.furniture.length + manifest.staff.length;
  if (totalObjects !== manifest.authoritativeObjectCount) {
    errors.push(`Expected ${manifest.authoritativeObjectCount} total objects, found ${totalObjects}`);
  }
  if (manifest.furniture.length !== manifest.furnitureCount) {
    errors.push(`Expected ${manifest.furnitureCount} furniture objects, found ${manifest.furniture.length}`);
  }
  if (manifest.staff.length !== manifest.staffCount) {
    errors.push(`Expected ${manifest.staffCount} staff objects, found ${manifest.staff.length}`);
  }
  if (missingCatalogTypes.size > 0) {
    errors.push(`Missing catalog keys: ${Array.from(missingCatalogTypes).join(', ')}`);
  }
  if (duplicateIds.length > 0) {
    errors.push(`Duplicate deterministic IDs: ${duplicateIds.join(', ')}`);
  }
  if (outOfBoundsIds.length > 0) {
    errors.push(`Out-of-bounds items: ${outOfBoundsIds.join(', ')}`);
  }

  return {
    valid: errors.length === 0,
    totalObjects,
    furnitureObjects: manifest.furniture.length,
    staffObjects: manifest.staff.length,
    computedSeats,
    computedTotalUsd,
    missingCatalogTypes: Array.from(missingCatalogTypes),
    duplicateIds,
    outOfBoundsIds,
    errors,
  };
}
