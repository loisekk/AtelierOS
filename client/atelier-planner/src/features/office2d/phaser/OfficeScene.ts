import Phaser from 'phaser';
import { ROOM_ZONES_2D, BOUNDS_2D, ROTUNDA_2D, DOOR_DEFS_2D, CAMPUS_WORLD } from './premium/planGeometry';
import { hitTestWorldPoint, projectAgents3DTo2D, projectItems3DTo2D } from '../renderer/hitTest';
import type { HitTarget } from '../renderer/hitTest';
import { bakeStaticPlan, PLAN_PPU, PLAN_WORLD } from './bakeStaticPlan';
import { floorTileLibrary } from './premium/floorTileLibrary';
import type { FloorLayerId } from './premium/paintFloorLayers';
import { doorAssetLibrary, isPointBlockedByClosedDoor, verifyCirculationGraph } from './premium/doorSystem';
import {
  CAMPUS_TILEMAP_CONFIG,
  DEPTH_BAND,
  EXTENDED_CAMPUS_BOUNDS,
  FAB_CAMPUS_TEXTURES,
  buildCampusEntities,
  buildCampusTilemapData,
  groundContactDepth,
  isCampusPointWalkable,
  wallMountDepth,
} from './premium/campusExterior';
import { getAssetDef, getLayoutAssetTexturesForPreload } from '../assets/atelierAssetRegistry';
import type { EditableFurnitureItem } from '../assets/atelierAssetRegistry';
import { AgentSprite } from './AgentSprite';
import { PetManager } from './PetCompanion';
import type { PetDef, PetSnapshot } from './PetCompanion';
import { HelperBotManager } from './HelperBotManager';
import type { HelperBotDef } from './HelperBotManager';
import { persist } from './persist';
import { doorRegistry } from '../../simulation/doorGraph';
import { BRAIN_COLOR_PRESETS, type BrainColorPresetId } from '../../simulation/brainPresets';
import { simulationTime } from '../../simulation/SimulationTimeService';
import { isAgentOnDuty } from '../../simulation/shiftSchedule';
import { evaluateEnvironmentAtTime } from '../../canvas/architecture/EnvironmentConfig';
import type { RoomId } from '../../canvas/architecture/SpatialConfig';
import { resolve2DSeatFacing } from '../../simulation/orientation';
import type { SpriteFacing2D } from '../../simulation/types';
import type { PerformanceMode } from '../../simulation/PerformanceGovernor';
import {
  buildFurnitureObstacleBoxes,
  findGridPath2D,
  resolveRoomOrAreaLabel,
  type ObstacleBox2D,
  type PathResult2D,
  type WorldPoint2D,
} from './navigation2d';
import { attachCanvasWheelListener } from '../evictionController';
import { isEditableKeyboardTarget } from '../../../platform/keyboardUtils';
import type {
  Agent2D,
  AgentRuntimeState2D,
  HelperBotCapability,
  HelperBotSnapshot,
  RuntimeMotionState2D,
} from '../types';
import type { PlacedItemMeta } from '../../ai-agents/types';

export interface OfficeSceneDeps {
  getAgents: () => Agent2D[];
  onSelect: (id: string | null) => void;
  onSelectBot?: (botId: string | null) => void;
  onHover: (hit: HitTarget | null, at: { x: number; y: number }) => void;
  getViewportInsets?: () => { insets: ViewportSafeInsets; fullscreen: boolean };
  onAgentRuntimeUpdate?: (agents: AgentRuntimeState2D[]) => void;
  onAgentAnchorsUpdate?: (
    anchors: Array<{ id: string; screenX: number; screenY: number; distance: number; visible: boolean }>,
  ) => void;
  onHelperBotsUpdate?: (bots: HelperBotSnapshot[]) => void;
  onNavigationNotice?: (message: string) => void;
  onReady?: () => void;
  softwareRenderer?: boolean;
}

export interface Office2DAppState {
  items: PlacedItemMeta[];
  selectedId: string | null;
  labelsVisible: boolean;
  zonesVisible: boolean;
  brainActive: boolean;
  brainPreset?: BrainColorPresetId;
  fireActive: boolean;
  pixelArtMode?: boolean;
  isConnected?: boolean;
  ceoPose?: { x: number; z: number; yaw2d: number; isFirstPerson: boolean; roomLabel: string } | null;
}

export interface ViewportSafeInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const TAU = Math.PI * 2;
const ROTUNDA_R = ROTUNDA_2D.rOuter; // 7.55
const ZOOM_MIN = 8.0;
const ZOOM_MAX = 46.0;
const BRAIN_ANCHOR_2D = { x: ROTUNDA_2D.cx, z: ROTUNDA_2D.daisCz }; // -0.05, -13.38
const MEETING_ANCHOR_2D = { x: 0.0, z: 7.4 };
const CAMPUS_CENTER_X = (CAMPUS_WORLD.minX + CAMPUS_WORLD.maxX) / 2; // 1.825
const CAMPUS_CENTER_Z = (CAMPUS_WORLD.minZ + CAMPUS_WORLD.maxZ) / 2; // 2.025

interface WorkstationAnchorDef {
  role: string;
  roomId: string;
  x: number;
  z: number;
  facing?: 'up' | 'down' | 'left' | 'right';
  name?: string;
}

interface DerivedSeat2D {
  id: string;
  roomId: string;
  chairX: number;
  chairZ: number;
  deskId: string | null;
  deskX: number | null;
  deskZ: number | null;
  asset: string;
  facing: SpriteFacing2D;
}

const ROLE_EXTRA_SLOTS: Record<string, Array<{ x: number; z: number; facing?: SpriteFacing2D }>> = {
  engineering: [
    { x: -12.85, z: -3.5, facing: 'right' },
    { x: 10.1, z: -5.05, facing: 'down' },
    { x: 15.0, z: -5.05, facing: 'down' },
    { x: 15.0, z: -1.2, facing: 'down' },
  ],
  design: [
    { x: -15.7, z: 0.35, facing: 'right' },
    { x: -14.3, z: 1.6, facing: 'up' },
    { x: 19.8, z: -1.2, facing: 'down' },
  ],
  qa: [
    { x: -9.5, z: 1.0, facing: 'down' },
    { x: 15.0, z: -1.2, facing: 'down' },
    { x: 19.8, z: -1.2, facing: 'down' },
  ],
  research: [
    { x: -18.1, z: 12.65, facing: 'up' },
    { x: -15.3, z: 13.45, facing: 'left' },
    { x: -12.8, z: 11.45, facing: 'up' },
  ],
  operations: [
    { x: -0.05, z: -0.05, facing: 'up' },
    { x: 1.85, z: -2.05, facing: 'down' },
  ],
  marketing: [
    { x: 19.8, z: -1.2, facing: 'down' },
    { x: 10.0, z: -1.2, facing: 'down' },
  ],
  receptionist: [
    { x: 1.8, z: 15.25, facing: 'down' },
  ],
  ceo: [
    { x: -15.1, z: -12.95, facing: 'down' },
  ],
};

const DEFAULT_WORKSTATION_MAP_2D: Record<string, { x: number; z: number; facing?: string }> = {
  ceo: { x: -15.35, z: -16.75, facing: 'down' },
  engineering: { x: -17.15, z: -4.9, facing: 'down' },
  qa: { x: -10.8, z: 1.0, facing: 'down' },
  design: { x: -18.2, z: 0.0, facing: 'down' },
  operations: { x: -0.05, z: -2.05, facing: 'down' },
  research: { x: -18.1, z: 10.15, facing: 'down' },
  marketing: { x: 19.6, z: -5.05, facing: 'down' },
  receptionist: { x: -0.02, z: 15.25, facing: 'down' },
};

const PRESET_DESTINATIONS_2D: Record<string, { x: number; z: number; label: string }> = {
  meeting_table: { x: 0.0, z: 9.8, label: 'Meeting Room' },
  knowledge_center: { x: -16.5, z: 11.4, label: 'Knowledge Hub' },
  ceo_center: { x: -2.2, z: -10.8, label: 'CEO Brain Core' },
  ai_club: { x: 15.2, z: 12.2, label: 'AI Club Lounge' },
  pond_bridge: { x: 35.8, z: -7.05, label: 'Pond Wooden Bridge' },
};

const WALK_SPEED_2D = 4.2;

interface RuntimeAgent2D {
  id: string;
  name: string;
  role: string;
  matchedRole: string;
  x: number;
  z: number;
  seated: boolean;
  facing?: Agent2D['facing'];
  homeSeat: { x: number; z: number; facing?: Agent2D['facing'] };
  engineStatus: Agent2D['status'];
  motionState: RuntimeMotionState2D;
  path: WorldPoint2D[];
  targetPoint: WorldPoint2D | null;
  targetKind: 'point' | 'workstation' | null;
  targetLabel: string | null;
  targetWorkstation: { x: number; z: number; facing?: Agent2D['facing'] } | null;
  blockedReason: string | null;
  blockingDoorId: string | null;
  pendingGoal: WorldPoint2D | null;
  pendingTargetKind: 'point' | 'workstation' | null;
  lastProgressAt: number;
  lastProgressX: number;
  lastProgressZ: number;
  rerouteCount: number;
}

export class OfficeScene extends Phaser.Scene {
  private deps: OfficeSceneDeps;
  private state: Office2DAppState = {
    items: [],
    selectedId: null,
    labelsVisible: true,
    zonesVisible: false,
    brainActive: false,
    brainPreset: 'neural_violet',
    fireActive: false,
    pixelArtMode: true,
  };
  private outdoorTileLayer: Phaser.Tilemaps.TilemapLayer | null = null;
  private campusEntities: Phaser.GameObjects.GameObject[] = [];
  private campusCanopies: Array<{
    img: Phaser.GameObjects.Image;
    baseX: number;
    baseZ: number;
    phase: number;
    speed: number;
    ampX: number;
    ampZ: number;
  }> = [];
  private campusLampGlows: Array<{ img: Phaser.GameObjects.Image; baseAlpha: number; phase: number }> = [];
  private atmosphereOverlay: Phaser.GameObjects.Rectangle | null = null;
  private roomLightZones = new Map<RoomId, Phaser.GameObjects.Rectangle>();
  private last2DBgHex = '';
  private pondDetailsSprite: Phaser.GameObjects.Sprite | Phaser.GameObjects.Image | null = null;
  private exteriorImage: Phaser.GameObjects.Image | null = null;
  private floorLayerImages = new Map<FloorLayerId, Phaser.GameObjects.Image>();
  private architectureImage: Phaser.GameObjects.Image | null = null;
  private doorLayer: Phaser.GameObjects.Container | null = null;
  private doorSprites = new Map<string, Phaser.GameObjects.Image>();
  private openDoorIds = new Set<string>(
    DOOR_DEFS_2D.filter(d => d.defaultState === 'open').map(d => d.id),
  );
  private furnitureSprites: Array<Phaser.GameObjects.Image | Phaser.GameObjects.Sprite> = [];
  private placedNpcSprites: Array<{ sprite: Phaser.GameObjects.Sprite; x: number; z: number; replacesRole?: string }> = [];
  private layoutFurniture: EditableFurnitureItem[] = [];
  private layoutPets: PetDef[] = [];
  private layoutBots: HelperBotDef[] = [];
  private workstationMap: Record<string, { x: number; z: number; facing?: string }> = { ...DEFAULT_WORKSTATION_MAP_2D };
  private derivedSeats2D: DerivedSeat2D[] = [];
  private doorUnsub2D: (() => void) | null = null;
  private syncingDoorFromRegistry = false;
  private petManager: PetManager | null = null;
  private botManager: HelperBotManager | null = null;
  private plaqueLayer: Phaser.GameObjects.Container | null = null;
  private plaquesForcedHidden = false;
  private brainPixelSprite: Phaser.GameObjects.Sprite | null = null;
  private neonClubSign: Phaser.GameObjects.Image | null = null;
  private camMode: 'default' | 'full_campus' = 'default';
  private viewportInsets: ViewportSafeInsets = { left: 0, right: 0, top: 0, bottom: 0 };
  private fullscreenLocked = false;
  private camFocusX = CAMPUS_CENTER_X;
  private camFocusZ = CAMPUS_CENTER_Z;
  private camTargetFocusX = CAMPUS_CENTER_X;
  private camTargetFocusZ = CAMPUS_CENTER_Z;
  private camTargetZoom = 18.0;
  private camOverviewZoom = 18.0;
  private camMinZoom = 12.0;
  private dragActive = false;
  private dragMoved = false;
  private dragStartScreenX = 0;
  private dragStartScreenY = 0;
  private dragStartTargetX = CAMPUS_CENTER_X;
  private dragStartTargetZ = CAMPUS_CENTER_Z;
  private panKeys?: {
    w: Phaser.Input.Keyboard.Key;
    a: Phaser.Input.Keyboard.Key;
    s: Phaser.Input.Keyboard.Key;
    d: Phaser.Input.Keyboard.Key;
    up: Phaser.Input.Keyboard.Key;
    down: Phaser.Input.Keyboard.Key;
    left: Phaser.Input.Keyboard.Key;
    right: Phaser.Input.Keyboard.Key;
  };
  private bakedKeys: string[] = [];
  private bakeSeq = 0;
  private created = false;
  private zoneFx!: Phaser.GameObjects.Graphics;
  private hoverFx!: Phaser.GameObjects.Graphics;
  private hoveredRoomId: string | null = null;
  private fx!: Phaser.GameObjects.Graphics;
  private brainCore!: Phaser.GameObjects.Image;
  private brainGlow!: Phaser.GameObjects.Image;
  private brainDots: Phaser.GameObjects.Image[] = [];
  private sprites = new Map<string, AgentSprite>();
  private ceoDeskSprite?: AgentSprite;
  private runtimeAgents = new Map<string, RuntimeAgent2D>();
  private navFurnBoxes: ObstacleBox2D[] = [];
  private draggingAgentId: string | null = null;
  private draggingBotId: string | null = null;
  private lastNativeDragEndAt = -1000;
  private selectedBotId: string | null = null;
  private dragPreviewGoal: WorldPoint2D | null = null;
  private dragPreviewPath: PathResult2D | null = null;
  private lastPreviewCalcAt = 0;
  private loopSleeping = false;
  private pausedByView = false;
  private performanceMode: PerformanceMode = 'office_interactive';
  private labelLayer!: Phaser.GameObjects.Container;
  private labelSyncAt = 0;
  private lastPersist = 0;
  private lastCamW = 0;
  private lastCamH = 0;
  private wakeFrames = 24;
  private lastExtTint = -1;
  private idleWakeTimer: number | null = null;
  private detachWakeListeners: (() => void) | null = null;
  private attachGlobalWakeKey: (() => void) | null = null;
  private detachGlobalWakeKey: (() => void) | null = null;
  private pendingLazyTextures = new Set<string>();
  private lastSourceItemsRef: PlacedItemMeta[] | null = null;
  private hitItems2D: PlacedItemMeta[] = [];
  private lastBadgeAnchorSig2D = '';
  private lastBadgeAnchorEmitAt2D = 0;

  constructor(deps: OfficeSceneDeps) {
    super('office');
    this.deps = deps;
  }

