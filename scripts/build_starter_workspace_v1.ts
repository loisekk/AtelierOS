import fs from 'node:fs';
import path from 'node:path';

(globalThis as Record<string, unknown>).document = {
  createElement: () => ({
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: '',
      fillRect() {},
      fillText() {},
      strokeStyle: '',
      strokeRect() {},
      createImageData: (w: number, h: number) => ({
        data: new Uint8ClampedArray(Math.max(1, w * h * 4)),
        width: w,
        height: h,
      }),
      putImageData() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      arc() {},
      fill() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: () => ({ width: 0 }),
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      clearRect() {},
    }),
  }),
};

const { ITEM_CATALOG } = await import(
  '../client/atelier-planner/src/features/furniture/catalog.ts'
);
const { ROOM_ZONES, BRAIN_ANCHOR, BRAIN_DAIS_Y, BOUNDS } = await import(
  '../client/atelier-planner/src/features/canvas/architecture/SpatialConfig.ts'
);

const ROOT = path.resolve(import.meta.dir, '..');
const SOURCE_PATH = path.join(ROOT, 'atelier-office-layout-1795937869911.json');
const OUT_PATH = path.join(
  ROOT,
  'client/atelier-planner/src/data/starter-workspace/atelieros-starter-workspace-v1.json',
);

const DEFAULT_STAFF_CONFIGS: Record<
  string,
  { name: string; model: string; harness: string; provider: string; shift: 'day' | 'evening' | 'night' }
> = {
  ceo_desk: { name: 'Marcus Vance', model: 'claude-3-5-sonnet', harness: 'opencode', provider: 'Anthropic', shift: 'day' },
  frontend_desk: { name: 'Alice Chen', model: 'glm-4', harness: 'opencode', provider: 'Zhipu', shift: 'day' },
  backend_desk: { name: 'Bob Smith', model: 'glm-4', harness: 'opencode', provider: 'Zhipu', shift: 'night' },
  qa_desk: { name: 'Charlie Day', model: 'gpt-4o', harness: 'opencode', provider: 'OpenAI', shift: 'night' },
  operations_desk: { name: 'Diana Prince', model: 'claude-3-5-haiku', harness: 'opencode', provider: 'Anthropic', shift: 'day' },
  research_desk: { name: 'Dr. Elena Rostova', model: 'o1-preview', harness: 'opencode', provider: 'OpenAI', shift: 'evening' },
  receptionist_desk: { name: 'Robin Banks', model: 'gpt-4o-mini', harness: 'opencode', provider: 'OpenAI', shift: 'night' },
};

const WORKSTATION_TYPES = new Set(['workstation_set', 'command_console', 'reception_desk']);

function inferZoneId(x: number, z: number): string {
  for (const r of ROOM_ZONES) {
    if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) return r.id;
  }
  if (x >= -2.9 && x <= 1.5 && z >= -16.8 && z <= 16.8) return 'corridor_spine';
  if (x > 1.35 && x <= 20.5 && z > -7.2 && z < -4.6) return 'hall_north_east';
  if (x > 1.35 && x <= 20.5 && z > 3.8 && z < 6.4) return 'hall_south_east';
  if (x >= -23.3 && x <= 23.3 && z >= -17.45 && z <= 17.45) return 'interior_common';
  return 'exterior_campus';
}

interface RawExportItem {
  type: string;
  position: { x: number; z: number };
  rotation: number;
  role?: string;
}

const raw = JSON.parse(fs.readFileSync(SOURCE_PATH, 'utf8')) as {
  version: string;
  exported: string;
  itemCount: number;
  items: RawExportItem[];
};

if (raw.version !== '1.1' || raw.itemCount !== 291 || raw.items.length !== 291) {
  throw new Error(`Unexpected export header: version=${raw.version}, itemCount=${raw.itemCount}, len=${raw.items.length}`);
}

const furniture: any[] = [];
const staff: any[] = [];
const countsByType: Record<string, number> = {};
let computedSeats = 0;
let computedTotalUsd = 0;

