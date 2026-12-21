import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { isEditableKeyboardTarget, ORTHO_ZOOM_LIMITS } from '../../../platform/keyboardUtils';
import {
  detectHardwareCapabilities,
  detectIntegratedWebGL,
  detectSoftwareWebGL,
  type HardwareCapabilityProfile,
} from './softwareRenderer';
import { ITEM_CATALOG, setCatalogBrandColor } from '../../furniture/catalog';
import { StaticBatcher, mergeStaticGroupByMaterial, resolvePlacedIdFromIntersection } from './StaticBatcher';
import { isStaffEmployee, type PlacedItemMeta, type AgentStatus, type AgentConfig } from '../../ai-agents/types';
import { addRoomLabels, updateBannerPlacement } from '../architecture/roomLabels';
import { loadBuildingGLB } from '../architecture/BuildingLoader';
import { DoorMeshManager } from '../architecture/BuildingDoorCarver';
import {
  buildGlassAndBrandingArchitecture,
  type ArchitecturalGlazingBundle,
} from '../architecture/GlassArchitecture';
import { WallArtGallery, type WallArtMetrics } from '../architecture/WallArtGallery';
import { WallSurfaceIndex } from '../architecture/WallSurfaceIndex';
import type { DisplayVisibilityMetrics } from './ScreenManager';
import { glassLibrary, type GlassMetrics, type GlassPresetKind } from '../materials/GlassPresets';
import { OfficePets3D, type PetSnapshot3D } from '../simulation/OfficePets3D';
import type { IdleBehaviorAgentSnapshot } from '../simulation/IdleWalkManager';
import {
  buildArchitecturalDiagnosticsGroup,
  runArchitecturalSurfaceAudit,
  runWholeBuildingLeakAudit,
  type ArchitecturalAuditReport,
  type WholeBuildingLeakReport,
} from '../architecture/ArchitecturalDiagnostics';
import {
  buildArchitecturalOpeningRegistry,
  type ArchitecturalOpeningRegistry,
} from '../architecture/ArchitecturalOpeningRegistry';
import { BOUNDS, BRAIN_ANCHOR, BRAIN_DAIS_Y, BRAIN_FALLBACK, CAMERA_LIMITS, CAMERA_RIGS, ROOM_CAMERA_RIGS, ROOM_ZONES, WORLD } from '../architecture/SpatialConfig';
import type { RoomId } from '../architecture/SpatialConfig';
import { RoomBoards } from './RoomBoards';
import type { RoomLiveContext } from './RoomBoards';
import { WorkstationRegistry } from '../architecture/WorkstationRegistry';
import { doorRegistry } from '../../simulation/doorGraph';
import { computeRotatedBoxXZ } from '../../simulation/orientation';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import { debugDrawZones } from '../architecture/RoomScanner';
import { getAutoLayout, getLayoutStats, DEFAULT_OFFICE_LAYOUT_VERSION } from '../architecture/RoomFurnisher';
import type { LayoutPreset } from '../architecture/RoomFurnisher';
import { buildObjectRegistry, validatePlacedItems, generateRoomStats, exportLayoutToFile } from '../architecture/ObjectRegistry';
import { ScreenManager } from './ScreenManager';
import { AgentController } from './AgentController';
import { SingleFrameScheduler, type TickScheduleResult } from './SingleFrameScheduler';
import { FIXED_SIM_STEP_S, MIN_SIM_STEP_S, SimulationClock } from './SimulationClock';
import { PostFX } from './PostFX';
import { ForensicProfiler, collectThreeMemoryInventory, type ForensicOverrides } from './ForensicProfiler';
import { setupCampus, type CampusEnvironment, type CampusEnvironmentMetrics } from '../architecture/CampusEnvironment';
import { DAYTIME_ENVIRONMENT_PRESET, evaluateEnvironmentAtTime } from '../architecture/EnvironmentConfig';
import { AtmosphericSky } from '../environment/AtmosphericSky';
import { LightingZoneManager, type LightingZoneMetrics } from '../lighting/LightingZoneManager';
import { simulationTime, type DayPhaseId, type SimulationTimeState } from '../../simulation/SimulationTimeService';
import { getPerformancePolicy, type PerformanceMode } from '../../simulation/PerformanceGovernor';
import {
  AdaptiveQualityController,
  hasSavedQualityTier,
  loadSavedQualityMode,
  loadSavedQualityTier,
  loadSavedTargetFps,
  normalizeQualityMode,
  normalizeQualityTier,
  normalizeTargetFps,
  QUALITY_TIER_CONFIGS,
  saveQualityMode,
  saveQualityTier,
  saveTargetFps,
  type QualityMode,
  type QualityTier,
  type TargetFpsOption,
} from '../../simulation/qualitySettings';
import {
  getAtelierWarmMaterials,
  hasAtelierWarmMaterials,
  setBuildingNormalDetailEnabled,
} from '../architecture/MaterialTheme';
import { onPBRTexturesLoaded, preloadPBRTextures } from '../architecture/PBRTextures';
import { NeuralBrainCore } from '../brain/NeuralBrainCore';
import {
  BRAIN_COLOR_PRESETS,
  loadSavedBrainPresetId,
  saveBrainPresetId,
  type BrainColorPresetId,
} from '../../simulation/brainPresets';
import type { DagStep } from './ScreenManager';
import { CEOPlayerEntity } from './CEOPlayerEntity';
import { CEOFirstPersonController } from './CEOFirstPersonController';
import type { CeoExplorerSnapshot } from '../../simulation/ceoSync';
import {
  STARTER_WORKSPACE_V1_MANIFEST,
  computeStarterCatalogTotals,
  validateStarterWorkspaceManifest,
  loadOrInitializeWorkspace,
  resetPersistedWorkspaceToStarter,
  resolveActiveWorkspaceId,
  saveWorkspaceItems,
  setActiveWorkspaceId,
  type PersistedWorkspaceItem,
  type WorkspaceInitialization,
} from '../../../data/starter-workspace';