  preload(): void {
    const loadedKeys = new Set<string>();
    const loadImg = (key: string, url: string) => {
      if (loadedKeys.has(key)) return;
      loadedKeys.add(key);
      this.load.image(key, url);
    };

    // 1. Crisp Unclipped Room Architectural Plaques (200x38)
    const rooms = [
      'home_workspace', 'brain_chamber', 'showcase',
      'agent_space', 'command_hub', 'office_floor',
      'knowledge_hub', 'meeting_room', 'reception', 'ai_club',
    ];
    for (const r of rooms) {
      loadImg(`ui_plaque_${r}`, `/assets/pixel-world/ui/${r}_plaque.png`);
    }

    // 2. Layout JSON (load first so only active starter/custom sprites are preloaded)
    const campusSprites = [
      'outdoor_tileset', 'pond_water', 'pond_lilies_koi', 'bridge_wooden', 'west_info_kiosk', 'north_trellis_arch',
      'flowerbed_planter', 'flower_hedge_strip', 'park_bench_h', 'park_bench_v', 'campus_boulder',
      'lamp_post_amber', 'lamp_post_white', 'lamp_glow', 'bush_cluster', 'shrub_small',
      'tree_oak_lg_trunk', 'tree_oak_lg_canopy', 'tree_oak_md_trunk', 'tree_oak_md_canopy',
      'tree_oak_sm_trunk', 'tree_oak_sm_canopy',
      ...FAB_CAMPUS_TEXTURES,
    ];
    const campusKeySet = new Set<string>(campusSprites);

    this.load.once(
      'filecomplete-json-office_layout_data',
      (_key: string, _type: string, layoutData: { rooms?: Array<{ furniture?: EditableFurnitureItem[] }> }) => {
        for (const asset of getLayoutAssetTexturesForPreload(layoutData, campusKeySet)) {
          loadImg(asset.id, asset.url);
        }
      },
    );
    this.load.json('office_layout_data', '/data/atelieros-2d-layout.json');

    // 3. Environmental Effects & Animated Spritesheets
    this.load.spritesheet('ceo_brain_pulse_sheet', '/assets/pixel-world/effects/ceo_brain_pulse_sheet.png', {
      frameWidth: 64, frameHeight: 64,
    });
    this.load.spritesheet('p2_ai_bot_sheet', '/assets/pixel-world/furniture/p2_ai_bot_sheet.png', {
      frameWidth: 32, frameHeight: 32,
    });
    for (const petSheet of [
      'pet_cat_ginger',
      'pet_cat_calico',
      'pet_dog_office',
      'pet_dog_husky',
      'wildlife_sparrow',
      'wildlife_duck',
      'wildlife_squirrel',
    ]) {
      this.load.spritesheet(petSheet, `/assets/pixel-world/pets/${petSheet}.png`, {
        frameWidth: 32, frameHeight: 32,
      });
    }
    this.load.spritesheet('pond_water_sheet', '/assets/pixel-world/campus/pond_water_sheet.png', {
      frameWidth: 220, frameHeight: 380,
    });
    this.load.spritesheet('pond_koi_sheet', '/assets/pixel-world/campus/pond_koi_sheet.png', {
      frameWidth: 220, frameHeight: 380,
    });
    loadImg('ai_club_neon', '/assets/pixel-world/effects/ai_club_neon.png');
    loadImg('ceo_brain_large', '/assets/pixel-world/effects/ceo_brain_large.png');

    // 4. Upgraded 48x48 Character Spritesheets (8 agent archetypes + 4 coworkers)
    const characters = [
      'ceo', 'engineering', 'research', 'design', 'qa', 'operations', 'marketing', 'receptionist',
      'coworker_a', 'coworker_b', 'coworker_c', 'coworker_d',
    ];
    for (const c of characters) {
      this.load.spritesheet(`char_${c}`, `/assets/pixel-world/characters/${c}/spritesheet.png`, {
        frameWidth: 48, frameHeight: 48,
      });
    }

    // 5. Outdoor Campus 16x16 Tileset & Sprites (including pixel-converted green Fab oaks/shrubs)
    for (const cs of campusSprites) {
      loadImg(cs, `/assets/pixel-world/campus/${cs}.png`);
    }
  }

