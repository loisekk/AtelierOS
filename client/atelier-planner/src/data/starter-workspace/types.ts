import type { AgentConfig, AgentStatus } from '../../features/ai-agents/types';
import type { BrainColorPresetId } from '../../features/simulation/brainPresets';
import type { QualityTier } from '../../features/simulation/qualitySettings';
import type { LayoutPreset } from '../../features/canvas/architecture/RoomFurnisher';

export const STARTER_PRESET_ID = 'atelier-starter-v1' as const;
export const STARTER_PRESET_VERSION = '1.0.0' as const;
export const WORKSPACE_SCHEMA_VERSION = 1 as const;

export interface StarterFurnitureItem {
  readonly id: string;
  readonly exportIndex: number;
  readonly type: string;
  readonly x: number;
  readonly z: number;
  readonly rotation: number;
  readonly dy: number;
  readonly ws: boolean;
  readonly zoneId: string;
}

export interface StarterStaffMember {
  readonly id: string;
  readonly exportIndex: number;
  readonly type: string;
  readonly role: string;
  readonly x: number;
  readonly z: number;
  readonly rotation: number;
  readonly dy: number;
  readonly zoneId: string;
  readonly config: AgentConfig;
}

export interface StarterWorkspaceEnvironment {
  readonly defaultViewMode: '3d' | '2d';
  readonly defaultCameraView: 'office' | 'ceo' | 'command' | 'knowledge' | 'top';
  readonly brandColor: string;
  readonly brainPresetId: BrainColorPresetId;
  readonly qualityTier: QualityTier;
  readonly simulationTimeMinutes: number;
  readonly labelsVisible: boolean;
  readonly doorsInitialState: 'closed' | 'open';
}

export interface StarterWorkspaceManifest {
  readonly presetId: typeof STARTER_PRESET_ID;
  readonly presetVersion: typeof STARTER_PRESET_VERSION;
  readonly workspaceSchemaVersion: typeof WORKSPACE_SCHEMA_VERSION;
  readonly sourceExportVersion: string;
  readonly sourceExportTimestamp: string;
  readonly sourceFile: string;
  readonly authoritativeObjectCount: number;
  readonly furnitureCount: number;
  readonly staffCount: number;
  readonly countsByType: Record<string, number>;
  readonly computedCatalogTotals: {
    readonly totalObjects: number;
    readonly furnitureObjects: number;
    readonly staffObjects: number;
    readonly seats: number;
    readonly estimatedTotalUsd: number;
  };
  readonly historicalAuditNote: {
    readonly earlierVideoHudSeats: number;
    readonly earlierVideoHudEstimateUsd: number;
    readonly legacyDefaultObjects: number;
    readonly legacyDefaultSeats: number;
    readonly legacyDefaultEstimateUsd: number;
    readonly deltaReason: string;
  };
  readonly environment: StarterWorkspaceEnvironment;
  readonly furniture: readonly StarterFurnitureItem[];
  readonly staff: readonly StarterStaffMember[];
}

export interface WorkspaceInitialization {
  initialized: boolean;
  starterPresetId: string;
  starterPresetVersion: string;
  workspaceSchemaVersion: number;
  initializedAt: string;
  updatedAt: string;
}

export interface PersistedWorkspaceItem {
  id: string;
  type: string;
  x: number;
  z: number;
  rotation: number;
  dy: number;
  ws?: boolean;
  role?: string;
  status?: AgentStatus;
  config?: AgentConfig;
}

export interface PersistedWorkspaceRecord {
  workspaceId: string;
  preset: LayoutPreset;
  initialization: WorkspaceInitialization;
  items: PersistedWorkspaceItem[];
}