// ── Rotation (Customize Mode): Q/E = ±15° fine, R/Shift+R = ±45° snap, wheel = ±15° ──
const ROT_FINE = Math.PI / 12; // 15°
const ROT_SNAP = Math.PI / 4;  // 45°
const normRot = (v: number): number => ((v % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
const toDeg = (v: number): number => Math.round((normRot(v) * 180) / Math.PI);

/** FREE ORBIT (user decision — the ±70° turntable rail is gone): the camera
 *  orbits a full 360° around the diorama, no invisible walls. Distance and
 *  polar clamps stay (never inside the walls, never under the ground plane —
 *  those are positional sanity, not rotation locks). Special rigs (ortho Top
 *  view, CEO close-up) relax the distance/polar limits in setView(). */
const ORBIT_LIMITS = {
  minDistance: CAMERA_LIMITS.minDistance,
  maxDistance: CAMERA_LIMITS.maxDistance,
  minPolarAngle: 0.12,
  maxPolarAngle: CAMERA_LIMITS.maxPolarAngle,
  minAzimuthAngle: -Infinity,
  maxAzimuthAngle: Infinity,
};

/** Turntable idle auto-rotate: the drift starts after this much no-input time
 *  in the default office view and stops on any interaction. With the free
 *  360° orbit there are no rails — it's one continuous, slow spin. */
const TURNTABLE_IDLE_MS = 10_000;
/** autoRotateSpeed (OrbitControls scale: 2.0 = 30 s/turn). */
const TURNTABLE_SPEED = 0.55;

/** Manual-camera mode (user decision): the building and the world never
 *  self-animate; only the user's drag moves the view. The idle turntable
 *  stays behind setTurntable(on) for a later UI toggle — flip this const
 *  (or call the method) to restore the slow 10 s idle spin. */
const ALLOW_IDLE_SPIN = false;

interface EngineCallbacks {
  onStatsUpdate: (items: PlacedItemMeta[]) => void;
  onSelect: (id: string | null) => void;
  onHoverAgent?: (id: string | null) => void;
  onAgentAnchorsUpdate?: (
    anchors: Array<{ id: string; screenX: number; screenY: number; distance: number; visible: boolean }>,
  ) => void;
  /** Live ghost yaw (0–360°) — drives the rotation HUD readout while placing. */
  onGhostRotate?: (degrees: number) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onEngineError?: (message: string) => void;
  onSceneReady?: () => void;
  onQualityTierChange?: (
    tier: QualityTier,
    autoAdapted: boolean,
    reason?: string,
    mode?: QualityMode,
    manualAdvisory?: boolean,
  ) => void;
}

export interface WalkCommandEvent {
  agentId: string;
  destination: string;
  seq: number;
}

export class AtelierEngine {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private ambientLight!: THREE.AmbientLight;
  private atmosphericSky?: AtmosphericSky;
  private lightingZones?: LightingZoneManager;
  private hardwareProfile!: HardwareCapabilityProfile;
  private qualityMode: QualityMode = loadSavedQualityMode();
  private qualityTier: QualityTier = loadSavedQualityTier();
  private targetFps: TargetFpsOption = loadSavedTargetFps();
  private adaptiveQuality = new AdaptiveQualityController();
  private adaptiveDowngradeReason: string | null = null;
  private manualLagAdvisory = false;
  private lastActiveRenderAt = 0;
  private lastSunShadowMinutes = simulationTime.getState().minutesOfDay;
  private windowMinimized = false;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.Camera;
  /** Idle-turntable switch (default = ALLOW_IDLE_SPIN). Off: the world is
   *  fully static — only the camera moves. Toggle via setTurntable(on). */
  private idleSpinEnabled = ALLOW_IDLE_SPIN;
  private renderer: THREE.WebGLRenderer;
  private readonly isSoftwareRenderer: boolean;
  private readonly isIntegratedGpu: boolean;
  private readonly rendererAntialias: boolean;
  private secondarySimAccum = 0;
  private softwareRenderDirty = true;
  private lastSoftwareRenderAt = 0;
  private postfx!: PostFX;
  private staticBatcher = new StaticBatcher();
  private campus: CampusEnvironment | null = null;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();

  // ── Turntable: idle auto-rotate state (default office view only) ──
  private lastInteraction = performance.now();

  /** Phase 14 — 2D mode: skip GPU render while the 3D canvas is hidden.
   *  Phase 10.1 — governed centrally by PerformanceGovernor so workspace/modal/background
   *  modes pause visual simulation, brain spin, ambient effects, and continuous WebGL renders. */
  private renderingPaused = false;
  private performanceMode: PerformanceMode = 'office_interactive';
  private webglRenderCount = 0;
  private lastWebglRenderAt = 0;
  private sceneReady = false;
  private dirtyFramesRemaining = 6;
  private orbitInteracting = false;
  private tabHidden = typeof document !== 'undefined' ? document.hidden : false;
  private idleHeartbeatTimer: number | null = null;
  private onVisibilityChange!: () => void;

  private buildingRoot!: THREE.Group;
  private floor!: THREE.Mesh;
  private selectionRing!: THREE.Mesh;
  private plinth!: THREE.Mesh;
  private egressGroup: THREE.Group | null = null;
  private egressArrows: THREE.Mesh[] = [];
  private ghostItem: THREE.Group | null = null;
  private ghostRotY = 0;
  private zoneDebug: THREE.Group | null = null;
  private anchorDebug: THREE.Group | null = null;
  private validationDebug: THREE.Group | null = null;
  private archDiagGroup: THREE.Group | null = null;

  public placedItems: PlacedItemMeta[] = [];
  private meshes = new Map<string, THREE.Group>();
  private avatars = new Map<string, THREE.Group>();
  private selectedId: string | null = null;
  private draggingId: string | null = null;
  private lastHoverProbeAt = 0;
  private lastHoveredAgentId: string | null = null;
  private badgeProjScratch = new THREE.Vector3();
  private lastBadgeAnchorSig = '';
  private lastBadgeAnchorEmitAt = 0;
  private doorManager: DoorMeshManager | null = null;
  private glassArchitecture: ArchitecturalGlazingBundle | null = null;
  private wallArtGallery: WallArtGallery | null = null;
  private wallSurfaceIndex: WallSurfaceIndex | null = null;
  private unsubPbrLoaded: (() => void) | null = null;
  private openingRegistry: ArchitecturalOpeningRegistry | null = null;
  private officePets: OfficePets3D | null = null;
  private walkCommandSeq = 0;
  private walkListeners = new Set<(cmd: WalkCommandEvent) => void>();
  private ceoEntity: CEOPlayerEntity | null = null;
  private ceoController: CEOFirstPersonController | null = null;
  private isCeoFirstPerson = false;
  private lastCeoEmitTime = 0;
  private lastCeoSig = '';
  private ceoPoseListeners = new Set<(snap: CeoExplorerSnapshot) => void>();
  private ceoViewListeners = new Set<(active: boolean) => void>();
  private ceoNoticeListeners = new Set<(msg: string) => void>();
  private savedOverviewState: {
    view: 'office' | 'ceo' | 'command' | 'knowledge' | 'top';
    activeIsOrtho: boolean;
    perspPos: THREE.Vector3;
    perspTarget: THREE.Vector3;
    perspFov: number;
    perspZoom: number;
    orthoPos: THREE.Vector3;
    orthoTarget: THREE.Vector3;
    orthoZoom: number;
  } | null = null;
  private dragOffset = new THREE.Vector3();

  private brandColor: string = STARTER_WORKSPACE_V1_MANIFEST.environment.brandColor;
  /** 'place'/'delete' undo — plus 'rotate' entries so rotations are fully undoable. */
  private history: (
    | { type: 'place' | 'delete'; item: PlacedItemMeta }
    | { type: 'rotate'; id: string; before: number; after: number }
  )[] = [];
  private _autoFurnishing = false;
  public customizing = false;

  public selectedItemType: string | null = null;
  public view: 'office' | 'ceo' | 'command' | 'knowledge' | 'top' = 'office';
  private callbacks: EngineCallbacks;

  private brainGroup: THREE.Group | null = null;
  private neuralBrain: NeuralBrainCore | null = null;
  private brainPresetId: BrainColorPresetId = loadSavedBrainPresetId();
  private voiceAudioProvider: (() => Uint8Array | null) | null = null;
  private simAudioOverride: Uint8Array | null = null;
  private brainLight: THREE.PointLight | null = null;
  private brainAnchor: THREE.Vector3 = BRAIN_FALLBACK.clone();
  private brainAccentLight!: THREE.PointLight;
  private commandAccentLight!: THREE.PointLight;

  private screenManager: ScreenManager;
  private agentController: AgentController;
  private roomBoards: RoomBoards | null = null;
  private liveDisplayContext: RoomLiveContext = {
    isConnected: false,
    tasks: [],
    auditLog: [],
    brainResponses: [],
    dagNodes: [],
  };
  private lastSimEnvUpdateAt = 0;
  private lastSmartDisplayAt = 0;
  private cachedActiveTasksCount = 0;
  private cachedWorkingNodesCount = 0;
  private cachedCompletedTasksCount = 0;
  private cachedWorkingAgentsCount = 0;
  private lastBannerCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastBannerCamQuat = new THREE.Quaternion(0, 0, 0, 0);
  private lastBannerCamId: number | null = null;
  private resolveRoomZoneCached = (x: number, z: number) => this.resolveRoomZoneAt(x, z);
  private roomLabelsGroup: THREE.Group | null = null;
  private workstationRegistry: WorkstationRegistry | null = null;

  /** Active canonical layout preset (v3.2 layout system). */
  public layoutPreset: LayoutPreset = 'default';
  private workspaceId: string = resolveActiveWorkspaceId();
  private workspaceInit: WorkspaceInitialization | null = null;

  private frameScheduler!: SingleFrameScheduler;
  private gpuFences: WebGLSync[] = [];
  private forensic = new ForensicProfiler();
  private forensicPrevAnimateAt = 0;
  private forensicStressActive = false;
  private disposed = false;
  private contextLost = false;
  private cameraTween: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    startFov: number;
    endFov: number;
    startTime: number;
    duration: number;
  } | null = null;
  private readonly simClock = new SimulationClock();
  private lastFrameTime = performance.now();
  private onPointerDown!: (e: PointerEvent) => void;
  private onPointerMove!: (e: PointerEvent) => void;
  private onPointerUp!: (e: PointerEvent) => void;
  private onWheel!: (e: WheelEvent) => void;
  private onKeyDown!: (e: KeyboardEvent) => void;
  private onWebGLContextLost!: (e: Event) => void;
  private onWebGLContextRestored!: () => void;
  private onWindowFocusResize!: () => void;

  calibrationActive = false;
  private calibQueue: string[] = [];
  private calibPts: Record<string, THREE.Vector3> = {};
  private calibDown = { x: 0, y: 0 };

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    const envPreset = DAYTIME_ENVIRONMENT_PRESET;
    this.scene.fog = new THREE.Fog(envPreset.fogColor, envPreset.fogNear, envPreset.fogFar);
    this.atmosphericSky = new AtmosphericSky(this.scene);

    const initW = Math.max(1, container.clientWidth);
    const initH = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(45, initW / initH, 0.1, 2500);
    this.camera.position.set(30, 24, 30);

    const aspect = initW / initH;
    const frustumSize = 52;
    this.orthoCamera = new THREE.OrthographicCamera(-frustumSize * aspect / 2, frustumSize * aspect / 2, frustumSize / 2, -frustumSize / 2, 0.1, 1000);
    this.orthoCamera.position.set(0, 60, 0.01);
    this.activeCamera = this.camera;

    const preflightCaps = detectHardwareCapabilities();
    const initialPlanTier: QualityTier = this.qualityMode === 'auto'
      ? preflightCaps.recommendedTier
      : loadSavedQualityTier(preflightCaps.recommendedTier);
    const willUseBloomPreflight =
      !preflightCaps.isSoftwareRenderer &&
      QUALITY_TIER_CONFIGS[initialPlanTier].bloomEnabled &&
      !(preflightCaps.isIntegratedGpu && initialPlanTier !== 'ultra');
    let usedAntialias = preflightCaps.preferAntialias && !willUseBloomPreflight;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: usedAntialias, powerPreference: 'high-performance' });
    } catch {
      // Fallback context without MSAA / high-performance hint for hybrid Optimus cold-start recovery
      usedAntialias = false;
      this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'default' });
    }
    this.rendererAntialias = usedAntialias;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = envPreset.exposure;
    this.renderer.transmissionResolutionScale = 0.25;
    container.appendChild(this.renderer.domElement);

    this.frameScheduler = new SingleFrameScheduler(() => this.animateTick(), undefined, this.targetFps);
    this.windowMinimized = this.isViewportMinimized();
    if (this.tabHidden || this.windowMinimized) this.frameScheduler.setBlocked(true);

    this.onWebGLContextLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.frameScheduler.setBlocked(true);
      this.gpuFences.length = 0;
      this.forensic.counters.contextLost++;
      this.forensic.discardPendingQueries();
      this.callbacks.onContextLost?.();
      console.warn('⚠️ WebGL context lost — pausing 3D frame render until restored');
    };
    this.onWebGLContextRestored = () => {
      this.contextLost = false;
      this.frameScheduler.setBlocked(this.isRenderBlocked());
      this.forensic.counters.contextRestored++;
      this.forensic.attachWebGLContext(this.renderer.getContext());
      this.markShadowsDirty();
      this.callbacks.onContextRestored?.();
      this.lastFrameTime = performance.now();
      this.simClock.reset(this.lastFrameTime);
      this.invalidateRender(4);
      console.log('♻️ WebGL context restored — resuming 3D rendering');
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onWebGLContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onWebGLContextRestored);

    const glCtx = this.renderer.getContext();
    this.hardwareProfile = detectHardwareCapabilities(glCtx);
    this.isSoftwareRenderer = this.hardwareProfile.isSoftwareRenderer || detectSoftwareWebGL(glCtx);
    this.isIntegratedGpu = this.hardwareProfile.isIntegratedGpu || detectIntegratedWebGL(glCtx);
    this.qualityTier = this.qualityMode === 'auto'
      ? this.hardwareProfile.recommendedTier
      : hasSavedQualityTier()
        ? loadSavedQualityTier(this.hardwareProfile.recommendedTier)
        : this.hardwareProfile.recommendedTier;
    const effectiveInitTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    const initTierCfg = QUALITY_TIER_CONFIGS[effectiveInitTier];
    this.renderer.shadowMap.enabled = !this.isSoftwareRenderer && initTierCfg.shadowsEnabled;
    glassLibrary.setSoftwareRenderer(this.isSoftwareRenderer);
    this.renderer.setPixelRatio(this.effectivePixelRatio(effectiveInitTier));
    this.renderer.setSize(initW, initH);

    // Phase 13 H1 — cinematic post-processing (bloom + tone-mapped output); bypass on Eco, software WebGL, or balanced iGPU.
    this.postfx = new PostFX(this.renderer, this.scene, this.camera, {
      disabled: this.isSoftwareRenderer,
    });
    this.postfx.setBloomEnabled(this.effectiveBloomEnabled(effectiveInitTier));
    this.postfx.setBloomParams(initTierCfg.bloomStrength);
    this.forensic.attachWebGLContext(glCtx);
    this.postfx.setProfiler(this.forensic);
    if (typeof window !== 'undefined' && window.location?.search?.includes('forensics=1')) {
      this.forensic.setEnabled(true);
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = false;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 0.95;
    this.controls.panSpeed = 0.85;
    this.controls.target.set(0, 0, 0);
    this.applyOrbitLimits();
    this.controls.update();

    // ── Turntable & tween cancellation: user gesture always wins immediately ──
    this.controls.addEventListener('start', () => {
      this.orbitInteracting = true;
      this.lastInteraction = performance.now();
      this.controls.autoRotate = false;
      this.cancelCameraTween();
      this.invalidateRender(4);
    });
    this.controls.addEventListener('end', () => {
      this.orbitInteracting = false;
      this.lastInteraction = performance.now();
      this.invalidateRender(6);
    });
    this.controls.addEventListener('change', () => {
      this.invalidateRender(3);
    });

    this.onVisibilityChange = () => {
      this.tabHidden = document.hidden;
      this.windowMinimized = this.windowMinimized || this.isViewportMinimized();
      this.frameScheduler.setBlocked(this.isRenderBlocked());
      if (!this.isRenderBlocked()) {
        this.lastFrameTime = performance.now();
        this.simClock.reset(this.lastFrameTime);
        this.invalidateRender(3);
      }
    };
    this.onWindowFocusResize = () => {
      const nextMin = this.isViewportMinimized();
      if (nextMin !== this.windowMinimized) {
        this.setWindowMinimized(nextMin);
      }
    };
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('resize', this.onWindowFocusResize);
    window.addEventListener('blur', this.onWindowFocusResize);
    window.addEventListener('focus', this.onWindowFocusResize);

    if (!this.isSoftwareRenderer) {
      const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      pmremGenerator.dispose();
      this.scene.environmentIntensity = envPreset.envIntensity;
    }

    // Single shadow-casting sunlight source spanning building + full outdoor campus
    const sunLight = new THREE.DirectionalLight(envPreset.sunColor, envPreset.sunIntensity);
    sunLight.position.set(...envPreset.sunDirection);
    sunLight.target.position.set(0, 6, 0);
    const effectiveShadowTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    sunLight.castShadow = !this.isSoftwareRenderer && QUALITY_TIER_CONFIGS[effectiveShadowTier].shadowsEnabled;
    const initShadowSize = this.effectiveShadowMapSize(effectiveShadowTier);
    sunLight.shadow.mapSize.set(initShadowSize, initShadowSize);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 175;
    sunLight.shadow.camera.left = -64;
    sunLight.shadow.camera.right = 64;
    sunLight.shadow.camera.top = 64;
    sunLight.shadow.camera.bottom = -64;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.035;
    this.sunLight = sunLight;
    this.scene.add(sunLight);
    this.scene.add(sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(envPreset.hemiSkyColor, envPreset.hemiGroundColor, envPreset.hemiIntensity);
    this.ambientLight = new THREE.AmbientLight(
      envPreset.ambientColor,
      envPreset.ambientIntensity + (this.isSoftwareRenderer ? 0.32 : 0),
    );
    this.scene.add(this.hemiLight);
    this.scene.add(this.ambientLight);

    const initPreset = BRAIN_COLOR_PRESETS[this.brainPresetId];
    this.brainAccentLight = new THREE.PointLight(initPreset.lightHex, 0.72, 6.8, 2);
    this.brainAccentLight.position.copy(BRAIN_FALLBACK);
    this.scene.add(this.brainAccentLight);

    this.commandAccentLight = new THREE.PointLight(0x49D8EC, 0.95, 9.5, 2);
    this.commandAccentLight.position.set(0, 4, 1.5);
    this.scene.add(this.commandAccentLight);

    this.lightingZones = new LightingZoneManager(this.scene, WORLD.floorY);

    // Keep plinth hidden until building + workspace finish loading so users never see an empty floor slab
    const warmMats = getAtelierWarmMaterials();
    this.unsubPbrLoaded = onPBRTexturesLoaded(() => {
      if (!this.disposed) this.invalidateRender(3);
    });
    void preloadPBRTextures();
    this.plinth = new THREE.Mesh(new THREE.BoxGeometry(45.5, 0.8, 33.5), warmMats.wallDark);
    this.plinth.position.set(0, -0.4, 0);
    this.plinth.receiveShadow = true;
    this.plinth.visible = false;
    this.scene.add(this.plinth);

    this.buildingRoot = new THREE.Group();
    this.scene.add(this.buildingRoot);
    this.scene.add(this.staticBatcher.group);

    const floorGeo = new THREE.PlaneGeometry(200, 200);
    const floorMat = new THREE.MeshStandardMaterial({ visible: false });
    this.floor = new THREE.Mesh(floorGeo, floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    const effectiveSceneTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    const sceneTierCfg = QUALITY_TIER_CONFIGS[effectiveSceneTier];
    loadBuildingGLB('/models/agent-build-v1-opt.glb', {
      softwareRenderer: this.isSoftwareRenderer,
      fastPBR: sceneTierCfg.fastPBR,
    }).then((building) => {
      if (this.disposed) {
        this.disposeObject(building, true);
        return;
      }
      this.buildingRoot.add(building);
      this.frameBuilding(building);
      // Phase 13 H3/I3 — sky-side campus (grass, trees, entrance walkway,
      // emissive path lights, contact shadow). Needs the loaded building for
      // its bbox, hence here — right after frameBuilding.
      // v4.3 — restored unconditionally: with the idle spin gone the world is
      // fully static, and the campus (grass, trees, walkway, path lights,
      // contact shadow) supplies the real depth the backdrop used to fake.
      const appliedTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
      setBuildingNormalDetailEnabled(this.buildingRoot, !QUALITY_TIER_CONFIGS[appliedTier].fastPBR);
      this.campus = setupCampus(this.scene, building, appliedTier);

      WORLD.floorY = (building.userData.floorY as number) ?? 0;
      this.floor.position.y = WORLD.floorY;
      this.selectionRing.position.y = WORLD.floorY + 0.12;
      this.agentController.floorY = WORLD.floorY;
      this.lightingZones?.syncFloorY(WORLD.floorY);
      doorRegistry.resetDefaults();
      this.doorManager = new DoorMeshManager(WORLD.floorY);
      this.scene.add(this.doorManager.group);
      const wallSurfaceIndex =
        (building.userData.wallSurfaceIndex as WallSurfaceIndex | undefined) ??
        new WallSurfaceIndex(building, WORLD.floorY);
      this.wallSurfaceIndex = wallSurfaceIndex;
      this.glassArchitecture = buildGlassAndBrandingArchitecture(building, WORLD.floorY, wallSurfaceIndex);
      this.scene.add(this.glassArchitecture.group);
      this.openingRegistry = buildArchitecturalOpeningRegistry(
        WORLD.floorY,
        this.glassArchitecture.windowSpecs,
      );
      glassLibrary.applyQualityTier(effectiveSceneTier);
      const onMergedGlass = (mergedMesh: THREE.Mesh, sources: THREE.Mesh[]) => {
        const preset = mergedMesh.userData.glassPreset as GlassPresetKind | undefined;
        if (preset) glassLibrary.replaceGlassMeshes(sources, mergedMesh, preset);
      };
      mergeStaticGroupByMaterial(this.doorManager.group, {
        shouldSkipObject: (obj) => Boolean(obj.userData.isDoorLeaf || obj.userData.isDoorHitBox),
        onMergedBucket: onMergedGlass,
      });
      mergeStaticGroupByMaterial(this.glassArchitecture.group, {
        onMergedBucket: onMergedGlass,
      });
      this.snapToOfficeOverview();
      console.log(`🏗️ Interior floor height synced: ${WORLD.floorY.toFixed(3)}`);

      this.workstationRegistry = new WorkstationRegistry(building, this.buildingRoot);
      this.agentController.setWorkstationRegistry(this.workstationRegistry);
      this.loadWorkspaceOnBoot();
      const screenPositions = this.placedItems
        .filter((item) => item.type === 'wall_screen' || item.type === 'projector_screen')
        .map((item) => ({ x: item.position.x, z: item.position.z }));
      this.lightingZones?.attachWallLuminaires(wallSurfaceIndex, screenPositions);
      this.wallArtGallery = new WallArtGallery(building, WORLD.floorY, screenPositions, wallSurfaceIndex);
      this.scene.add(this.wallArtGallery.group);
      this.plinth.visible = true;
      if (this.screenManager.hudMesh) this.screenManager.hudMesh.visible = true;
      this.officePets = new OfficePets3D(this.scene, this.getWalkableFloorY);
      this.ceoEntity = new CEOPlayerEntity(this.scene, 20.1, WORLD.floorY, 2.35, -Math.PI * 0.68);
      this.ceoController = new CEOFirstPersonController(
        Math.max(1, this.container.clientWidth) / Math.max(1, this.container.clientHeight),
        {
          domElement: this.renderer.domElement,
          entity: this.ceoEntity,
          getFloorYAt: this.getWalkableFloorY,
          getDoorManager: () => this.doorManager,
          getAvatars: () => this.avatars,
          getPlacedMeshes: () => this.meshes,
          getPlacedItems: () => this.placedItems,
          getOfficePets: () => this.officePets,
          onToggleDoor: (doorId) => this.toggleDoor(doorId),
          onSelectEntity: (id) => this.setSelected(id),
          onInteractionNotice: (msg) => this.ceoNoticeListeners.forEach((cb) => cb(msg)),
          onRequestExit: () => this.exitCeoView(),
        },
      );
      this.emitCeoPoseSnapshot();
      this.roomLabelsGroup = addRoomLabels(this.scene, WORLD.floorY);
      this.initBrain(this.detectBrainAnchor(building));
      this.markShadowsDirty();
      this.rebuildStaticBatches();
      this.sceneReady = true;
      this.callbacks.onSceneReady?.();
      this.invalidateRender(4);
      // Warm shaders + shadow depth programs off-startup-critical-path so walking never stalls mid-session
      this.scheduleWarmupCompile();
    }).catch((err: unknown) => {
      console.error('Failed to load building GLB', err);
      const detail = err instanceof Error ? err.message : 'Unable to load 3D office building model';
      this.callbacks.onEngineError?.(detail);
    });

    this.screenManager = new ScreenManager();
    this.screenManager.initHUD(this.scene);
    if (this.screenManager.hudMesh) this.screenManager.hudMesh.visible = false;
    this.startIdleHeartbeat();
    this.agentController = new AgentController(
      this.scene,
      this.screenManager,
      this.placedItems,
      this.meshes,
      this.avatars,
      this.getWalkableFloorY,
    );
    this.agentController.setProfiler(this.forensic);
    this.roomBoards = new RoomBoards(this.screenManager);

    this.setupSelectionRing();
    this.setupEventListeners();
    this.invalidateRender(1);
  }

  // ════════════════════════════════════════════════════════════════════
  // Phase 13 — Cinematic Environment now lives in ../architecture/CampusEnvironment.ts
  // ════════════════════════════════════════════════════════════════════

  private disposeObject(root: THREE.Object3D, disposeMaterials = false) {
    const sharedMats = hasAtelierWarmMaterials()
      ? new Set<THREE.Material>(Object.values(getAtelierWarmMaterials()))
      : new Set<THREE.Material>();
    root.traverse(c => {
      if (c instanceof THREE.Mesh || c instanceof THREE.Points) {
        if (c.geometry && !c.geometry.userData?.sharedAsset) {
          c.geometry.dispose();
        }
        if (disposeMaterials) {
          const mat = c.material as THREE.Material | THREE.Material[];
          const mats = Array.isArray(mat) ? mat : [mat];
          mats.forEach(m => {
            if (m && !m.userData?.sharedAsset && !sharedMats.has(m)) m.dispose();
          });
        }
      }
    });
  }

  private rebuildStaticBatches(extraExcludedId?: string | null): void {
    const t0 = this.forensic.enabled ? performance.now() : 0;
    const excluded = new Set<string>();
    if (this.draggingId) excluded.add(this.draggingId);
    if (extraExcludedId) excluded.add(extraExcludedId);
    this.staticBatcher.rebuild(this.placedItems, this.meshes, excluded.size > 0 ? excluded : undefined);
    if (this.forensic.enabled) this.forensic.record('static_batcher', performance.now() - t0);
  }

  private clampX = (x: number) => Math.max(BOUNDS.minX, Math.min(BOUNDS.maxX, x));
  private clampZ = (z: number) => Math.max(BOUNDS.minZ, Math.min(BOUNDS.maxZ, z));

  /**
   * Resolves exact walkable surface Y at world (x, z): exterior terrain / sculpted hills,
   * Grand East Reception Staircase ramp (connecting floorY down to plaza), raised Brain
   * rotunda dais (floorY + BRAIN_DAIS_Y), or main building slab (floorY).
   * Uses O(1) calibrated zone geometry so per-frame agent grounding never raycasts
   * against the 1M-vertex merged GLB mesh.
   */
  public getWalkableFloorY = (x: number, z: number): number => {
    // Compact Switchback East Entrance Terrace:
    //  - Portico Balcony Deck: X in [22.15, 24.45], |Z| <= 2.25 => floorY
    //  - Upper Flight (+Z): X in [22.25, 24.45], Z in (2.10, 7.60] => floorY..6.08
    //  - Mid-Terrace Overlook Landing: X in [22.25, 26.75], Z in (7.60, 9.75] => 6.08
    //  - Lower Flight (-Z): X in [24.58, 26.75], Z in [-1.90, 7.60] => 6.08..0.03
    if (x >= 22.15 && x <= 24.48 && Math.abs(z) <= 2.25) {
      return WORLD.floorY;
    }
    if (x >= 22.22 && x <= 24.45 && z > 2.10 && z <= 7.60) {
      const frac = Math.min(1, Math.max(0, (z - 2.10) / 5.50));
      return WORLD.floorY * (1 - frac) + 6.08 * frac;
    }
    if (x >= 22.22 && x <= 26.78 && z > 7.60 && z <= 9.75) {
      return 6.08;
    }
    if (x >= 24.55 && x <= 26.78 && z >= -1.90 && z <= 7.60) {
      const frac = Math.min(1, Math.max(0, (7.60 - z) / 9.50));
      return 6.08 * (1 - frac) + 0.03 * frac;
    }

    const insideBuilding = x >= -23.3 && x <= 23.3 && z >= -17.45 && z <= 17.45;
    if (!insideBuilding) {
      const padX = Math.max(0, Math.abs(x - 1.5) - 39);
      const padZ = Math.max(0, Math.abs(z) - 27);
      const padDist = Math.hypot(padX, padZ);
      if (padDist <= 0.01) return 0.03;
      const hillMask = THREE.MathUtils.smoothstep(padDist, 2, 46);
      const wave1 = Math.sin(x * 0.042 + 0.5) * Math.cos(z * 0.038 - 0.3) * 3.4;
      const wave2 = Math.sin((x + z) * 0.085) * 1.15;
      const ridge = Math.max(0, Math.sin(x * 0.024 - z * 0.022 + 1.2)) * 2.8;
      return 0.03 + hillMask * Math.max(0, wave1 + wave2 + ridge + 1.4);
    }
    // Smooth 4-step staircase between Central Spine landing (-3.05) and Brain Core Dais (-5.25)
    if (z >= -1.42 && z <= 0.82 && x <= -3.05 && x >= -5.25) {
      const frac = Math.min(1, Math.max(0, (-3.05 - x) / (5.25 - 3.05)));
      return WORLD.floorY + frac * BRAIN_DAIS_Y;
    }
    const dx = x - BRAIN_ANCHOR.x;
    const dz = z - BRAIN_ANCHOR.z;
    if (dx * dx + dz * dz <= 4.65 * 4.65) {
      return WORLD.floorY + BRAIN_DAIS_Y;
    }
    return WORLD.floorY;
  };

  private frameBuilding(building: THREE.Object3D) {
    const box = new THREE.Box3().setFromObject(building);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());

    this.controls.target.copy(center);

    const maxDim = Math.max(size.x, size.y, size.z);
    const fov = this.camera.fov * (Math.PI / 180);
    const distance = Math.abs(maxDim / 2 / Math.tan(fov / 2)) * 1.5;

    this.camera.position.set(center.x + distance * 0.5, center.y + distance * 0.6, center.z + distance);
    this.camera.updateProjectionMatrix();
    this.controls.update();

    this.plinth.scale.set(size.x / 45.5, 1, size.z / 33.5);
    this.plinth.position.set(center.x, -0.4, center.z);
  }

  private toPersistedWorkspaceItems(): PersistedWorkspaceItem[] {
    return this.placedItems.map((item) => ({
      id: item.id,
      type: item.type,
      x: item.position.x,
      z: item.position.z,
      rotation: item.rotation,
      dy: (item.y ?? WORLD.floorY) - WORLD.floorY,
      ws: Boolean(item.ws),
      role: item.role,
      status: item.status,
      config: item.config ? { ...item.config } : undefined,
    }));
  }

  private persistWorkspace(): void {
    if (this._autoFurnishing || this.forensicStressActive) return;
    const saved = saveWorkspaceItems(
      this.workspaceId,
      this.layoutPreset,
      this.toPersistedWorkspaceItems(),
    );
    this.workspaceInit = saved.initialization;
  }

  private applyPersistedWorkspaceItems(items: PersistedWorkspaceItem[]): void {
    if (!this.workstationRegistry) return;
    this._autoFurnishing = true;

    const furnitureItems = items.filter((entry) => !entry.role && !ITEM_CATALOG[entry.type]?.role);
    const staffItems = items.filter((entry) => Boolean(entry.role || ITEM_CATALOG[entry.type]?.role));

    for (const entry of furnitureItems) {
      if (!ITEM_CATALOG[entry.type]) continue;
      const placedId = this.placeItem(
        entry.type,
        new THREE.Vector3(entry.x, WORLD.floorY, entry.z),
        entry.rotation ?? 0,
        undefined,
        entry.dy ?? 0,
        entry.id,
      );
      const isWs =
        Boolean(entry.ws) ||
        entry.type === 'workstation_set' ||
        entry.type === 'command_console' ||
        entry.type === 'reception_desk';
      if (isWs) {
        const meta = this.placedItems[this.placedItems.length - 1];
        if (meta && meta.id === placedId) {
          meta.ws = true;
          this.workstationRegistry.registerManualWorkstation(
            new THREE.Vector3(entry.x, WORLD.floorY + (entry.dy ?? 0), entry.z),
            entry.rotation ?? 0,
            placedId,
            { deskType: entry.type },
          );
        }
      }
    }

    this.rebuildDynamicNavObstacles();

    for (const member of staffItems) {
      if (!ITEM_CATALOG[member.type]) continue;
      const placedId = this.placeItem(
        member.type,
        new THREE.Vector3(member.x, WORLD.floorY, member.z),
        member.rotation ?? 0,
        member.config,
        member.dy ?? 0,
        member.id,
      );
      const meta = this.placedItems.find((i) => i.id === placedId);
      const mesh = this.meshes.get(placedId);
      const restoredStatus =
        member.status ?? (member.type === 'ceo_desk' ? 'working' : 'idle');
      if (meta) {
        meta.status = restoredStatus;
      }
      if (mesh) {
        this.screenManager.updateAgentScreenStatus(mesh, restoredStatus);
      }
    }

    this._autoFurnishing = false;
    this.history = [];
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    this.refreshSystemHUD();
    this.callbacks.onStatsUpdate(this.placedItems);
  }

  private loadWorkspaceOnBoot(): void {
    const { record, wasFreshlySeeded } = loadOrInitializeWorkspace(this.workspaceId);
    this.workspaceInit = record.initialization;
    this.layoutPreset = record.preset;
    this.applyPersistedWorkspaceItems(record.items);
    const seats = this.placedItems.reduce((sum, item) => sum + item.seats, 0);
    const totalUsd = this.placedItems.reduce((sum, item) => sum + item.price, 0);
    console.log(
      `🏢 Workspace '${this.workspaceId}' ${wasFreshlySeeded ? 'seeded with Starter Workspace v1' : 'restored from local persistence'}: ${this.placedItems.length} objects · ${seats} seats · $${totalUsd.toLocaleString()}`,
    );
  }

  public getWorkspaceMetadata() {
    const seats = this.placedItems.reduce((sum, item) => sum + item.seats, 0);
    const estimatedTotalUsd = this.placedItems.reduce((sum, item) => sum + item.price, 0);
    const staffCount = this.placedItems.filter((item) => Boolean(item.role)).length;
    return {
      workspaceId: this.workspaceId,
      preset: this.layoutPreset,
      initialization: this.workspaceInit ? { ...this.workspaceInit } : null,
      itemCount: this.placedItems.length,
      furnitureCount: this.placedItems.length - staffCount,
      staffCount,
      seats,
      estimatedTotalUsd,
      starterManifestTotals: computeStarterCatalogTotals(),
      manifestValidation: validateStarterWorkspaceManifest(STARTER_WORKSPACE_V1_MANIFEST),
    };
  }

  public switchWorkspace(nextWorkspaceId: string) {
    this.workspaceId = setActiveWorkspaceId(nextWorkspaceId);
    this.clearAll(false);
    this.workstationRegistry = new WorkstationRegistry(this.buildingRoot, this.buildingRoot);
    this.agentController.setWorkstationRegistry(this.workstationRegistry);
    this.loadWorkspaceOnBoot();
    return this.getWorkspaceMetadata();
  }

  private autoFurnish(preset: LayoutPreset = this.layoutPreset) {
    if (!this.workstationRegistry) return;
    this._autoFurnishing = true;
    this.layoutPreset = preset;
    const layout = getAutoLayout(preset);
    layout.forEach(entry => {
      const placedId = this.placeItem(entry.type, new THREE.Vector3(entry.x, WORLD.floorY, entry.z), entry.r ?? 0, undefined, entry.dy ?? 0);
      if (entry.ws) {
        const meta = this.placedItems[this.placedItems.length - 1];
        meta.ws = true;
        this.workstationRegistry!.registerManualWorkstation(
          new THREE.Vector3(entry.x, WORLD.floorY + (entry.dy ?? 0), entry.z),
          entry.r ?? 0,
          placedId,
          { deskType: entry.type },
        );
      }
    });
    this._autoFurnishing = false;
    this.history = [];
    const wsCount = layout.filter(e => e.ws).length;
    console.log(`🪑 Auto-furnished ${layout.length} items · ${wsCount} screen-linked desks (canonical v${DEFAULT_OFFICE_LAYOUT_VERSION}, preset '${preset}').`);
    this.roomBoards?.redraw(this.placedItems, this.meshes);
  }

  /**
   * Synchronize dynamic furniture, shelving, desk, and tree obstacles into
   * UnifiedNavGrid whenever the layout is furnished, moved, rotated, or edited.
   */
  public rebuildDynamicNavObstacles(): void {
    unifiedNav3D.clearObstaclesByKind('furniture');
    unifiedNav3D.clearObstaclesByKind('vegetation');
    unifiedNav3D.clearObstaclesByKind('wall');

    // Lock all fixed architectural glass windows (including full-height perimeter bays) as non-walkable wall barriers
    if (this.glassArchitecture) {
      for (const wc of this.glassArchitecture.windowColliders) {
        unifiedNav3D.setObstacle({
          id: wc.id,
          kind: 'wall',
          minX: wc.minX,
          maxX: wc.maxX,
          minZ: wc.minZ,
          maxZ: wc.maxZ,
        });
      }
    }

    const footprintSizes: Record<string, [number, number]> = {
      conference_table: [1.62, 0.56],
      projector_screen: [1.75, 0.42],
      reading_table: [0.85, 0.45],
      round_table: [0.54, 0.54],
      coffee_table: [0.45, 0.32],
      bookshelf_large: [0.60, 0.24],
      archive_server: [0.42, 0.34],
      filing_cabinet: [0.36, 0.32],
      lounge_sofa: [0.90, 0.40],
      waiting_bench: [0.92, 0.28],
      lounge_chair: [0.32, 0.32],
      chair: [0.22, 0.22],
      plant_large: [0.32, 0.32],
    };

    if (this.workstationRegistry) {
      for (const fp of this.workstationRegistry.getCollisionFootprints()) {
        unifiedNav3D.setObstacle({
          id: fp.id,
          kind: 'furniture',
          roomId: fp.roomId,
          ...fp.box,
        });
      }
    }

    for (const item of this.placedItems) {
      if (item.role || item.ws) continue;
      const dims = footprintSizes[item.type];
      if (!dims) continue;
      const box = computeRotatedBoxXZ(item.position.x, item.position.z, { x: 0, z: 0 }, dims[0], dims[1], item.rotation);
      unifiedNav3D.setObstacle({
        id: item.id,
        kind: item.type === 'plant_large' ? 'vegetation' : 'furniture',
        ...box,
      });
    }
  }

  // ── RESET OFFICE: restore the canonical default layout ──
  // No arg → resets to Starter Workspace v1 ('default'). Pass a preset to switch:
  //   window.atelierEngine.resetOffice('dense')
  public resetOffice(preset: LayoutPreset = 'default') {
    this.clearAll(false);
    if (this.brainGroup) {
      this.neuralBrain?.dispose();
      this.neuralBrain = null;
      this.disposeObject(this.brainGroup, true); // brain materials are per-instance — safe
      this.scene.remove(this.brainGroup);
      this.brainGroup = null;
      this.brainLight = null;
    }
    this.workstationRegistry = new WorkstationRegistry(this.buildingRoot, this.buildingRoot);
    this.agentController.setWorkstationRegistry(this.workstationRegistry);
    if (preset === 'default') {
      const record = resetPersistedWorkspaceToStarter(this.workspaceId, 'default');
      this.workspaceInit = record.initialization;
      this.layoutPreset = 'default';
      this.applyPersistedWorkspaceItems(record.items);
    } else {
      this.autoFurnish(preset);
      this.rebuildDynamicNavObstacles();
      this.spawnDefaultTeam(false);
      this.persistWorkspace();
    }
    this.initBrain(this.detectBrainAnchor(this.buildingRoot));
    this.validateLayout();
    console.log(`🔄 Office reset to canonical layout v${DEFAULT_OFFICE_LAYOUT_VERSION} (preset: ${preset}, workspace: ${this.workspaceId})`);
  }

  /** Switch layout preset live and rebuild: 'standard' | 'dense' | 'sparse' */
  public setPreset(preset: LayoutPreset) {
    console.log(`🎚️ Switching layout preset → '${preset}'`);
    this.resetOffice(preset);
  }

  /** Per-room canonical census from the v3.2 layout system (pure data). */
  public showCanonicalCensus(): void {
    const stats = getLayoutStats(this.layoutPreset);
    let total = 0, wsTotal = 0;
    console.log(`%c[Canonical Census — v${DEFAULT_OFFICE_LAYOUT_VERSION}, preset '${this.layoutPreset}']`, 'color:#1976D2;font-weight:bold;font-size:14px');
    console.table(Object.entries(stats).map(([room, s]) => {
      total += s.count; wsTotal += s.ws;
      return {
        Room: room,
        Items: s.count,
        Workstations: s.ws,
        Types: Object.entries(s.types).map(([t, n]) => `${t}×${n}`).join(', '),
      };
    }));
    console.log(`TOTAL: ${total} items · ${wsTotal} screen-linked workstations`);
  }

  // ── ENHANCED: Dump object registry with summary ──
  public dumpObjectRegistry() {
    const reg = buildObjectRegistry(this.buildingRoot);
    const summary = {
      total: reg.length,
      structural: reg.filter(o => o.structural).length,
      furniture: reg.filter(o => o.category === 'FURNITURE').length,
      technology: reg.filter(o => o.category === 'TECHNOLOGY').length,
      decoration: reg.filter(o => o.category === 'DECORATION').length,
    };

    console.log(`📦 Object inventory: ${summary.total} meshes`);
    console.table(summary);

    const json = JSON.stringify(reg, null, 2);
    void navigator.clipboard?.writeText?.(json)?.catch(() => { });
    console.log('%c📋 Full JSON copied to clipboard', 'color:#2E7D32;font-weight:bold');

    return reg;
  }

  // ── ENHANCED: Validate with visual feedback. Now RETURNS the report. ──
  public validateLayout(showVisual = true) {
    const results = validatePlacedItems(this.placedItems);

    const okCount = results.filter(r => r.level === 'OK').length;
    const warnCount = results.filter(r => r.level === 'WARNING').length;
    const errCount = results.filter(r => r.level === 'ERROR').length;

    console.log(`[Layout Validation] ✓ ${okCount} OK · ⚠ ${warnCount} Warnings · ✗ ${errCount} Errors`);
    results.forEach(r => {
      const icon = r.level === 'OK' ? '✓' : r.level === 'WARNING' ? '⚠' : '✗';
      const color = r.level === 'OK' ? '#2E7D32' : r.level === 'WARNING' ? '#F57C00' : '#D32F2F';
      console.log(`%c${icon} ${r.message}`, `color:${color}`);
    });

    if (showVisual) {
      if (this.validationDebug) {
        this.disposeObject(this.validationDebug, true);
        this.scene.remove(this.validationDebug);
        this.validationDebug = null;
      }

      const group = new THREE.Group();
      results.filter(r => r.level !== 'OK' && r.position).forEach(r => {
        const color = r.level === 'WARNING' ? 0xF57C00 : 0xD32F2F;
        const sphere = new THREE.Mesh(
          new THREE.SphereGeometry(0.15, 12, 12),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8 })
        );
        sphere.position.set(r.position!.x, WORLD.floorY + 2.0, r.position!.z);
        group.add(sphere);
      });

      this.scene.add(group);
      this.validationDebug = group;

      if (warnCount + errCount > 0) {
        console.log(`🔴 Visual markers added at ${warnCount + errCount} problem locations`);
        console.log('Run window.atelierEngine.hideValidation() to remove markers');
      }
    }

    return { ok: okCount, warnings: warnCount, errors: errCount, results };
  }

  public hideValidation(): void {
    if (this.validationDebug) {
      this.disposeObject(this.validationDebug, true);
      this.scene.remove(this.validationDebug);
      this.validationDebug = null;
      console.log('🔵 Validation markers removed');
    }
  }

  /**
   * Development-only architectural diagnostics overlay (room boundaries, doorways,
   * blocked nav collision cells, and building bounds). Kept OFF in production.
   */
  public setArchitecturalDiagnostics(enabled: boolean): boolean {
    if (this.archDiagGroup) {
      this.disposeObject(this.archDiagGroup, true);
      this.scene.remove(this.archDiagGroup);
      this.archDiagGroup = null;
    }
    const isDev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV ?? true;
    if (enabled && isDev) {
      this.archDiagGroup = buildArchitecturalDiagnosticsGroup(WORLD.floorY, this.buildingRoot);
      this.scene.add(this.archDiagGroup);
      return true;
    }
    return false;
  }

  /**
   * Raycast surface continuity and doorway connectivity check across walkable zones.
   */
  public runArchitecturalAudit(): ArchitecturalAuditReport {
    const roots = [
      ...this.buildingRoot.children,
      ...(this.doorManager ? [this.doorManager.group] : []),
    ];
    return runArchitecturalSurfaceAudit(WORLD.floorY, roots);
  }

  /**
   * Whole-building 3D architectural gap, visibility leak & BufferGeometry validator (Phase H).
   */
  public runWholeBuildingLeakAudit(): WholeBuildingLeakReport {
    const roots: THREE.Object3D[] = [
      ...this.buildingRoot.children,
      ...(this.doorManager ? [this.doorManager.group] : []),
      ...(this.glassArchitecture ? [this.glassArchitecture.group] : []),
      ...(this.plinth ? [this.plinth] : []),
    ];
    const registry =
      this.openingRegistry ??
      buildArchitecturalOpeningRegistry(WORLD.floorY, this.glassArchitecture?.windowSpecs ?? []);
    return runWholeBuildingLeakAudit(WORLD.floorY, roots, registry);
  }

  // ── Room statistics dashboard (placed items) ──
  public showRoomStats(): void {
    const stats = generateRoomStats(this.placedItems);

    console.log('%c[Room Statistics]', 'color:#1976D2;font-weight:bold;font-size:14px');
    console.table(stats.map(s => ({
      Room: s.label,
      Items: s.itemCount,
      Workstations: s.workstationCount,
      'Area (m²)': s.area,
      'Density (items/10m²)': s.density,
    })));
  }

  // ── Export layout to file ──
  public exportLayout(): void {
    const layout = this.placedItems.map(item => ({
      type: item.type,
      position: item.position,
      rotation: item.rotation,
      role: item.role,
    }));

    exportLayoutToFile(layout, 'atelier-office-layout');
    console.log('💾 Layout exported to file');
  }

  // ── ENHANCED: Show all anchors (workstations + brain + all furniture) ──
  public showDefaultAnchors(showAll = false): void {
    if (this.anchorDebug) {
      this.disposeObject(this.anchorDebug, true);
      this.scene.remove(this.anchorDebug);
      this.anchorDebug = null;
      console.log('🧭 Anchors hidden');
      return;
    }

    const g = new THREE.Group();

    // Workstation anchors (green cones)
    const wsMat = new THREE.MeshBasicMaterial({ color: 0x059669 });
    this.workstationRegistry?.getAllAnchors().forEach(a => {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.45, 8), wsMat);
      cone.position.set(a.position.x, WORLD.floorY + 0.25, a.position.z);
      g.add(cone);
    });

    // Brain anchor (purple sphere)
    const brain = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 12), new THREE.MeshBasicMaterial({ color: 0xA56BFF }));
    brain.position.copy(this.brainAnchor);
    g.add(brain);

    // All placed items (if showAll=true)
    if (showAll) {
      const itemMat = new THREE.MeshBasicMaterial({ color: 0xFFA726, transparent: true, opacity: 0.6 });
      this.placedItems.forEach(item => {
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), itemMat);
        sphere.position.set(item.position.x, WORLD.floorY + 1.5, item.position.z);
        g.add(sphere);
      });
    }

    this.scene.add(g);
    this.anchorDebug = g;

    const wsCount = this.workstationRegistry?.getAllAnchors().length || 0;
    console.log(`🧭 Anchors visible: ${wsCount} workstations (green), 1 brain (purple)${showAll ? `, ${this.placedItems.length} items (orange)` : ''}`);
    console.log('Run window.atelierEngine.showDefaultAnchors() again to hide');
  }

  public logCameraPosition() {
    const pos = this.camera.position;
    const target = this.controls.target;
    console.log(`--- CAMERA COORDINATES ---`);
    console.log(`Position: (X: ${pos.x.toFixed(1)}, Y: ${pos.y.toFixed(1)}, Z: ${pos.z.toFixed(1)})`);
    console.log(`Target: (X: ${target.x.toFixed(1)}, Y: ${target.y.toFixed(1)}, Z: ${target.z.toFixed(1)})`);
    console.log(`-------------------------`);
  }

  /** Phase 14.6 — REAL floor-plan probe (read-only diagnostic).
   *  Walks the merged building mesh's vertex buffer and extracts the true
   *  architecture the 2D renderer must trace:
   *    · wall segments  — vertices in the level-1 wall band, clustered into
   *      axis-aligned runs (the real partitions + envelope, not zone rects)
   *    · rotunda circle — wall vertices near BRAIN_ANCHOR fitted to center+R
   *    · floor plate    — vertices ON the floor plane: overall extent + the
   *      real per-zone extents (the true room shapes)
   *  Console: window.atelierEngine.probeFloorPlan() → JSON (clipboard too). */
  public probeFloorPlan(q = 0.25) {
    const lo = WORLD.floorY, hi = WORLD.floorY + 2.6; // level-1 wall band
    const v = new THREE.Vector3();
    const wall: { x: number; z: number }[] = [];
    const floor: { x: number; z: number }[] = [];

    this.buildingRoot.updateMatrixWorld(true);
    this.buildingRoot.traverse(n => {
      const mesh = n as THREE.Mesh;
      if (!mesh.isMesh) return;
      const pos = mesh.geometry.attributes.position;
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        if (v.y > lo + 0.1 && v.y <= hi) {
          wall.push({ x: Math.round(v.x / q) * q, z: Math.round(v.z / q) * q });
        } else if (Math.abs(v.y - lo) <= 0.06) {
          floor.push({ x: Math.round(v.x / q) * q, z: Math.round(v.z / q) * q });
        }
      }
    });

    // ── rotunda fit: wall verts 5.4…6.8 from BRAIN_ANCHOR ──
    const near = wall.filter(p => {
      const d = Math.hypot(p.x - BRAIN_ANCHOR.x, p.z - BRAIN_ANCHOR.z);
      return d >= 5.4 && d <= 6.8;
    });
    let rotunda: { cx: number; cz: number; r: number; n: number } | null = null;
    if (near.length > 20) {
      const cx = near.reduce((s, p) => s + p.x, 0) / near.length;
      const cz = near.reduce((s, p) => s + p.z, 0) / near.length;
      const r = near.reduce((s, p) => s + Math.hypot(p.x - cx, p.z - cz), 0) / near.length;
      rotunda = { cx: +cx.toFixed(2), cz: +cz.toFixed(2), r: +r.toFixed(2), n: near.length };
    }

    // ── wall segments (rotunda excluded so the circle doesn't smear runs) ──
    const inRotunda = (p: { x: number; z: number }) =>
      rotunda && Math.hypot(p.x - rotunda.cx, p.z - rotunda.cz) < rotunda.r + 1.2;
    const segments = (axis: 'x' | 'z') => {
      const lines = new Map<number, number[]>();
      for (const p of wall) {
        if (inRotunda(p)) continue;
        const key = axis === 'x' ? p.z : p.x;      // the fixed coordinate
        const val = axis === 'x' ? p.x : p.z;      // along the run
        const arr = lines.get(key) ?? [];
        arr.push(val); lines.set(key, arr);
      }
      const out: [number, number, number, number][] = [];
      for (const [key, vals] of lines) {
        if (vals.length < 2) continue;
        vals.sort((a, b) => a - b);
        let start = vals[0];
        for (let i = 1; i <= vals.length; i++) {
          if (i === vals.length || vals[i] - vals[i - 1] > 2 * q) {
            if (vals[i - 1] - start >= 0.5) out.push([key, start, vals[i - 1], vals.length]);
            start = vals[i];
          }
        }
      }
      return out.sort((a, b) => a[0] - b[0]);
    };

    // ── floor plate: overall + per-zone real extents ──
    const extent = (pts: { x: number; z: number }[]) => pts.length ? {
      minX: Math.min(...pts.map(p => p.x)), maxX: Math.max(...pts.map(p => p.x)),
      minZ: Math.min(...pts.map(p => p.z)), maxZ: Math.max(...pts.map(p => p.z)), n: pts.length,
    } : null;
    const zoneFloors: Record<string, ReturnType<typeof extent>> = {};
    for (const zn of ROOM_ZONES) {
      zoneFloors[zn.id] = extent(floor.filter(p =>
        p.x >= zn.minX && p.x <= zn.maxX && p.z >= zn.minZ && p.z <= zn.maxZ));
    }

    const result = {
      floorY: WORLD.floorY, bbox: extent(floor), rotunda,
      floorPlate: extent(floor), zoneFloors,
      wallsAlongX: segments('x'),  // [z, x0, x1, n] — walls running E–W
      wallsAlongZ: segments('z'),  // [x, z0, z1, n] — walls running N–S
      wallVertexCount: wall.length, floorVertexCount: floor.length,
    };
    const json = JSON.stringify(result);
    (navigator as Navigator & { clipboard?: { writeText(t: string): Promise<void> } })
      .clipboard?.writeText(json).catch(() => { });
    console.log('📋 Floor-plan probe (copied to clipboard):', result);
    return result;
  }

  public debugRooms() {
    if (this.zoneDebug) {
      this.disposeObject(this.zoneDebug, true);
      this.scene.remove(this.zoneDebug);
      this.zoneDebug = null;
      console.log('🗺️ Room zones removed');
      return;
    }
    this.zoneDebug = debugDrawZones(this.scene);
  }

  public calibrateBrain() {
    console.log('%c🧠 [BRAIN CALIB] Click the CENTER of the circular chamber...', 'color:#A56BFF;font-weight:bold;font-size:14px');
    const onClick = (e: MouseEvent) => {
      const r = this.renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, this.camera);
      const hit = ray.intersectObjects(this.buildingRoot.children, true)[0];
      if (!hit) return;
      this.setBrainCenter(hit.point.x, hit.point.z);
      console.log(`🧠 Brain centered at (${hit.point.x.toFixed(2)}, ${hit.point.z.toFixed(2)}).`);
    };
    this.renderer.domElement.addEventListener('click', onClick, { once: true });
  }

  public setBrainCenter(x: number, z: number) {
    if (this.brainGroup) this.brainGroup.position.set(x, WORLD.floorY + BRAIN_DAIS_Y, z);
    this.brainAnchor.set(x, WORLD.floorY + BRAIN_DAIS_Y + 2.4, z);
    this.brainAccentLight.position.set(x, WORLD.floorY + BRAIN_DAIS_Y + 3.9, z);
    this.screenManager.positionHUD(new THREE.Vector3(x, WORLD.floorY + BRAIN_DAIS_Y + 2.4, z));
  }

  private detectBrainAnchor(root: THREE.Object3D): THREE.Vector3 | null {
    const acc = new THREE.Vector3(); let n = 0;
    root.updateMatrixWorld(true);
    root.traverse(nd => {
      if (nd instanceof THREE.Mesh && /brain|neuron|neural|core_/i.test(nd.name)) {
        acc.add(new THREE.Vector3().setFromMatrixPosition(nd.matrixWorld)); n++;
      }
    });
    return n ? acc.divideScalar(n) : null;
  }

  private initBrain(anchor: THREE.Vector3 | null) {
    // v5.0 — Unified connected two-hemisphere neural Brain Core on the measured Brain Dais.
    const src = new THREE.Vector3(BRAIN_ANCHOR.x, 0, BRAIN_ANCHOR.z);
    void anchor;
    const preset = BRAIN_COLOR_PRESETS[this.brainPresetId];
    const g = this.brainGroup = new THREE.Group();
    g.position.set(src.x, WORLD.floorY + BRAIN_DAIS_Y, src.z);

    this.brainAccentLight.position.set(src.x, WORLD.floorY + BRAIN_DAIS_Y + 3.4, src.z);
    this.brainAccentLight.color.set(preset.lightHex);

    const platform = new THREE.Mesh(
      new THREE.CylinderGeometry(3.25, 3.65, 0.28, 36),
      getAtelierWarmMaterials().brainStone,
    );
    platform.position.set(0, 0.14, 0);
    platform.receiveShadow = true;
    g.add(platform);

    const outerRim = new THREE.Mesh(
      new THREE.TorusGeometry(3.35, 0.048, 10, 48),
      new THREE.MeshStandardMaterial({ color: preset.ringHex, emissive: preset.coreHex, emissiveIntensity: 0.72, roughness: 0.3 }),
    );
    outerRim.rotation.x = Math.PI / 2;
    outerRim.position.set(0, 0.29, 0);
    g.add(outerRim);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(2.3, 0.042, 12, 48),
      new THREE.MeshStandardMaterial({ color: preset.highlightHex, emissive: preset.ringHex, emissiveIntensity: 0.95, roughness: 0.22 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 1.42, 0);
    g.add(ring);

    this.neuralBrain = new NeuralBrainCore(this.brainPresetId);
    this.neuralBrain.group.position.set(0, 2.38, 0);
    this.neuralBrain.registerExternalRings([outerRim, ring]);
    g.add(this.neuralBrain.group);

    // Tight localized brain core light (distance 7.2m stays inside Rotunda chamber — no purple wall spill)
    this.brainLight = new THREE.PointLight(preset.lightHex, 1.25, 7.2, 2);
    this.brainLight.position.set(0, 2.38, 0);
    g.add(this.brainLight);

    this.scene.add(g);
    this.brainAnchor = new THREE.Vector3(src.x, WORLD.floorY + BRAIN_DAIS_Y + 2.38, src.z);
    this.screenManager.setBrainAccentColor(preset.ringHex, preset.secondaryHex, preset.lightHex);
    this.screenManager.positionHUD(new THREE.Vector3(src.x, WORLD.floorY + BRAIN_DAIS_Y + 2.38, src.z));
    this.refreshSystemHUD();
  }

  public setVoiceAudioProvider(fn: (() => Uint8Array | null) | null): void {
    this.voiceAudioProvider = fn;
  }

  public setSimulatedAudioSpectrum(bytes: Uint8Array | null): void {
    this.simAudioOverride = bytes;
  }

  public getBrainPreset(): BrainColorPresetId {
    return this.brainPresetId;
  }

  public setBrainPreset(id: BrainColorPresetId): void {
    if (!(id in BRAIN_COLOR_PRESETS)) return;
    this.brainPresetId = id;
    saveBrainPresetId(id);
    const preset = BRAIN_COLOR_PRESETS[id];
    this.neuralBrain?.applyPreset(id);
    this.brainLight?.color.set(preset.lightHex);
    this.brainAccentLight?.color.set(preset.lightHex);
    this.screenManager.setBrainAccentColor(preset.ringHex, preset.secondaryHex, preset.lightHex);
    this.refreshSystemHUD();
    this.markSoftwareRenderDirty();
  }

  public getBrainMetrics(): {
    unifiedSingleObject: boolean;
    nodeCount: number;
    connectionSegments: number;
    lightDistance: number;
    presetId: BrainColorPresetId;
  } {
    let nodeCount = 0;
    let connectionSegments = 0;
    this.neuralBrain?.group.traverse((obj) => {
      if (obj instanceof THREE.Points && obj.name === 'NeuralBrainNodes') {
        nodeCount = obj.geometry.attributes.position?.count ?? 0;
      }
      if (obj instanceof THREE.LineSegments && obj.name === 'NeuralBrainConnections') {
        const c = obj.geometry.attributes.position?.count ?? 0;
        connectionSegments = Math.floor(c / 2);
      }
    });
    return {
      unifiedSingleObject: Boolean(this.neuralBrain && this.neuralBrain.group.children.length >= 4),
      nodeCount,
      connectionSegments,
      lightDistance: this.brainLight?.distance ?? 0,
      presetId: this.brainPresetId,
    };
  }

  private syncLiveDisplayCounts(): void {
    let activeTasks = 0;
    let completedTasks = 0;
    for (const t of this.liveDisplayContext.tasks) {
      if (t.status === 'running') activeTasks++;
      else if (t.status === 'completed') completedTasks++;
    }
    let workingNodes = 0;
    for (const n of this.liveDisplayContext.dagNodes) {
      if (n.status === 'working') workingNodes++;
    }
    this.cachedActiveTasksCount = activeTasks;
    this.cachedCompletedTasksCount = completedTasks;
    this.cachedWorkingNodesCount = workingNodes;
  }

  private countWorkingAgents(): number {
    let working = 0;
    for (const item of this.placedItems) {
      if (item.status === 'working' || item.status === 'celebrate') working++;
    }
    return working;
  }

  private refreshSystemHUD() {
    const totalAgents = this.placedItems.filter(i => i.role).length;
    this.screenManager.drawSystemHUD(
      this.cachedWorkingNodesCount,
      this.cachedCompletedTasksCount,
      totalAgents,
      this.liveDisplayContext.isConnected,
    );
  }

  public setLiveDisplayContext(ctx: RoomLiveContext) {
    this.liveDisplayContext = ctx;
    this.syncLiveDisplayCounts();
    this.roomBoards?.setLiveContext(ctx);
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    this.refreshSystemHUD();
    this.invalidateRender(2);
  }

  public updateDAG(steps: DagStep[]) {
    this.liveDisplayContext = { ...this.liveDisplayContext, dagNodes: steps };
    this.syncLiveDisplayCounts();
    this.screenManager.updateDAG(this.scene, steps);
    this.roomBoards?.setLiveContext(this.liveDisplayContext);
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    this.refreshSystemHUD();
    this.invalidateRender(2);
  }

  private lastShadowUpdate = 0;

  /** Request a one-shot directional shadow map refresh on the next rendered frame. */
  public markShadowsDirty() {
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Phase 14 / 10.1 — pause/resume rendering (delegates to centralized PerformanceGovernor mode). */
  public setRenderingPaused(paused: boolean) {
    this.setPerformanceMode(paused ? 'workspace_foreground' : 'office_interactive');
  }

  public setPerformanceMode(mode: PerformanceMode): void {
    const prevMode = this.performanceMode;
    this.performanceMode = mode;
    const policy = getPerformancePolicy(mode);
    const pauseVisuals = !policy.allowOfficeSimulation;

    this.renderingPaused = !policy.allowOfficeRendering;
    this.agentController.setAnimationsPaused(pauseVisuals);
    this.neuralBrain?.setPaused(!policy.allowBrainAnimation);

    if (pauseVisuals) {
      this.orbitInteracting = false;
      this.cancelCameraTween();
      this.lastActiveRenderAt = 0;
      this.frameScheduler.setBlocked(true);
      return;
    }

    const blocked = this.isRenderBlocked();
    this.frameScheduler.setBlocked(blocked);
    if (!blocked && prevMode !== mode) {
      const now = performance.now();
      this.lastFrameTime = now;
      this.simClock.reset(now);
      this.invalidateRender(2);
    }
  }

  public getPerformanceState(): {
    mode: PerformanceMode;
    renderingPaused: boolean;
    animationsPaused: boolean;
    brainPaused: boolean;
    schedulerScheduled: boolean;
    schedulerBlocked: boolean;
    webglRenderCount: number;
    lastWebglRenderAt: number;
    hasActiveAgentAnimation: boolean;
  } {
    return {
      mode: this.performanceMode,
      renderingPaused: this.renderingPaused,
      animationsPaused: this.agentController.areAnimationsPaused(),
      brainPaused: this.neuralBrain?.isPaused() ?? true,
      schedulerScheduled: this.frameScheduler.isScheduled(),
      schedulerBlocked: this.frameScheduler.isBlocked(),
      webglRenderCount: this.webglRenderCount,
      lastWebglRenderAt: this.lastWebglRenderAt,
      hasActiveAgentAnimation: this.agentController.hasActiveAnimation(),
    };
  }

  private isViewportMinimized(): boolean {
    if (typeof window === 'undefined') return false;
    return window.innerWidth === 0 || window.innerHeight === 0 || window.screenX <= -30000;
  }

  private isRenderBlocked(): boolean {
    const docHidden = typeof document !== 'undefined' && document.hidden;
    const policy = getPerformancePolicy(this.performanceMode);
    return (
      this.disposed ||
      this.tabHidden ||
      docHidden ||
      this.windowMinimized ||
      this.contextLost ||
      !policy.allowOfficeRendering
    );
  }

  public setWindowMinimized(minimized: boolean): void {
    const next = Boolean(minimized);
    if (this.windowMinimized === next) return;
    this.windowMinimized = next;
    this.frameScheduler.setBlocked(this.isRenderBlocked());
    if (!this.isRenderBlocked() && !this.renderingPaused) {
      this.lastFrameTime = performance.now();
      this.simClock.reset(this.lastFrameTime);
      this.invalidateRender(3);
    }
  }

  public isSceneReady(): boolean {
    return this.sceneReady;
  }

  public getHardwareGraphicsStatus(): {
    isSoftwareRenderer: boolean;
    isIntegratedGpu: boolean;
    gpuClass: HardwareCapabilityProfile['gpuClass'];
    recommendedTier: QualityTier;
    qualityMode: QualityMode;
    targetFps: TargetFpsOption;
    requestedTier: QualityTier;
    effectiveTier: QualityTier;
    autoAdapted: boolean;
    adaptiveReason: string | null;
    manualLagAdvisory: boolean;
    effectiveDpr: number;
    antialias: boolean;
    isWebGL2: boolean;
    maxTextureSize: number;
    renderer: string;
    vendor: string;
  } {
    const requestedTier = normalizeQualityTier(this.qualityTier);
    const effectiveTier: QualityTier = this.isSoftwareRenderer ? 'eco' : requestedTier;
    return {
      isSoftwareRenderer: this.isSoftwareRenderer,
      isIntegratedGpu: this.isIntegratedGpu,
      gpuClass: this.hardwareProfile.gpuClass,
      recommendedTier: this.hardwareProfile.recommendedTier,
      qualityMode: this.qualityMode,
      targetFps: this.targetFps,
      requestedTier,
      effectiveTier,
      autoAdapted: this.qualityMode === 'auto' && this.adaptiveDowngradeReason !== null,
      adaptiveReason: this.adaptiveDowngradeReason,
      manualLagAdvisory: this.manualLagAdvisory,
      effectiveDpr: Number(this.effectivePixelRatio(effectiveTier).toFixed(2)),
      antialias: this.rendererAntialias,
      isWebGL2: this.hardwareProfile.isWebGL2,
      maxTextureSize: this.hardwareProfile.maxTextureSize,
      renderer: this.hardwareProfile.renderer,
      vendor: this.hardwareProfile.vendor,
    };
  }

  public getSimulationClockStats(): { simTimeS: number; stepCount: number } {
    return {
      simTimeS: Number(this.simClock.getSimTimeSeconds().toFixed(4)),
      stepCount: this.simClock.getStepCount(),
    };
  }

  private scheduleAnimateFrame(): void {
    if (!this.frameScheduler.isScheduled() && !this.frameScheduler.isRunningTick()) {
      this.lastFrameTime = performance.now();
      this.simClock.reset(this.lastFrameTime);
    }
    this.frameScheduler.request(0);
  }

  public invalidateRender(frames = 2): void {
    if (this.isRenderBlocked()) return;
    this.dirtyFramesRemaining = Math.max(this.dirtyFramesRemaining, frames);
    this.softwareRenderDirty = true;
    this.scheduleAnimateFrame();
  }

  private markSoftwareRenderDirty(): void {
    this.invalidateRender(2);
  }

  private startIdleHeartbeat(): void {
    if (this.idleHeartbeatTimer !== null) window.clearInterval(this.idleHeartbeatTimer);
    // Lightweight 1.5s simulation check only while office is interactive and WebGL rAF is asleep
    this.idleHeartbeatTimer = window.setInterval(() => {
      if (
        !getPerformancePolicy(this.performanceMode).allowOfficeSimulation ||
        this.isRenderBlocked() ||
        this.frameScheduler.isScheduled() ||
        this.frameScheduler.isRunningTick()
      ) {
        return;
      }
      const beforeMin = simulationTime.getState().minutesOfDay;
      simulationTime.step(1.5);
      const afterMin = simulationTime.getState().minutesOfDay;
      if (Math.floor(afterMin) !== Math.floor(beforeMin)) {
        const simState = simulationTime.getState();
        this.applyEnvironmentState(evaluateEnvironmentAtTime(simState.minutesOfDay), simState.minutesOfDay, performance.now() * 0.001, true);
        if (!this.renderingPaused) this.invalidateRender(1);
      }
      if (this.agentController.hasActiveAnimation()) {
        this.invalidateRender(2);
      }
    }, 1500);
  }

  /** Renders a single frame synchronously (useful for headless visual verification snapshots). */
  public renderOnce(): void {
    const simState = simulationTime.getState();
    this.applyEnvironmentState(
      evaluateEnvironmentAtTime(simState.minutesOfDay),
      simState.minutesOfDay,
      performance.now() * 0.001,
      true,
    );
    this.updateSmartDisplays(true);
    if (this.isSoftwareRenderer) {
      this.renderer.render(this.scene, this.activeCamera);
      this.softwareRenderDirty = false;
      this.lastSoftwareRenderAt = performance.now();
    } else {
      this.renderer.shadowMap.needsUpdate = true;
      this.postfx.render();
    }
  }

  private updateSmartDisplays(force = false): DisplayVisibilityMetrics {
    const prof = this.forensic.enabled ? this.forensic : null;
    const t0 = prof ? performance.now() : 0;
    this.lastSmartDisplayAt = performance.now();
    const effectiveTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    const tierCfg = QUALITY_TIER_CONFIGS[effectiveTier];
    const simState = simulationTime.getState();
    const res = this.screenManager.updateSmartDisplays({
      camera: this.activeCamera,
      placedItems: this.placedItems,
      workstations: this.workstationRegistry?.getAllWorkstations() ?? [],
      sitStates: this.agentController.getAgentSitStates(),
      wallSurfaceIndex: this.wallSurfaceIndex,
      floorY: WORLD.floorY,
      simTimeHHMM: simState.formattedTime,
      isConnected: this.liveDisplayContext.isConnected,
      force,
      sweepIntervalMs: tierCfg.displaySweepMs,
      redrawBudget: tierCfg.displayRedrawBudget,
    });
    if (prof) {
      prof.counters.smartDisplayUpdates++;
      prof.record('smart_displays', performance.now() - t0);
    }
    return res;
  }

  private isGpuBackpressured(): boolean {
    if (this.isSoftwareRenderer) return false;
    const prof = this.forensic.enabled ? this.forensic : null;
    const fenceCap = prof && prof.overrides.maxInFlightFences !== null
      ? prof.overrides.maxInFlightFences
      : 2;
    if (!Number.isFinite(fenceCap) || fenceCap <= 0) return false;
    const gl = this.renderer.getContext() as Partial<WebGL2RenderingContext>;
    if (typeof gl.getSyncParameter !== 'function' || typeof gl.deleteSync !== 'function') return false;
    const syncStatusEnum = gl.SYNC_STATUS ?? 0x9114;
    const signaledEnum = gl.SIGNALED ?? 0x9119;
    while (this.gpuFences.length > 0) {
      if (prof) prof.counters.fencePollChecks++;
      const status = gl.getSyncParameter(this.gpuFences[0], syncStatusEnum);
      if (status === signaledEnum || status === null) {
        gl.deleteSync(this.gpuFences.shift()!);
        if (prof) prof.counters.fenceDeletes++;
      } else {
        break;
      }
    }
    if (prof && this.gpuFences.length > prof.counters.maxInFlightObserved) {
      prof.counters.maxInFlightObserved = this.gpuFences.length;
    }
    const blocked = this.gpuFences.length >= fenceCap;
    if (blocked && prof) prof.counters.fenceWaitBlockedFrames++;
    return blocked;
  }

  private recordGpuFence(): void {
    if (this.isSoftwareRenderer) return;
    const prof = this.forensic.enabled ? this.forensic : null;
    const fenceCap = prof && prof.overrides.maxInFlightFences !== null
      ? prof.overrides.maxInFlightFences
      : 2;
    if (!Number.isFinite(fenceCap) || fenceCap <= 0) return;
    const gl = this.renderer.getContext() as Partial<WebGL2RenderingContext>;
    if (typeof gl.fenceSync !== 'function' || typeof gl.flush !== 'function') return;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE ?? 0x9117, 0);
    if (sync) {
      gl.flush();
      this.gpuFences.push(sync);
      if (prof) {
        prof.counters.fenceCreates++;
        if (this.gpuFences.length > prof.counters.maxInFlightObserved) {
          prof.counters.maxInFlightObserved = this.gpuFences.length;
        }
      }
    }
  }

  private clearGpuFences(): void {
    const gl = this.renderer.getContext() as Partial<WebGL2RenderingContext>;
    if (typeof gl.deleteSync === 'function') {
      for (const sync of this.gpuFences) {
        gl.deleteSync(sync);
      }
    }
    this.gpuFences.length = 0;
  }

  private stepEnvironmentAndLighting(
    now: number,
    simDt: number,
    t: number,
    updateLighting: boolean,
    force = false,
  ): void {
    const prof = this.forensic.enabled ? this.forensic : null;
    const tStep0 = prof ? performance.now() : 0;
    const simState = simulationTime.step(simDt);
    this.cachedWorkingAgentsCount = this.countWorkingAgents();
    if (prof) prof.record('sim_time_step', performance.now() - tStep0);
    if (!force && this.lastSimEnvUpdateAt !== 0 && now - this.lastSimEnvUpdateAt < 250) {
      return;
    }
    const tTotal0 = prof ? performance.now() : 0;
    const stepDt = force
      ? Math.max(0.001, simDt)
      : this.lastSimEnvUpdateAt === 0
        ? simDt
        : Math.min((now - this.lastSimEnvUpdateAt) * 0.001, 0.5);
    this.lastSimEnvUpdateAt = now;
    if (!updateLighting) {
      if (prof) prof.record('sim_env_lighting', performance.now() - tTotal0);
      return;
    }
    const tApply0 = prof ? performance.now() : 0;
    const envState = evaluateEnvironmentAtTime(simState.minutesOfDay);
    this.applyEnvironmentState(envState, simState.minutesOfDay, t);
    if (prof) prof.record('sim_apply_env', performance.now() - tApply0);
    const tZones0 = prof ? performance.now() : 0;
    this.lightingZones?.update(
      stepDt,
      envState.nightFactor,
      simState.minutesOfDay,
      this.placedItems,
      this.resolveRoomZoneCached,
      this.workstationRegistry?.getAllWorkstations() ?? [],
    );
    if (prof) {
      prof.record('sim_lighting_zones', performance.now() - tZones0);
      prof.record('sim_env_lighting', performance.now() - tTotal0);
    }
  }

  public getDisplayVisibilityMetrics(): DisplayVisibilityMetrics {
    return this.screenManager.getDisplayVisibilityMetrics();
  }

  public getSimulationTimeState(): SimulationTimeState {
    return simulationTime.getState();
  }

  public setSimulationTimeMinutes(minutes: number): SimulationTimeState {
    const s = simulationTime.setTimeMinutes(minutes);
    this.applyEnvironmentState(evaluateEnvironmentAtTime(s.minutesOfDay), s.minutesOfDay, performance.now() * 0.001, true);
    this.markSoftwareRenderDirty();
    return s;
  }

  public setDayPhase(phase: DayPhaseId): SimulationTimeState {
    const s = simulationTime.setPhasePreset(phase);
    this.applyEnvironmentState(evaluateEnvironmentAtTime(s.minutesOfDay), s.minutesOfDay, performance.now() * 0.001, true);
    this.markSoftwareRenderDirty();
    return s;
  }

  public toggleTimePaused(): SimulationTimeState {
    return simulationTime.togglePaused();
  }

  public setDayLengthRealMinutes(minutesPerDay: number): SimulationTimeState {
    return simulationTime.setDayLengthRealMinutes(minutesPerDay);
  }

  public getLightingMetrics(): LightingZoneMetrics {
    return this.lightingZones?.getMetrics() ?? {
      isNightMode: false,
      nightFactor: 0,
      activeRoomIds: [],
      dimmedRoomIds: [],
      pooledPointLightsUsed: 0,
      activeNightShiftAgents: 0,
      ledFixturesCount: 0,
      trofferFixturesCount: 0,
      corridorSafetyStripsCount: 0,
      activeWorkstationTaskLights: 0,
    };
  }

  public get isSoftwareWebGL(): boolean {
    return this.isSoftwareRenderer;
  }

  public getQualityTier(): QualityTier {
    return this.qualityTier;
  }

  private effectivePixelRatio(tier: QualityTier): number {
    const hostDpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
    const tierRatio = Math.min(hostDpr, QUALITY_TIER_CONFIGS[tier].maxPixelRatio);
    if (this.isSoftwareRenderer) return Math.min(tierRatio, 0.5);
    if (this.isIntegratedGpu) {
      const igpuCap: Record<QualityTier, number> = {
        eco: 0.56,
        balanced: 0.68,
        high: 0.85,
        ultra: 1.0,
      };
      return Math.min(tierRatio, igpuCap[tier]);
    }
    return tierRatio;
  }

  private effectiveShadowMapSize(tier: QualityTier): number {
    if (this.isSoftwareRenderer) return 512;
    const base = QUALITY_TIER_CONFIGS[tier].shadowMapSize;
    if (this.isIntegratedGpu) {
      return tier === 'ultra' ? Math.min(base, 1024) : 512;
    }
    return base;
  }

  private effectiveBloomEnabled(tier: QualityTier, disableOverride = false): boolean {
    if (this.isSoftwareRenderer || disableOverride) return false;
    if (!QUALITY_TIER_CONFIGS[tier].bloomEnabled) return false;
    // Skip multi-pass bloom on integrated iGPUs below explicit Ultra so active 3D stays >=30 FPS
    return !(this.isIntegratedGpu && tier !== 'ultra');
  }

  public setTargetFps(fps: TargetFpsOption): void {
    const normalized = normalizeTargetFps(fps);
    this.targetFps = normalized;
    this.frameScheduler.setTargetFps(normalized);
    saveTargetFps(normalized);
    this.adaptiveQuality.reset(performance.now());
  }

  public setQualityMode(mode: QualityMode): void {
    const normalized = normalizeQualityMode(mode);
    this.qualityMode = normalized;
    saveQualityMode(normalized);
    if (normalized === 'auto') {
      this.manualLagAdvisory = false;
      this.adaptiveDowngradeReason = null;
      this.adaptiveQuality.reset(performance.now());
      this.applyQualityConfiguration(this.hardwareProfile.recommendedTier, 'auto', false);
    } else {
      this.adaptiveQuality.reset(performance.now());
      this.callbacks.onQualityTierChange?.(
        normalizeQualityTier(this.qualityTier),
        false,
        undefined,
        this.qualityMode,
        this.manualLagAdvisory,
      );
    }
  }

  public setQualityTier(
    tier: QualityTier,
    options?: { autoAdapted?: boolean; reason?: string },
  ): void {
    const isAutoAdapted = Boolean(options?.autoAdapted);
    if (isAutoAdapted && this.qualityMode !== 'auto') {
      return;
    }
    this.applyQualityConfiguration(tier, isAutoAdapted ? 'auto' : 'manual', isAutoAdapted, options?.reason);
  }

  private applyQualityConfiguration(
    tier: QualityTier,
    targetMode: QualityMode,
    autoAdapted: boolean,
    reason?: string,
  ): void {
    const normalized = normalizeQualityTier(tier);
    this.qualityTier = normalized;
    this.manualLagAdvisory = false;
    this.qualityMode = targetMode;
    saveQualityMode(targetMode);
    if (autoAdapted) {
      this.adaptiveDowngradeReason = reason ?? 'Sustained GPU frame budget exceeded';
    } else {
      this.adaptiveDowngradeReason = null;
      this.adaptiveQuality.reset(performance.now());
      if (targetMode === 'manual') {
        saveQualityTier(normalized);
      }
    }
    const effectiveTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalized;
    const cfg = QUALITY_TIER_CONFIGS[effectiveTier];
    const targetShadowSize = this.effectiveShadowMapSize(effectiveTier);
    this.renderer.setPixelRatio(this.effectivePixelRatio(effectiveTier));
    this.renderer.setSize(Math.max(1, this.container.clientWidth), Math.max(1, this.container.clientHeight));
    this.renderer.shadowMap.enabled = !this.isSoftwareRenderer && cfg.shadowsEnabled;
    let shadowConfigChanged = false;
    if (this.sunLight) {
      this.sunLight.castShadow = !this.isSoftwareRenderer && cfg.shadowsEnabled;
      if (this.sunLight.shadow.mapSize.x !== targetShadowSize) {
        this.sunLight.shadow.mapSize.set(targetShadowSize, targetShadowSize);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
        shadowConfigChanged = true;
      }
      this.renderer.shadowMap.needsUpdate = true;
    }
    setBuildingNormalDetailEnabled(this.buildingRoot, !cfg.fastPBR);
    this.postfx.setBloomEnabled(this.effectiveBloomEnabled(effectiveTier));
    this.postfx.setBloomParams(cfg.bloomStrength);
    this.atmosphericSky?.setCloudsEnabled(cfg.cloudsEnabled);
    this.campus?.setQualityTier(effectiveTier);
    glassLibrary.applyQualityTier(effectiveTier);
    this.callbacks.onQualityTierChange?.(normalized, autoAdapted, reason, this.qualityMode, this.manualLagAdvisory);
    this.invalidateRender(3);
    if (shadowConfigChanged) {
      this.scheduleWarmupCompile();
    }
  }

  private scheduleWarmupCompile(): void {
    if (this.isSoftwareRenderer || typeof this.renderer.compileAsync !== 'function') return;
    window.setTimeout(() => {
      if (this.disposed || this.isRenderBlocked()) return;
      const tasks: Promise<unknown>[] = [this.renderer.compileAsync(this.scene, this.activeCamera)];
      if (this.renderer.shadowMap.enabled && this.sunLight?.shadow?.camera) {
        tasks.push(this.renderer.compileAsync(this.scene, this.sunLight.shadow.camera));
      }
      void Promise.all(tasks).then(() => {
        if (!this.disposed && !this.isRenderBlocked() && this.renderer.shadowMap.enabled) {
          this.markShadowsDirty();
          this.invalidateRender(2);
        }
      }).catch(() => { });
    }, 120);
  }

  public getGlassMetrics(): GlassMetrics {
    return glassLibrary.getMetrics();
  }

  public getWallArtMetrics(): WallArtMetrics | null {
    return this.wallArtGallery?.getMetrics() ?? null;
  }

  public getPetsSnapshot(): PetSnapshot3D[] {
    return this.officePets?.getSnapshots() ?? [];
  }

  public interactPet(petId: string): boolean {
    return this.officePets?.interact(petId) ?? false;
  }

  public getIdleBehaviorSnapshot(): IdleBehaviorAgentSnapshot[] {
    return this.agentController.getIdleBehaviorSnapshot();
  }

  public triggerAgentIdleWander(agentId: string, destinationKey?: string): boolean {
    return this.agentController.triggerIdleWanderNow(agentId, destinationKey, this.callbacks);
  }

  public advanceIdleTimersForSimulation(seconds: number): void {
    this.agentController.advanceIdleTimers(seconds);
  }

  public getEnvironmentMetrics(): CampusEnvironmentMetrics | null {
    return this.campus?.getMetrics() ?? null;
  }

  private resolveRoomZoneAt(x: number, z: number): RoomId | null {
    for (const r of ROOM_ZONES) {
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) return r.id;
    }
    return null;
  }

  private applyEnvironmentState(
    env: ReturnType<typeof evaluateEnvironmentAtTime>,
    minutesOfDay: number,
    elapsedSeconds: number,
    forceShadowRefresh = false,
  ): void {
    if (this.sunLight) {
      this.sunLight.position.set(env.sunDirection[0], env.sunDirection[1], env.sunDirection[2]);
      this.sunLight.color.setHex(env.sunColor);
      this.sunLight.intensity = env.sunIntensity;
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(env.hemiSkyColor);
      this.hemiLight.groundColor.setHex(env.hemiGroundColor);
      this.hemiLight.intensity = env.hemiIntensity;
    }
    if (this.ambientLight) {
      this.ambientLight.color.setHex(env.ambientColor);
      this.ambientLight.intensity = env.ambientIntensity + (this.isSoftwareRenderer ? 0.32 : 0);
    }
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(env.fogColor);
      this.scene.fog.near = env.fogNear;
      this.scene.fog.far = env.fogFar;
    }
    const effectiveTierForEnv: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    this.renderer.toneMappingExposure = env.exposure;
    this.scene.environmentIntensity =
      this.isSoftwareRenderer || QUALITY_TIER_CONFIGS[effectiveTierForEnv].fastPBR
        ? 0
        : env.envIntensity;
    this.postfx.setBloomParams(env.bloomStrength);
    const prof = this.forensic.enabled ? this.forensic : null;
    const tSky0 = prof ? performance.now() : 0;
    this.atmosphericSky?.update(env, elapsedSeconds);
    if (prof) prof.record('sim_sky', performance.now() - tSky0);
    const tCamp0 = prof ? performance.now() : 0;
    this.campus?.updateAtmosphere(env);
    if (prof) prof.record('sim_campus_atmos', performance.now() - tCamp0);
    const tGlass0 = prof ? performance.now() : 0;
    this.glassArchitecture?.update(env.nightFactor);
    if (prof) prof.record('sim_glass', performance.now() - tGlass0);
    if (forceShadowRefresh) {
      this.lightingZones?.update(
        1.2,
        env.nightFactor,
        minutesOfDay,
        this.placedItems,
        this.resolveRoomZoneCached,
        this.workstationRegistry?.getAllWorkstations() ?? [],
      );
    }

    if (forceShadowRefresh || Math.abs(minutesOfDay - this.lastSunShadowMinutes) >= 2.0) {
      this.renderer.shadowMap.needsUpdate = true;
      this.lastSunShadowMinutes = minutesOfDay;
    }
  }

  /** Phase 14 — read-only live agent positions for the 2D renderer.
   *  getWorldPosition() refreshes the parent chain itself, so positions are
   *  current even while the 3D composer is paused (2D mode). */
  public getAgentSnapshot() { return this.agentController.getAgentPositions(); }
  public updateAgentLog(agentId: string, log: string) {
    const mesh = this.meshes.get(agentId); if (mesh) this.screenManager.updateAgentLog(mesh, log);
    const item = this.placedItems.find(i => i.id === agentId);
    if (item) this.roomBoards?.routeLog(item.position, log);
    this.roomBoards?.redraw(this.placedItems, this.meshes);
  }
  public subscribeWalkCommands(listener: (cmd: WalkCommandEvent) => void): () => void {
    this.walkListeners.add(listener);
    return () => { this.walkListeners.delete(listener); };
  }

  private emitWalkCommand(agentId: string, destination: string): void {
    const ev: WalkCommandEvent = { agentId, destination, seq: ++this.walkCommandSeq };
    this.walkListeners.forEach(fn => fn(ev));
  }

  public startMeeting(agentIds: string[]) {
    this.agentController.startMeeting(agentIds);
    agentIds.forEach(id => this.emitWalkCommand(id, 'meeting_table'));
    this.invalidateRender(4);
  }
  public walkAgentTo(agentId: string, dest: string) {
    this.agentController.walkAgentTo(agentId, dest, this.callbacks);
    this.emitWalkCommand(agentId, dest);
    this.invalidateRender(4);
  }
  public walkAgentToPoint(agentId: string, x: number, z: number, opts?: { autoOpenDoors?: boolean }) {
    const res = this.agentController.walkAgentToPoint(agentId, x, z, this.callbacks, opts);
    this.emitWalkCommand(agentId, 'point');
    this.invalidateRender(4);
    return res;
  }
  public toggleDoor(doorId: string): boolean {
    const next = doorRegistry.toggle(doorId);
    this.agentController.replanInterruptedAgents(this.callbacks);
    this.invalidateRender(30);
    return next;
  }
  public setDoorOpen(doorId: string, open: boolean, opts?: { instant?: boolean }): boolean {
    const changed = doorRegistry.setOpen(doorId, open, { instant: opts?.instant ?? true, userAction: true });
    if (changed) {
      this.agentController.replanInterruptedAgents(this.callbacks);
      this.invalidateRender(opts?.instant ? 3 : 30);
    }
    return changed;
  }
  public getDoorStates() {
    return doorRegistry.getAll();
  }
  public getDoorRuntimeStates() {
    return doorRegistry.getAllRuntimeStates();
  }
  public getWorkstationSpecs() {
    return this.workstationRegistry?.getAllWorkstations() ?? [];
  }
  public isNavPointWalkable(x: number, z: number, opts?: { ignoreClosedDoors?: boolean; pad?: number }): boolean {
    return unifiedNav3D.isPointWalkable(x, z, opts);
  }
  public probeNavRoute(fromX: number, fromZ: number, toX: number, toZ: number, allowAutoOpenDoors = true) {
    return unifiedNav3D.findPath({ x: fromX, z: fromZ }, { x: toX, z: toZ }, { allowAutoOpenDoors });
  }

  private emitCeoPoseSnapshot(force = true): void {
    if (!this.ceoController) return;
    const snap = this.ceoController.getSnapshot();
    const sig = `${snap.x.toFixed(2)},${snap.y.toFixed(2)},${snap.z.toFixed(2)},${snap.yaw.toFixed(2)},${snap.isFirstPerson},${snap.isSprinting},${snap.pointerLocked},${snap.promptText ?? ''},${snap.roomLabel}`;
    if (!force && sig === this.lastCeoSig) return;
    this.lastCeoSig = sig;
    this.ceoPoseListeners.forEach((cb) => cb(snap));
  }

  public subscribeCeoPose(cb: (snap: CeoExplorerSnapshot) => void): () => void {
    this.ceoPoseListeners.add(cb);
    if (this.ceoController) cb(this.ceoController.getSnapshot());
    return () => {
      this.ceoPoseListeners.delete(cb);
    };
  }

  public subscribeCeoViewChange(cb: (active: boolean) => void): () => void {
    this.ceoViewListeners.add(cb);
    cb(this.isCeoFirstPerson);
    return () => {
      this.ceoViewListeners.delete(cb);
    };
  }

  public subscribeCeoNotice(cb: (msg: string) => void): () => void {
    this.ceoNoticeListeners.add(cb);
    return () => {
      this.ceoNoticeListeners.delete(cb);
    };
  }

  public isCeoViewActive(): boolean {
    return this.isCeoFirstPerson;
  }

  public getCeoSnapshot(): CeoExplorerSnapshot | null {
    return this.ceoController ? this.ceoController.getSnapshot() : null;
  }

  public lockCeoPointer(): void {
    if (this.isCeoFirstPerson) {
      this.ceoController?.tryRequestPointerLock();
    }
  }

  public interactCeo() {
    if (!this.isCeoFirstPerson || !this.ceoController) return null;
    const res = this.ceoController.interact();
    this.emitCeoPoseSnapshot();
    return res;
  }

  public setCeoPose(x: number, z: number, yaw?: number, pitch?: number): boolean {
    if (!this.ceoController) return false;
    const ok = this.ceoController.teleportTo(x, z, yaw, pitch);
    this.emitCeoPoseSnapshot();
    return ok;
  }

  public enterCeoView(): boolean {
    if (!this.ceoController || !this.ceoEntity) return false;
    if (this.isCeoFirstPerson) return true;

    this.cancelCameraTween();
    this.unsubPbrLoaded?.();
    this.unsubPbrLoaded = null;
    if (this.customizing) this.setCustomizing(false);
    this.setSelectedItemType(null);
    this.setSelected(null);

    this.savedOverviewState = {
      view: this.view,
      activeIsOrtho: this.activeCamera === this.orthoCamera,
      perspPos: this.camera.position.clone(),
      perspTarget: this.controls.target.clone(),
      perspFov: this.camera.fov,
      perspZoom: this.camera.zoom,
      orthoPos: this.orthoCamera.position.clone(),
      orthoTarget: this.controls.target.clone(),
      orthoZoom: this.orthoCamera.zoom,
    };

    this.controls.autoRotate = false;
    this.controls.enabled = false;
    this.isCeoFirstPerson = true;

    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    this.ceoController.resize(w / h);
    this.ceoController.setEnabled(true);

    this.activeCamera = this.ceoController.camera;
    this.postfx.setCamera(this.ceoController.camera);
    this.ceoViewListeners.forEach((cb) => cb(true));
    this.emitCeoPoseSnapshot();
    this.markSoftwareRenderDirty();
    return true;
  }

  public exitCeoView(): boolean {
    if (!this.isCeoFirstPerson) return false;
    this.isCeoFirstPerson = false;
    this.ceoController?.setEnabled(false);

    const saved = this.savedOverviewState;
    this.savedOverviewState = null;

    if (saved) {
      this.view = saved.view;
      this.camera.position.copy(saved.perspPos);
      this.camera.fov = saved.perspFov;
      this.camera.zoom = saved.perspZoom;
      this.camera.updateProjectionMatrix();

      this.orthoCamera.position.copy(saved.orthoPos);
      this.orthoCamera.zoom = saved.orthoZoom;
      this.orthoCamera.updateProjectionMatrix();

      if (saved.activeIsOrtho) {
        this.activeCamera = this.orthoCamera;
        this.controls.object = this.orthoCamera;
        this.controls.target.copy(saved.orthoTarget);
        this.relaxOrbitLimits();
      } else {
        this.activeCamera = this.camera;
        this.controls.object = this.camera;
        this.controls.target.copy(saved.perspTarget);
        if (saved.view === 'ceo') this.relaxOrbitLimits();
        else this.applyOrbitLimits();
      }
    } else {
      this.activeCamera = this.camera;
      this.controls.object = this.camera;
      this.applyOrbitLimits();
    }

    this.controls.enabled = true;
    this.controls.update();
    this.postfx.setCamera(this.activeCamera);
    this.ceoViewListeners.forEach((cb) => cb(false));
    this.emitCeoPoseSnapshot();
    return true;
  }

  public toggleCeoView(): boolean {
    if (this.isCeoFirstPerson) {
      this.exitCeoView();
      return false;
    }
    return this.enterCeoView();
  }
  public returnAgentToDesk(agentId: string) {
    this.agentController.returnAgentToDesk(agentId, this.callbacks);
    this.emitWalkCommand(agentId, 'desk');
  }
  public arriveAgentFromReception(agentId: string, targetPos?: THREE.Vector3) {
    this.agentController.arriveAgentFromReception(agentId, targetPos, this.callbacks);
  }
  public spawnDefaultTeam(walkIn = false) {
    const prevAuto = this._autoFurnishing;
    this._autoFurnishing = true;

    const team = [
      {
        type: 'ceo_desk',
        pos: new THREE.Vector3(-13.8, WORLD.floorY, 12.6),
        rotY: -Math.PI / 2,
        config: { name: 'Marcus Vance', model: 'claude-3-5-sonnet', harness: 'opencode', provider: 'Anthropic', shift: 'day' as const },
      },
      {
        type: 'frontend_desk',
        pos: new THREE.Vector3(-4.225, WORLD.floorY, 15.14),
        rotY: -Math.PI / 2,
        config: { name: 'Alice Chen', model: 'glm-4', harness: 'opencode', provider: 'Zhipu', shift: 'day' as const },
      },
      {
        type: 'backend_desk',
        pos: new THREE.Vector3(-4.225, WORLD.floorY, 9.36),
        rotY: -Math.PI / 2,
        config: { name: 'Bob Smith', model: 'glm-4', harness: 'opencode', provider: 'Zhipu', shift: 'night' as const },
      },
      {
        type: 'qa_desk',
        pos: new THREE.Vector3(-6.975, WORLD.floorY, -9.7),
        rotY: -Math.PI / 2,
        config: { name: 'Charlie Day', model: 'gpt-4o', harness: 'opencode', provider: 'OpenAI', shift: 'night' as const },
      },
      {
        type: 'operations_desk',
        pos: new THREE.Vector3(4.048, WORLD.floorY, -0.615),
        rotY: Math.PI / 2,
        config: { name: 'Diana Prince', model: 'claude-3-5-haiku', harness: 'opencode', provider: 'Anthropic', shift: 'day' as const },
      },
      {
        type: 'research_desk',
        pos: new THREE.Vector3(3.6, WORLD.floorY, 14.1),
        rotY: 0,
        config: { name: 'Dr. Elena Rostova', model: 'o1-preview', harness: 'opencode', provider: 'OpenAI', shift: 'evening' as const },
      },
      {
        type: 'receptionist_desk',
        pos: new THREE.Vector3(17.85, WORLD.floorY, 0.0),
        rotY: Math.PI / 2,
        config: { name: 'Robin Banks', model: 'gpt-4o-mini', harness: 'opencode', provider: 'OpenAI', shift: 'night' as const },
      },
    ];

    const spawned: { id: string; targetPos: THREE.Vector3 }[] = [];
    team.forEach(member => {
      const id = this.placeItem(member.type, member.pos, member.rotY, member.config);
      spawned.push({ id, targetPos: member.pos });
    });

    this._autoFurnishing = prevAuto;
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    this.refreshSystemHUD();

    if (walkIn) {
      spawned.forEach((agent, idx) => {
        setTimeout(() => {
          this.arriveAgentFromReception(agent.id, agent.targetPos);
        }, idx * 450);
      });
    }
  }
  public updateAgentStatus(id: string, status: AgentStatus) {
    this.agentController.updateAgentStatus(id, status, this.callbacks);
    if (this.selectedId === id) this.setSelected(id);
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    this.invalidateRender(3);
  }

  public setCustomizing(mode: boolean) {
    this.customizing = mode;
    if (!mode) this.setSelected(null);
    this.invalidateRender(2);
  }

  private setupSelectionRing() {
    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.72, 48), new THREE.MeshBasicMaterial({ color: this.brandColor, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.position.y = WORLD.floorY + 0.12;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
  }

  public setBrandColor(color: string) {
    this.brandColor = color;
    setCatalogBrandColor(color);
    (this.selectionRing.material as THREE.MeshBasicMaterial).color.set(color);
    this.placedItems.forEach(item => {
      this.meshes.get(item.id)?.traverse(c => {
        if (c instanceof THREE.Mesh && c.userData.brand) (c.material as THREE.MeshStandardMaterial).color.set(color);
      });
    });
    this.invalidateRender(2);
  }

  /** Toggle room banner sprites (Labels button). Returns the new state. */
  public setRoomLabelsVisible(visible: boolean): boolean {
    if (this.roomLabelsGroup) this.roomLabelsGroup.visible = visible;
    this.markSoftwareRenderDirty();
    return visible;
  }

  public getRoomLabelsVisible(): boolean {
    return this.roomLabelsGroup?.visible ?? true;
  }

  public setSelectedItemType(type: string | null) {
    this.selectedItemType = type;
    this.ghostRotY = 0;
    this.callbacks.onGhostRotate?.(0);
    this.controls.enableZoom = !type;
    if (type) this.setSelected(null);
    if (this.ghostItem) {
      this.disposeObject(this.ghostItem, true); // ghost materials are clones — safe
      this.scene.remove(this.ghostItem);
      this.ghostItem = null;
    }
  }

  // ── ROTATION (Customize Mode) ────────────────────────────────────────────────
  /** Rotate the placement ghost. Works even before the ghost mesh exists (keys). */
  public rotateGhost(delta: number) {
    this.ghostRotY += delta;
    if (this.ghostItem) this.ghostItem.rotation.y = this.ghostRotY;
    this.callbacks.onGhostRotate?.(toDeg(this.ghostRotY));
  }

  /**
   * Rotate the selected placed item in place (Customize Mode only).
   * Undoable (pushes a 'rotate' history entry) and workstation-safe: a desk
   * linked to a manual ws anchor re-yaws the seat so agents keep facing the
   * monitors. Returns true when a rotation was applied.
   */
  public rotateSelected(delta: number): boolean {
    if (!this.customizing || !this.selectedId) return false;
    const mesh = this.meshes.get(this.selectedId);
    const item = this.placedItems.find(i => i.id === this.selectedId);
    if (!mesh || !item) return false;
    const before = normRot(item.rotation);
    const after = normRot(before + delta);
    mesh.rotation.y = after;
    item.rotation = after;
    this.workstationRegistry?.setRotByDesk(this.selectedId, after);
    const updatedWs = this.workstationRegistry?.getByDeskItemId(this.selectedId);
    if (updatedWs?.spec.occupiedByAgentId) {
      this.agentController.seatAgentImmediatelyAtWorkstation(updatedWs.spec.occupiedByAgentId, updatedWs.spec);
    }
    this.rebuildDynamicNavObstacles();
    this.agentController.replanInterruptedAgents(this.callbacks);
    this.history.push({ type: 'rotate', id: item.id, before, after });
    this.persistWorkspace();
    this.rebuildStaticBatches();
    this.invalidateRender(2);
    this.callbacks.onStatsUpdate(this.placedItems); // clone-quirk: triggers React re-render
    return true;
  }

  private getMouseIntersection(e: MouseEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.activeCamera);
    return this.raycaster.intersectObject(this.floor)[0];
  }

  private setupEventListeners() {
    let pointerDownPos: { x: number; y: number } | null = null;
    let pointerMoved = false;

    const pickDirectDoorId = (e: MouseEvent): string | null => {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.mouse, this.activeCamera);
      if (!this.doorManager) return null;

      const doorHits = this.raycaster.intersectObjects(this.doorManager.getInteractiveMeshes(), false);
      if (doorHits.length === 0) return null;
      const hitDoor = doorHits[0];
      const doorId = hitDoor.object.userData.doorId as string | undefined;
      if (!doorId) return null;

      const furnHits = this.raycaster.intersectObjects(Array.from(this.meshes.values()), true);
      const wallHits = this.raycaster
        .intersectObjects(this.buildingRoot.children, true)
        .filter((h) => Math.abs(h.point.y - WORLD.floorY) > 0.15);
      const minFurnDist = furnHits.length > 0 ? furnHits[0].distance : Infinity;
      const minWallDist = wallHits.length > 0 ? wallHits[0].distance : Infinity;
      if (hitDoor.distance <= minFurnDist + 0.05 && hitDoor.distance <= minWallDist + 0.25) {
        return doorId;
      }
      return null;
    };

    const pickDirectPetId = (e: MouseEvent): string | null => {
      if (!this.officePets) return null;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.mouse, this.activeCamera);

      const petHits = this.raycaster.intersectObjects(this.officePets.getInteractiveMeshes(), true);
      if (petHits.length === 0) return null;

      let node: THREE.Object3D | null = petHits[0].object;
      let petId: string | null = null;
      while (node) {
        if (typeof node.userData.petId === 'string') {
          petId = node.userData.petId;
          break;
        }
        node = node.parent;
      }
      if (!petId) return null;

      const wallHits = this.raycaster
        .intersectObjects(this.buildingRoot.children, true)
        .filter((h) => Math.abs(h.point.y - WORLD.floorY) > 0.15);
      const minWallDist = wallHits.length > 0 ? wallHits[0].distance : Infinity;
      if (petHits[0].distance <= minWallDist + 0.15) {
        return petId;
      }
      return null;
    };

    this.onPointerDown = (e) => {
      if (this.isCeoFirstPerson) return;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      pointerMoved = false;
      if (this.selectedItemType) return;

      if (pickDirectDoorId(e) || pickDirectPetId(e)) {
        // Defer toggle/pet click to pointerUp so dragging across orbits cleanly.
        return;
      }

      const hits = this.raycaster.intersectObjects(
        [...this.meshes.values(), ...this.staticBatcher.group.children],
        true,
      );
      if (hits.length > 0) {
        const pid = resolvePlacedIdFromIntersection(hits[0]);
        if (pid) {
          const item = this.placedItems.find(i => i.id === pid);
          if (item && isStaffEmployee(item)) {
            if (this.selectedId === item.id) this.setSelected(null);
            else this.setSelected(item.id);
          } else if (this.customizing && item && !item.role) {
            if (this.selectedId === pid) this.setSelected(null);
            else {
              this.setSelected(pid);
              this.draggingId = pid;
              this.rebuildStaticBatches(pid);
            }
          } else if (!this.customizing && item) {
            if (item.type === 'wall_screen' || item.type === 'projector_screen') {
              if (this.selectedId === item.id) this.setSelected(null);
              else this.setSelected(item.id);
            } else {
              const occupantId = this.workstationRegistry?.getByDeskItemId(item.id)?.spec.occupiedByAgentId ?? null;
              if (occupantId && this.placedItems.some((i) => i.id === occupantId && isStaffEmployee(i))) {
                if (this.selectedId === occupantId) this.setSelected(null);
                else this.setSelected(occupantId);
              } else {
                this.setSelected(null);
              }
            }
          } else {
            this.setSelected(null);
          }
        }
        if (this.draggingId) {
          this.controls.enabled = false;
          const hit = this.raycaster.intersectObject(this.floor)[0];
          const item = this.placedItems.find(i => i.id === this.draggingId);
          if (hit && item) this.dragOffset.set(hit.point.x - item.position.x, 0, hit.point.z - item.position.z);
          this.invalidateRender(4);
        }
      } else {
        this.setSelected(null);
      }
    };

    this.onPointerMove = (e) => {
      if (this.isCeoFirstPerson) return;
      if (pointerDownPos) {
        const dx = e.clientX - pointerDownPos.x;
        const dy = e.clientY - pointerDownPos.y;
        if (dx * dx + dy * dy > 9) pointerMoved = true;
      }

      if (this.draggingId && this.customizing) {
        const hit = this.getMouseIntersection(e);
        if (hit) {
          const item = this.placedItems.find(i => i.id === this.draggingId);
          const mesh = this.meshes.get(this.draggingId);
          if (item && mesh) {
            item.position.x = this.clampX(hit.point.x - this.dragOffset.x);
            item.position.z = this.clampZ(hit.point.z - this.dragOffset.z);
            mesh.position.set(item.position.x, WORLD.floorY, item.position.z);
            this.invalidateRender(2);
          }
        }
        return;
      }

      if (!this.selectedItemType && !this.orbitInteracting && !this.renderingPaused && this.callbacks.onHoverAgent) {
        const nowMs = performance.now();
        if (nowMs - this.lastHoverProbeAt >= 48) {
          this.lastHoverProbeAt = nowMs;
          const rect = this.renderer.domElement.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            this.raycaster.setFromCamera(this.mouse, this.activeCamera);
            const hoverHits = this.raycaster.intersectObjects(
              [...this.meshes.values(), ...this.staticBatcher.group.children],
              true,
            );
            let hoveredId: string | null = null;
            if (hoverHits.length > 0) {
              const pid = resolvePlacedIdFromIntersection(hoverHits[0]);
              if (pid) {
                const hitItem = this.placedItems.find((i) => i.id === pid);
                if (hitItem && isStaffEmployee(hitItem)) {
                  hoveredId = hitItem.id;
                } else if (hitItem) {
                  const occupantId = this.workstationRegistry?.getByDeskItemId(hitItem.id)?.spec.occupiedByAgentId ?? null;
                  hoveredId =
                    occupantId && this.placedItems.some((i) => i.id === occupantId && isStaffEmployee(i))
                      ? occupantId
                      : null;
                }
              }
            }
            if (hoveredId !== this.lastHoveredAgentId) {
              this.lastHoveredAgentId = hoveredId;
              this.callbacks.onHoverAgent(hoveredId);
            }
          }
        }
      }

      if (this.selectedItemType) {
        const hit = this.getMouseIntersection(e);
        if (!hit) return;
        if (!this.ghostItem) {
          this.ghostItem = ITEM_CATALOG[this.selectedItemType].factory(this.brandColor);
          this.ghostItem.traverse(c => {
            if (c instanceof THREE.Mesh) {
              const m = c.material.clone() as THREE.MeshStandardMaterial;
              m.userData = { ...m.userData, sharedAsset: false };
              m.transparent = true; m.opacity = 0.45;
              c.material = m; c.castShadow = false;
            }
          });
          this.scene.add(this.ghostItem);
        }
        this.ghostItem.position.set(this.clampX(hit.point.x), WORLD.floorY, this.clampZ(hit.point.z));
        this.ghostItem.rotation.y = this.ghostRotY;
        this.invalidateRender(2);
      }
    };

    this.onPointerUp = (e) => {
      if (this.isCeoFirstPerson) { pointerDownPos = null; return; }
      if (this.draggingId) {
        this.controls.enabled = true;
        const draggedItem = this.placedItems.find(i => i.id === this.draggingId);
        const draggedMesh = this.meshes.get(this.draggingId);
        if (draggedItem && draggedMesh) {
          draggedItem.y = draggedMesh.position.y;
          this.workstationRegistry?.updateDeskTransform(
            draggedItem.id,
            draggedMesh.position.clone(),
            draggedMesh.rotation.y,
          );
          const updatedWs = this.workstationRegistry?.getByDeskItemId(draggedItem.id);
          if (updatedWs?.spec.occupiedByAgentId) {
            this.agentController.seatAgentImmediatelyAtWorkstation(updatedWs.spec.occupiedByAgentId, updatedWs.spec);
          }
        }
        this.rebuildDynamicNavObstacles();
        this.agentController.replanInterruptedAgents(this.callbacks);
        if (pointerMoved) {
          this.persistWorkspace();
          this.callbacks.onStatsUpdate(this.placedItems);
        }
        this.draggingId = null; pointerDownPos = null;
        this.rebuildStaticBatches();
        this.invalidateRender(3);
        return;
      }
      if (this.selectedItemType && !pointerMoved && pointerDownPos) {
        const hit = this.getMouseIntersection(e);
        if (hit) {
          this.placeItem(this.selectedItemType, hit.point, this.ghostRotY);
          this.ghostRotY = 0;
          this.callbacks.onGhostRotate?.(0);
        }
      } else if (!this.selectedItemType && !pointerMoved && pointerDownPos) {
        const doorId = pickDirectDoorId(e);
        if (doorId) {
          this.toggleDoor(doorId);
        } else {
          const petId = pickDirectPetId(e);
          if (petId) {
            this.officePets?.interact(petId);
          }
        }
      }
      pointerDownPos = null;
    };

    this.onWheel = (e) => {
      if (this.isCeoFirstPerson || e.target !== this.renderer.domElement) return;
      if (this.selectedItemType && this.ghostItem) {
        e.preventDefault();
        this.rotateGhost((e.deltaY > 0 ? -1 : 1) * ROT_FINE);
      } else if (this.customizing && this.selectedId && !this.selectedItemType) {
        // Selected item in Customize Mode: wheel = fine rotation. Camera zoom is
        // disabled for the selection (see setSelected) so the two never fight.
        e.preventDefault();
        this.rotateSelected((e.deltaY > 0 ? -1 : 1) * ROT_FINE);
      } else if (e.ctrlKey) {
        // Trackpad pinch gestures emit ctrlKey wheel events; map smoothly to zoom without page zoom
        e.preventDefault();
        const factor = Math.exp(THREE.MathUtils.clamp(e.deltaY, -160, 160) * 0.0045);
        this.zoomBy(factor);
      }
    };

    this.onKeyDown = (e) => {
      if (this.isCeoFirstPerson || isEditableKeyboardTarget(e)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return; // leave Ctrl+Z etc. to App
      const delta =
        e.key === 'r' || e.key === 'R' ? (e.shiftKey ? -ROT_SNAP : ROT_SNAP) :
          e.key === 'q' || e.key === 'Q' ? -ROT_FINE :
            e.key === 'e' || e.key === 'E' ? ROT_FINE : 0;
      if (!delta) return;
      // While placing: rotate the ghost. Otherwise: rotate the selected item
      // in place (Customize Mode only — fixed furniture included, matching
      // deleteSelected's customize-mode permissions).
      if (this.selectedItemType || this.ghostItem) this.rotateGhost(delta);
      else if (this.selectedId && this.customizing) this.rotateSelected(delta);
    };

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private setDeskChairVisibility(container: THREE.Group, visible: boolean) {
    container.traverse(cc => {
      if (cc.userData.isDeskChair) cc.visible = visible;
    });
  }

  private restoreHiddenChair(agentMesh: THREE.Group) {
    const deskId = agentMesh.userData.hiddenDeskChairId as string | undefined;
    if (deskId) {
      const targetMesh = this.meshes.get(deskId);
      if (targetMesh) this.setDeskChairVisibility(targetMesh, true);
      delete agentMesh.userData.hiddenDeskChairId;
    }
    const standaloneChairId = agentMesh.userData.hiddenLayoutChairId as string | undefined;
    if (standaloneChairId) {
      const chairMesh = this.meshes.get(standaloneChairId);
      if (chairMesh) chairMesh.visible = true;
      delete agentMesh.userData.hiddenLayoutChairId;
    }
  }

  public placeItem(
    type: string,
    pos: THREE.Vector3,
    rotY = 0,
    config?: AgentConfig,
    yOffset = 0,
    preferredId?: string,
  ): string {
    const item = ITEM_CATALOG[type];
    const mesh = item.factory(this.brandColor);
    const y = WORLD.floorY + yOffset;

    const id =
      preferredId && !this.meshes.has(preferredId)
        ? preferredId
        : Math.random().toString(36).slice(2, 11);
    mesh.userData.placedId = id;

    if (item.role) {
      const wsAnchor = this.workstationRegistry?.findBestWorkstationNear(pos, 2.4, true) ?? null;
      const deskHit = wsAnchor?.deskItemId
        ? this.placedItems.find(i => i.id === wsAnchor.deskItemId)
        : this.placedItems.find(i =>
          i.ws && this.meshes.has(i.id) &&
          Math.hypot(i.position.x - pos.x, i.position.z - pos.z) < 1.6);
      const deskMesh = deskHit ? this.meshes.get(deskHit.id) : null;
      if (wsAnchor) {
        this.workstationRegistry?.claimWorkstation(wsAnchor.id, id);
        const seatY = wsAnchor.spec.deskPosition.y || y;
        mesh.position.set(wsAnchor.spec.seatAnchor.x, seatY, wsAnchor.spec.seatAnchor.z);
        mesh.rotation.y = wsAnchor.spec.chairTargetYaw3D;
        mesh.userData.workstationId = wsAnchor.id;
        if (deskMesh && deskHit) {
          this.setDeskChairVisibility(deskMesh, false);
          mesh.userData.hiddenDeskChairId = deskHit.id;
          const screens: THREE.Mesh[] = [];
          deskMesh.traverse(cc => {
            if (cc instanceof THREE.Mesh && cc.userData.isScreen) screens.push(cc);
          });
          mesh.userData.linkedScreens = screens;
        }
      } else if (deskMesh && deskHit) {
        const s = Math.sin(deskMesh.rotation.y), c = Math.cos(deskMesh.rotation.y);
        mesh.position.set(deskMesh.position.x + s * 0.56, deskMesh.position.y, deskMesh.position.z + c * 0.56);
        mesh.rotation.y = deskMesh.rotation.y;
        this.setDeskChairVisibility(deskMesh, false);
        mesh.userData.hiddenDeskChairId = deskHit.id;
        const screens: THREE.Mesh[] = [];
        deskMesh.traverse(cc => {
          if (cc instanceof THREE.Mesh && cc.userData.isScreen) screens.push(cc);
        });
        mesh.userData.linkedScreens = screens;
      } else {
        mesh.position.set(this.clampX(pos.x), y, this.clampZ(pos.z));
        mesh.rotation.y = rotY;
        const overlappingChair = this.placedItems.find(i =>
          i.type === 'chair' && this.meshes.has(i.id) &&
          Math.hypot(i.position.x - mesh.position.x, i.position.z - mesh.position.z) < 0.45);
        if (overlappingChair) {
          const chMesh = this.meshes.get(overlappingChair.id);
          if (chMesh) {
            chMesh.visible = false;
            mesh.userData.hiddenLayoutChairId = overlappingChair.id;
          }
        }
      }
    } else {
      mesh.position.set(this.clampX(pos.x), y, this.clampZ(pos.z));
      mesh.rotation.y = rotY;
      if (this._autoFurnishing) mesh.userData.fixed = true;
    }
    this.scene.add(mesh);
    this.meshes.set(id, mesh);

    if (!item.role) {
      const box = new THREE.Box3();
      const size = new THREE.Vector3();
      mesh.traverse((child) => {
        if (child instanceof THREE.Mesh && child.castShadow) {
          const verts = child.geometry?.attributes?.position?.count ?? 0;
          if (verts > 0 && verts < 140) {
            box.setFromObject(child);
            box.getSize(size);
            if (Math.max(size.x, size.y, size.z) < 0.75) {
              child.castShadow = false;
            }
          }
        }
      });
    }

    let terminalSlot = 0;
    mesh.traverse(c => {
      if (c.userData.isAvatar) {
        const avatarGroup = c as THREE.Group;
        this.avatars.set(id, avatarGroup);
        this.agentController.registerAvatar(id, avatarGroup, true);
      }
      if (c instanceof THREE.Mesh && c.userData.isScreen && c.userData.screenType === 'room_board') {
        this.screenManager.registerRoomBoardScreen(c);
      }
      if (c instanceof THREE.Mesh && c.userData.isScreen &&
        (c.userData.screenType === 'terminal' || c.userData.screenType === 'status' || c.userData.screenType === 'dag')) {
        if (!c.userData.screenData) {
          if (c.userData.screenType === 'dag') {
            // Room-aware 1024x512 projector display (Showcase, Home Workspace, Command Hub)
            const bundle = this.screenManager.createProjectorTexture();
            const mat = c.material as THREE.MeshBasicMaterial;
            mat.map = bundle.texture;
            mat.color.setHex(0xffffff);
            mat.transparent = false;
            mat.needsUpdate = true;
            c.userData.screenData = bundle;
            this.screenManager.registerDAGScreen(c);
          } else {
            const screenData = this.screenManager.createScreenTexture();
            const mat = c.material as THREE.MeshStandardMaterial;
            mat.map = screenData.texture;
            mat.emissiveMap = screenData.texture;
            mat.color.setHex(0xffffff);
            mat.emissive.setHex(0xffffff);
            mat.emissiveIntensity = 0.72;
            mat.needsUpdate = true;
            c.userData.screenData = screenData;
            if (c.userData.screenType === 'terminal') {
              this.screenManager.registerTerminalScreen(id, mesh, c, terminalSlot++, screenData);
            }
          }
        }
      }
    });

    this.screenManager.updateAgentScreenStatus(mesh, 'idle');
    if (!this._autoFurnishing) this.refreshSystemHUD();

    const meta: PlacedItemMeta = {
      id, type,
      name: config?.name || item.name,
      price: item.price, seats: item.seats,
      position: { x: mesh.position.x, z: mesh.position.z },
      y: mesh.position.y, // preserve stacking height (laptops on tables, pendants)
      rotation: rotY, role: item.role,
      status: type === 'ceo_desk' ? 'working' : item.role ? 'idle' : undefined,
      config
    };
    this.placedItems.push(meta);
    if (!this._autoFurnishing) {
      this.history.push({ type: 'place', item: meta });
      if (!item.role && (type === 'workstation_set' || type === 'command_console' || type === 'reception_desk')) {
        meta.ws = true;
        this.workstationRegistry?.registerManualWorkstation(mesh.position.clone(), rotY, id, { deskType: type });
      }
      if (!item.role) {
        this.rebuildDynamicNavObstacles();
        this.agentController.replanInterruptedAgents(this.callbacks);
      }
      this.persistWorkspace();
      this.rebuildStaticBatches();
      this.invalidateRender(3);
    }
    this.callbacks.onStatsUpdate(this.placedItems);

    if (item.role && !this._autoFurnishing) {
      this.arriveAgentFromReception(id, mesh.position.clone());
    }

    return id;
  }

  public setSelected(id: string | null) {
    this.selectedId = id;
    this.selectionRing.visible = !!id;
    // While an item is selected in Customize Mode the wheel rotates it —
    // disable camera zoom for that selection so the two never fight.
    this.controls.enableZoom = !this.selectedItemType && !(this.customizing && !!id);
    if (id) {
      const item = this.placedItems.find(i => i.id === id);
      if (item) {
        this.selectionRing.position.set(item.position.x, WORLD.floorY + 0.12, item.position.z);
        const ringMat = this.selectionRing.material as THREE.MeshBasicMaterial;
        if (item.status === 'working') ringMat.color.set(0x059669);
        else if (item.status === 'error') ringMat.color.set(0xDC2626);
        else if (item.status === 'waiting') ringMat.color.set(0xD97706);
        else if (item.status === 'celebrate') ringMat.color.set(0x0EA5E9);
        else ringMat.color.set(this.brandColor);
      }
    }
    this.callbacks.onSelect(id);
    this.invalidateRender(2);
  }

  public updateAgentConfig(id: string, config: AgentConfig) {
    const item = this.placedItems.find(i => i.id === id);
    if (item) {
      item.config = config;
      item.name = config.name;
      this.persistWorkspace();
      this.callbacks.onStatsUpdate(this.placedItems);
    }
  }

  public getAvailableWorkstations(): Array<{ id: string; label: string; x: number; z: number; rotY: number }> {
    const anchors = this.workstationRegistry?.getAllAnchors() ?? [];
    return anchors
      .filter(a => !a.occupied)
      .map((a, idx) => ({
        id: a.id,
        label: `${a.manual ? 'Desk' : 'Station'} #${idx + 1} (${a.position.x.toFixed(1)}, ${a.position.z.toFixed(1)})`,
        x: a.position.x,
        z: a.position.z,
        rotY: a.rotY ?? 0,
      }));
  }

  public hireEmployee(
    type: string,
    config: AgentConfig,
    opts?: { seatId?: string | null; walkIn?: boolean },
  ): string {
    const catalogType = type !== 'ceo_desk' && ITEM_CATALOG[type] ? type : 'frontend_desk';
    const anchors = this.workstationRegistry?.getAllAnchors() ?? [];
    let seat = opts?.seatId ? anchors.find(a => a.id === opts.seatId && !a.occupied) ?? null : null;
    if (!seat) {
      seat = this.workstationRegistry?.getAvailableWorkstation(true) ?? null;
    }

    const rotY = seat ? seat.spec.chairTargetYaw3D : -Math.PI / 2;
    const pos = seat
      ? new THREE.Vector3(
        seat.spec.seatAnchor.x,
        seat.spec.deskPosition.y || WORLD.floorY,
        seat.spec.seatAnchor.z,
      )
      : new THREE.Vector3(
        this.clampX(-3.2 + (this.placedItems.filter(isStaffEmployee).length % 4) * 1.4),
        WORLD.floorY,
        this.clampZ(11.5),
      );

    const id = this.placeItem(catalogType, pos, rotY, config);
    const mesh = this.meshes.get(id);
    if (mesh && seat) {
      this.workstationRegistry?.claimWorkstation(seat.id, id);
      mesh.userData.workstationId = seat.id;
    }
    if (opts?.walkIn) {
      setTimeout(() => {
        if (this.placedItems.some(i => i.id === id && i.status !== 'on_leave')) {
          this.arriveAgentFromReception(id, pos);
        }
      }, 250);
    }
    this.setSelected(id);
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    return id;
  }

  public deactivateEmployee(id: string): boolean {
    const item = this.placedItems.find(i => i.id === id && isStaffEmployee(i));
    if (!item) return false;
    this.updateAgentStatus(id, 'on_leave');
    this.persistWorkspace();
    return true;
  }

  public reactivateEmployee(id: string): boolean {
    const item = this.placedItems.find(i => i.id === id && isStaffEmployee(i));
    if (!item) return false;
    this.updateAgentStatus(id, 'idle');
    this.returnAgentToDesk(id);
    this.persistWorkspace();
    return true;
  }

  public offboardEmployee(id: string): boolean {
    const idx = this.placedItems.findIndex(i => i.id === id && isStaffEmployee(i));
    if (idx < 0) return false;
    const mesh = this.meshes.get(id);
    this.releaseWorkstation(id);
    if (mesh) {
      this.screenManager.unregisterScreensInObject(mesh);
      this.restoreHiddenChair(mesh);
      this.disposeObject(mesh);
      this.scene.remove(mesh);
      this.meshes.delete(id);
    }
    this.agentController.cleanupRemovedAgent(id);
    this.avatars.delete(id);
    this.placedItems.splice(idx, 1);
    if (this.selectedId === id) {
      this.setSelected(null);
    }
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    this.persistWorkspace();
    this.callbacks.onStatsUpdate(this.placedItems);
    return true;
  }

  public releaseWorkstation(id: string) {
    const item = this.placedItems.find(i => i.id === id);
    if (item && item.role) {
      const mesh = this.meshes.get(id);
      if (mesh && mesh.userData.workstationId) {
        this.workstationRegistry?.releaseWorkstation(mesh.userData.workstationId);
      }
      this.workstationRegistry?.releaseWorkstationByAgent(id);
    }
  }

  public deleteSelected() {
    if (!this.selectedId) return;
    const mesh = this.meshes.get(this.selectedId);
    if (mesh?.userData.fixed && !this.customizing) {
      console.warn("Cannot delete fixed furniture. Enter Customize Mode first.");
      return;
    }

    const id = this.selectedId;
    if (mesh) {
      this.screenManager.unregisterScreensInObject(mesh);
      this.restoreHiddenChair(mesh);
      this.disposeObject(mesh);
      this.scene.remove(mesh);
      this.meshes.delete(id);
    }
    this.agentController.cleanupRemovedAgent(id);
    this.avatars.delete(id);
    const idx = this.placedItems.findIndex(i => i.id === id);
    if (idx > -1) { this.history.push({ type: 'delete', item: this.placedItems[idx] }); this.placedItems.splice(idx, 1); }
    this.releaseWorkstation(id);
    this.workstationRegistry?.removeByDesk(id);
    this.rebuildDynamicNavObstacles();
    this.agentController.replanInterruptedAgents(this.callbacks);
    this.setSelected(null);
    this.persistWorkspace();
    this.rebuildStaticBatches();
    this.invalidateRender(3);
    this.callbacks.onStatsUpdate(this.placedItems);
  }

  public clearAll(persist = true) {
    // Geometry-only disposal: catalog materials are shared module-level — never dispose them.
    this.agentController.clearAll();
    this.screenManager.clearSmartScreens();
    this.staticBatcher.clearBatches();
    this.meshes.forEach(m => { this.restoreHiddenChair(m); this.disposeObject(m); this.scene.remove(m); });
    this.meshes.clear(); this.avatars.clear();
    this.placedItems = []; this.history = [];
    unifiedNav3D.clearObstaclesByKind('furniture');
    unifiedNav3D.clearObstaclesByKind('vegetation');
    this.roomBoards?.clear();
    if (persist) this.persistWorkspace();
    this.setSelected(null);
    this.invalidateRender(2);
    this.callbacks.onStatsUpdate(this.placedItems);
  }

  public undo() {
    const last = this.history.pop();
    if (!last) return;
    if (last.type === 'place') {
      const mesh = this.meshes.get(last.item.id);
      if (mesh) {
        this.restoreHiddenChair(mesh);
        this.disposeObject(mesh);
        this.scene.remove(mesh);
      }
      this.agentController.cleanupRemovedAgent(last.item.id);
      this.meshes.delete(last.item.id); this.avatars.delete(last.item.id);
      this.placedItems = this.placedItems.filter(i => i.id !== last.item.id);
      this.workstationRegistry?.removeByDesk(last.item.id);
      this.workstationRegistry?.releaseWorkstationByAgent(last.item.id);
    } else if (last.type === 'delete') {
      const mesh = ITEM_CATALOG[last.item.type].factory(this.brandColor);
      mesh.userData.placedId = last.item.id;
      mesh.position.set(last.item.position.x, last.item.y ?? WORLD.floorY, last.item.position.z);
      mesh.rotation.y = last.item.rotation;
      this.scene.add(mesh); this.meshes.set(last.item.id, mesh);
      this.screenManager.updateAgentScreenStatus(mesh, last.item.status || 'idle');
      this.placedItems.push(last.item);
    } else if (last.type === 'rotate') {
      const item = this.placedItems.find(i => i.id === last.id);
      const mesh = this.meshes.get(last.id);
      if (item && mesh) {
        item.rotation = last.before;
        mesh.rotation.y = last.before;
        this.workstationRegistry?.setRotByDesk(last.id, last.before);
        const updatedWs = this.workstationRegistry?.getByDeskItemId(last.id);
        if (updatedWs?.spec.occupiedByAgentId) {
          this.agentController.seatAgentImmediatelyAtWorkstation(updatedWs.spec.occupiedByAgentId, updatedWs.spec);
        }
      }
    }
    this.rebuildDynamicNavObstacles();
    this.agentController.replanInterruptedAgents(this.callbacks);
    this.persistWorkspace();
    this.rebuildStaticBatches();
    this.invalidateRender(3);
    this.callbacks.onStatsUpdate(this.placedItems);
  }

  /** Strict premium arc — the default 3D orbit. */
  private applyOrbitLimits(): void {
    this.controls.minDistance = ORBIT_LIMITS.minDistance;
    this.controls.maxDistance = ORBIT_LIMITS.maxDistance;
    this.controls.minZoom = ORTHO_ZOOM_LIMITS.min;
    this.controls.maxZoom = ORTHO_ZOOM_LIMITS.max;
    this.controls.minPolarAngle = ORBIT_LIMITS.minPolarAngle;
    this.controls.maxPolarAngle = ORBIT_LIMITS.maxPolarAngle;
    this.controls.minAzimuthAngle = ORBIT_LIMITS.minAzimuthAngle;
    this.controls.maxAzimuthAngle = ORBIT_LIMITS.maxAzimuthAngle;
  }

  /** Relaxed orbit for special rigs (ortho Top view / CEO close-up): full sky,
   *  free azimuth, inspection-level zoom floor — otherwise the polar/azimuth
   *  clamps would fight the top-down dollhouse and the ~13-unit brain rig. */
  private relaxOrbitLimits(): void {
    this.controls.minDistance = CAMERA_LIMITS.minDistance;
    this.controls.maxDistance = ORBIT_LIMITS.maxDistance;
    this.controls.minZoom = ORTHO_ZOOM_LIMITS.min;
    this.controls.maxZoom = ORTHO_ZOOM_LIMITS.max;
    this.controls.minPolarAngle = CAMERA_LIMITS.minPolarAngle;
    // v4.2.5 — was Math.PI (a full hemisphere BELOW the target): top view and
    // CEO close-up could be hard-dragged under the slab and stare at the
    // building's underside/void. CAMERA_LIMITS.maxPolarAngle stops just above
    // horizontal, so "relaxed" still means never-below-the-ground.
    this.controls.maxPolarAngle = CAMERA_LIMITS.maxPolarAngle;
    this.controls.minAzimuthAngle = -Infinity;
    this.controls.maxAzimuthAngle = Infinity;
  }

  /** Runtime toggle for the idle turntable (future UI switch). Off (default,
   *  ALLOW_IDLE_SPIN) = manual camera only: nothing self-animates. */
  public setTurntable(on: boolean): void {
    this.idleSpinEnabled = on;
    if (!on) this.controls.autoRotate = false;
  }

  private cancelCameraTween(): void {
    this.cameraTween = null;
    this.controls.enabled = true;
  }

  private stepCameraTween(now: number): void {
    const tw = this.cameraTween;
    if (!tw) return;
    const progress = Math.min(1, (now - tw.startTime) / tw.duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    this.camera.position.lerpVectors(tw.startPos, tw.endPos, eased);
    this.controls.target.lerpVectors(tw.startTarget, tw.endTarget, eased);
    this.camera.fov = tw.startFov + (tw.endFov - tw.startFov) * eased;
    this.camera.updateProjectionMatrix();
    if (progress >= 1) {
      this.cameraTween = null;
      this.dirtyFramesRemaining = Math.max(this.dirtyFramesRemaining, 4);
    }
  }

  private getFloorOffsetRig(rig: { pos: readonly [number, number, number]; lookAt: readonly [number, number, number]; fov: number }) {
    const fy = WORLD.floorY;
    return {
      pos: new THREE.Vector3(rig.pos[0], fy + rig.pos[1], rig.pos[2]),
      lookAt: new THREE.Vector3(rig.lookAt[0], fy + rig.lookAt[1], rig.lookAt[2]),
      fov: rig.fov,
    };
  }

  private snapToOfficeOverview(): void {
    const { pos, lookAt, fov } = this.getFloorOffsetRig(CAMERA_RIGS.office);
    this.camera.position.copy(pos);
    this.controls.target.copy(lookAt);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  private tweenPerspectiveCamera(
    pos: THREE.Vector3,
    lookAt: THREE.Vector3,
    fov: number,
    minDist = ORBIT_LIMITS.minDistance,
  ): void {
    this.cancelCameraTween();
    this.unsubPbrLoaded?.();
    this.unsubPbrLoaded = null;
    this.activeCamera = this.camera;
    this.controls.object = this.camera;
    this.applyOrbitLimits();
    this.controls.minDistance = minDist;
    this.postfx.setCamera(this.camera);

    if (this.renderingPaused || this.tabHidden || this.contextLost) {
      this.camera.position.copy(pos);
      this.controls.target.copy(lookAt);
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      return;
    }

    this.cameraTween = {
      startPos: this.camera.position.clone(),
      endPos: pos.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: lookAt.clone(),
      startFov: this.camera.fov,
      endFov: fov,
      startTime: performance.now(),
      duration: 760,
    };
    this.invalidateRender(4);
  }

  public setView(view: 'office' | 'ceo' | 'command' | 'knowledge' | 'top') {
    if (this.isCeoFirstPerson) this.exitCeoView();
    this.view = view;
    this.lastInteraction = performance.now();
    this.controls.autoRotate = false;
    this.cancelCameraTween();
    this.unsubPbrLoaded?.();
    this.unsubPbrLoaded = null;

    if (view === 'top') {
      const fy = WORLD.floorY;
      this.activeCamera = this.orthoCamera;
      this.controls.object = this.orthoCamera;
      this.relaxOrbitLimits();
      this.orthoCamera.position.set(CAMERA_RIGS.top.pos[0], fy + CAMERA_RIGS.top.pos[1], CAMERA_RIGS.top.pos[2]);
      this.controls.target.set(CAMERA_RIGS.top.lookAt[0], fy + CAMERA_RIGS.top.lookAt[1], CAMERA_RIGS.top.lookAt[2]);
      this.orthoCamera.zoom = 1;
      this.orthoCamera.updateProjectionMatrix();
      this.controls.update();
      this.postfx.setCamera(this.orthoCamera);
      this.markSoftwareRenderDirty();
      return;
    }

    if (view === 'ceo') {
      const lookAt = this.brainAnchor.clone();
      const pos = this.brainAnchor.clone().add(new THREE.Vector3(0, 5.2, 11.5));
      this.tweenPerspectiveCamera(pos, lookAt, 36, CAMERA_LIMITS.minDistance);
      this.markSoftwareRenderDirty();
      return;
    }

    const { pos, lookAt, fov } = this.getFloorOffsetRig(CAMERA_RIGS[view]);
    this.tweenPerspectiveCamera(pos, lookAt, fov, ORBIT_LIMITS.minDistance);
    this.markSoftwareRenderDirty();
  }

  public focusRoom(roomId: RoomId): void {
    if (this.isCeoFirstPerson) this.exitCeoView();
    const rig = ROOM_CAMERA_RIGS[roomId];
    if (!rig) {
      this.setView('office');
      return;
    }
    this.view = roomId === 'brain_chamber' ? 'ceo' : roomId === 'command_hub' ? 'command' : roomId === 'knowledge_hub' ? 'knowledge' : 'office';
    this.lastInteraction = performance.now();
    this.controls.autoRotate = false;
    const { pos, lookAt, fov } = this.getFloorOffsetRig(rig);
    this.tweenPerspectiveCamera(pos, lookAt, fov, CAMERA_LIMITS.minDistance);
    this.markSoftwareRenderDirty();
  }

  public focusEntity(id: string): void {
    if (this.isCeoFirstPerson) this.exitCeoView();
    const mesh = this.meshes.get(id);
    const avatar = this.avatars.get(id);
    if (!mesh && !avatar) return;

    const p = new THREE.Vector3();
    if (avatar) avatar.getWorldPosition(p);
    else mesh!.getWorldPosition(p);

    const lookAt = new THREE.Vector3(p.x, p.y + 1.0, p.z);
    // Offset camera toward interior room aperture and steepen elevation to clear 3.8m partition walls
    const dx = p.x > 8 ? -2.2 : 2.2;
    const dz = p.z > 9 ? -2.6 : 2.6;
    const pos = new THREE.Vector3(p.x + dx, p.y + 7.6, p.z + dz);
    this.lastInteraction = performance.now();
    this.controls.autoRotate = false;
    this.tweenPerspectiveCamera(pos, lookAt, 36, CAMERA_LIMITS.minDistance);
  }

  public zoomBy(factor: number): void {
    if (this.isCeoFirstPerson) return;
    this.lastInteraction = performance.now();
    this.controls.autoRotate = false;
    this.cancelCameraTween();

    if (this.activeCamera === this.orthoCamera) {
      this.orthoCamera.zoom = THREE.MathUtils.clamp(
        this.orthoCamera.zoom / factor,
        ORTHO_ZOOM_LIMITS.min,
        ORTHO_ZOOM_LIMITS.max,
      );
      this.orthoCamera.updateProjectionMatrix();
      this.controls.update();
      this.invalidateRender(3);
      return;
    }

    const offset = this.camera.position.clone().sub(this.controls.target);
    const len = offset.length();
    const clampedLen = THREE.MathUtils.clamp(len * factor, CAMERA_LIMITS.minDistance, ORBIT_LIMITS.maxDistance);
    if (len > 1e-4) {
      offset.multiplyScalar(clampedLen / len);
      this.camera.position.copy(this.controls.target).add(offset);
      this.controls.update();
      this.invalidateRender(3);
    }
  }
  fromView(view: 'office' | 'ceo' | 'command' | 'knowledge' | 'top'): boolean {
    return this.view === view;
  }
  public toggleFireEgress(_show: boolean) {
    void _show;
    // Phase 10.1 (P10.1-03): Fire egress overlay removed from office toolbar; dispose if any legacy instance exists.
    if (this.egressGroup) {
      this.disposeObject(this.egressGroup, true);
      this.scene.remove(this.egressGroup);
      this.egressGroup = null;
      this.egressArrows = [];
      this.invalidateRender(2);
    }
  }

  startCalibration() {
    this.calibQueue = ['office_center', 'office_door', 'spine_center', 'meeting_door', 'meeting_table', 'knowledge_door', 'knowledge_center', 'ceo_door', 'ceo_center'];
    this.calibPts = {};
    this.calibrationActive = true;
    this.renderer.domElement.addEventListener('pointerdown', this.onCalibDown);
    this.renderer.domElement.addEventListener('click', this.onCalibClick);
    console.log('%c[CALIB] Click the floor of: ' + this.calibQueue[0], 'color:#B96D3D;font-weight:bold;font-size:14px');
  }


  private onCalibDown = (e: PointerEvent) => { this.calibDown = { x: e.clientX, y: e.clientY }; };

  private onCalibClick = (e: MouseEvent) => {
    if (!this.calibrationActive || this.calibQueue.length === 0) return;
    if (Math.hypot(e.clientX - this.calibDown.x, e.clientY - this.calibDown.y) > 5) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObjects(this.buildingRoot.children, true)[0];
    if (!hit) return;
    const key = this.calibQueue.shift()!;
    this.calibPts[key] = hit.point.clone();
    console.log(`✅ ${key} → (${hit.point.x.toFixed(2)}, ${hit.point.y.toFixed(2)}, ${hit.point.z.toFixed(2)})` + (this.calibQueue.length ? ` — next: ${this.calibQueue[0]}` : ''));
    if (this.calibQueue.length === 0) this.finishCalibration();
  };

  private finishCalibration() {
    this.calibrationActive = false;
    this.renderer.domElement.removeEventListener('pointerdown', this.onCalibDown);
    this.renderer.domElement.removeEventListener('click', this.onCalibClick);
    this.lastInteraction = performance.now();
    this.controls.autoRotate = false;

    const body = Object.entries(this.calibPts).map(([k, p]) => `  ${k}: [${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}],`).join('\n');
    const out = `// Paste into SpatialConfig.ts → WAYPOINTS\n${body}`;
    void navigator.clipboard?.writeText?.(out)?.catch(() => { });
    console.log(out);
    this.lastInteraction = performance.now();
    console.log('%c📋 Copied — paste into SpatialConfig.ts AND into the chat', 'color:#2E7D32;font-weight:bold');
  }

  /** Turntable drift: after TURNTABLE_IDLE_MS with no input in the default
   *  office view, the camera eases into one continuous slow spin — classic
   *  turntable. Any interaction ('start' listener) or view switch (setView)
   *  stops it. Other rigs are untouched. */
  private updateTurntable(): void {
    if (!this.idleSpinEnabled) { this.controls.autoRotate = false; return; }
    if (this.view !== 'office') { this.controls.autoRotate = false; return; }
    if (performance.now() - this.lastInteraction < TURNTABLE_IDLE_MS) {
      this.controls.autoRotate = false;
      return;
    }
    this.controls.autoRotateSpeed = TURNTABLE_SPEED;
    this.controls.autoRotate = true;
  }

  private animateTick(): TickScheduleResult {
    if (this.isRenderBlocked()) {
      return { continueLoop: false };
    }
    const frameStart = performance.now();
    const now = frameStart;
    const prof = this.forensic.enabled ? this.forensic : null;
    if (prof) {
      prof.counters.rafCallbacks++;
      prof.pollCompletedGpuQueries();
      if (prof.shouldSkipForFpsCap(now)) {
        return { continueLoop: true };
      }
      if (this.forensicPrevAnimateAt > 0) {
        prof.record('raf_delta', now - this.forensicPrevAnimateAt);
      }
      this.forensicPrevAnimateAt = now;
    }

    // Early GPU backpressure gate: keep logical simulation advancing cleanly at <= 30 Hz
    // fixed substeps while skipping render/UI/postfx work until GPU fences drain.
    const gpuBackpressured =
      !this.renderingPaused && !this.isSoftwareRenderer && this.isGpuBackpressured();
    if (gpuBackpressured) {
      const simSteps = this.simClock.consumeSteps(now, FIXED_SIM_STEP_S);
      const agentsMovingBp = this.agentController.hasActiveAnimation();
      const ceoMovingBp = this.isCeoFirstPerson;
      const hasInteractiveMotion =
        agentsMovingBp ||
        ceoMovingBp ||
        this.orbitInteracting ||
        this.cameraTween !== null;
      if (simSteps.length > 0 && hasInteractiveMotion) {
        for (const stepDt of simSteps) {
          this.stepEnvironmentAndLighting(now, stepDt, this.simClock.getSimTimeSeconds(), false);
          doorRegistry.step(stepDt);
          this.doorManager?.update(stepDt);
          this.agentController.update(stepDt, this.simClock.getSimTimeSeconds(), this.callbacks);
          if (ceoMovingBp) {
            this.ceoController?.update(stepDt);
          }
        }
      }
      if (hasInteractiveMotion && !prof?.overrides.disableYieldThrottle) {
        const currentTier = normalizeQualityTier(this.qualityTier);
        if (this.qualityMode === 'auto') {
          const bpDecision = this.adaptiveQuality.recordActiveSample(
            now,
            FIXED_SIM_STEP_S * 1000,
            currentTier,
            true,
            this.hardwareProfile.recommendedTier,
          );
          if (bpDecision) {
            this.setQualityTier(bpDecision.nextTier, { autoAdapted: true, reason: bpDecision.reason });
          }
        } else if (!this.manualLagAdvisory && this.adaptiveQuality.checkManualLagAdvisory(now, 46, currentTier, true)) {
          this.manualLagAdvisory = true;
          this.callbacks.onQualityTierChange?.(currentTier, false, undefined, this.qualityMode, true);
        }
      }
      this.lastFrameTime = now;
      this.dirtyFramesRemaining = Math.max(this.dirtyFramesRemaining, 1);
      return { continueLoop: true, delayMs: 8 };
    }

    const simSteps = this.simClock.consumeSteps(now, 0);
    const stepDts =
      simSteps.length > 0
        ? simSteps
        : [Math.min(Math.max((now - this.lastFrameTime) * 0.001, MIN_SIM_STEP_S), FIXED_SIM_STEP_S)];
    this.lastFrameTime = now;
    const t = this.simClock.getSimTimeSeconds();

    if (this.dirtyFramesRemaining > 0) this.dirtyFramesRemaining--;

    let agentsMoving = this.agentController.hasActiveAnimation();
    let cameraMoving =
      this.orbitInteracting || this.cameraTween !== null || this.isCeoFirstPerson;

    if (this.renderingPaused || !getPerformancePolicy(this.performanceMode).allowOfficeSimulation) {
      // Phase 10.1: suspend ALL office visual updates & rAF loops while covered/modal/hidden.
      // Real CLI agents, ConPTY streams, and Python orchestration continue unaffected outside the renderer.
      this.lastActiveRenderAt = 0;
      return { continueLoop: false };
    }

    const tAgents0 = prof ? performance.now() : 0;
    const tPets0 = prof ? performance.now() : 0;
    let petsStepped = false;
    let totalStepDt = 0;
    for (const stepDt of stepDts) {
      totalStepDt += stepDt;
      this.stepEnvironmentAndLighting(now, stepDt, t, true);

      // Fixed <=30 Hz secondary world simulation accumulator (campus animations & doors)
      this.secondarySimAccum = Math.min(0.25, this.secondarySimAccum + stepDt);
      if (this.secondarySimAccum >= 1 / 30 || this.dirtyFramesRemaining > 0) {
        const secDt = Math.max(stepDt, this.secondarySimAccum);
        this.secondarySimAccum = 0;
        if (agentsMoving || this.dirtyFramesRemaining > 0) {
          const tCampus0 = prof ? performance.now() : 0;
          this.campus?.update?.(t, secDt);
          if (prof) prof.record('campus_update', performance.now() - tCampus0);
        }
        const tDoor0 = prof ? performance.now() : 0;
        doorRegistry.step(secDt);
        const tDoor1 = prof ? performance.now() : 0;
        this.doorManager?.update(secDt);
        if (prof) {
          prof.record('door_registry_step', tDoor1 - tDoor0);
          prof.record('door_manager_update', performance.now() - tDoor1);
        }
      }

      if (this.egressArrows.length > 0) {
        const tEgress0 = prof ? performance.now() : 0;
        this.egressArrows.forEach(arrow => {
          const mat = arrow.material as THREE.MeshBasicMaterial;
          arrow.userData.phase = (arrow.userData.phase + stepDt * 0.35) % 1;
          const pos = arrow.userData.curve.getPoint(arrow.userData.phase);
          const tangent = arrow.userData.curve.getTangent(arrow.userData.phase).normalize();
          arrow.position.copy(pos); arrow.position.y = WORLD.floorY + 0.1;
          arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
          mat.opacity = 0.4 + Math.sin(arrow.userData.phase * Math.PI) * 0.6;
          mat.transparent = true;
        });
        if (prof) prof.record('egress_arrows', performance.now() - tEgress0);
      }

      this.agentController.update(stepDt, t, this.callbacks);
      if (agentsMoving || cameraMoving || this.dirtyFramesRemaining > 0) {
        this.officePets?.update(stepDt, t);
        petsStepped = true;
      }
      this.ceoController?.update(stepDt);
    }
    const dt = totalStepDt;
    if (prof) {
      prof.markAndMeasure('agent_total', tAgents0, performance.now());
      if (petsStepped) prof.record('office_pets', performance.now() - tPets0);
    }

    if (this.selectionRing.visible) {
      const s = 1 + Math.sin(now * 0.006) * 0.04;
      this.selectionRing.scale.set(s, s, 1);
    }
    if (this.isCeoFirstPerson && now - this.lastCeoEmitTime >= 120) {
      this.lastCeoEmitTime = now;
      this.emitCeoPoseSnapshot(false);
    }

    const audioBytes = this.simAudioOverride ?? this.voiceAudioProvider?.() ?? null;
    const activityLevel = Math.min(1, this.cachedActiveTasksCount * 0.55 + this.cachedWorkingAgentsCount * 0.2);

    const tBrain0 = prof ? performance.now() : 0;
    if (this.neuralBrain) {
      const env = this.neuralBrain.update(t, dt, audioBytes, activityLevel);
      if (this.brainLight) {
        this.brainLight.intensity = 1.15 + Math.sin(t * 2) * 0.22 + activityLevel * 0.35 + env.amplitude * 1.1;
      }
    } else if (this.brainLight) {
      this.brainLight.intensity = 1.15 + Math.sin(t * 2) * 0.25;
    }
    if (prof) prof.record('neural_brain', performance.now() - tBrain0);

    const tCtrl0 = prof ? performance.now() : 0;
    if (!this.isCeoFirstPerson) {
      this.stepCameraTween(now);
      this.updateTurntable();
      this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -46, 46);
      this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -42, 42);
      this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.2, WORLD.floorY + 6.0);
      this.controls.update();
    }
    if (this.camera === this.activeCamera) {
      const overBuilding =
        this.camera.position.x >= -24 && this.camera.position.x <= 24 &&
        this.camera.position.z >= -18 && this.camera.position.z <= 18;
      const minY = overBuilding ? WORLD.floorY + CAMERA_LIMITS.minCameraYOverFloor : CAMERA_LIMITS.minCameraYOverFloor;
      if (this.camera.position.y < minY) {
        this.camera.position.y = minY;
      }
    }
    if (prof) prof.record('controls_update', performance.now() - tCtrl0);

    const tLabels0 = prof ? performance.now() : 0;
    const camMoved =
      this.activeCamera.id !== this.lastBannerCamId ||
      this.activeCamera.position.distanceToSquared(this.lastBannerCamPos) > 1e-4 ||
      Math.abs(this.activeCamera.quaternion.dot(this.lastBannerCamQuat)) < 0.999999;
    if (this.screenManager.hudMesh) {
      if (camMoved) this.screenManager.hudMesh.lookAt(this.activeCamera.position);
      if (agentsMoving || cameraMoving || this.dirtyFramesRemaining > 0) {
        this.screenManager.hudMesh.position.y = this.screenManager.hudBaseY + Math.sin(t * 1.5) * 0.1;
      }
    }
    if (camMoved) {
      if (this.roomLabelsGroup) updateBannerPlacement(this.roomLabelsGroup, this.activeCamera, WORLD.floorY);
      this.lastBannerCamId = this.activeCamera.id;
      this.lastBannerCamPos.copy(this.activeCamera.position);
      this.lastBannerCamQuat.copy(this.activeCamera.quaternion);
    }
    if (prof) prof.record('room_labels', performance.now() - tLabels0);

    let softwareDidRender = false;
    if (!this.contextLost) {
      const shouldRender =
        !this.isSoftwareRenderer ||
        this.softwareRenderDirty ||
        cameraMoving ||
        agentsMoving ||
        now - this.lastSoftwareRenderAt >= 5000;
      if (shouldRender) {
        if (this.isSoftwareRenderer) {
          if (this.lastSmartDisplayAt === 0 || now - this.lastSmartDisplayAt >= 150) {
            this.updateSmartDisplays(false);
          }
          const tRend0 = prof ? performance.now() : 0;
          this.renderer.render(this.scene, this.activeCamera);
          this.webglRenderCount++;
          this.lastWebglRenderAt = now;
          if (prof) {
            prof.counters.webglRendersSubmitted++;
            prof.record('postfx_cpu', performance.now() - tRend0);
          }
          this.softwareRenderDirty = false;
          this.lastSoftwareRenderAt = performance.now();
          softwareDidRender = true;
        } else {
          this.updateSmartDisplays(false);
          let shadowDirtyThisFrame = false;
          const shadowIntervalMs = this.isIntegratedGpu ? 2400 : 900;
          if (
            this.renderer.shadowMap.enabled &&
            !prof?.overrides.disableShadows &&
            now - this.lastShadowUpdate > shadowIntervalMs &&
            agentsMoving
          ) {
            this.renderer.shadowMap.needsUpdate = true;
            this.lastShadowUpdate = now;
            shadowDirtyThisFrame = true;
            if (prof) prof.counters.shadowRefreshTriggers++;
          }
          const tRend0 = prof ? performance.now() : 0;
          this.postfx.render(shadowDirtyThisFrame);
          this.webglRenderCount++;
          this.lastWebglRenderAt = now;
          if (prof) {
            prof.counters.webglRendersSubmitted++;
            prof.markAndMeasure('postfx_cpu', tRend0, performance.now());
          }
          this.recordGpuFence();
        }
      }
    }

    if (prof) prof.markAndMeasure('frame_total', frameStart, performance.now());

    this.emitScreenAgentAnchors();

    // Re-check whether continuous rendering is still needed; otherwise sleep completely (0% idle GPU)
    agentsMoving = this.agentController.hasActiveAnimation();
    cameraMoving =
      this.orbitInteracting || this.cameraTween !== null || this.isCeoFirstPerson;
    const continueLoop =
      this.frameScheduler.hasRescheduleRequest() ||
      this.dirtyFramesRemaining > 0 ||
      cameraMoving ||
      this.draggingId !== null ||
      this.selectedItemType !== null ||
      this.egressArrows.length > 0 ||
      agentsMoving ||
      Boolean(this.simAudioOverride) ||
      Boolean(this.idleSpinEnabled && this.controls.autoRotate);

    if (!continueLoop || this.isRenderBlocked()) {
      this.lastActiveRenderAt = 0;
      return { continueLoop: false };
    }

    const elapsedMs = performance.now() - frameStart;
    const prevRenderAt = this.lastActiveRenderAt;
    this.lastActiveRenderAt = now;
    if (
      !this.isSoftwareRenderer &&
      !this.renderingPaused &&
      !prof?.overrides.disableYieldThrottle &&
      (agentsMoving || cameraMoving) &&
      prevRenderAt > 0
    ) {
      const activeIntervalMs = now - prevRenderAt;
      if (activeIntervalMs < 500) {
        // Do not penalize intentional 30/60 FPS limiter waits as GPU slowness
        const sampleWorkMs = this.targetFps > 0 ? elapsedMs : Math.max(elapsedMs, activeIntervalMs);
        const currentTier = normalizeQualityTier(this.qualityTier);
        if (this.qualityMode === 'auto') {
          const decision = this.adaptiveQuality.recordActiveSample(
            now,
            sampleWorkMs,
            currentTier,
            false,
            this.hardwareProfile.recommendedTier,
          );
          if (decision) {
            this.setQualityTier(decision.nextTier, { autoAdapted: true, reason: decision.reason });
          }
        } else if (!this.manualLagAdvisory && this.adaptiveQuality.checkManualLagAdvisory(now, sampleWorkMs, currentTier, false)) {
          this.manualLagAdvisory = true;
          this.callbacks.onQualityTierChange?.(currentTier, false, undefined, this.qualityMode, true);
        }
      }
    }
    if (this.isSoftwareRenderer && softwareDidRender) {
      this.lastSoftwareRenderAt = performance.now();
      return {
        continueLoop: true,
        delayMs: this.softwareRenderDirty || cameraMoving ? 320 : 450,
      };
    }
    if (this.isSoftwareRenderer || (elapsedMs > 50 && !prof?.overrides.disableYieldThrottle)) {
      if (prof) prof.counters.yieldTimeoutScheduled++;
      return {
        continueLoop: true,
        delayMs: this.isSoftwareRenderer
          ? 250
          : Math.max(32, Math.min(250, Math.round(elapsedMs * 0.6))),
      };
    }
    return { continueLoop: true, delayMs: 0 };
  }

  private emitScreenAgentAnchors(): void {
    const cb = this.callbacks.onAgentAnchorsUpdate;
    if (!cb || this.renderingPaused || this.isCeoFirstPerson) return;
    const now = performance.now();
    if (this.lastBadgeAnchorSig !== '' && now - this.lastBadgeAnchorEmitAt < 48) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;

    const anchors: Array<{ id: string; screenX: number; screenY: number; distance: number; visible: boolean }> = [];
    const sigParts: string[] = [];
    for (const item of this.placedItems) {
      if (!isStaffEmployee(item)) continue;
      const av = this.avatars.get(item.id);
      if (!av || !av.visible) continue;
      av.getWorldPosition(this.badgeProjScratch);
      this.badgeProjScratch.y += 1.98;
      const distance = Math.round(this.activeCamera.position.distanceTo(this.badgeProjScratch) * 10) / 10;
      this.badgeProjScratch.project(this.activeCamera);
      const visible =
        this.badgeProjScratch.z >= -1 &&
        this.badgeProjScratch.z <= 1 &&
        Math.abs(this.badgeProjScratch.x) <= 1.05 &&
        Math.abs(this.badgeProjScratch.y) <= 1.05;
      const screenX = Math.round((this.badgeProjScratch.x * 0.5 + 0.5) * w);
      const screenY = Math.round((-this.badgeProjScratch.y * 0.5 + 0.5) * h);
      anchors.push({
        id: item.id,
        screenX,
        screenY,
        distance,
        visible,
      });
      sigParts.push(`${item.id}:${Math.round(screenX / 2) * 2},${Math.round(screenY / 2) * 2},${visible ? 1 : 0}`);
    }
    const sig = sigParts.join('|');
    this.lastBadgeAnchorEmitAt = now;
    if (sig !== this.lastBadgeAnchorSig) {
      this.lastBadgeAnchorSig = sig;
      cb(anchors);
    }
  }

  public resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.ceoController?.resize(w / h);
    const aspect = w / h; const frustumSize = 52;
    this.orthoCamera.left = -frustumSize * aspect / 2; this.orthoCamera.right = frustumSize * aspect / 2;
    this.orthoCamera.top = frustumSize / 2; this.orthoCamera.bottom = -frustumSize / 2;
    this.orthoCamera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.postfx.resize(w, h); // Phase 13 H1 — keep the composer buffers in sync
    this.markSoftwareRenderDirty();
    this.lastBadgeAnchorSig = '';
    this.lastBadgeAnchorEmitAt = 0;
    this.emitScreenAgentAnchors();
  }

  public dispose() {
    this.disposed = true;
    this.cancelCameraTween();
    this.unsubPbrLoaded?.();
    this.unsubPbrLoaded = null;
    this.frameScheduler.dispose();
    if (this.idleHeartbeatTimer !== null) {
      window.clearInterval(this.idleHeartbeatTimer);
      this.idleHeartbeatTimer = null;
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('resize', this.onWindowFocusResize);
    window.removeEventListener('blur', this.onWindowFocusResize);
    window.removeEventListener('focus', this.onWindowFocusResize);
    this.staticBatcher.dispose();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('wheel', this.onWheel, { capture: false });
    this.renderer.domElement.removeEventListener('pointerdown', this.onCalibDown);
    this.renderer.domElement.removeEventListener('click', this.onCalibClick);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onWebGLContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onWebGLContextRestored);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);

    if (this.ghostItem) { this.disposeObject(this.ghostItem, true); this.scene.remove(this.ghostItem); this.ghostItem = null; }
    if (this.zoneDebug) { this.disposeObject(this.zoneDebug, true); this.scene.remove(this.zoneDebug); this.zoneDebug = null; }
    if (this.anchorDebug) { this.disposeObject(this.anchorDebug, true); this.scene.remove(this.anchorDebug); this.anchorDebug = null; }
    if (this.validationDebug) { this.disposeObject(this.validationDebug, true); this.scene.remove(this.validationDebug); this.validationDebug = null; }
    if (this.archDiagGroup) { this.disposeObject(this.archDiagGroup, true); this.scene.remove(this.archDiagGroup); this.archDiagGroup = null; }
    this.neuralBrain?.dispose();
    this.neuralBrain = null;
    if (this.egressGroup) { this.disposeObject(this.egressGroup, true); this.scene.remove(this.egressGroup); this.egressGroup = null; this.egressArrows = []; }

    this.ceoController?.dispose();
    this.ceoController = null;
    this.ceoEntity?.dispose(this.scene);
    this.ceoEntity = null;
    this.ceoPoseListeners.clear();
    this.ceoViewListeners.clear();
    this.ceoNoticeListeners.clear();
    this.agentController.dispose();
    this.officePets?.dispose();
    this.officePets = null;
    if (this.doorManager) { this.doorManager.dispose(); this.doorManager = null; }
    this.controls.dispose();
    this.forensic.discardPendingQueries();
    this.clearGpuFences();
    this.postfx.dispose(); // Phase 13 H1 — release composer render targets
    if (this.lightingZones) { this.lightingZones.dispose(); this.lightingZones = undefined; }
    if (this.atmosphericSky) { this.atmosphericSky.dispose(); this.atmosphericSky = undefined; }
    if (this.campus) { this.campus.dispose(); this.campus = null; } // campus owns its subtree — out before the generic traverse
    const sharedMats = hasAtelierWarmMaterials()
      ? new Set<THREE.Material>(Object.values(getAtelierWarmMaterials()))
      : new Set<THREE.Material>();
    this.scene.traverse(obj => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Sprite) {
        if (obj.geometry && !obj.geometry.userData?.sharedAsset) obj.geometry.dispose();
        const mat = obj.material as THREE.Material | THREE.Material[];
        const mats = Array.isArray(mat) ? mat : [mat];
        mats.forEach(m => {
          if (!m || sharedMats.has(m) || m.userData?.sharedAsset) return;
          Object.values(m).forEach(v => {
            if (v && (v as THREE.Texture).isTexture) {
              const tex = v as THREE.Texture;
              // Preserve shared PBR texture cache across StrictMode remounts
              if (!tex.userData?.sharedPBR) tex.dispose();
            }
          });
          m.dispose();
        });
      }
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  public enableForensics(enabled: boolean, overrides?: Partial<ForensicOverrides>): void {
    this.forensic.setEnabled(enabled, overrides);
    this.forensicPrevAnimateAt = 0;
    const effTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    const tierCfg = QUALITY_TIER_CONFIGS[effTier];
    if (enabled) {
      const ov = this.forensic.overrides;
      this.postfx.setBloomEnabled(this.effectiveBloomEnabled(effTier, ov.disableBloom));
      this.postfx.setOutputPassEnabled(!ov.disableOutputPass);
      this.renderer.shadowMap.enabled = !this.isSoftwareRenderer && tierCfg.shadowsEnabled && !ov.disableShadows;
      if (this.sunLight) {
        this.sunLight.castShadow = this.renderer.shadowMap.enabled;
      }
      if (ov.pixelRatioOverride !== null && ov.pixelRatioOverride > 0) {
        this.renderer.setPixelRatio(ov.pixelRatioOverride);
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        this.renderer.setSize(w, h);
        this.postfx.resize(w, h);
      }
    } else {
      this.postfx.setBloomEnabled(this.effectiveBloomEnabled(effTier));
      this.postfx.setOutputPassEnabled(true);
      this.renderer.shadowMap.enabled = !this.isSoftwareRenderer && tierCfg.shadowsEnabled;
      if (this.sunLight) this.sunLight.castShadow = this.renderer.shadowMap.enabled;
      this.renderer.setPixelRatio(this.effectivePixelRatio(effTier));
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.renderer.setSize(w, h);
      this.postfx.resize(w, h);
    }
  }

  public resetForensics(): void {
    this.forensicPrevAnimateAt = 0;
    this.forensic.reset();
  }

  public getForensicReport() {
    return this.forensic.getReport();
  }

  public getForensicMemoryInventory() {
    return collectThreeMemoryInventory(
      this.scene,
      this.renderer,
      this.postfx.getRenderTargetEntries(),
      this.sunLight?.shadow?.map ?? null,
    );
  }

  public spawnStressAgents(targetTotalAgents: number, activeWalkers?: number): { totalStaff: number; activeWalkers: number } {
    this.forensicStressActive = true;
    const res = this.agentController.spawnForensicStressAgents(targetTotalAgents, this.callbacks, activeWalkers);
    this.invalidateRender(4);
    return res;
  }

  public clearStressAgents(): number {
    const n = this.agentController.clearForensicStressAgents(this.callbacks, true);
    this.forensicStressActive = false;
    this.invalidateRender(4);
    return n;
  }
}