  create(): void {
    this.registerAnimations();
    this.zoneFx = this.add.graphics().setDepth(2);
    this.hoverFx = this.add.graphics().setDepth(2.05);
    this.fx = this.add.graphics().setDepth(7.1);

    this.rebake(false);
    this.buildOutdoorCampus();
    this.buildDoors();
    this.buildBrain();
    this.buildFurniture();
    this.buildPets();
    this.buildHelperBots();
    this.buildPlaques();
    this.buildLabels();
    for (const r of ROOM_ZONES_2D) {
      if (r.id === 'brain_chamber') continue;
      const cx = (r.minX + r.maxX) * 0.5;
      const cz = (r.minZ + r.maxZ) * 0.5;
      const w = r.maxX - r.minX;
      const h = r.maxZ - r.minZ;
      const rect = this.add.rectangle(cx, cz, w, h, 0xffe0a3, 1).setAlpha(0).setDepth(1.55);
      this.roomLightZones.set(r.id as RoomId, rect);
    }
    this.atmosphereOverlay = this.add.rectangle(0, 0, 260, 260, 0x121e36, 1).setAlpha(0).setDepth(6.3);
    this.plaqueLayer?.setVisible(this.state.labelsVisible && !this.plaquesForcedHidden);

    this.created = true;

    const cam = this.cameras.main;
    // Dark Charcoal theme matching AtelierOS shell
    cam.setBackgroundColor('#201F2B');
    // Keep camera roundPixels disabled in 1-unit meter world space (zoom ~20x):
    // Phaser MultiPipeline floors srcX/srcY to integer world units when true, causing 20px jumps.
    // All textures use FilterMode.NEAREST + pixelArt: true for crisp nearest-neighbor alignment.
    cam.setRoundPixels(false);

    // Read live safe UI insets before first camera fit so zero frame jump occurs on open
    if (this.deps.getViewportInsets && this.camMode !== 'full_campus') {
      const initial = this.deps.getViewportInsets();
      this.viewportInsets = initial.insets;
      this.fullscreenLocked = initial.fullscreen;
    }

    // Enforce Locked Frame Safe-Viewport Overview Camera
    this.fitCamera();
    this.lastCamW = cam.width;
    this.lastCamH = cam.height;
    let readyEmitted = false;
    this.game?.events?.once('postrender', () => {
      if (!readyEmitted) {
        readyEmitted = true;
        this.deps.onReady?.();
      }
    });
    this.wakeLoop(14);

    if (this.input.keyboard) {
      this.panKeys = {
        w: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W, false),
        a: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A, false),
        s: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S, false),
        d: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D, false),
        up: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.UP, false),
        down: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.DOWN, false),
        left: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT, false),
        right: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT, false),
      };
    }

    // Locked-Frame Interactive Pointer Camera vs Native Draggable Employees
    this.input.dragDistanceThreshold = 8;

    this.input.on('dragstart', (p: Phaser.Input.Pointer, gameObject: Phaser.GameObjects.GameObject) => {
      const aid = gameObject.getData('agentId') as string | undefined;
      const bid = gameObject.getData('botId') as string | undefined;
      if (!aid && !bid) return;
      this.dragActive = false;
      this.dragMoved = false;
      this.dragStartScreenX = p.x;
      this.dragStartScreenY = p.y;
      const [wx, wz] = this.pointerWorld(p);
      if (aid) {
        this.draggingAgentId = aid;
        this.draggingBotId = null;
        this.selectedBotId = null;
        this.deps.onSelectBot?.(null);
        this.deps.onSelect(aid);
        this.updateDragPreview(aid, wx, wz, true);
      } else if (bid) {
        this.draggingBotId = bid;
        this.draggingAgentId = null;
        this.selectedBotId = bid;
        this.deps.onSelect(null);
        this.deps.onSelectBot?.(bid);
        this.lastPreviewCalcAt = this.time.now;
        this.dragPreviewGoal = { x: wx, z: wz };
        this.dragPreviewPath = this.botManager?.previewPath(
          bid,
          wx,
          wz,
          this.openDoorIds,
          this.navFurnBoxes,
          this.getEmployeeNavSnapshots(),
        ) ?? null;
      }
    });

    this.input.on('drag', (p: Phaser.Input.Pointer, gameObject: Phaser.GameObjects.GameObject) => {
      const aid = gameObject.getData('agentId') as string | undefined;
      const bid = gameObject.getData('botId') as string | undefined;
      if (aid && this.draggingAgentId === aid) {
        // Keep glyph anchored to true physical location — preview only, NO teleport during drag!
        const rt = this.runtimeAgents.get(aid);
        if (rt && 'setPosition' in gameObject && typeof (gameObject as Phaser.GameObjects.Sprite).setPosition === 'function') {
          (gameObject as Phaser.GameObjects.Sprite).setPosition(rt.x, rt.z);
        }
        const [wx, wz] = this.pointerWorld(p);
        this.updateDragPreview(aid, wx, wz, false);
        return;
      }
      if (bid && this.draggingBotId === bid) {
        const snap = this.botManager?.getSnapshotById(bid);
        if (snap && 'setPosition' in gameObject && typeof (gameObject as Phaser.GameObjects.Sprite).setPosition === 'function') {
          (gameObject as Phaser.GameObjects.Sprite).setPosition(snap.x, snap.z);
        }
        const [wx, wz] = this.pointerWorld(p);
        const now = this.time.now;
        if (now - this.lastPreviewCalcAt >= 65) {
          this.lastPreviewCalcAt = now;
          this.dragPreviewGoal = { x: wx, z: wz };
          this.dragPreviewPath = this.botManager?.previewPath(
            bid,
            wx,
            wz,
            this.openDoorIds,
            this.navFurnBoxes,
            this.getEmployeeNavSnapshots(),
          ) ?? null;
        }
      }
    });

    this.input.on('dragend', (p: Phaser.Input.Pointer, gameObject: Phaser.GameObjects.GameObject) => {
      const aid = gameObject.getData('agentId') as string | undefined;
      const bid = gameObject.getData('botId') as string | undefined;
      const distPx = Math.hypot(p.x - this.dragStartScreenX, p.y - this.dragStartScreenY);
      const [wx, wz] = this.pointerWorld(p);
      if (aid) {
        const rt = this.runtimeAgents.get(aid);
        if (rt && 'setPosition' in gameObject && typeof (gameObject as Phaser.GameObjects.Sprite).setPosition === 'function') {
          (gameObject as Phaser.GameObjects.Sprite).setPosition(rt.x, rt.z);
        }
        this.draggingAgentId = null;
        this.dragPreviewGoal = null;
        this.dragPreviewPath = null;
        if (distPx >= 8) {
          this.lastNativeDragEndAt = this.time.now;
          this.commandMoveAgent(aid, wx, wz);
        }
      } else if (bid) {
        const snap = this.botManager?.getSnapshotById(bid);
        if (snap && 'setPosition' in gameObject && typeof (gameObject as Phaser.GameObjects.Sprite).setPosition === 'function') {
          (gameObject as Phaser.GameObjects.Sprite).setPosition(snap.x, snap.z);
        }
        this.draggingBotId = null;
        this.dragPreviewGoal = null;
        this.dragPreviewPath = null;
        if (distPx >= 8) {
          this.lastNativeDragEndAt = this.time.now;
          this.commandMoveHelperBot(bid, wx, wz);
        }
      }
    });

    this.input.on('pointerdown', (p: Phaser.Input.Pointer, currentlyOver: Phaser.GameObjects.GameObject[]) => {
      if (this.camMode === 'full_campus') return;
      // Do NOT start camera pan when pressing on a draggable employee or interactive entity
      if (currentlyOver.some(g => Boolean(g.getData('agentId') || g.getData('botId')))) {
        this.dragActive = false;
        this.dragMoved = false;
        return;
      }
      const [wx, wz] = this.pointerWorld(p);
      const hit = hitTestWorldPoint(
        this.frameForHit(),
        wx,
        wz,
        this.petManager?.getPetsSnapshot() ?? [],
        this.botManager?.getSnapshots() ?? [],
      );
      if (hit?.kind === 'agent' || hit?.kind === 'bot') {
        this.dragActive = false;
        this.dragMoved = false;
        return;
      }
      this.dragActive = true;
      this.dragMoved = false;
      this.dragStartScreenX = p.x;
      this.dragStartScreenY = p.y;
      this.dragStartTargetX = this.camTargetFocusX;
      this.dragStartTargetZ = this.camTargetFocusZ;
    });

    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      const moved = this.dragMoved;
      this.dragActive = false;
      this.dragMoved = false;
      if (moved || this.draggingAgentId || this.draggingBotId || (this.time.now - this.lastNativeDragEndAt) < 120) return;

      // Preserve exact world-space click coordinates at any zoom/pan level
      // Priority: agent > bot > pet > door > command selected move (Right/Shift-click) > workstation > clear selection
      const [wx, wz] = this.pointerWorld(p);
      const hit = hitTestWorldPoint(
        this.frameForHit(),
        wx,
        wz,
        this.petManager?.getPetsSnapshot() ?? [],
        this.botManager?.getSnapshots() ?? [],
      );
      if (hit?.kind === 'pet') {
        this.petManager?.interact(hit.id);
        this.deps.onHover(hit, { x: p.x, y: p.y });
        return;
      }
      if (hit?.kind === 'agent') {
        this.selectHelperBot(null);
        this.deps.onSelect(hit.id);
        return;
      }
      if (hit?.kind === 'bot' && !p.rightButtonReleased()) {
        this.deps.onSelect(null);
        this.selectHelperBot(hit.id);
        return;
      }

      const clickedDoor = DOOR_DEFS_2D.find(
        d => d.kind !== 'side_portal'
          && Math.abs(wx - d.x) <= d.width * 0.52
          && Math.abs(wz - d.z) <= d.height * 0.55,
      );
      if (clickedDoor && !p.rightButtonReleased()) {
        this.toggleDoor(clickedDoor.id);
        return;
      }

      // Shift+Left-click or Right-click anywhere commands currently selected employee or helper bot
      const isMoveGesture = p.rightButtonReleased() || Boolean((p.event as MouseEvent | undefined)?.shiftKey);
      if (isMoveGesture && this.state.selectedId && this.runtimeAgents.has(this.state.selectedId)) {
        this.commandMoveAgent(this.state.selectedId, wx, wz);
        return;
      }
      if (isMoveGesture && this.selectedBotId && this.botManager?.hasBot(this.selectedBotId)) {
        this.commandMoveHelperBot(this.selectedBotId, wx, wz);
        return;
      }

      if (hit?.kind === 'workstation' || hit?.kind === 'display') {
        this.selectHelperBot(null);
        this.deps.onSelect(hit.id);
      } else {
        this.selectHelperBot(null);
        this.deps.onSelect(null);
      }
    });

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (this.dragActive && p.isDown && this.camMode === 'default') {
        const dxScreen = p.x - this.dragStartScreenX;
        const dyScreen = p.y - this.dragStartScreenY;
        if (Math.hypot(dxScreen, dyScreen) > 5) {
          this.dragMoved = true;
        }
        if (this.dragMoved) {
          const z = Math.max(1, cam.zoom);
          this.camTargetFocusX = this.dragStartTargetX - dxScreen / z;
          this.camTargetFocusZ = this.dragStartTargetZ - dyScreen / z;
          this.clampCameraTargets();
        }
      }

      const [wx, wz] = this.pointerWorld(p);
      const hit = hitTestWorldPoint(
        this.frameForHit(),
        wx,
        wz,
        this.petManager?.getPetsSnapshot() ?? [],
        this.botManager?.getSnapshots() ?? [],
      );
      const nextRoom = this.state.labelsVisible && hit?.kind === 'room' ? hit.id : null;
      if (nextRoom !== this.hoveredRoomId) {
        this.hoveredRoomId = nextRoom;
        this.drawHoverHighlight();
      }
      this.deps.onHover(hit, { x: p.x, y: p.y });
    });

    this.input.on('pointerout', () => {
      this.dragActive = false;
      this.dragMoved = false;
      if (this.hoveredRoomId !== null) {
        this.hoveredRoomId = null;
        this.drawHoverHighlight();
      }
      this.deps.onHover(null, { x: -1, y: -1 });
    });

    this.doorUnsub2D = doorRegistry.subscribe((doorId, isOpen) => {
      if (!this.created || this.syncingDoorFromRegistry) return;
      if (this.openDoorIds.has(doorId) !== isOpen) {
        this.applyDoorState2D(doorId, isOpen, false);
      }
    });

    const onTeardown = () => {
      this.persistCamera();
      this.cleanupLifecycle();
    };
    this.events.once('shutdown', onTeardown);
    this.events.once('destroy', onTeardown);
    this.drawZones();

    const canvasEl = this.game?.canvas;
    const onWake = () => this.wakeLoop(18);
    let lastHoverWake = 0;
    const onWakeHover = (ev: PointerEvent) => {
      if (ev.buttons !== 0) {
        this.wakeLoop(12);
        return;
      }
      const nowMs = performance.now();
      if (nowMs - lastHoverWake > 140) {
        lastHoverWake = nowMs;
        this.wakeLoop(4);
      }
    };
    const onWakeKey = (ev: KeyboardEvent) => {
      if (isEditableKeyboardTarget(ev)) return;
      const k = ev.key.toLowerCase();
      if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k.startsWith('arrow') || k === 'r' || k === 'f' || k === '0' || k === '=' || k === '+' || k === '-') {
        this.wakeLoop(18);
      }
    };
    const onResizeWake = () => this.wakeLoop(10);
    this.detachWakeListeners?.();
    let detachCanvasWheel: (() => void) | null = null;
    if (canvasEl) {
      canvasEl.addEventListener('pointerdown', onWake, { passive: true });
      canvasEl.addEventListener('pointermove', onWakeHover, { passive: true });
      detachCanvasWheel = attachCanvasWheelListener(
        canvasEl,
        () => this.created && !this.pausedByView,
        (domEv) => {
          const rect = canvasEl.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return;
          const px = (domEv.clientX - rect.left) * (this.scale.width / rect.width);
          const py = (domEv.clientY - rect.top) * (this.scale.height / rect.height);
          if (this.camMode === 'full_campus') {
            this.camMode = 'default';
            this.recomputeOverviewZoom();
          }
          const safe = this.getSafeViewport(cam);
          const curZoom = this.camTargetZoom;
          const sensitivity = domEv.ctrlKey ? 0.0065 : 0.0014;
          const nextZoom = Phaser.Math.Clamp(
            curZoom * Math.exp(-domEv.deltaY * sensitivity),
            this.camMinZoom,
            ZOOM_MAX,
          );
          if (Math.abs(nextZoom - curZoom) < 1e-4) return;

          // Pin the world point under cursor while smoothly zooming toward pointer
          const before = this.screenToWorldAt(px, py, this.camTargetFocusX, this.camTargetFocusZ, curZoom, cam);
          this.camTargetZoom = nextZoom;
          this.camTargetFocusX = before.x - (px - safe.safeCx) / nextZoom;
          this.camTargetFocusZ = before.z - (py - safe.safeCy) / nextZoom;
          this.clampCameraTargets();
          this.wakeLoop(18);
        },
      );
    }
    let keyListenerAttached = false;
    this.attachGlobalWakeKey = () => {
      if (keyListenerAttached) return;
      window.addEventListener('keydown', onWakeKey);
      keyListenerAttached = true;
    };
    this.detachGlobalWakeKey = () => {
      if (!keyListenerAttached) return;
      window.removeEventListener('keydown', onWakeKey);
      keyListenerAttached = false;
    };
    if (!this.pausedByView) {
      this.attachGlobalWakeKey();
    }
    this.scale.on('resize', onResizeWake);
    this.detachWakeListeners = () => {
      detachCanvasWheel?.();
      detachCanvasWheel = null;
      if (canvasEl) {
        canvasEl.removeEventListener('pointerdown', onWake);
        canvasEl.removeEventListener('pointermove', onWakeHover);
      }
      this.detachGlobalWakeKey?.();
      this.scale.off('resize', onResizeWake);
    };
    if (this.pausedByView) {
      if (this.input?.keyboard) this.input.keyboard.enabled = false;
      this.loopSleeping = true;
      this.game?.loop?.sleep();
    } else {
      this.wakeLoop(24);
    }

    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__office2d = this;
    }
  }

  private registerAnimations(): void {
    if (this.textures.exists('ceo_brain_pulse_sheet') && !this.anims.exists('ceo_brain_pulse')) {
      this.anims.create({
        key: 'ceo_brain_pulse',
        frames: this.anims.generateFrameNumbers('ceo_brain_pulse_sheet', { start: 0, end: 7 }),
        frameRate: 6,
        repeat: -1,
      });
    }

    if (this.textures.exists('p2_ai_bot_sheet')) {
      const botTex = this.textures.get('p2_ai_bot_sheet');
      if (botTex) botTex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      const botAnims = [
        { key: 'bot_idle', start: 0, end: 3, frameRate: 4 },
        { key: 'bot_walk_down', start: 4, end: 7, frameRate: 7 },
        { key: 'bot_walk_up', start: 8, end: 11, frameRate: 7 },
        { key: 'bot_walk_left', start: 12, end: 15, frameRate: 7 },
        { key: 'bot_walk_right', start: 16, end: 19, frameRate: 7 },
        { key: 'bot_assist', start: 20, end: 23, frameRate: 6 },
        { key: 'bot_work', start: 20, end: 23, frameRate: 6 },
        { key: 'bot_deliver', start: 24, end: 27, frameRate: 6 },
        { key: 'bot_celebrate', start: 28, end: 31, frameRate: 6 },
      ];
      for (const ba of botAnims) {
        if (!this.anims.exists(ba.key)) {
          this.anims.create({
            key: ba.key,
            frames: this.anims.generateFrameNumbers('p2_ai_bot_sheet', { start: ba.start, end: ba.end }),
            frameRate: ba.frameRate,
            repeat: -1,
          });
        }
      }
    }

    const characters = [
      'ceo', 'engineering', 'research', 'design', 'qa', 'operations', 'marketing', 'receptionist',
      'coworker_a', 'coworker_b', 'coworker_c', 'coworker_d',
    ];
    for (const c of characters) {
      const texKey = `char_${c}`;
      if (!this.textures.exists(texKey)) continue;
      const cTex = this.textures.get(texKey);
      if (cTex) cTex.setFilter(Phaser.Textures.FilterMode.NEAREST);

      const animDefs: Array<{ key: string; start: number; end: number; frameRate: number; repeat?: number }> = [
        { key: `${c}_idle`, start: 0, end: 3, frameRate: 4 },
        { key: `${c}_walk_down`, start: 4, end: 7, frameRate: 7 },
        { key: `${c}_walk_up`, start: 8, end: 11, frameRate: 7 },
        { key: `${c}_walk_left`, start: 12, end: 15, frameRate: 7 },
        { key: `${c}_walk_right`, start: 16, end: 19, frameRate: 7 },
        { key: `${c}_type`, start: 20, end: 23, frameRate: 6 },
        { key: `${c}_think`, start: 24, end: 27, frameRate: 4 },
        { key: `${c}_read`, start: 28, end: 31, frameRate: 4 },
        { key: `${c}_interact`, start: 32, end: 35, frameRate: 5 },
        { key: `${c}_sit`, start: 36, end: 39, frameRate: 3 },
        { key: `${c}_celebrate`, start: 40, end: 43, frameRate: 6 },
        { key: `${c}_type_up`, start: 44, end: 47, frameRate: 6 },
        { key: `${c}_sit_down`, start: 48, end: 51, frameRate: 9, repeat: 0 },
        { key: `${c}_stand_up`, start: 52, end: 55, frameRate: 9, repeat: 0 },
      ];

      for (const a of animDefs) {
        if (!this.anims.exists(a.key)) {
          this.anims.create({
            key: a.key,
            frames: this.anims.generateFrameNumbers(texKey, { start: a.start, end: a.end }),
            frameRate: a.frameRate,
            repeat: a.repeat ?? -1,
          });
        }
      }
    }

    if (this.textures.exists('pond_water_sheet') && !this.anims.exists('pond_water_loop')) {
      const pwt = this.textures.get('pond_water_sheet');
      if (pwt) pwt.setFilter(Phaser.Textures.FilterMode.NEAREST);
      this.anims.create({
        key: 'pond_water_loop',
        frames: this.anims.generateFrameNumbers('pond_water_sheet', { start: 0, end: 3 }),
        frameRate: 2.2,
        repeat: -1,
      });
    }
    if (this.textures.exists('pond_koi_sheet') && !this.anims.exists('pond_koi_loop')) {
      const pkt = this.textures.get('pond_koi_sheet');
      if (pkt) pkt.setFilter(Phaser.Textures.FilterMode.NEAREST);
      this.anims.create({
        key: 'pond_koi_loop',
        frames: this.anims.generateFrameNumbers('pond_koi_sheet', { start: 0, end: 3 }),
        frameRate: 3.0,
        repeat: -1,
      });
    }

    PetManager.registerAnimations(this);
  }

  public wakeLoop(frames = 14): void {
    if (this.pausedByView) return;
    this.wakeFrames = Math.max(this.wakeFrames, frames);
    if (this.idleWakeTimer !== null) {
      window.clearTimeout(this.idleWakeTimer);
      this.idleWakeTimer = null;
    }
    if (typeof document !== 'undefined' && document.hidden) return;
    this.loopSleeping = false;
    this.game?.loop?.wake();
  }

  /** Phase 10.1: apply centralized PerformanceGovernor mode using Phaser 3.90 pause/sleep lifecycle. */
  public setPerformanceMode(mode: PerformanceMode): void {
    this.performanceMode = mode;
    const isInteractive = mode === 'office_interactive';
    this.setPausedByView(!isInteractive);
    const mgr = this.game?.scene;
    if (!mgr || !this.created) return;
    const key = this.scene?.key || 'office';
    if (mode === 'modal_interaction') {
      // Keep the static 2D office frame visible while suspending updates.
      if (this.sys?.isSleeping?.()) mgr.wake(key);
      if (!this.sys?.isPaused?.()) mgr.pause(key);
      return;
    }
    if (!isInteractive) {
      if (!this.sys?.isSleeping?.()) mgr.sleep(key);
      return;
    }
    if (this.sys?.isSleeping?.()) mgr.wake(key);
    if (this.sys?.isPaused?.()) mgr.resume(key);
  }

  public getPerformanceState(): {
    mode: PerformanceMode;
    pausedByView: boolean;
    loopSleeping: boolean;
    sceneSleeping: boolean;
    scenePaused: boolean;
  } {
    return {
      mode: this.performanceMode,
      pausedByView: this.pausedByView,
      loopSleeping: this.loopSleeping,
      sceneSleeping: Boolean(this.sys?.isSleeping?.()),
      scenePaused: Boolean(this.sys?.isPaused?.()),
    };
  }

  /** Put Phaser game loop and global key listeners completely to sleep while 3D is active. */
  public setPausedByView(paused: boolean): void {
    this.pausedByView = paused;
    if (paused) {
      if (this.idleWakeTimer !== null) {
        window.clearTimeout(this.idleWakeTimer);
        this.idleWakeTimer = null;
      }
      this.detachGlobalWakeKey?.();
      if (this.input?.keyboard) this.input.keyboard.enabled = false;
      this.dragActive = false;
      this.dragMoved = false;
      this.draggingAgentId = null;
      this.draggingBotId = null;
      if (this.hoveredRoomId !== null) {
        this.hoveredRoomId = null;
        this.drawHoverHighlight();
      }
      this.loopSleeping = true;
      this.game?.loop?.sleep();
      return;
    }

    this.attachGlobalWakeKey?.();
    if (this.input?.keyboard) this.input.keyboard.enabled = true;
    if (this.created) {
      for (const d of DOOR_DEFS_2D) {
        const regOpen = doorRegistry.isOpen(d.id);
        if (this.openDoorIds.has(d.id) !== regOpen) {
          this.applyDoorState2D(d.id, regOpen, false);
        }
      }
      const host = this.game?.canvas?.parentElement;
      if (host && host.clientWidth > 0 && host.clientHeight > 0 && this.scale) {
        if (host.clientWidth !== this.lastCamW || host.clientHeight !== this.lastCamH) {
          this.scale.resize(host.clientWidth, host.clientHeight);
        }
      }
    }
    this.wakeLoop(14);
  }

  public setAppState(next: Office2DAppState): void {
    this.state = next;
    if (next.items !== this.lastSourceItemsRef) {
      this.lastSourceItemsRef = next.items;
      this.hitItems2D = projectItems3DTo2D(next.items);
    }
    if (next.selectedId !== null) {
      this.selectedBotId = null;
    }
    if (!this.created || this.pausedByView) return;
    this.drawZones();
    this.labelLayer?.setVisible(next.labelsVisible);
    this.plaqueLayer?.setVisible(next.labelsVisible && !this.plaquesForcedHidden);
    if (!next.labelsVisible && this.hoveredRoomId !== null) {
      this.hoveredRoomId = null;
      this.drawHoverHighlight();
    }
    this.wakeLoop(10);
  }

  public setPlaquesVisible(visible: boolean): void {
    this.plaquesForcedHidden = !visible;
    this.plaqueLayer?.setVisible(visible);
  }

  public getPetsSnapshot(): PetSnapshot[] {
    return this.petManager?.getPetsSnapshot() ?? [];
  }

  public getHelperBotsSnapshot(): HelperBotSnapshot[] {
    return this.botManager?.getSnapshots() ?? [];
  }

  public getLayoutStats(): { furnitureCount: number; petCount: number; helperBotCount: number; plaqueCount: number } {
    return {
      furnitureCount: this.layoutFurniture.length,
      petCount: this.layoutPets.length,
      helperBotCount: this.botManager?.getBotIds().length ?? this.layoutBots.length,
      plaqueCount: this.plaqueLayer?.list.length ?? 0,
    };
  }

  // ── layered floor + architecture bake (Problem 01 + Problem 02) ────────
  private registerNearestCanvasTexture(key: string, canvas: HTMLCanvasElement): void {
    this.textures.addCanvas(key, canvas);
    const tex = this.textures.get(key);
    if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
  }

  private rebake(replace: boolean): void {
    const seq = ++this.bakeSeq;
    const oldKeys = replace ? [...this.bakedKeys] : [];
    const nextKeys: string[] = [];

    if (!this.textures.exists('floor_tileset_16x16')) {
      this.registerNearestCanvasTexture('floor_tileset_16x16', floorTileLibrary.createFloorTilesetAtlas());
    }

    // Single composited campus+floors+architecture canvas eliminates 6 redundant full-world WebGL textures.
    const ppu = this.deps.softwareRenderer ? 16 : PLAN_PPU;
    const compKey = `office-composite-${seq}`;
    this.registerNearestCanvasTexture(compKey, bakeStaticPlan([], ppu));
    nextKeys.push(compKey);
    if (this.exteriorImage) {
      this.exteriorImage.setPosition(CAMPUS_CENTER_X, CAMPUS_CENTER_Z)
        .setTexture(compKey)
        .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h);
    } else {
      this.exteriorImage = this.add.image(CAMPUS_CENTER_X, CAMPUS_CENTER_Z, compKey)
        .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h)
        .setDepth(0.30);
    }
    this.bakedKeys = nextKeys;
    for (const old of oldKeys) {
      this.releaseCanvasTextureKey(old);
    }
  }

  private releaseCanvasTextureKey(key: string): void {
    if (!key || !this.textures?.exists(key)) return;
    const tex = this.textures.get(key);
    const srcImg = tex?.source?.[0]?.image as HTMLCanvasElement | undefined;
    if (srcImg && typeof srcImg.width === 'number' && 'getContext' in srcImg) {
      srcImg.width = 0;
      srcImg.height = 0;
    }
    this.textures.remove(key);
  }

  public getFloorLayerIds(): FloorLayerId[] {
    return Array.from(this.floorLayerImages.keys());
  }

  public setFloorLayerVisible(id: FloorLayerId, visible: boolean): void {
    this.floorLayerImages.get(id)?.setVisible(visible);
  }

  public setArchitectureVisible(visible: boolean): void {
    this.architectureImage?.setVisible(visible);
  }

  public setFurnitureVisible(visible: boolean): void {
    for (const sp of this.furnitureSprites) sp.setVisible(visible);
    this.neonClubSign?.setVisible(visible);
    this.brainPixelSprite?.setVisible(visible);
    this.brainGlow?.setVisible(visible);
    for (const d of this.brainDots) d.setVisible(visible && this.state.brainActive);
  }

  public setCampusExteriorVisible(visible: boolean): void {
    this.outdoorTileLayer?.setVisible(visible);
    for (const obj of this.campusEntities) {
      if ('setVisible' in obj && typeof (obj as Phaser.GameObjects.Image).setVisible === 'function') {
        (obj as Phaser.GameObjects.Image).setVisible(visible);
      }
    }
    this.exteriorImage?.setVisible(visible);
  }

  public isWorldPointWalkable(x: number, z: number): boolean {
    if (isPointBlockedByClosedDoor(x, z, this.openDoorIds, DOOR_DEFS_2D)) return false;
    return isCampusPointWalkable(x, z);
  }

  private buildOutdoorCampus(): void {
    // 1. Standalone Phaser Tilemap + TilemapLayer (NEVER placed inside a Container)
    const mapData = buildCampusTilemapData();
    const map = this.make.tilemap({
      data: mapData,
      tileWidth: CAMPUS_TILEMAP_CONFIG.tileSizePx,
      tileHeight: CAMPUS_TILEMAP_CONFIG.tileSizePx,
    });
    const tilesTex = this.textures.get('outdoor_tileset');
    if (tilesTex) tilesTex.setFilter(Phaser.Textures.FilterMode.NEAREST);
    const tileset = map.addTilesetImage(
      'outdoor_tileset',
      'outdoor_tileset',
      CAMPUS_TILEMAP_CONFIG.tileSizePx,
      CAMPUS_TILEMAP_CONFIG.tileSizePx,
      CAMPUS_TILEMAP_CONFIG.tileMarginPx,
      CAMPUS_TILEMAP_CONFIG.tileSpacingPx,
    );
    if (tileset) {
      const layer = map.createLayer(0, tileset, CAMPUS_TILEMAP_CONFIG.originX, CAMPUS_TILEMAP_CONFIG.originZ);
      if (layer) {
        layer.setScale(CAMPUS_TILEMAP_CONFIG.tileWorldSize / CAMPUS_TILEMAP_CONFIG.tileSizePx);
        layer.setSkipCull(true);
        layer.setDepth(DEPTH_BAND.TILEMAP_GROUND);
        this.outdoorTileLayer = layer;
      }
    }

    // 2. Modular Independent Campus Entities (Pond loops, Bridge, Kiosk, Benches, Lamps, Trunks, Canopies)
    this.campusCanopies = [];
    this.campusLampGlows = [];
    const entities = buildCampusEntities();
    for (const ent of entities) {
      const depth =
        ent.depthMode === 'ground'
          ? groundContactDepth(ent.z + ent.h * 0.35)
          : (ent.fixedDepth ?? DEPTH_BAND.ENTITY_MIN);

      if (ent.texture === 'pond_water' && this.textures.exists('pond_water_sheet')) {
        const sp = this.add.sprite(ent.x, ent.z, 'pond_water_sheet', 0)
          .setDisplaySize(ent.w, ent.h)
          .setDepth(depth)
          .setAlpha(ent.alpha ?? 1);
        if (this.anims.exists('pond_water_loop')) sp.play('pond_water_loop');
        this.campusEntities.push(sp);
        continue;
      }

      if (ent.texture === 'pond_lilies_koi' && this.textures.exists('pond_koi_sheet')) {
        const sp = this.add.sprite(ent.x, ent.z, 'pond_koi_sheet', 0)
          .setDisplaySize(ent.w, ent.h)
          .setDepth(depth)
          .setAlpha(ent.alpha ?? 1);
        if (this.anims.exists('pond_koi_loop')) sp.play('pond_koi_loop');
        this.pondDetailsSprite = sp;
        this.campusEntities.push(sp);
        continue;
      }

      if (!this.textures.exists(ent.texture)) continue;
      const tex = this.textures.get(ent.texture);
      if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      const img = this.add.image(ent.x, ent.z, ent.texture)
        .setDisplaySize(ent.w, ent.h)
        .setDepth(depth)
        .setAlpha(ent.alpha ?? 1);

      if (ent.texture === 'pond_lilies_koi') {
        this.pondDetailsSprite = img;
      } else if (ent.depthMode === 'canopy') {
        const seed = Math.abs(Math.round(ent.x * 17 + ent.z * 31));
        this.campusCanopies.push({
          img,
          baseX: ent.x,
          baseZ: ent.z,
          phase: ((seed % 628) / 100),
          speed: 1.05 + (seed % 7) * 0.08,
          ampX: 0.065,
          ampZ: 0.018,
        });
      } else if (ent.depthMode === 'glow' && ent.lampPulsePhase !== undefined) {
        img.setBlendMode(Phaser.BlendModes.ADD);
        this.campusLampGlows.push({ img, baseAlpha: ent.alpha ?? 0.5, phase: ent.lampPulsePhase });
      }
      this.campusEntities.push(img);
    }
  }

  public setDoorsVisible(visible: boolean): void {
    this.doorLayer?.setVisible(visible);
  }

  public setVerificationMode(mode: 'default' | 'full_campus'): void {
    this.camMode = mode;
    if (mode === 'full_campus') {
      this.viewportInsets = { left: 0, right: 0, top: 0, bottom: 0 };
      this.fullscreenLocked = false;
    }
    this.fitCamera();
  }

  public setViewportInsets(insets: ViewportSafeInsets, fullscreen = false): void {
    const changed =
      this.fullscreenLocked !== fullscreen ||
      Math.abs(this.viewportInsets.left - insets.left) > 1 ||
      Math.abs(this.viewportInsets.right - insets.right) > 1 ||
      Math.abs(this.viewportInsets.top - insets.top) > 1 ||
      Math.abs(this.viewportInsets.bottom - insets.bottom) > 1;
    this.viewportInsets = insets;
    this.fullscreenLocked = fullscreen;
    if (!this.created || !changed || this.camMode === 'full_campus') return;

    const wasAtOverview = Math.abs(this.camTargetZoom - this.camOverviewZoom) <= this.camOverviewZoom * 0.04;
    this.recomputeOverviewZoom();
    if (wasAtOverview || this.camTargetZoom < this.camMinZoom) {
      this.camTargetZoom = this.camOverviewZoom;
      this.camTargetFocusX = CAMPUS_CENTER_X;
      this.camTargetFocusZ = CAMPUS_CENTER_Z;
    }
    this.clampCameraTargets();
    if (wasAtOverview) {
      this.camFocusX = this.camTargetFocusX;
      this.camFocusZ = this.camTargetFocusZ;
      this.cameras.main.zoom = this.camTargetZoom;
      this.applyCameraCenter(this.cameras.main);
    }
    this.wakeLoop(8);
  }

  public focusRoom(roomId: string): boolean {
    const room = ROOM_ZONES_2D.find(r => r.id === roomId);
    if (!room || !this.created) return false;
    const cam = this.cameras.main;
    const safe = this.getSafeViewport(cam);
    const rw = room.maxX - room.minX + 3.2;
    const rh = room.maxZ - room.minZ + 3.2;
    const targetZ = Phaser.Math.Clamp(
      Math.min(safe.availW / rw, safe.availH / rh),
      this.camMinZoom,
      36.0,
    );
    this.camTargetZoom = targetZ;
    this.camTargetFocusX = (room.minX + room.maxX) / 2;
    this.camTargetFocusZ = (room.minZ + room.maxZ) / 2;
    this.clampCameraTargets();
    this.wakeLoop(24);
    return true;
  }

  public focusEntity(id: string): boolean {
    if (!this.created) return false;
    const rtAgent = this.runtimeAgents.get(id);
    const bot = this.botManager?.getSnapshotById(id);
    const agent = this.deps.getAgents().find(a => a.id === id);
    const ws = this.layoutFurniture.find(f => f.id === id);
    const pet = this.petManager?.getPetsSnapshot().find(p => p.id === id);
    const target = rtAgent
      ? { x: rtAgent.x, z: rtAgent.z }
      : bot
        ? { x: bot.x, z: bot.z }
        : agent
          ? { x: this.sprites.get(agent.id)?.glyph.x ?? agent.x, z: this.sprites.get(agent.id)?.glyph.y ?? agent.z }
          : pet
            ? { x: pet.x, z: pet.z }
            : ws
              ? { x: ws.x, z: ws.z }
              : null;
    if (!target) return false;
    this.camTargetZoom = Phaser.Math.Clamp(Math.max(this.camTargetZoom, 30.0), this.camMinZoom, 38.0);
    this.camTargetFocusX = target.x;
    this.camTargetFocusZ = target.z;
    this.clampCameraTargets();
    this.wakeLoop(24);
    return true;
  }

  public resetOverview(): void {
    if (!this.created) return;
    this.recomputeOverviewZoom();
    this.camTargetZoom = this.camOverviewZoom;
    this.camTargetFocusX = CAMPUS_CENTER_X;
    this.camTargetFocusZ = CAMPUS_CENTER_Z;
    this.clampCameraTargets();
    this.wakeLoop(24);
  }

  public zoomByStep(factor: number): void {
    if (!this.created) return;
    if (this.camMode === 'full_campus') {
      this.camMode = 'default';
      this.recomputeOverviewZoom();
    }
    this.camTargetZoom = Phaser.Math.Clamp(this.camTargetZoom * factor, this.camMinZoom, ZOOM_MAX);
    this.clampCameraTargets();
    this.wakeLoop(24);
  }

  public getCameraState(): {
    zoom: number;
    minZoom: number;
    overviewZoom: number;
    focusX: number;
    focusZ: number;
    targetZoom: number;
    fullscreenLocked: boolean;
    insets: ViewportSafeInsets;
  } {
    return {
      zoom: Number((this.cameras?.main?.zoom ?? this.camTargetZoom).toFixed(3)),
      minZoom: Number(this.camMinZoom.toFixed(3)),
      overviewZoom: Number(this.camOverviewZoom.toFixed(3)),
      focusX: Number(this.camFocusX.toFixed(3)),
      focusZ: Number(this.camFocusZ.toFixed(3)),
      targetZoom: Number(this.camTargetZoom.toFixed(3)),
      fullscreenLocked: this.fullscreenLocked,
      insets: { ...this.viewportInsets },
    };
  }

  public getDoorStates(): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const d of DOOR_DEFS_2D) {
      out[d.id] = this.openDoorIds.has(d.id);
    }
    return out;
  }

  /** Idempotently release external subscriptions and child managers when Phaser shuts down, destroys, or unmounts. */
  public cleanupLifecycle(): void {
    this.created = false;
    this.pausedByView = true;
    if (this.idleWakeTimer !== null) {
      window.clearTimeout(this.idleWakeTimer);
      this.idleWakeTimer = null;
    }
    this.detachWakeListeners?.();
    this.detachWakeListeners = null;
    this.attachGlobalWakeKey = null;
    this.detachGlobalWakeKey = null;
    this.pendingLazyTextures.clear();
    if (this.input) {
      this.input.off('dragstart');
      this.input.off('drag');
      this.input.off('dragend');
      this.input.off('pointerdown');
      this.input.off('pointerup');
      this.input.off('pointermove');
      this.input.off('pointerout');
      this.input.keyboard?.removeAllKeys(true);
    }
    this.panKeys = undefined;
    this.tweens?.killAll();
    this.events?.off('shutdown');
    this.events?.off('destroy');
    this.doorUnsub2D?.();
    this.doorUnsub2D = null;
    this.doorSprites.clear();
    for (const sp of this.sprites.values()) sp.destroy();
    this.sprites.clear();
    for (const sp of this.furnitureSprites) sp.destroy();
    this.furnitureSprites.length = 0;
    this.roomLightZones.clear();
    this.petManager?.destroy();
    this.petManager = null;
    this.botManager?.destroy();
    this.botManager = null;
    this.exteriorImage?.destroy();
    this.exteriorImage = null;
    this.architectureImage?.destroy();
    this.architectureImage = null;
    for (const img of this.floorLayerImages.values()) img.destroy();
    this.floorLayerImages.clear();
    for (const key of this.bakedKeys) {
      this.releaseCanvasTextureKey(key);
    }
    this.bakedKeys = [];
    for (const key of [`brain-256-${this.bakeSeq}`, `brain-96-${this.bakeSeq}`, `brain-16-${this.bakeSeq}`]) {
      this.releaseCanvasTextureKey(key);
    }
    if (import.meta.env.DEV) {
      const w = window as unknown as Record<string, unknown>;
      if (w.__office2d === this) delete w.__office2d;
    }
  }

  public toggleDoor(id: string): boolean | null {
    if (!this.created) return null;
    const def = DOOR_DEFS_2D.find(d => d.id === id);
    if (!def) return null;
    const nowOpen = !this.openDoorIds.has(id);
    this.wakeLoop(10);
    return this.applyDoorState2D(id, nowOpen, true);
  }

  private applyDoorState2D(id: string, nowOpen: boolean, propagateToRegistry: boolean): boolean | null {
    const def = DOOR_DEFS_2D.find(d => d.id === id);
    if (!def) return null;
    if (nowOpen) this.openDoorIds.add(id);
    else this.openDoorIds.delete(id);

    if (propagateToRegistry) {
      this.syncingDoorFromRegistry = true;
      try {
        doorRegistry.setOpen(id, nowOpen);
      } finally {
        this.syncingDoorFromRegistry = false;
      }
    }

    if (!this.created || !this.sys?.isActive() || !this.textures) {
      return nowOpen;
    }

    const sprite = this.doorSprites.get(id);
    if (sprite && sprite.scene) {
      sprite.setTexture(doorAssetLibrary.getTextureKeyForDoor(def, nowOpen));
    }

    if (nowOpen) {
      for (const rt of this.runtimeAgents.values()) {
        if (rt.motionState === 'blocked' && rt.blockingDoorId === id && rt.pendingGoal) {
          this.commandMoveAgent(rt.id, rt.pendingGoal.x, rt.pendingGoal.z, {
            targetKind: rt.pendingTargetKind ?? 'point',
            workstation: rt.pendingTargetKind === 'workstation' ? rt.homeSeat : null,
            label: rt.targetLabel ?? undefined,
          });
        }
      }
      const botsResumed = this.botManager?.resumeDoorBlockedBots(
        id,
        this.openDoorIds,
        this.navFurnBoxes,
        this.getEmployeeNavSnapshots(),
      ) ?? 0;
      if (botsResumed > 0) {
        this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
      }
    }
    return nowOpen;
  }

  public verifyCirculation() {
    return verifyCirculationGraph(DOOR_DEFS_2D);
  }

  public getWorkstations2D(): DerivedSeat2D[] {
    return [...this.derivedSeats2D];
  }

  private deriveSeatFacingAt(x: number, z: number): SpriteFacing2D | null {
    let best: DerivedSeat2D | null = null;
    let bestD = 0.65;
    for (const s of this.derivedSeats2D) {
      const d = Math.hypot(s.chairX - x, s.chairZ - z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best?.facing ?? null;
  }

  private computeDerivedSeats2D(layout: {
    rooms?: Array<{ id: string; furniture?: EditableFurnitureItem[] }>;
    workstationPods?: Array<{ workstationIds?: string[]; chairIds?: string[] }>;
  } | null | undefined): DerivedSeat2D[] {
    if (!layout?.rooms) return [];
    const podDeskByChairId = new Map<string, string>();
    for (const pod of layout.workstationPods ?? []) {
      const deskId = pod.workstationIds?.[0];
      if (!deskId) continue;
      for (const cid of pod.chairIds ?? []) {
        podDeskByChairId.set(cid, deskId);
      }
    }

    const out: DerivedSeat2D[] = [];
    for (const room of layout.rooms) {
      const items = room.furniture ?? [];
      const chairs = items.filter(f => f.role === 'seating');
      const desks = items.filter(
        f =>
          f.role !== 'seating' &&
          f.role !== 'rug' &&
          f.role !== 'decor' &&
          f.role !== 'wall_art' &&
          f.role !== 'floor_art' &&
          f.role !== 'npc' &&
          f.role !== 'plant' &&
          f.role !== 'lighting' &&
          !f.id.includes('_npc') &&
          !f.id.includes('bot_') &&
          !(f.assetId ?? '').startsWith('npc_') &&
          !(f.assetId ?? '').includes('server_rack'),
      );

      for (const ch of chairs) {
        const mappedDeskId = podDeskByChairId.get(ch.id);
        let pairedDesk = mappedDeskId ? desks.find(d => d.id === mappedDeskId) ?? null : null;
        if (!pairedDesk) {
          let bestD = 2.0;
          for (const d of desks) {
            const halfW = Math.max(0.2, (d.width ?? 1.0) * 0.5);
            const halfH = Math.max(0.2, (d.height ?? 0.8) * 0.5);
            const dx = Math.max(0, Math.abs(ch.x - d.x) - halfW);
            const dz = Math.max(0, Math.abs(ch.z - d.z) - halfH);
            const edgeDist = Math.hypot(dx, dz);
            if (edgeDist < bestD) {
              bestD = edgeDist;
              pairedDesk = d;
            }
          }
        }
        const facing = resolve2DSeatFacing(
          ch.x,
          ch.z,
          pairedDesk?.x,
          pairedDesk?.z,
          ch.assetId,
          pairedDesk?.width,
          pairedDesk?.height,
        );
        out.push({
          id: ch.id,
          roomId: room.id,
          chairX: ch.x,
          chairZ: ch.z,
          deskId: pairedDesk?.id ?? null,
          deskX: pairedDesk?.x ?? null,
          deskZ: pairedDesk?.z ?? null,
          asset: ch.assetId ?? 'chair',
          facing,
        });
      }
    }
    return out;
  }

  private buildDoors(): void {
    const keys: Array<ReturnType<typeof doorAssetLibrary.getTextureKeyForDoor>> = [
      'door_single_closed',
      'door_single_open',
      'door_double_closed',
      'door_double_open',
      'door_side_closed',
      'door_side_open',
    ];
    for (const key of keys) {
      if (!this.textures.exists(key)) {
        this.registerNearestCanvasTexture(key, doorAssetLibrary.getCanvas(key));
      }
    }

    this.doorLayer = this.add.container(0, 0).setDepth(1.8);
    for (const d of DOOR_DEFS_2D) {
      const isOpen = this.openDoorIds.has(d.id);
      const texKey = doorAssetLibrary.getTextureKeyForDoor(d, isOpen);
      const sprite = this.add.image(d.x, d.z, texKey)
        .setDisplaySize(d.width, d.height)
        .setOrigin(0.5, d.kind === 'side_portal' ? 0.5 : 0.42);
      if (d.kind === 'side_portal') {
        sprite.setAlpha(0.0); // keep logical portal state while preserving continuous masonry corridor walls
      } else {
        sprite.setInteractive({ useHandCursor: true });
      }
      this.doorSprites.set(d.id, sprite);
      this.doorLayer.add(sprite);
    }
  }

  // ── Handcrafted Hybrid Furniture Layer (Ground-Contact Depth-Sorted + Customization-Ready Metadata) ──
  private buildFurniture(): void {
    const addFurn = (item: EditableFurnitureItem, alpha = 1) => {
      const role = (item.role ?? '').toLowerCase();
      let depth: number;
      if (role === 'rug' || item.layerCategory === 'movable_furniture' && (item.depth ?? 3) <= 1) {
        depth = DEPTH_BAND.FLOOR_ART + 0.16;
      } else if (role === 'wall_art' || item.id.includes('_wall') || item.id.includes('_screen') || item.id.includes('_pinboard')) {
        depth = wallMountDepth(item.z);
      } else if (item.mountZ !== undefined) {
        depth = groundContactDepth(item.mountZ);
      } else if (role === 'seating' && (item.depth ?? 3) <= 2) {
        // Chairs tucked behind north edge of desks/tables render behind desk front lip
        depth = groundContactDepth(item.z - 0.12);
      } else if (role === 'npc') {
        depth = groundContactDepth(item.z + 0.14);
      } else {
        depth = groundContactDepth(item.z + item.height * 0.40);
      }

      if (role === 'npc') {
        if (item.assetId === 'p2_ai_bot_npc' && this.textures.exists('p2_ai_bot_sheet')) {
          const sp = this.add.sprite(item.x, item.z, 'p2_ai_bot_sheet', 0)
            .setDisplaySize(item.width, item.height)
            .setOrigin(item.anchorX ?? 0.5, item.anchorY ?? 0.85)
            .setDepth(depth)
            .setAlpha(alpha);
          const botAnim = item.anim ?? 'bot_work';
          if (this.anims.exists(botAnim)) sp.play(botAnim);
          this.furnitureSprites.push(sp);
          return;
        }
        const charTexKey = `char_${item.assetId}`;
        if (this.textures.exists(charTexKey)) {
          const sp = this.add.sprite(item.x, item.z, charTexKey, 0)
            .setDisplaySize(item.width, item.height)
            .setOrigin(0.5, 0.78)
            .setDepth(depth)
            .setAlpha(alpha);
          const animKey = `${item.assetId}_${item.anim ?? 'idle'}`;
          if (this.anims.exists(animKey)) {
            sp.play(animKey);
          } else if (this.anims.exists(`${item.assetId}_idle`)) {
            sp.play(`${item.assetId}_idle`);
          }
          this.placedNpcSprites.push({ sprite: sp, x: item.x, z: item.z, replacesRole: item.replacesRole });
          this.furnitureSprites.push(sp);
          return;
        }
      }

      const rawKey = item.assetId || (item as unknown as { asset?: string }).asset || '';
      const ALIAS_TO_CANONICAL: Record<string, string> = {
        limezu_exec_desk: 'limezu_executive_mahogany_desk',
        limezu_conf_table: 'limezu_conference_table_long',
        limezu_espresso_bar: 'limezu_espresso_coffee_bar',
        limezu_server_rack: 'limezu_server_rack_dual',
        limezu_cyber_monitor: 'limezu_cyber_dual_monitor',
        limezu_bookshelf_oak: 'limezu_bookshelf_oak_tall',
        limezu_monstera_plant: 'limezu_potted_monstera_plant',
        library_globe: 'library_globe_pedestal',
        reception_medallion: 'reception_floor_medallion',
      };
      const texKey = ALIAS_TO_CANONICAL[rawKey] ?? rawKey;
      if (!texKey) return;
      if (!this.textures.exists(texKey)) {
        const asset = getAssetDef(texKey);
        if (asset && !asset.animated && !this.pendingLazyTextures.has(texKey)) {
          this.pendingLazyTextures.add(texKey);
          this.load.image(texKey, `/${asset.sourceFile}`);
          this.load.once(`filecomplete-image-${texKey}`, () => {
            if (!this.created || !this.textures.exists(texKey)) return;
            addFurn(item, alpha);
            this.wakeLoop(6);
          });
          if (!this.load.isLoading()) this.load.start();
        }
        return;
      }
      const tex = this.textures.get(texKey);
      if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);

      const originX = item.anchorX ?? 0.5;
      const originY = item.anchorY ?? (role === 'floor_art' || role === 'rug' ? 0.5 : 0.85);
      const visualZ = item.z + (originY - 0.5) * item.height;
      const img = this.add.image(item.x, visualZ, texKey)
        .setDisplaySize(item.width, item.height)
        .setOrigin(originX, originY)
        .setDepth(depth)
        .setAlpha(alpha);
      if (item.rotation) img.setAngle(item.rotation);
      this.furnitureSprites.push(img);
    };

    const layout = this.cache.json.get('office_layout_data');
    const itemsToPlace: EditableFurnitureItem[] = [];
    if (layout?.rooms) {
      for (const room of layout.rooms) {
        if (room.furniture) itemsToPlace.push(...room.furniture);
      }
    }
    this.layoutFurniture = itemsToPlace;
    this.layoutPets = (layout?.pets as PetDef[] | undefined) ?? [];
    this.layoutBots = (layout?.helperBots as HelperBotDef[] | undefined) ?? [];
    this.derivedSeats2D = this.computeDerivedSeats2D(layout);

    if (Array.isArray(layout?.workstations)) {
      const nextWs: Record<string, { x: number; z: number; facing?: string }> = { ...DEFAULT_WORKSTATION_MAP_2D };
      for (const ws of layout.workstations as WorkstationAnchorDef[]) {
        if (ws.role) {
          const derivedFacing = this.deriveSeatFacingAt(ws.x, ws.z) ?? ws.facing ?? 'down';
          nextWs[ws.role] = { x: ws.x, z: ws.z, facing: derivedFacing };
        }
      }
      this.workstationMap = nextWs;
    }

    const sortedItems = [...itemsToPlace].sort((a, b) => (a.z - b.z) || ((a.depth ?? 3) - (b.depth ?? 3)));
    for (const item of sortedItems) {
      if (item.isHologram || item.isNeon || item.role === 'floor_art') continue;
      addFurn(item);
    }
    this.navFurnBoxes = buildFurnitureObstacleBoxes(itemsToPlace);

    // AI Club Purple Neon Sign (mounted on NE wall of AI Club)
    if (this.textures.exists('ai_club_neon')) {
      const ntex = this.textures.get('ai_club_neon');
      if (ntex) ntex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      this.neonClubSign = this.add.image(20.6, 6.8, 'ai_club_neon')
        .setDepth(wallMountDepth(6.8))
        .setDisplaySize(3.4, 3.4)
        .setAlpha(0.96);
    }
  }

  private buildPets(): void {
    this.petManager?.destroy();
    const defs: PetDef[] = this.layoutPets.length > 0
      ? this.layoutPets
      : [
        {
          id: 'pet_pixel_cat',
          assetId: 'pet_cat_ginger',
          name: 'Pixel',
          species: 'cat',
          homeRoom: 'home_workspace',
          x: -13.15,
          z: -9.35,
          defaultState: 'sleeping',
          allowedRooms: ['home_workspace', 'knowledge_hub', 'meeting_room', 'agent_space', 'corridor_west'],
        },
        {
          id: 'pet_biscuit_dog',
          assetId: 'pet_dog_office',
          name: 'Biscuit',
          species: 'dog',
          homeRoom: 'reception',
          x: 2.45,
          z: 16.45,
          defaultState: 'sitting',
          allowedRooms: ['reception', 'meeting_room', 'command_hub', 'office_floor', 'ai_club', 'corridor_east', 'campus_plaza'],
        },
      ];
    this.petManager = new PetManager(this, defs, this.layoutFurniture);
  }

  private buildHelperBots(): void {
    this.botManager?.destroy();
    const defs: HelperBotDef[] = this.layoutBots.length > 0
      ? this.layoutBots
      : [
        { id: 'bot_as_ne', name: 'Unit-01 Atlas', homeRoom: 'agent_space', defaultPodId: 'grp_as_ne', x: -11.5, z: -4.65 },
        { id: 'bot_as_emid', name: 'Unit-02 Spark', homeRoom: 'agent_space', defaultPodId: 'grp_as_emid', x: -9.4, z: -1.6 },
        { id: 'bot_as_sw', name: 'Unit-03 Nova', homeRoom: 'agent_space', defaultPodId: 'grp_as_sw', x: -19.8, z: 1.55 },
        { id: 'bot_as_qa', name: 'Unit-04 Pulse', homeRoom: 'agent_space', defaultPodId: 'grp_as_qa', x: -11.95, z: 1.15 },
        { id: 'bot_of_sw', name: 'Unit-05 Relay', homeRoom: 'office_floor', defaultPodId: null, x: 11.4, z: -1.25 },
        { id: 'bot_ac_host', name: 'Unit-06 Host', homeRoom: 'ai_club', defaultPodId: null, x: 17.15, z: 9.85 },
      ];
    this.botManager = new HelperBotManager(this, defs);
    this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
  }

  // ── Permanent Architectural Dark Room Nameplates (200x38 crisp plaques) ───
  private buildPlaques(): void {
    this.plaqueLayer = this.add.container(0, 0).setDepth(DEPTH_BAND.UI_LABELS + 0.5);

    const plaques = [
      { key: 'ui_plaque_home_workspace', x: -15.35, z: -19.70, w: 6.6, h: 1.25 },
      { key: 'ui_plaque_brain_chamber', x: -0.05, z: -19.70, w: 6.4, h: 1.22 },
      { key: 'ui_plaque_showcase', x: 16.25, z: -19.70, w: 6.6, h: 1.25 },
      { key: 'ui_plaque_agent_space', x: -15.05, z: -6.70, w: 6.6, h: 1.25 },
      { key: 'ui_plaque_command_hub', x: 0.0, z: -5.80, w: 5.9, h: 1.12 },
      { key: 'ui_plaque_office_floor', x: 16.20, z: -6.20, w: 6.6, h: 1.25 },
      { key: 'ui_plaque_knowledge_hub', x: -15.35, z: 5.55, w: 6.6, h: 1.25 },
      { key: 'ui_plaque_meeting_room', x: 0.0, z: 3.98, w: 5.8, h: 1.10 },
      { key: 'ui_plaque_ai_club', x: 16.35, z: 4.85, w: 6.6, h: 1.25 },
      { key: 'ui_plaque_reception', x: 0.0, z: 13.38, w: 5.7, h: 1.08 },
    ];

    for (const p of plaques) {
      if (this.textures.exists(p.key)) {
        const tex = this.textures.get(p.key);
        if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
        const img = this.add.image(p.x, p.z, p.key)
          .setDisplaySize(p.w, p.h)
          .setOrigin(0.5, 0.5);
        this.plaqueLayer.add(img);
      }
    }
  }

  private drawHoverHighlight(): void {
    if (!this.hoverFx) return;
    this.hoverFx.clear();
    if (!this.hoveredRoomId) return;
    const room = ROOM_ZONES_2D.find(r => r.id === this.hoveredRoomId);
    if (!room) return;
    this.hoverFx.lineStyle(0.08, 0xD4AF37, 0.48);
    this.hoverFx.strokeRect(
      room.minX + 0.35,
      room.minZ + 0.35,
      room.maxX - room.minX - 0.7,
      room.maxZ - room.minZ - 0.7,
    );
  }

  // ── floating room-label pills (disabled per Reference A in favor of plaques) ──
  private buildLabels(): void {
    this.labelLayer = this.add.container(0, 0).setDepth(8);
  }

  private syncLabels(_force = false): void {
    // Reference A displays room plaques; floating pills disabled
  }

  // ── dynamic CEO Brain hologram ─────────────────────────────────────────
  private buildBrain(): void {
    const mk = (size: number, draw: (ctx: CanvasRenderingContext2D) => void): string => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      draw(c.getContext('2d')!);
      const key = `brain-${size}-${this.bakeSeq}`;
      this.textures.addCanvas(key, c);
      return key;
    };
    const glowKey = mk(256, ctx => {
      const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
      g.addColorStop(0, 'rgba(232, 121, 249, 0.72)');
      g.addColorStop(0.45, 'rgba(168, 85, 247, 0.34)');
      g.addColorStop(0.78, 'rgba(95, 231, 242, 0.12)');
      g.addColorStop(1, 'rgba(167, 95, 255, 0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    });
    const coreKey = mk(96, ctx => {
      ctx.fillStyle = '#c026d3';
      ctx.beginPath(); ctx.arc(48, 48, 42, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(253, 230, 255, 0.9)';
      ctx.beginPath(); ctx.arc(48, 48, 18, 0, TAU); ctx.fill();
    });
    const dotKey = mk(16, ctx => {
      ctx.fillStyle = '#f472b6';
      ctx.beginPath(); ctx.arc(8, 8, 7, 0, TAU); ctx.fill();
    });
    this.brainGlow = this.add.image(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z, glowKey).setDepth(3)
      .setDisplaySize(ROTUNDA_R * 1.28, ROTUNDA_R * 1.28)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.brainCore = this.add.image(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z, coreKey).setDepth(4)
      .setDisplaySize(ROTUNDA_R * 0.44, ROTUNDA_R * 0.44);

    if (this.textures.exists('ceo_brain_large')) {
      const tex = this.textures.get('ceo_brain_large');
      if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      this.brainPixelSprite = this.add.sprite(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z - 0.15, 'ceo_brain_large')
        .setDepth(groundContactDepth(BRAIN_ANCHOR_2D.z + 2.2))
        .setDisplaySize(4.6, 4.3);
      this.tweens.add({
        targets: this.brainPixelSprite,
        y: BRAIN_ANCHOR_2D.z - 0.55,
        alpha: { from: 0.90, to: 1.0 },
        duration: 1800,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
      this.brainCore.setVisible(false);
    } else if (this.textures.exists('ceo_brain_pulse_sheet')) {
      this.brainPixelSprite = this.add.sprite(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z, 'ceo_brain_pulse_sheet', 0)
        .setDepth(4.5)
        .setDisplaySize(ROTUNDA_R * 0.58, ROTUNDA_R * 0.58);
      if (this.anims.exists('ceo_brain_pulse')) {
        this.brainPixelSprite.play('ceo_brain_pulse');
      }
      this.brainCore.setVisible(false);
    }

    for (let i = 0; i < 3; i++) {
      this.brainDots.push(this.add.image(0, 0, dotKey).setDepth(4)
        .setDisplaySize(0.6, 0.6));
    }
  }

  // ── zones overlay ────────────────────────────────────────────────────
  private drawZones(): void {
    const g = this.zoneFx;
    g.clear();
    if (!this.state.zonesVisible) return;
    g.fillStyle(0x201F2B, 0.45);
    g.fillRect(BOUNDS_2D.minX, BOUNDS_2D.minZ, BOUNDS_2D.maxX - BOUNDS_2D.minX, BOUNDS_2D.maxZ - BOUNDS_2D.minZ);
    for (const z of ROOM_ZONES_2D) {
      g.fillStyle(0xB96D3D, 0.06);
      g.fillRect(z.minX, z.minZ, z.maxX - z.minX, z.maxZ - z.minZ);
      this.dashRect(g, z.minX, z.minZ, z.maxX - z.minX, z.maxZ - z.minZ, 0.5, 0.35);
    }
  }

  private dashRect(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number,
    dash: number, gap: number): void {
    g.lineStyle(0.03, 0xB96D3D, 1);
    this.dashLine(g, x, y, x + w, y, dash, gap);
    this.dashLine(g, x + w, y, x + w, y + h, dash, gap);
    this.dashLine(g, x + w, y + h, x, y + h, dash, gap);
    this.dashLine(g, x, y + h, x, y, dash, gap);
  }

  private dashLine(g: Phaser.GameObjects.Graphics, x1: number, y1: number, x2: number, y2: number,
    dash: number, gap: number): void {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1e-6) return;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    for (let s = 0; s < len; s += dash + gap) {
      const e = Math.min(s + dash, len);
      g.beginPath();
      g.moveTo(x1 + ux * s, y1 + uy * s);
      g.lineTo(x1 + ux * e, y1 + uy * e);
      g.strokePath();
    }
  }

  // ── per-frame live layer ──────────────────────────────────────────────
  update(time: number, delta = 16): void {
    if (this.pausedByView) return;
    this.fx.clear();
    const t = time / 1000;
    const cam = this.cameras.main;
    const dtSec = Math.min(0.05, Math.max(0.001, delta / 1000));

    if (cam.width !== this.lastCamW || cam.height !== this.lastCamH) {
      this.fitCamera();
      this.lastCamW = cam.width;
      this.lastCamH = cam.height;
    }

    if (this.camMode === 'full_campus') {
      cam.centerOn(this.camFocusX, this.camFocusZ);
    } else {
      // Optional keyboard panning (WASD / Arrows when not typing in an input field)
      const typingInInput = isEditableKeyboardTarget();
      if (!typingInInput && this.panKeys) {
        const panSpeedWorld = 24.0 * (this.camOverviewZoom / Math.max(1, cam.zoom)) * dtSec;
        let panDx = 0;
        let panDz = 0;
        if (this.panKeys.a.isDown || this.panKeys.left.isDown) panDx -= 1;
        if (this.panKeys.d.isDown || this.panKeys.right.isDown) panDx += 1;
        if (this.panKeys.w.isDown || this.panKeys.up.isDown) panDz -= 1;
        if (this.panKeys.s.isDown || this.panKeys.down.isDown) panDz += 1;
        if (panDx !== 0 || panDz !== 0) {
          this.camTargetFocusX += panDx * panSpeedWorld;
          this.camTargetFocusZ += panDz * panSpeedWorld;
          this.clampCameraTargets();
        }
      }

      // Smooth frame-rate-independent zoom & focus interpolation
      const alpha = 1 - Math.exp(-dtSec * 14.0);
      cam.zoom += (this.camTargetZoom - cam.zoom) * alpha;
      this.camFocusX += (this.camTargetFocusX - this.camFocusX) * alpha;
      this.camFocusZ += (this.camTargetFocusZ - this.camFocusZ) * alpha;
      if (Math.abs(this.camTargetZoom - cam.zoom) < 0.002) cam.zoom = this.camTargetZoom;
      if (Math.abs(this.camTargetFocusX - this.camFocusX) < 0.002) this.camFocusX = this.camTargetFocusX;
      if (Math.abs(this.camTargetFocusZ - this.camFocusZ) < 0.002) this.camFocusZ = this.camTargetFocusZ;
      this.applyCameraCenter(cam);
    }

    const zoom = cam.zoom;
    const rawAgents = this.deps.getAgents();
    const isConnected = Boolean(this.state.isConnected);

    const resolveRoleKey = (a: Agent2D): string => {
      const role = (a.role ?? '').toLowerCase();
      const id = (a.id ?? '').toLowerCase();
      if (id.includes('ceo') || role.includes('ceo')) return 'ceo';
      if (id.includes('echo') || role.includes('qa')) return 'qa';
      if (id.includes('research') || role.includes('research') || id.includes('bob')) return 'research';
      if (id.includes('front') || role.includes('front') || id.includes('design') || role.includes('design') || id.includes('navi') || id.includes('charlie')) return 'design';
      if (id.includes('operat') || role.includes('operat') || id.includes('ops') || role.includes('ops') || id.includes('nova')) return 'operations';
      if (id.includes('market') || role.includes('market') || id.includes('dave')) return 'marketing';
      if (id.includes('recept') || role.includes('recept') || id.includes('iris')) return 'receptionist';
      if (id.includes('back') || role.includes('back') || id.includes('alice') || role.includes('engineer')) return 'engineering';
      return 'engineering';
    };

    const occupiedHomeSeats: Array<{ x: number; z: number }> = [];
    for (const existing of this.runtimeAgents.values()) {
      occupiedHomeSeats.push({ x: existing.homeSeat.x, z: existing.homeSeat.z });
    }
    const pickUniqueSeat = (roleKey: string): { x: number; z: number; facing?: Agent2D['facing'] } => {
      const primary = this.workstationMap[roleKey];
      const candidates = [
        ...(primary
          ? [{
            x: primary.x,
            z: primary.z,
            facing: (this.deriveSeatFacingAt(primary.x, primary.z) ?? primary.facing ?? 'down') as Agent2D['facing'],
          }]
          : []),
        ...(ROLE_EXTRA_SLOTS[roleKey] ?? []).map(s => ({
          x: s.x,
          z: s.z,
          facing: (this.deriveSeatFacingAt(s.x, s.z) ?? s.facing ?? 'down') as Agent2D['facing'],
        })),
      ];
      for (const c of candidates) {
        if (!occupiedHomeSeats.some(u => Math.hypot(u.x - c.x, u.z - c.z) < 0.9)) {
          occupiedHomeSeats.push(c);
          return c;
        }
      }
      return primary
        ? {
          x: primary.x,
          z: primary.z,
          facing: (this.deriveSeatFacingAt(primary.x, primary.z) ?? primary.facing ?? 'down') as Agent2D['facing'],
        }
        : { x: 15.0, z: -5.05, facing: 'down' };
    };

    // Reconcile engine roster -> persistent 2D runtime entities (ONLY assign desk seat on first spawn!)
    const liveIds = new Set(rawAgents.map(a => a.id));
    for (const existingId of Array.from(this.runtimeAgents.keys())) {
      if (!liveIds.has(existingId)) {
        this.runtimeAgents.delete(existingId);
      }
    }

    const activeRolesAtDesk = new Set<string>();
    let runtimeChanged = false;

    const liveAgentIds = new Set(rawAgents.map(a => a.id));
    for (const staleId of Array.from(this.runtimeAgents.keys())) {
      if (!liveAgentIds.has(staleId)) {
        this.runtimeAgents.delete(staleId);
        this.botManager?.unassignEmployee(staleId);
        runtimeChanged = true;
      }
    }

    for (const a of rawAgents) {
      let rt = this.runtimeAgents.get(a.id);
      const matchedRole = resolveRoleKey(a);
      if (!rt) {
        const seat = pickUniqueSeat(matchedRole);
        const initialMotion: RuntimeMotionState2D = a.status === 'on_leave'
          ? 'on_leave'
          : a.status === 'working'
            ? 'working'
            : a.status === 'waiting'
              ? 'waiting'
              : !isConnected
                ? 'offline'
                : 'sitting';
        rt = {
          id: a.id,
          name: a.name,
          role: a.role ?? matchedRole,
          matchedRole,
          x: seat.x,
          z: seat.z,
          seated: a.status !== 'on_leave',
          facing: seat.facing,
          homeSeat: seat,
          engineStatus: a.status,
          motionState: initialMotion,
          path: [],
          targetPoint: null,
          targetKind: null,
          targetLabel: null,
          targetWorkstation: null,
          blockedReason: null,
          blockingDoorId: null,
          pendingGoal: null,
          pendingTargetKind: null,
          lastProgressAt: time,
          lastProgressX: seat.x,
          lastProgressZ: seat.z,
          rerouteCount: 0,
        };
        this.runtimeAgents.set(a.id, rt);
        runtimeChanged = true;
      } else {
        const wasOnLeave = rt.engineStatus === 'on_leave' && a.status !== 'on_leave';
        rt.name = a.name;
        rt.role = a.role ?? matchedRole;
        rt.engineStatus = a.status;
        if (a.status === 'on_leave') {
          if (rt.motionState !== 'on_leave' || rt.path.length > 0 || rt.seated) {
            rt.path = [];
            rt.seated = false;
            rt.motionState = 'on_leave';
            rt.targetPoint = null;
            rt.targetLabel = null;
            rt.targetKind = null;
            rt.targetWorkstation = null;
            rt.blockedReason = null;
            rt.blockingDoorId = null;
            this.botManager?.unassignEmployee(rt.id);
            runtimeChanged = true;
          }
        } else if (wasOnLeave) {
          rt.x = rt.homeSeat.x;
          rt.z = rt.homeSeat.z;
          rt.facing = rt.homeSeat.facing ?? 'down';
          rt.seated = true;
          rt.motionState = isConnected ? 'sitting' : 'offline';
          runtimeChanged = true;
        } else if (rt.path.length === 0 && rt.motionState !== 'blocked') {
          const nextStatic: RuntimeMotionState2D = a.status === 'working'
            ? 'working'
            : a.status === 'waiting'
              ? 'waiting'
              : a.status === 'celebrate'
                ? 'working'
                : rt.seated
                  ? (isConnected ? 'sitting' : 'offline')
                  : (isConnected ? 'idle' : 'offline');
          if (nextStatic !== rt.motionState) {
            rt.motionState = nextStatic;
            runtimeChanged = true;
          }
        }
      }

      // Advance active A* navigation waypoints
      if (rt.path.length > 0 && rt.engineStatus !== 'on_leave') {
        const nextWp = rt.path[0];
        if (isPointBlockedByClosedDoor(nextWp.x, nextWp.z, this.openDoorIds, DOOR_DEFS_2D)) {
          // A door along active route was just closed -> re-route cleanly around closed doors!
          const goal = rt.targetPoint ?? rt.path[rt.path.length - 1];
          this.commandMoveAgent(rt.id, goal.x, goal.z, {
            targetKind: rt.targetKind ?? 'point',
            workstation: rt.targetWorkstation,
            label: rt.targetLabel ?? undefined,
          });
          runtimeChanged = true;
        } else {
          const dx = nextWp.x - rt.x;
          const dz = nextWp.z - rt.z;
          const dist = Math.hypot(dx, dz);
          const step = WALK_SPEED_2D * dtSec;
          if (dist <= step + 0.04) {
            rt.x = nextWp.x;
            rt.z = nextWp.z;
            rt.path.shift();
            rt.lastProgressAt = time;
            rt.lastProgressX = rt.x;
            rt.lastProgressZ = rt.z;
            if (rt.path.length === 0) {
              if (rt.targetKind === 'workstation' && rt.targetWorkstation) {
                rt.x = rt.targetWorkstation.x;
                rt.z = rt.targetWorkstation.z;
                rt.facing = rt.targetWorkstation.facing ?? 'down';
                rt.seated = true;
                rt.motionState = rt.engineStatus === 'working' ? 'working' : 'sitting';
              } else {
                rt.seated = false;
                rt.facing = 'down';
                rt.motionState = rt.engineStatus === 'working' ? 'working' : (isConnected ? 'idle' : 'offline');
              }
              rt.targetPoint = null;
              rt.targetKind = null;
              rt.targetLabel = null;
              rt.targetWorkstation = null;
              rt.pendingGoal = null;
              rt.pendingTargetKind = null;
              runtimeChanged = true;
            }
          } else {
            rt.x += (dx / dist) * step;
            rt.z += (dz / dist) * step;
            rt.facing = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'right' : 'left') : (dz > 0 ? 'down' : 'up');
            rt.seated = false;
          }

          // Stuck detector: if no meaningful displacement for >= 0.9s while walking, reroute or stop cleanly
          if (rt.path.length > 0 && time - rt.lastProgressAt >= 900) {
            const prog = Math.hypot(rt.x - rt.lastProgressX, rt.z - rt.lastProgressZ);
            if (prog < 0.08) {
              rt.rerouteCount += 1;
              if (rt.rerouteCount <= 2 && rt.targetPoint) {
                this.commandMoveAgent(rt.id, rt.targetPoint.x, rt.targetPoint.z, {
                  targetKind: rt.targetKind ?? 'point',
                  workstation: rt.targetWorkstation,
                  label: rt.targetLabel ?? undefined,
                });
              } else {
                rt.path = [];
                rt.motionState = 'blocked';
                rt.blockedReason = 'Navigation stuck; safely recovered to idle position';
                this.deps.onNavigationNotice?.(`${rt.name}: path blocked — stopped safely.`);
                runtimeChanged = true;
              }
            }
            rt.lastProgressAt = time;
            rt.lastProgressX = rt.x;
            rt.lastProgressZ = rt.z;
          }
        }
      }

      if (rt.seated && Math.hypot(rt.x - rt.homeSeat.x, rt.z - rt.homeSeat.z) < 0.85) {
        activeRolesAtDesk.add(rt.matchedRole);
      }
    }

    const agents: Agent2D[] = Array.from(this.runtimeAgents.values()).map(rt => ({
      id: rt.id,
      name: rt.name,
      role: rt.role,
      status: rt.engineStatus,
      motionState: rt.motionState,
      x: rt.x,
      z: rt.z,
      seated: rt.seated,
      facing: rt.facing,
    }));

    for (const npc of this.placedNpcSprites) {
      const hiddenByRole = npc.replacesRole ? activeRolesAtDesk.has(npc.replacesRole) : false;
      const hiddenByProximity = agents.some(a => Math.hypot(a.x - npc.x, a.z - npc.z) < 1.15);
      npc.sprite.setVisible(!hiddenByRole && !hiddenByProximity);
    }

    // sync permanent seated Home Workspace CEO Desk Avatar (separate from walkable employee roster)
    const ceoSeat = this.workstationMap.ceo;
    if (ceoSeat) {
      const ceoDeskAgent: Agent2D = {
        id: 'ceo_desk_resident',
        name: 'Marcus Vance',
        role: 'CEO',
        status: 'working',
        motionState: 'working',
        x: ceoSeat.x,
        z: ceoSeat.z,
        seated: true,
        facing: (ceoSeat.facing ?? 'down') as Agent2D['facing'],
      };
      if (!this.ceoDeskSprite) {
        this.ceoDeskSprite = new AgentSprite(this, ceoDeskAgent);
      }
      this.ceoDeskSprite.sync(ceoDeskAgent, zoom, t);
      const ceoDepth = groundContactDepth(ceoSeat.z + 0.14);
      this.ceoDeskSprite.glyph.setDepth(ceoDepth);
      this.ceoDeskSprite.aura.setDepth(ceoDepth - 0.02);
      this.ceoDeskSprite.pill.setDepth(DEPTH_BAND.UI_LABELS);
    }

    // sync agent sprites + register native Phaser draggability once per sprite + ground-contact depth sorting
    const live = new Set(agents.map(a => a.id));
    for (const [id, sp] of this.sprites) {
      if (!live.has(id)) { sp.destroy(); this.sprites.delete(id); }
    }
    for (const a of agents) {
      let sp = this.sprites.get(a.id);
      const ox = sp ? sp.glyph.x : a.x, oz = sp ? sp.glyph.y : a.z;
      if (!sp) {
        sp = new AgentSprite(this, a);
        sp.glyph.setInteractive({
          hitArea: new Phaser.Geom.Rectangle(0, 2, 48, 50),
          hitAreaCallback: Phaser.Geom.Rectangle.Contains,
          useHandCursor: true,
          draggable: true,
        });
        sp.glyph.setData('agentId', a.id);
        this.input.setDraggable(sp.glyph);
        this.sprites.set(a.id, sp);
      }
      sp.sync(a, zoom, t);
      const agDepth = groundContactDepth(a.z + 0.14);
      sp.glyph.setDepth(agDepth);
      sp.aura.setDepth(agDepth - 0.02);
      sp.pill.setDepth(DEPTH_BAND.UI_LABELS);

      // Draw active walk path breadcrumbs for selected or moving agent
      const rt = this.runtimeAgents.get(a.id);
      if (rt && rt.path.length > 0 && (a.id === this.state.selectedId || rt.targetKind === 'workstation')) {
        const col = a.id === this.state.selectedId ? 0x38bdf8 : 0xa78bfa;
        this.fx.lineStyle(0.055, col, 0.72);
        this.fx.beginPath();
        this.fx.moveTo(rt.x, rt.z);
        for (const wp of rt.path) this.fx.lineTo(wp.x, wp.z);
        this.fx.strokePath();
        const dst = rt.path[rt.path.length - 1];
        const pulse = 0.28 + 0.08 * Math.sin(t * 5);
        this.fx.lineStyle(0.05, col, 0.9);
        this.fx.strokeCircle(dst.x, dst.z, pulse);
      }

      if (!a.seated && Math.hypot(a.x - ox, a.z - oz) > 0.02) {
        this.fx.lineStyle(0.08, 0x49d8ec, 0.32);
        this.fx.beginPath(); this.fx.moveTo(ox, oz); this.fx.lineTo(a.x, a.z); this.fx.strokePath();
      }
    }

    // Draw live native-drag route preview + destination indicator (camera stays still!)
    if ((this.draggingAgentId || this.draggingBotId) && this.dragPreviewPath) {
      const dragOrigin = this.draggingAgentId
        ? this.runtimeAgents.get(this.draggingAgentId)
        : this.draggingBotId
          ? this.botManager?.getSnapshotById(this.draggingBotId)
          : null;
      const res = this.dragPreviewPath;
      if (dragOrigin && res.reachable && res.waypoints.length > 0) {
        const previewCol = res.snappedGoal ? 0xf59e0b : 0x34d399;
        this.fx.lineStyle(0.08, previewCol, 0.92);
        this.fx.beginPath();
        this.fx.moveTo(dragOrigin.x, dragOrigin.z);
        for (const wp of res.waypoints) this.fx.lineTo(wp.x, wp.z);
        this.fx.strokePath();
        this.fx.fillStyle(previewCol, 0.22);
        this.fx.fillCircle(res.goal.x, res.goal.z, 0.42);
        this.fx.lineStyle(0.06, previewCol, 0.95);
        this.fx.strokeCircle(res.goal.x, res.goal.z, 0.44);
      } else if (this.dragPreviewGoal) {
        this.fx.fillStyle(0xef4444, 0.25);
        this.fx.fillCircle(this.dragPreviewGoal.x, this.dragPreviewGoal.z, 0.45);
        this.fx.lineStyle(0.07, 0xef4444, 0.95);
        this.fx.strokeCircle(this.dragPreviewGoal.x, this.dragPreviewGoal.z, 0.48);
      }
    }

    if (runtimeChanged) {
      this.deps.onAgentRuntimeUpdate?.(this.getAgentStatesSnapshot());
    }

    // Update top-down pet companions & autonomous helper bots
    this.petManager?.update(delta, this.openDoorIds, agents);
    const botsChanged = this.botManager?.update(
      delta,
      this.openDoorIds,
      this.navFurnBoxes,
      this.getEmployeeNavSnapshots(),
      this.selectedBotId,
      this.fx,
      zoom,
    ) ?? false;
    if (botsChanged) {
      this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
    }

    // Outdoor ambient environmental loops (canopy wind sway, lamp warm flicker, pond ripple/koi sync)
    for (const c of this.campusCanopies) {
      const dx = Math.sin(t * c.speed + c.phase) * c.ampX;
      const dz = Math.cos(t * c.speed * 0.72 + c.phase) * c.ampZ;
      c.img.setPosition(c.baseX + dx, c.baseZ + dz);
    }
    const sim = simulationTime.getState();
    const env2d = evaluateEnvironmentAtTime(sim.minutesOfDay);
    if (env2d.ambientTint2D.bgColor !== this.last2DBgHex) {
      this.cameras.main.setBackgroundColor(env2d.ambientTint2D.bgColor);
      this.last2DBgHex = env2d.ambientTint2D.bgColor;
    }
    if (this.atmosphereOverlay) {
      this.atmosphereOverlay.setFillStyle(env2d.ambientTint2D.color, 1).setAlpha(env2d.ambientTint2D.alpha);
    }
    if (this.roomLightZones.size > 0) {
      const litRooms = new Set<RoomId>(['reception']);
      if (env2d.nightFactor > 0.25) {
        const itemsForLight = this.hitItems2D.length > 0 ? this.hitItems2D : this.state.items;
        for (const a of itemsForLight) {
          if (!a.role) continue;
          const rt = this.runtimeAgents.get(a.id);
          const ax = rt ? rt.x : a.position.x;
          const az = rt ? rt.z : a.position.z;
          if (!isAgentOnDuty(a, sim.minutesOfDay)) continue;
          const zRoom = ROOM_ZONES_2D.find((r) => ax >= r.minX && ax <= r.maxX && az >= r.minZ && az <= r.maxZ);
          if (zRoom && this.roomLightZones.has(zRoom.id as RoomId)) litRooms.add(zRoom.id as RoomId);
        }
      }
      for (const [rid, rect] of this.roomLightZones.entries()) {
        if (env2d.nightFactor <= 0.25) {
          rect.setAlpha(0);
        } else if (litRooms.has(rid)) {
          rect.setFillStyle(0xffdfa0, 1).setAlpha(0.14 * env2d.nightFactor);
        } else {
          rect.setFillStyle(0x0b1224, 1).setAlpha(0.28 * env2d.nightFactor);
        }
      }
    }
    let extTint = 0xffffff;
    if (env2d.nightFactor > 0.25) {
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.ValueToColor(0xffffff),
        Phaser.Display.Color.ValueToColor(0x6c86b5),
        100,
        Math.round(env2d.nightFactor * 100),
      );
      extTint = Phaser.Display.Color.GetColor(Math.round(c.r), Math.round(c.g), Math.round(c.b));
    } else if (env2d.duskFactor > 0.15) {
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.ValueToColor(0xffffff),
        Phaser.Display.Color.ValueToColor(0xf6ba8f),
        100,
        Math.round(env2d.duskFactor * 65),
      );
      extTint = Phaser.Display.Color.GetColor(Math.round(c.r), Math.round(c.g), Math.round(c.b));
    }
    if (!this.deps.softwareRenderer && extTint !== this.lastExtTint) {
      this.lastExtTint = extTint;
      this.outdoorTileLayer?.setTint(extTint);
      this.exteriorImage?.setTint(extTint);
    }
    const lampTimeScale = 0.16 + env2d.nightFactor * 0.88;
    for (const glow of this.campusLampGlows) {
      glow.img.setAlpha(glow.baseAlpha * (0.88 + 0.12 * Math.sin(t * 2.4 + glow.phase)) * lampTimeScale);
    }
    if (this.pondDetailsSprite) {
      this.pondDetailsSprite.setAlpha(0.95 + 0.05 * Math.sin(t * 1.5));
    }

    // hover/selection rings on agents
    for (const a of agents) {
      const sel = a.id === this.state.selectedId;
      if (!sel) continue;
      this.fx.lineStyle(0.05, 0xB96D3D, 1);
      for (let i = 0; i < 10; i++) {
        const a0 = (i / 10) * TAU, a1 = a0 + (TAU / 10) * 0.6;
        this.fx.beginPath();
        this.fx.arc(a.x, a.z, 0.52, a0, a1);
        this.fx.strokePath();
      }
    }

    // meeting halo
    const meetN = agents.filter(a => Math.hypot(a.x - MEETING_ANCHOR_2D.x, a.z - MEETING_ANCHOR_2D.z) < 2.6).length;
    if (meetN >= 2) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 2);
      this.fx.fillStyle(0x7C3AED, 0.10 + 0.06 * pulse);
      this.fx.fillCircle(MEETING_ANCHOR_2D.x, MEETING_ANCHOR_2D.z, 2.3);
      this.fx.lineStyle(0.04, 0x7C3AED, 0.35 + 0.25 * pulse);
      for (let i = 0; i < 16; i++) {
        const a0 = (i / 16) * TAU, a1 = a0 + (TAU / 16) * 0.55;
        this.fx.beginPath();
        this.fx.arc(MEETING_ANCHOR_2D.x, MEETING_ANCHOR_2D.z, 2.3, a0, a1);
        this.fx.strokePath();
      }
    }

    // Persistent CEO Explorer Position & Heading Marker (synced live from 3D CEOPlayerEntity)
    const ceo = this.state.ceoPose;
    if (ceo) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.5);
      const coneHalf = 0.42;
      const coneLen = ceo.isFirstPerson ? 2.15 : 1.35;
      // Subtle directional field-of-view wedge
      this.fx.fillStyle(0xf59e0b, ceo.isFirstPerson ? 0.24 : 0.14);
      this.fx.beginPath();
      this.fx.moveTo(ceo.x, ceo.z);
      this.fx.arc(ceo.x, ceo.z, coneLen, ceo.yaw2d - coneHalf, ceo.yaw2d + coneHalf);
      this.fx.closePath();
      this.fx.fillPath();

      // Pulsing outer amber ring + solid terracotta core
      this.fx.lineStyle(0.08, 0xfbbf24, 0.72 + 0.28 * pulse);
      this.fx.strokeCircle(ceo.x, ceo.z, 0.52 + 0.08 * pulse);
      this.fx.fillStyle(0xd4622b, 0.96);
      this.fx.fillCircle(ceo.x, ceo.z, 0.36);
      this.fx.lineStyle(0.055, 0xffffff, 0.95);
      this.fx.strokeCircle(ceo.x, ceo.z, 0.36);

      // Heading tip dot
      this.fx.fillStyle(0xfef3c7, 0.98);
      this.fx.fillCircle(
        ceo.x + Math.cos(ceo.yaw2d) * 0.58,
        ceo.z + Math.sin(ceo.yaw2d) * 0.58,
        0.13,
      );
    }

    // Brain animations & luminous neural orbital telemetry (synced with shared brainPreset)
    const preset = BRAIN_COLOR_PRESETS[this.state.brainPreset ?? 'neural_violet'];
    const pPrimary = Number.parseInt(preset.primaryHex.slice(1), 16);
    const pSecondary = Number.parseInt(preset.secondaryHex.slice(1), 16);
    const pRing = Number.parseInt(preset.ringHex.slice(1), 16);
    const pHighlight = Number.parseInt(preset.highlightHex.slice(1), 16);

    const active = this.state.brainActive;
    const breathe = 1 + Math.sin(t * (active ? 4.2 : 1.6)) * (active ? 0.10 : 0.045);
    const base = ROTUNDA_R * 0.44;
    this.brainCore.setDisplaySize(base * breathe, base * breathe);
    if (!this.deps.softwareRenderer) this.brainCore.setTint(pPrimary);
    this.brainGlow.setAlpha(active ? 0.85 + 0.15 * Math.sin(t * 4.2) : 0.56 + 0.14 * Math.sin(t * 1.9));
    if (!this.deps.softwareRenderer) this.brainGlow.setTint(pRing);

    if (this.brainPixelSprite) {
      this.brainPixelSprite.anims.timeScale = active ? 1.6 : 0.85;
      const pBreathe = 1 + Math.sin(t * (active ? 4.2 : 1.6)) * (active ? 0.08 : 0.035);
      const pBase = ROTUNDA_R * 0.64;
      this.brainPixelSprite.setDisplaySize(pBase * pBreathe, pBase * 0.94 * pBreathe);
      if (!this.deps.softwareRenderer) {
        this.brainPixelSprite.setTint(preset.id === 'neural_violet' ? 0xffffff : pPrimary);
      }
    }

    if (this.neonClubSign) {
      this.neonClubSign.setAlpha(0.85 + 0.15 * Math.sin(t * 3));
    }

    // Subtle multi-ring orbital telemetry in Brain Rotunda (soft ambient idle, energized when active)
    const orbitSpeed = active ? 1.85 : 0.68;
    const orbitAlpha = active ? 0.92 : 0.52;
    for (let i = 0; i < this.brainDots.length; i++) {
      const a = t * orbitSpeed + (i * TAU) / Math.max(1, this.brainDots.length);
      const dot = this.brainDots[i].setPosition(
        BRAIN_ANCHOR_2D.x + Math.cos(a) * ROTUNDA_R * 0.43,
        BRAIN_ANCHOR_2D.z + Math.sin(a) * ROTUNDA_R * 0.43,
      ).setVisible(true).setAlpha(orbitAlpha);
      if (!this.deps.softwareRenderer) {
        dot.setTint(i === 1 ? pHighlight : i === 2 ? pSecondary : pRing);
      }
    }
    this.fx.lineStyle(0.032, pRing, active ? 0.42 : 0.2);
    for (let i = 0; i < 14; i++) {
      const a0 = t * (active ? 0.4 : 0.14) + (i / 14) * TAU;
      this.fx.beginPath();
      this.fx.arc(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z, ROTUNDA_R * 0.43, a0, a0 + (TAU / 14) * 0.48);
      this.fx.strokePath();
    }
    if (active) {
      const ph = (t * 0.9) % 1;
      this.fx.lineStyle(0.035, pSecondary, 0.55 * (1 - ph));
      this.fx.beginPath();
      this.fx.arc(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z, (base / 2) * breathe + ph * ROTUNDA_R * 0.35, 0, TAU);
      this.fx.strokePath();
    }

    // Label pills scaling & sync
    if (this.labelLayer) {
      const la = Phaser.Math.Clamp((zoom - 3.2) / 1.8, 0, 1);
      this.labelLayer.setVisible(this.state.labelsVisible && la > 0.02);
      this.labelLayer.setAlpha(la);
      const scale = 1 / zoom;
      for (const child of this.labelLayer.list) {
        if (child instanceof Phaser.GameObjects.Container) {
          child.setScale(scale);
        }
      }
    }
    if (time - this.labelSyncAt > 500) {
      this.syncLabels();
      this.labelSyncAt = time;
    }

    if (time - this.lastPersist > 500) this.persistCamera();

    if (
      this.deps.onAgentAnchorsUpdate &&
      !this.pausedByView &&
      (this.lastBadgeAnchorSig2D === '' || time - this.lastBadgeAnchorEmitAt2D >= 48)
    ) {
      const wv = cam.worldView;
      const cw = cam.width;
      const ch = cam.height;
      const zoomDist = Math.round((45 / Math.max(1, cam.zoom)) * 10) / 10;
      const anchors2d: Array<{ id: string; screenX: number; screenY: number; distance: number; visible: boolean }> = [];
      const sigParts: string[] = [];
      for (const [id, sp] of this.sprites) {
        const sx = Math.round((sp.glyph.x - wv.x) * zoom);
        const sy = Math.round((sp.glyph.y - 0.72 - wv.y) * zoom);
        const visible = sx >= -40 && sx <= cw + 40 && sy >= 0 && sy <= ch + 40 && zoom >= 4;
        anchors2d.push({ id, screenX: sx, screenY: sy, distance: zoomDist, visible });
        sigParts.push(`${id}:${Math.round(sx / 2) * 2},${Math.round(sy / 2) * 2},${visible ? 1 : 0}`);
      }
      const sig2d = sigParts.join('|');
      this.lastBadgeAnchorEmitAt2D = time;
      if (sig2d !== this.lastBadgeAnchorSig2D) {
        this.lastBadgeAnchorSig2D = sig2d;
        this.deps.onAgentAnchorsUpdate(anchors2d);
      }
    }

    // Sleep Phaser loop completely once interactive camera, drags, agents, bots, and wakeup settle
    if (this.wakeFrames > 0) this.wakeFrames--;
    const camMoving =
      this.dragActive ||
      Boolean(this.draggingAgentId) ||
      Boolean(this.draggingBotId) ||
      Math.abs(this.camTargetZoom - cam.zoom) >= 0.002 ||
      Math.abs(this.camTargetFocusX - this.camFocusX) >= 0.002 ||
      Math.abs(this.camTargetFocusZ - this.camFocusZ) >= 0.002;
    const anyPanKey = Boolean(
      this.panKeys && (
        this.panKeys.w.isDown || this.panKeys.a.isDown || this.panKeys.s.isDown || this.panKeys.d.isDown ||
        this.panKeys.up.isDown || this.panKeys.down.isDown || this.panKeys.left.isDown || this.panKeys.right.isDown
      ),
    );
    const anyAgentMoving = Array.from(this.runtimeAgents.values()).some((rt) => rt.path.length > 0);
    const anyBotOrPetTaskActive = Boolean(this.state.brainActive) && (
      this.getHelperBotsSnapshot().some((b) => b.state !== 'idle') ||
      (this.petManager?.getPetsSnapshot().some((p) => p.state === 'walking' || p.state === 'following' || p.state === 'playing') ?? false)
    );
    const hasMotion =
      this.wakeFrames > 0 ||
      camMoving ||
      anyPanKey ||
      runtimeChanged ||
      botsChanged ||
      anyAgentMoving ||
      anyBotOrPetTaskActive ||
      Boolean(this.state.brainActive);

    if (!hasMotion && this.game?.loop && !this.loopSleeping) {
      this.loopSleeping = true;
      this.game.loop.sleep();
      if (!document.hidden && this.idleWakeTimer === null) {
        this.idleWakeTimer = window.setTimeout(() => {
          this.idleWakeTimer = null;
          if (!this.created || document.hidden) return;
          const anyPathPending = Array.from(this.runtimeAgents.values()).some((rt) => rt.path.length > 0);
          if (anyPathPending || this.state.brainActive) {
            this.wakeLoop(12);
          }
        }, 1500);
      }
    }
  }

  private updateDragPreview(agentId: string, wx: number, wz: number, force: boolean): void {
    const rt = this.runtimeAgents.get(agentId);
    if (!rt) return;
    const now = this.time.now;
    if (!force && now - this.lastPreviewCalcAt < 65 && this.dragPreviewGoal && Math.hypot(wx - this.dragPreviewGoal.x, wz - this.dragPreviewGoal.z) < 0.18) {
      return;
    }
    this.lastPreviewCalcAt = now;
    this.dragPreviewGoal = { x: wx, z: wz };
    const others = Array.from(this.runtimeAgents.values())
      .filter(o => o.id !== agentId)
      .map(o => ({ x: o.x, z: o.z }));
    this.dragPreviewPath = findGridPath2D({ x: rt.x, z: rt.z }, this.dragPreviewGoal, this.openDoorIds, this.navFurnBoxes, others);
  }

  public commandMoveAgent(
    agentId: string,
    rawX: number,
    rawZ: number,
    options?: {
      targetKind?: 'point' | 'workstation';
      workstation?: { x: number; z: number; facing?: Agent2D['facing'] } | null;
      label?: string;
    },
  ): { ok: boolean; blockedReason: string | null; blockingDoorId: string | null } {
    if (!this.created || !this.time) {
      return { ok: false, blockedReason: '2D scene is not active', blockingDoorId: null };
    }
    const rt = this.runtimeAgents.get(agentId);
    if (!rt) return { ok: false, blockedReason: 'Employee not found in 2D scene', blockingDoorId: null };
    if (rt.engineStatus === 'on_leave') {
      return { ok: false, blockedReason: 'Employee is currently deactivated (On Leave)', blockingDoorId: null };
    }
    const others = Array.from(this.runtimeAgents.values())
      .filter(o => o.id !== agentId)
      .map(o => ({ x: o.x, z: o.z }));
    const res = findGridPath2D({ x: rt.x, z: rt.z }, { x: rawX, z: rawZ }, this.openDoorIds, this.navFurnBoxes, others);

    if (!res.reachable) {
      rt.path = [];
      rt.seated = false;
      rt.motionState = 'blocked';
      rt.blockedReason = res.blockedReason ?? 'Destination blocked';
      rt.blockingDoorId = res.blockingDoorId;
      rt.pendingGoal = { x: rawX, z: rawZ };
      rt.pendingTargetKind = options?.targetKind ?? 'point';
      rt.targetLabel = options?.label ?? resolveRoomOrAreaLabel(rawX, rawZ);
      this.deps.onNavigationNotice?.(`${rt.name}: ${rt.blockedReason}`);
      this.deps.onAgentRuntimeUpdate?.(this.getAgentStatesSnapshot());
      return { ok: false, blockedReason: rt.blockedReason, blockingDoorId: rt.blockingDoorId };
    }

    rt.seated = false;
    rt.path = res.waypoints;
    rt.targetPoint = res.goal;
    rt.targetKind = options?.targetKind ?? 'point';
    rt.targetWorkstation = options?.workstation ?? null;
    rt.targetLabel = options?.label ?? resolveRoomOrAreaLabel(res.goal.x, res.goal.z);
    rt.blockedReason = null;
    rt.blockingDoorId = null;
    rt.pendingGoal = null;
    rt.pendingTargetKind = null;
    rt.rerouteCount = 0;
    rt.lastProgressAt = this.time.now;
    rt.lastProgressX = rt.x;
    rt.lastProgressZ = rt.z;
    rt.motionState = rt.targetKind === 'workstation' ? 'approaching_workstation' : 'walking';
    this.deps.onAgentRuntimeUpdate?.(this.getAgentStatesSnapshot());
    this.wakeLoop(24);
    return { ok: true, blockedReason: null, blockingDoorId: null };
  }

  public commandAgentToPreset(agentId: string, destinationKey: string): { ok: boolean; blockedReason: string | null; blockingDoorId: string | null } {
    const rt = this.runtimeAgents.get(agentId);
    if (!rt) return { ok: false, blockedReason: 'Employee not found', blockingDoorId: null };
    if (destinationKey === 'desk') {
      return this.commandMoveAgent(agentId, rt.homeSeat.x, rt.homeSeat.z, {
        targetKind: 'workstation',
        workstation: rt.homeSeat,
        label: resolveRoomOrAreaLabel(rt.homeSeat.x, rt.homeSeat.z),
      });
    }
    const preset = PRESET_DESTINATIONS_2D[destinationKey];
    if (!preset) return { ok: false, blockedReason: `Unknown destination: ${destinationKey}`, blockingDoorId: null };
    return this.commandMoveAgent(agentId, preset.x, preset.z, {
      targetKind: 'point',
      label: preset.label,
    });
  }

  private getEmployeeNavSnapshots(): Array<{ id: string; name: string; x: number; z: number }> {
    return Array.from(this.runtimeAgents.values()).map(rt => ({
      id: rt.id,
      name: rt.name,
      x: rt.x,
      z: rt.z,
    }));
  }

  public selectHelperBot(botId: string | null): void {
    this.selectedBotId = botId && this.botManager?.hasBot(botId) ? botId : null;
    this.deps.onSelectBot?.(this.selectedBotId);
  }

  public commandMoveHelperBot(
    botId: string,
    tx: number,
    tz: number,
    label?: string,
  ): { ok: boolean; blockedReason: string | null; blockingDoorId: string | null } {
    if (!this.botManager) return { ok: false, blockedReason: 'Helper bot manager not initialized', blockingDoorId: null };
    const res = this.botManager.moveTo(
      botId,
      tx,
      tz,
      this.openDoorIds,
      this.navFurnBoxes,
      this.getEmployeeNavSnapshots(),
      { label },
    );
    if (!res) return { ok: false, blockedReason: 'Helper bot not found', blockingDoorId: null };
    if (!res.reachable && res.blockedReason) {
      const snap = this.botManager.getSnapshotById(botId);
      this.deps.onNavigationNotice?.(`${snap?.name ?? botId}: ${res.blockedReason}`);
    }
    this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
    return {
      ok: res.reachable,
      blockedReason: res.blockedReason,
      blockingDoorId: res.blockingDoorId,
    };
  }

  public commandHelperBotCapability(
    botId: string,
    capability: HelperBotCapability,
    targetAgentId?: string | null,
  ): { ok: boolean; blockedReason: string | null; blockingDoorId: string | null } {
    if (!this.botManager) return { ok: false, blockedReason: 'Helper bot manager not initialized', blockingDoorId: null };
    const targetEmp = targetAgentId
      ? this.runtimeAgents.get(targetAgentId)
      : (() => {
        const snap = this.botManager?.getSnapshotById(botId);
        return snap?.assignedEmployeeId ? this.runtimeAgents.get(snap.assignedEmployeeId) : undefined;
      })();

    const targetPoint = capability === 'move_between_workstations' && !targetEmp
      ? (() => {
        const pods = [
          { x: -11.5, z: -4.65, label: 'NE AI Pod' },
          { x: -9.4, z: -1.6, label: 'East Mid Pod' },
          { x: -19.25, z: 1.15, label: 'SW Design Pod' },
          { x: -11.95, z: 1.15, label: 'QA Pair Station' },
          { x: 11.4, z: -1.25, label: 'Office Floor SW' },
        ];
        const snap = this.botManager?.getSnapshotById(botId);
        const idx = pods.findIndex(p => snap && Math.hypot(p.x - snap.x, p.z - snap.z) < 2.2);
        return pods[(idx + 1) % pods.length];
      })()
      : capability === 'deliver_object' && !targetEmp
        ? PRESET_DESTINATIONS_2D.ceo_center
        : capability === 'assist_research' && !targetEmp
          ? PRESET_DESTINATIONS_2D.knowledge_center
          : null;

    const res = this.botManager.assignCapability(
      botId,
      capability,
      this.openDoorIds,
      this.navFurnBoxes,
      this.getEmployeeNavSnapshots(),
      {
        targetEmployee: targetEmp ? { id: targetEmp.id, name: targetEmp.name, x: targetEmp.x, z: targetEmp.z } : null,
        targetPoint,
      },
    );
    this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
    if (!res) return { ok: false, blockedReason: 'Helper bot not found', blockingDoorId: null };
    if (!res.reachable && res.blockedReason) {
      const snap = this.botManager.getSnapshotById(botId);
      this.deps.onNavigationNotice?.(`${snap?.name ?? botId}: ${res.blockedReason}`);
    }
    return { ok: res.reachable, blockedReason: res.blockedReason, blockingDoorId: res.blockingDoorId };
  }

  public summonHelperBotForEmployee(
    empId: string,
    capability: HelperBotCapability = 'assist_research',
  ): { ok: boolean; botId: string | null; blockedReason: string | null; blockingDoorId: string | null } {
    if (!this.botManager) return { ok: false, botId: null, blockedReason: 'Helper bot manager not initialized', blockingDoorId: null };
    const rt = this.runtimeAgents.get(empId);
    if (!rt) return { ok: false, botId: null, blockedReason: 'Employee not found in 2D scene', blockingDoorId: null };
    const outcome = this.botManager.summonForEmployee(
      { id: rt.id, name: rt.name, x: rt.x, z: rt.z },
      capability,
      this.openDoorIds,
      this.navFurnBoxes,
      this.getEmployeeNavSnapshots(),
    );
    this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
    if (!outcome) return { ok: false, botId: null, blockedReason: 'No helper bot available', blockingDoorId: null };
    if (!outcome.result.reachable && outcome.result.blockedReason) {
      this.deps.onNavigationNotice?.(`${outcome.botId}: ${outcome.result.blockedReason}`);
    }
    return {
      ok: outcome.result.reachable,
      botId: outcome.botId,
      blockedReason: outcome.result.blockedReason,
      blockingDoorId: outcome.result.blockingDoorId,
    };
  }

  public returnHelperBotToDock(botId: string): { ok: boolean; blockedReason: string | null; blockingDoorId: string | null } {
    if (!this.botManager) return { ok: false, blockedReason: 'Helper bot manager not initialized', blockingDoorId: null };
    const res = this.botManager.returnToDock(
      botId,
      this.openDoorIds,
      this.navFurnBoxes,
      this.getEmployeeNavSnapshots(),
    );
    this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
    if (!res) return { ok: false, blockedReason: 'Helper bot not found', blockingDoorId: null };
    return { ok: res.reachable, blockedReason: res.blockedReason, blockingDoorId: res.blockingDoorId };
  }

  public unassignHelperBotEmployee(empId: string): void {
    if (this.botManager?.unassignEmployee(empId)) {
      this.deps.onHelperBotsUpdate?.(this.getHelperBotsSnapshot());
    }
  }

  public getAgentStatesSnapshot(): AgentRuntimeState2D[] {
    return Array.from(this.runtimeAgents.values()).map(rt => ({
      id: rt.id,
      name: rt.name,
      role: rt.role,
      x: Number(rt.x.toFixed(2)),
      z: Number(rt.z.toFixed(2)),
      seated: rt.seated,
      facing: rt.facing,
      motionState: rt.motionState,
      locationLabel: resolveRoomOrAreaLabel(rt.x, rt.z),
      targetLabel: rt.targetLabel,
      blockedReason: rt.blockedReason,
      blockingDoorId: rt.blockingDoorId,
      pathLength: rt.path.length,
    }));
  }

  private frameForHit(): { items: PlacedItemMeta[]; agents: Agent2D[] } {
    const liveAgents: Agent2D[] = this.runtimeAgents.size > 0
      ? Array.from(this.runtimeAgents.values()).map(rt => ({
        id: rt.id,
        name: rt.name,
        role: rt.role,
        status: rt.engineStatus,
        motionState: rt.motionState,
        x: rt.x,
        z: rt.z,
        seated: rt.seated,
        facing: rt.facing,
      }))
      : projectAgents3DTo2D(this.deps.getAgents());
    return { items: this.hitItems2D, agents: liveAgents };
  }

  private pointerWorld(p: Phaser.Input.Pointer): [number, number] {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    return [wp.x, wp.y];
  }

  private getSafeViewport(cam: Phaser.Cameras.Scene2D.Camera): {
    left: number; right: number; top: number; bottom: number;
    availW: number; availH: number; safeCx: number; safeCy: number;
  } {
    if (this.camMode === 'full_campus') {
      return {
        left: 0, right: 0, top: 0, bottom: 0,
        availW: cam.width, availH: cam.height,
        safeCx: cam.width / 2, safeCy: cam.height / 2,
      };
    }
    const left = Math.max(0, Math.min(cam.width * 0.42, this.viewportInsets.left));
    const right = Math.max(0, Math.min(cam.width * 0.42, this.viewportInsets.right));
    const top = Math.max(0, Math.min(cam.height * 0.35, this.viewportInsets.top));
    const bottom = Math.max(0, Math.min(cam.height * 0.35, this.viewportInsets.bottom));
    const availW = Math.max(220, cam.width - left - right);
    const availH = Math.max(180, cam.height - top - bottom);
    return {
      left, right, top, bottom,
      availW, availH,
      safeCx: left + availW / 2,
      safeCy: top + availH / 2,
    };
  }

  private screenToWorldAt(
    sx: number,
    sy: number,
    fx: number,
    fz: number,
    zoom: number,
    cam: Phaser.Cameras.Scene2D.Camera,
  ): { x: number; z: number } {
    const safe = this.getSafeViewport(cam);
    return {
      x: fx + (sx - safe.safeCx) / zoom,
      z: fz + (sy - safe.safeCy) / zoom,
    };
  }

  private applyCameraCenter(cam: Phaser.Cameras.Scene2D.Camera): void {
    const safe = this.getSafeViewport(cam);
    const centerWorldX = this.camFocusX - (safe.safeCx - cam.width / 2) / cam.zoom;
    const centerWorldZ = this.camFocusZ - (safe.safeCy - cam.height / 2) / cam.zoom;
    cam.centerOn(centerWorldX, centerWorldZ);
  }

  private recomputeOverviewZoom(): void {
    const cam = this.cameras.main;
    const safe = this.getSafeViewport(cam);
    // Cover-fill guarantee so extended woodland never exposes dark outer canvas edges
    const extMinZoom = Math.max(
      cam.width / EXTENDED_CAMPUS_BOUNDS.w,
      cam.height / EXTENDED_CAMPUS_BOUNDS.h,
    );
    const targetW = this.fullscreenLocked ? 75.5 : CAMPUS_WORLD.w + 1.0;
    const targetH = this.fullscreenLocked ? 48.0 : CAMPUS_WORLD.h + 1.0;
    const safeFit = Math.min(safe.availW / targetW, safe.availH / targetH);
    this.camOverviewZoom = Phaser.Math.Clamp(Math.max(safeFit, extMinZoom), ZOOM_MIN, ZOOM_MAX);
    // Allow zooming cleanly out to the full extended campus envelope instead of locking at overview zoom
    this.camMinZoom = Phaser.Math.Clamp(extMinZoom, ZOOM_MIN, this.camOverviewZoom);
  }

  private clampCameraTargets(): void {
    const cam = this.cameras.main;
    const safe = this.getSafeViewport(cam);
    this.camTargetZoom = Phaser.Math.Clamp(this.camTargetZoom, this.camMinZoom, ZOOM_MAX);
    const z = this.camTargetZoom;

    // Snap smoothly back to dead-center overview when zoomed all the way out
    if (z <= this.camMinZoom * 1.015) {
      this.camTargetFocusX = CAMPUS_CENTER_X;
      this.camTargetFocusZ = CAMPUS_CENTER_Z;
      return;
    }

    const safeHalfW = safe.availW / (2 * z);
    const safeHalfH = safe.availH / (2 * z);
    const minFocusX = Math.min(CAMPUS_CENTER_X, CAMPUS_WORLD.minX + safeHalfW * 0.72);
    const maxFocusX = Math.max(CAMPUS_CENTER_X, CAMPUS_WORLD.maxX - safeHalfW * 0.72);
    const minFocusZ = Math.min(CAMPUS_CENTER_Z, CAMPUS_WORLD.minZ + safeHalfH * 0.72);
    const maxFocusZ = Math.max(CAMPUS_CENTER_Z, CAMPUS_WORLD.maxZ - safeHalfH * 0.72);

    let fx = Phaser.Math.Clamp(this.camTargetFocusX, minFocusX, maxFocusX);
    let fz = Phaser.Math.Clamp(this.camTargetFocusZ, minFocusZ, maxFocusZ);

    // Also keep full canvas strictly inside extended woodland bounds (zero dark outside void)
    const extShiftX = (safe.safeCx - cam.width / 2) / z;
    const extShiftZ = (safe.safeCy - cam.height / 2) / z;
    const visHalfW = cam.width / (2 * z);
    const visHalfH = cam.height / (2 * z);
    const minCenterX = EXTENDED_CAMPUS_BOUNDS.minX + visHalfW;
    const maxCenterX = EXTENDED_CAMPUS_BOUNDS.maxX - visHalfW;
    const minCenterZ = EXTENDED_CAMPUS_BOUNDS.minZ + visHalfH;
    const maxCenterZ = EXTENDED_CAMPUS_BOUNDS.maxZ - visHalfH;

    if (minCenterX <= maxCenterX) {
      const clampedCx = Phaser.Math.Clamp(fx - extShiftX, minCenterX, maxCenterX);
      fx = clampedCx + extShiftX;
    }
    if (minCenterZ <= maxCenterZ) {
      const clampedCz = Phaser.Math.Clamp(fz - extShiftZ, minCenterZ, maxCenterZ);
      fz = clampedCz + extShiftZ;
    }

    this.camTargetFocusX = fx;
    this.camTargetFocusZ = fz;
  }

  private fitCamera(): void {
    const cam = this.cameras.main;
    const availW = cam.width;
    const availH = cam.height;
    if (this.camMode === 'full_campus') {
      this.camFocusX = CAMPUS_CENTER_X;
      this.camFocusZ = CAMPUS_CENTER_Z;
      this.camTargetFocusX = CAMPUS_CENTER_X;
      this.camTargetFocusZ = CAMPUS_CENTER_Z;
      const targetZoom = Math.min(availW / CAMPUS_WORLD.w, availH / CAMPUS_WORLD.h);
      this.camOverviewZoom = Phaser.Math.Clamp(targetZoom, 6.0, ZOOM_MAX);
      this.camMinZoom = 6.0;
      this.camTargetZoom = this.camOverviewZoom;
      cam.zoom = this.camOverviewZoom;
      cam.centerOn(this.camFocusX, this.camFocusZ);
      return;
    }

    this.recomputeOverviewZoom();
    this.camFocusX = CAMPUS_CENTER_X;
    this.camFocusZ = CAMPUS_CENTER_Z;
    this.camTargetFocusX = CAMPUS_CENTER_X;
    this.camTargetFocusZ = CAMPUS_CENTER_Z;
    this.camTargetZoom = this.camOverviewZoom;
    cam.zoom = this.camOverviewZoom;
    this.applyCameraCenter(cam);
  }

  private persistCamera(): void {
    const cam = this.cameras?.main;
    if (!cam) return;
    persist.x = this.camFocusX;
    persist.z = this.camFocusZ;
    persist.zoom = cam.zoom;
    this.lastPersist = this.time.now;
  }
}