raw.items.forEach((entry, idx) => {
  const cat = ITEM_CATALOG[entry.type];
  if (!cat) throw new Error(`Missing ITEM_CATALOG entry for ${entry.type} at idx=${idx}`);

  const x = Number(entry.position.x.toFixed(6));
  const z = Number(entry.position.z.toFixed(6));
  const rotation = Number((entry.rotation ?? 0).toFixed(6));
  if (x < BOUNDS.minX || x > BOUNDS.maxX || z < BOUNDS.minZ || z > BOUNDS.maxZ) {
    throw new Error(`Out-of-bounds item #${idx} ${entry.type}: (${x}, ${z})`);
  }

  const distBrain = Math.hypot(x - BRAIN_ANCHOR.x, z - BRAIN_ANCHOR.z);
  const dy = distBrain <= 4.65 ? BRAIN_DAIS_Y : 0;
  const zoneId = inferZoneId(x, z);

  countsByType[entry.type] = (countsByType[entry.type] ?? 0) + 1;
  computedSeats += cat.seats;
  computedTotalUsd += cat.price;

  if (cat.role || entry.role) {
    const cfg = DEFAULT_STAFF_CONFIGS[entry.type];
    if (!cfg) throw new Error(`Missing staff default config for role type ${entry.type}`);
    staff.push({
      id: `swv1_role_${String(staff.length).padStart(2, '0')}`,
      exportIndex: idx,
      type: entry.type,
      role: entry.role ?? cat.role,
      x,
      z,
      rotation,
      dy,
      zoneId,
      config: cfg,
    });
  } else {
    furniture.push({
      id: `swv1_item_${String(furniture.length).padStart(3, '0')}`,
      exportIndex: idx,
      type: entry.type,
      x,
      z,
      rotation,
      dy,
      ws: WORKSTATION_TYPES.has(entry.type),
      zoneId,
    });
  }
});

const manifest = {
  presetId: 'atelier-starter-v1',
  presetVersion: '1.0.0',
  workspaceSchemaVersion: 1,
  sourceExportVersion: raw.version,
  sourceExportTimestamp: raw.exported,
  sourceFile: 'atelier-office-layout-1795937869911.json',
  authoritativeObjectCount: raw.items.length,
  furnitureCount: furniture.length,
  staffCount: staff.length,
  countsByType,
  computedCatalogTotals: {
    totalObjects: furniture.length + staff.length,
    furnitureObjects: furniture.length,
    staffObjects: staff.length,
    seats: computedSeats,
    estimatedTotalUsd: computedTotalUsd,
  },
  historicalAuditNote: {
    earlierVideoHudSeats: 143,
    earlierVideoHudEstimateUsd: 109350,
    legacyDefaultObjects: 197,
    legacyDefaultSeats: 146,
    legacyDefaultEstimateUsd: 109620,
    deltaReason:
      'Following the 11:42-11:45 screen recording (143 seats / $109,350), the user removed 3 workstation_set (-3 seats, -$2,850), 4 chairs (-4 seats, -$380), 2 round_table (-$960), and 5 plant_large (-$700), while adding 74 path_light (+$8,880), 32 plant (+$2,720), and 2 entrance_mat (+$280), producing the exact 291-object / 139-seat / $116,610 export at 2026-11-29T07:37:49.911Z.',
  },
  environment: {
    defaultViewMode: '3d',
    defaultCameraView: 'office',
    brandColor: '#C75D3F',
    brainPresetId: 'neural_violet',
    qualityTier: 'balanced',
    simulationTimeMinutes: 615,
    labelsVisible: true,
    doorsInitialState: 'closed',
  },
  furniture,
  staff,
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(
  `Generated ${OUT_PATH}: total=${manifest.computedCatalogTotals.totalObjects} (furniture=${furniture.length}, staff=${staff.length}), seats=${computedSeats}, estimatedTotal=$${computedTotalUsd}`,
);
