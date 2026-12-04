# AtelierOS — Consolidated Source Code Review Bundle

> **Purpose:** Self-contained, verbatim source-code and architecture bundle prepared for independent engineering review (read-only audit; zero application source modifications).
> **Repository:** `https://github.com/loisekk/AtelierOS`
> **Branch:** `feat/v1.1-performance-desktop-updater`
> **Git HEAD Commit:** `6ed59f6f191cec3ed0ece95cf27b0f3de721201e` (`6ed59f6`)

---

## 1. Repository Snapshot and Git HEAD

- **Git `HEAD`:** `6ed59f6f191cec3ed0ece95cf27b0f3de721201e` (`6ed59f6`) — *"fix(planner): clean up OfficeScene door listeners on destroy and default dev gateway offline"*
- **Active Branch:** `feat/v1.1-performance-desktop-updater`
- **Important Git / Working-Tree Disclosure:** At the time of this snapshot, the local workspace on branch `feat/v1.1-performance-desktop-updater` has **uncommitted `v1.1` performance, frameless-window, and updater changes** (`30` modified files `M`, plus untracked files including `StaticBatcher.ts` `??`) matching the built `client/atelier-planner/dist/` (`25,236,687` B) and `client/atelier-planner/src-tauri/target/release/atelier-os.exe` (`23,606,272` B).
- **Traceability Standard:** Every source section below comes verbatim from the current on-disk repository files used by the live build, and **Section 12** explicitly records `Git Status` (`CLEAN`, `MODIFIED vs HEAD`, or `UNTRACKED`), raw `On-Disk SHA-256` (CRLF Windows checkout), normalized `LF SHA-256` (for clean Git index comparison), and `HEAD Blob SHA-256` whenever a file is modified relative to `6ed59f6`.

---

## 2. Technology Architecture

| Layer | Technologies & Verified Versions | Role in AtelierOS |
|---|---|---|
| **Frontend Shell & UI** | React `19.3.1`, React DOM `19.3.1`, TypeScript `~6.0.3`, Tailwind CSS `^3.4.19`, `@fontsource/{archivo,manrope,jetbrains-mono}`, `@fortawesome/fontawesome-free` `7.3.1`, `jspdf` `4.2.1` | Renders HUD, modals, settings, PDF floorplan export, and mounts `<AtelierEngine>` + `<Office2DCanvas>` |
| **3D Rendering Engine** | Three.js `0.185.1` (`GLTFLoader`, `MeshoptDecoder`, `OrbitControls`, `PointerLockControls`, `EffectComposer`, `RenderPass`, `UnrealBloomPass`, `OutputPass`, `InstancedMesh`, `RoomEnvironment`) | Renders hybrid carved Tripo GLB (`1.88M` tris) + procedural PBR materials, glazing, seals, campus, agents, pets, smart monitors, and GPU-instanced static furniture |
| **2D Rendering Engine** | Phaser `3.90.0` (dynamic chunk) + Legacy Canvas 2D fallback (`Office2DRenderer` statically inside main bundle behind `.catch()`) | Lazy-loaded 2D pixel-art headquarters (`OfficeScene.ts`) reading `/data/atelieros-2d-layout.json` and offscreen procedural bakes |
| **Desktop Shell & DB** | Tauri `2.13.0` (`client/atelier-planner/src-tauri`), `tauri-plugin-sql` (`sqlite:atelieros.db`), `tauri-plugin-updater` `2.14.1` (Minisign), `tauri-plugin-process`, `tauri-plugin-window-state` `2.5.1` (Rust-only flags `SIZE\|POSITION\|MAXIMIZED`), `tauri-plugin-single-instance` | Frameless `BETA` WebView2 desktop shell, SQLite persistence (`%APPDATA%\com.atelieros.desktop\atelieros.db`), navigation guard, signed updates |
| **Bundler & Runtime** | Vite `^8.4.0` (Rolldown), Bun lockfile/CLI (`bun.lock`), ESLint `^10.16.0` | Code-splits `phaser` + `OfficeScene`, splits `three` & `vendor-pdf` (`jsPDF` is still statically imported in `App.tsx:2`) |
| **Optional AI Backends** | `python_engine/` (FastAPI, Uvicorn, LangGraph, LiteLLM, unmounted `FastMCP`, Redis/Qdrant/Neo4j) + `client/atelier-planner/server/` (Bun WS mock) | Offline by default in desktop/dev builds (`Engine Offline`); opt-in WebSocket `ws://127.0.0.1:8000/ws/cognitive` |

---

## 3. 3D Source Code

All 12 requested 3D engine & architecture modules (plus key hybrid geometry/indexing helpers `ArchitecturalSeals.ts` and `WallSurfaceIndex.ts`). **13 of the 14 modules** (including `BuildingDoorCarver.ts`, `CampusEnvironment.ts`, `GlassArchitecture.ts`, `LightingZoneManager.ts`, etc.) are included **100% verbatim**; `AtelierEngine.ts` includes complete contiguous blocks covering every requested architectural, loading, carving, batching, lighting, render-loop, wake/sleep, visibility, input listener, CRUD, and disposal system without cutting inside any function body (omitting only `L894-L1246` console debug utilities).


#### `client/atelier-planner/src/features/canvas/architecture/BuildingLoader.ts` (`L1-L123` of `123`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `eeaa231addbe9b9913d696c8993c82b087dc0411a0fbc60b14288504188b62b5` · **LF SHA-256:** `5307d21f12a7354014e61ed147dead95f0e9260c6c05bd8576f1744be495efa0`

```ts
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { applyMaterialTheme } from './MaterialTheme';
import { carveDoorwaysAndBakeWalls } from './BuildingDoorCarver';
import { WORLD } from './SpatialConfig';

/**
 * Shoots rays down from above the open-top interior rooms to locate the
 * visible main floor slab (ignoring lower structural cavities & wall tops).
 */
function detectFloorHeight(model: THREE.Object3D): number {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const meshes: THREE.Mesh[] = [];
  model.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh);
  });

  // Sample open interior rooms away from partition walls & lower cavities
  const probeOffsets: Array<[number, number]> = [
    [0, 0],
    [7.5, 0],
    [-5.5, 11.5],
    [-5.5, -11.5],
    [8.0, 11.5],
    [8.0, -11.5],
    [16.5, 0],
  ];

  const samples: number[] = [];
  const down = new THREE.Vector3(0, -1, 0);
  const worldNormal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  const minValidFloorY = box.min.y + size.y * 0.35;
  const maxValidFloorY = box.min.y + size.y * 0.72;

  for (const [ox, oz] of probeOffsets) {
    const rayPos = new THREE.Vector3(center.x + ox, box.max.y + 10, center.z + oz);
    const raycaster = new THREE.Raycaster(rayPos, down);
    const intersects = raycaster.intersectObjects(meshes, false);

    for (const hit of intersects) {
      if (!hit.face) continue;
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      worldNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
      if (worldNormal.y > 0.75 && hit.point.y >= minValidFloorY && hit.point.y <= maxValidFloorY) {
        samples.push(hit.point.y);
        break; // highest upward-facing floor surface under this open room probe
      }
    }
  }

  if (samples.length > 0) {
    samples.sort((a, b) => a - b);
    const medianY = samples[Math.floor(samples.length / 2)];
    console.log(`🎯 Multi-raycast floor detection found Y: ${medianY.toFixed(3)} (from ${samples.length} room probes)`);
    return medianY;
  }

  const fallbackY = box.min.y + size.y * 0.547;
  console.warn(`⚠️ Raycast failed, using calibrated fallback Y: ${fallbackY.toFixed(3)}`);
  return fallbackY;
}

export interface LoadBuildingOptions {
  softwareRenderer?: boolean;
}

export async function loadBuildingGLB(url: string, options?: LoadBuildingOptions): Promise<THREE.Group> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;

        // 1. Apply Scale FIRST
        const originalBox = new THREE.Box3().setFromObject(model);
        const originalSize = originalBox.getSize(new THREE.Vector3());
        const targetWidth = 45;
        const scale = targetWidth / originalSize.x;
        model.scale.setScalar(scale);

        // 2. Recalculate Bounding Box AFTER scaling
        const scaledBox = new THREE.Box3().setFromObject(model);
        const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

        // 3. Center (X, Z) and drop to plinth (Y=0)
        model.position.x -= scaledCenter.x;
        model.position.z -= scaledCenter.z;
        model.position.y -= scaledBox.min.y;

        // 4. Detect the visible open-top interior floor height FIRST so MaterialTheme aligns cleanly
        const detectedY = detectFloorHeight(model);
        WORLD.floorY = detectedY;
        model.userData.floorY = detectedY;

        // 5. Carve genuine architectural openings for enclosed middle rooms & Brain Rotunda,
        //    then slice post-carved chest-height wall geometry into UnifiedNavGrid
        const carveStats = carveDoorwaysAndBakeWalls(model, detectedY);
        model.userData.navWallsBaked = true;
        console.log(
          `🚪 Carved ${carveStats.carvedTriangles} doorway tris & baked ${carveStats.wallSegments} wall slices.`,
        );

        // 6. Apply PBR Material Theme (sandstone walls, oak/walnut floors, coping, Brain Core stone)
        applyMaterialTheme(model, detectedY, options);

        console.log(`🏗️ Building loaded. Interior floor height detected: ${detectedY.toFixed(3)}`);

        resolve(model);
      },
      undefined,
      (error) => reject(error),
    );
  });
}
```

#### `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` (`L1-L893` of `3252`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Selective complete extraction (L1-L893 of 3252) · Imports, state fields, constructor, async GLB init, disposeObject, rebuildStaticBatches, frameBuilding, workspace persistence load/apply/switch, autoFurnish, rebuildDynamicNavObstacles, resetOffice
- **On-Disk SHA-256:** `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3` · **LF SHA-256:** `fbc80d7a0cc715417f82b5bc0e2d5eeb1d8080bf7e020e7ffc4eed0bbca0a236`

```ts
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { detectSoftwareWebGL } from './softwareRenderer';
import { ITEM_CATALOG, setCatalogBrandColor } from '../../furniture/catalog';
import { StaticBatcher, resolvePlacedIdFromIntersection } from './StaticBatcher';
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
import { glassLibrary, type GlassMetrics } from '../materials/GlassPresets';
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
import { BOUNDS, BRAIN_ANCHOR, BRAIN_DAIS_Y, BRAIN_FALLBACK, CAMERA_LIMITS, CAMERA_RIGS, EGRESS_POINTS, ROOM_CAMERA_RIGS, ROOM_ZONES, V, WORLD } from '../architecture/SpatialConfig';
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
import { PostFX } from './PostFX';
import { setupCampus, type CampusEnvironment, type CampusEnvironmentMetrics } from '../architecture/CampusEnvironment';
import { DAYTIME_ENVIRONMENT_PRESET, evaluateEnvironmentAtTime } from '../architecture/EnvironmentConfig';
import { AtmosphericSky } from '../environment/AtmosphericSky';
import { LightingZoneManager, type LightingZoneMetrics } from '../lighting/LightingZoneManager';
import { simulationTime, type DayPhaseId, type SimulationTimeState } from '../../simulation/SimulationTimeService';
import { loadSavedQualityTier, normalizeQualityTier, QUALITY_TIER_CONFIGS, saveQualityTier, type QualityTier } from '../../simulation/qualitySettings';
import { AtelierWarmMaterials } from '../architecture/MaterialTheme';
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
  /** Live ghost yaw (0–360°) — drives the rotation HUD readout while placing. */
  onGhostRotate?: (degrees: number) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onEngineError?: (message: string) => void;
  onSceneReady?: () => void;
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
  private qualityTier: QualityTier = loadSavedQualityTier();
  private lastSunShadowMinutes = simulationTime.getState().minutesOfDay;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.Camera;
  /** Idle-turntable switch (default = ALLOW_IDLE_SPIN). Off: the world is
   *  fully static — only the camera moves. Toggle via setTurntable(on). */
  private idleSpinEnabled = ALLOW_IDLE_SPIN;
  private renderer: THREE.WebGLRenderer;
  private readonly isSoftwareRenderer: boolean;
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
   *  Simulation (agents, walking, meeting timers) keeps running when active. */
  private renderingPaused = false;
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
  private doorManager: DoorMeshManager | null = null;
  private glassArchitecture: ArchitecturalGlazingBundle | null = null;
  private wallArtGallery: WallArtGallery | null = null;
  private wallSurfaceIndex: WallSurfaceIndex | null = null;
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
  private roomLabelsGroup: THREE.Group | null = null;
  private workstationRegistry: WorkstationRegistry | null = null;

  /** Active canonical layout preset (v3.2 layout system). */
  public layoutPreset: LayoutPreset = 'default';
  private workspaceId: string = resolveActiveWorkspaceId();
  private workspaceInit: WorkspaceInitialization | null = null;

  private animFrameId = 0;
  private frameYieldTimer: number | null = null;
  private disposed = false;
  private contextLost = false;
  private activeCameraTween: number | null = null;
  private lastFrameTime = performance.now();
  private onPointerDown!: (e: PointerEvent) => void;
  private onPointerMove!: (e: PointerEvent) => void;
  private onPointerUp!: (e: PointerEvent) => void;
  private onWheel!: (e: WheelEvent) => void;
  private onKeyDown!: (e: KeyboardEvent) => void;
  private onWebGLContextLost!: (e: Event) => void;
  private onWebGLContextRestored!: () => void;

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

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = envPreset.exposure;
    this.renderer.transmissionResolutionScale = 0.25;
    container.appendChild(this.renderer.domElement);

    this.onWebGLContextLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.callbacks.onContextLost?.();
      console.warn('⚠️ WebGL context lost — pausing 3D frame render until restored');
    };
    this.onWebGLContextRestored = () => {
      this.contextLost = false;
      this.markShadowsDirty();
      this.callbacks.onContextRestored?.();
      console.log('♻️ WebGL context restored — resuming 3D rendering');
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onWebGLContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onWebGLContextRestored);

    const glCtx = this.renderer.getContext();
    this.isSoftwareRenderer = detectSoftwareWebGL(glCtx);
    const effectiveInitTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    const initTierCfg = QUALITY_TIER_CONFIGS[effectiveInitTier];
    this.renderer.shadowMap.enabled = !this.isSoftwareRenderer && initTierCfg.shadowsEnabled;
    glassLibrary.setSoftwareRenderer(this.isSoftwareRenderer);
    this.renderer.setPixelRatio(this.effectivePixelRatio(effectiveInitTier));
    this.renderer.setSize(initW, initH);

    // Phase 13 H1 — cinematic post-processing (bloom + tone-mapped output); bypass on Eco or software WebGL.
    this.postfx = new PostFX(this.renderer, this.scene, this.camera, {
      disabled: this.isSoftwareRenderer,
    });
    this.postfx.setBloomEnabled(!this.isSoftwareRenderer && initTierCfg.bloomEnabled);
    this.postfx.setBloomParams(initTierCfg.bloomStrength);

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
      if (this.tabHidden) {
        if (this.animFrameId) {
          cancelAnimationFrame(this.animFrameId);
          this.animFrameId = 0;
        }
        if (this.frameYieldTimer !== null) {
          window.clearTimeout(this.frameYieldTimer);
          this.frameYieldTimer = null;
        }
      } else {
        this.lastFrameTime = performance.now();
        this.invalidateRender(3);
      }
    };
    document.addEventListener('visibilitychange', this.onVisibilityChange);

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
    this.plinth = new THREE.Mesh(new THREE.BoxGeometry(45.5, 0.8, 33.5), AtelierWarmMaterials.wallDark);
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

    loadBuildingGLB('/models/agent-build-v1.glb', { softwareRenderer: this.isSoftwareRenderer }).then((building) => {
      this.buildingRoot.add(building);
      this.frameBuilding(building);
      // Phase 13 H3/I3 — sky-side campus (grass, trees, entrance walkway,
      // emissive path lights, contact shadow). Needs the loaded building for
      // its bbox, hence here — right after frameBuilding.
      // v4.3 — restored unconditionally: with the idle spin gone the world is
      // fully static, and the campus (grass, trees, walkway, path lights,
      // contact shadow) supplies the real depth the backdrop used to fake.
      const effectiveSceneTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
      this.campus = setupCampus(this.scene, building, effectiveSceneTier);

      WORLD.floorY = (building.userData.floorY as number) ?? 0;
      this.floor.position.y = WORLD.floorY;
      this.selectionRing.position.y = WORLD.floorY + 0.12;
      this.agentController.floorY = WORLD.floorY;
      this.lightingZones?.syncFloorY(WORLD.floorY);
      doorRegistry.resetDefaults();
      this.doorManager = new DoorMeshManager(WORLD.floorY);
      this.scene.add(this.doorManager.group);
      const wallSurfaceIndex = new WallSurfaceIndex(building, WORLD.floorY);
      this.wallSurfaceIndex = wallSurfaceIndex;
      this.glassArchitecture = buildGlassAndBrandingArchitecture(building, WORLD.floorY, wallSurfaceIndex);
      this.scene.add(this.glassArchitecture.group);
      this.openingRegistry = buildArchitecturalOpeningRegistry(
        WORLD.floorY,
        this.glassArchitecture.windowSpecs,
      );
      glassLibrary.applyQualityTier(effectiveSceneTier);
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
    this.roomBoards = new RoomBoards(this.screenManager);

    this.setupSelectionRing();
    this.setupEventListeners();
    this.invalidateRender(1);
  }

  // ════════════════════════════════════════════════════════════════════
  // Phase 13 — Cinematic Environment now lives in ../architecture/CampusEnvironment.ts
  // ════════════════════════════════════════════════════════════════════

  private disposeObject(root: THREE.Object3D, disposeMaterials = false) {
    const sharedMats = new Set<THREE.Material>(Object.values(AtelierWarmMaterials));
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
    const excluded = new Set<string>();
    if (this.draggingId) excluded.add(this.draggingId);
    if (extraExcludedId) excluded.add(extraExcludedId);
    this.staticBatcher.rebuild(this.placedItems, this.meshes, excluded.size > 0 ? excluded : undefined);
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
    if (this._autoFurnishing) return;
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
```

#### `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` (`L1247-L3252` of `3252`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Selective complete extraction (L1247-L3252 of 3252) · Brain init & metrics, refreshSystemHUD, setRenderingPaused, scheduleAnimateFrame, invalidateRender, startIdleHeartbeat, renderOnce, updateSmartDisplays, simulation time, setQualityTier, applyEnvironmentState, walk/door/nav APIs, CEO FPS view transitions, spawnDefaultTeam, customizing/ghost, setupEventListeners, placeItem, setSelected, hire/offboard/undo CRUD, camera tweens/views, turntable, animate() loop, resize(), dispose() (omits L894-L1246 console debug helpers)
- **On-Disk SHA-256:** `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3` · **LF SHA-256:** `fbc80d7a0cc715417f82b5bc0e2d5eeb1d8080bf7e020e7ffc4eed0bbca0a236`

```ts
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
      AtelierWarmMaterials.brainStone,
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

  private refreshSystemHUD() {
    const workingNodes = this.liveDisplayContext.dagNodes.filter(n => n.status === 'working').length;
    const completedTasks = this.liveDisplayContext.tasks.filter(t => t.status === 'completed').length;
    const totalAgents = this.placedItems.filter(i => i.role).length;
    this.screenManager.drawSystemHUD(
      workingNodes,
      completedTasks,
      totalAgents,
      this.liveDisplayContext.isConnected,
    );
  }

  public setLiveDisplayContext(ctx: RoomLiveContext) {
    this.liveDisplayContext = ctx;
    this.roomBoards?.setLiveContext(ctx);
    this.roomBoards?.redraw(this.placedItems, this.meshes);
    this.refreshSystemHUD();
    this.invalidateRender(2);
  }

  public updateDAG(steps: DagStep[]) {
    this.liveDisplayContext = { ...this.liveDisplayContext, dagNodes: steps };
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

  /** Phase 14 — pause/resume the composer render (2D mode hides the canvas). */
  public setRenderingPaused(paused: boolean) {
    this.renderingPaused = paused;
    if (!paused) this.invalidateRender(3);
  }

  public isSceneReady(): boolean {
    return this.sceneReady;
  }

  public getHardwareGraphicsStatus(): {
    isSoftwareRenderer: boolean;
    requestedTier: QualityTier;
    effectiveTier: QualityTier;
    renderer: string;
    vendor: string;
  } {
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR));
    const requestedTier = normalizeQualityTier(this.qualityTier);
    return {
      isSoftwareRenderer: this.isSoftwareRenderer,
      requestedTier,
      effectiveTier: this.isSoftwareRenderer ? 'eco' : requestedTier,
      renderer,
      vendor,
    };
  }

  private scheduleAnimateFrame(): void {
    if (this.disposed || this.tabHidden || this.animFrameId !== 0 || this.frameYieldTimer !== null) return;
    this.lastFrameTime = performance.now();
    this.animFrameId = requestAnimationFrame(this.animate);
  }

  public invalidateRender(frames = 2): void {
    this.dirtyFramesRemaining = Math.max(this.dirtyFramesRemaining, frames);
    this.softwareRenderDirty = true;
    this.scheduleAnimateFrame();
  }

  private markSoftwareRenderDirty(): void {
    this.invalidateRender(2);
  }

  private startIdleHeartbeat(): void {
    if (this.idleHeartbeatTimer !== null) window.clearInterval(this.idleHeartbeatTimer);
    // Lightweight 1.5s simulation check only while window is visible and WebGL rAF is asleep
    this.idleHeartbeatTimer = window.setInterval(() => {
      if (this.disposed || this.tabHidden || this.animFrameId !== 0 || this.frameYieldTimer !== null) return;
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
    const simState = simulationTime.getState();
    return this.screenManager.updateSmartDisplays({
      camera: this.activeCamera,
      placedItems: this.placedItems,
      workstations: this.workstationRegistry?.getAllWorkstations() ?? [],
      sitStates: this.agentController.getAgentSitStates(),
      wallSurfaceIndex: this.wallSurfaceIndex,
      floorY: WORLD.floorY,
      simTimeHHMM: simState.formattedTime,
      isConnected: this.liveDisplayContext.isConnected,
      force,
    });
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
    const tierRatio = Math.min(window.devicePixelRatio, QUALITY_TIER_CONFIGS[tier].maxPixelRatio);
    return this.isSoftwareRenderer ? Math.min(tierRatio, 0.5) : tierRatio;
  }

  private effectiveShadowMapSize(tier: QualityTier): number {
    return this.isSoftwareRenderer ? 512 : QUALITY_TIER_CONFIGS[tier].shadowMapSize;
  }

  public setQualityTier(tier: QualityTier): void {
    const normalized = normalizeQualityTier(tier);
    this.qualityTier = normalized;
    saveQualityTier(normalized);
    const effectiveTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalized;
    const cfg = QUALITY_TIER_CONFIGS[effectiveTier];
    const targetShadowSize = this.effectiveShadowMapSize(effectiveTier);
    this.renderer.setPixelRatio(this.effectivePixelRatio(effectiveTier));
    this.renderer.setSize(Math.max(1, this.container.clientWidth), Math.max(1, this.container.clientHeight));
    this.renderer.shadowMap.enabled = !this.isSoftwareRenderer && cfg.shadowsEnabled;
    if (this.sunLight) {
      this.sunLight.castShadow = !this.isSoftwareRenderer && cfg.shadowsEnabled;
      if (this.sunLight.shadow.mapSize.x !== targetShadowSize) {
        this.sunLight.shadow.mapSize.set(targetShadowSize, targetShadowSize);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.postfx.setBloomEnabled(!this.isSoftwareRenderer && cfg.bloomEnabled);
    this.postfx.setBloomParams(cfg.bloomStrength);
    this.atmosphericSky?.setCloudsEnabled(cfg.cloudsEnabled);
    this.campus?.setQualityTier(effectiveTier);
    glassLibrary.applyQualityTier(effectiveTier);
    this.invalidateRender(3);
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
    this.renderer.toneMappingExposure = env.exposure;
    this.scene.environmentIntensity = this.isSoftwareRenderer ? 0 : env.envIntensity;
    this.postfx.setBloomParams(env.bloomStrength);
    this.atmosphericSky?.update(env, elapsedSeconds);
    this.campus?.updateAtmosphere(env);
    this.glassArchitecture?.update(env.nightFactor);
    if (forceShadowRefresh) {
      this.lightingZones?.update(
        1.2,
        env.nightFactor,
        minutesOfDay,
        this.placedItems,
        (x, z) => this.resolveRoomZoneAt(x, z),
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
      if (this.isCeoFirstPerson) return;
      if (this.selectedItemType && this.ghostItem) {
        e.preventDefault();
        this.rotateGhost((e.deltaY > 0 ? -1 : 1) * ROT_FINE);
      } else if (this.customizing && this.selectedId && !this.selectedItemType) {
        // Selected item in Customize Mode: wheel = fine rotation. Camera zoom is
        // disabled for the selection (see setSelected) so the two never fight.
        e.preventDefault();
        this.rotateSelected((e.deltaY > 0 ? -1 : 1) * ROT_FINE);
      }
    };

    this.onKeyDown = (e) => {
      if (this.isCeoFirstPerson) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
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
    if (this.activeCameraTween !== null) {
      cancelAnimationFrame(this.activeCameraTween);
      this.activeCameraTween = null;
    }
    this.controls.enabled = true;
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
    this.activeCamera = this.camera;
    this.controls.object = this.camera;
    this.applyOrbitLimits();
    this.controls.minDistance = minDist;
    this.postfx.setCamera(this.camera);

    const start = {
      pos: this.camera.position.clone(),
      target: this.controls.target.clone(),
      fov: this.camera.fov,
    };
    const startTime = performance.now();
    const duration = 760;

    const step = () => {
      const t = Math.min(1, (performance.now() - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(start.pos, pos, eased);
      this.controls.target.lerpVectors(start.target, lookAt, eased);
      this.camera.fov = start.fov + (fov - start.fov) * eased;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      this.invalidateRender(2);
      if (t < 1) {
        this.activeCameraTween = requestAnimationFrame(step);
      } else {
        this.activeCameraTween = null;
        this.invalidateRender(4);
      }
    };
    this.invalidateRender(3);
    this.activeCameraTween = requestAnimationFrame(step);
  }

  public setView(view: 'office' | 'ceo' | 'command' | 'knowledge' | 'top') {
    if (this.isCeoFirstPerson) this.exitCeoView();
    this.view = view;
    this.lastInteraction = performance.now();
    this.controls.autoRotate = false;
    this.cancelCameraTween();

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
      this.orthoCamera.zoom = THREE.MathUtils.clamp(this.orthoCamera.zoom / factor, 0.55, 3.0);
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
  public toggleFireEgress(show: boolean) {
    this.invalidateRender(3);
    if (show) {
      if (this.egressGroup) return;
      this.egressGroup = new THREE.Group(); this.egressArrows = [];
      const curve = new THREE.CatmullRomCurve3(EGRESS_POINTS.map(V));
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.06, 8, false), new THREE.MeshBasicMaterial({ color: this.brandColor, transparent: true, opacity: 0.35 }));
      tube.userData.egressPath = true; this.egressGroup.add(tube);
      for (let i = 0; i < 6; i++) {
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.32, 8), new THREE.MeshBasicMaterial({ color: this.brandColor }));
        arrow.userData.phase = i / 6; arrow.userData.curve = curve;
        this.egressGroup.add(arrow); this.egressArrows.push(arrow);
      }
      this.scene.add(this.egressGroup);
    } else {
      if (this.egressGroup) {
        this.disposeObject(this.egressGroup, true);
        this.scene.remove(this.egressGroup);
        this.egressGroup = null; this.egressArrows = [];
      }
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

  private animate = () => {
    this.animFrameId = 0;
    if (this.disposed || this.tabHidden) return;
    const frameStart = performance.now();
    const now = frameStart;
    const dt = Math.min(Math.max((now - this.lastFrameTime) * 0.001, 0.001), 0.10);
    this.lastFrameTime = now;
    const t = now * 0.001;

    if (this.dirtyFramesRemaining > 0) this.dirtyFramesRemaining--;

    const agentsMoving = this.agentController.hasActiveAnimation();
    const cameraMoving =
      this.orbitInteracting || this.activeCameraTween !== null || this.isCeoFirstPerson;

    if (this.renderingPaused) {
      if (agentsMoving) {
        const simState = simulationTime.step(dt);
        const envState = evaluateEnvironmentAtTime(simState.minutesOfDay);
        this.applyEnvironmentState(envState, simState.minutesOfDay, t);
        doorRegistry.step(dt);
        this.agentController.update(dt, t, this.callbacks);
        if (!this.disposed && !this.tabHidden) {
          this.animFrameId = requestAnimationFrame(this.animate);
        }
      }
      return;
    }

    const simState = simulationTime.step(dt);
    const envState = evaluateEnvironmentAtTime(simState.minutesOfDay);
    this.applyEnvironmentState(envState, simState.minutesOfDay, t);
    this.lightingZones?.update(
      dt,
      envState.nightFactor,
      simState.minutesOfDay,
      this.placedItems,
      (x, z) => this.resolveRoomZoneAt(x, z),
      this.workstationRegistry?.getAllWorkstations() ?? [],
    );

    if (agentsMoving || this.dirtyFramesRemaining > 0) {
      this.campus?.update?.(t, dt);
    }
    doorRegistry.step(dt);
    this.doorManager?.update(dt);

    if (this.egressArrows.length > 0) {
      this.egressArrows.forEach(arrow => {
        const mat = arrow.material as THREE.MeshBasicMaterial;
        arrow.userData.phase = (arrow.userData.phase + dt * 0.35) % 1;
        const pos = arrow.userData.curve.getPoint(arrow.userData.phase);
        const tangent = arrow.userData.curve.getTangent(arrow.userData.phase).normalize();
        arrow.position.copy(pos); arrow.position.y = WORLD.floorY + 0.1;
        arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
        mat.opacity = 0.4 + Math.sin(arrow.userData.phase * Math.PI) * 0.6;
        mat.transparent = true;
      });
    }

    if (this.selectionRing.visible) {
      const s = 1 + Math.sin(now * 0.006) * 0.04;
      this.selectionRing.scale.set(s, s, 1);
    }

    if (this.screenManager.hudMesh) {
      this.screenManager.hudMesh.lookAt(this.activeCamera.position);
      this.screenManager.hudMesh.position.y = this.screenManager.hudBaseY + Math.sin(t * 1.5) * 0.1;
    }

    this.agentController.update(dt, t, this.callbacks);
    if (agentsMoving || cameraMoving || this.dirtyFramesRemaining > 0) {
      this.officePets?.update(dt, t);
    }
    this.ceoController?.update(dt);
    if (this.isCeoFirstPerson && now - this.lastCeoEmitTime >= 120) {
      this.lastCeoEmitTime = now;
      this.emitCeoPoseSnapshot(false);
    }

    const audioBytes = this.simAudioOverride ?? this.voiceAudioProvider?.() ?? null;
    const activeTasks = this.liveDisplayContext.tasks.filter(tsk => tsk.status === 'running').length;
    const workingAgents = this.placedItems.filter(i => i.status === 'working' || i.status === 'celebrate').length;
    const activityLevel = Math.min(1, activeTasks * 0.55 + workingAgents * 0.2);

    if (this.neuralBrain) {
      const env = this.neuralBrain.update(t, dt, audioBytes, activityLevel);
      if (this.brainLight) {
        this.brainLight.intensity = 1.15 + Math.sin(t * 2) * 0.22 + activityLevel * 0.35 + env.amplitude * 1.1;
      }
    } else if (this.brainLight) {
      this.brainLight.intensity = 1.15 + Math.sin(t * 2) * 0.25;
    }

    if (!this.isCeoFirstPerson) {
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
    if (this.roomLabelsGroup) updateBannerPlacement(this.roomLabelsGroup, this.activeCamera, WORLD.floorY);

    let softwareDidRender = false;
    if (!this.contextLost) {
      const shouldRender =
        !this.isSoftwareRenderer ||
        this.softwareRenderDirty ||
        cameraMoving ||
        agentsMoving ||
        now - this.lastSoftwareRenderAt >= 5000;
      if (shouldRender) {
        this.updateSmartDisplays(false);
        if (this.isSoftwareRenderer) {
          this.renderer.render(this.scene, this.activeCamera);
          this.softwareRenderDirty = false;
          this.lastSoftwareRenderAt = performance.now();
          softwareDidRender = true;
        } else {
          if (now - this.lastShadowUpdate > 240 && agentsMoving) {
            this.renderer.shadowMap.needsUpdate = true;
            this.lastShadowUpdate = now;
          }
          this.postfx.render();
        }
      }
    }

    // Re-check whether continuous rendering is still needed; otherwise sleep completely (0% idle GPU)
    const continueLoop =
      this.dirtyFramesRemaining > 0 ||
      this.orbitInteracting ||
      this.activeCameraTween !== null ||
      this.isCeoFirstPerson ||
      this.draggingId !== null ||
      this.selectedItemType !== null ||
      this.egressArrows.length > 0 ||
      this.agentController.hasActiveAnimation() ||
      Boolean(this.simAudioOverride) ||
      Boolean(this.idleSpinEnabled && this.controls.autoRotate);

    if (!this.disposed && !this.tabHidden && continueLoop) {
      const elapsedMs = performance.now() - frameStart;
      if (this.isSoftwareRenderer && softwareDidRender) {
        this.animFrameId = requestAnimationFrame(() => {
          this.lastSoftwareRenderAt = performance.now();
          if (this.disposed || this.tabHidden) { this.animFrameId = 0; return; }
          const breatherMs = this.softwareRenderDirty || cameraMoving ? 320 : 450;
          this.frameYieldTimer = window.setTimeout(() => {
            this.frameYieldTimer = null;
            this.scheduleAnimateFrame();
          }, breatherMs);
        });
      } else if (this.isSoftwareRenderer || elapsedMs > 50) {
        const yieldMs = this.isSoftwareRenderer
          ? 250
          : Math.max(32, Math.min(250, Math.round(elapsedMs * 0.6)));
        this.frameYieldTimer = window.setTimeout(() => {
          this.frameYieldTimer = null;
          this.scheduleAnimateFrame();
        }, yieldMs);
      } else {
        this.animFrameId = requestAnimationFrame(this.animate);
      }
    }
  };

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
  }

  public dispose() {
    this.disposed = true;
    this.cancelCameraTween();
    cancelAnimationFrame(this.animFrameId);
    this.animFrameId = 0;
    if (this.idleHeartbeatTimer !== null) {
      window.clearInterval(this.idleHeartbeatTimer);
      this.idleHeartbeatTimer = null;
    }
    if (this.frameYieldTimer !== null) {
      window.clearTimeout(this.frameYieldTimer);
      this.frameYieldTimer = null;
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.staticBatcher.dispose();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('wheel', this.onWheel);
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
    this.postfx.dispose(); // Phase 13 H1 — release composer render targets
    if (this.lightingZones) { this.lightingZones.dispose(); this.lightingZones = undefined; }
    if (this.atmosphericSky) { this.atmosphericSky.dispose(); this.atmosphericSky = undefined; }
    if (this.campus) { this.campus.dispose(); this.campus = null; } // campus owns its subtree — out before the generic traverse
    const sharedMats = new Set<THREE.Material>(Object.values(AtelierWarmMaterials));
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
}
```

#### `client/atelier-planner/src/features/canvas/engine/StaticBatcher.ts` (`L1-L131` of `131`)
- **Status:** UNTRACKED in working tree (absent in `HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `1e5852a7309fa931abd7ce550d85b0dfc0908d20dbfd477b2b4fe5d8dc43413d` · **LF SHA-256:** `1e5852a7309fa931abd7ce550d85b0dfc0908d20dbfd477b2b4fe5d8dc43413d`

```ts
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
```

#### `client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts` (`L1-L1908` of `1908`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `729b1ef6828849a826985c50177b1aa56d451ad38420ff214a4af5096c2be944` · **LF SHA-256:** `c0aab43d6edd8aa3be69fd50c9b8a0cfba8936eb949cf0942f9f8615d0c10117`

```ts
import * as THREE from 'three';
import { AUTHORITATIVE_DOORS, doorRegistry } from '../../simulation/doorGraph';
import type { CarveVolume3D, DoorSpec } from '../../simulation/types';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import { glassLibrary } from '../materials/GlassPresets';
import { getPBRTextures } from './PBRTextures';
import { BRAIN_ANCHOR } from './SpatialConfig';
import {
  addAnnularFloorSeal,
  addBaseboardRunSeal,
  addFloorSlabSeal,
  addFoundationSkirtSeal,
  addPolygonFloorSlabSeal,
  addGlassFrameJunctionSeal,
  addPillarBasePlinthSeal,
  addWallSectionWithWainscotSeal,
  getArchitecturalSealMaterials,
} from './ArchitecturalSeals';

interface PolyVertex {
  pos: [number, number, number];
  norm?: [number, number, number];
  uv?: [number, number];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVertex(a: PolyVertex, b: PolyVertex, t: number): PolyVertex {
  const out: PolyVertex = {
    pos: [lerp(a.pos[0], b.pos[0], t), lerp(a.pos[1], b.pos[1], t), lerp(a.pos[2], b.pos[2], t)],
  };
  if (a.norm && b.norm) {
    const nx = lerp(a.norm[0], b.norm[0], t);
    const ny = lerp(a.norm[1], b.norm[1], t);
    const nz = lerp(a.norm[2], b.norm[2], t);
    const len = Math.hypot(nx, ny, nz) || 1;
    out.norm = [nx / len, ny / len, nz / len];
  }
  if (a.uv && b.uv) {
    out.uv = [lerp(a.uv[0], b.uv[0], t), lerp(a.uv[1], b.uv[1], t)];
  }
  return out;
}

/**
 * Split a convex polygon across plane `coord[axis] = val`.
 * Returns `[belowOrEqual, aboveOrEqual]`.
 */
function splitPolygonByPlane(
  poly: PolyVertex[],
  axis: 0 | 1 | 2,
  val: number,
): [PolyVertex[], PolyVertex[]] {
  if (poly.length < 3) return [[], []];
  const below: PolyVertex[] = [];
  const above: PolyVertex[] = [];
  const EPS = 1e-5;

  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const nxt = poly[(i + 1) % poly.length];
    const dc = cur.pos[axis] - val;
    const dn = nxt.pos[axis] - val;
    const curInBelow = dc <= EPS;
    const curInAbove = dc >= -EPS;
    const nxtInBelow = dn <= EPS;
    const nxtInAbove = dn >= -EPS;

    if (curInBelow) below.push(cur);
    if (curInAbove) above.push(cur);

    if ((dc < -EPS && dn > EPS) || (dc > EPS && dn < -EPS)) {
      const t = (val - cur.pos[axis]) / (nxt.pos[axis] - cur.pos[axis]);
      const mid = lerpVertex(cur, nxt, t);
      below.push(mid);
      above.push(mid);
    } else if (Math.abs(dc) <= EPS && !nxtInBelow) {
      // boundary stays valid
    } else if (Math.abs(dc) <= EPS && !nxtInAbove) {
      // boundary stays valid
    }
  }

  return [below.length >= 3 ? below : [], above.length >= 3 ? above : []];
}

/**
 * Subtract an axis-aligned world-space box from a convex polygon,
 * returning 0..N kept convex polygons completely outside `box`.
 */
function subtractBoxFromPolygon(poly: PolyVertex[], box: CarveVolume3D): PolyVertex[][] {
  // Quick AABB reject
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of poly) {
    minX = Math.min(minX, v.pos[0]);
    maxX = Math.max(maxX, v.pos[0]);
    minY = Math.min(minY, v.pos[1]);
    maxY = Math.max(maxY, v.pos[1]);
    minZ = Math.min(minZ, v.pos[2]);
    maxZ = Math.max(maxZ, v.pos[2]);
  }
  if (
    maxX <= box.minX ||
    minX >= box.maxX ||
    maxY <= box.minYRel ||
    minY >= box.maxYRel ||
    maxZ <= box.minZ ||
    minZ >= box.maxZ
  ) {
    return [poly];
  }

  const kept: PolyVertex[][] = [];
  let rem: PolyVertex[] = poly;

  const cut = (axis: 0 | 1 | 2, bound: number, keepSide: 'below' | 'above') => {
    if (rem.length < 3) return;
    const [b, a] = splitPolygonByPlane(rem, axis, bound);
    if (keepSide === 'below') {
      if (b.length >= 3) kept.push(b);
      rem = a;
    } else {
      if (a.length >= 3) kept.push(a);
      rem = b;
    }
  };

  cut(0, box.minX, 'below');
  cut(0, box.maxX, 'above');
  cut(1, box.minYRel, 'below');
  cut(1, box.maxYRel, 'above');
  cut(2, box.minZ, 'below');
  cut(2, box.maxZ, 'above');
  // Whatever remains in `rem` is strictly inside `box` -> discarded cleanly.
  return kept;
}

function carveMeshGeometry(
  mesh: THREE.Mesh,
  worldCarveBoxes: CarveVolume3D[],
): number {
  const geom = mesh.geometry as THREE.BufferGeometry;
  const posAttr = geom.getAttribute('position');
  if (!posAttr || worldCarveBoxes.length === 0) return 0;

  mesh.updateWorldMatrix(true, false);
  const mw = mesh.matrixWorld;
  const me = mw.elements;
  const affine = me[3] === 0 && me[7] === 0 && me[11] === 0 && me[15] === 1;
  const mwInv = mw.clone().invert();
  const normMatWorld = new THREE.Matrix3().getNormalMatrix(mw);
  const normMatLocal = new THREE.Matrix3().getNormalMatrix(mwInv);

  const normAttr = geom.getAttribute('normal');
  const uvAttr = geom.getAttribute('uv');
  const idx = geom.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount === 0) return 0;

  let unionMinX = Infinity, unionMaxX = -Infinity;
  let unionMinY = Infinity, unionMaxY = -Infinity;
  let unionMinZ = Infinity, unionMaxZ = -Infinity;
  for (const box of worldCarveBoxes) {
    if (box.minX < unionMinX) unionMinX = box.minX;
    if (box.maxX > unionMaxX) unionMaxX = box.maxX;
    if (box.minYRel < unionMinY) unionMinY = box.minYRel;
    if (box.maxYRel > unionMaxY) unionMaxY = box.maxYRel;
    if (box.minZ < unionMinZ) unionMinZ = box.minZ;
    if (box.maxZ > unionMaxZ) unionMaxZ = box.maxZ;
  }

  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  // Keep untouched triangles indexed instead of de-indexing the entire mesh (~1.88M tris).
  const keptIndices = new Uint32Array(triCount * 3);
  let keptCount = 0;

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  let carvedCount = 0;

  const readVertWorld = (vi: number): PolyVertex => {
    vTmp.set(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi)).applyMatrix4(mw);
    const pv: PolyVertex = { pos: [vTmp.x, vTmp.y, vTmp.z] };
    if (normAttr) {
      nTmp.set(normAttr.getX(vi), normAttr.getY(vi), normAttr.getZ(vi)).applyMatrix3(normMatWorld).normalize();
      pv.norm = [nTmp.x, nTmp.y, nTmp.z];
    }
    if (uvAttr) {
      pv.uv = [uvAttr.getX(vi), uvAttr.getY(vi)];
    }
    return pv;
  };

  const emitVertexLocal = (pv: PolyVertex) => {
    vTmp.set(pv.pos[0], pv.pos[1], pv.pos[2]).applyMatrix4(mwInv);
    outPos.push(vTmp.x, vTmp.y, vTmp.z);
    if (normAttr) {
      if (pv.norm) {
        nTmp.set(pv.norm[0], pv.norm[1], pv.norm[2]).applyMatrix3(normMatLocal).normalize();
        outNorm.push(nTmp.x, nTmp.y, nTmp.z);
      } else {
        outNorm.push(0, 1, 0);
      }
    }
    if (uvAttr) {
      outUv.push(pv.uv?.[0] ?? 0, pv.uv?.[1] ?? 0);
    }
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    let ax: number, ay: number, az: number;
    let bx: number, by: number, bz: number;
    let cx: number, cy: number, cz: number;

    if (affine) {
      const x0 = posAttr.getX(i0), y0 = posAttr.getY(i0), z0 = posAttr.getZ(i0);
      const x1 = posAttr.getX(i1), y1 = posAttr.getY(i1), z1 = posAttr.getZ(i1);
      const x2 = posAttr.getX(i2), y2 = posAttr.getY(i2), z2 = posAttr.getZ(i2);
      ax = me[0] * x0 + me[4] * y0 + me[8] * z0 + me[12];
      ay = me[1] * x0 + me[5] * y0 + me[9] * z0 + me[13];
      az = me[2] * x0 + me[6] * y0 + me[10] * z0 + me[14];
      bx = me[0] * x1 + me[4] * y1 + me[8] * z1 + me[12];
      by = me[1] * x1 + me[5] * y1 + me[9] * z1 + me[13];
      bz = me[2] * x1 + me[6] * y1 + me[10] * z1 + me[14];
      cx = me[0] * x2 + me[4] * y2 + me[8] * z2 + me[12];
      cy = me[1] * x2 + me[5] * y2 + me[9] * z2 + me[13];
      cz = me[2] * x2 + me[6] * y2 + me[10] * z2 + me[14];
    } else {
      vTmp.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)).applyMatrix4(mw);
      ax = vTmp.x; ay = vTmp.y; az = vTmp.z;
      vTmp.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1)).applyMatrix4(mw);
      bx = vTmp.x; by = vTmp.y; bz = vTmp.z;
      vTmp.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2)).applyMatrix4(mw);
      cx = vTmp.x; cy = vTmp.y; cz = vTmp.z;
    }

    const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    const minY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    const maxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
    const minZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    const maxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);

    let overlapsAny = false;
    if (
      maxX > unionMinX && minX < unionMaxX &&
      maxY > unionMinY && minY < unionMaxY &&
      maxZ > unionMinZ && minZ < unionMaxZ
    ) {
      for (let bIdx = 0; bIdx < worldCarveBoxes.length; bIdx++) {
        const box = worldCarveBoxes[bIdx];
        if (
          maxX > box.minX && minX < box.maxX &&
          maxY > box.minYRel && minY < box.maxYRel &&
          maxZ > box.minZ && minZ < box.maxZ
        ) {
          overlapsAny = true;
          break;
        }
      }
    }

    if (!overlapsAny) {
      keptIndices[keptCount++] = i0;
      keptIndices[keptCount++] = i1;
      keptIndices[keptCount++] = i2;
      continue;
    }

    let polys: PolyVertex[][] = [[readVertWorld(i0), readVertWorld(i1), readVertWorld(i2)]];

    for (const box of worldCarveBoxes) {
      const nextPolys: PolyVertex[][] = [];
      let changed = false;
      for (const p of polys) {
        const res = subtractBoxFromPolygon(p, box);
        if (res.length !== 1 || res[0] !== p) changed = true;
        nextPolys.push(...res);
      }
      if (changed) carvedCount++;
      polys = nextPolys;
      if (polys.length === 0) break;
    }

    for (const poly of polys) {
      for (let k = 1; k + 1 < poly.length; k++) {
        emitVertexLocal(poly[0]);
        emitVertexLocal(poly[k]);
        emitVertexLocal(poly[k + 1]);
      }
    }
  }

  if (carvedCount === 0 && keptCount === triCount * 3) {
    return 0;
  }

  const origVertCount = posAttr.count;
  const extraVertCount = Math.floor(outPos.length / 3);
  const totalVertCount = origVertCount + extraVertCount;

  const finalPos = new Float32Array(totalVertCount * 3);
  for (let i = 0; i < origVertCount; i++) {
    const o = i * 3;
    finalPos[o] = posAttr.getX(i);
    finalPos[o + 1] = posAttr.getY(i);
    finalPos[o + 2] = posAttr.getZ(i);
  }
  finalPos.set(outPos, origVertCount * 3);

  const nextGeom = new THREE.BufferGeometry();
  nextGeom.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));

  if (normAttr && outNorm.length === outPos.length) {
    const finalNorm = new Float32Array(totalVertCount * 3);
    for (let i = 0; i < origVertCount; i++) {
      const o = i * 3;
      finalNorm[o] = normAttr.getX(i);
      finalNorm[o + 1] = normAttr.getY(i);
      finalNorm[o + 2] = normAttr.getZ(i);
    }
    finalNorm.set(outNorm, origVertCount * 3);
    nextGeom.setAttribute('normal', new THREE.BufferAttribute(finalNorm, 3));
  } else {
    nextGeom.computeVertexNormals();
  }

  if (uvAttr) {
    const finalUv = new Float32Array(totalVertCount * 2);
    for (let i = 0; i < origVertCount; i++) {
      const o = i * 2;
      finalUv[o] = uvAttr.getX(i);
      finalUv[o + 1] = uvAttr.getY(i);
    }
    if (outUv.length === extraVertCount * 2) {
      finalUv.set(outUv, origVertCount * 2);
    }
    nextGeom.setAttribute('uv', new THREE.BufferAttribute(finalUv, 2));
  }

  const totalIdxCount = keptCount + extraVertCount;
  const finalIdx = totalVertCount <= 65535
    ? new Uint16Array(totalIdxCount)
    : new Uint32Array(totalIdxCount);
  finalIdx.set(keptIndices.subarray(0, keptCount), 0);
  for (let i = 0; i < extraVertCount; i++) {
    finalIdx[keptCount + i] = origVertCount + i;
  }
  nextGeom.setIndex(new THREE.BufferAttribute(finalIdx, 1));
  nextGeom.computeBoundingBox();
  nextGeom.computeBoundingSphere();

  geom.dispose();
  mesh.geometry = nextGeom;
  return carvedCount;
}

/**
 * Carve architectural doorway openings, internal open archways, and remove unwanted
 * curved/raised floor steps in agent-build-v1.glb prior to material theming, then
 * slice post-carved chest-height wall geometry into UnifiedNavGrid.
 */
export function carveDoorwaysAndBakeWalls(
  buildingGroup: THREE.Object3D,
  floorY: number,
  doors: readonly DoorSpec[] = AUTHORITATIVE_DOORS,
): { carvedTriangles: number; wallSegments: number } {
  const worldCarveBoxes: CarveVolume3D[] = [];
  for (const d of doors) {
    if (d.pos3D.mode === 'carved_door' && d.pos3D.carveBoxes) {
      for (const b of d.pos3D.carveBoxes) {
        worldCarveBoxes.push({
          minX: b.minX,
          maxX: b.maxX,
          minZ: b.minZ,
          maxZ: b.maxZ,
          minYRel: floorY + b.minYRel,
          maxYRel: floorY + b.maxYRel,
        });
      }
    }
  }

  // Unobstructed internal wing archways in NE (AI Club) & SE (Knowledge Hub) across X=11.0 divider
  // SE archway shifted toward -Z (right of 13 ARCHIVE UNITS display) cleanly away from the wall screen
  worldCarveBoxes.push(
    { minX: 10.3, maxX: 11.75, minZ: -13.1, maxZ: -10.9, minYRel: floorY + 0.04, maxYRel: floorY + 2.38 },
    { minX: 10.3, maxX: 11.75, minZ: 8.30, maxZ: 10.50, minYRel: floorY + 0.04, maxYRel: floorY + 2.38 },
  );

  // Carve protruding 0.34m threshold floor curbs beneath Central Spine glass corridor openings & Spine East bevel tabs
  worldCarveBoxes.push(
    { minX: -3.28, maxX: -2.54, minZ: 10.26, maxZ: 12.54, minYRel: floorY + 0.03, maxYRel: floorY + 0.45 },
    { minX: -3.28, maxX: -2.54, minZ: -13.26, maxZ: -10.98, minYRel: floorY + 0.03, maxYRel: floorY + 0.45 },
    { minX: 1.08, maxX: 1.56, minZ: 4.12, maxZ: 4.35, minYRel: floorY + 0.03, maxYRel: floorY + 0.45 },
  );

  // Carve raised 0.34m floor steps & irregular chamfered corridor walls at North/South ends of Central Spine
  // prior to reconstructing crisp 90-degree rectangular corridor ends in DoorMeshManager.
  worldCarveBoxes.push(
    { minX: -2.84, maxX: 1.24, minZ: 15.72, maxZ: 17.45, minYRel: floorY + 0.03, maxYRel: floorY + 3.85 },
    { minX: -2.84, maxX: 1.24, minZ: -18.05, maxZ: -15.72, minYRel: floorY + 0.03, maxYRel: floorY + 3.85 },
  );

  // Completely remove unwanted curved raised floor steps & mound inside Reception while preserving
  // the outer chamfered walnut/sandstone flank wall bases above floor lip so zero walls undercut.
  worldCarveBoxes.push(
    { minX: 16.55, maxX: 22.45, minZ: -4.22, maxZ: 4.22, minYRel: floorY - 0.05, maxYRel: floorY + 4.8 },
    { minX: 20.55, maxX: 22.45, minZ: -5.45, maxZ: -4.22, minYRel: floorY - 0.05, maxYRel: floorY + 0.22 },
    { minX: 20.55, maxX: 22.45, minZ: 4.22, maxZ: 5.45, minYRel: floorY - 0.05, maxYRel: floorY + 0.22 },
  );

  buildingGroup.updateMatrixWorld(true);
  let carvedTriangles = 0;

  buildingGroup.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      if (mesh.userData.isArchitecturalAddition) return;
      carvedTriangles += carveMeshGeometry(mesh, worldCarveBoxes);
    }
  });

  // Bake low-to-chest wall segments into UnifiedNavGrid from post-carved GLB geometry
  const segments: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
  const sliceYs = [floorY + 0.42, floorY + 0.92, floorY + 1.38];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  buildingGroup.updateMatrixWorld(true);
  buildingGroup.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    if (mesh.userData.isArchitecturalAddition) return;
    const geom = mesh.geometry as THREE.BufferGeometry;
    const posAttr = geom.getAttribute('position');
    if (!posAttr) return;
    const idx = geom.getIndex();
    const mw = mesh.matrixWorld;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)).applyMatrix4(mw);
      b.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1)).applyMatrix4(mw);
      c.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2)).applyMatrix4(mw);

      const minY = Math.min(a.y, b.y, c.y);
      const maxY = Math.max(a.y, b.y, c.y);
      const verts = [a, b, c];

      for (const sliceY of sliceYs) {
        if (minY > sliceY || maxY < sliceY) continue;
        const pts: [number, number][] = [];
        for (let e = 0; e < 3; e++) {
          const p0 = verts[e];
          const p1 = verts[(e + 1) % 3];
          if ((p0.y <= sliceY && p1.y >= sliceY) || (p1.y <= sliceY && p0.y >= sliceY)) {
            const dy = p1.y - p0.y;
            if (Math.abs(dy) > 1e-5) {
              const frac = (sliceY - p0.y) / dy;
              pts.push([lerp(p0.x, p1.x, frac), lerp(p0.z, p1.z, frac)]);
            }
          }
        }
        if (pts.length >= 2) {
          segments.push({ ax: pts[0][0], az: pts[0][1], bx: pts[1][0], bz: pts[1][1] });
        }
      }
    }
  });

  // Include full-span fixed glazed partition sidelights flanking Home Workspace (SW) & Showcase (NW) glass doors
  // so both physical glazing and nav wall segments seal wall-to-wall with zero gaps.
  segments.push(
    { ax: -9.65, az: 6.35, bx: -9.65, bz: 10.47 },
    { ax: -9.65, az: 12.33, bx: -9.65, bz: 17.05 },
    { ax: -9.65, az: -17.75, bx: -9.65, bz: -12.93 },
    { ax: -9.65, az: -11.07, bx: -9.65, bz: -7.15 },
  );

  unifiedNav3D.bakeWallMaskFromSegments(segments);
  return { carvedTriangles, wallSegments: segments.length };
}

function applyWorldPlanarBoxUVs(
  geom: THREE.BoxGeometry,
  originX: number,
  originY: number,
  originZ: number,
  scale: number,
): void {
  const pos = geom.getAttribute('position');
  const norm = geom.getAttribute('normal');
  const uv = geom.getAttribute('uv');
  if (!pos || !norm || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + originX;
    const wy = pos.getY(i) + originY;
    const wz = pos.getZ(i) + originZ;
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    if (ay >= ax && ay >= az) {
      uv.setXY(i, wx * scale, wz * scale);
    } else if (ax >= az) {
      uv.setXY(i, wz * scale, wy * scale);
    } else {
      uv.setXY(i, wx * scale, wy * scale);
    }
  }
  uv.needsUpdate = true;
}

interface DoorVisualHandle {
  doorId: string;
  group: THREE.Group;
  pivots: Array<{ pivot: THREE.Group; openAngleRad: number; currentAngleRad: number }>;
  hitBox: THREE.Mesh;
}

/**
 * Constructs:
 *   1) Clean, planar stone-tiled Reception floor slab & sandstone East portico piers
 *   2) 4-step Brain Rotunda stone/brass access stairs
 *   3) The 7 physical 3D room doors (1 room = 1 door, initialized CLOSED), driven smoothly
 *      by SharedDoorRegistry state transitions (`CLOSED -> OPENING -> OPEN -> CLOSING`).
 */
export class DoorMeshManager {
  readonly group = new THREE.Group();
  private readonly floorY: number;
  private handles = new Map<string, DoorVisualHandle>();
  private unsubscribe: (() => void) | null = null;

  constructor(floorY: number) {
    this.floorY = floorY;
    this.group.name = 'AtelierArchitecturalDoors';
    this.buildAll();
    this.unsubscribe = doorRegistry.subscribe((doorId, isOpen) => {
      this.onDoorStateChanged(doorId, isOpen);
    });
  }

  private buildAll(): void {
    const pbr = getPBRTextures();
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xe6dac4,
      roughness: 0.78,
      metalness: 0.04,
    });
    const timberFrameMat = new THREE.MeshStandardMaterial({
      color: 0x5c3d28,
      roughness: 0.52,
      metalness: 0.12,
    });
    const doorLeafMat = new THREE.MeshStandardMaterial({
      color: 0x734b30,
      roughness: 0.44,
      metalness: 0.14,
    });
    const glassPanelMat = new THREE.MeshStandardMaterial({
      color: 0xaad4ec,
      transparent: true,
      opacity: 0.38,
      roughness: 0.18,
      metalness: 0.25,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4a449,
      roughness: 0.28,
      metalness: 0.82,
    });
    const thresholdMat = new THREE.MeshStandardMaterial({
      color: 0xc2b29b,
      roughness: 0.65,
      metalness: 0.15,
    });

    // ── Reconstructed Planar Reception Floor & Portico Wing Piers ──
    const recFloorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.stonePath.map,
      normalMap: pbr.stonePath.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.stonePath.roughnessMap,
      roughness: 0.72,
      metalness: 0.02,
      envMapIntensity: 0.28,
    });
    const sandstoneMat = new THREE.MeshStandardMaterial({
      color: 0xfff3e4,
      map: pbr.sandstone.map,
      normalMap: pbr.sandstone.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.sandstone.roughnessMap,
      roughness: 0.88,
      envMapIntensity: 0.25,
    });
    const walnutWainscotMat = new THREE.MeshStandardMaterial({
      color: 0xdfc4ae,
      map: pbr.walnut.map,
      normalMap: pbr.walnut.normalMap,
      roughness: 0.68,
      envMapIntensity: 0.26,
    });
    const copingCapMat = new THREE.MeshStandardMaterial({
      color: 0xfff7ea,
      map: pbr.coping.map,
      normalMap: pbr.coping.normalMap,
      roughness: 0.80,
      envMapIntensity: 0.28,
    });
    const oakFloorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.oak.map,
      normalMap: pbr.oak.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbr.oak.roughnessMap,
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.30,
    });

    const archGroup = new THREE.Group();
    archGroup.userData.isArchitecturalAddition = true;
    archGroup.name = 'AtelierPlanarReceptionArchitecture';

    const addMasonrySegment = (
      target: THREE.Group,
      cx: number,
      cz: number,
      w: number,
      d: number,
      hTotal: number,
      wainscotH = 0.72,
    ): void => {
      const capH = 0.14;
      const bodyH = Math.max(0.2, hTotal - wainscotH - capH);
      if (wainscotH > 0.05) {
        const bGeo = new THREE.BoxGeometry(w, wainscotH, d);
        applyWorldPlanarBoxUVs(bGeo, cx, this.floorY + wainscotH * 0.5, cz, 0.17);
        const bMesh = new THREE.Mesh(bGeo, walnutWainscotMat);
        bMesh.position.set(cx, this.floorY + wainscotH * 0.5, cz);
        bMesh.castShadow = true;
        bMesh.receiveShadow = true;
        target.add(bMesh);
      }
      const wGeo = new THREE.BoxGeometry(Math.max(0.08, w - 0.02), bodyH, Math.max(0.08, d - 0.02));
      const bodyY = this.floorY + wainscotH + bodyH * 0.5;
      applyWorldPlanarBoxUVs(wGeo, cx, bodyY, cz, 0.17);
      const wMesh = new THREE.Mesh(wGeo, sandstoneMat);
      wMesh.position.set(cx, bodyY, cz);
      wMesh.castShadow = true;
      wMesh.receiveShadow = true;
      target.add(wMesh);

      const cGeo = new THREE.BoxGeometry(w + 0.08, capH, d + 0.08);
      const capY = this.floorY + hTotal - capH * 0.5;
      applyWorldPlanarBoxUVs(cGeo, cx, capY, cz, 0.22);
      const cMesh = new THREE.Mesh(cGeo, copingCapMat);
      cMesh.position.set(cx, capY, cz);
      cMesh.castShadow = true;
      cMesh.receiveShadow = true;
      target.add(cMesh);
    };

    // Flat planar stone floor slab seamlessly tiling across X=[16.15..22.35], Z=[-5.48..+5.48] at floorY
    const recSlabW = 6.2;
    const recSlabH = 0.42;
    const recSlabD = 10.96;
    const recSlabX = 16.15 + recSlabW / 2;
    const recSlabY = this.floorY - recSlabH / 2;
    const recSlabGeo = new THREE.BoxGeometry(recSlabW, recSlabH, recSlabD);
    applyWorldPlanarBoxUVs(recSlabGeo, recSlabX, recSlabY, 0, 0.30);
    const recFloorMesh = new THREE.Mesh(recSlabGeo, recFloorMat);
    recFloorMesh.name = 'rec_planar_stone_floor';
    recFloorMesh.position.set(recSlabX, recSlabY, 0);
    recFloorMesh.receiveShadow = true;
    archGroup.add(recFloorMesh);

    const sealMats = getArchitecturalSealMaterials();

    // Clean flanking sandstone/walnut East entrance piers framing wide 4.3m open front portico (|Z| in [2.18..4.25])
    // plus sealed outer corner returns (|Z| in [4.25..5.15]) & front apron curbs so zero gaps remain at Reception flanks
    for (const sideZ of [-1, 1] as const) {
      const pz = sideZ * 3.215;
      const pw = 0.64;
      const pd = 2.07;
      const px = 20.55;

      const baseGeo = new THREE.BoxGeometry(pw + 0.02, 0.72, pd + 0.02);
      applyWorldPlanarBoxUVs(baseGeo, px, this.floorY + 0.36, pz, 0.17);
      const baseMesh = new THREE.Mesh(baseGeo, walnutWainscotMat);
      baseMesh.position.set(px, this.floorY + 0.36, pz);
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      archGroup.add(baseMesh);

      const wallGeo = new THREE.BoxGeometry(pw, 2.02, pd);
      applyWorldPlanarBoxUVs(wallGeo, px, this.floorY + 1.73, pz, 0.17);
      const wallMesh = new THREE.Mesh(wallGeo, sandstoneMat);
      wallMesh.position.set(px, this.floorY + 1.73, pz);
      wallMesh.castShadow = true;
      wallMesh.receiveShadow = true;
      archGroup.add(wallMesh);

      const capGeo = new THREE.BoxGeometry(pw + 0.12, 0.16, pd + 0.08);
      applyWorldPlanarBoxUVs(capGeo, px, this.floorY + 2.82, pz, 0.22);
      const capMesh = new THREE.Mesh(capGeo, copingCapMat);
      capMesh.position.set(px, this.floorY + 2.82, pz);
      capMesh.castShadow = true;
      capMesh.receiveShadow = true;
      archGroup.add(capMesh);

      // Portico pier base plinth collar seating pier solidly into stone slab
      addPillarBasePlinthSeal(archGroup, sealMats, {
        id: `rec_portico_pier_${sideZ < 0 ? 'nw' : 'sw'}`,
        floorY: this.floorY,
        cx: px,
        cz: pz,
        width: pw + 0.10,
        depth: pd + 0.10,
        bottomYRel: -0.30,
        topYRel: 0.16,
      });

      // Corner return bridge connecting each Portico Pier (px=20.55, |Z|=4.25) cleanly into the GLB chamfer flank wall
      const rx = 20.42;
      const rz = sideZ * 4.78;
      const rw = 2.68;
      const rd = 1.18;
      const rBaseGeo = new THREE.BoxGeometry(rw, 0.72, rd);
      applyWorldPlanarBoxUVs(rBaseGeo, rx, this.floorY + 0.36, rz, 0.17);
      const rBase = new THREE.Mesh(rBaseGeo, walnutWainscotMat);
      rBase.position.set(rx, this.floorY + 0.36, rz);
      rBase.castShadow = true;
      rBase.receiveShadow = true;
      archGroup.add(rBase);

      const rWallGeo = new THREE.BoxGeometry(rw - 0.04, 2.02, rd - 0.04);
      applyWorldPlanarBoxUVs(rWallGeo, rx, this.floorY + 1.73, rz, 0.17);
      const rWall = new THREE.Mesh(rWallGeo, sandstoneMat);
      rWall.position.set(rx, this.floorY + 1.73, rz);
      rWall.castShadow = true;
      rWall.receiveShadow = true;
      archGroup.add(rWall);

      const rCapGeo = new THREE.BoxGeometry(rw + 0.08, 0.16, rd + 0.08);
      applyWorldPlanarBoxUVs(rCapGeo, rx, this.floorY + 2.82, rz, 0.22);
      const rCap = new THREE.Mesh(rCapGeo, copingCapMat);
      rCap.position.set(rx, this.floorY + 2.82, rz);
      rCap.castShadow = true;
      rCap.receiveShadow = true;
      archGroup.add(rCap);
    }

    // Flush outer Reception terrace perimeter curbs & foundation skirts along East apron & N/S flanks
    for (const sideZ of [-1, 1] as const) {
      const curbGeo = new THREE.BoxGeometry(2.15, 0.42, 1.48);
      applyWorldPlanarBoxUVs(curbGeo, 21.32, this.floorY - 0.21, sideZ * 4.78, 0.28);
      const curbMesh = new THREE.Mesh(curbGeo, recFloorMat);
      curbMesh.position.set(21.32, this.floorY - 0.21, sideZ * 4.78);
      curbMesh.receiveShadow = true;
      archGroup.add(curbMesh);

      // Corner & base seals between Reception West (X=16.39) and Meeting Room N/S walls.
      // NW aligns inside the thicker north GLB pier (Z=-4.98..-2.61), whereas SW stops flush
      // with the Meeting Room south wall & GLB SW pier (Z<=4.23) so South-East Hallway stays unobstructed.
      const isSwCorner = sideZ > 0;
      const seamBaseD = isSwCorner ? 0.84 : 1.58;
      const seamBaseZ = isSwCorner ? 3.81 : sideZ * 4.18;
      const seamBaseGeo = new THREE.BoxGeometry(1.06, 0.88, seamBaseD);
      applyWorldPlanarBoxUVs(seamBaseGeo, 16.40, this.floorY + 0.30, seamBaseZ, 0.17);
      const seamBase = new THREE.Mesh(seamBaseGeo, walnutWainscotMat);
      seamBase.position.set(16.40, this.floorY + 0.30, seamBaseZ);
      seamBase.castShadow = true;
      seamBase.receiveShadow = true;
      archGroup.add(seamBase);

      const seamWallD = isSwCorner ? 0.65 : 1.24;
      const seamWallZ = isSwCorner ? 3.885 : sideZ * 4.18;
      const seamWallGeo = new THREE.BoxGeometry(0.64, 2.02, seamWallD);
      applyWorldPlanarBoxUVs(seamWallGeo, 16.41, this.floorY + 1.73, seamWallZ, 0.17);
      const seamWall = new THREE.Mesh(seamWallGeo, sandstoneMat);
      seamWall.position.set(16.41, this.floorY + 1.73, seamWallZ);
      seamWall.castShadow = true;
      seamWall.receiveShadow = true;
      archGroup.add(seamWall);

      const seamCapD = isSwCorner ? 0.70 : 1.32;
      const seamCapZ = isSwCorner ? 3.87 : sideZ * 4.18;
      const seamCapGeo = new THREE.BoxGeometry(0.72, 0.16, seamCapD);
      applyWorldPlanarBoxUVs(seamCapGeo, 16.41, this.floorY + 2.82, seamCapZ, 0.22);
      const seamCap = new THREE.Mesh(seamCapGeo, copingCapMat);
      seamCap.position.set(16.41, this.floorY + 2.82, seamCapZ);
      seamCap.castShadow = true;
      seamCap.receiveShadow = true;
      archGroup.add(seamCap);

      addFloorSlabSeal(archGroup, sealMats, {
        id: `rec_hall_corner_subfloor_${sideZ < 0 ? 'nw' : 'sw'}`,
        floorY: this.floorY,
        minX: 15.45,
        maxX: 16.65,
        minZ: sideZ < 0 ? -5.65 : 3.70,
        maxZ: sideZ < 0 ? -3.70 : 5.65,
        yTopRel: -0.014,
        thickness: 0.44,
        material: 'stone_tile',
      });
    }

    // Reception terrace foundation skirt down to underlying masonry mass so outer edge never reveals open air underneath
    addFoundationSkirtSeal(archGroup, sealMats, {
      id: 'rec_east_terrace_skirt_north',
      bottomY: this.floorY - 6.6,
      topY: this.floorY - 0.02,
      minX: 21.85,
      maxX: 22.40,
      minZ: -5.50,
      maxZ: -1.85,
      material: 'sandstone',
    });
    addFoundationSkirtSeal(archGroup, sealMats, {
      id: 'rec_east_terrace_skirt_south',
      bottomY: this.floorY - 6.6,
      topY: this.floorY - 0.02,
      minX: 21.85,
      maxX: 22.40,
      minZ: 1.85,
      maxZ: 5.50,
      material: 'sandstone',
    });

    // ── Proportionate Architectural Switchback Entrance Terrace (X=22.15..26.75, Z=-1.90..+9.70) ──
    // Replaces the oversized 18m monolith with an airy open-stringer switchback stair + glass guardrails.
    {
      const deckX0 = 22.15;
      const deckX1 = 24.45;
      const midX0 = 22.25;
      const lowerX0 = 24.60;
      const outerX1 = 26.75;
      const midY = 6.08;
      const groundY = 0.03;

      const treadMat = recFloorMat;
      const columnMat = timberFrameMat;
      const railPostMat = glassLibrary.bronzeFrameMat;
      const railGlassMat = glassLibrary.getMaterial('clear');
      const slabT = 0.28;

      const addGuardSegment = (
        ax: number,
        az: number,
        ay: number,
        bx: number,
        bz: number,
        by: number,
        railH = 0.98,
      ) => {
        const dx = bx - ax;
        const dz = bz - az;
        const dy = by - ay;
        const planLen = Math.hypot(dx, dz);
        if (planLen < 0.2) return;
        const slopeLen = Math.hypot(planLen, dy);
        const angleY = Math.atan2(dx, dz);
        const pitchX = Math.atan2(-dy, planLen);
        const rg = new THREE.Group();
        rg.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
        rg.rotation.y = angleY;
        const postCount = Math.max(2, Math.round(planLen / 1.45) + 1);
        for (let i = 0; i < postCount; i++) {
          const frac = i / (postCount - 1) - 0.5;
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, railH, 0.055), railPostMat);
          post.position.set(0, frac * dy + railH * 0.5, frac * planLen);
          post.castShadow = true;
          rg.add(post);
        }
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.055, slopeLen + 0.06), railPostMat);
        topRail.position.set(0, railH, 0);
        topRail.rotation.x = pitchX;
        rg.add(topRail);
        const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.032, slopeLen), railPostMat);
        midRail.position.set(0, railH * 0.16, 0);
        midRail.rotation.x = pitchX;
        rg.add(midRail);
        const gPane = new THREE.Mesh(new THREE.BoxGeometry(0.02, railH - 0.20, slopeLen - 0.08), railGlassMat);
        gPane.position.set(0, railH * 0.54, 0);
        gPane.rotation.x = pitchX;
        glassLibrary.registerGlassMesh(gPane, 'clear');
        rg.add(gPane);
        archGroup.add(rg);
      };

      const addColumn = (cx: number, cz: number, topY: number) => {
        const h = topY - groundY;
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.32, h, 0.32), columnMat);
        col.position.set(cx, groundY + h * 0.5, cz);
        col.castShadow = true;
        col.receiveShadow = true;
        archGroup.add(col);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.42), sandstoneMat);
        cap.position.set(cx, groundY + 0.06, cz);
        archGroup.add(cap);
      };

      // 1. Upper Reception Balcony Deck (X=22.15..24.45, Z=-2.25..+2.25, Y=floorY)
      const deckW = deckX1 - deckX0;
      const deckGeo = new THREE.BoxGeometry(deckW, slabT, 4.5);
      applyWorldPlanarBoxUVs(deckGeo, (deckX0 + deckX1) * 0.5, this.floorY - slabT * 0.5, 0, 0.30);
      const deckMesh = new THREE.Mesh(deckGeo, treadMat);
      deckMesh.position.set((deckX0 + deckX1) * 0.5, this.floorY - slabT * 0.5, 0);
      deckMesh.castShadow = true;
      deckMesh.receiveShadow = true;
      archGroup.add(deckMesh);

      addColumn(deckX1 - 0.25, -2.02, this.floorY - slabT);
      addColumn(deckX1 - 0.25, 2.02, this.floorY - slabT);
      addGuardSegment(deckX0, -2.20, this.floorY, deckX1, -2.20, this.floorY);
      addGuardSegment(deckX1 - 0.04, -2.20, this.floorY, deckX1 - 0.04, 2.10, this.floorY);

      // 2. Upper Open-Stringer Flight (X=22.25..24.35, Z=+2.10 -> +7.60, floorY -> midY)
      const upperSteps = 12;
      const uRun = (7.60 - 2.10) / upperSteps;
      const uRise = (this.floorY - midY) / upperSteps;
      const uWidth = 2.10;
      const uCx = (midX0 + deckX1 - 0.10) * 0.5;
      for (let s = 0; s < upperSteps; s++) {
        const tz = 2.10 + (s + 0.5) * uRun;
        const ty = this.floorY - (s + 1) * uRise;
        const stepGeo = new THREE.BoxGeometry(uWidth, 0.14, uRun + 0.05);
        applyWorldPlanarBoxUVs(stepGeo, uCx, ty - 0.07, tz, 0.28);
        const stepMesh = new THREE.Mesh(stepGeo, treadMat);
        stepMesh.position.set(uCx, ty - 0.07, tz);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        archGroup.add(stepMesh);
      }
      // Twin slim stringer beams strictly beneath steps (+ continuous sloped glass-and-bronze guardrails)
      const uDiagLen = Math.hypot(7.60 - 2.10, this.floorY - midY);
      const uSlope = Math.atan2(this.floorY - midY, 7.60 - 2.10);
      for (const sx of [midX0 + 0.24, deckX1 - 0.30]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, uDiagLen), railPostMat);
        beam.position.set(sx, (this.floorY + midY) * 0.5 - 0.68, (2.10 + 7.60) * 0.5);
        beam.rotation.x = uSlope;
        beam.castShadow = true;
        archGroup.add(beam);
      }
      addGuardSegment(midX0 + 0.04, 2.10, this.floorY, midX0 + 0.04, 7.60, midY, 1.0);
      addGuardSegment(deckX1 - 0.04, 2.10, this.floorY, deckX1 - 0.04, 7.60, midY, 1.0);

      // 3. Mid-Terrace Overlook Landing (X=22.25..26.75, Z=+7.60..+9.70, Y=midY)
      const midW = outerX1 - midX0;
      const midD = 2.10;
      const midCx = (midX0 + outerX1) * 0.5;
      const midCz = 8.65;
      const midGeo = new THREE.BoxGeometry(midW, slabT, midD);
      applyWorldPlanarBoxUVs(midGeo, midCx, midY - slabT * 0.5, midCz, 0.30);
      const midMesh = new THREE.Mesh(midGeo, treadMat);
      midMesh.position.set(midCx, midY - slabT * 0.5, midCz);
      midMesh.castShadow = true;
      midMesh.receiveShadow = true;
      archGroup.add(midMesh);
      addColumn(midX0 + 0.25, 9.45, midY - slabT);
      addColumn(outerX1 - 0.25, 9.45, midY - slabT);
      addColumn(outerX1 - 0.25, 7.75, midY - slabT);
      addColumn(midX0 + 0.25, 7.75, midY - slabT);
      addGuardSegment(midX0 + 0.05, 9.65, midY, outerX1 - 0.05, 9.65, midY);
      addGuardSegment(midX0 + 0.05, 7.60, midY, midX0 + 0.05, 9.65, midY);
      addGuardSegment(outerX1 - 0.05, 7.60, midY, outerX1 - 0.05, 9.65, midY);

      // 4. Lower Open-Stringer Flight (X=24.60..26.75, Z=+7.60 -> -1.90, midY -> groundY)
      const lowerSteps = 16;
      const lRun = (7.60 - -1.90) / lowerSteps;
      const lRise = (midY - groundY) / lowerSteps;
      const lW = outerX1 - lowerX0;
      const lCx = (lowerX0 + outerX1) * 0.5;
      for (let s = 0; s < lowerSteps; s++) {
        const tz = 7.60 - (s + 0.5) * lRun;
        const ty = midY - (s + 1) * lRise;
        const stepGeo = new THREE.BoxGeometry(lW, 0.14, lRun + 0.05);
        applyWorldPlanarBoxUVs(stepGeo, lCx, ty - 0.07, tz, 0.28);
        const stepMesh = new THREE.Mesh(stepGeo, treadMat);
        stepMesh.position.set(lCx, ty - 0.07, tz);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        archGroup.add(stepMesh);
      }
      const lDiagLen = Math.hypot(9.50, midY - groundY);
      const lSlope = Math.atan2(midY - groundY, 9.50);
      for (const sx of [lowerX0 + 0.24, outerX1 - 0.24]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, lDiagLen), railPostMat);
        beam.position.set(sx, (midY + groundY) * 0.5 - 0.66, (7.60 + -1.90) * 0.5);
        beam.rotation.x = -lSlope;
        beam.castShadow = true;
        archGroup.add(beam);
      }
      addGuardSegment(outerX1 - 0.05, 7.60, midY, outerX1 - 0.05, -1.90, groundY, 0.98);
      addGuardSegment(lowerX0 + 0.05, 7.60, midY, lowerX0 + 0.05, 2.0, midY * 0.41, 0.98);

      // 5. East Courtyard Arrival Plaza Apron connecting Stair Foot (-1.90..-4.2) cleanly into main walkway
      const apronGeo = new THREE.BoxGeometry(4.4, 0.07, 6.4);
      applyWorldPlanarBoxUVs(apronGeo, 26.6, groundY - 0.005, -0.6, 0.30);
      const apronMesh = new THREE.Mesh(apronGeo, treadMat);
      apronMesh.position.set(26.6, groundY - 0.005, -0.6);
      apronMesh.receiveShadow = true;
      archGroup.add(apronMesh);
    }

    // ── Integrated Brain Core Entrance Vestibule, Sandstone Portal & Unburied Staircase ──
    const vestGroup = new THREE.Group();
    vestGroup.name = 'BrainCoreEntranceVestibule';
    vestGroup.userData.isArchitecturalAddition = true;

    // 1. Solid continuous vestibule base floor at floorY spanning door threshold (-2.02) to Dais edge (-5.55)
    const vestFloorGeo = new THREE.BoxGeometry(3.55, 0.22, 2.46);
    applyWorldPlanarBoxUVs(vestFloorGeo, -3.79, this.floorY - 0.11, -0.3, 0.30);
    const vestFloor = new THREE.Mesh(vestFloorGeo, recFloorMat);
    vestFloor.position.set(-3.79, this.floorY - 0.11, -0.3);
    vestFloor.receiveShadow = true;
    vestGroup.add(vestFloor);

    // 2. Left & Right finished vestibule walls: open-top stepped balustrade by the Brain Dais (-5.45..-2.95)
    // transitioning into full portal jamb walls around door_ch_brain (-2.95..-1.32)
    const stairCheekW = 2.54;
    const stairCheekX = -4.22;
    const portalCheekW = 1.66;
    const portalCheekX = -2.14;
    const cheekThick = 0.28;
    for (const sideZ of [-1, 1] as const) {
      const cz = -0.3 + sideZ * 1.18; // Z = -1.48 & +0.88 (flush outside 2.15m clear passage)
      // Stair-side terraced dwarf wall (h = 1.45m, open-top views down onto steps from Rotunda)
      const sBaseGeo = new THREE.BoxGeometry(stairCheekW, 0.74, cheekThick);
      applyWorldPlanarBoxUVs(sBaseGeo, stairCheekX, this.floorY + 0.37, cz, 0.17);
      const sBase = new THREE.Mesh(sBaseGeo, walnutWainscotMat);
      sBase.position.set(stairCheekX, this.floorY + 0.37, cz);
      sBase.castShadow = true;
      sBase.receiveShadow = true;
      vestGroup.add(sBase);

      const sWallGeo = new THREE.BoxGeometry(stairCheekW - 0.02, 0.96, cheekThick - 0.02);
      applyWorldPlanarBoxUVs(sWallGeo, stairCheekX, this.floorY + 1.22, cz, 0.17);
      const sWall = new THREE.Mesh(sWallGeo, sandstoneMat);
      sWall.position.set(stairCheekX, this.floorY + 1.22, cz);
      sWall.castShadow = true;
      sWall.receiveShadow = true;
      vestGroup.add(sWall);

      const sCapGeo = new THREE.BoxGeometry(stairCheekW + 0.06, 0.12, cheekThick + 0.06);
      applyWorldPlanarBoxUVs(sCapGeo, stairCheekX, this.floorY + 1.76, cz, 0.22);
      const sCap = new THREE.Mesh(sCapGeo, copingCapMat);
      sCap.position.set(stairCheekX, this.floorY + 1.76, cz);
      sCap.castShadow = true;
      vestGroup.add(sCap);

      // Doorway-side full-height jamb enclosure sealing Spine/Rotunda cut (-2.95..-1.32)
      const pBaseGeo = new THREE.BoxGeometry(portalCheekW, 0.74, cheekThick);
      applyWorldPlanarBoxUVs(pBaseGeo, portalCheekX, this.floorY + 0.37, cz, 0.17);
      const pBase = new THREE.Mesh(pBaseGeo, walnutWainscotMat);
      pBase.position.set(portalCheekX, this.floorY + 0.37, cz);
      pBase.castShadow = true;
      pBase.receiveShadow = true;
      vestGroup.add(pBase);

      const pWallGeo = new THREE.BoxGeometry(portalCheekW - 0.02, 2.02, cheekThick - 0.02);
      applyWorldPlanarBoxUVs(pWallGeo, portalCheekX, this.floorY + 1.75, cz, 0.17);
      const pWall = new THREE.Mesh(pWallGeo, sandstoneMat);
      pWall.position.set(portalCheekX, this.floorY + 1.75, cz);
      pWall.castShadow = true;
      pWall.receiveShadow = true;
      vestGroup.add(pWall);

      const pCapGeo = new THREE.BoxGeometry(portalCheekW + 0.08, 0.16, cheekThick + 0.08);
      applyWorldPlanarBoxUVs(pCapGeo, portalCheekX, this.floorY + 2.84, cz, 0.22);
      const pCap = new THREE.Mesh(pCapGeo, copingCapMat);
      pCap.position.set(portalCheekX, this.floorY + 2.84, cz);
      pCap.castShadow = true;
      vestGroup.add(pCap);
    }

    // 3. Rotunda-side sandstone entry piers (no ceiling canopy over stairs!) + overhead lintel over door_ch_brain only
    for (const sideZ of [-1, 1] as const) {
      const pz = -0.3 + sideZ * 1.15;
      const pilasterGeo = new THREE.BoxGeometry(0.38, 1.92, 0.34);
      applyWorldPlanarBoxUVs(pilasterGeo, -5.22, this.floorY + 0.96, pz, 0.17);
      const pilaster = new THREE.Mesh(pilasterGeo, sandstoneMat);
      pilaster.position.set(-5.22, this.floorY + 0.96, pz);
      pilaster.castShadow = true;
      pilaster.receiveShadow = true;
      vestGroup.add(pilaster);
    }
    const headerSpanGeo = new THREE.BoxGeometry(1.68, 0.44, 2.66);
    applyWorldPlanarBoxUVs(headerSpanGeo, portalCheekX, this.floorY + 2.68, -0.3, 0.20);
    const headerSpan = new THREE.Mesh(headerSpanGeo, sandstoneMat);
    headerSpan.position.set(portalCheekX, this.floorY + 2.68, -0.3);
    headerSpan.castShadow = true;
    headerSpan.receiveShadow = true;
    vestGroup.add(headerSpan);

    const headerCapGeo = new THREE.BoxGeometry(1.78, 0.14, 2.74);
    applyWorldPlanarBoxUVs(headerCapGeo, portalCheekX, this.floorY + 2.95, -0.3, 0.22);
    const headerCap = new THREE.Mesh(headerCapGeo, copingCapMat);
    headerCap.position.set(portalCheekX, this.floorY + 2.95, -0.3);
    vestGroup.add(headerCap);

    // 4. Clean 4-step stone staircase ascending from X=-3.05 (flat landing behind door at -2.05) to Dais X=-5.25
    const stairCount = 4;
    const stairStartX = -3.05;
    const stairEndX = -5.25;
    const totalRise = 0.73;
    const runPerStep = (stairStartX - stairEndX) / stairCount; // +0.55m
    for (let i = 0; i < stairCount; i++) {
      const stepH = (totalRise / stairCount) * (i + 1);
      const stepGeom = new THREE.BoxGeometry(runPerStep + 0.08, stepH, 2.08);
      applyWorldPlanarBoxUVs(stepGeom, stairStartX - runPerStep * (i + 0.5), this.floorY + stepH / 2, -0.3, 0.25);
      const stepMesh = new THREE.Mesh(stepGeom, stoneMat);
      stepMesh.position.set(stairStartX - runPerStep * (i + 0.5), this.floorY + stepH / 2, -0.3);
      stepMesh.castShadow = true;
      stepMesh.receiveShadow = true;
      vestGroup.add(stepMesh);

      const nosingGeom = new THREE.BoxGeometry(0.05, 0.03, 2.09);
      const nosing = new THREE.Mesh(nosingGeom, brassMat);
      nosing.position.set(stairStartX - runPerStep * i, this.floorY + stepH + 0.005, -0.3);
      vestGroup.add(nosing);
    }
    // Top dais threshold plate sealing X=-5.25..-5.55 cleanly at +0.73m
    const daisSillGeo = new THREE.BoxGeometry(0.36, 0.04, 2.12);
    const daisSill = new THREE.Mesh(daisSillGeo, thresholdMat);
    daisSill.position.set(-5.38, this.floorY + totalRise - 0.015, -0.3);
    daisSill.receiveShadow = true;
    vestGroup.add(daisSill);

    archGroup.add(vestGroup);

    // ── Clean Sandstone + Walnut Archway Casings for NE & SE Wing Dividers (seals open carve ends) ──
    for (const arch of [
      { x: 11.0, z: -12.0, w: 2.24, h: 2.42 },
      { x: 11.0, z: 9.40, w: 2.18, h: 2.42 },
    ]) {
      const ag = new THREE.Group();
      ag.name = `wing_archway_${arch.z < 0 ? 'ne' : 'se'}`;
      ag.position.set(arch.x, this.floorY, arch.z);
      ag.rotation.y = Math.PI / 2;
      const archDepth = 0.62;
      const jambT = 0.14;
      for (const side of [-1, 1] as const) {
        const jz = side * (arch.w * 0.5 - jambT * 0.5);
        const jBase = new THREE.Mesh(new THREE.BoxGeometry(jambT, 0.72, archDepth), walnutWainscotMat);
        jBase.position.set(jz, 0.36, 0);
        jBase.castShadow = true;
        jBase.receiveShadow = true;
        ag.add(jBase);
        const jTop = new THREE.Mesh(new THREE.BoxGeometry(jambT, arch.h - 0.72, archDepth), sandstoneMat);
        jTop.position.set(jz, 0.72 + (arch.h - 0.72) * 0.5, 0);
        jTop.castShadow = true;
        jTop.receiveShadow = true;
        ag.add(jTop);
      }
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(arch.w + 0.16, 0.24, archDepth + 0.04), sandstoneMat);
      lintel.position.set(0, arch.h + 0.10, 0);
      lintel.castShadow = true;
      ag.add(lintel);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(arch.w + 0.22, 0.12, archDepth + 0.10), copingCapMat);
      cap.position.set(0, arch.h + 0.26, 0);
      ag.add(cap);
      archGroup.add(ag);
    }

    // ── WP02 Clean 90-Degree Rectilinear Spine End Walls, Corner Pocket Seals & T-Junction Seals ──
    const corrGroup = new THREE.Group();
    corrGroup.name = 'AtelierRectilinearCorridors';
    corrGroup.userData.isArchitecturalAddition = true;

    // 1. Central Spine Mid-Junction 90-degree corner pocket seals (eliminates diagonal Rotunda cheek pockets)
    for (const signZ of [-1, 1] as const) {
      addMasonrySegment(corrGroup, -1.91, signZ * 5.40, 0.38, 3.38, 3.70);
      addMasonrySegment(corrGroup, -2.40, signZ * 6.96, 1.36, 0.38, 3.68);
      // Spine East Hallway crisp 90-degree jamb piers flanking NE & SE hallway portals
      addMasonrySegment(corrGroup, 1.35, signZ < 0 ? -6.96 : 6.30, 0.38, 0.44, 3.04);
      addMasonrySegment(corrGroup, 1.35, signZ < 0 ? -4.90 : 4.05, 0.38, 0.38, 3.02);
    }

    // 2. North & South Spine End planar oak floor slabs & crisp 90-degree rectangular end facades
    for (const endSpec of [
      { id: 'south', zWall: 16.65, zFloorMin: 15.72, zFloorMax: 17.24, subMin: 15.42, subMax: 15.92 },
      { id: 'north', zWall: -17.05, zFloorMin: -17.45, zFloorMax: -15.72, subMin: -15.92, subMax: -15.42 },
    ]) {
      const fDepth = endSpec.zFloorMax - endSpec.zFloorMin;
      const fCenterZ = (endSpec.zFloorMin + endSpec.zFloorMax) * 0.5;
      const fGeo = new THREE.BoxGeometry(4.92, 0.26, fDepth);
      applyWorldPlanarBoxUVs(fGeo, -0.78, this.floorY - 0.13, fCenterZ, 0.35);
      const fMesh = new THREE.Mesh(fGeo, oakFloorMat);
      fMesh.position.set(-0.78, this.floorY - 0.13, fCenterZ);
      fMesh.receiveShadow = true;
      corrGroup.add(fMesh);

      // Zero-Z-fighting overlapping subfloor collar bridging GLB Spine floor to carved end slab
      addFloorSlabSeal(corrGroup, sealMats, {
        id: `spine_${endSpec.id}_subfloor_seam`,
        floorY: this.floorY,
        minX: -3.28,
        maxX: 1.72,
        minZ: endSpec.subMin,
        maxZ: endSpec.subMax,
        yTopRel: -0.015,
        thickness: 0.30,
        material: 'oak',
      });

      // Left pier (X = -3.12..-1.66), Right jamb pier (X = 0.26..0.56), East return pier (X = 0.52..1.64)
      addMasonrySegment(corrGroup, -2.39, endSpec.zWall, 1.46, 0.42, 3.64);
      addMasonrySegment(corrGroup, 0.41, endSpec.zWall, 0.30, 0.42, 3.64);
      addMasonrySegment(corrGroup, 1.08, endSpec.zWall, 1.12, 0.42, 3.05);

      // Continuous corner return closure & baseboard skirt down below slab (fixes Spine N/S exposed corner slitting)
      addWallSectionWithWainscotSeal(corrGroup, sealMats, {
        id: `spine_${endSpec.id}_west_corner`,
        floorY: this.floorY,
        minX: -3.22,
        maxX: -2.68,
        minZ: endSpec.zWall - 0.45,
        maxZ: endSpec.zWall + 0.45,
        bottomYRel: -0.35,
        topYRel: 3.62,
        includeCoping: true,
      });
      addWallSectionWithWainscotSeal(corrGroup, sealMats, {
        id: `spine_${endSpec.id}_east_corner`,
        floorY: this.floorY,
        minX: 1.14,
        maxX: 1.66,
        minZ: endSpec.id === 'north' ? -17.30 : 15.60,
        maxZ: endSpec.id === 'north' ? -15.60 : 17.02,
        bottomYRel: -0.35,
        topYRel: 3.05,
        includeCoping: true,
      });

      // Window header lintel spanning X = -1.68..+0.28 above Y = 2.74m up to 3.64m
      const headH = 0.76;
      const hGeo = new THREE.BoxGeometry(1.98, headH, 0.36);
      applyWorldPlanarBoxUVs(hGeo, -0.70, this.floorY + 2.74 + headH * 0.5, endSpec.zWall, 0.17);
      const hMesh = new THREE.Mesh(hGeo, sandstoneMat);
      hMesh.position.set(-0.70, this.floorY + 2.74 + headH * 0.5, endSpec.zWall);
      hMesh.castShadow = true;
      corrGroup.add(hMesh);
      const hCap = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.14, 0.46), copingCapMat);
      hCap.position.set(-0.70, this.floorY + 3.57, endSpec.zWall);
      hCap.castShadow = true;
      corrGroup.add(hCap);
    }

    // 3. KH South (Z=+6.35) & AI Club North (Z=-7.05) T-junction corner seals + stepped portal surrounds around doors
    for (const wingZ of [6.35, -7.05] as const) {
      const nSign = wingZ > 0 ? 1 : -1;
      // Seal vertical wall slit between X=10.35 and X=11.82 plus return leg into X=11.0 divider
      addMasonrySegment(corrGroup, 11.08, wingZ, 1.46, 0.46, 3.05);
      addMasonrySegment(corrGroup, 11.00, wingZ + nSign * 0.58, 0.44, 1.18, 3.05);
      // Seal small SW/NW hallway-to-wing corner slit at X=1.78
      addMasonrySegment(corrGroup, 1.78, wingZ, 0.52, 0.46, 2.95);
      // Portal piers + coping lintel cleanly framing door_agent_know / door_office_aiclub (centered X=9.45) above low 1.84m cutaway wall
      addMasonrySegment(corrGroup, 8.48, wingZ, 0.28, 0.46, 2.34);
      addMasonrySegment(corrGroup, 10.42, wingZ, 0.28, 0.46, 2.34);
      const pLintel = new THREE.Mesh(new THREE.BoxGeometry(2.20, 0.16, 0.46), sandstoneMat);
      applyWorldPlanarBoxUVs(pLintel.geometry as THREE.BoxGeometry, 9.45, this.floorY + 2.18, wingZ, 0.17);
      pLintel.position.set(9.45, this.floorY + 2.18, wingZ);
      pLintel.castShadow = true;
      corrGroup.add(pLintel);
      const pCap = new THREE.Mesh(new THREE.BoxGeometry(2.30, 0.10, 0.52), copingCapMat);
      pCap.position.set(9.45, this.floorY + 2.30, wingZ);
      pCap.castShadow = true;
      corrGroup.add(pCap);
    }

    archGroup.add(corrGroup);

    // 4. Whole-building Phase H structural seals (Thresholds, Archways, Brain Rotunda Deck, Glass Channels, Wall Subfloor)
    this.buildPhaseHArchitecturalSeals(archGroup);

    this.group.add(archGroup);

    // Build all physical room doors (initialized strictly CLOSED), counting framed glass doors
    glassLibrary.resetMeshes();
    let glassDoors = 0;
    for (const d of doorRegistry.getPhysical3D()) {
      if (d.pos3D.doorStyle === 'framed_glass') glassDoors++;
      this.buildDoorAssembly(d, {
        timberFrameMat,
        doorLeafMat,
        glassPanelMat,
        brassMat,
        thresholdMat,
        oakFloorMat,
      });
    }
    glassLibrary.setCounts({ doors: glassDoors });
  }

  private buildGlassPartitionWing(
    dg: THREE.Group,
    door: DoorSpec,
    h: number,
  ): void {
    const spans: Array<[number, number]> =
      door.id === 'door_hw_agent'
        ? [
          [6.42, door.pos3D.z - door.pos3D.width * 0.5],
          [door.pos3D.z + door.pos3D.width * 0.5, 16.95],
        ]
        : [
          [-17.45, door.pos3D.z - door.pos3D.width * 0.5],
          [door.pos3D.z + door.pos3D.width * 0.5, -7.25],
        ];

    const bronze = glassLibrary.bronzeFrameMat;
    const mullion = glassLibrary.bronzeMullionMat;

    for (const [z0, z1] of spans) {
      const len = z1 - z0;
      if (len <= 0.25) continue;
      // In dg local space (rotation.y = +PI/2): worldZ = door.pos3D.z - localX  => localX = -(worldZ - door.pos3D.z)
      const zMid = (z0 + z1) * 0.5;
      const lxMid = -(zMid - door.pos3D.z);

      const baseTrack = new THREE.Mesh(new THREE.BoxGeometry(len, 0.055, 0.08), bronze);
      baseTrack.position.set(lxMid, 0.028, 0);
      dg.add(baseTrack);

      const topTrack = new THREE.Mesh(new THREE.BoxGeometry(len, 0.065, 0.085), bronze);
      topTrack.position.set(lxMid, h + 0.01, 0);
      dg.add(topTrack);

      const bayCount = Math.max(1, Math.round(len / 1.45));
      const bayW = len / bayCount;
      for (let i = 0; i <= bayCount; i++) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, h, 0.075), i === 0 || i === bayCount ? bronze : mullion);
        post.position.set(lxMid - len * 0.5 + i * bayW, h * 0.5, 0);
        post.castShadow = true;
        dg.add(post);
      }

      const glassMesh = new THREE.Mesh(
        new THREE.BoxGeometry(len - 0.04, h - 0.09, 0.022),
        glassLibrary.getMaterial('clear'),
      );
      glassMesh.position.set(lxMid, h * 0.5, 0);
      glassLibrary.registerGlassMesh(glassMesh, 'clear');
      dg.add(glassMesh);

      const safetyStrip = new THREE.Mesh(
        new THREE.BoxGeometry(len - 0.06, 0.075, 0.026),
        glassLibrary.getMaterial('frosted'),
      );
      safetyStrip.position.set(lxMid, 1.08, 0);
      glassLibrary.registerGlassMesh(safetyStrip, 'frosted');
      dg.add(safetyStrip);
    }
  }

  private buildDoorAssembly(
    door: DoorSpec,
    mats: {
      timberFrameMat: THREE.Material;
      doorLeafMat: THREE.Material;
      glassPanelMat: THREE.Material;
      brassMat: THREE.Material;
      thresholdMat: THREE.Material;
      oakFloorMat: THREE.Material;
    },
  ): void {
    const isGlassDoor = door.pos3D.doorStyle === 'framed_glass';
    const isGlbOpening = door.pos3D.mode === 'glb_opening';
    const frameMat = isGlassDoor ? glassLibrary.bronzeFrameMat : mats.timberFrameMat;

    const dg = new THREE.Group();
    dg.name = `door_assembly_${door.id}`;
    dg.userData.doorId = door.id;
    dg.userData.doorStyle = isGlassDoor ? 'framed_glass' : 'wood';
    dg.userData.isArchitecturalAddition = true;

    const w = door.pos3D.width;
    const h = door.pos3D.height;
    const totalOpeningH = isGlbOpening ? 3.58 : h;
    const yBase = this.floorY + (door.pos3D.yOffset ?? 0);
    dg.position.set(door.pos3D.x, yBase, door.pos3D.z);
    if (door.pos3D.axis === 'z') {
      dg.rotation.y = Math.PI / 2;
    }

    if (door.pos3D.mode === 'glass_partition_door') {
      this.buildGlassPartitionWing(dg, door, h);
    }

    // Flush oak threshold fill under carved glb_opening curbs (full curb carve depth so floor continues seamlessly)
    if (isGlbOpening) {
      const flushFloor = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.14, 0.98), mats.oakFloorMat);
      applyWorldPlanarBoxUVs(flushFloor.geometry, 0, -0.07, 0, 0.35);
      flushFloor.position.set(0, -0.07, 0);
      flushFloor.receiveShadow = true;
      dg.add(flushFloor);
    }

    // Threshold sill plate flush at base
    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.12, 0.026, door.pos3D.mode === 'glass_partition_door' ? 0.18 : 0.44),
      isGlassDoor ? glassLibrary.bronzeMullionMat : mats.thresholdMat,
    );
    sill.position.set(0, 0.013, 0);
    sill.receiveShadow = true;
    dg.add(sill);

    // Left & right jambs + top lintel header casing (extending up to GLB soffit on glb_opening doors)
    const jambT = isGlassDoor ? 0.08 : 0.11;
    const jambD =
      door.pos3D.mode === 'glass_partition_door'
        ? 0.11
        : isGlbOpening
          ? 0.42
          : 0.46;
    const leftJamb = new THREE.Mesh(new THREE.BoxGeometry(jambT, totalOpeningH, jambD), frameMat);
    leftJamb.position.set(-w / 2 + jambT / 2, totalOpeningH / 2, 0);
    leftJamb.castShadow = true;
    dg.add(leftJamb);

    const rightJamb = new THREE.Mesh(new THREE.BoxGeometry(jambT, totalOpeningH, jambD), frameMat);
    rightJamb.position.set(w / 2 - jambT / 2, totalOpeningH / 2, 0);
    rightJamb.castShadow = true;
    dg.add(rightJamb);

    const header = new THREE.Mesh(new THREE.BoxGeometry(w + (isGlassDoor ? 0.04 : 0.12), isGlassDoor ? 0.09 : 0.14, jambD + 0.02), frameMat);
    header.position.set(0, h + 0.025, 0);
    header.castShadow = true;
    dg.add(header);

    // Full-height glazed transom spanning door header -> GLB lintel soffit on full-height corridor openings
    if (isGlbOpening && totalOpeningH > h + 0.25) {
      const transomH = totalOpeningH - h - 0.08;
      const transomCenterY = h + 0.04 + transomH * 0.5;
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.08, jambD + 0.02), frameMat);
      topRail.position.set(0, totalOpeningH - 0.04, 0);
      dg.add(topRail);

      const centerMullion = new THREE.Mesh(new THREE.BoxGeometry(0.055, transomH, jambD * 0.45), glassLibrary.bronzeMullionMat);
      centerMullion.position.set(0, transomCenterY, 0);
      dg.add(centerMullion);

      const transomPane = new THREE.Mesh(
        new THREE.BoxGeometry(w - jambT * 2, transomH - 0.04, 0.026),
        glassLibrary.getMaterial('clear'),
      );
      transomPane.position.set(0, transomCenterY, 0);
      glassLibrary.registerGlassMesh(transomPane, 'clear');
      dg.add(transomPane);
    }

    const pivots: DoorVisualHandle['pivots'] = [];
    const clearW = w - jambT * 2;
    const leafH = h - 0.04;
    const swingSign = door.pos3D.swingSign ?? -1;

    const addFramedGlassLeaf = (targetPivot: THREE.Group, leafW: number, dirSign: 1 | -1) => {
      const center = dirSign * (leafW / 2);
      const stileW = 0.07;
      const railH = 0.085;
      // Bronze outer stile & rail perimeter
      for (const sx of [-1, 1] as const) {
        const stile = new THREE.Mesh(new THREE.BoxGeometry(stileW, leafH, 0.052), glassLibrary.bronzeFrameMat);
        stile.position.set(center + sx * (leafW * 0.5 - stileW * 0.5), leafH * 0.5, 0);
        stile.castShadow = true;
        targetPivot.add(stile);
      }
      for (const ry of [railH * 0.5, leafH - railH * 0.5]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(leafW - 0.01, railH, 0.052), glassLibrary.bronzeFrameMat);
        rail.position.set(center, ry, 0);
        targetPivot.add(rail);
      }
      // Mid transom bar + safety manifestation line (IOC visual reference aesthetic)
      const midRail = new THREE.Mesh(new THREE.BoxGeometry(leafW - stileW * 2, 0.042, 0.044), glassLibrary.bronzeMullionMat);
      midRail.position.set(center, leafH * 0.62, 0);
      targetPivot.add(midRail);

      const pane = new THREE.Mesh(
        new THREE.BoxGeometry(leafW - stileW * 2, leafH - railH * 2, 0.022),
        glassLibrary.getMaterial('clear'),
      );
      pane.position.set(center, leafH * 0.5, 0);
      glassLibrary.registerGlassMesh(pane, 'clear');
      targetPivot.add(pane);

      const safetyBand = new THREE.Mesh(
        new THREE.BoxGeometry(leafW - stileW * 2 - 0.02, 0.072, 0.026),
        glassLibrary.getMaterial('frosted'),
      );
      safetyBand.position.set(center, 1.05, 0);
      glassLibrary.registerGlassMesh(safetyBand, 'frosted');
      targetPivot.add(safetyBand);

      // Brushed champagne-brass vertical tubular pull handle on both faces
      const pullX = dirSign * (leafW - stileW - 0.08);
      for (const zSide of [-0.052, 0.052]) {
        const bar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.016, 0.016, 0.56, 10),
          glassLibrary.brushedBrassPullMat,
        );
        bar.position.set(pullX, 1.05, zSide);
        targetPivot.add(bar);
      }
    };

    if (door.kind === 'double') {
      const halfW = clearW / 2 - 0.01;
      for (const side of [-1, 1] as const) {
        const pivot = new THREE.Group();
        pivot.userData.isDoorLeaf = true;
        pivot.position.set(side * (clearW / 2), 0.03, 0);
        if (isGlassDoor) {
          addFramedGlassLeaf(pivot, halfW, (-side) as 1 | -1);
        } else {
          const leaf = new THREE.Mesh(new THREE.BoxGeometry(halfW, leafH, 0.055), mats.doorLeafMat);
          leaf.position.set(-side * (halfW / 2), leafH / 2, 0);
          leaf.castShadow = true;
          pivot.add(leaf);

          const glass = new THREE.Mesh(new THREE.BoxGeometry(halfW * 0.56, leafH * 0.54, 0.065), mats.glassPanelMat);
          glass.position.set(-side * (halfW / 2), leafH * 0.58, 0);
          pivot.add(glass);

          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.11), mats.brassMat);
          handle.position.set(-side * (halfW - 0.11), 1.0, 0);
          pivot.add(handle);
        }

        const openAng = side * swingSign * (Math.PI * 0.48);
        const frac = doorRegistry.getOpenFraction(door.id);
        pivot.rotation.y = openAng * frac;
        dg.add(pivot);
        pivots.push({ pivot, openAngleRad: openAng, currentAngleRad: openAng * frac });
      }
    } else {
      const pivot = new THREE.Group();
      pivot.userData.isDoorLeaf = true;
      pivot.position.set(-clearW / 2, 0.03, 0);
      if (isGlassDoor) {
        addFramedGlassLeaf(pivot, clearW - 0.02, 1);
      } else {
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(clearW - 0.02, leafH, 0.062), mats.doorLeafMat);
        leaf.position.set(clearW / 2, leafH / 2, 0);
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        pivot.add(leaf);

        // Crafted solid paneled timber molding (warm oak inner inset panel on both faces + brass handle)
        const panelMat = new THREE.MeshStandardMaterial({
          color: 0x8f5d38,
          roughness: 0.42,
          metalness: 0.04,
        });
        for (const py of [leafH * 0.30, leafH * 0.72]) {
          const panel = new THREE.Mesh(new THREE.BoxGeometry(clearW * 0.62, leafH * 0.28, 0.072), panelMat);
          panel.position.set(clearW / 2, py, 0);
          pivot.add(panel);
        }

        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.115), mats.brassMat);
        handle.position.set(clearW - 0.14, 1.0, 0);
        pivot.add(handle);
      }

      const openAng = swingSign * (Math.PI * 0.48);
      const frac = doorRegistry.getOpenFraction(door.id);
      pivot.rotation.y = openAng * frac;
      dg.add(pivot);
      pivots.push({ pivot, openAngleRad: openAng, currentAngleRad: openAng * frac });
    }

    // Raycast click hitbox scoped tightly to door leaf aperture so nearby walls never trigger falsely
    const hitBox = new THREE.Mesh(
      new THREE.BoxGeometry(clearW, h, 0.46),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitBox.position.set(0, h / 2, 0);
    hitBox.userData.doorId = door.id;
    dg.add(hitBox);

    this.group.add(dg);
    this.handles.set(door.id, { doorId: door.id, group: dg, pivots, hitBox });
  }

  private buildPhaseHArchitecturalSeals(parent: THREE.Group): void {
    const mats = getArchitecturalSealMaterials();
    const sealGroup = new THREE.Group();
    sealGroup.name = 'PhaseH_ArchitecturalSeals';
    sealGroup.userData.isArchitecturalAddition = true;

    // 1. Flush doorway & internal archway threshold subfloor slabs across full carve footprints
    const doorwayFloorSeals: Array<{
      id: string;
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      yTopRel?: number;
      material?: 'oak' | 'walnut_floor' | 'granite' | 'stone_tile';
    }> = [
      // NE & SE internal X=11.0 wing archways: subfloor seal at -0.015 (no GLB floor Z-fighting) + proud granite saddle across partition gap
      { id: 'arch_ne_x11', minX: 10.05, maxX: 11.95, minZ: -13.30, maxZ: -10.70, yTopRel: -0.015, material: 'walnut_floor' },
      { id: 'arch_ne_x11_saddle', minX: 10.66, maxX: 11.34, minZ: -13.10, maxZ: -10.90, yTopRel: 0.005, material: 'granite' },
      { id: 'arch_se_x11', minX: 10.05, maxX: 11.95, minZ: 8.10, maxZ: 10.70, yTopRel: -0.015, material: 'oak' },
      { id: 'arch_se_x11_saddle', minX: 10.66, maxX: 11.34, minZ: 8.30, maxZ: 10.50, yTopRel: 0.005, material: 'granite' },
      // Carved & GLB doorway thresholds (Screenshots 3, 4, 6; -0.012 under GLB overlap for zero coplanar shimmer)
      { id: 'door_corr_w_agent', minX: -3.42, maxX: -2.35, minZ: 10.15, maxZ: 12.65, yTopRel: -0.012, material: 'oak' },
      { id: 'door_corr_e_office', minX: -3.42, maxX: -2.35, minZ: -13.38, maxZ: -10.88, yTopRel: -0.012, material: 'oak' },
      { id: 'door_ch_brain_vestibule', minX: -5.75, maxX: -1.05, minZ: -1.55, maxZ: 0.95, yTopRel: -0.018, material: 'oak' },
      { id: 'door_ch_brain_east', minX: -2.20, maxX: -1.05, minZ: -1.50, maxZ: 0.90, yTopRel: -0.012, material: 'oak' },
      { id: 'door_corr_w_command', minX: 0.70, maxX: 2.20, minZ: 0.75, maxZ: 2.95, yTopRel: -0.012, material: 'oak' },
      { id: 'door_corr_w_meeting', minX: 13.35, maxX: 15.35, minZ: 3.15, maxZ: 4.65, yTopRel: -0.012, material: 'oak' },
      { id: 'door_agent_know', minX: 8.35, maxX: 10.55, minZ: 5.65, maxZ: 7.15, yTopRel: -0.012, material: 'oak' },
      { id: 'door_office_aiclub', minX: 8.35, maxX: 10.55, minZ: -7.75, maxZ: -6.25, yTopRel: -0.012, material: 'walnut_floor' },
      // Spine East bevel cutout near Command Hub SE corner
      { id: 'spine_east_bevel', minX: 0.98, maxX: 1.68, minZ: 3.98, maxZ: 4.52, yTopRel: -0.004, material: 'oak' },
    ];
    for (const s of doorwayFloorSeals) {
      addFloorSlabSeal(sealGroup, mats, {
        id: s.id,
        floorY: this.floorY,
        minX: s.minX,
        maxX: s.maxX,
        minZ: s.minZ,
        maxZ: s.maxZ,
        yTopRel: s.yTopRel ?? -0.004,
        thickness: 0.34,
        material: s.material ?? 'oak',
      });
    }

    // 2. Knowledge Hub X=11.0 South end missing wall corner + baseboard closure (Z=15.22..16.36)
    addWallSectionWithWainscotSeal(sealGroup, mats, {
      id: 'kh_x11_south_corner',
      floorY: this.floorY,
      minX: 10.76,
      maxX: 11.24,
      minZ: 15.22,
      maxZ: 16.36,
      bottomYRel: -0.35,
      topYRel: 3.55,
      includeCoping: true,
    });

    // 2b. Spine-to-Wing corner T-junction vertical seals (X=-2.9, Z=-7.4 & Z=+6.65) + West facade narrow window sills
    addWallSectionWithWainscotSeal(sealGroup, mats, {
      id: 'spine_office_nw_corner_seam',
      floorY: this.floorY,
      minX: -3.18,
      maxX: -2.62,
      minZ: -7.72,
      maxZ: -6.72,
      bottomYRel: -0.35,
      topYRel: 3.66,
      includeCoping: true,
    });
    addWallSectionWithWainscotSeal(sealGroup, mats, {
      id: 'spine_agent_sw_corner_seam',
      floorY: this.floorY,
      minX: -3.18,
      maxX: -2.62,
      minZ: 6.22,
      maxZ: 7.08,
      bottomYRel: -0.35,
      topYRel: 3.66,
      includeCoping: true,
    });
    for (const westSill of [
      { id: 'west_showcase_window_sill', minZ: -9.35, maxZ: -8.35 },
      { id: 'west_hw_window_sill', minZ: 7.75, maxZ: 8.75 },
    ]) {
      addBaseboardRunSeal(sealGroup, mats, {
        id: westSill.id,
        floorY: this.floorY,
        minX: -16.25,
        maxX: -15.72,
        minZ: westSill.minZ,
        maxZ: westSill.maxZ,
        bottomYRel: -0.15,
        topYRel: 0.56,
        material: 'wainscot',
      });
    }

    // 3. Reception East portico outer return lower-base seals (closing 0.1m underside slits at X=20.75..21.95)
    for (const sideZ of [-1, 1] as const) {
      addBaseboardRunSeal(sealGroup, mats, {
        id: `rec_portico_outer_base_${sideZ < 0 ? 'north' : 'south'}`,
        floorY: this.floorY,
        minX: 20.75,
        maxX: 21.95,
        minZ: sideZ < 0 ? -5.42 : 4.22,
        maxZ: sideZ < 0 ? -4.22 : 5.42,
        bottomYRel: -0.36,
        topYRel: 0.45,
        material: 'wainscot',
      });
    }

    // 4. Brain Chamber perimeter ring & corner spandrel deck (seals circular moat & spandrel pockets cleanly under +0.73 dais)
    addAnnularFloorSeal(sealGroup, mats, {
      id: 'brain_rotunda_moat_ring',
      floorY: this.floorY,
      centerX: BRAIN_ANCHOR.x,
      centerZ: BRAIN_ANCHOR.z,
      innerRadius: 4.40,
      outerRadius: 6.50,
      yTopRel: -0.014,
      thickness: 0.36,
      material: 'granite',
    });
    addFloorSlabSeal(sealGroup, mats, {
      id: 'brain_chamber_spandrel_subfloor',
      floorY: this.floorY,
      minX: -17.45,
      maxX: -2.85,
      minZ: -6.85,
      maxZ: 6.55,
      yTopRel: -0.024,
      thickness: 0.36,
      material: 'oak',
    });

    // 5. Glass partition base tracks & flush doorway subfloors along X=-9.65 (Home/Agent & Showcase/Office)
    const glassTrackRuns: Array<{ id: string; minZ: number; maxZ: number }> = [
      { id: 'hw_agent_south', minZ: 6.30, maxZ: 10.48 },
      { id: 'hw_agent_north', minZ: 12.32, maxZ: 16.85 },
      { id: 'sc_office_north', minZ: -17.15, maxZ: -12.92 },
      { id: 'sc_office_south', minZ: -11.08, maxZ: -6.95 },
    ];
    for (const tr of glassTrackRuns) {
      addGlassFrameJunctionSeal(sealGroup, mats, {
        id: tr.id,
        floorY: this.floorY,
        minX: -9.76,
        maxX: -9.54,
        minZ: tr.minZ,
        maxZ: tr.maxZ,
        bottomYRel: -0.24,
        topYRel: 0.055,
      });
    }
    addFloorSlabSeal(sealGroup, mats, {
      id: 'hw_agent_partition_subfloor',
      floorY: this.floorY,
      minX: -9.95,
      maxX: -9.35,
      minZ: 6.30,
      maxZ: 16.85,
      yTopRel: -0.012,
      thickness: 0.34,
      material: 'oak',
    });
    addFloorSlabSeal(sealGroup, mats, {
      id: 'sc_office_partition_subfloor',
      floorY: this.floorY,
      minX: -9.95,
      maxX: -9.35,
      minZ: -17.15,
      maxZ: -6.95,
      yTopRel: -0.012,
      thickness: 0.34,
      material: 'oak',
    });

    // 6. Continuous Structural Subfloor Strips beneath all GLB walls & chamfered perimeter aprons
    // Sits cleanly at yRel=-0.022 (zero Z-fighting with finished planks at 0.0, eliminates all -9m wall-base crevices)
    const structuralSubfloors: Array<{
      id: string;
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      material?: 'oak' | 'walnut_floor' | 'granite' | 'stone_tile';
    }> = [
      // North-South Structural Wall Bands
      { id: 'wall_band_west_perim', minX: -16.45, maxX: -15.35, minZ: -16.85, maxZ: 16.45, material: 'oak' },
      { id: 'wall_band_spine_west', minX: -3.40, maxX: -1.55, minZ: -17.25, maxZ: 16.85, material: 'oak' },
      { id: 'wall_band_spine_east', minX: 0.90, maxX: 2.15, minZ: -17.25, maxZ: 16.85, material: 'oak' },
      { id: 'wall_band_front_divider', minX: 9.55, maxX: 11.55, minZ: -16.65, maxZ: 16.45, material: 'oak' },
      { id: 'wall_band_reception_west', minX: 15.35, maxX: 16.75, minZ: -7.45, maxZ: 7.05, material: 'stone_tile' },
      // East-West Structural Wall Bands
      { id: 'wall_band_north_perim', minX: -15.85, maxX: 16.35, minZ: -16.35, maxZ: -15.40, material: 'oak' },
      { id: 'wall_band_south_perim', minX: -15.85, maxX: 16.35, minZ: 15.25, maxZ: 16.20, material: 'oak' },
      { id: 'wall_band_sc_office_brain', minX: -16.25, maxX: -2.80, minZ: -7.65, maxZ: -6.70, material: 'oak' },
      { id: 'wall_band_hw_agent_brain', minX: -16.25, maxX: -2.80, minZ: 6.00, maxZ: 6.85, material: 'oak' },
      { id: 'wall_band_aiclub_hall', minX: 1.25, maxX: 18.85, minZ: -7.85, maxZ: -6.45, material: 'walnut_floor' },
      { id: 'wall_band_kh_hall', minX: 1.25, maxX: 18.85, minZ: 5.85, maxZ: 7.12, material: 'oak' },
      { id: 'wall_band_command_north', minX: 1.25, maxX: 21.65, minZ: -5.25, maxZ: -4.45, material: 'oak' },
      { id: 'wall_band_command_south', minX: 1.25, maxX: 21.65, minZ: 3.60, maxZ: 4.40, material: 'oak' },
      // East Wing straight perimeter overlaps Reception portico terrace safely inside east wall (maxX 21.05)
    ];
    for (const sb of structuralSubfloors) {
      addFloorSlabSeal(sealGroup, mats, {
        id: sb.id,
        floorY: this.floorY,
        minX: sb.minX,
        maxX: sb.maxX,
        minZ: sb.minZ,
        maxZ: sb.maxZ,
        yTopRel: -0.022,
        thickness: 0.38,
        material: sb.material ?? 'granite',
      });
    }

    // 6b. Exact 45-degree chamfered East Wing polygonal subfloors (zero exterior corner protrusion & zero interior gap)
    addPolygonFloorSlabSeal(sealGroup, mats, {
      id: 'east_wing_ne_subfloor',
      floorY: this.floorY,
      pointsXZ: [
        [15.50, -5.20],
        [21.05, -5.20],
        [21.05, -12.50],
        [17.10, -16.45],
        [15.50, -16.45],
      ],
      yTopRel: -0.022,
      thickness: 0.38,
      material: 'walnut_floor',
    });
    addPolygonFloorSlabSeal(sealGroup, mats, {
      id: 'east_wing_se_subfloor',
      floorY: this.floorY,
      pointsXZ: [
        [15.50, 5.20],
        [21.05, 5.20],
        [21.05, 11.90],
        [16.75, 16.20],
        [15.50, 16.20],
      ],
      yTopRel: -0.022,
      thickness: 0.38,
      material: 'oak',
    });

    // 7. Continuous Walnut Baseboard Shoes along West exterior wall seams inside Showcase & Home Workspace
    for (const seg of [
      { id: 'west_baseboard_showcase', minX: -16.12, maxX: -15.68, minZ: -15.40, maxZ: -7.10 },
      { id: 'west_baseboard_hw', minX: -16.12, maxX: -15.68, minZ: 6.50, maxZ: 15.40 },
    ]) {
      addBaseboardRunSeal(sealGroup, mats, {
        id: seg.id,
        floorY: this.floorY,
        minX: seg.minX,
        maxX: seg.maxX,
        minZ: seg.minZ,
        maxZ: seg.maxZ,
        bottomYRel: -0.24,
        topYRel: 0.14,
        material: 'wainscot',
      });
    }

    parent.add(sealGroup);
  }

  private onDoorStateChanged(_doorId: string, _isOpen: boolean): void {
    // Visual hinge angle smoothly animates in update(dt) driven by doorRegistry.step(dt)
  }

  getInteractiveMeshes(): THREE.Object3D[] {
    return Array.from(this.handles.values()).map((h) => h.hitBox);
  }

  update(_dt: number): void {
    for (const handle of this.handles.values()) {
      const frac = doorRegistry.getOpenFraction(handle.doorId);
      for (const p of handle.pivots) {
        const target = p.openAngleRad * frac;
        if (Math.abs(target - p.currentAngleRad) > 0.001) {
          p.currentAngleRad = target;
          p.pivot.rotation.y = target;
        }
      }
    }
  }

  dispose(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }
}
```

#### `client/atelier-planner/src/features/canvas/architecture/buildingGenerator.ts` (`L1-L181` of `181`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file · Dead orphaned procedural building generator — 0 callers across entire repo
- **On-Disk SHA-256:** `8a696cbe46d250dcf70ca95b1332ba9008fa107dfc712b47c993cec94c5a3154` · **LF SHA-256:** `8a696cbe46d250dcf70ca95b1332ba9008fa107dfc712b47c993cec94c5a3154`

```ts
import * as THREE from 'three';

// Premium Light Theme Materials
const wallMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.9, metalness: 0.0 });
const glassMat = new THREE.MeshPhysicalMaterial({
  color: 0xFFFFFF, transparent: true, opacity: 0.25, roughness: 0.1,
  transmission: 0, side: THREE.DoubleSide, ior: 1.5
});
const metalMat = new THREE.MeshStandardMaterial({ color: 0x2A2A2A, roughness: 0.4, metalness: 0.8 });
const concreteMat = new THREE.MeshStandardMaterial({ color: 0xE0CDA9, roughness: 0.8, metalness: 0.0 }); // Warm Oak Floor

export interface BuildingElements {
  floor: THREE.Mesh;
  brainLight: THREE.PointLight;
}

export function createBuilding(scene: THREE.Scene): BuildingElements {
  // Base Foundation Slab
  const floor = new THREE.Mesh(new THREE.BoxGeometry(75, 0.5, 45), concreteMat);
  floor.position.set(15, -0.25, 0);
  floor.receiveShadow = true;
  scene.add(floor);

  const brainLight = new THREE.PointLight(0x7C3AED, 5, 40);
  brainLight.position.set(15, 5, -15);
  scene.add(brainLight);

  // ==========================================
  // ARCHITECTURAL HELPERS
  // ==========================================
  const createWall = (x: number, z: number, w: number, d: number, h: number = 4) => {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    wall.position.set(x, h / 2, z);
    wall.castShadow = true; wall.receiveShadow = true;
    scene.add(wall);
    // Charcoal Trim at top and bottom
    const trimTop = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), metalMat);
    trimTop.position.set(x, h, z); scene.add(trimTop);
    const trimBot = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), metalMat);
    trimBot.position.set(x, 0.05, z); scene.add(trimBot);
  };

  const createGlassPartition = (x: number, z: number, w: number, d: number, h: number = 3.5) => {
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), glassMat);
    glass.position.set(x, h / 2, z);
    scene.add(glass);
    // Metal Frame
    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), metalMat);
    frameTop.position.set(x, h, z); scene.add(frameTop);
    const frameBot = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), metalMat);
    frameBot.position.set(x, 0.05, z); scene.add(frameBot);
  };

  const createRoom = (x: number, z: number, w: number, d: number, color: number, lightColor: number, lightIntensity: number = 2) => {
    // Raised Floor Platform
    const roomFloor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), new THREE.MeshStandardMaterial({color: 0xF5F1EA, roughness: 0.9}));
    roomFloor.position.set(x, 0.1, z);
    roomFloor.receiveShadow = true;
    scene.add(roomFloor);

    // Glowing Floor Edges (Perimeter strips)
    const stripMat = new THREE.MeshStandardMaterial({ color: color, emissive: color, emissiveIntensity: 0.8 });
    const stripH = 0.05; const stripY = 0.22; const t = 0.1;
    const s1 = new THREE.Mesh(new THREE.BoxGeometry(w, stripH, t), stripMat); s1.position.set(x, stripY, z + d/2); scene.add(s1);
    const s2 = new THREE.Mesh(new THREE.BoxGeometry(w, stripH, t), stripMat); s2.position.set(x, stripY, z - d/2); scene.add(s2);
    const s3 = new THREE.Mesh(new THREE.BoxGeometry(t, stripH, d), stripMat); s3.position.set(x + w/2, stripY, z); scene.add(s3);
    const s4 = new THREE.Mesh(new THREE.BoxGeometry(t, stripH, d), stripMat); s4.position.set(x - w/2, stripY, z); scene.add(s4);

    // Room Light
    const light = new THREE.PointLight(lightColor, lightIntensity, 30);
    light.position.set(x, 3.5, z);
    scene.add(light);
  };

  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    scene.add(m);
    return m;
  };

  // ==========================================
  // 1. OUTER ENVELOPE
  // ==========================================
  createWall(15, -20, 75, 0.5);
  createWall(15, 20, 75, 0.5);
  createWall(-22.5, 0, 0.5, 45);
  createWall(52.5, 0, 0.5, 45);

  // ==========================================
  // 2. CENTRAL SPINE & CORRIDORS
  // ==========================================
  createGlassPartition(5, 0, 0.1, 45);
  createGlassPartition(25, 0, 0.1, 45);

  // ==========================================
  // 3. CEO BRAIN CHAMBER
  // ==========================================
  const brainPlatform = addMesh(new THREE.CylinderGeometry(7, 7.5, 0.4, 64), new THREE.MeshStandardMaterial({color: 0x1C1C1C, roughness: 0.2, metalness: 0.5}), 15, 0.2, -15);
  brainPlatform.castShadow = true; brainPlatform.receiveShadow = true;
  addMesh(new THREE.CylinderGeometry(6, 6.5, 0.4, 64), new THREE.MeshStandardMaterial({color: 0x2A2A2A, roughness: 0.3, metalness: 0.5}), 15, 0.1, -15);
  
  const brainGlass = addMesh(new THREE.SphereGeometry(7.5, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), glassMat, 15, 0.6, -15);
  brainGlass.scale.y = 0.5; 

  createWall(15, -19.5, 20, 0.5, 5);

  // ==========================================
  // 4. LEFT WING
  // ==========================================
  createGlassPartition(-6, -7.5, 35, 0.1);
  createGlassPartition(-6, 7.5, 35, 0.1);
  
  createRoom(-13.5, -15, 15, 15, 0xC75D3F, 0xFFFFFF, 1.5); // Home
  createRoom(-13.5, 0, 15, 15, 0x059669, 0xFFFFFF, 1.5);   // Agent
  createRoom(-13.5, 15, 15, 15, 0x0EA5E9, 0xFFFFFF, 1.5);  // Knowledge

  // Home Workspace Props
  addMesh(new THREE.BoxGeometry(4, 0.1, 1.5), new THREE.MeshStandardMaterial({color: 0x4A4A4A}), -13.5, 0.8, -17).rotation.y = Math.PI / 4;
  addMesh(new THREE.BoxGeometry(2, 0.5, 1.5), new THREE.MeshStandardMaterial({color: 0xECE7DE}), -18, 0.3, -13); // Sofa

  // Agent Space Cubicles
  for(let i=-6; i<=6; i+=6) {
    addMesh(new THREE.BoxGeometry(0.1, 0.8, 2), glassMat, -13.5+i, 0.4, 0);
  }

  // Knowledge Hub Bookshelves
  for(let i=-10; i<=10; i+=5) {
    addMesh(new THREE.BoxGeometry(4, 2.5, 0.4), new THREE.MeshStandardMaterial({color: 0xECE7DE, roughness: 0.8}), i, 1.25, 19.5);
    addMesh(new THREE.BoxGeometry(3.8, 0.05, 0.3), metalMat, i, 1.0, 19.5);
    addMesh(new THREE.BoxGeometry(3.8, 0.05, 0.3), metalMat, i, 1.8, 19.5);
  }
  addMesh(new THREE.CylinderGeometry(1.5, 1.5, 0.1, 32), new THREE.MeshStandardMaterial({color: 0xECE7DE}), -13.5, 0.8, 15);

  // ==========================================
  // 5. RIGHT WING
  // ==========================================
  createGlassPartition(36, -7.5, 35, 0.1);
  createGlassPartition(36, 7.5, 35, 0.1);

  createRoom(36, -15, 15, 15, 0x0EA5E9, 0xFFFFFF, 1.5); // Showcase
  createRoom(36, 0, 15, 15, 0x7C3AED, 0xFFFFFF, 2);   // Office
  createRoom(36, 15, 15, 15, 0xC75D3F, 0xFFFFFF, 1.5); // AI Club

  addMesh(new THREE.BoxGeometry(14, 3, 0.1), new THREE.MeshStandardMaterial({color: 0x1C1C1C, emissive: 0x0EA5E9, emissiveIntensity: 0.4}), 36, 2.5, -19.8);
  
  // Office Floor Plants
  addMesh(new THREE.CylinderGeometry(0.3, 0.2, 0.5, 8), new THREE.MeshStandardMaterial({color: 0x2A2A2A, metalness: 0.8, roughness: 0.4}), 28, 0.25, -4);
  addMesh(new THREE.SphereGeometry(0.6, 8, 8), new THREE.MeshStandardMaterial({color: 0x059669, roughness: 0.8}), 28, 0.8, -4);

  // AI Club Sofa
  addMesh(new THREE.BoxGeometry(6, 0.4, 1.5), new THREE.MeshStandardMaterial({color: 0xECE7DE}), 34, 0.3, 15);
  addMesh(new THREE.BoxGeometry(1.5, 0.4, 4), new THREE.MeshStandardMaterial({color: 0xECE7DE}), 31, 0.3, 16);
  addMesh(new THREE.BoxGeometry(4, 0.5, 0.1), new THREE.MeshStandardMaterial({color: 0xC75D3F, emissive: 0xC75D3F, emissiveIntensity: 1.2}), 36, 2.5, 19.8);

  // ==========================================
  // 6. CENTRAL FRONT
  // ==========================================
  createGlassPartition(15, -5, 20, 0.1);
  createRoom(15, -2, 20, 10, 0x0EA5E9, 0xFFFFFF, 2.5); // Command Hub
  addMesh(new THREE.CylinderGeometry(2.5, 2.5, 0.8, 32, 1, false, 0, Math.PI), new THREE.MeshStandardMaterial({color: 0x1C1C1C, roughness: 0.1, metalness: 0.9}), 15, 0.5, -2).rotation.y = Math.PI;
  addMesh(new THREE.BoxGeometry(10, 2, 0.1), new THREE.MeshStandardMaterial({color: 0x1C1C1C, emissive: 0x0EA5E9, emissiveIntensity: 0.3}), 15, 2.5, -4.9);

  createGlassPartition(15, 5, 20, 0.1);
  createRoom(15, 10, 20, 10, 0xD97706, 0xFFFFFF, 2); // Meeting Room
  addMesh(new THREE.BoxGeometry(6, 0.1, 2), new THREE.MeshStandardMaterial({color: 0xECE7DE}), 15, 0.8, 10).castShadow = true;
  for(let i=-2; i<=2; i+=2) {
    [-1, 1].forEach(z => {
      addMesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), new THREE.MeshStandardMaterial({color: 0x1C1C1C}), 15 + i, 0.4, 10 + (1.5 * z));
    });
  }
  addMesh(new THREE.BoxGeometry(8, 2.5, 0.1), new THREE.MeshStandardMaterial({color: 0x1C1C1C, emissive: 0xD97706, emissiveIntensity: 0.3}), 15, 2.5, 4.9);

  createGlassPartition(15, 15, 20, 0.1);
  // RECEPTION
  addMesh(new THREE.CylinderGeometry(2, 2, 0.8, 32, 1, false, 0, Math.PI), new THREE.MeshStandardMaterial({color: 0xECE7DE, roughness: 0.8}), 15, 0.5, 18).rotation.y = Math.PI;
  addMesh(new THREE.CylinderGeometry(2.1, 2.1, 0.02, 32, 1, false, 0, Math.PI), metalMat, 15, 0.9, 18).rotation.y = Math.PI;
  addMesh(new THREE.BoxGeometry(2, 0.5, 0.1), new THREE.MeshStandardMaterial({color: 0xC75D3F, emissive: 0xC75D3F, emissiveIntensity: 1.0}), 15, 1.3, 18.1);

  return { floor, brainLight };
}
```

#### `client/atelier-planner/src/features/canvas/architecture/MaterialTheme.ts` (`L1-L367` of `367`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `8a4b709114c7dec8e3ac30d97a91cb378e66080d6a56e2f11b4be876c277f3a9` · **LF SHA-256:** `b9dc50f133acc1b87502bc875b8d7aecd349222324b9474ab330a8aedd700051`

```ts
import * as THREE from 'three';
import { BRAIN_ANCHOR, ROOM_ZONES } from './SpatialConfig';
import { getPBRTextures } from './PBRTextures';

const M = (color: number, rough = 0.85, metal = 0.0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, envMapIntensity: 0.35, ...extra });

function texturedStd(
  tex: { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture },
  color: number,
  rough = 1.0,
  metal = 0.0,
  normalScale = 0.65,
  extra: THREE.MeshStandardMaterialParameters = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: tex.roughnessMap,
    roughness: rough,
    metalness: metal,
    envMapIntensity: 0.32,
    ...extra,
  });
}

function createMaterialRegistry() {
  const pbr = getPBRTextures();
  return {
    wall:      texturedStd(pbr.sandstone, 0xFFF3E4, 0.92, 0.0, 0.55, { envMapIntensity: 0.25 }),
    wallDark:  texturedStd(pbr.stoneDark, 0xFFFFFF, 0.88, 0.0, 0.60, { envMapIntensity: 0.25 }),
    coping:    texturedStd(pbr.coping, 0xFFF7EA, 0.86, 0.0, 0.50, { envMapIntensity: 0.28 }),
    floor:     texturedStd(pbr.oak, 0xFFFFFF, 0.78, 0.02, 0.55, { envMapIntensity: 0.30 }),
    floorDark: texturedStd(pbr.walnut, 0xFFFFFF, 0.72, 0.03, 0.55, { envMapIntensity: 0.30 }),
    wood:      texturedStd(pbr.oak, 0xE8C8A5, 0.68, 0.02, 0.45),
    woodDark:  texturedStd(pbr.walnut, 0xDFC4AE, 0.64, 0.04, 0.45),
    desk:      texturedStd(pbr.walnut, 0xE2C4AE, 0.62, 0.05, 0.40),
    deskTop:   texturedStd(pbr.oak, 0xF5DFC4, 0.58, 0.04, 0.35),
    table:     texturedStd(pbr.oak, 0xE8C5A0, 0.64, 0.02, 0.40),
    chair:     texturedStd(pbr.fabric, 0xD2C7C0, 0.92, 0.03, 0.45),
    fabric:    texturedStd(pbr.fabric, 0xE5D8CE, 0.95, 0.0, 0.50),
    metal:     M(0x3D3632, 0.36, 0.82, { envMapIntensity: 0.65 }),
    brass:     M(0xB88A4C, 0.32, 0.85, { envMapIntensity: 0.70 }),
    boardSurface: M(0xEAE3D7, 0.88, 0.0, { envMapIntensity: 0.20 }),
    glass:     new THREE.MeshPhysicalMaterial({ color: 0xBDD0DC, transparent: true, opacity: 0.36, roughness: 0.10, metalness: 0.08, clearcoat: 0.6, envMapIntensity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
    screen:    M(0x07131A, 0.25, 0.35, { emissive: 0x5FE7F2, emissiveIntensity: 0.9, envMapIntensity: 0.5 }),
    brain:     M(0x7F5BB2, 0.26, 0.35, { emissive: 0xA75FFF, emissiveIntensity: 1.25, envMapIntensity: 0.65 }),
    brainStone: texturedStd(pbr.brainStone, 0xFFFFFF, 0.72, 0.08, 0.65),
    plant:     texturedStd(pbr.foliage, 0xDCECC8, 0.88, 0.0, 0.45),
    pot:       texturedStd(pbr.stoneDark, 0xD48358, 0.82, 0.0, 0.35),
    stone:     texturedStd(pbr.stonePath, 0xF0E6D8, 0.88, 0.0, 0.60, { envMapIntensity: 0.28 }),
    default:   texturedStd(pbr.sandstone, 0xE6D1B8, 0.85, 0.0, 0.40),
    painted:   new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.84, metalness: 0.02, envMapIntensity: 0.28 }),
  };
}

export const AtelierWarmMaterials = createMaterialRegistry();

const BOOK_MATS = [0x824334, 0x5D3E2D, 0x4E6851, 0x3D5573, 0xA67546, 0x6F4660].map(c => M(c, 0.82));

// [castShadow, receiveShadow] per role — glass/screens/floors never cast solid shadows
const SHADOW_POLICY: Record<string, [boolean, boolean]> = {
  glass: [false, false], screen: [false, true], floor: [false, true], floorDark: [false, true],
};

const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

function classify(name: string): string | null {
  if (/brain|neuron|neural|core_/.test(name)) return 'brain';
  if (/monitor|screen|display|tv|panel_led|led/.test(name)) return 'screen';
  if (/glass|window/.test(name)) return 'glass';
  if (/plant|leaf|foliage/.test(name)) return 'plant';
  if (/pot|planter/.test(name)) return 'pot';
  if (/book/.test(name)) return 'book';
  if (/sofa|couch|lounge|cushion/.test(name)) return 'fabric';
  if (/chair|seat|stool/.test(name)) return 'chair';
  if (/desk|counter|reception/.test(name)) return 'desk';
  if (/table/.test(name)) return 'table';
  if (/shelf|cabinet|wardrobe|locker/.test(name)) return 'woodDark';
  if (/door/.test(name)) return 'woodDark';
  if (/metal|frame|leg|handle|trim|rail/.test(name)) return 'metal';
  if (/floor|ground|carpet|rug/.test(name)) return 'floor';
  if (/wall|ceiling|column|beam|partition|roof|facade/.test(name)) return 'wall';
  if (/wood|oak|walnut/.test(name)) return 'wood';
  return null;
}

/**
 * World-space triplanar + room-aware PBR shader for the merged Tripo GLB building.
 * Why triplanar instead of raw TEXCOORD_0:
 *   Tripo auto-generated 1000+ micro UV islands with random orientations, so direct
 *   UV tiling twists wood/stone grains across every triangle. World-space triplanar
 *   projection yields uniform texel density, crisp oak/walnut planks, sandstone
 *   masonry courses, coping caps, wainscot trim, dark stone foundation, Brain Core
 *   violet stonework, AND uses the baked Tripo luminance to preserve window frames
 *   and crevice AO.
 */
function createBuildingPBRMaterial(
  origMap: THREE.Texture | null,
  floorY: number,
  brainCenter: THREE.Vector3,
  brainRadius: number,
): THREE.MeshStandardMaterial {
  const pbr = getPBRTextures();
  const aiClub = ROOM_ZONES.find(z => z.id === 'ai_club');
  const reception = ROOM_ZONES.find(z => z.id === 'reception');

  if (origMap) {
    origMap.colorSpace = THREE.SRGBColorSpace;
    origMap.needsUpdate = true;
  }

  const mat = new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    map: origMap,
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.26,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorY = { value: floorY };
    shader.uniforms.uBrainCenter = { value: new THREE.Vector2(brainCenter.x, brainCenter.z) };
    shader.uniforms.uBrainRadius = { value: brainRadius };
    shader.uniforms.uAiClubBounds = {
      value: new THREE.Vector4(aiClub?.minX ?? 1, aiClub?.maxX ?? 22.5, aiClub?.minZ ?? -16.5, aiClub?.maxZ ?? -8),
    };
    shader.uniforms.uRecBounds = {
      value: new THREE.Vector4(reception?.minX ?? 15, reception?.maxX ?? 22.5, reception?.minZ ?? -7.5, reception?.maxZ ?? 7.5),
    };
    shader.uniforms.uHasTripoMap = { value: origMap ? 1.0 : 0.0 };
    shader.uniforms.uSandMap = { value: pbr.sandstone.map };
    shader.uniforms.uSandNorm = { value: pbr.sandstone.normalMap };
    shader.uniforms.uCopingMap = { value: pbr.coping.map };
    shader.uniforms.uOakMap = { value: pbr.oak.map };
    shader.uniforms.uOakNorm = { value: pbr.oak.normalMap };
    shader.uniforms.uWalnutMap = { value: pbr.walnut.map };
    shader.uniforms.uStoneDarkMap = { value: pbr.stoneDark.map };
    shader.uniforms.uBrainMap = { value: pbr.brainStone.map };
    shader.uniforms.uStonePathMap = { value: pbr.stonePath.map };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAtelierWorldPos;
varying vec3 vAtelierWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 atelierWp = modelMatrix * vec4( transformed, 1.0 );
vAtelierWorldPos = atelierWp.xyz;
vAtelierWorldNorm = normalize( mat3( modelMatrix ) * objectNormal );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAtelierWorldPos;
varying vec3 vAtelierWorldNorm;
uniform float uFloorY;
uniform vec2 uBrainCenter;
uniform float uBrainRadius;
uniform vec4 uAiClubBounds;
uniform vec4 uRecBounds;
uniform float uHasTripoMap;
uniform sampler2D uSandMap;
uniform sampler2D uSandNorm;
uniform sampler2D uCopingMap;
uniform sampler2D uOakMap;
uniform sampler2D uOakNorm;
uniform sampler2D uWalnutMap;
uniform sampler2D uStoneDarkMap;
uniform sampler2D uBrainMap;
uniform sampler2D uStonePathMap;

vec2 pickPlanarUV(vec3 wp, vec3 n, float scale) {
  vec3 an = abs(n);
  if (an.y >= an.x && an.y >= an.z) return wp.xz * scale;
  if (an.x >= an.z) return wp.zy * scale;
  return wp.xy * scale;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 aPos = vAtelierWorldPos;
vec3 aNorm = normalize(vAtelierWorldNorm);
float yRel = aPos.y - uFloorY;
float tripoLum = uHasTripoMap > 0.5 ? dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)) : 0.65;

float distBrain = length(aPos.xz - uBrainCenter);
float inBrain = 1.0 - smoothstep(uBrainRadius - 0.6, uBrainRadius + 0.4, distBrain);
float inAiClub = step(uAiClubBounds.x, aPos.x) * step(aPos.x, uAiClubBounds.y)
               * step(uAiClubBounds.z, aPos.z) * step(aPos.z, uAiClubBounds.w);
float inRec = step(uRecBounds.x, aPos.x) * step(aPos.x, uRecBounds.y)
            * step(uRecBounds.z, aPos.z) * step(aPos.z, uRecBounds.w);

vec2 wallUv = pickPlanarUV(aPos, aNorm, 0.17);
vec2 normUv = wallUv;
bool sampleOakNorm = false;

vec3 matCol;
float zoneRough = 0.85;
float isWindowRecess = 0.0;

if (aNorm.y > 0.58) {
  normUv = aPos.xz * 0.28;
  if (yRel < 1.05) {
    sampleOakNorm = true;
    vec3 floorMat = texture2D(uOakMap, normUv).rgb;
    if (inAiClub > 0.01) floorMat = mix(floorMat, texture2D(uWalnutMap, normUv).rgb, inAiClub);
    if (inRec > 0.01) floorMat = mix(floorMat, texture2D(uStonePathMap, aPos.xz * 0.30).rgb, inRec);
    if (inBrain > 0.01) floorMat = mix(floorMat, texture2D(uBrainMap, aPos.xz * 0.22).rgb, inBrain);
    float daisMask = smoothstep(0.45, 0.65, yRel) * (1.0 - smoothstep(0.88, 1.05, yRel));
    floorMat = mix(floorMat, floorMat * vec3(1.12, 1.02, 1.24), daisMask * inBrain);
    matCol = floorMat;
    zoneRough = mix(0.60, 0.72, max(inBrain, inRec));
  } else if (yRel > 2.2) {
    vec3 copingCol = texture2D(uCopingMap, aPos.xz * 0.22).rgb;
    matCol = inBrain > 0.01
      ? mix(copingCol, texture2D(uBrainMap, aPos.xz * 0.22).rgb * 1.15, inBrain * 0.7)
      : copingCol;
    zoneRough = 0.80;
  } else {
    matCol = texture2D(uCopingMap, aPos.xz * 0.22).rgb * 0.94;
    zoneRough = 0.82;
  }
} else if (aNorm.y < -0.58) {
  matCol = texture2D(uStoneDarkMap, aPos.xz * 0.20).rgb * 1.15;
  zoneRough = 0.90;
} else {
  vec3 sandCol = texture2D(uSandMap, wallUv).rgb;
  if (yRel < -0.35) {
    float baseBand = 1.0 - smoothstep(1.2, 2.6, aPos.y);
    matCol = baseBand > 0.01
      ? mix(sandCol * 0.95, texture2D(uStoneDarkMap, pickPlanarUV(aPos, aNorm, 0.20)).rgb, baseBand)
      : sandCol * 0.95;
    float corniceBand = 1.0 - smoothstep(0.0, 0.55, abs(yRel + 0.55));
    if (corniceBand > 0.01) {
      matCol = mix(matCol, texture2D(uCopingMap, pickPlanarUV(aPos, aNorm, 0.22)).rgb, corniceBand * 0.75);
    }
    zoneRough = mix(0.84, 0.88, baseBand);
  } else if (yRel < 0.72) {
    vec3 wainscot = texture2D(uWalnutMap, wallUv).rgb * 1.05;
    matCol = inBrain > 0.01
      ? mix(wainscot, texture2D(uBrainMap, pickPlanarUV(aPos, aNorm, 0.22)).rgb, inBrain)
      : wainscot;
    zoneRough = 0.68;
  } else {
    matCol = inBrain > 0.01
      ? mix(sandCol, texture2D(uBrainMap, pickPlanarUV(aPos, aNorm, 0.22)).rgb * 1.25, inBrain * 0.78)
      : sandCol;
    zoneRough = mix(0.86, 0.74, inBrain);
  }

  if (uHasTripoMap > 0.5 && yRel < 4.4) {
    isWindowRecess = 1.0 - smoothstep(0.08, 0.28, tripoLum);
    vec3 windowGlaze = vec3(0.09, 0.13, 0.17);
    matCol = mix(matCol, windowGlaze, isWindowRecess * 0.82);
    zoneRough = mix(zoneRough, 0.24, isWindowRecess * 0.80);
  }
}

float aoMod = mix(0.76, 1.04, smoothstep(0.18, 0.62, tripoLum));
float cornerAo = (abs(aNorm.y) < 0.58 && yRel >= 0.0 && yRel < 0.45) ? mix(0.78, 1.0, yRel / 0.45) : 1.0;
diffuseColor.rgb = matCol * mix(aoMod, 1.0, isWindowRecess * 0.7) * cornerAo;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(zoneRough, 0.18, 0.96);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
vec3 triNormSample = (sampleOakNorm
  ? texture2D(uOakNorm, normUv).rgb
  : texture2D(uSandNorm, wallUv).rgb) * 2.0 - 1.0;
vec3 worldPerturb = vec3(triNormSample.x * 0.16, 0.0, triNormSample.y * 0.16);
normal = normalize(normal + (viewMatrix * vec4(worldPerturb, 0.0)).xyz);`,
      );
  };

  mat.customProgramCacheKey = () => `atelier-building-pbr-v5-${floorY.toFixed(2)}`;
  return mat;
}

export interface MaterialThemeOptions {
  softwareRenderer?: boolean;
}

export function applyMaterialTheme(
  model: THREE.Object3D,
  floorY = 10.685,
  options?: MaterialThemeOptions,
) {
  model.updateMatrixWorld(true);

  const brainC = new THREE.Vector3(BRAIN_ANCHOR.x, floorY, BRAIN_ANCHOR.z);
  const brainR = 6.45;

  const modelBox = new THREE.Box3().setFromObject(model);
  const modelSize = modelBox.getSize(new THREE.Vector3());

  let unclassified = 0; const samples: string[] = [];
  const _box = new THREE.Box3(); const _size = new THREE.Vector3(); const _wp = new THREE.Vector3();

  model.traverse(node => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const name = (mesh.name || '').toLowerCase();
    let role = classify(name);

    if (!role) {
      _box.setFromObject(mesh); _box.getSize(_size); mesh.getWorldPosition(_wp);
      const isBigMerged = _size.x > modelSize.x * 0.6 && _size.z > modelSize.z * 0.6;
      if (isBigMerged) {
        const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const origMap = origMat && 'map' in origMat ? (origMat as THREE.MeshStandardMaterial).map : null;
        if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
        if (options?.softwareRenderer) {
          if (origMap) {
            origMap.colorSpace = THREE.SRGBColorSpace;
            origMap.needsUpdate = true;
          }
          mesh.material = new THREE.MeshLambertMaterial({
            color: origMap ? 0xFFFFFF : 0xE6D1B8,
            map: origMap,
            side: THREE.DoubleSide,
          });
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          return;
        }
        mesh.material = createBuildingPBRMaterial(origMap, floorY, brainC, brainR);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return;
      }
      const flat = _size.y < 0.15 && _size.x * _size.z > 4;
      if (flat && _box.min.y < floorY + 0.35) role = 'floor';
      else if (flat && _box.min.y > floorY + 1.8) role = 'wall';
      else if (Math.min(_size.x, _size.z) < 0.35 && _size.y > 1.5 && Math.max(_size.x, _size.z) > 2) role = 'wall';
      else if (_size.y < 0.9 && _size.x > 1.2 && _size.z > 0.5 && _wp.y > floorY + 0.3 && _wp.y < floorY + 0.9) role = 'desk';
    }

    if (!role) {
      role = 'default'; unclassified++;
      if (samples.length < 12 && name) samples.push(name);
    }

    mesh.material = role === 'book'
      ? BOOK_MATS[hash(mesh.name) % BOOK_MATS.length]
      : (AtelierWarmMaterials as Record<string, THREE.Material>)[role];
    const [cast, recv] = options?.softwareRenderer ? [false, false] : (SHADOW_POLICY[role] ?? [true, true]);
    mesh.castShadow = cast; mesh.receiveShadow = recv;
  });

  console.log(`Material Theme v4 applied (PBR triplanar + baked window/AO detail + Brain Core zone @ floorY=${floorY.toFixed(3)}). Unclassified: ${unclassified}`,
    samples.length ? `Rename these meshes for better mapping: ${samples.join(', ')}` : '');
}
```

#### `client/atelier-planner/src/features/canvas/architecture/PBRTextures.ts` (`L1-L441` of `441`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `14879adcc8bbbf64a2116acf12aeea04ac97d4f569abdfcf3b07242cbd9df136` · **LF SHA-256:** `97baf067d9a9311662ce5678bbe7697e3ab99876136d7fff20c0d5acf011f826`

```ts
import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const TEX_SIZE = 512;

function hash2d(x: number, y: number, seed = 17): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function makeTexture(
  drawColor: (ctx: CanvasRenderingContext2D, size: number) => void,
  drawHeight: (height: Float32Array, rough: Float32Array, size: number) => void,
  repeat = 1,
  normalStrength = 2.2,
): PBRTextureSet {
  const size = TEX_SIZE;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  drawColor(cCtx, size);

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  rough.fill(0.75);
  drawHeight(height, rough, size);

  // Convert height field into tangent-space Normal map (NoColorSpace) + Roughness map (NoColorSpace)
  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const idx = y * size + x;
      const dx = (height[y * size + xp] - height[y * size + xm]) * normalStrength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * normalStrength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);
      const p = idx * 4;
      nImg.data[p] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      nImg.data[p + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      nImg.data[p + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      nImg.data[p + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(rough[idx] * 255)));
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  map.anisotropy = 4;
  map.userData.sharedPBR = true;

  const normalMap = new THREE.CanvasTexture(normCanvas);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(repeat, repeat);
  normalMap.anisotropy = 4;
  normalMap.userData.sharedPBR = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeat, repeat);
  roughnessMap.anisotropy = 4;
  roughnessMap.userData.sharedPBR = true;

  return { map, normalMap, roughnessMap };
}

function createWoodTextureSet(
  palette: { base: [number, number, number]; alt: [number, number, number]; groove: [number, number, number]; roughBase: number },
  plankCount = 8,
  seed = 101,
): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      const plankW = size / plankCount;
      for (let col = 0; col < plankCount; col++) {
        const rows = 2;
        const offset = (col % 2) * (size / (rows * 2));
        for (let seg = -1; seg <= rows; seg++) {
          const y0 = Math.floor(seg * (size / rows) + offset);
          const y1 = Math.floor((seg + 1) * (size / rows) + offset);
          const tone = hash2d(col, seg + 5, seed);
          const mix = tone * 0.45;
          const r = Math.round(palette.base[0] * (1 - mix) + palette.alt[0] * mix);
          const g = Math.round(palette.base[1] * (1 - mix) + palette.alt[1] * mix);
          const b = Math.round(palette.base[2] * (1 - mix) + palette.alt[2] * mix);
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(col * plankW, y0, plankW, y1 - y0);

          // Wood grain fibers along plank length
          for (let f = 0; f < 18; f++) {
            const gx = col * plankW + hash2d(col * 31 + f, seg, seed + 3) * plankW;
            const alpha = 0.04 + hash2d(f, col, seed + 9) * 0.07;
            ctx.fillStyle = f % 2 === 0 ? `rgba(40,22,10,${alpha})` : `rgba(255,230,195,${alpha * 0.7})`;
            ctx.fillRect(gx, y0, 1 + (f % 3), y1 - y0);
          }

          // Cross-seam joint
          ctx.fillStyle = `rgb(${palette.groove[0]},${palette.groove[1]},${palette.groove[2]})`;
          ctx.fillRect(col * plankW, y0, plankW, 3);
        }
        // Vertical seam groove
        ctx.fillStyle = `rgb(${palette.groove[0]},${palette.groove[1]},${palette.groove[2]})`;
        ctx.fillRect(col * plankW, 0, 3, size);
      }
    },
    (height, rough, size) => {
      const plankW = size / plankCount;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const col = Math.floor(x / plankW);
          const lx = x % plankW;
          const offset = (col % 2) * (size / 4);
          const ly = (y - offset + size) % (size / 2);
          const isSeam = lx < 3 || ly < 3;
          const grain = Math.sin(x * 0.35 + Math.sin(y * 0.04 + col) * 2.5) * 0.12;
          const micro = (hash2d(x >> 1, y >> 2, seed) - 0.5) * 0.08;
          const idx = y * size + x;
          height[idx] = isSeam ? 0.15 : 0.75 + grain + micro;
          rough[idx] = isSeam ? 0.92 : Math.max(0.35, Math.min(0.95, palette.roughBase + grain * 0.15 + micro));
        }
      }
    },
    1,
    2.6,
  );
}

function createStoneTextureSet(
  palette: { base: [number, number, number]; alt: [number, number, number]; mortar: [number, number, number]; roughBase: number },
  rows = 6,
  cols = 4,
  seed = 202,
): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      const rowH = size / rows;
      const colW = size / cols;
      ctx.fillStyle = `rgb(${palette.mortar[0]},${palette.mortar[1]},${palette.mortar[2]})`;
      ctx.fillRect(0, 0, size, size);

      for (let r = 0; r < rows; r++) {
        const stagger = (r % 2) * (colW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = Math.round(c * colW + stagger);
          const y = Math.round(r * rowH);
          const w = Math.round(colW);
          const h = Math.round(rowH);
          const t = hash2d(c + 10, r + 10, seed);
          const cr = Math.round(palette.base[0] * (1 - t * 0.35) + palette.alt[0] * (t * 0.35));
          const cg = Math.round(palette.base[1] * (1 - t * 0.35) + palette.alt[1] * (t * 0.35));
          const cb = Math.round(palette.base[2] * (1 - t * 0.35) + palette.alt[2] * (t * 0.35));
          ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
          ctx.fillRect(x + 2, y + 2, w - 4, h - 4);

          // Top subtle stone bevel highlight
          ctx.fillStyle = 'rgba(255,244,225,0.08)';
          ctx.fillRect(x + 2, y + 2, w - 4, 2);

          // Mineral speckles inside block
          for (let s = 0; s < 14; s++) {
            const sx = x + 4 + hash2d(c * 17 + s, r, seed + 5) * (w - 8);
            const sy = y + 4 + hash2d(r * 19 + s, c, seed + 7) * (h - 8);
            ctx.fillStyle = s % 2 === 0 ? 'rgba(30,20,12,0.06)' : 'rgba(255,245,230,0.06)';
            ctx.fillRect(sx, sy, 3, 2);
          }
        }
      }
    },
    (height, rough, size) => {
      const rowH = size / rows;
      const colW = size / cols;
      for (let y = 0; y < size; y++) {
        const r = Math.floor(y / rowH);
        const ly = y - r * rowH;
        const stagger = (r % 2) * (colW * 0.5);
        for (let x = 0; x < size; x++) {
          const sx = (x - stagger + size) % colW;
          const isMortar = ly < 3 || ly > rowH - 2 || sx < 3 || sx > colW - 2;
          const grain = (hash2d(x >> 1, y >> 1, seed + 13) - 0.5) * 0.14;
          const idx = y * size + x;
          height[idx] = isMortar ? 0.18 : 0.78 + grain;
          rough[idx] = isMortar ? 0.96 : Math.max(0.55, Math.min(0.98, palette.roughBase + grain * 0.2));
        }
      }
    },
    1,
    2.4,
  );
}

function createFabricTextureSet(): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      ctx.fillStyle = '#473D39';
      ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 4) {
        for (let x = 0; x < size; x += 4) {
          const checker = ((x >> 2) + (y >> 2)) & 1;
          const jitter = hash2d(x >> 2, y >> 2, 77) * 0.08;
          ctx.fillStyle = checker
            ? `rgba(255,238,220,${0.05 + jitter})`
            : `rgba(18,12,10,${0.08 + jitter})`;
          ctx.fillRect(x, y, 3, 3);
        }
      }
    },
    (height, rough, size) => {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const weave = Math.sin(x * 0.78) * Math.sin(y * 0.78) * 0.18;
          const idx = y * size + x;
          height[idx] = 0.6 + weave;
          rough[idx] = Math.min(0.98, 0.88 + weave * 0.15);
        }
      }
    },
    2,
    1.5,
  );
}

function createGrassTextureSet(): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      ctx.fillStyle = '#4E743D';
      ctx.fillRect(0, 0, size, size);
      // Natural organic meadow patches
      for (let i = 0; i < 650; i++) {
        const px = hash2d(i, 1, 303) * size;
        const py = hash2d(i, 2, 303) * size;
        const rad = 6 + hash2d(i, 3, 303) * 18;
        const variant = hash2d(i, 4, 303);
        ctx.fillStyle = variant > 0.66
          ? 'rgba(116,158,76,0.20)'
          : variant > 0.33
            ? 'rgba(56,92,42,0.22)'
            : 'rgba(142,174,84,0.14)';
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      // Fine grass blades
      for (let i = 0; i < 1600; i++) {
        const bx = hash2d(i, 7, 404) * size;
        const by = hash2d(i, 8, 404) * size;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(164,196,98,0.32)' : 'rgba(38,66,28,0.28)';
        ctx.fillRect(bx, by, 2, 5);
      }
    },
    (height, rough, size) => {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const n = hash2d(x >> 1, y >> 1, 505);
          const idx = y * size + x;
          height[idx] = 0.45 + n * 0.45;
          rough[idx] = 0.86 + n * 0.12;
        }
      }
    },
    10,
    1.8,
  );
}

export interface PBRRegistry {
  sandstone: PBRTextureSet;
  coping: PBRTextureSet;
  stoneDark: PBRTextureSet;
  brainStone: PBRTextureSet;
  oak: PBRTextureSet;
  walnut: PBRTextureSet;
  fabric: PBRTextureSet;
  grass: PBRTextureSet;
  stonePath: PBRTextureSet;
  foliage: PBRTextureSet;
  soil: PBRTextureSet;
  granite: PBRTextureSet;
}

let cachedRegistry: PBRRegistry | null = null;

export function getPBRTextures(): PBRRegistry {
  if (cachedRegistry) return cachedRegistry;
  cachedRegistry = {
    sandstone: createStoneTextureSet(
      { base: [206, 174, 138], alt: [188, 152, 114], mortar: [148, 118, 88], roughBase: 0.84 },
      8, 4, 211,
    ),
    coping: createStoneTextureSet(
      { base: [220, 192, 156], alt: [204, 174, 138], mortar: [152, 126, 98], roughBase: 0.78 },
      4, 4, 223,
    ),
    stoneDark: createStoneTextureSet(
      { base: [88, 72, 62], alt: [70, 56, 48], mortar: [44, 34, 29], roughBase: 0.86 },
      6, 4, 239,
    ),
    brainStone: createStoneTextureSet(
      { base: [56, 39, 78], alt: [44, 30, 64], mortar: [84, 56, 118], roughBase: 0.66 },
      6, 4, 251,
    ),
    oak: createWoodTextureSet(
      { base: [192, 134, 84], alt: [172, 114, 68], groove: [116, 74, 42], roughBase: 0.62 },
      8, 107,
    ),
    walnut: createWoodTextureSet(
      { base: [92, 60, 44], alt: [74, 48, 34], groove: [46, 28, 20], roughBase: 0.56 },
      8, 113,
    ),
    fabric: createFabricTextureSet(),
    grass: createGrassTextureSet(),
    stonePath: createStoneTextureSet(
      { base: [168, 154, 134], alt: [142, 128, 110], mortar: [96, 86, 74], roughBase: 0.88 },
      6, 6, 277,
    ),
    foliage: makeTexture(
      (ctx, size) => {
        ctx.fillStyle = '#4B7B42';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 500; i++) {
          const x = hash2d(i, 1, 601) * size;
          const y = hash2d(i, 2, 601) * size;
          const r = 8 + hash2d(i, 3, 601) * 18;
          ctx.fillStyle = i % 2 === 0 ? 'rgba(128,176,84,0.22)' : 'rgba(34,64,28,0.22)';
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      },
      (height, rough, size) => {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const n = hash2d(x >> 2, y >> 2, 607);
            const idx = y * size + x;
            height[idx] = 0.4 + n * 0.5;
            rough[idx] = 0.82 + n * 0.14;
          }
        }
      },
      1,
      1.6,
    ),
    soil: makeTexture(
      (ctx, size) => {
        ctx.fillStyle = '#3F2D21';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 950; i++) {
          const x = hash2d(i, 1, 701) * size;
          const y = hash2d(i, 2, 701) * size;
          const rad = 2 + hash2d(i, 3, 701) * 9;
          ctx.fillStyle = i % 3 === 0 ? 'rgba(88,62,44,0.28)' : i % 3 === 1 ? 'rgba(38,26,18,0.34)' : 'rgba(104,78,54,0.18)';
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      },
      (height, rough, size) => {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const n = hash2d(x >> 1, y >> 1, 709);
            const idx = y * size + x;
            height[idx] = 0.35 + n * 0.55;
            rough[idx] = 0.88 + n * 0.1;
          }
        }
      },
      4,
      2.2,
    ),
    granite: makeTexture(
      (ctx, size) => {
        ctx.fillStyle = '#757068';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 1200; i++) {
          const x = hash2d(i, 1, 809) * size;
          const y = hash2d(i, 2, 809) * size;
          const rad = 2 + hash2d(i, 3, 809) * 10;
          ctx.fillStyle = i % 4 === 0 ? 'rgba(205,198,186,0.20)' : i % 4 === 1 ? 'rgba(54,52,48,0.25)' : 'rgba(138,132,122,0.22)';
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      },
      (height, rough, size) => {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const n = hash2d(x >> 1, y >> 1, 821);
            const idx = y * size + x;
            height[idx] = 0.35 + n * 0.6;
            rough[idx] = 0.78 + n * 0.18;
          }
        }
      },
      2,
      2.4,
    ),
  };
  return cachedRegistry;
}

export function disposePBRTextures(): void {
  if (!cachedRegistry) return;
  Object.values(cachedRegistry).forEach((set: PBRTextureSet) => {
    set.map.dispose();
    set.normalMap.dispose();
    set.roughnessMap.dispose();
  });
  cachedRegistry = null;
}
```

#### `client/atelier-planner/src/features/canvas/architecture/GlassArchitecture.ts` (`L1-L711` of `711`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `fd9cf3a15ad0882b6654af6e5a020808b36e5fadc7210455d58e1c97313b60a9` · **LF SHA-256:** `43714fd7ac2adba48c428c431b8b4e08f0addd2b622033d10586559573f670ba`

```ts
import * as THREE from 'three';
import { AUTHORITATIVE_DOORS } from '../../simulation/doorGraph';
import { glassLibrary } from '../materials/GlassPresets';
import { BRAIN_ANCHOR } from './SpatialConfig';
import { WallSurfaceIndex } from './WallSurfaceIndex';

interface DetectedOpening {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  tangent: THREE.Vector3;
  width: number;
  height: number;
  rotY: number;
}

export interface ReceptionSignHandle {
  group: THREE.Group;
  updateLighting: (nightFactor: number) => void;
}

/**
 * Architectural wall-mounted backlit `AtelierOS` sign installed directly behind the
 * receptionist on Reception's center west dividing wall (x ≈ 16.56, z = 0).
 */
export function buildReceptionBrandSign(floorY: number): ReceptionSignHandle {
  const group = new THREE.Group();
  group.name = 'ReceptionAtelierBrandSign';
  group.userData.isArchitecturalAddition = true;
  // Mount flush on East face (+X) of the x≈16.44 Reception dividing wall, above curved desk & seated Robin
  group.position.set(16.56, floorY + 2.02, 0.0);
  group.rotation.y = Math.PI / 2;

  const boardW = 2.52;
  const boardH = 0.80;

  // Dark walnut / charcoal architectural backboard
  const backMat = new THREE.MeshStandardMaterial({
    color: 0x221b17,
    roughness: 0.48,
    metalness: 0.22,
  });
  const backBoard = new THREE.Mesh(new THREE.BoxGeometry(boardW, boardH, 0.045), backMat);
  backBoard.castShadow = true;
  backBoard.receiveShadow = true;
  group.add(backBoard);

  // Architectural brushed-brass perimeter bezel trim
  const trimMat = glassLibrary.brushedBrassPullMat;
  for (const sy of [-1, 1] as const) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(boardW + 0.06, 0.032, 0.065), trimMat);
    rail.position.set(0, sy * (boardH * 0.5 + 0.012), 0.008);
    group.add(rail);
  }
  for (const sx of [-1, 1] as const) {
    const stile = new THREE.Mesh(new THREE.BoxGeometry(0.032, boardH + 0.056, 0.065), trimMat);
    stile.position.set(sx * (boardW * 0.5 + 0.014), 0, 0.008);
    group.add(stile);
  }

  // Vertical acoustic wood slats flanking the wordmark centerpiece
  const slatMat = new THREE.MeshStandardMaterial({ color: 0x3b2a20, roughness: 0.62, metalness: 0.1 });
  for (const x of [-1.12, -1.04, 1.04, 1.12]) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.03, boardH - 0.08, 0.02), slatMat);
    slat.position.set(x, 0, 0.025);
    group.add(slat);
  }

  // Warm backlit architectural halo bar behind the illuminated emblem face
  const haloMat = new THREE.MeshStandardMaterial({
    color: 0xfff1d6,
    emissive: 0xffcd85,
    emissiveIntensity: 0.72,
    roughness: 0.25,
  });
  for (const sy of [-1, 1] as const) {
    const halo = new THREE.Mesh(new THREE.BoxGeometry(boardW - 0.26, 0.018, 0.025), haloMat);
    halo.position.set(0, sy * (boardH * 0.5 - 0.035), 0.024);
    group.add(halo);
  }

  // High-resolution AtelierOS architectural plaque face
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1024, 320);
  grad.addColorStop(0, '#1e1713');
  grad.addColorStop(0.5, '#2a201a');
  grad.addColorStop(1, '#1c1512');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 320);

  // Subtle brass frame inset line
  ctx.strokeStyle = 'rgba(226, 186, 114, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, 988, 284);

  // Subtle architectural monogram icon (glowing neural emblem left of wordmark)
  const cx = 196;
  const cy = 152;
  const badgeGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 62);
  badgeGrad.addColorStop(0, '#c084fc');
  badgeGrad.addColorStop(0.55, '#8b5cf6');
  badgeGrad.addColorStop(1, 'rgba(139, 92, 246, 0.08)');
  ctx.fillStyle = badgeGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 60, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#f3d49b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 40, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#fff5e4';
  ctx.font = 'bold 46px Archivo, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('A', cx, cy + 2);

  // Primary bold serif/geometric brand mark
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8efe2';
  ctx.font = 'bold 104px Archivo, sans-serif';
  ctx.fillText('AtelierOS', 284, 136);

  // Subtitle tracking line
  ctx.fillStyle = '#dfb56b';
  ctx.font = '600 28px Manrope, sans-serif';
  ctx.fillText('AI COMPANY OS  ·  HQ RECEPTION', 290, 224);

  const plaqueTex = new THREE.CanvasTexture(canvas);
  plaqueTex.colorSpace = THREE.SRGBColorSpace;
  plaqueTex.anisotropy = 4;
  plaqueTex.needsUpdate = true;

  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    emissiveMap: plaqueTex,
    emissive: new THREE.Color(0xffe7c4),
    emissiveIntensity: 0.42,
    roughness: 0.32,
    metalness: 0.18,
  });

  const plaqueFace = new THREE.Mesh(new THREE.PlaneGeometry(boardW - 0.16, boardH - 0.12), plaqueMat);
  plaqueFace.position.set(0, 0, 0.032);
  group.add(plaqueFace);

  return {
    group,
    updateLighting: (nightFactor: number) => {
      const f = Math.max(0, Math.min(1, nightFactor));
      haloMat.emissiveIntensity = 0.65 + f * 1.15;
      plaqueMat.emissiveIntensity = 0.36 + f * 0.58;
    },
  };
}

/**
 * Installs 4 curved tempered glass screen partitions between selected perimeter sandstone
 * piers around the Brain Core dais while leaving `door_ch_brain` east entrance unobstructed.
 */
function buildBrainCoreGlassPartitions(floorY: number): { group: THREE.Group; count: number } {
  const group = new THREE.Group();
  group.name = 'BrainCoreCurvedGlassPartitions';
  group.userData.isArchitecturalAddition = true;

  // Center aligned to Brain Rotunda measured center; arcs leave East stairwell (-38°..+38°) & cardinal piers open
  const cx = BRAIN_ANCHOR.x;
  const cz = BRAIN_ANCHOR.z;
  const radius = 5.42;
  const baseY = floorY + 0.98;
  const glassH = 1.46;

  const arcSpansDeg: Array<[number, number]> = [
    [40, 76],
    [104, 146],
    [-146, -104],
    [-76, -40],
  ];

  const bronze = glassLibrary.bronzeFrameMat;
  const mullion = glassLibrary.bronzeMullionMat;
  let arcCount = 0;

  for (const [startDeg, endDeg] of arcSpansDeg) {
    const startRad = (startDeg * Math.PI) / 180;
    const endRad = (endDeg * Math.PI) / 180;
    const thetaLength = endRad - startRad;
    const segs = 3; // faceted architectural chord panels per bay
    const subSpan = thetaLength / segs;

    for (let s = 0; s < segs; s++) {
      const a0 = startRad + s * subSpan;
      const a1 = a0 + subSpan;
      const aMid = (a0 + a1) * 0.5;
      const px = cx + Math.cos(aMid) * radius;
      const pz = cz + Math.sin(aMid) * radius;
      const chordW = 2 * radius * Math.sin(subSpan * 0.5) - 0.04;
      const panelGroup = new THREE.Group();
      panelGroup.position.set(px, baseY, pz);
      // Local +Z points radially outward along (cos(aMid), sin(aMid))
      panelGroup.rotation.y = Math.atan2(Math.cos(aMid), Math.sin(aMid));

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(chordW + 0.04, 0.06, 0.08), bronze);
      shoe.position.y = 0.03;
      panelGroup.add(shoe);

      const topRail = new THREE.Mesh(new THREE.BoxGeometry(chordW + 0.04, 0.055, 0.075), bronze);
      topRail.position.y = glassH - 0.025;
      panelGroup.add(topRail);

      const glassMesh = new THREE.Mesh(
        new THREE.BoxGeometry(chordW, glassH - 0.09, 0.024),
        glassLibrary.getMaterial('brain'),
      );
      glassMesh.position.y = glassH * 0.5;
      glassLibrary.registerGlassMesh(glassMesh, 'brain');
      panelGroup.add(glassMesh);

      group.add(panelGroup);
    }

    // End + interior vertical mullions along the arc
    for (let s = 0; s <= segs; s++) {
      const a = startRad + s * subSpan;
      const mx = cx + Math.cos(a) * radius;
      const mz = cz + Math.sin(a) * radius;
      const isEndPost = s === 0 || s === segs;
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(isEndPost ? 0.085 : 0.055, glassH + 0.04, isEndPost ? 0.095 : 0.07),
        isEndPost ? bronze : mullion,
      );
      post.position.set(mx, baseY + glassH * 0.5, mz);
      post.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
      post.castShadow = true;
      group.add(post);
    }

    arcCount++;
  }

  return { group, count: arcCount };
}

/**
 * Raycasts perimeter GLB walls at window heights to locate true architectural openings
 * (excluding doorways & the open Reception portico), then installs reusable bronze
 * frames, sills, mullions, and refractive glass panes across every opening.
 */
export interface WindowColliderBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ArchitecturalWindowSpec {
  id: string;
  meshName: string;
  center: THREE.Vector3;
  normal: THREE.Vector3;
  tangent: THREE.Vector3;
  width: number;
  height: number;
  rotY: number;
  frameT: number;
  frameD: number;
}

function buildPerimeterWindowGlazing(
  wallIndex: WallSurfaceIndex,
  floorY: number,
): { group: THREE.Group; windowCount: number; colliders: WindowColliderBox[]; windowSpecs: ArchitecturalWindowSpec[] } {
  const group = new THREE.Group();
  group.name = 'BuildingPerimeterWindowGlazing';
  group.userData.isArchitecturalAddition = true;

  const shoot = (ox: number, oyRel: number, oz: number, dx: number, dz: number): number | null => {
    const hit = wallIndex.raycastHorizontal(ox, floorY + oyRel, oz, dx, dz, 14.0);
    return hit ? hit.dist : null;
  };

  const nearPhysicalDoor = (x: number, z: number): boolean => {
    for (const d of AUTHORITATIVE_DOORS) {
      if (d.pos3D.mode === 'removed') continue;
      if (Math.hypot(x - d.pos3D.x, z - d.pos3D.z) < 1.9) return true;
    }
    return false;
  };

  interface FacadeScanSpec {
    axis: 'x' | 'z';
    scanCoordRange: [number, number];
    step: number;
    rayOutsideOffset: number;
    dir: [number, number];
    expectedWallDepthMax: number;
    normal: [number, number];
    rotY: number;
    yBands: Array<{ sillRel: number; headRel: number; probeY: number }>;
    skipSample?: (coord: number, wallHitPos: number) => boolean;
  }

  // Facade scans aligned to real outer perimeter faces of agent-build-v1.glb
  const scans: FacadeScanSpec[] = [
    // 1. West facade (+X ray from X=-25.5)
    {
      axis: 'z',
      scanCoordRange: [-15.2, 15.2],
      step: 0.22,
      rayOutsideOffset: -25.5,
      dir: [1, 0],
      expectedWallDepthMax: 9.8,
      normal: [-1, 0],
      rotY: -Math.PI / 2,
      yBands: [{ sillRel: 0.48, headRel: 2.55, probeY: 1.55 }],
    },
    // 2. East facade (-X ray from X=+24.8), strictly outside open Reception portico
    {
      axis: 'z',
      scanCoordRange: [-15.0, 15.0],
      step: 0.22,
      rayOutsideOffset: 24.8,
      dir: [-1, 0],
      expectedWallDepthMax: 7.4,
      normal: [1, 0],
      rotY: Math.PI / 2,
      yBands: [{ sillRel: 0.48, headRel: 2.55, probeY: 1.55 }],
      skipSample: (z) => Math.abs(z) <= 5.4,
    },
    // 3. North facade (+Z ray from Z=-20.5) main & upper clerestory
    {
      axis: 'x',
      scanCoordRange: [-15.8, 16.5],
      step: 0.22,
      rayOutsideOffset: -20.5,
      dir: [0, 1],
      expectedWallDepthMax: 5.8,
      normal: [0, -1],
      rotY: Math.PI,
      yBands: [
        { sillRel: 0.48, headRel: 2.48, probeY: 1.55 },
        { sillRel: 2.55, headRel: 3.92, probeY: 3.30 },
      ],
    },
    // 4. South facade (-Z ray from Z=+20.5), outside central Reception portico apron
    {
      axis: 'x',
      scanCoordRange: [-16.2, 16.5],
      step: 0.22,
      rayOutsideOffset: 20.5,
      dir: [0, -1],
      expectedWallDepthMax: 5.8,
      normal: [0, 1],
      rotY: 0,
      yBands: [{ sillRel: 0.48, headRel: 2.55, probeY: 1.55 }],
    },
  ];

  const openings: DetectedOpening[] = [];

  for (const spec of scans) {
    for (const band of spec.yBands) {
      let runCoords: number[] = [];
      let runDepths: number[] = [];

      const flushRun = () => {
        if (runCoords.length >= 1) {
          const cStart = runCoords[0];
          const cEnd = runCoords[runCoords.length - 1];
          const width = Math.max(0.42, cEnd - cStart + spec.step * 0.85);
          if (width >= 0.36 && width <= 4.4) {
            const avgDist = runDepths.reduce((s, v) => s + v, 0) / runDepths.length;
            const cMid = (cStart + cEnd) * 0.5;
            const wallCoord =
              spec.axis === 'z'
                ? spec.rayOutsideOffset + spec.dir[0] * avgDist + (spec.dir[0] > 0 ? 0.14 : -0.14)
                : spec.rayOutsideOffset + spec.dir[1] * avgDist + (spec.dir[1] > 0 ? 0.14 : -0.14);
            const wx = spec.axis === 'z' ? wallCoord : cMid;
            const wz = spec.axis === 'z' ? cMid : wallCoord;
            if (!nearPhysicalDoor(wx, wz)) {
              const h = band.headRel - band.sillRel;
              openings.push({
                center: new THREE.Vector3(wx, floorY + band.sillRel + h * 0.5, wz),
                normal: new THREE.Vector3(spec.normal[0], 0, spec.normal[1]),
                tangent: new THREE.Vector3(spec.axis === 'z' ? 0 : 1, 0, spec.axis === 'z' ? 1 : 0),
                width,
                height: h,
                rotY: spec.rotY,
              });
            }
          }
        }
        runCoords = [];
        runDepths = [];
      };

      for (let coord = spec.scanCoordRange[0]; coord <= spec.scanCoordRange[1]; coord += spec.step) {
        const ox = spec.axis === 'z' ? spec.rayOutsideOffset : coord;
        const oz = spec.axis === 'z' ? coord : spec.rayOutsideOffset;
        const dBase = shoot(ox, 0.42, oz, spec.dir[0], spec.dir[1]);
        const dMidA = shoot(ox, band.probeY - 0.25, oz, spec.dir[0], spec.dir[1]);
        const dMidB = shoot(ox, band.probeY + 0.25, oz, spec.dir[0], spec.dir[1]);
        const dMid =
          dMidA !== null && dMidB !== null ? Math.max(dMidA, dMidB) : dMidA ?? dMidB;

        const isWallAtBase = dBase !== null && dBase <= spec.expectedWallDepthMax;
        const hitWallCoord =
          dBase !== null ? spec.rayOutsideOffset + (spec.axis === 'z' ? spec.dir[0] : spec.dir[1]) * dBase : 0;

        if (spec.skipSample?.(coord, hitWallCoord)) {
          flushRun();
          continue;
        }

        const isWindowGap = isWallAtBase && (dMid === null || dMid - dBase > 0.85);
        if (isWindowGap && dBase !== null) {
          runCoords.push(coord);
          runDepths.push(dBase);
        } else {
          flushRun();
        }
      }
      flushRun();
    }
  }

  // Known architectural bay glazing behind stone GLB lattice grilles, narrow bays, & chamfer facades
  const fallbackArchitecturalWindows: Array<{ x: number; yRel: number; z: number; w: number; h: number; rotY: number }> = [
    // East Knowledge Hub + AI Club chamfer/wing windows & flanking sub-bays
    { x: 20.68, yRel: 1.75, z: -9.8, w: 2.05, h: 1.95, rotY: Math.PI / 2 },
    { x: 20.68, yRel: 1.75, z: 9.2, w: 2.05, h: 1.95, rotY: Math.PI / 2 },
    { x: 20.68, yRel: 1.65, z: -8.45, w: 0.96, h: 2.15, rotY: Math.PI / 2 },
    { x: 20.68, yRel: 1.65, z: 7.76, w: 1.08, h: 2.20, rotY: Math.PI / 2 },
    { x: 18.8, yRel: 1.80, z: 14.3, w: 2.20, h: 1.85, rotY: Math.PI * 0.25 },
    { x: 18.8, yRel: 1.80, z: -14.1, w: 2.20, h: 1.85, rotY: Math.PI * 0.75 },
    // West Brain Core curved bay sub-openings & Home Workspace / Showcase narrow West louver windows
    { x: -17.28, yRel: 1.55, z: -2.42, w: 1.08, h: 2.02, rotY: -Math.PI / 2 },
    { x: -17.26, yRel: 1.55, z: 0.60, w: 0.96, h: 2.02, rotY: -Math.PI / 2 },
    { x: -15.98, yRel: 1.55, z: -8.88, w: 0.88, h: 2.15, rotY: -Math.PI / 2 },
    { x: -15.98, yRel: 1.55, z: 8.18, w: 0.95, h: 2.15, rotY: -Math.PI / 2 },
    // North & South NW/SW narrow louver-backed glazed bays (X = -13.5 .. -8.1)
    { x: -13.28, yRel: 1.50, z: -17.55, w: 0.84, h: 1.95, rotY: Math.PI },
    { x: -11.90, yRel: 1.55, z: -17.55, w: 1.02, h: 2.05, rotY: Math.PI },
    { x: -10.05, yRel: 1.50, z: -17.56, w: 0.88, h: 1.95, rotY: Math.PI },
    { x: -8.52, yRel: 1.50, z: -17.56, w: 0.84, h: 1.95, rotY: Math.PI },
    { x: -13.00, yRel: 1.55, z: 16.80, w: 1.20, h: 2.05, rotY: 0 },
    { x: -11.88, yRel: 1.55, z: 16.80, w: 1.10, h: 2.05, rotY: 0 },
    { x: -10.45, yRel: 1.55, z: 16.80, w: 0.96, h: 2.05, rotY: 0 },
    { x: -8.52, yRel: 1.55, z: 16.80, w: 0.86, h: 2.05, rotY: 0 },
  ];

  for (const fw of fallbackArchitecturalWindows) {
    // If an auto-scanned narrow fragment sits inside the same bay, upgrade it cleanly to the curated bay width
    for (let oi = openings.length - 1; oi >= 0; oi--) {
      const op = openings[oi];
      if (
        Math.hypot(op.center.x - fw.x, op.center.z - fw.z) < 0.75 &&
        Math.abs(op.center.y - (floorY + fw.yRel)) < 0.9 &&
        op.width < fw.w - 0.15
      ) {
        openings.splice(oi, 1);
      }
    }
    const duplicate = openings.some(
      (op) => Math.hypot(op.center.x - fw.x, op.center.z - fw.z) < 0.45 && Math.abs(op.center.y - (floorY + fw.yRel)) < 0.9,
    );
    if (!duplicate) {
      openings.push({
        center: new THREE.Vector3(fw.x, floorY + fw.yRel, fw.z),
        normal: new THREE.Vector3(Math.sin(fw.rotY), 0, Math.cos(fw.rotY)),
        tangent: new THREE.Vector3(Math.cos(fw.rotY), 0, -Math.sin(fw.rotY)),
        width: fw.w,
        height: fw.h,
        rotY: fw.rotY,
      });
    }
  }

  // Scan and install floor-to-ceiling framed glass windows in the two full-height perimeter openings
  // (North center office facade & South center agent-space facade where GLB has full-height breaks)
  const fullHeightBays: Array<{
    name: string;
    xRange: [number, number];
    oz: number;
    dirZ: 1 | -1;
    rotY: number;
    fallbackX: number;
    fallbackW: number;
    fallbackZ: number;
    exactRect?: { x: number; z: number; w: number; h: number };
  }> = [
      {
        name: 'south_center',
        xRange: [-1.68, 0.28],
        oz: 18.4,
        dirZ: -1,
        rotY: 0,
        fallbackX: -0.70,
        fallbackW: 1.98,
        fallbackZ: 16.65,
        exactRect: { x: -0.70, z: 16.65, w: 1.98, h: 2.74 },
      },
      {
        name: 'north_center',
        xRange: [-1.68, 0.28],
        oz: -18.4,
        dirZ: 1,
        rotY: Math.PI,
        fallbackX: -0.70,
        fallbackW: 1.98,
        fallbackZ: -17.05,
        exactRect: { x: -0.70, z: -17.05, w: 1.98, h: 2.74 },
      },
    ];

  for (const bay of fullHeightBays) {
    if (bay.exactRect) {
      const r = bay.exactRect;
      openings.push({
        center: new THREE.Vector3(r.x, floorY + r.h * 0.5, r.z),
        normal: new THREE.Vector3(0, 0, -bay.dirZ),
        tangent: new THREE.Vector3(1, 0, 0),
        width: r.w,
        height: r.h,
        rotY: bay.rotY,
      });
      continue;
    }
    let gapStart: number | null = null;
    let gapEnd: number | null = null;
    const jambHitZs: number[] = [];
    for (let x = bay.xRange[0]; x <= bay.xRange[1]; x += 0.025) {
      const dMid = shoot(x, 1.25, bay.oz, 0, bay.dirZ);
      const isFlankWall = dMid !== null && dMid <= 2.35;
      if (!isFlankWall) {
        if (gapStart === null) gapStart = x;
        gapEnd = x;
      } else {
        jambHitZs.push(bay.oz + bay.dirZ * dMid);
      }
    }
    const cx = gapStart !== null && gapEnd !== null ? (gapStart + gapEnd) * 0.5 : bay.fallbackX;
    const spanW = gapStart !== null && gapEnd !== null ? Math.max(1.12, Math.min(2.25, gapEnd - gapStart + 0.22)) : bay.fallbackW + 0.12;
    const planeZ = jambHitZs.length > 0 ? jambHitZs.reduce((s, v) => s + v, 0) / jambHitZs.length - bay.dirZ * 0.06 : bay.fallbackZ;
    // Measure exact masonry header soffit height above floor so transom fits flush with zero top gap
    let measuredTopY = 2.68;
    for (let yProbe = 2.15; yProbe <= 3.18; yProbe += 0.04) {
      const dHead = shoot(cx, yProbe, bay.oz, 0, bay.dirZ);
      if (dHead !== null && dHead <= 2.35) {
        measuredTopY = yProbe + 0.05;
        break;
      }
    }
    const fullH = Math.max(2.48, Math.min(3.15, measuredTopY));
    const duplicate = openings.some(
      (op) => Math.hypot(op.center.x - cx, op.center.z - planeZ) < 1.15 && Math.abs(op.center.y - (floorY + fullH * 0.5)) < 1.0,
    );
    if (!duplicate) {
      openings.push({
        center: new THREE.Vector3(cx, floorY + fullH * 0.5, planeZ),
        normal: new THREE.Vector3(0, 0, -bay.dirZ),
        tangent: new THREE.Vector3(1, 0, 0),
        width: spanW,
        height: fullH,
        rotY: bay.rotY,
      });
    }
  }

  const bronze = glassLibrary.bronzeFrameMat;
  const mullion = glassLibrary.bronzeMullionMat;
  const colliders: WindowColliderBox[] = [];
  const windowSpecs: ArchitecturalWindowSpec[] = [];

  for (let i = 0; i < openings.length; i++) {
    const op = openings[i];
    const wg = new THREE.Group();
    wg.name = `glazed_window_${i}`;
    wg.position.copy(op.center);
    wg.rotation.y = op.rotY;

    const frameT = op.height >= 2.25 ? 0.075 : 0.055;
    const frameD = op.height >= 2.25 ? 0.18 : 0.14;
    const w = op.width;
    const h = op.height;

    windowSpecs.push({
      id: `window_${i}`,
      meshName: wg.name,
      center: op.center.clone(),
      normal: op.normal.clone(),
      tangent: op.tangent.clone(),
      width: w,
      height: h,
      rotY: op.rotY,
      frameT,
      frameD,
    });

    // Top header & bottom stone/bronze sill
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.065, frameD + 0.05), bronze);
    sill.position.set(0, -h * 0.5 + 0.02, 0);
    sill.castShadow = true;
    wg.add(sill);

    const head = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, frameT, frameD + 0.02), bronze);
    head.position.set(0, h * 0.5 - frameT * 0.5, 0);
    wg.add(head);

    // Side jambs (slightly wider on floor-to-ceiling assemblies so jamb channels seal into adjacent stonework)
    for (const sx of [-1, 1] as const) {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(frameT, h, frameD), bronze);
      jamb.position.set(sx * (w * 0.5 - frameT * 0.5), 0, 0);
      jamb.castShadow = true;
      wg.add(jamb);
    }

    // Center mullions (vertical + subtle transom bar on taller windows)
    const numCols = w > 1.75 ? 2 : 1;
    for (let c = 1; c < numCols + 1; c++) {
      if (numCols === 1 && w < 1.05) continue;
      const frac = numCols === 1 ? 0 : c === 1 ? -w * 0.17 : w * 0.17;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.036, h - frameT * 2, 0.055), mullion);
      bar.position.set(frac, 0, 0);
      wg.add(bar);
    }
    if (h >= 1.35) {
      const transom = new THREE.Mesh(new THREE.BoxGeometry(w - frameT * 2, 0.036, 0.055), mullion);
      transom.position.set(0, h * 0.14, 0);
      wg.add(transom);
    }

    // Glazed pane using shared GlassPresets tinted architectural glass
    const pane = new THREE.Mesh(
      new THREE.BoxGeometry(w - frameT * 2, h - frameT * 2, 0.02),
      glassLibrary.getMaterial('tinted'),
    );
    glassLibrary.registerGlassMesh(pane, 'tinted');
    wg.add(pane);

    group.add(wg);

    // Export XZ navigation & capsule collision box for every ground-level window pane
    if (op.center.y - floorY < 2.2) {
      const isFullBay = h >= 2.2;
      const halfSpan = w * 0.5 + (isFullBay ? 0.22 : 0.10);
      const halfThick = isFullBay ? 0.46 : 0.30;
      const hx = Math.abs(op.tangent.x) * halfSpan + Math.abs(op.normal.x) * halfThick;
      const hz = Math.abs(op.tangent.z) * halfSpan + Math.abs(op.normal.z) * halfThick;
      colliders.push({
        id: `fixed_window_${i}`,
        minX: op.center.x - hx,
        maxX: op.center.x + hx,
        minZ: op.center.z - hz,
        maxZ: op.center.z + hz,
      });
    }
  }

  return { group, windowCount: openings.length, colliders, windowSpecs };
}

export interface ArchitecturalGlazingBundle {
  group: THREE.Group;
  windowColliders: WindowColliderBox[];
  windowSpecs: ArchitecturalWindowSpec[];
  receptionSign: ReceptionSignHandle;
  update: (nightFactor: number) => void;
}

export function buildGlassAndBrandingArchitecture(
  buildingRoot: THREE.Object3D,
  floorY: number,
  sharedWallIndex?: WallSurfaceIndex,
): ArchitecturalGlazingBundle {
  const wallIndex = sharedWallIndex ?? new WallSurfaceIndex(buildingRoot, floorY);
  const group = new THREE.Group();
  group.name = 'AtelierGlassAndBrandingArchitecture';
  group.userData.isArchitecturalAddition = true;

  const receptionSign = buildReceptionBrandSign(floorY);
  group.add(receptionSign.group);

  const brainPartitions = buildBrainCoreGlassPartitions(floorY);
  group.add(brainPartitions.group);

  const glazing = buildPerimeterWindowGlazing(wallIndex, floorY);
  group.add(glazing.group);

  glassLibrary.setCounts({
    windows: glazing.windowCount,
    brainArcs: brainPartitions.count,
  });

  return {
    group,
    windowColliders: glazing.colliders,
    windowSpecs: glazing.windowSpecs,
    receptionSign,
    update: (nightFactor: number) => {
      receptionSign.updateLighting(nightFactor);
    },
  };
}
```

#### `client/atelier-planner/src/features/canvas/architecture/ArchitecturalSeals.ts` (`L1-L461` of `461`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file · Supporting GLB void/floor/wall seal builders called by BuildingDoorCarver
- **On-Disk SHA-256:** `145faee3ce00073564e9734b90ba20ed1699e5ab3c11d56efd146ed754ce4c6f` · **LF SHA-256:** `a9a3e346343bac32ff3955315d58e23333b3ea35b2a2783d7b707c48521d1372`

```ts
import * as THREE from 'three';
import { getPBRTextures, type PBRRegistry } from './PBRTextures';
import { glassLibrary } from '../materials/GlassPresets';

export type SealSurfaceMaterialKind =
  | 'oak'
  | 'walnut_floor'
  | 'stone_tile'
  | 'granite'
  | 'sandstone'
  | 'wainscot'
  | 'coping'
  | 'bronze';

export interface ArchitecturalSealMaterials {
  oak: THREE.MeshStandardMaterial;
  walnut_floor: THREE.MeshStandardMaterial;
  stone_tile: THREE.MeshStandardMaterial;
  granite: THREE.MeshStandardMaterial;
  sandstone: THREE.MeshStandardMaterial;
  wainscot: THREE.MeshStandardMaterial;
  coping: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
}

function buildPbrMat(
  kind: keyof PBRRegistry,
  opts: { color: number; roughness: number; metalness?: number },
): THREE.MeshStandardMaterial {
  const registry = getPBRTextures();
  const pbr = registry[kind];
  return new THREE.MeshStandardMaterial({
    color: opts.color,
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: pbr.roughnessMap,
    roughness: opts.roughness,
    metalness: opts.metalness ?? 0.04,
    side: THREE.FrontSide,
  });
}

let cachedMaterials: ArchitecturalSealMaterials | null = null;

/**
 * Shared PBR material library tuned to match `MaterialTheme.ts` triplanar shaders
 * so structural seals blend seamlessly with imported GLB surfaces.
 */
export function getArchitecturalSealMaterials(): ArchitecturalSealMaterials {
  if (cachedMaterials) return cachedMaterials;
  cachedMaterials = {
    oak: buildPbrMat('oak', { color: 0xe6c79c, roughness: 0.56 }),
    walnut_floor: buildPbrMat('walnut', { color: 0x7d583c, roughness: 0.52 }),
    stone_tile: buildPbrMat('stonePath', { color: 0xdedad0, roughness: 0.78 }),
    granite: buildPbrMat('granite', { color: 0x524c48, roughness: 0.56, metalness: 0.08 }),
    sandstone: buildPbrMat('sandstone', { color: 0xf4e8d4, roughness: 0.84 }),
    wainscot: buildPbrMat('walnut', { color: 0x4b2f1e, roughness: 0.48 }),
    coping: buildPbrMat('coping', { color: 0xf0e4cf, roughness: 0.76 }),
    bronze: glassLibrary.bronzeFrameMat,
  };
  return cachedMaterials;
}

/**
 * World-planar UVs for any axis-aligned `BoxGeometry` so procedural seals align
 * continuously with existing floor plank runs, stone tile grids, and ashlar blocks.
 */
export function applySealWorldPlanarUVs(
  geo: THREE.BufferGeometry,
  cx: number,
  cy: number,
  cz: number,
  scale = 0.35,
): void {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  if (!pos || !norm || !uv) return;

  for (let i = 0; i < pos.count; i++) {
    const wx = cx + pos.getX(i);
    const wy = cy + pos.getY(i);
    const wz = cz + pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));
    if (ny >= nx && ny >= nz) {
      uv.setXY(i, wx * scale, wz * scale);
    } else if (nx >= nz) {
      uv.setXY(i, wz * scale, wy * scale);
    } else {
      uv.setXY(i, wx * scale, wy * scale);
    }
  }
  uv.needsUpdate = true;
}

function tagSealMesh(mesh: THREE.Mesh, name: string, castShadow: boolean, receiveShadow = true): THREE.Mesh {
  mesh.name = name;
  mesh.userData.isArchitecturalAddition = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

export interface FloorSlabSealSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yTopRel?: number;
  thickness?: number;
  material?: SealSurfaceMaterialKind;
  uvScale?: number;
}

/** Solid flush floor slab spanning exact world XZ bounds with downward structural backing. */
export function addFloorSlabSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: FloorSlabSealSpec,
): THREE.Mesh {
  const w = Math.max(0.02, spec.maxX - spec.minX);
  const d = Math.max(0.02, spec.maxZ - spec.minZ);
  const h = Math.max(0.06, spec.thickness ?? 0.24);
  const yTop = spec.floorY + (spec.yTopRel ?? 0);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = yTop - h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  const uvScale = spec.uvScale ?? (spec.material === 'stone_tile' ? 0.55 : 0.35);
  applySealWorldPlanarUVs(geo, cx, cy, cz, uvScale);
  const mat = mats[spec.material ?? 'oak'];
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `FloorSlabSeal_${spec.id}`, false, true);
  parent.add(mesh);
  return mesh;
}

export interface AnnularFloorSealSpec {
  id: string;
  floorY: number;
  centerX: number;
  centerZ: number;
  innerRadius: number;
  outerRadius: number;
  startAngleRad?: number;
  endAngleRad?: number;
  yTopRel?: number;
  thickness?: number;
  material?: SealSurfaceMaterialKind;
}

/** Curved horizontal slab ring (full ring or arc sector) for circular rotunda transitions. */
export function addAnnularFloorSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: AnnularFloorSealSpec,
): THREE.Mesh {
  const outer = Math.max(0.2, spec.outerRadius);
  const inner = Math.max(0.05, Math.min(outer - 0.05, spec.innerRadius));
  const h = Math.max(0.08, spec.thickness ?? 0.24);
  const shape = new THREE.Shape();

  const isFullCircle =
    spec.startAngleRad === undefined ||
    spec.endAngleRad === undefined ||
    Math.abs(spec.endAngleRad - spec.startAngleRad) >= Math.PI * 1.999;

  if (isFullCircle) {
    shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  } else {
    const a0 = spec.startAngleRad!;
    const a1 = spec.endAngleRad!;
    shape.absarc(0, 0, outer, a0, a1, false);
    shape.lineTo(Math.cos(a1) * inner, Math.sin(a1) * inner);
    shape.absarc(0, 0, inner, a1, a0, true);
    shape.closePath();
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: false,
    curveSegments: 48,
  });
  // ExtrudeGeometry extrudes +Z; rotate -PI/2 around X so extrusion becomes vertical +Y, then place top flush at yTop
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();

  const yBottom = spec.floorY + (spec.yTopRel ?? 0) - h;
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      const wx = spec.centerX + pos.getX(i);
      const wz = spec.centerZ + pos.getZ(i);
      uv.setXY(i, wx * 0.35, wz * 0.35);
    }
    uv.needsUpdate = true;
  }

  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'granite']);
  mesh.position.set(spec.centerX, yBottom, spec.centerZ);
  tagSealMesh(mesh, `FloorSlabSeal_${spec.id}`, false, true);
  parent.add(mesh);
  return mesh;
}

export interface WallSectionSealSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottomYRel?: number;
  topYRel?: number;
  wainscotTopYRel?: number;
  includeCoping?: boolean;
  skipWainscot?: boolean;
}

/**
 * Reconstructs missing structural masonry walls with bottom foundation skirt,
 * matching dark walnut wainscot below `yRel=0.72`, cream sandstone ashlar wall body,
 * and optional top stone coping trim.
 */
export function addWallSectionWithWainscotSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: WallSectionSealSpec,
): THREE.Group {
  const g = new THREE.Group();
  g.name = `WallCornerSeal_${spec.id}`;
  g.userData.isArchitecturalAddition = true;

  const w = Math.max(0.04, spec.maxX - spec.minX);
  const d = Math.max(0.04, spec.maxZ - spec.minZ);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;
  const bottomYRel = spec.bottomYRel ?? -0.25;
  const topYRel = spec.topYRel ?? 3.60;
  const wainscotTop = spec.skipWainscot ? bottomYRel : Math.min(topYRel, spec.wainscotTopYRel ?? 0.72);

  if (!spec.skipWainscot && wainscotTop > bottomYRel + 0.02) {
    const wh = wainscotTop - bottomYRel;
    const wy = spec.floorY + bottomYRel + wh * 0.5;
    const wGeo = new THREE.BoxGeometry(w, wh, d);
    applySealWorldPlanarUVs(wGeo, cx, wy, cz, 0.38);
    const wMesh = new THREE.Mesh(wGeo, mats.wainscot);
    wMesh.position.set(cx, wy, cz);
    tagSealMesh(wMesh, `BaseboardCorner_${spec.id}`, true, true);
    g.add(wMesh);
  }

  const upperBottom = spec.skipWainscot ? bottomYRel : wainscotTop;
  if (topYRel > upperBottom + 0.02) {
    const uh = topYRel - upperBottom;
    const uy = spec.floorY + upperBottom + uh * 0.5;
    const uGeo = new THREE.BoxGeometry(w, uh, d);
    applySealWorldPlanarUVs(uGeo, cx, uy, cz, 0.35);
    const uMesh = new THREE.Mesh(uGeo, mats.sandstone);
    uMesh.position.set(cx, uy, cz);
    tagSealMesh(uMesh, `WallEndCap_${spec.id}`, true, true);
    g.add(uMesh);
  }

  if (spec.includeCoping) {
    const ch = 0.07;
    const cy = spec.floorY + topYRel + ch * 0.5;
    const cGeo = new THREE.BoxGeometry(w + 0.03, ch, d + 0.03);
    applySealWorldPlanarUVs(cGeo, cx, cy, cz, 0.35);
    const cMesh = new THREE.Mesh(cGeo, mats.coping);
    cMesh.position.set(cx, cy, cz);
    tagSealMesh(cMesh, `WallCopingSeal_${spec.id}`, true, true);
    g.add(cMesh);
  }

  parent.add(g);
  return g;
}

export interface BaseboardRunSealSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottomYRel?: number;
  topYRel?: number;
  material?: SealSurfaceMaterialKind;
}

/** Continuous solid baseboard/shoe molding sealing lower wall-to-floor perimeter joints. */
export function addBaseboardRunSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: BaseboardRunSealSpec,
): THREE.Mesh {
  const w = Math.max(0.03, spec.maxX - spec.minX);
  const d = Math.max(0.03, spec.maxZ - spec.minZ);
  const bRel = spec.bottomYRel ?? -0.20;
  const tRel = spec.topYRel ?? 0.14;
  const h = Math.max(0.04, tRel - bRel);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = spec.floorY + bRel + h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  applySealWorldPlanarUVs(geo, cx, cy, cz, 0.42);
  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'wainscot']);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `BaseboardCorner_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface PillarBasePlinthSpec {
  id: string;
  floorY: number;
  cx: number;
  cz: number;
  width: number;
  depth: number;
  bottomYRel?: number;
  topYRel?: number;
  material?: SealSurfaceMaterialKind;
}

/** Architectural column plinth collar seating structural piers firmly into floor slab. */
export function addPillarBasePlinthSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: PillarBasePlinthSpec,
): THREE.Mesh {
  const bRel = spec.bottomYRel ?? -0.28;
  const tRel = spec.topYRel ?? 0.20;
  const h = Math.max(0.05, tRel - bRel);
  const cy = spec.floorY + bRel + h * 0.5;
  const geo = new THREE.BoxGeometry(spec.width, h, spec.depth);
  applySealWorldPlanarUVs(geo, spec.cx, cy, spec.cz, 0.40);
  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'wainscot']);
  mesh.position.set(spec.cx, cy, spec.cz);
  tagSealMesh(mesh, `PillarBaseConnection_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface GlassChannelTrackSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottomYRel?: number;
  topYRel?: number;
}

/** Heavy anodized bronze floor track & junction closure under interior glass partitions. */
export function addGlassFrameJunctionSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: GlassChannelTrackSpec,
): THREE.Mesh {
  const w = Math.max(0.04, spec.maxX - spec.minX);
  const d = Math.max(0.04, spec.maxZ - spec.minZ);
  const bRel = spec.bottomYRel ?? -0.18;
  const tRel = spec.topYRel ?? 0.065;
  const h = Math.max(0.04, tRel - bRel);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = spec.floorY + bRel + h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, mats.bronze);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `GlassFrameJunction_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface FoundationSkirtSpec {
  id: string;
  bottomY: number;
  topY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  material?: SealSurfaceMaterialKind;
}

/** Structural vertical masonry fascia closing open undersides beneath exterior terraces and slabs. */
export function addFoundationSkirtSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: FoundationSkirtSpec,
): THREE.Mesh {
  const w = Math.max(0.05, spec.maxX - spec.minX);
  const d = Math.max(0.05, spec.maxZ - spec.minZ);
  const h = Math.max(0.08, spec.topY - spec.bottomY);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = spec.bottomY + h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  applySealWorldPlanarUVs(geo, cx, cy, cz, 0.35);
  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'sandstone']);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `FoundationEdge_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface PolygonFloorSlabSealSpec {
  id: string;
  floorY: number;
  pointsXZ: Array<[number, number]>;
  yTopRel?: number;
  thickness?: number;
  material?: SealSurfaceMaterialKind;
  uvScale?: number;
}

/** Solid flush polygonal floor slab extruded strictly inside diagonal/chamfered wing footprints. */
export function addPolygonFloorSlabSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: PolygonFloorSlabSealSpec,
): THREE.Mesh {
  const pts = spec.pointsXZ;
  const h = Math.max(0.06, spec.thickness ?? 0.38);
  const yBottom = spec.floorY + (spec.yTopRel ?? -0.022) - h;
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], -pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], -pts[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const uvScale = spec.uvScale ?? (spec.material === 'stone_tile' ? 0.55 : 0.35);
  applySealWorldPlanarUVs(geo, 0, yBottom, 0, uvScale);

  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'oak']);
  mesh.position.set(0, yBottom, 0);
  tagSealMesh(mesh, `FloorSlabSeal_${spec.id}`, false, true);
  parent.add(mesh);
  return mesh;
}
```

#### `client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts` (`L1-L713` of `713`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file · Supporting DDA spatial wall triangle indexer & raycaster
- **On-Disk SHA-256:** `60cb2f62fe6603617b3a1926d024ad30230725623b79900242b41bc5f6cbbee0` · **LF SHA-256:** `9d597c7b0b04783780a54a85c478aa66285bec02c3b668904a3f149fd63843e7`

```ts
import * as THREE from 'three';

interface TriData {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
}

export interface HorizontalRayHit {
  dist: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

/**
 * Fast XZ spatial triangle index for non-architectural meshes of `buildingRoot`.
 * Replaces O(N) Three.js unindexed Raycaster traversals (~100ms/ray) with O(1)
 * 2D DDA cell lookups (<0.05ms/ray) for perimeter glazing and corridor artwork anchoring.
 */
export class WallSurfaceIndex {
  private readonly cellSize = 0.65;
  private readonly bins = new Map<string, TriData[]>();

  constructor(buildingRoot: THREE.Object3D, floorY: number) {
    buildingRoot.updateMatrixWorld(true);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const n = new THREE.Vector3();

    const yMinBand = floorY + 0.1;
    const yMaxBand = floorY + 4.4;

    buildingRoot.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh || obj.userData.isArchitecturalAddition) return;
      const mesh = obj as THREE.Mesh;
      const pos = mesh.geometry.getAttribute('position');
      if (!pos) return;
      const idx = mesh.geometry.getIndex();
      const mw = mesh.matrixWorld;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

        a.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0)).applyMatrix4(mw);
        b.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1)).applyMatrix4(mw);
        c.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2)).applyMatrix4(mw);

        const maxY = Math.max(a.y, b.y, c.y);
        const minY = Math.min(a.y, b.y, c.y);
        if (maxY < yMinBand || minY > yMaxBand) continue;

        ab.subVectors(b, a);
        ac.subVectors(c, a);
        n.crossVectors(ab, ac);
        const len = n.length();
        if (len < 1e-6) continue;
        n.divideScalar(len);
        // Skip purely horizontal floor/roof ceiling triangles
        if (Math.abs(n.y) > 0.72) continue;

        const tri: TriData = {
          ax: a.x, ay: a.y, az: a.z,
          bx: b.x, by: b.y, bz: b.z,
          cx: c.x, cy: c.y, cz: c.z,
          nx: n.x, ny: n.y, nz: n.z,
        };

        const minC = Math.floor(Math.min(a.x, b.x, c.x) / this.cellSize);
        const maxC = Math.floor(Math.max(a.x, b.x, c.x) / this.cellSize);
        const minR = Math.floor(Math.min(a.z, b.z, c.z) / this.cellSize);
        const maxR = Math.floor(Math.max(a.z, b.z, c.z) / this.cellSize);
        for (let cc = minC; cc <= maxC; cc++) {
          for (let rr = minR; rr <= maxR; rr++) {
            const key = `${cc},${rr}`;
            let bucket = this.bins.get(key);
            if (!bucket) {
              bucket = [];
              this.bins.set(key, bucket);
            }
            bucket.push(tri);
          }
        }
      }
    });
  }

  /** Cast a horizontal XZ ray at fixed Y (`oy`) up to `maxDist`, returning nearest hit. */
  raycastHorizontal(
    ox: number,
    oy: number,
    oz: number,
    dxRaw: number,
    dzRaw: number,
    maxDist = 14.0,
  ): HorizontalRayHit | null {
    const len = Math.hypot(dxRaw, dzRaw);
    if (len < 1e-6) return null;
    const dx = dxRaw / len;
    const dz = dzRaw / len;

    let bestT = maxDist;
    let bestTri = null as TriData | null;
    const seen = new Set<TriData>();

    const stepSample = this.cellSize * 0.65;
    let prevKey = '';
    for (let s = 0; s <= maxDist; s += stepSample) {
      const cx = Math.floor((ox + dx * s) / this.cellSize);
      const cz = Math.floor((oz + dz * s) / this.cellSize);
      for (let oxCell = -1; oxCell <= 1; oxCell++) {
        for (let ozCell = -1; ozCell <= 1; ozCell++) {
          const key = `${cx + oxCell},${cz + ozCell}`;
          if (oxCell === 0 && ozCell === 0) {
            if (key === prevKey) continue;
            prevKey = key;
          }
          const bucket = this.bins.get(key);
          if (!bucket) continue;

          for (const tri of bucket) {
            if (seen.has(tri)) continue;
            seen.add(tri);

            // Fast Y-band reject before Möller–Trumbore
            if (
              (tri.ay < oy && tri.by < oy && tri.cy < oy) ||
              (tri.ay > oy && tri.by > oy && tri.cy > oy)
            ) {
              continue;
            }

            const e1x = tri.bx - tri.ax;
            const e1y = tri.by - tri.ay;
            const e1z = tri.bz - tri.az;
            const e2x = tri.cx - tri.ax;
            const e2y = tri.cy - tri.ay;
            const e2z = tri.cz - tri.az;

            // h = dir x e2 (dir.y === 0)
            const hx = -dz * e2y;
            const hy = dz * e2x - dx * e2z;
            const hz = dx * e2y;
            const a = e1x * hx + e1y * hy + e1z * hz;
            if (Math.abs(a) < 1e-7) continue;

            const f = 1 / a;
            const sx = ox - tri.ax;
            const sy = oy - tri.ay;
            const sz = oz - tri.az;
            const u = f * (sx * hx + sy * hy + sz * hz);
            if (u < -0.0001 || u > 1.0001) continue;

            const qx = sy * e1z - sz * e1y;
            const qy = sz * e1x - sx * e1z;
            const qz = sx * e1y - sy * e1x;
            const v = f * (dx * qx + dz * qz);
            if (v < -0.0001 || u + v > 1.0002) continue;

            const t = f * (e2x * qx + e2y * qy + e2z * qz);
            if (t > 0.01 && t < bestT) {
              bestT = t;
              bestTri = tri;
            }
          }
        }
      }
      if (bestTri && s > bestT + this.cellSize) break;
    }

    const hit = bestTri;
    if (!hit) return null;
    // Flip normal so it points back toward ray origin (double-sided GLB support)
    const dot = hit.nx * dx + hit.nz * dz;
    const sign = dot > 0 ? -1 : 1;
    return {
      dist: bestT,
      point: new THREE.Vector3(ox + dx * bestT, oy, oz + dz * bestT),
      normal: new THREE.Vector3(hit.nx * sign, hit.ny * sign, hit.nz * sign).normalize(),
    };
  }
}

export interface MeshGeometryHealth {
  meshName: string;
  vertexCount: number;
  triangleCount: number;
  indexed: boolean;
  nonFiniteVertexCount: number;
  outOfRangeIndexCount: number;
  degenerateTriangleCount: number;
  missingNormals: boolean;
  invalidBounds: boolean;
  side: THREE.Side;
  role: 'glb' | 'addition' | 'glass' | 'door_leaf' | 'plinth_ground';
}

export interface IndexedMeshMeta {
  id: string;
  meshName: string;
  role: 'glb' | 'addition' | 'glass' | 'door_leaf' | 'plinth_ground';
  isGlass: boolean;
  isDoorLeaf: boolean;
  isAddition: boolean;
  isPlinthOrGround: boolean;
  side: THREE.Side;
}

export interface SpatialHit3D {
  dist: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  faceNormal: THREE.Vector3;
  frontFacing: boolean;
  mesh: IndexedMeshMeta;
}

export interface SpatialRayOptions {
  includeGlass?: boolean;
  includeDoorLeaves?: boolean;
  includePlinthOrGround?: boolean;
  /** Default true: single-sided triangles reject rays hitting their invisible back side. */
  respectCulling?: boolean;
  minT?: number;
}

interface FullTriData {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
  minY: number;
  maxY: number;
  meshIdx: number;
}

function classifyStructuralMesh(mesh: THREE.Mesh): IndexedMeshMeta | null {
  let curr: THREE.Object3D | null = mesh;
  let isAddition = false;
  let isDoorLeaf = false;
  let isPlinthOrGround = false;
  let glassByName = false;
  const chainNames: string[] = [];

  while (curr) {
    if (!curr.visible) return null;
    const ud = curr.userData as Record<string, unknown>;
    if (
      ud.ignoreArchitecturalAudit === true ||
      ud.isFurniture === true ||
      ud.isWorkstation === true ||
      ud.isAgent === true ||
      ud.isCharacter === true ||
      typeof ud.furnitureId === 'string'
    ) {
      return null;
    }
    const lower = (curr.name || '').toLowerCase();
    const isNamedDoor = typeof ud.doorId === 'string' || lower.startsWith('door_assembly_');
    if (
      !isNamedDoor &&
      (lower.includes('diagnostics') ||
        lower.includes('navoverlay') ||
        lower.includes('selectionring') ||
        lower.includes('fireegress') ||
        lower.startsWith('workstation_') ||
        lower.startsWith('agent_') ||
        lower.startsWith('ceo_player'))
    ) {
      return null;
    }
    if (ud.isArchitecturalAddition === true) isAddition = true;
    if (ud.isDoorLeaf === true || lower.includes('door_leaf') || lower === 'leaf') isDoorLeaf = true;
    if (ud.isPlinthOrGround === true || lower.includes('plinth') || lower === 'campus_ground') {
      isPlinthOrGround = true;
    }
    if (
      (lower.includes('glass') || lower.includes('pane') || lower.includes('glaze')) &&
      !lower.includes('frame') &&
      !lower.includes('mullion') &&
      !lower.includes('track') &&
      !lower.includes('seal') &&
      !lower.includes('handle')
    ) {
      glassByName = true;
    }
    if (curr.name) chainNames.push(curr.name);
    curr = curr.parent;
  }

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const anyVisibleMat = mats.some((m) => m && m.visible !== false);
  if (!anyVisibleMat) return null;

  let side: THREE.Side = THREE.FrontSide;
  let isGlassMat = false;
  for (const m of mats) {
    if (!m || m.visible === false) continue;
    if (m.side === THREE.DoubleSide) side = THREE.DoubleSide;
    else if (m.side === THREE.BackSide && side !== THREE.DoubleSide) side = THREE.BackSide;
    const physical = m as THREE.MeshPhysicalMaterial;
    if ((typeof physical.transmission === 'number' && physical.transmission > 0.1) || (m.transparent && m.opacity < 0.9)) {
      isGlassMat = true;
    }
  }

  const isGlass = isGlassMat || glassByName;
  const role: IndexedMeshMeta['role'] = isPlinthOrGround
    ? 'plinth_ground'
    : isDoorLeaf
      ? 'door_leaf'
      : isGlass
        ? 'glass'
        : isAddition
          ? 'addition'
          : 'glb';

  return {
    id: chainNames.slice().reverse().join('/') || mesh.uuid,
    meshName: mesh.name || '(unnamed_mesh)',
    role,
    isGlass,
    isDoorLeaf,
    isAddition,
    isPlinthOrGround,
    side,
  };
}

/**
 * Complete 3D spatial triangle index across GLB building + procedural additions + glazing.
 * Performs full 3D DDA raycasting with backface-culling awareness and BufferGeometry validation.
 */
export class ArchitecturalSpatialIndex {
  private readonly cellSize = 0.65;
  private readonly tris: FullTriData[] = [];
  private readonly bins = new Map<string, number[]>();
  private readonly meshMetas: IndexedMeshMeta[] = [];
  private readonly geometryHealthList: MeshGeometryHealth[] = [];
  public readonly buildingBounds = new THREE.Box3();
  private visitedEpoch = new Uint32Array(0);
  private epoch = 0;

  constructor(roots: readonly THREE.Object3D[]) {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const n = new THREE.Vector3();

    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const meta = classifyStructuralMesh(obj);
        if (!meta) return;

        const geom = obj.geometry as THREE.BufferGeometry | undefined;
        if (!geom) return;
        const pos = geom.getAttribute('position');
        if (!pos) return;

        const idxAttr = geom.getIndex();
        const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(pos.count / 3);
        const normalAttr = geom.getAttribute('normal');

        let nonFiniteVertexCount = 0;
        for (let vi = 0; vi < pos.count; vi++) {
          const px = pos.getX(vi);
          const py = pos.getY(vi);
          const pz = pos.getZ(vi);
          if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
            nonFiniteVertexCount++;
          }
        }

        let outOfRangeIndexCount = 0;
        if (idxAttr) {
          for (let ii = 0; ii < idxAttr.count; ii++) {
            const iv = idxAttr.getX(ii);
            if (iv < 0 || iv >= pos.count) outOfRangeIndexCount++;
          }
        }

        if (!geom.boundingBox) geom.computeBoundingBox();
        const bb = geom.boundingBox;
        const invalidBounds =
          !bb ||
          !Number.isFinite(bb.min.x) || !Number.isFinite(bb.min.y) || !Number.isFinite(bb.min.z) ||
          !Number.isFinite(bb.max.x) || !Number.isFinite(bb.max.y) || !Number.isFinite(bb.max.z);

        const meshIdx = this.meshMetas.length;
        this.meshMetas.push(meta);
        const wm = obj.matrixWorld;
        let degenerateTriangleCount = 0;

        for (let t = 0; t < triCount; t++) {
          const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
          const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
          if (i0 >= pos.count || i1 >= pos.count || i2 >= pos.count || i0 < 0 || i1 < 0 || i2 < 0) {
            continue;
          }

          a.fromBufferAttribute(pos, i0).applyMatrix4(wm);
          b.fromBufferAttribute(pos, i1).applyMatrix4(wm);
          c.fromBufferAttribute(pos, i2).applyMatrix4(wm);

          if (!Number.isFinite(a.x + a.y + a.z + b.x + b.y + b.z + c.x + c.y + c.z)) {
            continue;
          }

          ab.subVectors(b, a);
          ac.subVectors(c, a);
          n.crossVectors(ab, ac);
          const lenSq = n.lengthSq();
          if (lenSq < 1e-12) {
            degenerateTriangleCount++;
            continue;
          }
          n.divideScalar(Math.sqrt(lenSq));

          const minY = Math.min(a.y, b.y, c.y);
          const maxY = Math.max(a.y, b.y, c.y);

          if (!meta.isPlinthOrGround) {
            this.buildingBounds.expandByPoint(a);
            this.buildingBounds.expandByPoint(b);
            this.buildingBounds.expandByPoint(c);
          }

          const triIndex = this.tris.length;
          this.tris.push({
            ax: a.x, ay: a.y, az: a.z,
            bx: b.x, by: b.y, bz: b.z,
            cx: c.x, cy: c.y, cz: c.z,
            nx: n.x, ny: n.y, nz: n.z,
            minY, maxY,
            meshIdx,
          });

          const minGx = Math.floor(Math.min(a.x, b.x, c.x) / this.cellSize);
          const maxGx = Math.floor(Math.max(a.x, b.x, c.x) / this.cellSize);
          const minGz = Math.floor(Math.min(a.z, b.z, c.z) / this.cellSize);
          const maxGz = Math.floor(Math.max(a.z, b.z, c.z) / this.cellSize);
          for (let gx = minGx; gx <= maxGx; gx++) {
            for (let gz = minGz; gz <= maxGz; gz++) {
              const key = `${gx},${gz}`;
              let bucket = this.bins.get(key);
              if (!bucket) {
                bucket = [];
                this.bins.set(key, bucket);
              }
              bucket.push(triIndex);
            }
          }
        }

        this.geometryHealthList.push({
          meshName: meta.id,
          vertexCount: pos.count,
          triangleCount: triCount,
          indexed: Boolean(idxAttr),
          nonFiniteVertexCount,
          outOfRangeIndexCount,
          degenerateTriangleCount,
          missingNormals: !normalAttr,
          invalidBounds,
          side: meta.side,
          role: meta.role,
        });
      });
    }

    this.visitedEpoch = new Uint32Array(this.tris.length);
  }

  public get triangleCount(): number {
    return this.tris.length;
  }

  public get meshCount(): number {
    return this.meshMetas.length;
  }

  public get geometryHealth(): readonly MeshGeometryHealth[] {
    return this.geometryHealthList;
  }

  private isMeshIncluded(meshIdx: number, opts: SpatialRayOptions): boolean {
    const meta = this.meshMetas[meshIdx];
    if (meta.isGlass && !opts.includeGlass) return false;
    if (meta.isDoorLeaf && !opts.includeDoorLeaves) return false;
    if (meta.isPlinthOrGround && opts.includePlinthOrGround === false) return false;
    return true;
  }

  private testTriangle(
    triIdx: number,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    minT: number, maxT: number,
    respectCulling: boolean,
  ): { t: number; frontFacing: boolean } | null {
    const tri = this.tris[triIdx];
    const meta = this.meshMetas[tri.meshIdx];
    const dotN = tri.nx * dx + tri.ny * dy + tri.nz * dz;
    const frontFacing = dotN < 0;

    if (respectCulling && meta.side !== THREE.DoubleSide) {
      if (meta.side === THREE.FrontSide && dotN >= -1e-6) return null;
      if (meta.side === THREE.BackSide && dotN <= 1e-6) return null;
    }

    const e1x = tri.bx - tri.ax;
    const e1y = tri.by - tri.ay;
    const e1z = tri.bz - tri.az;
    const e2x = tri.cx - tri.ax;
    const e2y = tri.cy - tri.ay;
    const e2z = tri.cz - tri.az;

    const hx = dy * e2z - dz * e2y;
    const hy = dz * e2x - dx * e2z;
    const hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-8) return null;

    const f = 1.0 / det;
    const sx = ox - tri.ax;
    const sy = oy - tri.ay;
    const sz = oz - tri.az;
    const u = f * (sx * hx + sy * hy + sz * hz);
    if (u < -0.0002 || u > 1.0002) return null;

    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = f * (dx * qx + dy * qy + dz * qz);
    if (v < -0.0002 || u + v > 1.0004) return null;

    const t = f * (e2x * qx + e2y * qy + e2z * qz);
    if (t < minT || t > maxT) return null;
    return { t, frontFacing };
  }

  public raycastNearest(
    ox: number, oy: number, oz: number,
    dxIn: number, dyIn: number, dzIn: number,
    maxDist: number,
    opts: SpatialRayOptions = {},
  ): SpatialHit3D | null {
    const hits = this.raycastInternal(ox, oy, oz, dxIn, dyIn, dzIn, maxDist, opts, false);
    return hits.length > 0 ? hits[0] : null;
  }

  public raycastAll(
    ox: number, oy: number, oz: number,
    dxIn: number, dyIn: number, dzIn: number,
    maxDist: number,
    opts: SpatialRayOptions = {},
  ): SpatialHit3D[] {
    return this.raycastInternal(ox, oy, oz, dxIn, dyIn, dzIn, maxDist, opts, true);
  }

  /** Fast vertical downward column probe returning all hit Ys from highest to lowest. */
  public probeVerticalColumn(
    x: number,
    z: number,
    fromY: number,
    minY: number,
    opts: SpatialRayOptions = {},
  ): SpatialHit3D[] {
    if (fromY <= minY) return [];
    return this.raycastInternal(x, fromY, z, 0, -1, 0, fromY - minY, opts, true);
  }

  private raycastInternal(
    ox: number, oy: number, oz: number,
    dxIn: number, dyIn: number, dzIn: number,
    maxDist: number,
    opts: SpatialRayOptions,
    collectAll: boolean,
  ): SpatialHit3D[] {
    const dLen = Math.hypot(dxIn, dyIn, dzIn);
    if (dLen < 1e-8 || this.tris.length === 0) return [];
    const dx = dxIn / dLen;
    const dy = dyIn / dLen;
    const dz = dzIn / dLen;
    const minT = opts.minT ?? 0.015;
    const respectCulling = opts.respectCulling ?? true;

    this.epoch++;
    if (this.epoch >= 0xfffffff0) {
      this.visitedEpoch.fill(0);
      this.epoch = 1;
    }
    const ep = this.epoch;

    const results: Array<{ t: number; triIdx: number; frontFacing: boolean }> = [];
    let bestT = maxDist;
    let bestTriIdx = -1;
    let bestFrontFacing = true;

    const horizLen = Math.hypot(dx, dz);
    if (horizLen < 1e-5) {
      const gx = Math.floor(ox / this.cellSize);
      const gz = Math.floor(oz / this.cellSize);
      const bucket = this.bins.get(`${gx},${gz}`);
      if (bucket) {
        const yMinRay = Math.min(oy, oy + dy * maxDist) - 0.03;
        const yMaxRay = Math.max(oy, oy + dy * maxDist) + 0.03;
        for (let bi = 0; bi < bucket.length; bi++) {
          const triIdx = bucket[bi];
          if (this.visitedEpoch[triIdx] === ep) continue;
          const tri = this.tris[triIdx];
          if (tri.maxY < yMinRay || tri.minY > yMaxRay) continue;
          if (!this.isMeshIncluded(tri.meshIdx, opts)) continue;
          this.visitedEpoch[triIdx] = ep;
          const res = this.testTriangle(triIdx, ox, oy, oz, dx, dy, dz, minT, collectAll ? maxDist : bestT, respectCulling);
          if (!res) continue;
          if (collectAll) {
            results.push({ t: res.t, triIdx, frontFacing: res.frontFacing });
          } else if (res.t < bestT) {
            bestT = res.t;
            bestTriIdx = triIdx;
            bestFrontFacing = res.frontFacing;
          }
        }
      }
    } else {
      const steps = Math.ceil((maxDist * horizLen) / (this.cellSize * 0.45)) + 2;
      const stepD = maxDist / steps;
      // Bounding Y margin must cover any triangle inside the 3x3 neighboring cell footprint
      const yPad = Math.abs(dy) * ((this.cellSize * 2.5) / Math.max(0.15, horizLen)) + 0.65;
      let prevGx = Number.NaN;
      let prevGz = Number.NaN;

      for (let s = 0; s <= steps; s++) {
        const tApprox = Math.min(s * stepD, maxDist);
        if (!collectAll && bestTriIdx >= 0 && tApprox - stepD > bestT) break;

        const px = ox + dx * tApprox;
        const py = oy + dy * tApprox;
        const pz = oz + dz * tApprox;
        const cx = Math.floor(px / this.cellSize);
        const cz = Math.floor(pz / this.cellSize);
        if (cx === prevGx && cz === prevGz) continue;
        prevGx = cx;
        prevGz = cz;

        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          for (let gz = cz - 1; gz <= cz + 1; gz++) {
            const bucket = this.bins.get(`${gx},${gz}`);
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const triIdx = bucket[bi];
              if (this.visitedEpoch[triIdx] === ep) continue;
              const tri = this.tris[triIdx];
              if (tri.maxY < py - yPad || tri.minY > py + yPad) continue;
              if (!this.isMeshIncluded(tri.meshIdx, opts)) continue;
              this.visitedEpoch[triIdx] = ep;
              const res = this.testTriangle(
                triIdx,
                ox, oy, oz,
                dx, dy, dz,
                minT,
                collectAll ? maxDist : bestT,
                respectCulling,
              );
              if (!res) continue;
              if (collectAll) {
                results.push({ t: res.t, triIdx, frontFacing: res.frontFacing });
              } else if (res.t < bestT) {
                bestT = res.t;
                bestTriIdx = triIdx;
                bestFrontFacing = res.frontFacing;
              }
            }
          }
        }
      }
    }

    const toHit = (t: number, triIdx: number, frontFacing: boolean): SpatialHit3D => {
      const tri = this.tris[triIdx];
      const meta = this.meshMetas[tri.meshIdx];
      const dot = tri.nx * dx + tri.ny * dy + tri.nz * dz;
      const sign = dot > 0 ? -1 : 1;
      return {
        dist: t,
        point: new THREE.Vector3(ox + dx * t, oy + dy * t, oz + dz * t),
        normal: new THREE.Vector3(tri.nx * sign, tri.ny * sign, tri.nz * sign),
        faceNormal: new THREE.Vector3(tri.nx, tri.ny, tri.nz),
        frontFacing,
        mesh: meta,
      };
    };

    if (!collectAll) {
      return bestTriIdx >= 0 ? [toHit(bestT, bestTriIdx, bestFrontFacing)] : [];
    }

    results.sort((a, b) => a.t - b.t);
    return results.map((r) => toHit(r.t, r.triIdx, r.frontFacing));
  }
}
```

#### `client/atelier-planner/src/features/canvas/architecture/CampusEnvironment.ts` (`L1-L945` of `945`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `6dbb9cd77e6217ec45cde6741b5eea8354cc5d47421c5092b19b27f5b55de2bf` · **LF SHA-256:** `119744f3394dbf583240139007993d1319af3072beec37eec66275635fdea28a`

```ts
import * as THREE from 'three';
import { DAYTIME_ENVIRONMENT_PRESET, type DynamicEnvironmentState, type EnvironmentPresetConfig } from './EnvironmentConfig';
import { QUALITY_TIER_CONFIGS, type QualityTier } from '../../simulation/qualitySettings';
import { getPBRTextures } from './PBRTextures';
import { AtelierWarmMaterials } from './MaterialTheme';

export interface CampusEnvironmentMetrics {
  qualityTier: QualityTier;
  treeCount: number;
  grassTuftCount: number;
  boulderCount: number;
  outdoorLampCount: number;
  pondActive: boolean;
}

export interface CampusEnvironment {
  update(t: number, dt?: number): void;
  updateAtmosphere(env: DynamicEnvironmentState): void;
  setQualityTier(tier: QualityTier): void;
  getMetrics(): CampusEnvironmentMetrics;
  dispose(): void;
}

/** Legacy sky fallback helper retained for API compatibility (dynamic Sky lives in AtmosphericSky.ts). */
export function setupSky(scene: THREE.Scene, preset: EnvironmentPresetConfig = DAYTIME_ENVIRONMENT_PRESET): void {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, preset.skyZenith);
  g.addColorStop(0.32, preset.skyUpper);
  g.addColorStop(0.7, preset.skyHorizon);
  g.addColorStop(1.0, preset.skyGround);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 256);
  const sky = new THREE.CanvasTexture(c);
  sky.colorSpace = THREE.SRGBColorSpace;
  scene.background = sky;
}

function makeSeededRng(seedStart: number) {
  let s = seedStart | 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function displaceIrregularRock(geo: THREE.BufferGeometry, seed: number, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n =
      Math.sin(v.x * 3.1 + seed) * 0.16 +
      Math.cos(v.y * 4.2 + seed * 1.7) * 0.14 +
      Math.sin(v.z * 3.7 - seed * 0.9) * 0.15;
    const f = 1 + n;
    v.set(v.x * f * sx, v.y * f * sy, v.z * f * sz);
    if (v.y < -0.15 * sy) v.y *= 0.65; // sit solidly on soil/shore
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function displaceCanopyCluster(geo: THREE.BufferGeometry, seed: number): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const fold =
      Math.sin(v.x * 4.5 + seed) * 0.13 +
      Math.cos(v.y * 5.0 - seed * 0.7) * 0.11 +
      Math.sin(v.z * 4.1 + seed * 1.3) * 0.12;
    v.multiplyScalar(1 + fold);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Full outdoor Atelier Campus landscape & botanical world:
 *  - Undulating multi-zone terrain meadow with subtle vertex color variation
 *  - Layered stone courtyard, East Reception plaza & stepped Pond path
 *  - Instanced swaying grass tuft clusters
 *  - Multi-silhouette botanical trees (layered broadleaf oaks, tiered alpine pines, pondside willows)
 *  - Faceted irregular granite boulders & stone shoreline outcrops
 *  - Reflective animated Koi Pond with lily pads, blossoms & arched timber bridge
 *  - Dusk/night reactive pathway bollards & entrance/pond accent lights
 */
export function setupCampus(
  scene: THREE.Scene,
  building: THREE.Object3D,
  initialQuality: QualityTier = 'balanced',
): CampusEnvironment {
  const localTextures: THREE.Texture[] = [];
  const localMaterials: THREE.Material[] = [];
  const localGeos: THREE.BufferGeometry[] = [];
  const group = new THREE.Group();
  group.name = 'OutdoorCampusEnvironment';

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    localGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    localMaterials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    localTextures.push(t);
    return t;
  };

  const pbr = getPBRTextures();
  const box = new THREE.Box3().setFromObject(building);
  const bSize = box.getSize(new THREE.Vector3());
  const GROUND_Y = 0.0; // Exterior campus ground level at GLB base (interior floor slab sits cleanly inside plinth)
  const rng = makeSeededRng(42077);
  let activeTier: QualityTier = initialQuality;

  // ── 1. Undulating Multi-Zone Meadow Ground (flat building/plaza pad, soft hills beyond 40m) ──
  const terrainGeo = trackGeo(new THREE.PlaneGeometry(310, 310, 48, 48));
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.attributes.position;
  const tColors = new Float32Array(tPos.count * 3);
  const col = new THREE.Color();

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);

    // Compute radial distance outside flat campus pad
    const padX = Math.max(0, Math.abs(x - 1.5) - 39);
    const padZ = Math.max(0, Math.abs(z) - 27);
    const padDist = Math.hypot(padX, padZ);
    const hillMask = THREE.MathUtils.smoothstep(padDist, 2, 46);

    const wave1 = Math.sin(x * 0.042 + 0.5) * Math.cos(z * 0.038 - 0.3) * 3.4;
    const wave2 = Math.sin((x + z) * 0.085) * 1.15;
    const ridge = Math.max(0, Math.sin(x * 0.024 - z * 0.022 + 1.2)) * 2.8;
    const elevation = hillMask * Math.max(0, wave1 + wave2 + ridge + 1.4);

    // Subtle depression under East Koi Pond (31, -12.8) so shoreline transitions organically
    const pondD = Math.hypot((x - 31) / 6.8, (z + 12.8) / 8.2);
    const pondDip = pondD < 1.15 ? -0.35 * (1 - THREE.MathUtils.smoothstep(pondD, 0.4, 1.15)) : 0;

    tPos.setY(i, GROUND_Y + elevation + pondDip);

    // Meadow color mottling: lush sunlit green patches, deep mossy tones under outer hills
    const nPatch = Math.sin(x * 0.14 + z * 0.11) * 0.5 + Math.cos(x * 0.27 - z * 0.21) * 0.5;
    if (hillMask > 0.45) {
      col.setRGB(0.56 - nPatch * 0.06, 0.72 + nPatch * 0.08, 0.44 - nPatch * 0.04);
    } else {
      col.setRGB(0.68 + nPatch * 0.08, 0.80 + nPatch * 0.06, 0.54 + nPatch * 0.05);
    }
    tColors[i * 3] = col.r;
    tColors[i * 3 + 1] = col.g;
    tColors[i * 3 + 2] = col.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(tColors, 3));
  terrainGeo.computeVertexNormals();

  const groundMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    vertexColors: true,
    map: pbr.grass.map,
    normalMap: pbr.grass.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: pbr.grass.roughnessMap,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.22,
  }));
  const ground = new THREE.Mesh(terrainGeo, groundMat);
  ground.name = 'SculptedMeadowTerrain';
  ground.receiveShadow = true;
  group.add(ground);

  // Soft perimeter forest treeline backdrop ring framing the far horizon cleanly
  const horizonRidgeMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x3D5B34,
    roughness: 0.96,
    metalness: 0,
    envMapIntensity: 0.18,
  }));
  const horizonGeo = trackGeo(new THREE.CylinderGeometry(132, 148, 7.5, 48, 1, true));
  const horizonRing = new THREE.Mesh(horizonGeo, horizonRidgeMat);
  horizonRing.position.set(0, GROUND_Y + 2.4, 0);
  horizonRing.material.side = THREE.BackSide;
  horizonRing.receiveShadow = true;
  group.add(horizonRing);

  // ── 2. Stone Courtyard Apron, Reception Promenade, West Path & Soil Beds ──
  const stonePathMat = trackMat(AtelierWarmMaterials.stone.clone());
  const soilMat = trackMat(new THREE.MeshStandardMaterial({
    map: pbr.soil.map,
    normalMap: pbr.soil.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: pbr.soil.roughnessMap,
    roughness: 0.95,
    envMapIntensity: 0.2,
  }));
  const graniteMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x8E887E,
    map: pbr.granite.map,
    normalMap: pbr.granite.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: pbr.granite.roughnessMap,
    roughness: 0.86,
    metalness: 0.04,
    flatShading: true,
    envMapIntensity: 0.28,
  }));

  const courtyard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(49.2, 0.06, 37.2)), stonePathMat);
  courtyard.position.set(0, GROUND_Y + 0.015, 0);
  courtyard.receiveShadow = true;
  group.add(courtyard);

  const plaza = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(25.8, 0.06, 5.4)), stonePathMat);
  plaza.position.set(37.5, GROUND_Y + 0.015, 0);
  plaza.receiveShadow = true;
  group.add(plaza);

  // Stepped garden flagstones branching from Entrance Plaza North toward East Koi Pond
  for (let i = 0; i < 6; i++) {
    const stone = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.62, 0.68, 0.1, 7)), graniteMat);
    stone.scale.set(1.15, 1, 0.85);
    stone.rotation.y = rng() * Math.PI;
    stone.position.set(26.5 + i * 1.15, GROUND_Y + 0.07, -4.4 - i * 0.95);
    stone.receiveShadow = true;
    group.add(stone);
  }

  // Timber West Welcome Kiosk & gravel plaza (-31.2, -2.5)
  const kioskPad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.6, 0.14, 5.2)), graniteMat);
  kioskPad.position.set(-31.2, GROUND_Y + 0.07, -2.5);
  kioskPad.receiveShadow = true;
  group.add(kioskPad);

  const kiosk = new THREE.Group();
  const kioskPostGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.09, 2.5, 8));
  [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]].forEach(([kx, kz]) => {
    const post = new THREE.Mesh(kioskPostGeo, AtelierWarmMaterials.woodDark);
    post.position.set(kx, 1.25, kz);
    post.castShadow = true;
    kiosk.add(post);
  });
  const counter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.2, 0.95, 0.7)), AtelierWarmMaterials.deskTop);
  counter.position.set(0, 0.48, 0.75);
  counter.castShadow = true;
  kiosk.add(counter);
  const kioskRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(1.95, 0.95, 4)), AtelierWarmMaterials.woodDark);
  kioskRoof.position.set(0, 2.85, 0);
  kioskRoof.rotation.y = Math.PI / 4;
  kioskRoof.castShadow = true;
  kiosk.add(kioskRoof);
  kiosk.position.set(-31.2, GROUND_Y + 0.12, -2.5);
  group.add(kiosk);

  // Sculpted Raised Soil Flowerbeds flanking Reception Plaza & West Kiosk
  const bedCoords: Array<[number, number, number, number]> = [
    [25.8, -5.6, 4.4, 2.2],
    [30.2, 5.8, 4.4, 2.2],
    [-25.6, -12.6, 3.6, 2.2],
    [-25.6, 12.6, 3.6, 2.2],
    [12.0, -20.2, 6.4, 2.1],
    [-12.0, 20.2, 6.4, 2.1],
  ];
  const flowerCols = [0xE66858, 0xE6BA4C, 0xD792CF, 0xFFF3DE];
  const flowerMats = flowerCols.map((hex) => trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72 })));
  const blossomGeo = trackGeo(new THREE.IcosahedronGeometry(0.14, 0));

  bedCoords.forEach(([bx, bz, bw, bd], bi) => {
    const curb = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(bw + 0.35, 0.28, bd + 0.35)), AtelierWarmMaterials.wallDark);
    curb.position.set(bx, GROUND_Y + 0.14, bz);
    curb.castShadow = true;
    curb.receiveShadow = true;
    group.add(curb);

    const dirt = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(bw, 0.32, bd)), soilMat);
    dirt.position.set(bx, GROUND_Y + 0.15, bz);
    dirt.receiveShadow = true;
    group.add(dirt);

    for (let j = 0; j < 7; j++) {
      const fx = bx + (rng() - 0.5) * (bw - 0.5);
      const fz = bz + (rng() - 0.5) * (bd - 0.5);
      const shrub = new THREE.Mesh(
        trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(0.32 + rng() * 0.14, 1), bi * 11 + j)),
        AtelierWarmMaterials.plant,
      );
      shrub.scale.set(1.1, 0.72, 1.0);
      shrub.position.set(fx, GROUND_Y + 0.42, fz);
      shrub.castShadow = true;
      group.add(shrub);

      const bloom = new THREE.Mesh(blossomGeo, flowerMats[(j + bi) % flowerMats.length]);
      bloom.position.set(fx + (rng() - 0.5) * 0.2, GROUND_Y + 0.62, fz + (rng() - 0.5) * 0.2);
      group.add(bloom);
    }
  });

  // Campus courtyard teak & cast-iron benches
  const benchData: Array<[number, number, number]> = [
    [25.6, -9.2, Math.PI * 0.75],
    [25.6, 9.2, Math.PI * 0.25],
    [-25.6, -5.2, Math.PI * 0.5],
    [-25.6, 5.2, Math.PI * 0.5],
    [0, -19.8, 0],
    [0, 19.8, Math.PI],
  ];
  const benchSeatGeo = trackGeo(new THREE.BoxGeometry(1.65, 0.1, 0.52));
  const benchBackGeo = trackGeo(new THREE.BoxGeometry(1.65, 0.38, 0.08));
  const benchLegGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.46, 0.48));
  benchData.forEach(([bx, bz, rot]) => {
    const bg = new THREE.Group();
    const s = new THREE.Mesh(benchSeatGeo, AtelierWarmMaterials.wood);
    s.position.y = 0.46;
    s.castShadow = true;
    bg.add(s);
    const bk = new THREE.Mesh(benchBackGeo, AtelierWarmMaterials.wood);
    bk.position.set(0, 0.72, -0.22);
    bk.castShadow = true;
    bg.add(bk);
    [-0.65, 0.65].forEach((lx) => {
      const leg = new THREE.Mesh(benchLegGeo, AtelierWarmMaterials.metal);
      leg.position.set(lx, 0.23, 0);
      bg.add(leg);
    });
    bg.position.set(bx, GROUND_Y + 0.08, bz);
    bg.rotation.y = rot;
    group.add(bg);
  });

  // ── 3. Upgraded East Koi Pond (31, -12.8) — Pebbled Basin, Reflections, Lilies, Bridge ──
  const pondX = 31;
  const pondZ = -12.8;

  const pondBed = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(7.2, 32)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x263B3A, roughness: 0.96, map: pbr.granite.map })),
  );
  pondBed.rotation.x = -Math.PI / 2;
  pondBed.scale.set(0.84, 1.0, 1.15);
  pondBed.position.set(pondX, GROUND_Y - 0.16, pondZ);
  pondBed.receiveShadow = true;
  group.add(pondBed);

  // Procedural animated dual-ripple water normals + physical reflection
  const waterNormCanvas = document.createElement('canvas');
  waterNormCanvas.width = 256;
  waterNormCanvas.height = 256;
  const wCtx = waterNormCanvas.getContext('2d')!;
  const wImg = wCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const p = (y * 256 + x) * 4;
      const nx = Math.sin((x / 256) * Math.PI * 12 + Math.cos((y / 256) * Math.PI * 6)) * 0.26;
      const ny = Math.cos((y / 256) * Math.PI * 10 + Math.sin((x / 256) * Math.PI * 8)) * 0.26;
      wImg.data[p] = Math.round((nx * 0.5 + 0.5) * 255);
      wImg.data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      wImg.data[p + 2] = 240;
      wImg.data[p + 3] = 255;
    }
  }
  wCtx.putImageData(wImg, 0, 0);
  const waterNormTex = trackTex(new THREE.CanvasTexture(waterNormCanvas));
  waterNormTex.wrapS = waterNormTex.wrapT = THREE.RepeatWrapping;
  waterNormTex.repeat.set(3.5, 3.5);

  const waterMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x1E6578,
    roughness: 0.08,
    metalness: 0.26,
    normalMap: waterNormTex,
    normalScale: new THREE.Vector2(0.32, 0.32),
    envMapIntensity: QUALITY_TIER_CONFIGS[activeTier].waterReflection,
    transparent: true,
    opacity: 0.86,
  }));
  const pondWater = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(6.9, 36)), waterMat);
  pondWater.name = 'EastKoiPondWater';
  pondWater.rotation.x = -Math.PI / 2;
  pondWater.scale.set(0.84, 1.0, 1.15);
  pondWater.position.set(pondX, GROUND_Y + 0.04, pondZ);
  pondWater.receiveShadow = true;
  group.add(pondWater);

  // Irregular granite shore boulders & soil banks around pond edge
  let boulderCount = 0;
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2 + (rng() - 0.5) * 0.12;
    const rad = 5.75 + rng() * 0.55;
    const bx = pondX + Math.cos(a) * rad * 0.88;
    const bz = pondZ + Math.sin(a) * rad * 1.14;
    const sx = 0.55 + rng() * 0.55;
    const sy = 0.28 + rng() * 0.34;
    const sz = 0.45 + rng() * 0.48;
    const rockGeo = trackGeo(displaceIrregularRock(new THREE.DodecahedronGeometry(0.65, 1), i * 17, sx, sy, sz));
    const rock = new THREE.Mesh(rockGeo, graniteMat);
    rock.position.set(bx, GROUND_Y + sy * 0.2, bz);
    rock.rotation.y = rng() * Math.PI * 2;
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
    boulderCount++;
  }

  // Scattered scenic perimeter boulder outcrops framing the forest groves & West Kiosk
  const scenicRockClusters: Array<[number, number, number]> = [
    [-28.5, -18.5, 1.2], [-34.5, 9.5, 1.35], [22.0, -23.5, 1.1],
    [39.5, -5.5, 1.4], [38.0, 11.5, 1.25], [-16.0, 24.5, 1.3],
    [14.0, 24.5, 1.15], [-38.0, -14.5, 1.5],
  ];
  scenicRockClusters.forEach(([cx, cz, scale], ci) => {
    for (let k = 0; k < 3; k++) {
      const rx = cx + (rng() - 0.5) * 2.2;
      const rz = cz + (rng() - 0.5) * 2.2;
      const sc = scale * (0.55 + rng() * 0.65);
      const rg = trackGeo(displaceIrregularRock(new THREE.DodecahedronGeometry(0.85, 1), 900 + ci * 13 + k, sc * 1.2, sc * 0.72, sc));
      const mesh = new THREE.Mesh(rg, graniteMat);
      mesh.position.set(rx, GROUND_Y + sc * 0.22, rz);
      mesh.rotation.set(rng() * 0.2, rng() * Math.PI * 2, rng() * 0.2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      boulderCount++;
    }
  });

  // Lily pads, lotus blossoms, arched timber bridge & 4 animated Koi
  const padGeo = trackGeo(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 14, 1, false, 0.2, Math.PI * 1.8));
  const padMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3D7F44, roughness: 0.78 }));
  const lotusMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xF2A2BA, roughness: 0.55 }));
  const lotusGeo = trackGeo(new THREE.ConeGeometry(0.14, 0.18, 7));

  for (let i = 0; i < 12; i++) {
    const lx = pondX + (rng() - 0.5) * 7.4;
    const lz = pondZ + (rng() - 0.5) * 9.8;
    if (Math.hypot((lx - pondX) / 4.2, (lz - pondZ) / 6.0) > 1.0) continue;
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(lx, GROUND_Y + 0.06, lz);
    pad.rotation.y = rng() * Math.PI * 2;
    group.add(pad);
    if (i % 3 === 0) {
      const lotus = new THREE.Mesh(lotusGeo, lotusMat);
      lotus.position.set(lx, GROUND_Y + 0.14, lz);
      lotus.rotation.x = Math.PI;
      group.add(lotus);
    }
  }

  // Timber arched pond bridge across South bay
  const bridgeGroup = new THREE.Group();
  const plankGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.1, 2.3));
  for (let i = -5; i <= 5; i++) {
    const plank = new THREE.Mesh(plankGeo, AtelierWarmMaterials.woodDark);
    plank.position.set(i * 0.48, Math.cos((i / 6) * Math.PI * 0.5) * 0.45 + 0.16, 0);
    plank.rotation.z = -Math.sin((i / 6) * Math.PI * 0.5) * 0.18;
    plank.castShadow = true;
    plank.receiveShadow = true;
    bridgeGroup.add(plank);
  }
  const railPostGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.06, 0.95, 6));
  [-2.3, 0, 2.3].forEach((px) => {
    [-1.08, 1.08].forEach((pz) => {
      const post = new THREE.Mesh(railPostGeo, AtelierWarmMaterials.woodDark);
      post.position.set(px, 0.62, pz);
      post.castShadow = true;
      bridgeGroup.add(post);
    });
  });
  bridgeGroup.position.set(pondX + 0.3, GROUND_Y + 0.02, pondZ + 4.3);
  bridgeGroup.rotation.y = 0.2;
  group.add(bridgeGroup);

  const koiActors: Array<{ mesh: THREE.Group; phase: number; speed: number; rx: number; rz: number }> = [];
  const koiMatOrange = trackMat(new THREE.MeshStandardMaterial({ color: 0xF5793B, roughness: 0.35 }));
  const koiMatCream = trackMat(new THREE.MeshStandardMaterial({ color: 0xFBE9D7, roughness: 0.35 }));
  const koiBodyGeo = trackGeo(new THREE.CapsuleGeometry(0.09, 0.34, 4, 8));
  koiBodyGeo.rotateZ(Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const kg = new THREE.Group();
    const body = new THREE.Mesh(koiBodyGeo, i % 2 === 0 ? koiMatOrange : koiMatCream);
    const tail = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.09, 0.22, 4)), i % 2 === 0 ? koiMatCream : koiMatOrange);
    tail.rotation.z = -Math.PI / 2;
    tail.position.x = -0.26;
    kg.add(body, tail);
    kg.position.set(pondX, GROUND_Y - 0.03, pondZ);
    group.add(kg);
    koiActors.push({ mesh: kg, phase: i * 1.65, speed: 0.32 + i * 0.07, rx: 1.8 + i * 0.45, rz: 2.8 + i * 0.5 });
  }

  // ── 4. Dusk/Night Reactive Pathway Bollards & Exterior Accent Lights ──
  const metalPostMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2F2925, roughness: 0.48, metalness: 0.72 }));
  const lampPostGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.08, 1.38, 8));
  const lampBulbGeo = trackGeo(new THREE.SphereGeometry(0.14, 10, 10));
  const lampCapGeo = trackGeo(new THREE.ConeGeometry(0.24, 0.14, 8));
  const lampGlowMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFF5DF,
    emissive: 0xFFCE88,
    emissiveIntensity: 0.2,
    roughness: 0.28,
  }));
  const lampCoords: Array<[number, number]> = [
    [24.2, -3.5], [27.8, 2.8],
    [29.5, -3.5], [29.5, 3.5],
    [-25.4, -8.5], [-25.4, 8.5],
    [-14.5, -18.8], [14.5, -18.8],
    [-14.5, 18.8], [14.5, 18.8],
    [24.2, -16.8], [25.6, 15.5],
    [37.8, -12.0], [-29.0, 0.0],
  ];
  lampCoords.forEach(([lx, lz]) => {
    const post = new THREE.Mesh(lampPostGeo, metalPostMat);
    post.position.set(lx, GROUND_Y + 0.69, lz);
    post.castShadow = true;
    group.add(post);
    const bulb = new THREE.Mesh(lampBulbGeo, lampGlowMat);
    bulb.position.set(lx, GROUND_Y + 1.44, lz);
    group.add(bulb);
    const cap = new THREE.Mesh(lampCapGeo, metalPostMat);
    cap.position.set(lx, GROUND_Y + 1.56, lz);
    group.add(cap);
  });

  // Two pooled outdoor dusk/night accent PointLights (plaza + pond bridge)
  const plazaNightLight = new THREE.PointLight(0xFFCF8A, 0, 16, 1.8);
  plazaNightLight.position.set(27.0, GROUND_Y + 2.8, 0.0);
  const bridgeNightLight = new THREE.PointLight(0xFFCF8A, 0, 15, 1.8);
  bridgeNightLight.position.set(pondX + 0.3, GROUND_Y + 2.6, pondZ + 4.3);
  group.add(plazaNightLight, bridgeNightLight);

  // ── 5. Multi-Silhouette Botanical Trees & Swaying Grass Tuft Clusters ──
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5A3F2B, roughness: 0.92, map: pbr.walnut.map }));
  const oakLeafMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    roughness: 0.86,
    map: pbr.foliage.map,
    normalMap: pbr.foliage.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    flatShading: true,
    envMapIntensity: 0.24,
  }));
  const pineLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x355C36, roughness: 0.88, flatShading: true, envMapIntensity: 0.22 }));
  const willowLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x678D44, roughness: 0.84, flatShading: true, envMapIntensity: 0.25 }));

  const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.34, 2.7, 7));
  const oakSubCrownGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(1.5, 1), 101));
  const oakSideCrownGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(1.12, 1), 203));
  const pineConeGeo = trackGeo(new THREE.ConeGeometry(1.55, 2.7, 8));
  const willowCrownGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(1.85, 1), 307));
  const shrubGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(0.68, 1), 409));
  const frondGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.10, 1.75, 5));

  interface TreeSpot { x: number; z: number; scale: number; rot: number; kind: 'oak' | 'pine' | 'willow'; tint: number }
  const treeSpots: TreeSpot[] = [];

  const canPlaceTree = (tx: number, tz: number): boolean => {
    if (Math.abs(tx) < bSize.x / 2 + 3.2 && Math.abs(tz) < bSize.z / 2 + 3.2) return false;
    if (tx > 21.5 && tx < 34.5 && Math.abs(tz) < 11.2) return false; // clear entrance promenade & switchback terrace apron
    if (Math.hypot(tx + 31.2, tz + 2.5) < 4.5) return false;       // clear west kiosk
    if (Math.hypot((tx - pondX) / 7.8, (tz - pondZ) / 9.4) < 1.0) return false; // clear koi pond
    return true;
  };

  // Curated courtyard oaks + pond willows + multi-ring dense perimeter woodland
  const fixedCourtyardTrees: Array<[number, number, 'oak' | 'pine' | 'willow', number]> = [
    [-26.5, -16.8, 'oak', 1.05], [-26.5, 16.5, 'oak', 1.1],
    [-27.5, 0.2, 'pine', 1.0], [-14.0, -21.2, 'oak', 1.0],
    [13.5, -21.5, 'pine', 1.05], [-13.5, 21.2, 'oak', 1.0],
    [13.5, 21.2, 'oak', 1.1], [27.0, -20.5, 'willow', 1.15],
    [36.5, -16.2, 'willow', 1.2], [35.5, -5.0, 'willow', 1.05],
    [27.8, 14.8, 'oak', 1.08], [32.5, 11.2, 'pine', 1.0],
  ];
  const oakTints = [0x6E9A4E, 0x5B8642, 0x7DA856, 0x4F7A3B];
  fixedCourtyardTrees.forEach(([x, z, kind, scale], idx) => {
    treeSpots.push({ x, z, scale, rot: rng() * Math.PI * 2, kind, tint: oakTints[idx % oakTints.length] });
  });

  // Ring 1 & 2 natural perimeter woodland (max 158 total trees)
  for (let i = 0; i < 146; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = i < 65 ? (38 + rng() * 24) : (62 + rng() * 56);
    const tx = Math.cos(ang) * rad;
    const tz = Math.sin(ang) * rad;
    if (!canPlaceTree(tx, tz)) continue;
    const kind = i % 3 === 0 ? 'pine' : 'oak';
    treeSpots.push({
      x: tx,
      z: tz,
      scale: 0.92 + rng() * 0.68,
      rot: rng() * Math.PI * 2,
      kind,
      tint: oakTints[i % oakTints.length],
    });
  }

  // Group dynamic botanical meshes inside forestGroup so quality tier density toggles fast
  const forestGroup = new THREE.Group();
  forestGroup.name = 'BotanicalForestAndGrass';
  group.add(forestGroup);

  let builtTreeCount = 0;
  let builtGrassCount = 0;

  const rebuildBotanicalLayer = (tier: QualityTier) => {
    // Dispose existing children cleanly on quality toggle
    while (forestGroup.children.length > 0) {
      const ch = forestGroup.children.pop()!;
      forestGroup.remove(ch);
      ch.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
    }

    const cfg = QUALITY_TIER_CONFIGS[tier];
    const activeTrees = treeSpots.slice(0, Math.round(treeSpots.length * cfg.forestDensity));
    builtTreeCount = activeTrees.length;

    const oaks = activeTrees.filter((t) => t.kind === 'oak');
    const pines = activeTrees.filter((t) => t.kind === 'pine');
    const willows = activeTrees.filter((t) => t.kind === 'willow');

    const dummy = new THREE.Object3D();
    const tmpCol = new THREE.Color();

    const groundHeightAt = (x: number, z: number): number => {
      const padX = Math.max(0, Math.abs(x - 1.5) - 39);
      const padZ = Math.max(0, Math.abs(z) - 27);
      const padDist = Math.hypot(padX, padZ);
      const hillMask = THREE.MathUtils.smoothstep(padDist, 2, 46);
      const wave1 = Math.sin(x * 0.042 + 0.5) * Math.cos(z * 0.038 - 0.3) * 3.4;
      const wave2 = Math.sin((x + z) * 0.085) * 1.15;
      const ridge = Math.max(0, Math.sin(x * 0.024 - z * 0.022 + 1.2)) * 2.8;
      return GROUND_Y + hillMask * Math.max(0, wave1 + wave2 + ridge + 1.4);
    };

    // Instanced Multi-Crown Oaks (trunk + main crown + 2 asymmetric lobe sub-crowns)
    if (oaks.length > 0) {
      const trMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, oaks.length);
      const cMain = new THREE.InstancedMesh(oakSubCrownGeo, oakLeafMat, oaks.length);
      const cSide1 = new THREE.InstancedMesh(oakSideCrownGeo, oakLeafMat, oaks.length);
      const cSide2 = new THREE.InstancedMesh(oakSideCrownGeo, oakLeafMat, oaks.length);
      trMesh.castShadow = cMain.castShadow = true;
      cSide1.castShadow = cSide2.castShadow = false;
      cMain.receiveShadow = cSide1.receiveShadow = true;

      oaks.forEach((tr, i) => {
        const gy = groundHeightAt(tr.x, tr.z);
        dummy.position.set(tr.x, gy + 1.3 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.setScalar(tr.scale);
        dummy.updateMatrix();
        trMesh.setMatrixAt(i, dummy.matrix);

        tmpCol.setHex(tr.tint);
        dummy.position.set(tr.x, gy + 3.2 * tr.scale, tr.z);
        dummy.scale.set(1.05 * tr.scale, 0.92 * tr.scale, 1.02 * tr.scale);
        dummy.updateMatrix();
        cMain.setMatrixAt(i, dummy.matrix);
        cMain.setColorAt(i, tmpCol);

        dummy.position.set(tr.x + Math.cos(tr.rot) * 0.95 * tr.scale, gy + 2.75 * tr.scale, tr.z + Math.sin(tr.rot) * 0.95 * tr.scale);
        dummy.rotation.set(0.1, tr.rot + 1.1, 0);
        dummy.scale.set(0.9 * tr.scale, 0.78 * tr.scale, 0.9 * tr.scale);
        dummy.updateMatrix();
        cSide1.setMatrixAt(i, dummy.matrix);
        cSide1.setColorAt(i, tmpCol.clone().multiplyScalar(0.92));

        dummy.position.set(tr.x - Math.cos(tr.rot + 0.8) * 0.85 * tr.scale, gy + 2.85 * tr.scale, tr.z - Math.sin(tr.rot + 0.8) * 0.85 * tr.scale);
        dummy.rotation.set(-0.08, tr.rot - 1.2, 0);
        dummy.scale.set(0.84 * tr.scale, 0.74 * tr.scale, 0.84 * tr.scale);
        dummy.updateMatrix();
        cSide2.setMatrixAt(i, dummy.matrix);
        cSide2.setColorAt(i, tmpCol.clone().multiplyScalar(1.08));
      });
      trMesh.instanceMatrix.needsUpdate = true;
      cMain.instanceMatrix.needsUpdate = true;
      cSide1.instanceMatrix.needsUpdate = true;
      cSide2.instanceMatrix.needsUpdate = true;
      if (cMain.instanceColor) cMain.instanceColor.needsUpdate = true;
      if (cSide1.instanceColor) cSide1.instanceColor.needsUpdate = true;
      if (cSide2.instanceColor) cSide2.instanceColor.needsUpdate = true;
      forestGroup.add(trMesh, cMain, cSide1, cSide2);
    }

    // Instanced Multi-Tiered Alpine Pines (trunk + 3 stacked needle tiers)
    if (pines.length > 0) {
      const trMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, pines.length);
      const tier1 = new THREE.InstancedMesh(pineConeGeo, pineLeafMat, pines.length);
      const tier2 = new THREE.InstancedMesh(pineConeGeo, pineLeafMat, pines.length);
      const tier3 = new THREE.InstancedMesh(pineConeGeo, pineLeafMat, pines.length);
      trMesh.castShadow = tier1.castShadow = true;
      tier2.castShadow = tier3.castShadow = false;
      tier1.receiveShadow = tier2.receiveShadow = true;

      pines.forEach((tr, i) => {
        const gy = groundHeightAt(tr.x, tr.z);
        dummy.position.set(tr.x, gy + 1.25 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.setScalar(tr.scale);
        dummy.updateMatrix();
        trMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 2.65 * tr.scale, tr.z);
        dummy.scale.set(1.12 * tr.scale, 1.0 * tr.scale, 1.12 * tr.scale);
        dummy.updateMatrix();
        tier1.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 3.85 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot + 0.5, 0);
        dummy.scale.set(0.84 * tr.scale, 0.85 * tr.scale, 0.84 * tr.scale);
        dummy.updateMatrix();
        tier2.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 4.9 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot + 1.1, 0);
        dummy.scale.set(0.56 * tr.scale, 0.72 * tr.scale, 0.56 * tr.scale);
        dummy.updateMatrix();
        tier3.setMatrixAt(i, dummy.matrix);
      });
      [trMesh, tier1, tier2, tier3].forEach((m) => { m.instanceMatrix.needsUpdate = true; });
      forestGroup.add(trMesh, tier1, tier2, tier3);
    }

    // Lakeside Weeping Willows with drooping frond drapes
    if (willows.length > 0) {
      const trMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, willows.length);
      const wCrown = new THREE.InstancedMesh(willowCrownGeo, willowLeafMat, willows.length);
      const frondMesh = new THREE.InstancedMesh(frondGeo, willowLeafMat, willows.length * 6);
      trMesh.castShadow = wCrown.castShadow = true;

      willows.forEach((tr, i) => {
        const gy = groundHeightAt(tr.x, tr.z);
        dummy.position.set(tr.x, gy + 1.2 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.set(1.0 * tr.scale, 0.9 * tr.scale, 1.0 * tr.scale);
        dummy.updateMatrix();
        trMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 3.05 * tr.scale, tr.z);
        dummy.scale.set(1.22 * tr.scale, 0.86 * tr.scale, 1.22 * tr.scale);
        dummy.updateMatrix();
        wCrown.setMatrixAt(i, dummy.matrix);

        for (let f = 0; f < 6; f++) {
          const a = (f / 6) * Math.PI * 2 + tr.rot;
          dummy.position.set(
            tr.x + Math.cos(a) * 1.45 * tr.scale,
            gy + 2.0 * tr.scale,
            tr.z + Math.sin(a) * 1.45 * tr.scale,
          );
          dummy.rotation.set(0, 0, Math.cos(a) * 0.08);
          dummy.scale.setScalar(tr.scale);
          dummy.updateMatrix();
          frondMesh.setMatrixAt(i * 6 + f, dummy.matrix);
        }
      });
      trMesh.instanceMatrix.needsUpdate = true;
      wCrown.instanceMatrix.needsUpdate = true;
      frondMesh.instanceMatrix.needsUpdate = true;
      forestGroup.add(trMesh, wCrown, frondMesh);
    }

    // Undergrowth Shrub Clusters
    const shrubSpots: Array<[number, number, number]> = [];
    for (let i = 0; i < Math.round(78 * cfg.forestDensity); i++) {
      const ang = (i / 78) * Math.PI * 2 + 0.17;
      const rad = 32 + (i % 7) * 6.8;
      const sx = Math.cos(ang) * rad;
      const sz = Math.sin(ang) * rad;
      if (!canPlaceTree(sx, sz)) continue;
      shrubSpots.push([sx, sz, 0.65 + (i % 4) * 0.2]);
    }
    if (shrubSpots.length > 0) {
      const sMesh = new THREE.InstancedMesh(shrubGeo, AtelierWarmMaterials.plant, shrubSpots.length);
      sMesh.castShadow = false;
      sMesh.receiveShadow = true;
      shrubSpots.forEach(([sx, sz, sc], i) => {
        const gy = groundHeightAt(sx, sz);
        dummy.position.set(sx, gy + 0.35 * sc, sz);
        dummy.rotation.set(0, i * 1.1, 0);
        dummy.scale.set(sc * 1.25, sc * 0.78, sc);
        dummy.updateMatrix();
        sMesh.setMatrixAt(i, dummy.matrix);
      });
      sMesh.instanceMatrix.needsUpdate = true;
      forestGroup.add(sMesh);
    }

    // Instanced Multi-Blade Slender Grass Tuft Clusters across courtyard borders, pond bank & meadow
    const grassCount = cfg.grassCount;
    builtGrassCount = grassCount;
    const bladeVerts: number[] = [];
    const bladeCount = 5;
    for (let b = 0; b < bladeCount; b++) {
      const ang = (b / bladeCount) * Math.PI * 2 + 0.35;
      const spreadX = Math.cos(ang) * 0.08;
      const spreadZ = Math.sin(ang) * 0.08;
      const tipX = Math.cos(ang) * 0.16;
      const tipZ = Math.sin(ang) * 0.16;
      const h = 0.24 + (b % 3) * 0.07;
      const perpX = -Math.sin(ang) * 0.028;
      const perpZ = Math.cos(ang) * 0.028;
      // Triangle blade: base left, base right, outward curved tip
      bladeVerts.push(
        spreadX - perpX, 0, spreadZ - perpZ,
        spreadX + perpX, 0, spreadZ + perpZ,
        tipX, h, tipZ,
      );
    }
    const tuftGeo = new THREE.BufferGeometry();
    tuftGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladeVerts, 3));
    tuftGeo.computeVertexNormals();
    const tuftMat = new THREE.MeshStandardMaterial({
      color: 0xFFFFFF,
      roughness: 0.88,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.2,
    });
    const grassMesh = new THREE.InstancedMesh(tuftGeo, tuftMat, grassCount);
    const grRng = makeSeededRng(88421);
    let placedTufts = 0;
    let attempts = 0;
    while (placedTufts < grassCount && attempts < grassCount * 6) {
      attempts++;
      let gx = (grRng() - 0.5) * 116;
      let gz = (grRng() - 0.5) * 96;
      // Bias extra tufts organically around pond bank just outside granite boulders
      if (placedTufts % 5 === 0) {
        const pa = grRng() * Math.PI * 2;
        const pr = 6.3 + grRng() * 2.5;
        gx = pondX + Math.cos(pa) * pr * 0.92;
        gz = pondZ + Math.sin(pa) * pr * 1.18;
      }
      // Exclude interior courtyard slab & pond water basin
      if (Math.abs(gx) < 24.5 && Math.abs(gz) < 18.5) continue;
      if (gx > 22.0 && gx < 51.0 && Math.abs(gz) < 3.4) continue;
      if (Math.hypot((gx - pondX) / 5.95, (gz - pondZ) / 7.95) < 1.0) continue;

      const gy = groundHeightAt(gx, gz);
      const sc = 0.78 + grRng() * 0.65;
      dummy.position.set(gx, gy + 0.01, gz);
      dummy.rotation.set(0, grRng() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * (0.85 + grRng() * 0.45), sc);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placedTufts, dummy.matrix);
      tmpCol.setHex(placedTufts % 3 === 0 ? 0x6D9B45 : placedTufts % 3 === 1 ? 0x56823A : 0x82AB4E);
      grassMesh.setColorAt(placedTufts, tmpCol);
      placedTufts++;
    }
    grassMesh.count = placedTufts;
    builtGrassCount = placedTufts;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    forestGroup.add(grassMesh);
  };

  rebuildBotanicalLayer(activeTier);

  // Clean subtle building floor shadow catcher (no brown overhang)
  const shTex = trackTex(new THREE.CanvasTexture((() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 18, 64, 64, 62);
    g.addColorStop(0, 'rgba(30,22,16,0.34)');
    g.addColorStop(0.65, 'rgba(30,22,16,0.12)');
    g.addColorStop(1, 'rgba(30,22,16,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return c;
  })()));
  const shadow = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(bSize.x * 1.12, bSize.z * 1.12)),
    trackMat(new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = GROUND_Y + 0.19;
  group.add(shadow);

  scene.add(group);

  return {
    update(t: number) {
      waterNormTex.offset.x = t * 0.022;
      waterNormTex.offset.y = Math.sin(t * 0.35) * 0.032;
      for (const koi of koiActors) {
        const ang = t * koi.speed + koi.phase;
        const x = pondX + Math.cos(ang) * koi.rx;
        const z = pondZ + Math.sin(ang) * koi.rz;
        const nx = pondX + Math.cos(ang + 0.05) * koi.rx;
        const nz = pondZ + Math.sin(ang + 0.05) * koi.rz;
        koi.mesh.position.x = x;
        koi.mesh.position.z = z;
        koi.mesh.rotation.y = Math.atan2(-(nz - z), nx - x);
      }
    },
    updateAtmosphere(env: DynamicEnvironmentState) {
      const n = env.nightFactor;
      const d = env.duskFactor;
      lampGlowMat.emissiveIntensity = 0.18 + n * 2.25 + d * 0.65;
      const outdoorIntensity = Math.max(0, (n - 0.15) / 0.85) * 2.35;
      plazaNightLight.intensity = outdoorIntensity;
      bridgeNightLight.intensity = outdoorIntensity * 0.88;
    },
    setQualityTier(tier: QualityTier) {
      if (tier === activeTier) return;
      activeTier = tier;
      waterMat.envMapIntensity = QUALITY_TIER_CONFIGS[tier].waterReflection;
      rebuildBotanicalLayer(tier);
    },
    getMetrics() {
      return {
        qualityTier: activeTier,
        treeCount: builtTreeCount,
        grassTuftCount: builtGrassCount,
        boulderCount,
        outdoorLampCount: lampCoords.length,
        pondActive: true,
      };
    },
    dispose() {
      scene.remove(group);
      localGeos.forEach((g) => g.dispose());
      localMaterials.forEach((m) => m.dispose());
      localTextures.forEach((tex) => tex.dispose());
      forestGroup.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          o.geometry?.dispose();
          if (!Array.isArray(o.material)) o.material?.dispose();
          o.dispose();
        }
      });
    },
  };
}
```

#### `client/atelier-planner/src/features/canvas/lighting/LightingZoneManager.ts` (`L1-L689` of `689`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `2e551fc11bb6318de32671c0503b2c55cd1e4de8bff5f9a06c75f7527cc10096` · **LF SHA-256:** `7027535b989ed2dee1d06f3d5469b848d35f708b1201d84ad7fb32289c97bce3`

```ts
import * as THREE from 'three';
import type { PlacedItemMeta } from '../../ai-agents/types';
import type { RoomId, WorkstationSpec } from '../../simulation/types';
import { AUTHORITATIVE_DOORS } from '../../simulation/doorGraph';
import { BRAIN_ANCHOR, ROOM_ZONES } from '../architecture/SpatialConfig';
import { WallSurfaceIndex } from '../architecture/WallSurfaceIndex';
import { isAgentOnDuty } from '../../simulation/shiftSchedule';

interface WallProbeCandidate {
  probeX: number;
  probeZ: number;
  dirX: number;
  dirZ: number;
  len?: number;
}

interface LedLuminaireSpec {
  roomId: RoomId;
  wallCandidates: readonly WallProbeCandidate[];
  fallbackX: number;
  fallbackZ: number;
  fallbackRotY: number;
  len: number;
  lightX: number;
  lightZ: number;
  safetyMinGlow: number;
  priorityBoost: number;
}

interface BuiltLuminaire {
  spec: LedLuminaireSpec;
  group: THREE.Group;
  diffuserMat: THREE.MeshStandardMaterial;
  currentLevel: number;
}

interface CorridorStripSpec {
  id: string;
  x: number;
  z: number;
  len: number;
  rotY: number;
}

interface TaskBarEntry {
  group: THREE.Group;
  diffuserMat: THREE.MeshStandardMaterial;
}

export interface LightingZoneMetrics {
  isNightMode: boolean;
  nightFactor: number;
  activeRoomIds: RoomId[];
  dimmedRoomIds: RoomId[];
  pooledPointLightsUsed: number;
  activeNightShiftAgents: number;
  ledFixturesCount: number;
  trofferFixturesCount: number;
  corridorSafetyStripsCount: number;
  activeWorkstationTaskLights: number;
}

const POOL_SIZE = 5;
const SCONCE_MOUNT_REL_Y = 2.18;

const ROOM_LED_SPECS: readonly LedLuminaireSpec[] = [
  {
    roomId: 'home_workspace',
    wallCandidates: [
      { probeX: -11.4, probeZ: 12.2, dirX: 1, dirZ: 0 },
      { probeX: -12.6, probeZ: 7.4, dirX: 0, dirZ: -1 },
      { probeX: -19.5, probeZ: 15.2, dirX: 0, dirZ: 1 },
    ],
    fallbackX: -10.22,
    fallbackZ: 12.2,
    fallbackRotY: -Math.PI / 2,
    len: 1.18,
    lightX: -15.6,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'showcase',
    wallCandidates: [
      { probeX: -11.4, probeZ: -12.2, dirX: 1, dirZ: 0 },
      { probeX: -13.0, probeZ: -8.0, dirX: 0, dirZ: 1 },
      { probeX: -19.5, probeZ: -15.2, dirX: 0, dirZ: -1 },
    ],
    fallbackX: -10.22,
    fallbackZ: -12.2,
    fallbackRotY: -Math.PI / 2,
    len: 1.18,
    lightX: -15.6,
    lightZ: -11.6,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'agent_space',
    wallCandidates: [
      { probeX: -8.6, probeZ: 11.6, dirX: -1, dirZ: 0 },
      { probeX: -4.1, probeZ: 11.6, dirX: 1, dirZ: 0 },
      { probeX: -6.4, probeZ: 8.0, dirX: 0, dirZ: -1 },
    ],
    fallbackX: -9.85,
    fallbackZ: 11.6,
    fallbackRotY: Math.PI / 2,
    len: 1.16,
    lightX: -6.4,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'office_floor',
    wallCandidates: [
      { probeX: -8.6, probeZ: -12.0, dirX: -1, dirZ: 0 },
      { probeX: -4.1, probeZ: -12.0, dirX: 1, dirZ: 0 },
      { probeX: -6.4, probeZ: -8.4, dirX: 0, dirZ: 1 },
    ],
    fallbackX: -9.85,
    fallbackZ: -12.0,
    fallbackRotY: Math.PI / 2,
    len: 1.16,
    lightX: -6.4,
    lightZ: -11.6,
    safetyMinGlow: 0.12,
    priorityBoost: 2,
  },
  {
    roomId: 'command_hub',
    wallCandidates: [
      { probeX: 8.6, probeZ: -2.0, dirX: 1, dirZ: 0 },
      { probeX: 8.6, probeZ: 2.0, dirX: 1, dirZ: 0 },
      { probeX: 6.4, probeZ: -2.6, dirX: 0, dirZ: -1 },
    ],
    fallbackX: 9.92,
    fallbackZ: -2.0,
    fallbackRotY: -Math.PI / 2,
    len: 1.14,
    lightX: 5.8,
    lightZ: -0.4,
    safetyMinGlow: 0.24,
    priorityBoost: 3,
  },
  {
    roomId: 'meeting_room',
    wallCandidates: [
      { probeX: 13.8, probeZ: -2.6, dirX: 0, dirZ: -1 },
      { probeX: 13.8, probeZ: 2.6, dirX: 0, dirZ: 1 },
      { probeX: 11.4, probeZ: -2.2, dirX: -1, dirZ: 0 },
    ],
    fallbackX: 13.8,
    fallbackZ: -3.72,
    fallbackRotY: 0,
    len: 1.14,
    lightX: 13.2,
    lightZ: -0.3,
    safetyMinGlow: 0.06,
    priorityBoost: 0,
  },
  {
    roomId: 'knowledge_hub',
    wallCandidates: [
      { probeX: 14.2, probeZ: 8.2, dirX: 0, dirZ: -1 },
      { probeX: 4.8, probeZ: 8.2, dirX: 0, dirZ: -1 },
      { probeX: 3.1, probeZ: 14.4, dirX: -1, dirZ: 0 },
    ],
    fallbackX: 14.2,
    fallbackZ: 6.45,
    fallbackRotY: 0,
    len: 1.18,
    lightX: 12.2,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'ai_club',
    wallCandidates: [
      { probeX: 14.2, probeZ: -8.6, dirX: 0, dirZ: 1 },
      { probeX: 4.8, probeZ: -8.6, dirX: 0, dirZ: 1 },
      { probeX: 3.1, probeZ: -14.6, dirX: -1, dirZ: 0 },
    ],
    fallbackX: 14.2,
    fallbackZ: -7.15,
    fallbackRotY: Math.PI,
    len: 1.18,
    lightX: 12.2,
    lightZ: -11.5,
    safetyMinGlow: 0.10,
    priorityBoost: 0,
  },
  {
    roomId: 'reception',
    wallCandidates: [
      { probeX: 17.6, probeZ: 2.25, dirX: -1, dirZ: 0 },
      { probeX: 17.6, probeZ: -2.35, dirX: -1, dirZ: 0 },
      { probeX: 19.8, probeZ: 3.2, dirX: 1, dirZ: 0 },
    ],
    fallbackX: 16.62,
    fallbackZ: 2.25,
    fallbackRotY: Math.PI / 2,
    len: 0.96,
    lightX: 18.5,
    lightZ: 0.0,
    safetyMinGlow: 0.65,
    priorityBoost: 4,
  },
];

const CORRIDOR_SAFETY_STRIPS: readonly CorridorStripSpec[] = [
  { id: 'spine_east', x: 1.48, z: -1.4, len: 7.0, rotY: Math.PI / 2 },
  { id: 'hall_ne', x: 5.4, z: -5.85, len: 4.2, rotY: 0 },
  { id: 'hall_se', x: 5.4, z: 5.45, len: 4.2, rotY: 0 },
  { id: 'reception_threshold', x: 17.15, z: 0.2, len: 3.0, rotY: Math.PI / 2 },
];

/**
 * Commercial Office Architectural Wall-Sconce & Lighting Zone Manager.
 * Installs sleek wall-anchored architectural linear sconces directly on solid masonry
 * interior walls via WallSurfaceIndex (zero mid-air floating bars over cutaway rooms),
 * low-glare corridor plinth safety strips, and active workstation task-lighting bars,
 * synced cleanly to true building floorY within a strict 5-light GPU budget.
 */
export class LightingZoneManager {
  public readonly group = new THREE.Group();
  private floorY: number;
  private readonly luminaires: BuiltLuminaire[] = [];
  private readonly wallSconcesGroup = new THREE.Group();
  private readonly lightPool: THREE.PointLight[] = [];
  private readonly porticoGroup = new THREE.Group();
  private readonly porticoStripMat: THREE.MeshStandardMaterial;
  private readonly corridorSafetyMat: THREE.MeshStandardMaterial;
  private readonly housingMat: THREE.MeshStandardMaterial;
  private readonly taskLightsGroup = new THREE.Group();
  private readonly taskBars = new Map<string, TaskBarEntry>();
  private mountedSconcesCount = 0;

  private lastMetrics: LightingZoneMetrics = {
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

  constructor(scene: THREE.Scene, floorY: number) {
    this.floorY = floorY;
    this.group.name = 'AtelierLightingZones';
    this.group.position.y = floorY;

    this.housingMat = new THREE.MeshStandardMaterial({
      color: 0x3A3128,
      roughness: 0.34,
      metalness: 0.72,
    });

    this.wallSconcesGroup.name = 'WallMountedSconces';
    this.group.add(this.wallSconcesGroup);
    this.buildInitialLuminaires();

    // Flush low-profile corridor plinth guide strips (emissive only at dusk/night)
    this.corridorSafetyMat = new THREE.MeshStandardMaterial({
      color: 0x4A3A28,
      emissive: 0xFFCE8A,
      emissiveIntensity: 0,
      roughness: 0.35,
      metalness: 0.15,
    });
    for (const c of CORRIDOR_SAFETY_STRIPS) {
      const stripGroup = new THREE.Group();
      stripGroup.name = `corridor_safety_${c.id}`;
      stripGroup.position.set(c.x, 0.016, c.z);
      stripGroup.rotation.y = c.rotY;

      const trim = new THREE.Mesh(new THREE.BoxGeometry(c.len, 0.014, 0.036), this.housingMat);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(c.len - 0.06, 0.010, 0.042), this.corridorSafetyMat);
      lens.position.y = 0.004;
      stripGroup.add(trim, lens);
      this.group.add(stripGroup);
    }

    // Reception flanking entrance wall sconces (anchored to solid portico masonry piers, never mid-air)
    this.porticoStripMat = new THREE.MeshStandardMaterial({
      color: 0xF8F4ED,
      emissive: 0xFFDDA8,
      emissiveIntensity: 0,
      roughness: 0.28,
    });
    this.porticoGroup.name = 'ReceptionPorticoSconces';
    this.group.add(this.porticoGroup);

    // Workstation task-lighting group (synced cleanly per occupied desk)
    this.taskLightsGroup.name = 'WorkstationTaskLights';
    this.group.add(this.taskLightsGroup);

    // Fixed WebGL-safe PointLight pool (strict <= 5 dynamic interior point lights)
    for (let i = 0; i < POOL_SIZE; i++) {
      const pl = new THREE.PointLight(0xFFE7C2, 0, 16.5, 1.65);
      pl.castShadow = false;
      pl.name = `pooled_room_led_${i}`;
      pl.position.set(0, 2.28, 0);
      this.group.add(pl);
      this.lightPool.push(pl);
    }

    scene.add(this.group);
  }

  private createSconceMesh(len: number, diffuserMat: THREE.MeshStandardMaterial): THREE.Group {
    const sconce = new THREE.Group();
    const housing = new THREE.Mesh(new THREE.BoxGeometry(len, 0.056, 0.072), this.housingMat);
    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(len - 0.10, 0.022, 0.058), diffuserMat);
    diffuser.position.set(0, -0.024, 0.008);
    sconce.add(housing, diffuser);
    return sconce;
  }

  private buildInitialLuminaires(): void {
    this.luminaires.length = 0;
    this.wallSconcesGroup.clear();
    for (const spec of ROOM_LED_SPECS) {
      const diffuserMat = new THREE.MeshStandardMaterial({
        color: 0xEFE6D8,
        emissive: 0xFFE3B8,
        emissiveIntensity: 0,
        roughness: 0.26,
        metalness: 0.06,
      });
      const fixture = this.createSconceMesh(spec.len, diffuserMat);
      fixture.name = `wall_sconce_${spec.roomId}`;
      // Provisional position until attachWallLuminaires snaps onto real masonry wall faces
      fixture.position.set(spec.fallbackX, SCONCE_MOUNT_REL_Y, spec.fallbackZ);
      fixture.rotation.y = spec.fallbackRotY;
      fixture.visible = false;
      this.wallSconcesGroup.add(fixture);

      this.luminaires.push({
        spec,
        group: fixture,
        diffuserMat,
        currentLevel: 0.2,
      });
    }
  }

  /**
   * Probes actual GLB sandstone masonry via WallSurfaceIndex and anchors each room's
   * architectural sconce + Reception pier sconces directly against solid walls
   * (strictly avoiding doors, windows, wall screens, and Brain Core curves).
   */
  public attachWallLuminaires(
    wallIndex: WallSurfaceIndex,
    screenPositions: Array<{ x: number; z: number }>,
  ): void {
    const yWorld = this.floorY + SCONCE_MOUNT_REL_Y;
    const tangent = new THREE.Vector3();
    let mounted = 0;

    const findValidWallHit = (cand: WallProbeCandidate, sconceLen: number, roomId: RoomId) => {
      const len = cand.len ?? sconceLen;
      const dir = new THREE.Vector2(cand.dirX, cand.dirZ).normalize();
      tangent.set(-dir.y, 0, dir.x);
      const center = wallIndex.raycastHorizontal(cand.probeX, yWorld, cand.probeZ, dir.x, dir.y, 3.2);
      if (!center || center.dist < 0.22 || Math.abs(center.normal.y) > 0.25) return null;

      // Normal must face back toward room interior probe
      if (center.normal.x * -dir.x + center.normal.z * -dir.y < 0.72) return null;

      // Require continuous masonry across the sconce span & vertical clearance
      const hw = len * 0.45;
      const left = wallIndex.raycastHorizontal(
        cand.probeX + tangent.x * hw,
        yWorld,
        cand.probeZ + tangent.z * hw,
        dir.x,
        dir.y,
        3.2,
      );
      const right = wallIndex.raycastHorizontal(
        cand.probeX - tangent.x * hw,
        yWorld,
        cand.probeZ - tangent.z * hw,
        dir.x,
        dir.y,
        3.2,
      );
      const low = wallIndex.raycastHorizontal(cand.probeX, yWorld - 0.16, cand.probeZ, dir.x, dir.y, 3.2);
      const high = wallIndex.raycastHorizontal(cand.probeX, yWorld + 0.16, cand.probeZ, dir.x, dir.y, 3.2);

      if (!left || !right || !low || !high) return null;
      if (
        Math.abs(left.dist - center.dist) > 0.14 ||
        Math.abs(right.dist - center.dist) > 0.14 ||
        Math.abs(low.dist - center.dist) > 0.14 ||
        Math.abs(high.dist - center.dist) > 0.14
      ) {
        return null;
      }

      const wx = center.point.x;
      const wz = center.point.z;
      const zone = ROOM_ZONES.find((z) => z.id === roomId);
      if (zone) {
        const inX = wx + center.normal.x * 0.22;
        const inZ = wz + center.normal.z * 0.22;
        if (inX < zone.minX - 0.4 || inX > zone.maxX + 0.4 || inZ < zone.minZ - 0.4 || inZ > zone.maxZ + 0.4) {
          return null;
        }
      }
      if (Math.hypot(wx - BRAIN_ANCHOR.x, wz - BRAIN_ANCHOR.z) < 6.4) return null;
      if (
        AUTHORITATIVE_DOORS.some(
          (dr) => dr.pos3D.mode !== 'removed' && Math.hypot(wx - dr.pos3D.x, wz - dr.pos3D.z) < 1.35,
        )
      ) {
        return null;
      }
      if (screenPositions.some((sp) => Math.hypot(wx - sp.x, wz - sp.z) < 1.85)) return null;

      return { hit: center, len };
    };

    for (const lum of this.luminaires) {
      let placed = false;
      for (const cand of lum.spec.wallCandidates) {
        const res = findValidWallHit(cand, lum.spec.len, lum.spec.roomId);
        if (!res) continue;
        const { hit, len } = res;
        lum.group.position.set(
          hit.point.x + hit.normal.x * 0.042,
          SCONCE_MOUNT_REL_Y,
          hit.point.z + hit.normal.z * 0.042,
        );
        lum.group.rotation.y = Math.atan2(hit.normal.x, hit.normal.z);
        if (Math.abs(len - lum.spec.len) > 0.05) {
          lum.group.scale.x = len / lum.spec.len;
        } else {
          lum.group.scale.x = 1;
        }
        lum.group.visible = true;
        placed = true;
        mounted++;
        break;
      }
      if (!placed) {
        lum.group.visible = false;
      }
    }

    // Mount compact vertical architectural sconces flanking Reception on solid interior piers
    this.porticoGroup.clear();
    const pierProbes: readonly WallProbeCandidate[] = [
      { probeX: 17.6, probeZ: -1.4, dirX: -1, dirZ: 0, len: 0.42 },
      { probeX: 17.6, probeZ: 1.4, dirX: -1, dirZ: 0, len: 0.42 },
    ];
    for (let i = 0; i < pierProbes.length; i++) {
      const p = pierProbes[i];
      const dir = new THREE.Vector2(p.dirX, p.dirZ).normalize();
      const hit = wallIndex.raycastHorizontal(p.probeX, yWorld, p.probeZ, dir.x, dir.y, 3.0);
      if (hit && hit.dist > 0.25 && Math.abs(hit.normal.y) <= 0.25) {
        const sconce = new THREE.Group();
        sconce.name = `reception_pier_sconce_${i}`;
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.075), this.housingMat);
        const lens = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.48, 0.082), this.porticoStripMat);
        lens.position.z = 0.008;
        sconce.add(body, lens);
        sconce.position.set(
          hit.point.x + hit.normal.x * 0.042,
          SCONCE_MOUNT_REL_Y - 0.12,
          hit.point.z + hit.normal.z * 0.042,
        );
        sconce.rotation.y = Math.atan2(hit.normal.x, hit.normal.z);
        this.porticoGroup.add(sconce);
      }
    }

    this.mountedSconcesCount = mounted;
  }

  /** Aligns all architectural fixtures & pooled lights cleanly once building floorY resolves. */
  public syncFloorY(floorY: number): void {
    this.floorY = floorY;
    this.group.position.y = floorY;
  }

  private syncWorkstationTaskLights(
    placedItems: PlacedItemMeta[],
    workstations: WorkstationSpec[],
    minutesOfDay: number,
    duskBoost: number,
    isNightMode: boolean,
  ): number {
    const activeDeskIds = new Set<string>();
    const agentById = new Map<string, PlacedItemMeta>();
    for (const item of placedItems) {
      if (item.role) agentById.set(item.id, item);
    }

    let litCount = 0;
    for (const ws of workstations) {
      if (!ws.hasMonitor) continue;
      const occupant = ws.occupiedByAgentId ? agentById.get(ws.occupiedByAgentId) : undefined;
      const onDuty = occupant ? isAgentOnDuty(occupant, minutesOfDay) : false;
      const isActive = Boolean(
        occupant &&
          onDuty &&
          (occupant.status === 'working' ||
            occupant.status === 'celebrate' ||
            (isNightMode && occupant.status !== 'on_leave')),
      );

      let entry = this.taskBars.get(ws.id);
      if (!entry) {
        const g = new THREE.Group();
        g.name = `ws_task_bar_${ws.id}`;
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.024, 0.044), this.housingMat);
        visor.position.y = 0.012;
        const neckArm = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.036, 0.036), this.housingMat);
        neckArm.position.set(0, -0.008, -0.026);
        const clampJaw = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.042, 0.028), this.housingMat);
        clampJaw.position.set(0, -0.024, -0.036);
        const diffuserMat = new THREE.MeshStandardMaterial({
          color: 0xF5EFE6,
          emissive: 0xFFE3B3,
          emissiveIntensity: 0,
          roughness: 0.25,
          metalness: 0.05,
        });
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.014, 0.030), diffuserMat);
        bar.position.y = -0.005;
        g.add(visor, neckArm, clampJaw, bar);
        this.taskLightsGroup.add(g);
        entry = { group: g, diffuserMat };
        this.taskBars.set(ws.id, entry);
      }

      const localMonY = ws.monitorPosition.y - this.floorY;
      const mountY = Math.max(0.95, localMonY + 0.195);
      entry.group.position.set(ws.monitorPosition.x, mountY, ws.monitorPosition.z);
      entry.group.rotation.y = ws.deskOrientationRad;

      // Suppress emissive task glow in bright daytime so hardware looks natural
      const targetEmissive = duskBoost <= 0.01
        ? 0
        : isActive
          ? duskBoost * 1.45
          : isNightMode
            ? 0.04
            : 0;
      entry.diffuserMat.emissiveIntensity = targetEmissive;

      if (isActive) {
        activeDeskIds.add(ws.id);
        litCount++;
      }
    }

    for (const [id, entry] of this.taskBars.entries()) {
      const stillExists = workstations.some((ws) => ws.id === id && ws.hasMonitor);
      entry.group.visible = stillExists;
      if (!activeDeskIds.has(id) && !stillExists) {
        entry.diffuserMat.emissiveIntensity = 0;
      }
    }

    return litCount;
  }

  public update(
    dt: number,
    nightFactor: number,
    minutesOfDay: number,
    placedItems: PlacedItemMeta[],
    resolveRoomId: (x: number, z: number) => RoomId | null,
    workstations: WorkstationSpec[] = [],
  ): LightingZoneMetrics {
    const activeByRoom = new Map<RoomId, number>();
    let nightWorkers = 0;

    for (const item of placedItems) {
      if (!item.role) continue;
      if (!isAgentOnDuty(item, minutesOfDay)) continue;
      nightWorkers++;
      const rid = resolveRoomId(item.position.x, item.position.z);
      if (rid) activeByRoom.set(rid, (activeByRoom.get(rid) ?? 0) + 1);
    }

    const isNightMode = nightFactor >= 0.35;
    const duskBoost = THREE.MathUtils.clamp((nightFactor - 0.12) / 0.88, 0, 1);
    const smoothRate = Math.min(1, dt * 4.5);

    const activeRooms: RoomId[] = [];
    const dimmedRooms: RoomId[] = [];
    const rankedCandidates: Array<{ lum: BuiltLuminaire; score: number; target: number }> = [];

    for (const lum of this.luminaires) {
      const rid = lum.spec.roomId;
      const onDutyCount = activeByRoom.get(rid) ?? 0;
      const isLit = onDutyCount > 0 || rid === 'reception';
      if (isLit) activeRooms.push(rid);
      else dimmedRooms.push(rid);

      const occupiedTarget = isNightMode ? 1.0 : 0.35;
      const unoccupiedTarget = isNightMode ? lum.spec.safetyMinGlow : 0.22;
      const targetLevel = isLit ? occupiedTarget : unoccupiedTarget;

      lum.currentLevel += (targetLevel - lum.currentLevel) * smoothRate;

      // Wall sconces stay off in bright daytime (duskBoost == 0) and glow warmly at dusk/night
      const beamEmissive = duskBoost <= 0.01
        ? 0
        : duskBoost * (0.28 + lum.currentLevel * 1.55);
      lum.diffuserMat.emissiveIntensity = beamEmissive;

      const zone = ROOM_ZONES.find((z) => z.id === rid);
      const occupiedFactor = onDutyCount > 0 ? 10 + onDutyCount * 3 : 0;
      const score = (isLit ? 5 : 0) + occupiedFactor + lum.spec.priorityBoost + (zone ? 0.1 : 0);
      rankedCandidates.push({ lum, score, target: lum.currentLevel });
    }

    this.porticoStripMat.emissiveIntensity = duskBoost <= 0.01 ? 0 : duskBoost * 1.55;
    this.corridorSafetyMat.emissiveIntensity = duskBoost <= 0.01 ? 0 : duskBoost * 0.48;

    const activeTaskLights = this.syncWorkstationTaskLights(
      placedItems,
      workstations,
      minutesOfDay,
      duskBoost,
      isNightMode,
    );

    rankedCandidates.sort((a, b) => b.score - a.score);
    let lightsUsed = 0;
    for (let i = 0; i < this.lightPool.length; i++) {
      const pl = this.lightPool[i];
      const cand = rankedCandidates[i];
      if (!cand || duskBoost < 0.08 || cand.target < 0.16) {
        pl.intensity = 0;
        continue;
      }
      pl.position.set(cand.lum.spec.lightX, 2.28, cand.lum.spec.lightZ);
      pl.intensity = duskBoost * cand.target * 6.2;
      lightsUsed++;
    }

    this.lastMetrics = {
      isNightMode,
      nightFactor: Number(nightFactor.toFixed(3)),
      activeRoomIds: activeRooms,
      dimmedRoomIds: dimmedRooms,
      pooledPointLightsUsed: lightsUsed,
      activeNightShiftAgents: nightWorkers,
      ledFixturesCount: this.mountedSconcesCount + this.porticoGroup.children.length,
      trofferFixturesCount: 0,
      corridorSafetyStripsCount: CORRIDOR_SAFETY_STRIPS.length,
      activeWorkstationTaskLights: activeTaskLights,
    };
    return this.lastMetrics;
  }

  public getMetrics(): LightingZoneMetrics {
    return this.lastMetrics;
  }

  public getFloorY(): number {
    return this.floorY;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
    this.taskBars.clear();
    this.group.parent?.remove(this.group);
  }
}
```

#### `client/atelier-planner/src/features/canvas/engine/PostFX.ts` (`L1-L99` of `99`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `e4abb767ab3feee6239dc66412ea9ff09a71eb3f204bf4bf0fcc27a2c25b48f3` · **LF SHA-256:** `20b3bf4c3637970619db5d39f468bfc45cb70c4bb8d5f8c6911ad3e5b616cedc`

```ts
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * PostFX — Phase 13 "Cinematic Upgrade" (H1).
 *
 * One EffectComposer pipeline replaces the raw renderer.render() call:
 *   RenderPass → UnrealBloomPass (subtle warm glow) → OutputPass
 * (OutputPass = the modern r150+ pattern: it applies the renderer's
 * tone mapping + sRGB color space at the END of the chain, so the
 * intermediate render targets stay linear-HDR and the bloom math is
 * physically correct.)
 *
 * Only true emissives bloom (threshold 1.0): agent screens, the CEO
 * brain core, pendant bulbs, DAG projectors, new accent lighting.
 * Scene-energy contract: sunlit diffuse surfaces are kept BELOW 1.0 linear
 * (sun 1.7 + hemisphere 0.45 + exposure 1.25) so threshold 1.0 can never
 * catch a wall — the walls are matte because the ENERGY is matte, not the
 * bloom config. Strength 0.22 = subtle glow, not sci-fi bloom.
 * Half-resolution bloom mips internally = negligible GPU cost.
 */
export class PostFX {
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private bloomEnabled = true;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.Camera;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    options?: { disabled?: boolean },
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    if (options?.disabled) {
      this.bloomEnabled = false;
      return;
    }

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(renderer.domElement.width, renderer.domElement.height),
      0.16,  // subtle glow on true emissive beacons without blooming walls
      0.45,  // crisp falloff
      1.06,  // strictly above diffuse daytime surfaces
    );
    this.composer.addPass(this.bloom);

    this.composer.addPass(new OutputPass()); // tone mapping + color space (r150+ pattern)
  }

  public setBloomEnabled(enabled: boolean): void {
    this.bloomEnabled = enabled && this.composer !== null;
    if (this.bloom) this.bloom.enabled = this.bloomEnabled;
  }

  /** Adjust subtle bloom strength / threshold across day, dusk and night phases. */
  public setBloomParams(strength: number, threshold = 1.06): void {
    if (!this.bloom) return;
    this.bloom.strength = strength;
    this.bloom.threshold = threshold;
  }

  /** Replace in animate(): composer.render() uses the internally bound camera. */
  public render(): void {
    if (this.composer && this.bloomEnabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** View-switch hook — keep RenderPass in sync with the active camera. */
  public setCamera(camera: THREE.Camera): void {
    this.camera = camera;
    if (this.composer) {
      (this.composer.passes[0] as RenderPass).camera = camera;
    }
  }

  public resize(w: number, h: number): void {
    this.composer?.setSize(w, h);
    this.bloom?.setSize(w, h);
  }

  public dispose(): void {
    this.bloom?.dispose();
    this.composer?.dispose();
  }
}
```

#### `client/atelier-planner/src/features/canvas/materials/GlassPresets.ts` (`L1-L217` of `217`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `9e87c4c19f4e7fbe868466da23170f2465c086e48b5d1de09a0d85979818337f` · **LF SHA-256:** `dcbd6b9348003159023c7349e39ba3b29c3405e4fa93ca14f05731c05085229b`

```ts
import * as THREE from 'three';
import type { QualityTier } from '../../simulation/qualitySettings';

export type GlassPresetKind = 'clear' | 'tinted' | 'frosted' | 'brain';

export interface GlassMetrics {
  qualityTier: QualityTier;
  usingPhysicalMaterial: boolean;
  usingPhysicalTransmission: boolean;
  isSoftwareRenderer: boolean;
  registeredGlassMeshes: number;
  windowAssemblies: number;
  brainGlassArcs: number;
  glassDoorsCount: number;
  glassMaterialInstances: number;
}

interface PresetPair {
  ultra: THREE.Material;
  standard: THREE.Material;
}

/**
 * Shared architectural glass and anodized bronze-metal material library.
 * Keeps `MeshPhysicalMaterial` strictly limited to Ultra tier without multi-pass
 * transmission FBO overhead, with crisp shared `MeshStandardMaterial` presets for Eco & Balanced.
 */
class SharedGlassLibrary {
  readonly bronzeFrameMat = new THREE.MeshStandardMaterial({
    color: 0x26211d,
    roughness: 0.36,
    metalness: 0.82,
    envMapIntensity: 0.65,
  });

  readonly bronzeMullionMat = new THREE.MeshStandardMaterial({
    color: 0x38302a,
    roughness: 0.42,
    metalness: 0.72,
    envMapIntensity: 0.55,
  });

  readonly brushedBrassPullMat = new THREE.MeshStandardMaterial({
    color: 0xd6ad60,
    roughness: 0.24,
    metalness: 0.88,
    envMapIntensity: 0.85,
  });

  private readonly presets: Record<GlassPresetKind, PresetPair> = {
    clear: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0xdff2ff,
        transparent: true,
        opacity: 0.24,
        roughness: 0.08,
        metalness: 0.04,
        transmission: 0,
        ior: 1.5,
        reflectivity: 0.88,
        clearcoat: 0.92,
        clearcoatRoughness: 0.08,
        envMapIntensity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0xbfe2f7,
        transparent: true,
        opacity: 0.30,
        roughness: 0.14,
        metalness: 0.28,
        envMapIntensity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
    tinted: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0x7db3cf,
        transparent: true,
        opacity: 0.42,
        roughness: 0.08,
        metalness: 0.12,
        ior: 1.52,
        reflectivity: 0.94,
        specularIntensity: 1.0,
        clearcoat: 0.90,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.15,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0x6b9ebb,
        transparent: true,
        opacity: 0.44,
        roughness: 0.18,
        metalness: 0.34,
        envMapIntensity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
    frosted: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0xe9eff5,
        transparent: true,
        opacity: 0.50,
        roughness: 0.34,
        metalness: 0.06,
        ior: 1.48,
        clearcoat: 0.40,
        envMapIntensity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0xdde5ed,
        transparent: true,
        opacity: 0.52,
        roughness: 0.42,
        metalness: 0.12,
        envMapIntensity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
    brain: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0xa6cff2,
        transparent: true,
        opacity: 0.30,
        roughness: 0.07,
        metalness: 0.10,
        ior: 1.50,
        reflectivity: 0.94,
        specularIntensity: 1.0,
        clearcoat: 0.94,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.05,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0x8bb6df,
        transparent: true,
        opacity: 0.32,
        roughness: 0.16,
        metalness: 0.30,
        envMapIntensity: 0.70,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
  };

  private meshes = new Set<THREE.Mesh>();
  private tier: QualityTier = 'balanced';
  private softwareRenderer = false;
  private counts = { windows: 0, brainArcs: 0, doors: 0 };

  setSoftwareRenderer(isSoftware: boolean): void {
    this.softwareRenderer = isSoftware;
    if (isSoftware) this.applyQualityTier('eco');
  }

  getMaterial(preset: GlassPresetKind): THREE.Material {
    return this.tier === 'ultra' && !this.softwareRenderer
      ? this.presets[preset].ultra
      : this.presets[preset].standard;
  }

  registerGlassMesh(mesh: THREE.Mesh, preset: GlassPresetKind): void {
    mesh.userData.glassPreset = preset;
    mesh.material = this.getMaterial(preset);
    mesh.renderOrder = 4;
    this.meshes.add(mesh);
  }

  setCounts(partial: Partial<{ windows: number; brainArcs: number; doors: number }>): void {
    if (partial.windows !== undefined) this.counts.windows = partial.windows;
    if (partial.brainArcs !== undefined) this.counts.brainArcs = partial.brainArcs;
    if (partial.doors !== undefined) this.counts.doors = partial.doors;
  }

  applyQualityTier(tier: QualityTier): void {
    this.tier = tier;
    for (const mesh of this.meshes) {
      const preset = mesh.userData.glassPreset as GlassPresetKind | undefined;
      if (!preset || !(preset in this.presets)) continue;
      mesh.material = this.getMaterial(preset);
    }
  }

  resetMeshes(): void {
    this.meshes.clear();
    this.counts = { windows: 0, brainArcs: 0, doors: 0 };
  }

  getMetrics(): GlassMetrics {
    const physical = this.tier === 'ultra' && !this.softwareRenderer;
    return {
      qualityTier: this.tier,
      usingPhysicalMaterial: physical,
      usingPhysicalTransmission: false,
      isSoftwareRenderer: this.softwareRenderer,
      registeredGlassMeshes: this.meshes.size,
      windowAssemblies: this.counts.windows,
      brainGlassArcs: this.counts.brainArcs,
      glassDoorsCount: this.counts.doors,
      glassMaterialInstances: 4,
    };
  }
}

export const glassLibrary = new SharedGlassLibrary();
```

---

## 4. 2D Source Code

All 14 requested 2D pixel-art, fallback, sprite, bot, pet, navigation, board, and door-graph modules, plus `Office2DCanvas.tsx` supporting imports (`office2d/index.ts`, `office2d/types.ts`, `renderer/Camera2D.ts`, `renderer/theme.ts`, `simulation/ceoSync.ts`, `assets/atelierAssetRegistry.ts`).

### Legacy Canvas Fallback Investigation (`Office2DCanvasFallback.tsx` & `Office2DRenderer.ts`)

1. **How it enters the eager production bundle (`dist/assets/index-*.js`):**
   - `App.tsx:45` statically imports `Office2DCanvas` from `../features/office2d` (`index.ts:2`).
   - `Office2DCanvas.tsx:7` statically imports `Office2DCanvasFallback`.
   - `Office2DCanvasFallback.tsx:5` statically imports `Office2DRenderer`, which statically imports `Camera2D`, `painters/architecture` (`walls`, `furniture`, `agents`, `theme`), and `hitTest`.
   - Even though `Office2DCanvas.tsx:248` dynamically lazy-loads `'phaser'` and `'./phaser/OfficeScene'`, the static fallback import chain forces the entire Phase 14.5 Canvas 2D renderer (~45 KB) and `planGeometry.ts` (24 KB via `hitTest.ts:1`) into the **initial main `index-*.js` entry bundle**.
2. **Is it actually needed today & why it cannot be naively deleted raw:**
   - **As a runtime fallback:** It activates *only* if `Promise.all([import('phaser'), import('./phaser/OfficeScene')])` (`Office2DCanvas.tsx:248`) rejects inside `.catch(() => { if (!disposed) setMode('fallback'); })` (`Office2DCanvas.tsx:279`). Notably, it does **not** render the pixel-art office (`/data/atelieros-2d-layout.json` / spritesheets) — it draws Phase 14.5 architectural geometry glyphs from live 3D `placedItems` (a different visual representation than Phaser 2D mode).
   - **Shared active dependencies:** Deleting the `renderer/` folder blindly would break active Phaser 2D mode because `OfficeScene.ts:3-4` & `Office2DCanvas.tsx:8` import `hitTestWorldPoint` / `HitTarget` from `renderer/hitTest.ts` (which imports `type { Camera2D }` from `./Camera2D`), and `AgentSprite.ts:2` & `blobAvatar.ts:1` import `P2D` and `STATUS_2D` from `renderer/theme.ts`. Moving `hitTest.ts` (sans `Camera2D` or `hitTest()`) and `P2D`/`STATUS_2D` out of `renderer/` cleanly isolates the fallback for removal or lazy loading.


#### `client/atelier-planner/src/features/office2d/index.ts` (`L1-L12` of `12`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file · Barrel exported statically to App.tsx:45
- **On-Disk SHA-256:** `407f3349b2de057772576d02351d994bb8d9c2fb74aaff8769cf470a54a1a379` · **LF SHA-256:** `4e86ef26c1e34c8528fdde883d1d3f08eeeb9dafb5df01455a79cba1e3c7ad21`

```ts
// Phase 14 — office2d public barrel (quirk #7: re-exports ONLY).
export { Office2DCanvas } from './Office2DCanvas';
export type { CameraCommand2D, SceneAction2D } from './Office2DCanvas';
export type {
  Agent2D,
  AgentRuntimeState2D,
  HelperBotCapability,
  HelperBotSnapshot,
  HelperBotState,
  Office2DFrame,
  RuntimeMotionState2D,
} from './types';
```

#### `client/atelier-planner/src/features/office2d/types.ts` (`L1-L105` of `105`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `33833c7a3189f8323b25f335e27d220316f284161a1290c04d66a4663cdd6f7f` · **LF SHA-256:** `37d3fa3df555f2884f3ed03fac91ffc313d24b7d0abf3f72577cd7a1eff72b1f`

```ts
import type { PlacedItemMeta, AgentStatus } from '../ai-agents/types';

export type RuntimeMotionState2D =
  | 'idle'
  | 'walking'
  | 'approaching_workstation'
  | 'sitting'
  | 'working'
  | 'thinking'
  | 'interacting'
  | 'waiting'
  | 'blocked'
  | 'offline'
  | 'on_leave';

export interface AgentRuntimeState2D {
  id: string;
  name: string;
  role: string;
  x: number;
  z: number;
  seated: boolean;
  facing?: 'up' | 'down' | 'left' | 'right' | 'north' | 'south' | 'east' | 'west';
  motionState: RuntimeMotionState2D;
  locationLabel: string;
  targetLabel: string | null;
  blockedReason: string | null;
  blockingDoorId: string | null;
  pathLength: number;
}

export type HelperBotCapability =
  | 'carry_documents'
  | 'deliver_object'
  | 'move_between_workstations'
  | 'fetch_equipment'
  | 'assist_research'
  | 'return_to_dock';

export type HelperBotState =
  | 'idle'
  | 'navigating'
  | 'assisting'
  | 'delivering'
  | 'returning_to_dock'
  | 'blocked';

export interface HelperBotSnapshot {
  id: string;
  name: string;
  modelLabel: string;
  x: number;
  z: number;
  dockX: number;
  dockZ: number;
  homeRoom: string;
  defaultPodId: string | null;
  roomId: string;
  locationLabel: string;
  facing: 'down' | 'up' | 'left' | 'right';
  state: HelperBotState;
  capabilities: HelperBotCapability[];
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  activeTaskLabel: string | null;
  targetLabel: string | null;
  blockedReason: string | null;
  blockingDoorId: string | null;
  pathLength: number;
}

/** Live projection of an employee — produced by the engine each frame,
 *  never stored here. This is a RENDERING projection, not app state. */
export interface Agent2D {
  id: string;
  name: string;
  role?: string;
  status: AgentStatus | undefined;
  motionState?: RuntimeMotionState2D;
  x: number;            // world coords — renderer owns the world→screen transform
  z: number;
  seated: boolean;
  facing?: 'up' | 'down' | 'left' | 'right' | 'north' | 'south' | 'east' | 'west';
}

/** Everything the 2D renderer needs for one frame. Items/selection/brain
 *  arrive from React props; agents + t arrive per-frame from the renderer. */
export interface Office2DFrame {
  items: PlacedItemMeta[];
  agents: Agent2D[];
  selectedId: string | null;
  labelsVisible: boolean;
  /** Phase 14.5 — [Zones] overlay toggle: dims the plan and outlines every
   *  zone rect. A visual layer only, no state mutation. */
  zonesVisible: boolean;
  /** Phase 14.5 — currently hovered agent id (drives the glyph highlight;
   *  the tooltip itself is DOM, rendered by Office2DCanvas). */
  hoveredId: string | null;
  /** Phase 14.4 — CEO Brain live state: true while any task runs or a HITL
   *  approval pends (drives the rotunda core pulse + neural orbits). */
  brainActive: boolean;
  /** Phase 14.4 — renderer clock in SECONDS. Drives every live animation in
   *  the 2D view; supplied by Office2DRenderer's rAF loop, never by React. */
  t: number;
}
```

#### `client/atelier-planner/src/features/office2d/Office2DCanvas.tsx` (`L1-L397` of `397`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `7ace8d179c0b670a3f8f888700773168262d2b57ee50e98d3245741d8d1e186a` · **LF SHA-256:** `952b03990143d7285e6d9fcdebcecb165591bfc3058ff2b57ad42880c9958b3f`

```tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FC, RefObject } from 'react';
import type { AtelierEngine } from '../canvas/engine/AtelierEngine';
import { detectSoftwareWebGL } from '../canvas/engine/softwareRenderer';
import type { PlacedItemMeta } from '../ai-agents/types';
import type { BrainColorPresetId } from '../simulation/brainPresets';
import { Office2DCanvasFallback } from './Office2DCanvasFallback';
import type { HitTarget } from './renderer/hitTest';
import type { Office2DAppState, OfficeScene, ViewportSafeInsets } from './phaser/OfficeScene';
import type {
  AgentRuntimeState2D,
  HelperBotCapability,
  HelperBotSnapshot,
} from './types';

export interface CameraCommand2D {
  kind: 'overview' | 'room' | 'entity' | 'zoomIn' | 'zoomOut';
  targetId?: string;
  nonce: number;
}

export interface SceneAction2D {
  kind: 'openDoor' | 'movePreset' | 'botCapability' | 'summonBot' | 'returnBotDock' | 'selectBot' | 'unassignEmployee';
  doorId?: string;
  agentId?: string;
  botId?: string | null;
  capability?: HelperBotCapability;
  destination?: string;
  nonce: number;
}

interface Office2DCanvasProps {
  engineRef: RefObject<AtelierEngine | null>;
  items: PlacedItemMeta[];
  selectedId: string | null;
  labelsVisible: boolean;
  zonesVisible?: boolean;
  /** Phase 14.4 — live Brain state (tasks running / HITL pending). */
  brainActive: boolean;
  brainPreset?: BrainColorPresetId;
  /** v2 — fire-egress drill state (3D Fire-button parity in the 2D view). */
  fireActive: boolean;
  isConnected?: boolean;
  ceoPose?: { x: number; z: number; yaw2d: number; isFirstPerson: boolean; roomLabel: string } | null;
  /** Phase D P03 — edge-to-edge locked fullscreen frame mode. */
  fullscreenLocked?: boolean;
  /** Phase D P03 — programmatic camera focus / zoom / reset command. */
  cameraCommand?: CameraCommand2D | null;
  sceneAction?: SceneAction2D | null;
  onSelect: (id: string | null) => void;
  onSelectBot?: (botId: string | null) => void;
  onAgentRuntimeUpdate?: (snapshot: AgentRuntimeState2D[]) => void;
  onHelperBotsUpdate?: (snapshot: HelperBotSnapshot[]) => void;
  onNavigationNotice?: (message: string) => void;
}

const ROOM_SUBTITLES: Record<string, string> = {
  home_workspace: 'CEO Personal Overview',
  brain_chamber: 'Your 3D Brain & Command Center',
  showcase: 'Atelier Projects Overview',
  agent_space: 'Your AI Employees',
  command_hub: 'Dispatch, Monitor, Control',
  office_floor: 'Co-Workers & Teams',
  knowledge_hub: 'Company Memory & Docs',
  meeting_room: 'Team Meetings & Strategy',
  ai_club: 'Break, Chat & Social',
  reception: 'Welcome to AtelierOS',
};

function tooltipContent(hit: HitTarget): { title: string; subtitle: string } | null {
  if (!hit) return null;
  if (hit.kind === 'agent') {
    const stateStr = (hit.agent.motionState ?? hit.agent.status ?? 'idle').replace('_', ' ').toUpperCase();
    return { title: hit.agent.name, subtitle: `${hit.agent.role ?? 'Agent'} · ${stateStr}` };
  }
  if (hit.kind === 'bot') {
    const st = hit.bot.state.replace(/_/g, ' ').toUpperCase();
    return {
      title: hit.bot.name,
      subtitle: `${hit.bot.modelLabel} · ${st}${hit.bot.activeTaskLabel ? ` · ${hit.bot.activeTaskLabel}` : ''}`,
    };
  }
  if (hit.kind === 'pet') {
    const speciesLabel = hit.species === 'cat'
      ? 'Office Cat'
      : hit.species === 'dog'
        ? 'Office Dog'
        : hit.species === 'duck'
          ? 'Pond Duck'
          : hit.species === 'squirrel'
            ? 'Forest Squirrel'
            : 'Songbird';
    return {
      title: hit.name,
      subtitle: `${speciesLabel} · ${hit.state.toUpperCase()}`,
    };
  }
  if (hit.kind === 'workstation') return { title: hit.label, subtitle: 'WORKSTATION' };
  if (hit.kind === 'room') return { title: hit.label, subtitle: ROOM_SUBTITLES[hit.id] ?? 'ROOM' };
  return null;
}

function measureViewportInsets(
  host: HTMLElement | null,
  fullscreenLocked: boolean,
): { insets: ViewportSafeInsets; fullscreen: boolean } {
  if (fullscreenLocked || !host) {
    return { insets: { left: 0, right: 0, top: 0, bottom: 0 }, fullscreen: fullscreenLocked };
  }
  const rect = host.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { insets: { left: 0, right: 0, top: 0, bottom: 0 }, fullscreen: false };
  }

  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;

  const isVisible = (el: Element | null): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
  };

  const leftPanel = document.querySelector('.floating-left');
  if (isVisible(leftPanel)) {
    left = Math.max(0, leftPanel.getBoundingClientRect().right - rect.left + 8);
  }
  const rightPanel = document.querySelector('.floating-right');
  if (isVisible(rightPanel)) {
    right = Math.max(0, rect.right - rightPanel.getBoundingClientRect().left + 8);
  }
  const topBar = document.querySelector('.topbar-glass');
  if (isVisible(topBar)) {
    top = Math.max(0, topBar.getBoundingClientRect().bottom - rect.top + 6);
  }
  const bottomHud = document.querySelector('.hud-bc');
  if (isVisible(bottomHud)) {
    bottom = Math.max(0, rect.bottom - bottomHud.getBoundingClientRect().top + 8);
  }

  return {
    insets: { left, right, top, bottom },
    fullscreen: false,
  };
}

interface Tooltip { x: number; y: number; title: string; subtitle: string; isRoom?: boolean }

/**
 * Phase 18 / Phase D — the 2D presentation of the ONE live office, Phaser-hybrid:
 * renders the layered campus plan, reconstructed 10-room furniture, 48x48 animated characters,
 * top-down pets, permanent architectural room plaques, and locked-frame central-viewport camera.
 */
export const Office2DCanvas: FC<Office2DCanvasProps> = ({
  engineRef,
  items,
  selectedId,
  labelsVisible,
  zonesVisible = false,
  brainActive,
  brainPreset = 'neural_violet',
  fireActive,
  isConnected = false,
  ceoPose = null,
  fullscreenLocked = false,
  cameraCommand = null,
  sceneAction = null,
  onSelect,
  onSelectBot,
  onAgentRuntimeUpdate,
  onHelperBotsUpdate,
  onNavigationNotice,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OfficeScene | null>(null);
  const [mode, setMode] = useState<'loading' | 'phaser' | 'fallback'>('loading');
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const [liveCeoPose, setLiveCeoPose] = useState<Office2DAppState['ceoPose']>(ceoPose);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    return engine.subscribeCeoPose((snap) => {
      setLiveCeoPose({
        x: snap.pos2d.x,
        z: snap.pos2d.z,
        yaw2d: snap.pos2d.yaw2d,
        isFirstPerson: snap.isFirstPerson,
        roomLabel: snap.roomLabel,
      });
    });
  }, [engineRef, mode]);

  const onSelectRef = useRef(onSelect);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);

  const onSelectBotRef = useRef(onSelectBot);
  useEffect(() => { onSelectBotRef.current = onSelectBot; }, [onSelectBot]);

  const onRuntimeRef = useRef(onAgentRuntimeUpdate);
  useEffect(() => { onRuntimeRef.current = onAgentRuntimeUpdate; }, [onAgentRuntimeUpdate]);

  const onBotsRef = useRef(onHelperBotsUpdate);
  useEffect(() => { onBotsRef.current = onHelperBotsUpdate; }, [onHelperBotsUpdate]);

  const onNoticeRef = useRef(onNavigationNotice);
  useEffect(() => { onNoticeRef.current = onNavigationNotice; }, [onNavigationNotice]);

  const fullscreenRef = useRef(fullscreenLocked);
  useEffect(() => { fullscreenRef.current = fullscreenLocked; }, [fullscreenLocked]);

  const labelsVisibleRef = useRef(labelsVisible);
  useEffect(() => {
    labelsVisibleRef.current = labelsVisible;
  }, [labelsVisible]);

  const getInsets = useCallback(
    () => measureViewportInsets(hostRef.current, fullscreenRef.current),
    [],
  );

  // Latest-ref for the scene deps (created once, never stale).
  const hoverRef = useRef((hit: HitTarget | null, at: { x: number; y: number }) => {
    if (!labelsVisibleRef.current && hit?.kind === 'room') {
      setTooltip(null);
      return;
    }
    const c = tooltipContent(hit);
    if (!c || at.x < 0) {
      setTooltip(null);
      return;
    }
    const maxW = hostRef.current?.clientWidth ?? 1600;
    setTooltip({
      x: Math.max(12, Math.min(maxW - 210, at.x + 14)),
      y: Math.max(54, at.y - 10),
      isRoom: hit?.kind === 'room',
      ...c,
    });
  });
  const agentsRef = useRef(() => engineRef.current?.getAgentSnapshot() ?? []);

  useEffect(() => {
    let disposed = false;
    let game: import('phaser').Game | null = null;
    Promise.all([import('phaser'), import('./phaser/OfficeScene')])
      .then(([phaserMod, { OfficeScene: Scene }]) => {
        const parent = hostRef.current;
        if (disposed || !parent) return;
        const Phaser = (phaserMod as unknown as { default?: typeof phaserMod }).default ?? phaserMod;
        const softwareRenderer = engineRef.current?.isSoftwareWebGL ?? detectSoftwareWebGL();
        const scene = new Scene({
          getAgents: () => agentsRef.current(),
          onSelect: (id) => onSelectRef.current(id),
          onSelectBot: (botId) => onSelectBotRef.current?.(botId),
          onHover: (hit, at) => hoverRef.current(hit, at),
          getViewportInsets: () => getInsets(),
          onAgentRuntimeUpdate: (snap) => onRuntimeRef.current?.(snap),
          onHelperBotsUpdate: (bots) => onBotsRef.current?.(bots),
          onNavigationNotice: (msg) => onNoticeRef.current?.(msg),
          softwareRenderer,
        });
        game = new Phaser.Game({
          type: softwareRenderer ? Phaser.CANVAS : Phaser.AUTO,
          parent,
          backgroundColor: '#201F2B',
          scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
          render: { antialias: false, pixelArt: true, roundPixels: true, preserveDrawingBuffer: true },
          fps: softwareRenderer
            ? { target: 10, limit: 10, forceSetTimeOut: true }
            : { target: 30, limit: 30 },
          scene: [scene],
        });
        sceneRef.current = scene;
        setMode('phaser');
      })
      .catch(() => { if (!disposed) setMode('fallback'); });
    const onVisibilityChange = () => {
      if (!game) return;
      if (document.hidden) {
        game.loop?.sleep();
      } else {
        sceneRef.current?.wakeLoop(10);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      sceneRef.current?.cleanupLifecycle();
      sceneRef.current = null;
      game?.destroy(true);
      game = null;
    };
  }, [getInsets, engineRef]);

  // Forward engine walk commands (RightPanel / Start Standup / Voice) directly to 2D A* nav
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    return engine.subscribeWalkCommands((cmd) => {
      sceneRef.current?.commandAgentToPreset(cmd.agentId, cmd.destination);
    });
  }, [engineRef, mode]);

  // Explicit 2D actions (Open blocking door / Preset movement / Helper bots)
  useEffect(() => {
    if (!sceneAction || !sceneRef.current) return;
    if (sceneAction.kind === 'openDoor' && sceneAction.doorId) {
      const states = sceneRef.current.getDoorStates();
      if (!states[sceneAction.doorId]) {
        sceneRef.current.toggleDoor(sceneAction.doorId);
      }
    } else if (sceneAction.kind === 'movePreset' && sceneAction.agentId && sceneAction.destination) {
      sceneRef.current.commandAgentToPreset(sceneAction.agentId, sceneAction.destination);
    } else if (sceneAction.kind === 'selectBot') {
      sceneRef.current.selectHelperBot(sceneAction.botId ?? null);
    } else if (sceneAction.kind === 'botCapability' && sceneAction.botId && sceneAction.capability) {
      sceneRef.current.commandHelperBotCapability(sceneAction.botId, sceneAction.capability, sceneAction.agentId);
    } else if (sceneAction.kind === 'summonBot' && sceneAction.agentId && sceneAction.capability) {
      sceneRef.current.summonHelperBotForEmployee(sceneAction.agentId, sceneAction.capability);
    } else if (sceneAction.kind === 'returnBotDock' && sceneAction.botId) {
      sceneRef.current.returnHelperBotToDock(sceneAction.botId);
    } else if (sceneAction.kind === 'unassignEmployee' && sceneAction.agentId) {
      sceneRef.current.unassignHelperBotEmployee(sceneAction.agentId);
    }
  }, [sceneAction]);

  // Sync live UI panel bounds & fullscreen frame state into Phaser camera
  useEffect(() => {
    const syncInsets = () => {
      const m = measureViewportInsets(hostRef.current, fullscreenLocked);
      sceneRef.current?.setViewportInsets(m.insets, m.fullscreen);
    };
    const raf = window.requestAnimationFrame(syncInsets);
    window.addEventListener('resize', syncInsets);
    const ro = typeof ResizeObserver !== 'undefined' && hostRef.current
      ? new ResizeObserver(syncInsets)
      : null;
    if (ro && hostRef.current) ro.observe(hostRef.current);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncInsets);
      ro?.disconnect();
    };
  }, [fullscreenLocked, mode, items.length]);

  // Programmatic camera navigation / focus / zoom / reset
  useEffect(() => {
    if (!cameraCommand || !sceneRef.current) return;
    if (cameraCommand.kind === 'overview') {
      sceneRef.current.resetOverview();
    } else if (cameraCommand.kind === 'room' && cameraCommand.targetId) {
      sceneRef.current.focusRoom(cameraCommand.targetId);
    } else if (cameraCommand.kind === 'entity' && cameraCommand.targetId) {
      sceneRef.current.focusEntity(cameraCommand.targetId);
    } else if (cameraCommand.kind === 'zoomIn') {
      sceneRef.current.zoomByStep(1.24);
    } else if (cameraCommand.kind === 'zoomOut') {
      sceneRef.current.zoomByStep(1 / 1.24);
    }
  }, [cameraCommand]);

  // App state -> scene (no re-init; the game loop picks it up next frame).
  useEffect(() => {
    const state: Office2DAppState = {
      items, selectedId, labelsVisible, zonesVisible, brainActive, brainPreset, fireActive, isConnected, ceoPose: liveCeoPose,
    };
    sceneRef.current?.setAppState(state);
  }, [items, selectedId, labelsVisible, zonesVisible, brainActive, brainPreset, fireActive, isConnected, liveCeoPose, mode]);

  return (
    <div className="office2d-root" style={{ backgroundColor: '#201F2B' }} onContextMenu={(e) => e.preventDefault()}>
      {mode === 'fallback' ? (
        <Office2DCanvasFallback
          engineRef={engineRef} items={items} selectedId={selectedId}
          labelsVisible={labelsVisible} zonesOn={zonesVisible} brainActive={brainActive}
          onSelect={onSelect} onHover={(hit, at) => hoverRef.current(hit, at)}
        />
      ) : (
        <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      )}

      {tooltip && (!tooltip.isRoom || labelsVisible) && (
        <div
          className="office2d-tooltip"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="office2d-tooltip-title">{tooltip.title}</div>
          <div className="office2d-tooltip-sub">{tooltip.subtitle}</div>
        </div>
      )}
    </div>
  );
};
```

#### `client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts` (`L1-L2900` of `2900`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `d2680672369af344e21f489edc563d9daa1527c84996a8d720e669574069b161` · **LF SHA-256:** `0a7ef3be12d3ed43a599faf3c96076def0bf9dfab519ba6b6adecfe013797cf8`

```ts
import Phaser from 'phaser';
import { ROOM_ZONES_2D, BOUNDS_2D, ROTUNDA_2D, DOOR_DEFS_2D, CAMPUS_WORLD } from './premium/planGeometry';
import { hitTestWorldPoint } from '../renderer/hitTest';
import type { HitTarget } from '../renderer/hitTest';
import { bakeLayeredStaticPlan, bakeStaticPlan, PLAN_WORLD } from './bakeStaticPlan';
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
import { getAssetTextureKeysForPreload } from '../assets/atelierAssetRegistry';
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
import { ROOM_ZONES, type RoomId } from '../../canvas/architecture/SpatialConfig';
import { resolve2DSeatFacing } from '../../simulation/orientation';
import type { SpriteFacing2D } from '../../simulation/types';
import {
  buildFurnitureObstacleBoxes,
  findGridPath2D,
  resolveRoomOrAreaLabel,
  type ObstacleBox2D,
  type PathResult2D,
  type WorldPoint2D,
} from './navigation2d';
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
  onHelperBotsUpdate?: (bots: HelperBotSnapshot[]) => void;
  onNavigationNotice?: (message: string) => void;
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
  private labelLayer!: Phaser.GameObjects.Container;
  private labelSyncAt = 0;
  private lastPersist = 0;
  private lastCamW = 0;
  private lastCamH = 0;
  private wakeFrames = 24;
  private lastExtTint = -1;
  private idleWakeTimer: number | null = null;
  private detachWakeListeners: (() => void) | null = null;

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

    // 2. Layout JSON (230 reconstructed objects + workstations + pets)
    this.load.json('office_layout_data', '/data/atelieros-2d-layout.json');

    // 3. Environmental Effects & Animated Spritesheets
    this.load.spritesheet('ceo_brain_pulse_sheet', '/assets/pixel-world/effects/ceo_brain_pulse_sheet.png', {
      frameWidth: 64, frameHeight: 64,
    });
    this.load.spritesheet('monitor_telemetry_sheet', '/assets/pixel-world/effects/monitor_telemetry_sheet.png', {
      frameWidth: 24, frameHeight: 16,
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

    // 5. Typed Asset Catalog Preload (LimeZu mined props, P2 heroes, Campus Fab oaks/shrubs)
    for (const asset of getAssetTextureKeysForPreload()) {
      loadImg(asset.id, asset.url);
    }

    // Backwards-compatible short alias keys
    loadImg('limezu_exec_desk', '/assets/pixel-world/furniture/limezu_executive_mahogany_desk.png');
    loadImg('limezu_conf_table', '/assets/pixel-world/furniture/limezu_conference_table_long.png');
    loadImg('limezu_espresso_bar', '/assets/pixel-world/furniture/limezu_espresso_coffee_bar.png');
    loadImg('limezu_server_rack', '/assets/pixel-world/furniture/limezu_server_rack_dual.png');
    loadImg('limezu_cyber_monitor', '/assets/pixel-world/furniture/limezu_cyber_dual_monitor.png');
    loadImg('limezu_bookshelf_oak', '/assets/pixel-world/furniture/limezu_bookshelf_oak_tall.png');
    loadImg('limezu_monstera_plant', '/assets/pixel-world/furniture/limezu_potted_monstera_plant.png');
    loadImg('library_globe', '/assets/pixel-world/furniture/library_globe_pedestal.png');
    loadImg('reception_medallion', '/assets/pixel-world/furniture/reception_floor_medallion.png');

    // 6. Outdoor Campus 16x16 Tileset & Sprites (including pixel-converted green Fab oaks/shrubs)
    const campusSprites = [
      'outdoor_tileset', 'pond_water', 'pond_lilies_koi', 'bridge_wooden', 'west_info_kiosk', 'north_trellis_arch',
      'flowerbed_planter', 'flower_hedge_strip', 'park_bench_h', 'park_bench_v', 'campus_boulder',
      'lamp_post_amber', 'lamp_post_white', 'lamp_glow', 'bush_cluster', 'shrub_small',
      'tree_oak_lg_trunk', 'tree_oak_lg_canopy', 'tree_oak_md_trunk', 'tree_oak_md_canopy',
      'tree_oak_sm_trunk', 'tree_oak_sm_canopy',
      ...FAB_CAMPUS_TEXTURES,
    ];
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
    for (const r of ROOM_ZONES) {
      if (r.id === 'brain_chamber') continue;
      const cx = (r.minX + r.maxX) * 0.5;
      const cz = (r.minZ + r.maxZ) * 0.5;
      const w = r.maxX - r.minX;
      const h = r.maxZ - r.minZ;
      const rect = this.add.rectangle(cx, cz, w, h, 0xffe0a3, 1).setAlpha(0).setDepth(1.55);
      this.roomLightZones.set(r.id, rect);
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

      if (hit?.kind === 'workstation') {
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

    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      if (this.camMode === 'full_campus') return;
      const safe = this.getSafeViewport(cam);
      const curZoom = this.camTargetZoom;
      const nextZoom = Phaser.Math.Clamp(
        curZoom * Math.exp(-dy * 0.0014),
        this.camMinZoom,
        ZOOM_MAX,
      );
      if (Math.abs(nextZoom - curZoom) < 1e-4) return;

      // Pin the world point under cursor while smoothly zooming toward pointer
      const before = this.screenToWorldAt(p.x, p.y, this.camTargetFocusX, this.camTargetFocusZ, curZoom, cam);
      this.camTargetZoom = nextZoom;
      this.camTargetFocusX = before.x - (p.x - safe.safeCx) / nextZoom;
      this.camTargetFocusZ = before.z - (p.y - safe.safeCy) / nextZoom;
      this.clampCameraTargets();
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
      const k = ev.key.toLowerCase();
      if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k.startsWith('arrow') || k === 'r' || k === 'f' || k === '0') {
        this.wakeLoop(18);
      }
    };
    const onResizeWake = () => this.wakeLoop(10);
    if (canvasEl) {
      canvasEl.addEventListener('pointerdown', onWake, { passive: true });
      canvasEl.addEventListener('pointermove', onWakeHover, { passive: true });
      canvasEl.addEventListener('wheel', onWake, { passive: true });
    }
    window.addEventListener('keydown', onWakeKey);
    this.scale.on('resize', onResizeWake);
    this.detachWakeListeners = () => {
      if (canvasEl) {
        canvasEl.removeEventListener('pointerdown', onWake);
        canvasEl.removeEventListener('pointermove', onWakeHover);
        canvasEl.removeEventListener('wheel', onWake);
      }
      window.removeEventListener('keydown', onWakeKey);
      this.scale.off('resize', onResizeWake);
    };
    this.wakeLoop(24);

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

    if (this.textures.exists('monitor_telemetry_sheet') && !this.anims.exists('monitor_telemetry')) {
      this.anims.create({
        key: 'monitor_telemetry',
        frames: this.anims.generateFrameNumbers('monitor_telemetry_sheet', { start: 0, end: 3 }),
        frameRate: 4,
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
    this.wakeFrames = Math.max(this.wakeFrames, frames);
    if (this.idleWakeTimer !== null) {
      window.clearTimeout(this.idleWakeTimer);
      this.idleWakeTimer = null;
    }
    if (typeof document !== 'undefined' && document.hidden) return;
    this.loopSleeping = false;
    this.game?.loop?.wake();
  }

  public setAppState(next: Office2DAppState): void {
    this.state = next;
    if (next.selectedId !== null) {
      this.selectedBotId = null;
    }
    if (!this.created) return;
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

    // Software-rendered browsers avoid 7x full-world WebGL texture overdraw by baking a single 16-PPU composite.
    if (this.deps.softwareRenderer) {
      const compKey = `office-composite-${seq}`;
      this.registerNearestCanvasTexture(compKey, bakeStaticPlan([], 16));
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
        if (old && this.textures.exists(old)) this.textures.remove(old);
      }
      return;
    }

    const layered = bakeLayeredStaticPlan();

    const extKey = `office-exterior-${seq}`;
    this.registerNearestCanvasTexture(extKey, layered.exteriorCanvas);
    nextKeys.push(extKey);
    if (this.exteriorImage) {
      this.exteriorImage.setPosition(CAMPUS_CENTER_X, CAMPUS_CENTER_Z)
        .setTexture(extKey)
        .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h);
    } else {
      this.exteriorImage = this.add.image(CAMPUS_CENTER_X, CAMPUS_CENTER_Z, extKey)
        .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h)
        .setDepth(0.05);
    }

    for (const fl of layered.floorLayers) {
      const flKey = `office-${fl.id}-${seq}`;
      this.registerNearestCanvasTexture(flKey, fl.canvas);
      nextKeys.push(flKey);
      const existing = this.floorLayerImages.get(fl.id);
      if (existing) {
        existing.setPosition(CAMPUS_CENTER_X, CAMPUS_CENTER_Z)
          .setTexture(flKey)
          .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h);
      } else {
        const img = this.add.image(CAMPUS_CENTER_X, CAMPUS_CENTER_Z, flKey)
          .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h)
          .setDepth(fl.depth);
        this.floorLayerImages.set(fl.id, img);
      }
    }

    const archKey = `office-arch-${seq}`;
    this.registerNearestCanvasTexture(archKey, layered.architectureCanvas);
    nextKeys.push(archKey);
    if (this.architectureImage) {
      this.architectureImage.setPosition(CAMPUS_CENTER_X, CAMPUS_CENTER_Z)
        .setTexture(archKey)
        .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h);
    } else {
      this.architectureImage = this.add.image(CAMPUS_CENTER_X, CAMPUS_CENTER_Z, archKey)
        .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h)
        .setDepth(1.0);
    }

    this.bakedKeys = nextKeys;
    for (const old of oldKeys) {
      if (old && this.textures.exists(old)) this.textures.remove(old);
    }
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
    if (!this.created || this.camMode === 'full_campus') return;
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
    if (this.idleWakeTimer !== null) {
      window.clearTimeout(this.idleWakeTimer);
      this.idleWakeTimer = null;
    }
    this.detachWakeListeners?.();
    this.detachWakeListeners = null;
    this.doorUnsub2D?.();
    this.doorUnsub2D = null;
    this.doorSprites.clear();
    this.petManager?.destroy();
    this.petManager = null;
    this.botManager?.destroy();
    this.botManager = null;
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

      let texKey = item.assetId || (item as unknown as { asset?: string }).asset || '';
      if (!this.textures.exists(texKey)) {
        if (texKey === 'limezu_executive_mahogany_desk') texKey = 'limezu_exec_desk';
        else if (texKey === 'limezu_conference_table_long') texKey = 'limezu_conf_table';
        else if (texKey === 'limezu_espresso_coffee_bar') texKey = 'limezu_espresso_bar';
        else if (texKey === 'limezu_server_rack_dual') texKey = 'limezu_server_rack';
        else if (texKey === 'library_globe_pedestal') texKey = 'library_globe';
        else if (texKey === 'reception_floor_medallion') texKey = 'reception_medallion';
      }
      if (!this.textures.exists(texKey)) return;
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
      const activeTag = document.activeElement?.tagName ?? '';
      const typingInInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA';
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
        for (const a of this.state.items) {
          if (!a.role) continue;
          const rt = this.runtimeAgents.get(a.id);
          const ax = rt ? rt.x : a.position.x;
          const az = rt ? rt.z : a.position.z;
          if (!isAgentOnDuty(a, sim.minutesOfDay)) continue;
          const zRoom = ROOM_ZONES.find((r) => ax >= r.minX && ax <= r.maxX && az >= r.minZ && az <= r.maxZ);
          if (zRoom) litRooms.add(zRoom.id);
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
      : this.deps.getAgents();
    return { items: this.state.items, agents: liveAgents };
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
    this.camMinZoom = this.camOverviewZoom;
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
```

#### `client/atelier-planner/src/features/office2d/Office2DCanvasFallback.tsx` (`L1-L49` of `49`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `10826988f3b351453020a6014c7b5c90640ce7a79bbd3b84fdba0e412125e77b` · **LF SHA-256:** `b795e3ecff73353ecdb94554fb24e896251070aae60fa572f126461be0f9b50c`

```tsx
import { useEffect, useRef } from 'react';
import type { FC, RefObject } from 'react';
import type { AtelierEngine } from '../canvas/engine/AtelierEngine';
import type { PlacedItemMeta } from '../ai-agents/types';
import { Office2DRenderer } from './renderer/Office2DRenderer';
import type { HitTarget } from './renderer/hitTest';

interface FallbackProps {
  engineRef: RefObject<AtelierEngine | null>;
  items: PlacedItemMeta[];
  selectedId: string | null;
  labelsVisible: boolean;
  zonesOn: boolean;
  brainActive: boolean;
  onSelect: (id: string | null) => void;
  onHover: (hit: HitTarget | null, at: { x: number; y: number }) => void;
}

/** Phase 18 — the Canvas renderer as automatic fallback. Identical logic to
 *  the 14.5 Office2DCanvas (tooltip/chip now live in the parent); engages
 *  only if the Phaser chunk fails to load. Zero feature loss either path. */
export const Office2DCanvasFallback: FC<FallbackProps> = ({
  engineRef, items, selectedId, labelsVisible, zonesOn, brainActive, onSelect, onHover,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<Office2DRenderer | null>(null);
  const onSelectRef = useRef(onSelect);
  const onHoverRef = useRef(onHover);
  useEffect(() => { onSelectRef.current = onSelect; onHoverRef.current = onHover; }, [onSelect, onHover]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new Office2DRenderer(canvas, {
      onSelect: (id) => onSelectRef.current(id),
      onHover: (hit, at) => onHoverRef.current(hit, at),
      getAgents: () => engineRef.current?.getAgentSnapshot() ?? [],
    });
    rendererRef.current = renderer;
    renderer.start();
    return () => { renderer.dispose(); rendererRef.current = null; };
  }, [engineRef]);

  useEffect(() => {
    rendererRef.current?.setFrame({ items, selectedId, labelsVisible, zonesVisible: zonesOn, hoveredId: null, brainActive });
  }, [items, selectedId, labelsVisible, zonesOn, brainActive]);

  return <canvas ref={canvasRef} />;
};
```

#### `client/atelier-planner/src/features/office2d/renderer/Office2DRenderer.ts` (`L1-L182` of `182`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `1bb54509a755b2a5e6826b5074605cec9451406fee5f9b74d47c7892ac0e8d9c` · **LF SHA-256:** `b22984d07f03fe4738d175246808e8a6678404799741b033c9d5fb10ccc18a7c`

```ts
import type { Office2DFrame } from '../types';
import { Camera2D } from './Camera2D';
import { paintArchitecture } from './painters/architecture';
import { hitTest } from './hitTest';
import type { HitTarget } from './hitTest';

export interface Office2DRendererOptions {
  onSelect: (id: string | null) => void;
  /** Per-frame live agent positions — straight from the engine. */
  getAgents: () => Office2DFrame['agents'];
  /** Phase 14.5 — hover updates (drives the DOM tooltip via React). `at` is
   *  the pointer position in CSS px inside the canvas, so the caller needs no
   *  second mousemove listener to place the tooltip. */
  onHover: (target: HitTarget, at: { x: number; y: number }) => void;
}

/** Static slice of the frame owned by React — agents + t arrive live
 *  instead (polled/clocked inside the rAF loop, never stored). */
type Office2DStaticFrame = Omit<Office2DFrame, 'agents' | 't'>;

/**
 * Phase 14 — Canvas-2D architectural renderer. Mirrors AtelierEngine's
 * vanilla-class pattern (no R3F, no second scene graph): a self-contained
 * rAF loop that reads live state via callbacks and owns ZERO application
 * state. Destroying/recreating it can never reset the company — it is a
 * projection, not a simulation.
 *
 * 14.5 adds: hit-testing on pointer events (agent > workstation > room
 * priority), hover state (drives the glyph highlight + the DOM tooltip via
 * onHover), and the [Zones] overlay toggle (frame.zonesVisible).
 */
export class Office2DRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private opts: Office2DRendererOptions;
  private cam = new Camera2D();
  private raf = 0;
  private cssW = 0; private cssH = 0;
  private frame: Office2DStaticFrame;

  // pointer state — pan-vs-click discrimination (same feel as the 3D orbit)
  private dragging = false;
  private moved = false;
  private lastX = 0; private lastY = 0;
  private downX = 0; private downY = 0;

  // Phase 14.5 — hover state (updated on pointer move, read by draw)
  private hoveredId: string | null = null;
  private mouseSX = -1; private mouseSY = -1;
  private mouseInside = false;

  constructor(canvas: HTMLCanvasElement, opts: Office2DRendererOptions) {
    this.canvas = canvas;
    this.opts = opts;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Office2DRenderer: 2D context unavailable');
    this.ctx = ctx;
    this.frame = { items: [], selectedId: null, labelsVisible: true, zonesVisible: false, hoveredId: null, brainActive: false };

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
  }

  /** React pushes the latest app state here — cheap update, no re-init. */
  public setFrame(f: Office2DStaticFrame) { this.frame = f; }

  /** [Zones] toggle — visual layer only. */
  public setZonesVisible(v: boolean) { this.frame.zonesVisible = v; }

  public start() { this.raf = requestAnimationFrame(this.loop); }
  public stop() { cancelAnimationFrame(this.raf); }

  public dispose() {
    this.stop();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  private loop = () => {
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    // DPR-aware resize check (compare-first: no realloc when idle)
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== this.cssW || h !== this.cssH) {
      this.cssW = w; this.cssH = h;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.cam.resize(w, h, true); // keep user pan/zoom on window resize
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Live frame: React state + per-frame agents + renderer clock (t).
    // Animations NEVER depend on React re-renders — the rAF owns time.
    const f: Office2DFrame = {
      ...this.frame,
      hoveredId: this.hoveredId, // renderer-owned (its own hit-test wins)
      agents: this.opts.getAgents(),
      t: performance.now() / 1000,
    };
    paintArchitecture(this.ctx, this.cam, f);
    // 14.3 ✓ furniture symbols — composed inside paintArchitecture
    // 14.4 ✓ live agents + Brain — composed inside paintArchitecture
    // 14.5 ✓ hover highlight (agents painter) + [Zones] overlay (architecture)
  }

  /** Frame for hit-testing: the static slice + last known agents. hitTest
   *  never reads `t`, so it is passed as 0 — no clock work per pointer event. */
  private hitFrame(): Office2DFrame {
    return { ...this.frame, hoveredId: this.hoveredId, agents: this.opts.getAgents(), t: 0 };
  }

  private onPointerDown = (e: PointerEvent) => {
    this.dragging = true; this.moved = false;
    this.lastX = e.clientX; this.lastY = e.clientY;
    this.downX = e.clientX; this.downY = e.clientY;
    this.canvas.setPointerCapture(e.pointerId);
    // Grabbing the sheet clears hover — no stale tooltip mid-pan
    this.hoveredId = null;
    this.opts.onHover(null, { x: this.mouseSX, y: this.mouseSY });
  };

  private onPointerMove = (e: PointerEvent) => {
    const r = this.canvas.getBoundingClientRect();
    this.mouseSX = e.clientX - r.left;
    this.mouseSY = e.clientY - r.top;
    this.mouseInside = true;

    if (this.dragging) {
      const dx = e.clientX - this.lastX, dy = e.clientY - this.lastY;
      this.lastX = e.clientX; this.lastY = e.clientY;
      if (Math.abs(e.clientX - this.downX) + Math.abs(e.clientY - this.downY) > 4) this.moved = true;
      if (this.moved) {
        this.cam.pan(dx, dy);
        return; // panning — no hover during a drag
      }
    }

    // Hit-test for hover (live agents straight from the engine snapshot)
    const hit = hitTest(this.cam, this.hitFrame(), this.mouseSX, this.mouseSY);
    this.hoveredId = hit?.kind === 'agent' ? hit.id : null; // glyph highlight
    this.opts.onHover(hit, { x: this.mouseSX, y: this.mouseSY }); // DOM tooltip
  };

  private onPointerUp = () => {
    this.dragging = false;
    if (this.moved) return; // it was a pan, not a click

    // Click — hit-test and select (agent + workstation route to the SAME hub)
    if (this.mouseInside && this.mouseSX >= 0) {
      const hit = hitTest(this.cam, this.hitFrame(), this.mouseSX, this.mouseSY);
      if (hit?.kind === 'agent') { this.opts.onSelect(hit.id); return; }
      if (hit?.kind === 'workstation') { this.opts.onSelect(hit.id); return; }
    }
    // Empty-plan (or plain room) click — clear the selection, exactly like a
    // 3D empty-floor click.
    this.opts.onSelect(null);
  };

  private onPointerLeave = () => {
    this.mouseInside = false;
    this.mouseSX = -1; this.mouseSY = -1;
    this.hoveredId = null;
    this.opts.onHover(null, { x: -1, y: -1 });
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect();
    this.cam.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0012));
  };
}
```

#### `client/atelier-planner/src/features/office2d/renderer/painters/architecture.ts` (`L1-L207` of `207`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file · Fallback 2D painter pulling walls/furniture/agents painters into eager main bundle
- **On-Disk SHA-256:** `f000fa3ca31cf1502cfc5dc198708578b22156aaf784b517611abb29fbf60ac2` · **LF SHA-256:** `500a9572928ab93987605b9fce6e4c355b5522a48a462b3dc99f2355a00addf2`

```ts
import { ROOM_ZONES, BOUNDS, BRAIN_ANCHOR } from '../../../canvas/architecture/SpatialConfig';
import { roomBannerFor } from '../../../canvas/architecture/roomLabels';
import { P2D, ROOM_FLOOR_2D } from '../theme';
import type { Camera2D } from '../Camera2D';
import type { Office2DFrame } from '../../types';
import { paintWalls, ROTUNDA_R } from './walls';
import { paintFurniture } from './furniture';
import { paintAgents, paintBrain } from './agents';

/** '#RRGGBB' → 'rgba(r,g,b,a)' (the P2D palette is all 6-digit hex). */
const rgba = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

// ── paper grain: one seeded offscreen noise tile, created lazily ──
let grain: CanvasPattern | null = null;
function grainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (grain) return grain;
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d');
  if (!g) return null;
  const img = g.createImageData(160, 160);
  let seed = 1337; // stable sheet texture across reloads
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 160 * 160; i++) {
    const a = rnd();
    if (a < 0.82) continue;                                  // sparse — paper, not sandpaper
    const p = i * 4;
    img.data[p] = 77; img.data[p + 1] = 56; img.data[p + 2] = 42;
    img.data[p + 3] = Math.round(((a - 0.82) / 0.18) * 18); // ≤ ~7% alpha speckle
  }
  g.putImageData(img, 0, 0);
  grain = ctx.createPattern(c, 'repeat');
  return grain;
}

/** Sheet dressing — screen-fixed chrome that never covers the plan:
 *  title block (top-left, clear of the floating panels), north arrow +
 *  zoom-honest scale bar (bottom-left band). −Z is north on this plan
 *  (the reception gate faces east/+X, per the v1.3 zone table). */
function paintDressing(ctx: CanvasRenderingContext2D, cam: Camera2D, _W: number, H: number) {
  ctx.save();
  ctx.strokeStyle = P2D.ink; ctx.fillStyle = P2D.ink;

  // Title block — top-left, right of the LeftPanel column
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = '700 11px Archivo, sans-serif';
  ctx.fillText('ATELIER HQ', 272, 84);
  ctx.font = '9px Manrope, sans-serif';
  ctx.fillStyle = P2D.sub;
  ctx.fillText('LIVE OPERATING PLAN · CEO EDITION', 272, 97);

  // North arrow
  ctx.fillStyle = P2D.ink;
  const nx = 300, ny = H - 52;
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(nx, ny, 13, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(nx, ny - 10); ctx.lineTo(nx - 4, ny + 5); ctx.lineTo(nx, ny + 1); ctx.lineTo(nx + 4, ny + 5);
  ctx.closePath(); ctx.fill();
  ctx.font = '700 9px Archivo, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('N', nx, ny - 22);

  // Scale bar — zoom-aware: its pixel length is always an honest 5 world meters
  const m = cam.scale;
  const bx = nx + 32, by = H - 48;
  ctx.textBaseline = 'alphabetic'; ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(bx, by); ctx.lineTo(bx + 5 * m, by);
  for (let i = 0; i <= 5; i++) {
    ctx.moveTo(bx + i * m, by - (i % 2 ? 3 : 5));
    ctx.lineTo(bx + i * m, by + (i % 2 ? 3 : 5));
  }
  ctx.stroke();
  ctx.font = '9px Manrope, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('0', bx - 3, by + 15);
  ctx.fillText('5 m', bx + 5 * m - 8, by + 15);
  ctx.restore();
}

/**
 * Architecture layer v5 — the illustrated plan: warm paper, drafting grid,
 * seeded grain, building drop-shadow, per-room floor tints, furniture
 * symbols (14.3, ./furniture), poché walls with door swings (14.2,
 * ./walls), LIVE rotunda core + agents (14.4, ./agents — the live layer
 * reads on top of the plan), the [Zones] overlay (14.5), vignette, banner
 * labels, sheet dressing.
 * Pure draw — reads state, writes nothing (app state, that is; the agents
 * painter keeps a movement cache for heading derivation only).
 */
export function paintArchitecture(ctx: CanvasRenderingContext2D, cam: Camera2D, f: Office2DFrame): void {
  const W = cam.width, H = cam.height;

  // ── paper ──
  ctx.fillStyle = P2D.paper;
  ctx.fillRect(0, 0, W, H);

  // ── building drop shadow (the plan sits ON the sheet) ──
  ctx.save();
  ctx.shadowColor = 'rgba(60, 40, 20, 0.30)';
  ctx.shadowBlur = 26; ctx.shadowOffsetX = 5; ctx.shadowOffsetY = 10;
  ctx.fillStyle = P2D.paper;
  ctx.fillRect(cam.toScreenX(BOUNDS.minX), cam.toScreenY(BOUNDS.minZ),
    (BOUNDS.maxX - BOUNDS.minX) * cam.scale, (BOUNDS.maxZ - BOUNDS.minZ) * cam.scale);
  ctx.restore();

  // ── drafting grid (world-aligned → the plan slides, the sheet stays) ──
  ctx.strokeStyle = P2D.grid;
  ctx.lineWidth = 1;
  const step = 2;
  const tl = cam.screenToWorld(0, 0), br = cam.screenToWorld(W, H);
  ctx.beginPath();
  for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
    const sx = cam.toScreenX(x); ctx.moveTo(sx, 0); ctx.lineTo(sx, H);
  }
  for (let z = Math.floor(tl.z / step) * step; z <= br.z; z += step) {
    const sy = cam.toScreenY(z); ctx.moveTo(0, sy); ctx.lineTo(W, sy);
  }
  ctx.stroke();

  // sheet grain (screen-fixed — the PAPER is the medium)
  const gp = grainPattern(ctx);
  if (gp) { ctx.fillStyle = gp; ctx.fillRect(0, 0, W, H); }

  // ── room floors (walls own ALL linework) ──
  for (const z of ROOM_ZONES) {
    if (z.id === 'brain_chamber') continue; // the rotunda floor is its own circle
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = ROOM_FLOOR_2D[z.id] ?? '#C7A98D';
    ctx.fillRect(cam.toScreenX(z.minX), cam.toScreenY(z.minZ),
      (z.maxX - z.minX) * cam.scale, (z.maxZ - z.minZ) * cam.scale);
  }
  ctx.globalAlpha = 1;

  // ── CEO Brain rotunda floor + dais rings + LIVE core (14.4, ./agents) ──
  const bx = cam.toScreenX(BRAIN_ANCHOR.x), by = cam.toScreenY(BRAIN_ANCHOR.z);
  const r = ROTUNDA_R * cam.scale;
  ctx.globalAlpha = 0.6;
  ctx.fillStyle = ROOM_FLOOR_2D.brain_chamber;
  ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = P2D.inkSoft; ctx.lineWidth = 1;
  for (const k of [0.78, 0.5]) {
    ctx.beginPath(); ctx.arc(bx, by, r * k, 0, Math.PI * 2); ctx.stroke();
  }
  paintBrain(ctx, bx, by, r, f); // live pulse — idle breath / active neural orbits

  // ── furniture vocabulary (14.3 — per-catalog symbols, see ./furniture) ──
  paintFurniture(ctx, cam, f);

  // ── walls, partitions, door swings (14.2 — data-derived, see ./walls) ──
  paintWalls(ctx, cam);

  // ── LIVE layer (14.4 — meeting halo, agents, streaks; see ./agents) ──
  paintAgents(ctx, cam, f);

  // ── [Zones] overlay (14.5): dim the sheet, then mark every zone with a
  //    tinted fill + dashed bounds. Screen-space (the sheet's own units —
  //    a px dash is a px dash HERE, nothing is scaled) and VISUAL ONLY:
  //    no application state is read or written by this block.
  if (f.zonesVisible) {
    ctx.fillStyle = 'rgba(241, 231, 216, 0.45)';
    ctx.fillRect(0, 0, W, H);
    ctx.setLineDash([6, 4]);
    for (const z of ROOM_ZONES) {
      const zx = cam.toScreenX(z.minX), zy = cam.toScreenY(z.minZ);
      const zw = (z.maxX - z.minX) * cam.scale, zh = (z.maxZ - z.minZ) * cam.scale;
      ctx.fillStyle = rgba(P2D.accent, 0.06);
      ctx.fillRect(zx, zy, zw, zh);
      ctx.strokeStyle = P2D.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(zx, zy, zw, zh);
    }
    ctx.setLineDash([]);
  }

  // ── vignette ──
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.38, W / 2, H / 2, Math.max(W, H) * 0.72);
  vg.addColorStop(0, 'rgba(77,56,42,0)');
  vg.addColorStop(1, 'rgba(77,56,42,0.07)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  // ── labels (brain label anchored INSIDE the ring — was dead space in 14.1) ──
  if (f.labelsVisible) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const z of ROOM_ZONES) {
      const banner = roomBannerFor(z.id);
      const isBrain = z.id === 'brain_chamber';
      const cx = cam.toScreenX(isBrain ? BRAIN_ANCHOR.x : (z.minX + z.maxX) / 2);
      const cy = cam.toScreenY(isBrain ? BRAIN_ANCHOR.z - 3.4 : (z.minZ + z.maxZ) / 2);
      ctx.font = '700 11px Archivo, sans-serif';
      ctx.fillStyle = P2D.label;
      ctx.fillText((banner?.text ?? z.label).toUpperCase(), cx, cy - 6);
      if (cam.scale > 7 && banner?.sub) {
        ctx.font = '9px Manrope, sans-serif';
        ctx.fillStyle = P2D.sub;
        ctx.fillText(banner.sub, cx, cy + 8);
      }
    }
  }

  // ── sheet dressing (title block, north arrow, live scale bar) ──
  paintDressing(ctx, cam, W, H);
}
```

#### `client/atelier-planner/src/features/office2d/renderer/Camera2D.ts` (`L1-L50` of `50`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `d23183f077a9b66f220ac870d9fdeb0dd89988d4ec3c492477328940ded58605` · **LF SHA-256:** `d522c2a0ef0ac4bc0ef0fdefa631d58068a88a937fac091767757ba55114f143`

```ts
import { BOUNDS } from '../../canvas/architecture/SpatialConfig';

/** Orthographic 2D camera — pan, cursor-anchored wheel zoom, fit-to-office.
 *  Owns ONLY the world↔screen transform; never touches application state. */
export class Camera2D {
  /** World point at screen center. */
  cx = 0; cz = 0;
  /** Pixels per world unit. */
  scale = 10;
  private W = 1; private H = 1;

  get width() { return this.W; }
  get height() { return this.H; }

  /** keep=false (or first sizing) → refit the whole office; keep=true →
   *  preserve user pan/zoom across window resizes. */
  resize(w: number, h: number, keep = false) {
    const first = this.W <= 1;
    this.W = w; this.H = h;
    if (!keep || first) this.fit();
  }

  fit() {
    const spanX = BOUNDS.maxX - BOUNDS.minX;
    const spanZ = BOUNDS.maxZ - BOUNDS.minZ;
    this.cx = (BOUNDS.minX + BOUNDS.maxX) / 2;
    this.cz = (BOUNDS.minZ + BOUNDS.maxZ) / 2;
    this.scale = Math.min(this.W / spanX, this.H / spanZ) * 0.92;
  }

  pan(dxScreen: number, dyScreen: number) {
    this.cx -= dxScreen / this.scale;
    this.cz -= dyScreen / this.scale;
  }

  zoomAt(px: number, py: number, factor: number) {
    const before = this.screenToWorld(px, py);
    this.scale = Math.max(3, Math.min(60, this.scale * factor));
    const after = this.screenToWorld(px, py);
    this.cx += before.x - after.x;
    this.cz += before.z - after.z;
  }

  toScreenX(wx: number) { return (wx - this.cx) * this.scale + this.W / 2; }
  toScreenY(wz: number) { return (wz - this.cz) * this.scale + this.H / 2; }

  screenToWorld(px: number, py: number) {
    return { x: (px - this.W / 2) / this.scale + this.cx, z: (py - this.H / 2) / this.scale + this.cz };
  }
}
```

#### `client/atelier-planner/src/features/office2d/renderer/theme.ts` (`L1-L51` of `51`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file · P2D & STATUS_2D are actively imported by Phaser AgentSprite.ts & blobAvatar.ts
- **On-Disk SHA-256:** `38ac2ee26b7816aca68e8d2b00440b1af01f9ebe3eee3632ebccbf5c61db864d` · **LF SHA-256:** `7752a1f0c9b81ee8b083f9d9a375e49ca6890e5f84ad83428ba4eaa4136ba04c`

```ts
/** 2D architectural-illustration palette. ROOM_FLOOR_2D mirrors MaterialTheme
 *  v4's vertex-paint palette so the same room reads as the SAME room in both
 *  modes — that cross-mode consistency is the whole point of Phase 14. */
export const P2D = {
  paper: '#F1E7D8',
  grid: 'rgba(77, 56, 42, 0.045)',
  ink: '#644530',
  inkSoft: 'rgba(100, 69, 48, 0.30)',
  label: '#4D382A',
  sub: '#A4896D',
  accent: '#B96D3D',
  brainCore: '#7F5BB2',
} as const;

export const ROOM_FLOOR_2D: Record<string, string> = {
  home_workspace: '#B5895C', // warm honey oak
  brain_chamber: '#4E4260', // dusk-violet stone
  showcase: '#C9AA7E',      // pale gallery maple
  agent_space: '#8F8272',   // wool-gray carpet
  command_hub: '#5E6B72',   // smoked slate
  office_floor: '#C2A075',  // classic oak
  knowledge_hub: '#A57C53', // walnut library
  meeting_room: '#B48B62',  // boardroom oak
  ai_club: '#9C6F58',      // terracotta lounge
  reception: '#D6BCA0',    // entrance limestone
};

export const STATUS_2D: Record<string, string> = {
  idle: '#A4896D', working: '#4E9B67', waiting: '#D09A46',
  error: '#B85C52', walking: '#49D8EC', celebrate: '#0EA5E9',
};

/** Furniture symbol palette (14.3) — the catalog master materials, softened
 *  for the sheet: oak E0CDA9 · table 9A6B48 · woodDark 5A4030 · fabric 4A4A4A
 *  · metal 8A8A8A · screenGlow 5FE7F2 · bookMats / greenMats sets on top. */
export const PF2D = {
  top: '#F7F1E6',        // white furniture tops (desks, rect & reading tables)
  oak: '#E6D2AC',        // oak (round table)
  wood: '#C9A26E',       // table mat (conference, benches)
  woodDark: '#8F6A48',   // dark wood (bookshelves, coffee table, trunk)
  fabric: '#9E938A',     // upholstery
  fabricDeep: '#867869', // sofa backs / arms
  metal: '#B9B4AE',      // legs, pedestals, server cabinets
  screen: '#4A423A',     // bezels, keyboard, dark bodies
  glow: '#5FE7F2',       // emissive screens (exact catalog emissive)
  glowSoft: 'rgba(95, 231, 242, 0.45)',
  leaf: '#4E7B4C',       // greenMats
  leafDeep: '#3E6E44',
  matFill: 'rgba(88, 55, 36, 0.30)', // entrance mat
  spines: ['#9A5F49', '#7B5240', '#8E6552', '#6B7B5C', '#AF7E5C'], // bookMats
} as const;
```

#### `client/atelier-planner/src/features/office2d/renderer/hitTest.ts` (`L1-L93` of `93`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file · hitTestWorldPoint is actively imported by OfficeScene.ts:3-4; Camera2D type ties it to fallback
- **On-Disk SHA-256:** `ae3ed06f8982490e9846137f765c71f9acfc5d4ed100c00a602d47900a224ce7` · **LF SHA-256:** `4386d1488b844ea70d71bcf6857412bcdc371da749fb8f6bf9c89741e0743da2`

```ts
import { ROOM_ZONES_2D } from '../phaser/premium/planGeometry';
import type { Camera2D } from './Camera2D';
import type { Agent2D, HelperBotSnapshot, Office2DFrame } from '../types';

/** ── Phase 14.5/18 — hit testing ─────────────────────────────────────────
 *  Priority: agent > helper bot > pet > workstation > room. Pure functions:
 *  read state, return a hit description, mutate nothing. */

export interface PetHitCandidate {
  id: string;
  name: string;
  species: 'cat' | 'dog' | 'bird' | 'duck' | 'squirrel';
  state: string;
  x: number;
  z: number;
}

export type HitTarget =
  | { kind: 'agent'; id: string; agent: Agent2D }
  | { kind: 'bot'; id: string; bot: HelperBotSnapshot }
  | { kind: 'pet'; id: string; name: string; species: PetHitCandidate['species']; state: string }
  | { kind: 'workstation'; id: string; label: string }
  | { kind: 'room'; id: string; label: string }
  | null;

/** World-space hit test — shared by both renderers. */
export function hitTestWorldPoint(
  f: Pick<Office2DFrame, 'items' | 'agents'>,
  wx: number,
  wz: number,
  pets: PetHitCandidate[] = [],
  bots: HelperBotSnapshot[] = [],
): HitTarget {
  // ── 1. agents — nearest within ~0.75 world units ──
  let bestAgent: Agent2D | null = null;
  let bestD = 0.75;
  for (const a of f.agents) {
    const d = Math.hypot(a.x - wx, a.z - wz);
    if (d < bestD) { bestD = d; bestAgent = a; }
  }
  if (bestAgent) return { kind: 'agent', id: bestAgent.id, agent: bestAgent };

  // ── 2. helper bots — nearest within ~0.75 world units ──
  let bestBot: HelperBotSnapshot | null = null;
  let bestBD = 0.75;
  for (const b of bots) {
    const d = Math.hypot(b.x - wx, b.z - wz);
    if (d < bestBD) { bestBD = d; bestBot = b; }
  }
  if (bestBot) return { kind: 'bot', id: bestBot.id, bot: bestBot };

  // ── 3. pets & campus wildlife — nearest within ~0.75 world units ──
  let bestPet: PetHitCandidate | null = null;
  let bestPD = 0.75;
  for (const p of pets) {
    const d = Math.hypot(p.x - wx, p.z - wz);
    if (d < bestPD) { bestPD = d; bestPet = p; }
  }
  if (bestPet) {
    return {
      kind: 'pet',
      id: bestPet.id,
      name: bestPet.name,
      species: bestPet.species,
      state: bestPet.state,
    };
  }

  // ── 3. workstations — ws-flagged furniture items within ~1.0 world units ──
  let bestWs: { id: string; label: string } | null = null;
  let bestWD = 1.0;
  for (const it of f.items) {
    if (!it.ws) continue;
    const d = Math.hypot(it.position.x - wx, it.position.z - wz);
    if (d < bestWD) { bestWD = d; bestWs = { id: it.id, label: it.name }; }
  }
  if (bestWs) return { kind: 'workstation', id: bestWs.id, label: bestWs.label };

  // ── 3. room — the zone containing the world point ──
  const zone = ROOM_ZONES_2D.find(z =>
    wx >= z.minX && wx <= z.maxX && wz >= z.minZ && wz <= z.maxZ);
  if (zone) return { kind: 'room', id: zone.id, label: zone.label };

  return null;
}

/** Screen-space entry (Canvas renderer path) — converts then delegates. */
export function hitTest(
  cam: Camera2D, f: Office2DFrame, sx: number, sy: number,
): HitTarget {
  const world = cam.screenToWorld(sx, sy);
  return hitTestWorldPoint(f, world.x, world.z);
}
```

#### `client/atelier-planner/src/features/office2d/phaser/bakeStaticPlan.ts` (`L1-L34` of `34`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `803fe8dce350a0f8c9d90a0197ca7d89a5fab7025512aafa362ec8868bf83f79` · **LF SHA-256:** `76769043e2f8986a9de6cb6a168a4f003bd242cc355b476040e9cb2178a497e1`

```ts
import { CAMPUS_WORLD } from './premium/planGeometry';
import { paintPremiumPlan, paintLayeredPlan } from './premium/paintPremiumPlan';
import type { LayeredPlanRender } from './premium/paintPremiumPlan';
import type { PlacedItemMeta } from '../../ai-agents/types';

/** ── Static Plan Bake (v1 Master Campus Grid) ───────────────────────────
 *  Uses PLAN_PPU = 32 (exact 2x integer multiple of 16x16 logical tiles) over
 *  the complete AtelierOS Pixel 2d-v1.png campus bounds (76.10u x 51.65u). */

export const PLAN_PPU = 32; // exact 2x nearest-neighbor multiple of LOGICAL_FLOOR_PPU (16)
export const PLAN_MARGIN = 0;

export const PLAN_WORLD = {
  minX: CAMPUS_WORLD.minX,
  minZ: CAMPUS_WORLD.minZ,
  w: CAMPUS_WORLD.w,
  h: CAMPUS_WORLD.h,
  maxX: CAMPUS_WORLD.maxX,
  maxZ: CAMPUS_WORLD.maxZ,
};

export function bakeStaticPlan(items: PlacedItemMeta[], ppu = PLAN_PPU): HTMLCanvasElement {
  const bw = Math.round(PLAN_WORLD.w * ppu);
  const bh = Math.round(PLAN_WORLD.h * ppu);
  const c = document.createElement('canvas');
  c.width = bw;
  c.height = bh;
  paintPremiumPlan(c.getContext('2d')!, items, ppu, PLAN_WORLD);
  return c;
}

export function bakeLayeredStaticPlan(): LayeredPlanRender {
  return paintLayeredPlan(PLAN_PPU, PLAN_WORLD);
}
```

#### `client/atelier-planner/src/features/workspace/components/PixelTransitionOverlay.tsx` (`L1-L200` of `200`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `b4835ed4fc270d2fdc90882c7c043d12011f0dc36289afc43a97800c5f47384b` · **LF SHA-256:** `a65216d3cbe9a1d4014cde5373b57a81f3ff5c600c78b1f29c4dc597352827bd`

```tsx
import React, { useEffect, useRef } from 'react';

export interface PixelTransitionTrigger {
  id: number;
  toMode: '2d' | '3d';
  originX: number;
  originY: number;
}

interface PixelTransitionOverlayProps {
  trigger: PixelTransitionTrigger | null;
  onMidpoint: (toMode: '2d' | '3d') => void;
  onComplete: () => void;
}

const TILE_PX = 28;
const COVER_MS = 230;
const HOLD_MS = 80;
const REVEAL_MS = 250;
const TOTAL_MS = COVER_MS + HOLD_MS + REVEAL_MS;

const PALETTE_2D = ['#1a1514', '#2a1f1d', '#7c3aed', '#9333ea', '#3f2e26'];
const PALETTE_3D = ['#2b211a', '#b96d3d', '#3e2d24', '#d49b3b', '#1c1714'];

/**
 * Full-viewport radial pixel-block wave transition between live 2D and 3D renderers.
 * Never triggers a page reload, swaps renderer cleanly at full cover midpoint,
 * respects prefers-reduced-motion, and guards rapid toggling.
 */
export const PixelTransitionOverlay: React.FC<PixelTransitionOverlayProps> = ({
  trigger,
  onMidpoint,
  onComplete,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onMidpointRef = useRef(onMidpoint);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => { onMidpointRef.current = onMidpoint; }, [onMidpoint]);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);

  useEffect(() => {
    if (!trigger) return;

    const reducedMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      onMidpointRef.current(trigger.toMode);
      const t = window.setTimeout(() => onCompleteRef.current(), 20);
      return () => window.clearTimeout(t);
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      onMidpointRef.current(trigger.toMode);
      onCompleteRef.current();
      return;
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      onMidpointRef.current(trigger.toMode);
      onCompleteRef.current();
      return;
    }

    const cols = Math.ceil(w / TILE_PX);
    const rows = Math.ceil(h / TILE_PX);
    const ox = trigger.originX || w * 0.65;
    const oy = trigger.originY || 28;
    const maxDist = Math.max(
      Math.hypot(ox, oy),
      Math.hypot(w - ox, oy),
      Math.hypot(ox, h - oy),
      Math.hypot(w - ox, h - oy),
      1,
    );
    const palette = trigger.toMode === '2d' ? PALETTE_2D : PALETTE_3D;

    // Precompute deterministic radial ordering + slight pixel jitter
    const tiles: Array<{ cx: number; cy: number; normDist: number; color: string }> = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = c * TILE_PX;
        const py = r * TILE_PX;
        const dist = Math.hypot(px + TILE_PX * 0.5 - ox, py + TILE_PX * 0.5 - oy);
        const hash = ((r * 73856093) ^ (c * 19349663)) >>> 0;
        const jitter = ((hash % 100) / 100 - 0.5) * 0.08;
        const normDist = Math.min(1, Math.max(0, dist / maxDist + jitter));
        const color = palette[hash % palette.length];
        tiles.push({ cx: px, cy: py, normDist, color });
      }
    }

    let rafId = 0;
    let midpointFired = false;
    let completed = false;
    const t0 = performance.now();

    const finish = () => {
      if (completed) return;
      completed = true;
      ctx.clearRect(0, 0, w, h);
      onCompleteRef.current();
    };

    const draw = (now: number) => {
      if (completed) return;
      const elapsed = now - t0;
      ctx.clearRect(0, 0, w, h);

      if (elapsed <= COVER_MS) {
        const p = Math.min(1, elapsed / COVER_MS);
        const wave = p * 1.18;
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          if (tile.normDist <= wave) {
            const local = Math.min(1, (wave - tile.normDist) / 0.18);
            const sz = Math.ceil(TILE_PX * local);
            const pad = Math.floor((TILE_PX - sz) / 2);
            ctx.fillStyle = tile.color;
            ctx.fillRect(tile.cx + pad, tile.cy + pad, sz, sz);
          }
        }
      } else if (elapsed <= COVER_MS + HOLD_MS) {
        if (!midpointFired) {
          midpointFired = true;
          onMidpointRef.current(trigger.toMode);
        }
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          ctx.fillStyle = tile.color;
          ctx.fillRect(tile.cx, tile.cy, TILE_PX, TILE_PX);
        }
      } else {
        if (!midpointFired) {
          midpointFired = true;
          onMidpointRef.current(trigger.toMode);
        }
        const revP = Math.min(1, (elapsed - COVER_MS - HOLD_MS) / REVEAL_MS);
        const clearWave = revP * 1.18;
        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          if (tile.normDist > clearWave - 0.18) {
            const remain = Math.min(1, Math.max(0, (tile.normDist - (clearWave - 0.18)) / 0.18));
            const sz = Math.ceil(TILE_PX * remain);
            if (sz > 0) {
              const pad = Math.floor((TILE_PX - sz) / 2);
              ctx.fillStyle = tile.color;
              ctx.fillRect(tile.cx + pad, tile.cy + pad, sz, sz);
            }
          }
        }
      }

      if (elapsed < TOTAL_MS) {
        rafId = window.requestAnimationFrame(draw);
      } else {
        finish();
      }
    };

    rafId = window.requestAnimationFrame(draw);
    // Hard safety guard so overlay can NEVER stay stuck on tab switch or slow frames
    const safety = window.setTimeout(() => {
      if (!midpointFired) {
        midpointFired = true;
        onMidpointRef.current(trigger.toMode);
      }
      finish();
    }, TOTAL_MS + 350);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(safety);
    };
  }, [trigger]);

  if (!trigger) return null;

  return (
    <canvas
      ref={canvasRef}
      data-testid="pixel-transition-overlay"
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 120,
        pointerEvents: 'none',
        imageRendering: 'pixelated',
      }}
    />
  );
};
```

#### `client/atelier-planner/src/features/office2d/phaser/AgentSprite.ts` (`L1-L251` of `251`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `537147b4a340fd77b0056288b2ba0ad0d4d9fb24557bbb7bcafb2991f51a753a` · **LF SHA-256:** `fbbf5a998569b9651919bb182479d7f48b77f4cfafb92d9d44f2584d9a769ab2`

```ts
import Phaser from 'phaser';
import { P2D } from '../renderer/theme';
import { renderBlobAvatar, renderAura, statusColor } from './blobAvatar';
import type { Agent2D } from '../types';

import { groundContactDepth } from './premium/campusExterior';

/** World-locked display sizes (world units).
 *  48x48 sheets carry a ~36px tall detailed character (~1.54u body at GLYPH_WORLD = 2.05)
 *  matching AtelierOS Pixel 2d-v1.png character proportions cleanly. */
const GLYPH_WORLD = 2.05;
const AURA_WORLD = 2.2;
const TAU = Math.PI * 2;

/**
 * Maps agent role, name, or id to one of the 8 handcrafted pixel-art character archetypes.
 */
export function resolveCharacterKey(a: Agent2D): string {
  const role = (a.role ?? '').toLowerCase();
  const id = (a.id ?? '').toLowerCase();
  const name = (a.name ?? '').toLowerCase();

  if (id.includes('ceo') || role.includes('ceo') || name.includes('ceo') || role.includes('master') || name.includes('master')) {
    return 'ceo';
  }
  if (role.includes('qa') || role.includes('test') || role.includes('security') || id.includes('echo') || name.includes('echo')) {
    return 'qa';
  }
  if (role.includes('research') || role.includes('data') || role.includes('ai') || id.includes('bob') || name.includes('bob')) {
    return 'research';
  }
  if (role.includes('design') || role.includes('ui') || role.includes('ux') || id.includes('navi') || name.includes('navi')) {
    return 'design';
  }
  if (role.includes('engineer') || role.includes('frontend') || role.includes('backend') || role.includes('dev') || id.includes('alice') || name.includes('alice')) {
    return 'engineering';
  }
  if (role.includes('ops') || role.includes('operations') || role.includes('sys') || role.includes('cloud')) {
    return 'operations';
  }
  if (role.includes('market') || role.includes('growth') || role.includes('sales')) {
    return 'marketing';
  }
  if (role.includes('recept') || role.includes('welcome') || role.includes('front')) {
    return 'receptionist';
  }

  // Deterministic fallback based on id
  const pool = ['engineering', 'research', 'design', 'qa', 'operations', 'marketing'];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return pool[hash % pool.length] ?? 'engineering';
}

/** One employee on the Phaser floor: animated pixel-art character sprite (or procedural blob fallback),
 *  seated aura ring, and dynamic name/status pill.
 *
 *  Full directional walk cycles (down, up, left, right), seated typing, thinking, and celebrating. */
export class AgentSprite {
  readonly id: string;
  readonly glyph: Phaser.GameObjects.Sprite | Phaser.GameObjects.Image;
  readonly pill: Phaser.GameObjects.Text;
  aura: Phaser.GameObjects.Image;
  status: string | null = null;
  /** Explicit field — tsconfig erasableSyntaxOnly forbids constructor parameter properties. */
  private readonly scene: Phaser.Scene;
  private lastX: number;
  private lastZ: number;
  private readonly bobPhase: number;
  private isPixelSprite = false;
  private charKey = 'engineering';
  private currentAnimKey = '';
  private wasSeated = false;
  private seatTransitionEndMs = 0;

  constructor(scene: Phaser.Scene, a: Agent2D) {
    this.scene = scene;
    this.id = a.id;
    this.lastX = a.x;
    this.lastZ = a.z;
    this.bobPhase = (a.id.charCodeAt(0) ?? 0) % TAU;
    this.charKey = resolveCharacterKey(a);

    const texKey = `char_${this.charKey}`;
    if (scene.textures.exists(texKey)) {
      this.isPixelSprite = true;
      const tex = scene.textures.get(texKey);
      if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      const sprite = scene.add.sprite(a.x, a.z, texKey, 0).setDepth(groundContactDepth(a.z + 0.18))
        .setDisplaySize(GLYPH_WORLD, GLYPH_WORLD)
        .setOrigin(0.5, 0.78);
      this.glyph = sprite;
      const idleAnim = `${this.charKey}_idle`;
      if (scene.anims.exists(idleAnim)) {
        sprite.play(idleAnim);
        this.currentAnimKey = idleAnim;
      }
    } else {
      this.isPixelSprite = false;
      this.ensureTexture(a);
      this.glyph = scene.add.image(a.x, a.z, AgentSprite.texKey(a)).setDepth(groundContactDepth(a.z + 0.18))
        .setDisplaySize(GLYPH_WORLD, GLYPH_WORLD);
    }

    this.aura = scene.add.image(a.x, a.z, AgentSprite.auraKey(a)).setDepth(groundContactDepth(a.z - 0.10)).setVisible(false)
      .setDisplaySize(AURA_WORLD, AURA_WORLD);
    this.pill = scene.add.text(a.x, a.z, '', {
      fontFamily: 'Archivo, sans-serif', fontSize: '10px', color: P2D.label,
      align: 'center', resolution: 2,
    }).setOrigin(0.5, 0).setDepth(6);
    this.retex(a);
  }

  private static texKey(a: Agent2D): string {
    return `ag:${a.id}:${a.status ?? 'idle'}`;
  }

  /** Aura textures are keyed by status colour (few, shared); glyphs by agent. */
  private static auraKey(a: Agent2D): string {
    return `aura:${statusColor(a)}`;
  }

  private ensureTexture(a: Agent2D): void {
    const key = AgentSprite.texKey(a);
    if (!this.scene.textures.exists(key)) {
      this.scene.textures.addCanvas(key, renderBlobAvatar(a));
    }
  }

  private retex(a: Agent2D): void {
    this.status = a.status ?? 'idle';
    if (!this.isPixelSprite) {
      this.ensureTexture(a);
      this.glyph.setTexture(AgentSprite.texKey(a));
    }
    this.pill.setText(`${a.name}\n${this.status.toUpperCase()}`);
    const auraKey = AgentSprite.auraKey(a);
    if (!this.scene.textures.exists(auraKey)) {
      this.scene.textures.addCanvas(auraKey, renderAura(statusColor(a)));
    }
    this.aura.setTexture(auraKey).setVisible(a.seated);
  }

  /** Per-frame sync. Updates position, walks 4-dirs, sits/types at workstations, thinks when waiting, celebrates on task finish. */
  sync(a: Agent2D, zoom: number, t: number): void {
    const dx = a.x - this.lastX;
    const dz = a.z - this.lastZ;
    const dist = Math.hypot(dx, dz);
    const moving = !a.seated && dist > 0.004;

    if (this.isPixelSprite && this.glyph instanceof Phaser.GameObjects.Sprite) {
      const now = this.scene.time.now;
      if (a.seated && !this.wasSeated && this.scene.anims.exists(`${this.charKey}_sit_down`)) {
        this.glyph.play(`${this.charKey}_sit_down`, true);
        this.currentAnimKey = `${this.charKey}_sit_down`;
        this.seatTransitionEndMs = now + 420;
      } else if (!a.seated && this.wasSeated && this.scene.anims.exists(`${this.charKey}_stand_up`)) {
        this.glyph.play(`${this.charKey}_stand_up`, true);
        this.currentAnimKey = `${this.charKey}_stand_up`;
        this.seatTransitionEndMs = now + 380;
      }
      this.wasSeated = a.seated;

      let desiredAnim: string;
      const facingUp = a.facing === 'up' || a.facing === 'north';
      const facingLeft = a.facing === 'left' || a.facing === 'west';
      if (moving) {
        this.seatTransitionEndMs = 0;
        this.glyph.setFlipX(false);
        if (Math.abs(dx) > Math.abs(dz)) {
          desiredAnim = dx > 0 ? `${this.charKey}_walk_right` : `${this.charKey}_walk_left`;
        } else {
          desiredAnim = dz > 0 ? `${this.charKey}_walk_down` : `${this.charKey}_walk_up`;
        }
      } else if (now < this.seatTransitionEndMs) {
        desiredAnim = this.currentAnimKey;
      } else if (a.seated) {
        const st: string = a.motionState ?? a.status ?? 'sitting';
        // Flip horizontal orientation for left-facing desk seats so character leans toward desk monitor
        this.glyph.setFlipX(facingLeft);
        if (st === 'working') {
          desiredAnim = facingUp ? `${this.charKey}_type_up` : `${this.charKey}_type`;
        } else if (st === 'waiting' || st === 'thinking' || st === 'blocked') {
          desiredAnim = `${this.charKey}_think`;
        } else if (st === 'celebrate') {
          desiredAnim = `${this.charKey}_celebrate`;
        } else if (st === 'interacting') {
          desiredAnim = `${this.charKey}_interact`;
        } else if (this.charKey === 'research') {
          desiredAnim = facingUp ? `${this.charKey}_type_up` : `${this.charKey}_read`;
        } else {
          desiredAnim = facingUp ? `${this.charKey}_type_up` : `${this.charKey}_sit`;
        }
      } else {
        this.glyph.setFlipX(facingLeft);
        const st: string = a.motionState ?? a.status ?? 'idle';
        if (st === 'celebrate') {
          desiredAnim = `${this.charKey}_celebrate`;
        } else if (st === 'waiting' || st === 'thinking' || st === 'blocked') {
          desiredAnim = `${this.charKey}_think`;
        } else if (st === 'working' || st === 'interacting') {
          desiredAnim = `${this.charKey}_interact`;
        } else if (facingUp) {
          desiredAnim = `${this.charKey}_walk_up`;
        } else {
          desiredAnim = `${this.charKey}_idle`;
        }
      }

      if (desiredAnim !== this.currentAnimKey && this.scene.anims.exists(desiredAnim)) {
        this.glyph.play(desiredAnim, true);
        this.currentAnimKey = desiredAnim;
      }
      this.glyph.setPosition(a.x, a.z);
      this.glyph.setDepth(groundContactDepth(a.z + 0.18));
      this.glyph.setAlpha(a.motionState === 'on_leave' ? 0.35 : a.motionState === 'offline' ? 0.94 : 1);
      this.glyph.rotation = 0;
    } else {
      const bob = moving ? Math.sin(t * 11 + this.bobPhase) : 0;
      this.glyph.setPosition(a.x, a.z + bob * 0.05);
      this.glyph.setDepth(groundContactDepth(a.z + 0.18));
      this.glyph.rotation = moving ? bob * 0.06 : 0;
    }

    this.aura.setPosition(a.x, a.z);
    this.aura.setDepth(groundContactDepth(a.z - 0.10));
    this.pill.setPosition(a.x, a.z + 0.65).setScale(1 / zoom);
    // In handcrafted pixel mode, let the character sprite shine cleanly without text pill clutter
    this.pill.setVisible(this.isPixelSprite ? false : zoom >= 6);
    if ((a.status ?? 'idle') !== this.status) this.retex(a);
    this.aura.setVisible(a.seated);

    // status aura behavior
    if (a.seated) {
      const st = a.status ?? 'idle';
      if (st === 'working') { this.aura.rotation = -t * 1.2; this.aura.setAlpha(0.75); }
      else if (st === 'waiting') { this.aura.setAlpha(0.3 + 0.4 * (0.5 + 0.5 * Math.sin(t * 2.2))); }
      else if (st === 'error') { this.aura.setAlpha(Math.sin(t * 7) > 0 ? 0.9 : 0); }
      else { this.aura.setAlpha(0.45); }
    }

    this.lastX = a.x;
    this.lastZ = a.z;
  }

  destroy(): void {
    this.glyph.destroy();
    this.aura.destroy();
    this.pill.destroy();
  }
}
```

#### `client/atelier-planner/src/features/office2d/phaser/PetCompanion.ts` (`L1-L559` of `559`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `e88490a3329789c3ded49dcbbb0756f3d78b7d204127d9c3c78a48bb9620bf2e` · **LF SHA-256:** `1d108afd6a551fcdf319d98d5e27675541ba11b6eed16686731aa83817e58690`

```ts
import Phaser from 'phaser';
import type { Agent2D } from '../types';
import type { EditableFurnitureItem } from '../assets/atelierAssetRegistry';
import {
  BOUNDS_2D,
  ROOM_ZONES_2D,
  computePlanGeometry,
  type RoomZone,
  type WallSeg,
} from './premium/planGeometry';
import { isPointBlockedByClosedDoor } from './premium/doorSystem';
import { groundContactDepth, isCampusPointWalkable } from './premium/campusExterior';

export type PetSpecies = 'cat' | 'dog' | 'bird' | 'duck' | 'squirrel';

export type PetAssetId =
  | 'pet_cat_ginger'
  | 'pet_cat_calico'
  | 'pet_dog_office'
  | 'pet_dog_husky'
  | 'wildlife_sparrow'
  | 'wildlife_duck'
  | 'wildlife_squirrel';

export type PetState =
  | 'idle'
  | 'walking'
  | 'sitting'
  | 'sleeping'
  | 'sniffing'
  | 'playing'
  | 'following'
  | 'interacting';

export interface PetDef {
  id: string;
  assetId: PetAssetId;
  name: string;
  species: PetSpecies;
  homeRoom: string;
  x: number;
  z: number;
  defaultState: PetState;
  allowedRooms: string[];
}

export interface PetSnapshot {
  id: string;
  name: string;
  species: PetSpecies;
  state: PetState;
  x: number;
  z: number;
  roomId: string;
  facing: 'down' | 'up' | 'left' | 'right';
}

interface CollisionBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface RuntimePet {
  def: PetDef;
  sprite: Phaser.GameObjects.Sprite;
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: 'down' | 'up' | 'left' | 'right';
  state: PetState;
  stateTimer: number;
  dwellLock: number;
  targetX: number;
  targetZ: number;
  followAgentId: string | null;
  currentAnimKey: string;
  speed: number;
}

const PET_DISPLAY_WORLD = 1.55;

/** Deterministic pseudo-random helper per pet tick so behaviors feel lively yet repeatable. */
function nextRand(seed: { val: number }): number {
  seed.val = (seed.val * 1664525 + 1013904223) >>> 0;
  return seed.val / 4294967296;
}

function zoneById(id: string): RoomZone | undefined {
  return ROOM_ZONES_2D.find((r) => r.id === id);
}

/**
 * Top-down office pet companion system (ginger cat "Pixel" & biscuit pup "Biscuit").
 *
 * Uses FrostDog timing/anchor reference cadence mapped onto bespoke top-down 32x32
 * spritesheets (idle, 4-dir walk, sit, sleep, sniff, play, interact) while avoiding
 * walls, closed doors, occupied workstations, and solid furniture footprints.
 */
export class PetManager {
  private readonly scene: Phaser.Scene;
  private readonly pets: RuntimePet[] = [];
  private readonly furnBoxes: CollisionBox[] = [];
  private readonly walls: WallSeg[];
  private readonly rng = { val: 0x517cc1b7 };
  private elapsedSec = 0;

  constructor(
    scene: Phaser.Scene,
    defs: PetDef[],
    furniture: EditableFurnitureItem[],
  ) {
    this.scene = scene;
    this.walls = computePlanGeometry().walls;

    for (const item of furniture) {
      if (item.collisionWidth > 0 && item.collisionHeight > 0) {
        const hw = item.collisionWidth * 0.48;
        const hh = item.collisionHeight * 0.48;
        this.furnBoxes.push({
          minX: item.x - hw,
          maxX: item.x + hw,
          minZ: item.z - hh,
          maxZ: item.z + hh,
        });
      }
    }

    for (const def of defs) {
      const texKey = def.assetId;
      if (!scene.textures.exists(texKey)) continue;
      const tex = scene.textures.get(texKey);
      if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);

      const sprite = scene.add
        .sprite(def.x, def.z, texKey, 0)
        .setDisplaySize(PET_DISPLAY_WORLD, PET_DISPLAY_WORLD)
        .setOrigin(0.5, 0.72)
        .setDepth(groundContactDepth(def.z + 0.14));

      const speed =
        def.species === 'dog'
          ? 1.85
          : def.species === 'squirrel'
            ? 2.25
            : def.species === 'duck'
              ? 1.15
              : def.species === 'bird'
                ? 1.75
                : 1.35;
      const rt: RuntimePet = {
        def,
        sprite,
        x: def.x,
        z: def.z,
        vx: 0,
        vz: 0,
        facing: 'down',
        state: def.defaultState,
        stateTimer: def.species === 'cat' ? 4.8 : 3.4,
        dwellLock: 2.2,
        targetX: def.x,
        targetZ: def.z,
        followAgentId: null,
        currentAnimKey: '',
        speed,
      };
      this.applyAnimation(rt);
      this.pets.push(rt);
    }
  }

  /** Register all 10 top-down rows (32x32 x 4 cols) across all integrated pet & wildlife sheets. */
  static registerAnimations(scene: Phaser.Scene): void {
    const sheets: PetAssetId[] = [
      'pet_cat_ginger',
      'pet_cat_calico',
      'pet_dog_office',
      'pet_dog_husky',
      'wildlife_sparrow',
      'wildlife_duck',
      'wildlife_squirrel',
    ];
    const rows: Array<{ suffix: string; row: number; frameRate: number }> = [
      { suffix: 'idle', row: 0, frameRate: 4 },
      { suffix: 'walk_down', row: 1, frameRate: 7 },
      { suffix: 'walk_up', row: 2, frameRate: 7 },
      { suffix: 'walk_left', row: 3, frameRate: 7 },
      { suffix: 'walk_right', row: 4, frameRate: 7 },
      { suffix: 'sit', row: 5, frameRate: 3 },
      { suffix: 'sleep', row: 6, frameRate: 2 },
      { suffix: 'sniff', row: 7, frameRate: 5 },
      { suffix: 'play', row: 8, frameRate: 8 },
      { suffix: 'interact', row: 9, frameRate: 6 },
    ];

    for (const sheet of sheets) {
      if (!scene.textures.exists(sheet)) continue;
      for (const r of rows) {
        const key = `${sheet}_${r.suffix}`;
        if (scene.anims.exists(key)) continue;
        scene.anims.create({
          key,
          frames: scene.anims.generateFrameNumbers(sheet, {
            start: r.row * 4,
            end: r.row * 4 + 3,
          }),
          frameRate: r.frameRate,
          repeat: -1,
        });
      }
    }
  }

  private animSuffixForPet(pet: RuntimePet): string {
    if (pet.state === 'walking' || pet.state === 'following') {
      return `walk_${pet.facing}`;
    }
    if (pet.state === 'sitting') return 'sit';
    if (pet.state === 'sleeping') return 'sleep';
    if (pet.state === 'sniffing') return 'sniff';
    if (pet.state === 'playing') return 'play';
    if (pet.state === 'interacting') return 'interact';
    return 'idle';
  }

  private applyAnimation(pet: RuntimePet): void {
    const suffix = this.animSuffixForPet(pet);
    const animKey = `${pet.def.assetId}_${suffix}`;
    if (animKey !== pet.currentAnimKey && this.scene.anims.exists(animKey)) {
      pet.sprite.play(animKey, true);
      pet.currentAnimKey = animKey;
    }
    pet.sprite.setPosition(pet.x, pet.z);
    pet.sprite.setDepth(groundContactDepth(pet.z + 0.14));
  }

  private isInsideBuilding(x: number, z: number): boolean {
    const inMain =
      x >= BOUNDS_2D.minX + 0.35 &&
      x <= BOUNDS_2D.maxX - 0.35 &&
      z >= BOUNDS_2D.minZ + 0.35 &&
      z <= BOUNDS_2D.southWingWallZ - 0.35;
    if (inMain) return true;
    // Reception apron protrudes down to southReceptionWallZ
    return x >= -5.9 && x <= 5.9 && z >= 11.2 && z <= BOUNDS_2D.maxZ - 0.5;
  }

  private isPointFree(
    x: number,
    z: number,
    openDoors: ReadonlySet<string>,
    agents: Agent2D[],
    ignoreFollowId: string | null = null,
  ): boolean {
    if (isPointBlockedByClosedDoor(x, z, openDoors)) return false;

    const pad = 0.28;
    const inside = this.isInsideBuilding(x, z);
    if (!inside) {
      if (!isCampusPointWalkable(x, z)) return false;
    } else {
      for (const w of this.walls) {
        const halfT = w.t * 0.5 + 0.16;
        if (w.axis === 'x') {
          if (Math.abs(z - w.at) < halfT && x >= w.from - 0.1 && x <= w.to + 0.1) {
            const inGap = w.doors.some((g) => Math.abs(x - g.at) < g.half - 0.12);
            if (!inGap) return false;
          }
        } else {
          if (Math.abs(x - w.at) < halfT && z >= w.from - 0.1 && z <= w.to + 0.1) {
            const inGap = w.doors.some((g) => Math.abs(z - g.at) < g.half - 0.12);
            if (!inGap) return false;
          }
        }
      }
    }

    for (const box of this.furnBoxes) {
      if (
        x >= box.minX - pad &&
        x <= box.maxX + pad &&
        z >= box.minZ - pad &&
        z <= box.maxZ + pad
      ) {
        return false;
      }
    }

    for (const a of agents) {
      if (ignoreFollowId && a.id === ignoreFollowId) continue;
      if (Math.hypot(x - a.x, z - a.z) < 0.72) return false;
    }

    return true;
  }

  private isPointFreeForSpecies(
    pet: RuntimePet,
    x: number,
    z: number,
    openDoors: ReadonlySet<string>,
    agents: Agent2D[],
    ignoreFollowId: string | null = null,
  ): boolean {
    if (pet.def.species === 'duck') {
      // Pond Mallard swims strictly in the North & South basins of the East Pond (clear of wooden bridge)
      const dxPond = (x - 35.2) / 3.9;
      const dzPond = (z - (-7.8)) / 7.8;
      const inBasin = dxPond * dxPond + dzPond * dzPond <= 0.72;
      const onBridgeDeck = z >= -8.7 && z <= -5.3;
      return inBasin && !onBridgeDeck;
    }
    if (pet.def.species === 'bird' || pet.def.species === 'squirrel') {
      return !this.isInsideBuilding(x, z) && isCampusPointWalkable(x, z);
    }
    return this.isPointFree(x, z, openDoors, agents, ignoreFollowId);
  }

  private pickNextBehavior(
    pet: RuntimePet,
    openDoors: ReadonlySet<string>,
    agents: Agent2D[],
  ): void {
    const r = nextRand(this.rng);
    pet.followAgentId = null;

    if (pet.def.species === 'duck') {
      if (r < 0.65) {
        const northHalf = nextRand(this.rng) < 0.55;
        const tx = 32.8 + nextRand(this.rng) * 4.2;
        const tz = northHalf ? (-14.5 + nextRand(this.rng) * 4.8) : (-4.2 + nextRand(this.rng) * 3.8);
        if (this.isPointFreeForSpecies(pet, tx, tz, openDoors, agents)) {
          pet.state = 'walking';
          pet.targetX = tx;
          pet.targetZ = tz;
          pet.stateTimer = 4.0 + nextRand(this.rng) * 3.0;
          return;
        }
      }
      pet.state = r < 0.85 ? 'playing' : 'idle';
      pet.stateTimer = 2.8 + nextRand(this.rng) * 2.0;
      return;
    }

    if (pet.def.species === 'bird' || pet.def.species === 'squirrel') {
      if (r < 0.45) {
        const cx = pet.def.species === 'squirrel' ? -29.2 : -28.4;
        const cz = pet.def.species === 'squirrel' ? -14.8 : 2.5;
        for (let attempt = 0; attempt < 10; attempt++) {
          const tx = cx + (nextRand(this.rng) - 0.5) * 6.0;
          const tz = cz + (nextRand(this.rng) - 0.5) * 6.0;
          if (this.isPointFreeForSpecies(pet, tx, tz, openDoors, agents)) {
            pet.state = 'walking';
            pet.targetX = tx;
            pet.targetZ = tz;
            pet.stateTimer = 3.2 + nextRand(this.rng) * 2.5;
            return;
          }
        }
      }
      pet.state = r < 0.68 ? 'sniffing' : r < 0.88 ? 'playing' : 'idle';
      pet.stateTimer = 2.6 + nextRand(this.rng) * 2.0;
      return;
    }

    // 20% chance to approach a roaming or home-room agent
    const nearbyAgent = agents.find(
      (a) =>
        Math.hypot(a.x - pet.x, a.z - pet.z) < 8.5 &&
        pet.def.allowedRooms.some((rid) => {
          const z = zoneById(rid);
          return z && a.x >= z.minX && a.x <= z.maxX && a.z >= z.minZ && a.z <= z.maxZ;
        }),
    );

    if (r < 0.34) {
      // Pick a clear nearby wander waypoint inside allowed rooms
      const home = zoneById(pet.def.homeRoom);
      const roomPool = pet.def.allowedRooms
        .map((id) => zoneById(id))
        .filter((z): z is RoomZone => Boolean(z));
      const picked =
        roomPool.length > 0 && nextRand(this.rng) < 0.42
          ? roomPool[Math.floor(nextRand(this.rng) * roomPool.length)]
          : home;
      if (picked) {
        for (let attempt = 0; attempt < 12; attempt++) {
          const tx =
            picked.minX + 1.2 + nextRand(this.rng) * Math.max(0.8, picked.maxX - picked.minX - 2.4);
          const tz =
            picked.minZ + 1.2 + nextRand(this.rng) * Math.max(0.8, picked.maxZ - picked.minZ - 2.4);
          if (this.isPointFree(tx, tz, openDoors, agents)) {
            pet.state = 'walking';
            pet.targetX = tx;
            pet.targetZ = tz;
            pet.stateTimer = 4.5 + nextRand(this.rng) * 3.5;
            return;
          }
        }
      }
    }

    if (r < 0.48 && nearbyAgent) {
      pet.state = 'following';
      pet.followAgentId = nearbyAgent.id;
      pet.stateTimer = 4.2 + nextRand(this.rng) * 2.5;
      return;
    }

    if (pet.def.species === 'cat') {
      if (r < 0.68) {
        pet.state = 'sleeping';
        pet.stateTimer = 5.0 + nextRand(this.rng) * 4.5;
      } else if (r < 0.82) {
        pet.state = 'sitting';
        pet.stateTimer = 3.5 + nextRand(this.rng) * 2.5;
      } else if (r < 0.92) {
        pet.state = 'sniffing';
        pet.stateTimer = 2.6 + nextRand(this.rng) * 1.4;
      } else {
        pet.state = 'playing';
        pet.stateTimer = 2.4 + nextRand(this.rng) * 1.4;
      }
    } else {
      if (r < 0.65) {
        pet.state = 'sitting';
        pet.stateTimer = 3.2 + nextRand(this.rng) * 2.8;
      } else if (r < 0.78) {
        pet.state = 'sniffing';
        pet.stateTimer = 2.6 + nextRand(this.rng) * 1.8;
      } else if (r < 0.90) {
        pet.state = 'playing';
        pet.stateTimer = 2.5 + nextRand(this.rng) * 1.6;
      } else {
        pet.state = 'idle';
        pet.stateTimer = 2.4 + nextRand(this.rng) * 1.5;
      }
    }
  }

  /** Trigger friendly interaction state when clicked or nudged by user. */
  interact(petId: string): boolean {
    const pet = this.pets.find((p) => p.def.id === petId);
    if (!pet) return false;
    pet.state = 'interacting';
    pet.stateTimer = 2.8;
    pet.dwellLock = 0.6;
    this.applyAnimation(pet);
    return true;
  }

  /** Step all pet state machines cleanly with fixed/smoothed dt. */
  update(deltaMs: number, openDoors: ReadonlySet<string>, agents: Agent2D[]): void {
    const dt = Math.min(0.05, Math.max(0.001, deltaMs / 1000));
    this.elapsedSec += dt;

    for (const pet of this.pets) {
      pet.dwellLock = Math.max(0, pet.dwellLock - dt);
      pet.stateTimer -= dt;

      if (pet.state === 'following' && pet.followAgentId) {
        const targetAgent = agents.find((a) => a.id === pet.followAgentId);
        if (!targetAgent) {
          pet.state = 'idle';
          pet.stateTimer = 1.6;
        } else {
          pet.targetX = targetAgent.x + 0.95;
          pet.targetZ = targetAgent.z + 0.55;
        }
      }

      if (pet.state === 'walking' || pet.state === 'following') {
        const dx = pet.targetX - pet.x;
        const dz = pet.targetZ - pet.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 0.18) {
          pet.state = pet.state === 'following' ? 'sitting' : 'sniffing';
          pet.stateTimer = 2.6;
          pet.vx = 0;
          pet.vz = 0;
        } else {
          const step = Math.min(dist, pet.speed * dt);
          const nx = pet.x + (dx / dist) * step;
          const nz = pet.z + (dz / dist) * step;

          if (Math.abs(dx) > Math.abs(dz)) {
            pet.facing = dx >= 0 ? 'right' : 'left';
          } else {
            pet.facing = dz >= 0 ? 'down' : 'up';
          }

          if (this.isPointFreeForSpecies(pet, nx, nz, openDoors, agents, pet.followAgentId)) {
            pet.x = nx;
            pet.z = nz;
          } else if (this.isPointFreeForSpecies(pet, nx, pet.z, openDoors, agents, pet.followAgentId)) {
            pet.x = nx;
          } else if (this.isPointFreeForSpecies(pet, pet.x, nz, openDoors, agents, pet.followAgentId)) {
            pet.z = nz;
          } else {
            pet.state = 'sitting';
            pet.stateTimer = 2.2;
          }
        }
      }

      if (pet.stateTimer <= 0 && pet.dwellLock <= 0) {
        this.pickNextBehavior(pet, openDoors, agents);
      }

      this.applyAnimation(pet);
    }
  }

  /** World-space hit test for hover tooltips and click interactions. */
  hitTestPet(wx: number, wz: number): PetSnapshot | null {
    let best: RuntimePet | null = null;
    let bestD = 0.78;
    for (const pet of this.pets) {
      const d = Math.hypot(pet.x - wx, pet.z - wz);
      if (d < bestD) {
        bestD = d;
        best = pet;
      }
    }
    if (!best) return null;
    return this.snapshotOne(best);
  }

  private snapshotOne(pet: RuntimePet): PetSnapshot {
    const room = ROOM_ZONES_2D.find(
      (z) => pet.x >= z.minX && pet.x <= z.maxX && pet.z >= z.minZ && pet.z <= z.maxZ,
    );
    return {
      id: pet.def.id,
      name: pet.def.name,
      species: pet.def.species,
      state: pet.state,
      x: Number(pet.x.toFixed(2)),
      z: Number(pet.z.toFixed(2)),
      roomId: room?.id ?? 'campus_plaza',
      facing: pet.facing,
    };
  }

  getPetsSnapshot(): PetSnapshot[] {
    return this.pets.map((p) => this.snapshotOne(p));
  }

  destroy(): void {
    for (const p of this.pets) {
      p.sprite.destroy();
    }
    this.pets.length = 0;
  }
}
```

#### `client/atelier-planner/src/features/office2d/phaser/HelperBotManager.ts` (`L1-L676` of `676`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `3d1290d676094866ca1bbd268e41bc57bf586ae3e5c0bfd3f5daebf99139ecd3` · **LF SHA-256:** `8bcce55164fd8fcf15fa45d5e6e8ab7eedb07a79ab5f5a6616ab119d628bdde3`

```ts
import Phaser from 'phaser';
import type {
  HelperBotCapability,
  HelperBotSnapshot,
  HelperBotState,
} from '../types';
import { DOOR_DEFS_2D } from './premium/planGeometry';
import { isPointBlockedByClosedDoor } from './premium/doorSystem';
import {
  findGridPath2D,
  resolveRoomOrAreaLabel,
  type ObstacleBox2D,
  type PathResult2D,
  type WorldPoint2D,
} from './navigation2d';
import { DEPTH_BAND, groundContactDepth } from './premium/campusExterior';

const BOT_WORLD_SIZE = 1.64;
const BOT_WALK_SPEED = 3.6;
const TAU = Math.PI * 2;

export const DEFAULT_HELPER_BOT_CAPABILITIES: HelperBotCapability[] = [
  'carry_documents',
  'deliver_object',
  'move_between_workstations',
  'fetch_equipment',
  'assist_research',
  'return_to_dock',
];

export interface HelperBotDef {
  id: string;
  name: string;
  modelLabel?: string;
  x: number;
  z: number;
  homeRoom: string;
  defaultPodId?: string | null;
  capabilities?: HelperBotCapability[];
  assignedEmployeeId?: string | null;
}

interface BotVisual {
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Ellipse;
  pill: Phaser.GameObjects.Text;
}

interface BotRuntime {
  id: string;
  name: string;
  modelLabel: string;
  x: number;
  z: number;
  dockX: number;
  dockZ: number;
  homeRoom: string;
  defaultPodId: string | null;
  facing: 'down' | 'up' | 'left' | 'right';
  state: HelperBotState;
  capabilities: HelperBotCapability[];
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  activeTaskLabel: string | null;
  targetLabel: string | null;
  targetPoint: WorldPoint2D | null;
  targetStateOnArrival: HelperBotState;
  blockedReason: string | null;
  blockingDoorId: string | null;
  pendingGoal: {
    x: number;
    z: number;
    label?: string;
    stateOnArrival: HelperBotState;
    activeTaskLabel?: string | null;
    assignedEmployeeId?: string | null;
    assignedEmployeeName?: string | null;
  } | null;
  path: WorldPoint2D[];
  lastProgressAt: number;
  lastProgressX: number;
  lastProgressZ: number;
  rerouteCount: number;
  taskCompleteAt: number | null;
  currentAnim: string;
}

function capabilityTaskLabel(cap: HelperBotCapability, targetName?: string | null): string {
  switch (cap) {
    case 'carry_documents':
      return targetName ? `Carrying docs to ${targetName}` : 'Carrying documents';
    case 'deliver_object':
      return targetName ? `Delivering item to ${targetName}` : 'Delivering object';
    case 'move_between_workstations':
      return targetName ? `Moving to ${targetName}` : 'Moving between pods';
    case 'fetch_equipment':
      return targetName ? `Fetching equipment for ${targetName}` : 'Fetching equipment';
    case 'assist_research':
      return targetName ? `Assisting ${targetName}` : 'Assisting research';
    case 'return_to_dock':
      return 'Returning to dock';
  }
}

function capabilityArrivalState(cap: HelperBotCapability): HelperBotState {
  if (cap === 'carry_documents' || cap === 'deliver_object') return 'delivering';
  if (cap === 'assist_research' || cap === 'fetch_equipment') return 'assisting';
  if (cap === 'return_to_dock') return 'idle';
  return 'idle';
}

function stateDotColor(state: HelperBotState): string {
  switch (state) {
    case 'navigating': return '#38bdf8';
    case 'assisting': return '#4ade80';
    case 'delivering': return '#f59e0b';
    case 'returning_to_dock': return '#a78bfa';
    case 'blocked': return '#f87171';
    default: return '#94a3b8';
  }
}

export class HelperBotManager {
  private readonly scene: Phaser.Scene;
  private readonly bots = new Map<string, BotRuntime>();
  private readonly visuals = new Map<string, BotVisual>();

  constructor(scene: Phaser.Scene, defs: HelperBotDef[]) {
    this.scene = scene;
    const hasSheet = scene.textures.exists('p2_ai_bot_sheet');

    for (const def of defs) {
      const runtime: BotRuntime = {
        id: def.id,
        name: def.name,
        modelLabel: def.modelLabel ?? 'Helper Bot',
        x: def.x,
        z: def.z,
        dockX: def.x,
        dockZ: def.z,
        homeRoom: def.homeRoom,
        defaultPodId: def.defaultPodId ?? null,
        facing: 'down',
        state: 'idle',
        capabilities: def.capabilities?.length
          ? [...def.capabilities]
          : [...DEFAULT_HELPER_BOT_CAPABILITIES],
        assignedEmployeeId: def.assignedEmployeeId ?? null,
        assignedEmployeeName: null,
        activeTaskLabel: null,
        targetLabel: null,
        targetPoint: null,
        targetStateOnArrival: 'idle',
        blockedReason: null,
        blockingDoorId: null,
        pendingGoal: null,
        path: [],
        lastProgressAt: scene.time.now,
        lastProgressX: def.x,
        lastProgressZ: def.z,
        rerouteCount: 0,
        taskCompleteAt: null,
        currentAnim: '',
      };
      this.bots.set(def.id, runtime);

      const shadow = scene.add
        .ellipse(def.x, def.z + 0.24, 1.02, 0.44, 0x0b1020, 0.26)
        .setDepth(groundContactDepth(def.z) - 0.04);

      const texKey = hasSheet ? 'p2_ai_bot_sheet' : '__DEFAULT';
      const sprite = scene.add
        .sprite(def.x, def.z, texKey, 0)
        .setDisplaySize(BOT_WORLD_SIZE, BOT_WORLD_SIZE)
        .setOrigin(0.5, 0.78)
        .setDepth(groundContactDepth(def.z + 0.14));

      sprite.setInteractive({
        hitArea: new Phaser.Geom.Rectangle(0, 2, 32, 34),
        hitAreaCallback: Phaser.Geom.Rectangle.Contains,
        useHandCursor: true,
        draggable: true,
      });
      sprite.setData('botId', def.id);
      scene.input.setDraggable(sprite);

      if (hasSheet && scene.anims.exists('bot_idle')) {
        sprite.play('bot_idle');
        runtime.currentAnim = 'bot_idle';
      }

      const pill = scene.add
        .text(def.x, def.z - 1.18, def.name, {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#e0f2fe',
          backgroundColor: 'rgba(11, 20, 36, 0.88)',
          padding: { x: 5, y: 2 },
        })
        .setOrigin(0.5, 1)
        .setDepth(DEPTH_BAND.UI_LABELS)
        .setResolution(2);

      this.visuals.set(def.id, { sprite, shadow, pill });
    }
  }

  getBotIds(): string[] {
    return Array.from(this.bots.keys());
  }

  hasBot(botId: string): boolean {
    return this.bots.has(botId);
  }

  getSnapshots(): HelperBotSnapshot[] {
    return Array.from(this.bots.values()).map(b => ({
      id: b.id,
      name: b.name,
      modelLabel: b.modelLabel,
      x: b.x,
      z: b.z,
      dockX: b.dockX,
      dockZ: b.dockZ,
      homeRoom: b.homeRoom,
      defaultPodId: b.defaultPodId,
      roomId: b.homeRoom,
      locationLabel: resolveRoomOrAreaLabel(b.x, b.z),
      facing: b.facing,
      state: b.state,
      capabilities: [...b.capabilities],
      assignedEmployeeId: b.assignedEmployeeId,
      assignedEmployeeName: b.assignedEmployeeName,
      activeTaskLabel: b.activeTaskLabel,
      targetLabel: b.targetLabel,
      blockedReason: b.blockedReason,
      blockingDoorId: b.blockingDoorId,
      pathLength: b.path.length,
    }));
  }

  getSnapshotById(botId: string): HelperBotSnapshot | null {
    return this.getSnapshots().find(b => b.id === botId) ?? null;
  }

  getOccupantPositions(excludeBotId?: string): Array<{ id: string; x: number; z: number }> {
    const out: Array<{ id: string; x: number; z: number }> = [];
    for (const [id, b] of this.bots) {
      if (id !== excludeBotId) out.push({ id, x: b.x, z: b.z });
    }
    return out;
  }

  previewPath(
    botId: string,
    tx: number,
    tz: number,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    const occ = [...employees, ...this.getOccupantPositions(botId)];
    return findGridPath2D({ x: bot.x, z: bot.z }, { x: tx, z: tz }, openDoors, furnBoxes, occ);
  }

  moveTo(
    botId: string,
    tx: number,
    tz: number,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
    opts?: {
      label?: string;
      stateOnArrival?: HelperBotState;
      navState?: HelperBotState;
      activeTaskLabel?: string | null;
      assignedEmployeeId?: string | null;
      assignedEmployeeName?: string | null;
    },
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    const occ = [...employees, ...this.getOccupantPositions(botId)];
    const res = findGridPath2D({ x: bot.x, z: bot.z }, { x: tx, z: tz }, openDoors, furnBoxes, occ);

    if (!res.reachable) {
      bot.path = [];
      bot.state = 'blocked';
      bot.blockedReason = res.blockedReason ?? 'Destination unreachable due to closed door or obstacle';
      bot.blockingDoorId = res.blockingDoorId;
      bot.targetLabel = opts?.label ?? resolveRoomOrAreaLabel(tx, tz);
      bot.targetPoint = null;
      bot.taskCompleteAt = null;
      bot.pendingGoal = res.blockingDoorId
        ? {
            x: tx,
            z: tz,
            label: opts?.label,
            stateOnArrival: opts?.stateOnArrival ?? 'idle',
            activeTaskLabel: opts?.activeTaskLabel,
            assignedEmployeeId: opts?.assignedEmployeeId,
            assignedEmployeeName: opts?.assignedEmployeeName,
          }
        : null;
      return res;
    }

    bot.path = res.waypoints;
    bot.targetPoint = { x: res.goal.x, z: res.goal.z };
    bot.targetLabel = opts?.label ?? resolveRoomOrAreaLabel(res.goal.x, res.goal.z);
    bot.targetStateOnArrival = opts?.stateOnArrival ?? 'idle';
    bot.state = opts?.navState ?? 'navigating';
    if (opts?.assignedEmployeeId !== undefined) bot.assignedEmployeeId = opts.assignedEmployeeId;
    if (opts?.assignedEmployeeName !== undefined) bot.assignedEmployeeName = opts.assignedEmployeeName;
    bot.activeTaskLabel = opts?.activeTaskLabel ?? `Navigating to ${bot.targetLabel}`;
    bot.blockedReason = null;
    bot.blockingDoorId = null;
    bot.pendingGoal = null;
    bot.taskCompleteAt = null;
    bot.lastProgressAt = this.scene.time.now;
    bot.lastProgressX = bot.x;
    bot.lastProgressZ = bot.z;
    bot.rerouteCount = 0;

    // Immediately satisfy zero-length already-at-goal commands
    if (bot.path.length <= 1 && Math.hypot(res.goal.x - bot.x, res.goal.z - bot.z) < 0.25) {
      bot.x = res.goal.x;
      bot.z = res.goal.z;
      bot.path = [];
      this.finishArrival(bot);
    }
    return res;
  }

  returnToDock(
    botId: string,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    return this.moveTo(botId, bot.dockX, bot.dockZ, openDoors, furnBoxes, employees, {
      label: `${resolveRoomOrAreaLabel(bot.dockX, bot.dockZ)} Dock`,
      stateOnArrival: 'idle',
      navState: 'returning_to_dock',
      activeTaskLabel: 'Returning to dock',
      assignedEmployeeId: null,
      assignedEmployeeName: null,
    });
  }

  assignCapability(
    botId: string,
    capability: HelperBotCapability,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; name: string; x: number; z: number }>,
    opts?: {
      targetEmployee?: { id: string; name: string; x: number; z: number } | null;
      targetPoint?: { x: number; z: number; label: string } | null;
    },
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    if (capability === 'return_to_dock') {
      return this.returnToDock(botId, openDoors, furnBoxes, employees);
    }

    const emp = opts?.targetEmployee ?? null;
    if (opts?.targetPoint) {
      const tx = opts.targetPoint.x;
      const tz = opts.targetPoint.z;
      return this.moveTo(botId, tx, tz, openDoors, furnBoxes, employees, {
        label: opts.targetPoint.label,
        stateOnArrival: capabilityArrivalState(capability),
        navState: 'navigating',
        activeTaskLabel: capabilityTaskLabel(capability, opts.targetPoint.label),
        assignedEmployeeId: emp?.id ?? bot.assignedEmployeeId,
        assignedEmployeeName: emp?.name ?? bot.assignedEmployeeName,
      });
    }

    if (emp) {
      // Approach cleanly next to the employee without standing on top of them
      const offsets = [
        { dx: 1.05, dz: 0.15 },
        { dx: -1.05, dz: 0.15 },
        { dx: 0.0, dz: 1.05 },
        { dx: 0.0, dz: -1.05 },
      ];
      let best: { x: number; z: number; dist: number } | null = null;
      const occ = [...employees, ...this.getOccupantPositions(botId)];
      for (const off of offsets) {
        const candX = emp.x + off.dx;
        const candZ = emp.z + off.dz;
        const probe = findGridPath2D({ x: bot.x, z: bot.z }, { x: candX, z: candZ }, openDoors, furnBoxes, occ);
        if (probe.reachable) {
          let totalDist = 0;
          let px = bot.x;
          let pz = bot.z;
          for (const wp of probe.waypoints) {
            totalDist += Math.hypot(wp.x - px, wp.z - pz);
            px = wp.x;
            pz = wp.z;
          }
          if (!best || totalDist < best.dist) {
            best = { x: candX, z: candZ, dist: totalDist };
          }
        }
      }
      const targetX = best ? best.x : emp.x + 1.0;
      const targetZ = best ? best.z : emp.z;
      return this.moveTo(botId, targetX, targetZ, openDoors, furnBoxes, employees, {
        label: emp.name,
        stateOnArrival: capabilityArrivalState(capability),
        navState: 'navigating',
        activeTaskLabel: capabilityTaskLabel(capability, emp.name),
        assignedEmployeeId: emp.id,
        assignedEmployeeName: emp.name,
      });
    }

    // Without an external target, cycle to an open pod or stay ready in assisting state
    return this.moveTo(botId, bot.dockX + 0.9, bot.dockZ, openDoors, furnBoxes, employees, {
      label: resolveRoomOrAreaLabel(bot.dockX, bot.dockZ),
      stateOnArrival: capabilityArrivalState(capability),
      navState: 'navigating',
      activeTaskLabel: capabilityTaskLabel(capability),
    });
  }

  summonForEmployee(
    employee: { id: string; name: string; x: number; z: number },
    capability: HelperBotCapability,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; name: string; x: number; z: number }>,
    preferredBotId?: string,
  ): { botId: string; result: PathResult2D } | null {
    const candidates = Array.from(this.bots.values());
    if (candidates.length === 0) return null;

    let chosen: BotRuntime | undefined;
    if (preferredBotId) chosen = this.bots.get(preferredBotId);
    if (!chosen) {
      // Pick closest idle bot first, otherwise closest non-blocked bot
      const sorted = [...candidates].sort((a, b) => {
        const aBusy = a.state === 'idle' ? 0 : a.state === 'blocked' ? 2 : 1;
        const bBusy = b.state === 'idle' ? 0 : b.state === 'blocked' ? 2 : 1;
        if (aBusy !== bBusy) return aBusy - bBusy;
        return Math.hypot(a.x - employee.x, a.z - employee.z) - Math.hypot(b.x - employee.x, b.z - employee.z);
      });
      chosen = sorted[0];
    }
    if (!chosen) return null;

    const result = this.assignCapability(chosen.id, capability, openDoors, furnBoxes, employees, {
      targetEmployee: employee,
    });
    if (!result) return null;
    return { botId: chosen.id, result };
  }

  unassignEmployee(empId: string): boolean {
    let changed = false;
    for (const bot of this.bots.values()) {
      if (bot.assignedEmployeeId === empId) {
        bot.assignedEmployeeId = null;
        bot.assignedEmployeeName = null;
        if (bot.state === 'assisting' || bot.state === 'delivering') {
          bot.state = 'idle';
          bot.activeTaskLabel = null;
          bot.targetLabel = null;
        }
        changed = true;
      }
    }
    return changed;
  }

  resumeDoorBlockedBots(
    doorId: string,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
  ): number {
    let resumed = 0;
    for (const bot of this.bots.values()) {
      if (bot.state === 'blocked' && bot.blockingDoorId === doorId && bot.pendingGoal) {
        const pg = bot.pendingGoal;
        const res = this.moveTo(bot.id, pg.x, pg.z, openDoors, furnBoxes, employees, {
          label: pg.label,
          stateOnArrival: pg.stateOnArrival,
          activeTaskLabel: pg.activeTaskLabel ?? null,
          assignedEmployeeId: pg.assignedEmployeeId,
          assignedEmployeeName: pg.assignedEmployeeName,
        });
        if (res?.reachable) resumed += 1;
      }
    }
    return resumed;
  }

  private finishArrival(bot: BotRuntime): void {
    bot.targetPoint = null;
    bot.facing = 'down';
    if (bot.targetStateOnArrival === 'idle') {
      bot.state = 'idle';
      bot.activeTaskLabel = null;
      bot.targetLabel = null;
      bot.taskCompleteAt = null;
    } else if (bot.targetStateOnArrival === 'delivering') {
      bot.state = 'delivering';
      bot.taskCompleteAt = this.scene.time.now + 2400;
    } else {
      bot.state = 'assisting';
      bot.taskCompleteAt = null;
    }
  }

  update(
    deltaMs: number,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; name: string; x: number; z: number }>,
    selectedBotId: string | null,
    fx: Phaser.GameObjects.Graphics,
    zoom: number,
  ): boolean {
    const dtSec = Math.min(deltaMs / 1000, 0.05);
    const now = this.scene.time.now;
    const t = now / 1000;
    let changed = false;

    for (const bot of this.bots.values()) {
      if (bot.taskCompleteAt !== null && now >= bot.taskCompleteAt) {
        bot.taskCompleteAt = null;
        bot.state = 'idle';
        bot.activeTaskLabel = null;
        bot.targetLabel = null;
        changed = true;
      }

      if (bot.path.length > 0) {
        const nextWp = bot.path[0];
        if (isPointBlockedByClosedDoor(nextWp.x, nextWp.z, openDoors, DOOR_DEFS_2D)) {
          const goal = bot.targetPoint ?? bot.path[bot.path.length - 1];
          this.moveTo(bot.id, goal.x, goal.z, openDoors, furnBoxes, employees, {
            label: bot.targetLabel ?? undefined,
            stateOnArrival: bot.targetStateOnArrival,
            activeTaskLabel: bot.activeTaskLabel,
            assignedEmployeeId: bot.assignedEmployeeId,
            assignedEmployeeName: bot.assignedEmployeeName,
          });
          changed = true;
        } else {
          const dx = nextWp.x - bot.x;
          const dz = nextWp.z - bot.z;
          const dist = Math.hypot(dx, dz);
          const step = BOT_WALK_SPEED * dtSec;
          if (dist <= step + 0.04) {
            bot.x = nextWp.x;
            bot.z = nextWp.z;
            bot.path.shift();
            bot.lastProgressAt = now;
            bot.lastProgressX = bot.x;
            bot.lastProgressZ = bot.z;
            if (bot.path.length === 0) {
              this.finishArrival(bot);
              changed = true;
            }
          } else {
            bot.x += (dx / dist) * step;
            bot.z += (dz / dist) * step;
            bot.facing = Math.abs(dx) > Math.abs(dz)
              ? (dx > 0 ? 'right' : 'left')
              : (dz > 0 ? 'down' : 'up');
          }

          if (bot.path.length > 0 && now - bot.lastProgressAt >= 900) {
            const prog = Math.hypot(bot.x - bot.lastProgressX, bot.z - bot.lastProgressZ);
            if (prog < 0.07 && bot.targetPoint) {
              bot.rerouteCount += 1;
              if (bot.rerouteCount <= 2) {
                this.moveTo(bot.id, bot.targetPoint.x, bot.targetPoint.z, openDoors, furnBoxes, employees, {
                  label: bot.targetLabel ?? undefined,
                  stateOnArrival: bot.targetStateOnArrival,
                  activeTaskLabel: bot.activeTaskLabel,
                  assignedEmployeeId: bot.assignedEmployeeId,
                  assignedEmployeeName: bot.assignedEmployeeName,
                });
              } else {
                bot.path = [];
                bot.state = 'blocked';
                bot.blockedReason = 'Helper bot path obstructed; stopped cleanly';
                changed = true;
              }
            }
            bot.lastProgressAt = now;
            bot.lastProgressX = bot.x;
            bot.lastProgressZ = bot.z;
          }
        }
      }

      // Sync sprite, hover bob, animation, depth & breadcrumb path
      const vis = this.visuals.get(bot.id);
      if (vis) {
        const hoverY = bot.path.length === 0 ? Math.sin(t * 2.4 + bot.dockX) * 0.035 : 0;
        vis.sprite.setPosition(bot.x, bot.z + hoverY);
        vis.sprite.setDepth(groundContactDepth(bot.z + 0.14));
        vis.shadow.setPosition(bot.x, bot.z + 0.25);
        vis.shadow.setDepth(groundContactDepth(bot.z) - 0.04);

        const desiredAnim = bot.path.length > 0
          ? `bot_walk_${bot.facing}`
          : bot.state === 'delivering'
            ? 'bot_deliver'
            : bot.state === 'assisting'
              ? 'bot_assist'
              : 'bot_idle';
        if (desiredAnim !== bot.currentAnim && this.scene.anims.exists(desiredAnim)) {
          vis.sprite.play(desiredAnim);
          bot.currentAnim = desiredAnim;
        }

        const dot = bot.state === 'idle' ? '' : ` · ${bot.state === 'returning_to_dock' ? 'dock' : bot.state}`;
        vis.pill.setText(`${bot.name}${dot}`);
        vis.pill.setColor(stateDotColor(bot.state));
        vis.pill.setPosition(bot.x, bot.z - 1.15);
        vis.pill.setScale(0.68 / Math.max(1, zoom));
        vis.pill.setVisible(bot.id === selectedBotId || bot.path.length > 0 || bot.state !== 'idle' || zoom >= 24.0);
      }

      if (bot.path.length > 0 && (bot.id === selectedBotId || bot.state === 'navigating' || bot.state === 'returning_to_dock')) {
        const col = bot.id === selectedBotId ? 0x22d3ee : 0x38bdf8;
        fx.lineStyle(0.05, col, 0.72);
        fx.beginPath();
        fx.moveTo(bot.x, bot.z);
        for (const wp of bot.path) fx.lineTo(wp.x, wp.z);
        fx.strokePath();
        const dst = bot.path[bot.path.length - 1];
        fx.lineStyle(0.05, col, 0.9);
        fx.strokeCircle(dst.x, dst.z, 0.26 + 0.06 * Math.sin(t * 4.5));
      }

      if (bot.id === selectedBotId) {
        fx.lineStyle(0.055, 0x38bdf8, 0.95);
        for (let i = 0; i < 10; i++) {
          const a0 = (i / 10) * TAU;
          const a1 = a0 + (TAU / 10) * 0.6;
          fx.beginPath();
          fx.arc(bot.x, bot.z, 0.48, a0, a1);
          fx.strokePath();
        }
      }
    }

    return changed;
  }

  destroy(): void {
    for (const v of this.visuals.values()) {
      v.sprite.destroy();
      v.shadow.destroy();
      v.pill.destroy();
    }
    this.visuals.clear();
    this.bots.clear();
  }
}
```

#### `client/atelier-planner/src/features/canvas/engine/RoomBoards.ts` (`L1-L577` of `577`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `dff0b19318de40d999ee1de854c961bd78f48126a5354661c7040d4979b07333` · **LF SHA-256:** `87d5b048cf7ec84f7cad16494c9ea30cc347b30174ff95a675f3bae0dfeba42b`

```ts
import * as THREE from 'three';
import { ROOM_ZONES } from '../architecture/SpatialConfig';
import { roomBannerFor } from '../architecture/roomLabels';
import { isStaffEmployee, type PlacedItemMeta } from '../../ai-agents/types';
import type { ScreenManager } from './ScreenManager';

export interface RoomLiveContext {
  isConnected: boolean;
  tasks: Array<{ id: string; prompt: string; status: string; priority?: string; assigneeIds?: string[] }>;
  auditLog: Array<{ text: string; time: string }>;
  brainResponses: string[];
  dagNodes: Array<{ role: string; status: string }>;
}

interface RoomDisplayModel {
  title: string;
  subtitle: string;
  accent: string;
  statusBadge: { text: string; color: string };
  kpis: Array<{ label: string; value: string; color?: string }>;
  rows: Array<{ text: string; color: string }>;
  footerLines: string[];
  dagSteps?: Array<{ role: string; status: string }>;
}

const DEFAULT_CONTEXT: RoomLiveContext = {
  isConnected: false,
  tasks: [],
  auditLog: [],
  brainResponses: [],
  dagNodes: [],
};

function countTypes(items: PlacedItemMeta[], types: string[]): number {
  let n = 0;
  for (const i of items) {
    if (types.includes(i.type)) n++;
  }
  return n;
}

function statusColor(status?: string): string {
  switch (status) {
    case 'working': return '#34d399';
    case 'error': return '#f87171';
    case 'waiting': return '#fbbf24';
    case 'walking': return '#38bdf8';
    case 'celebrate': return '#c084fc';
    case 'on_leave': return '#6b7280';
    default: return '#cbd5e1';
  }
}

export class RoomBoards {
  private screenManager: ScreenManager;
  private roomLogs = new Map<string, string[]>();
  private liveContext: RoomLiveContext = { ...DEFAULT_CONTEXT };

  constructor(screenManager: ScreenManager) {
    this.screenManager = screenManager;
  }

  public setLiveContext(ctx: RoomLiveContext): void {
    this.liveContext = ctx;
  }

  static zoneIdAt(x: number, z: number): string | null {
    const zn = ROOM_ZONES.find(q => x >= q.minX && x <= q.maxX && z >= q.minZ && z <= q.maxZ);
    if (zn) return zn.id;
    let best: string | null = null;
    let bestD = Infinity;
    for (const q of ROOM_ZONES) {
      const nx = Math.max(q.minX, Math.min(q.maxX, x));
      const nz = Math.max(q.minZ, Math.min(q.maxZ, z));
      const d = Math.hypot(x - nx, z - nz);
      if (d < bestD) { bestD = d; best = q.id; }
    }
    return best && bestD <= 10 ? best : null;
  }

  static zoneIdForScreen(x: number, z: number, rot = 0): string | null {
    const fx = Math.sin(rot), fz = Math.cos(rot);
    const probed = RoomBoards.zoneIdAt(x + fx * 2.2, z + fz * 2.2);
    const own = RoomBoards.zoneIdAt(x, z);
    if (probed && probed !== 'reception') return probed;
    if (own && own !== 'reception') return own;
    return probed ?? own;
  }

  public routeLog(agentPos: { x: number; z: number }, log: string): void {
    const rid = RoomBoards.zoneIdAt(agentPos.x, agentPos.z);
    if (!rid) return;
    const arr = this.roomLogs.get(rid) ?? [];
    arr.push(log);
    if (arr.length > 6) arr.shift();
    this.roomLogs.set(rid, arr);
  }

  public clear(): void {
    this.roomLogs.clear();
  }

  public redraw(placedItems: PlacedItemMeta[], meshes: Map<string, THREE.Group>): void {
    const displaysByRoom = new Map<string, Array<{ mesh: THREE.Group; isProjector: boolean }>>();

    for (const item of placedItems) {
      if (item.type !== 'wall_screen' && item.type !== 'projector_screen') continue;
      const mesh = meshes.get(item.id);
      const rid = RoomBoards.zoneIdForScreen(item.position.x, item.position.z, item.rotation);
      if (!mesh || !rid) continue;
      const list = displaysByRoom.get(rid) ?? [];
      list.push({ mesh, isProjector: item.type === 'projector_screen' });
      displaysByRoom.set(rid, list);
    }
    if (displaysByRoom.size === 0) return;

    for (const [rid, boards] of displaysByRoom) {
      boards.forEach((entry, idx) => {
        const model = this.buildRoomDisplayModel(rid, idx, placedItems);
        this.drawBoard(entry.mesh, entry.isProjector ? 'dag' : 'room_board', model);
      });
    }
  }

  private buildRoomDisplayModel(
    rid: string,
    boardIndex: number,
    placedItems: PlacedItemMeta[],
  ): RoomDisplayModel {
    const banner = roomBannerFor(rid);
    const allAgents = placedItems.filter(isStaffEmployee);
    const roomAgents = allAgents.filter(i => RoomBoards.zoneIdAt(i.position.x, i.position.z) === rid);
    const roomItems = placedItems.filter(i => !i.role && RoomBoards.zoneIdAt(i.position.x, i.position.z) === rid);
    const roomLogs = this.roomLogs.get(rid) ?? [];
    const { isConnected, tasks, auditLog, brainResponses, dagNodes } = this.liveContext;

    const workingCount = allAgents.filter(a => a.status === 'working').length;
    const walkingCount = allAgents.filter(a => a.status === 'walking').length;
    const activeTasks = tasks.filter(t => t.status === 'running');
    const doneTasks = tasks.filter(t => t.status === 'completed');
    const totalCost = placedItems.reduce((sum, i) => sum + i.price, 0);
    const totalSeats = placedItems.reduce((sum, i) => sum + (i.seats || 0), 0);
    const onlineBadge = isConnected
      ? { text: 'LIVE GATEWAY', color: '#34d399' }
      : { text: 'OFFLINE MODE', color: '#f59e0b' };

    const agentRows = (list: PlacedItemMeta[]) =>
      list.slice(0, 4).map(a => ({
        text: `● ${(a.config?.name || a.name)} · ${a.role} (${(a.status || 'idle').toUpperCase()})`,
        color: statusColor(a.status),
      }));

    switch (rid) {
      case 'home_workspace':
        return {
          title: 'HOME WORKSPACE',
          subtitle: 'CEO Executive Overview & Personal Metrics',
          accent: '#E8A15D',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'TEAM', value: `${allAgents.length}`, color: '#f8fafc' },
            { label: 'WORKING', value: `${workingCount}`, color: workingCount > 0 ? '#34d399' : '#94a3b8' },
            { label: 'SEATS', value: `${totalSeats}`, color: '#E8A15D' },
            { label: 'ASSET VAL', value: `$${Math.round(totalCost / 1000)}k`, color: '#cbd5e1' },
          ],
          rows: tasks.length > 0
            ? tasks.slice(0, 4).map(t => ({
              text: `[${t.status.toUpperCase()}] ${t.prompt}`,
              color: t.status === 'running' ? '#34d399' : '#cbd5e1',
            }))
            : [
              { text: 'CEO Residence: Marcus Vance · Ready', color: '#E8A15D' },
              { text: `Workforce: ${allAgents.length - walkingCount} seated · ${walkingCount} en route`, color: '#cbd5e1' },
              { text: isConnected ? 'Gateway link healthy — awaiting task prompt' : 'Gateway disconnected — local simulation mode', color: isConnected ? '#34d399' : '#fbbf24' },
            ],
          footerLines: auditLog.slice(0, 2).map(a => `[${a.time}] ${a.text}`),
        };

      case 'brain_chamber':
        return {
          title: 'CEO BRAIN CORE',
          subtitle: 'Cognitive Engine & Neural Telemetry',
          accent: '#C494FF',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'DAG NODES', value: `${dagNodes.length}`, color: '#C494FF' },
            { label: 'RUNNING', value: `${activeTasks.length}`, color: '#34d399' },
            { label: 'DONE', value: `${doneTasks.length}`, color: '#60a5fa' },
          ],
          rows: brainResponses.length > 0
            ? brainResponses.slice(0, 4).map(r => ({ text: r, color: '#e9d5ff' }))
            : [{ text: isConnected ? 'Neural core ready — no active decomposition' : 'No live neural stream (Gateway Offline)', color: isConnected ? '#cbd5e1' : '#fbbf24' }],
          footerLines: roomLogs.slice(-2),
          dagSteps: dagNodes,
        };

      case 'showcase':
        return {
          title: 'WORKSPACE SHOWCASE',
          subtitle: 'Active Projects & Deployment Previews',
          accent: '#49D8EC',
          statusBadge: tasks.length > 0 ? { text: `${activeTasks.length} ACTIVE`, color: '#38bdf8' } : { text: 'PORTFOLIO READY', color: '#49D8EC' },
          kpis: [
            { label: 'PROJECTS', value: `${tasks.length}`, color: '#49D8EC' },
            { label: 'SHIPPED', value: `${doneTasks.length}`, color: '#34d399' },
            { label: 'ROOMS', value: `${ROOM_ZONES.length}`, color: '#f8fafc' },
          ],
          rows: tasks.length > 0
            ? tasks.slice(0, 4).map(t => ({
              text: `◆ ${t.prompt} [${t.status.toUpperCase()}]`,
              color: t.status === 'completed' ? '#34d399' : '#38bdf8',
            }))
            : [
              { text: '◆ AtelierOS Hybrid 2D / 3D Simulation Engine', color: '#49D8EC' },
              { text: '◆ Multi-Agent Task Orchestration & Live Telemetry', color: '#cbd5e1' },
              { text: `◆ ${allAgents.length} AI Roles Deployed Across ${ROOM_ZONES.length} Rooms`, color: '#94a3b8' },
            ],
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : ['Use Dispatch Task to preview live project builds'],
          dagSteps: dagNodes,
        };

      case 'agent_space':
        return {
          title: 'AGENT SPACE',
          subtitle: 'Engineering Roster & Desk Telemetry',
          accent: '#7FD6A0',
          statusBadge: { text: `${roomAgents.length} ON FLOOR`, color: '#7FD6A0' },
          kpis: [
            { label: 'AGENTS', value: `${roomAgents.length}`, color: '#7FD6A0' },
            { label: 'STATIONS', value: `${countTypes(roomItems, ['workstation_set', 'workstation_l_shape'])}`, color: '#cbd5e1' },
            { label: 'WORKING', value: `${roomAgents.filter(a => a.status === 'working').length}`, color: '#34d399' },
          ],
          rows: roomAgents.length > 0 ? agentRows(roomAgents) : [{ text: 'Stations ready for Engineering / Design hires', color: '#94a3b8' }],
          footerLines: roomLogs.slice(-2),
        };

      case 'command_hub':
        return {
          title: 'COMMAND HUB',
          subtitle: 'Task Dispatch & Operational Control',
          accent: '#49D8EC',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'RUNNING', value: `${activeTasks.length}`, color: '#34d399' },
            { label: 'DONE', value: `${doneTasks.length}`, color: '#60a5fa' },
            { label: 'NODES', value: `${dagNodes.length}`, color: '#f59e0b' },
          ],
          rows: dagNodes.length > 0
            ? dagNodes.slice(0, 4).map(d => ({ text: `▶ ${d.role}: ${d.status.toUpperCase()}`, color: statusColor(d.status) }))
            : tasks.length > 0
              ? tasks.slice(0, 4).map(t => ({ text: `▶ ${t.prompt}`, color: '#cbd5e1' }))
              : [{ text: 'Dispatch queue clear · awaiting CEO command', color: '#94a3b8' }],
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : auditLog.slice(0, 2).map(a => a.text),
          dagSteps: dagNodes,
        };

      case 'office_floor':
        return {
          title: 'OFFICE FLOOR',
          subtitle: 'Team Activity & Operations Watch',
          accent: '#A8C97F',
          statusBadge: { text: `${roomAgents.length} ACTIVE`, color: '#A8C97F' },
          kpis: [
            { label: 'FLOOR TEAM', value: `${roomAgents.length}`, color: '#A8C97F' },
            { label: 'DESKS', value: `${countTypes(roomItems, ['workstation_set', 'workstation_l_shape'])}`, color: '#cbd5e1' },
            { label: 'IN TRANSIT', value: `${walkingCount}`, color: '#38bdf8' },
          ],
          rows: roomAgents.length > 0
            ? agentRows(roomAgents)
            : agentRows(allAgents),
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : auditLog.slice(0, 2).map(a => a.text),
        };

      case 'knowledge_hub': {
        const shelves = countTypes(roomItems, ['bookshelf_large', 'bookshelf_wall']);
        const servers = countTypes(roomItems, ['archive_server']);
        if (boardIndex % 2 === 1) {
          return {
            title: 'MEMORY & RESEARCH FEED',
            subtitle: 'Indexed Documentation & Insights',
            accent: '#9FBEE8',
            statusBadge: { text: `${brainResponses.length} INSIGHTS`, color: '#9FBEE8' },
            kpis: [
              { label: 'SHELVES', value: `${shelves}`, color: '#9FBEE8' },
              { label: 'ARCHIVES', value: `${servers}`, color: '#cbd5e1' },
            ],
            rows: brainResponses.length > 0
              ? brainResponses.slice(0, 4).map(r => ({ text: r, color: '#dbeafe' }))
              : [
                { text: 'DOC: AtelierOS Architecture & Coordinate Map', color: '#9FBEE8' },
                { text: 'DOC: Hybrid 2D/3D Agent Simulation Protocol', color: '#cbd5e1' },
                { text: 'DOC: Safety Gates & Escalation Runbook', color: '#94a3b8' },
              ],
            footerLines: roomLogs.slice(-2),
          };
        }
        return {
          title: 'KNOWLEDGE HUB',
          subtitle: 'Documents, Archives & Research Team',
          accent: '#9FBEE8',
          statusBadge: { text: `${shelves} ARCHIVE UNITS`, color: '#9FBEE8' },
          kpis: [
            { label: 'BOOKS', value: `${shelves}`, color: '#9FBEE8' },
            { label: 'SERVERS', value: `${servers}`, color: '#cbd5e1' },
            { label: 'FELLOWS', value: `${roomAgents.length}`, color: '#7FD6A0' },
          ],
          rows: roomAgents.length > 0
            ? [...agentRows(roomAgents), { text: `Index: ${shelves} shelves · ${servers} memory nodes active`, color: '#9FBEE8' }]
            : [{ text: `Memory library online (${shelves} bookshelves, ${servers} servers)`, color: '#cbd5e1' }],
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : ['Ready for knowledge retrieval & citations'],
        };
      }

      case 'meeting_room': {
        const waitingHere = allAgents.filter(a => a.status === 'waiting');
        const attendees = waitingHere.length > 0 ? waitingHere : roomAgents;
        if (boardIndex % 2 === 1) {
          return {
            title: 'MEETING MINUTES & DECISIONS',
            subtitle: 'Strategy Alignment Log',
            accent: '#E8C36A',
            statusBadge: { text: `${waitingHere.length} IN SESSION`, color: '#E8C36A' },
            kpis: [
              { label: 'ATTENDING', value: `${attendees.length}`, color: '#E8C36A' },
              { label: 'LOGGED', value: `${auditLog.length}`, color: '#cbd5e1' },
            ],
            rows: auditLog.length > 0
              ? auditLog.slice(0, 4).map(e => ({ text: `[${e.time}] ${e.text}`, color: '#fde68a' }))
              : [
                { text: '1. Review 3D restoration & hybrid sync health', color: '#fde68a' },
                { text: '2. Align workstation capacity & role hiring plan', color: '#cbd5e1' },
                { text: '3. Dispatch next engineering sprint objective', color: '#94a3b8' },
              ],
            footerLines: roomLogs.slice(-2),
          };
        }
        return {
          title: 'MEETING ROOM',
          subtitle: 'Strategy, Planning & Agenda',
          accent: '#E8C36A',
          statusBadge: waitingHere.length > 0 ? { text: 'MEETING ACTIVE', color: '#34d399' } : { text: 'STANDBY', color: '#E8C36A' },
          kpis: [
            { label: 'OPEN TASKS', value: `${activeTasks.length}`, color: '#34d399' },
            { label: 'ATTENDING', value: `${attendees.length}`, color: '#E8C36A' },
            { label: 'TABLES', value: `${countTypes(roomItems, ['conference_table'])}`, color: '#cbd5e1' },
          ],
          rows: tasks.length > 0
            ? tasks.slice(0, 4).map((t, i) => ({ text: `AGENDA #${i + 1}: ${t.prompt}`, color: '#fde68a' }))
            : [
              { text: 'AGENDA #1: Sprint Architecture Review', color: '#fde68a' },
              { text: 'AGENDA #2: Agent Utilization & Capacity Check', color: '#cbd5e1' },
              { text: `Use "Call Team Meeting" to convene all ${allAgents.length} agents`, color: '#94a3b8' },
            ],
          footerLines: attendees.length > 0 ? [`Convened: ${attendees.map(a => a.config?.name || a.name).join(', ')}`] : [],
        };
      }

      case 'ai_club': {
        const lounges = countTypes(roomItems, ['lounge_sofa', 'lounge_chair']);
        if (boardIndex % 2 === 1) {
          return {
            title: 'AI CLUB · MEDIA & PROMPTS',
            subtitle: 'Lounge Feed & Team Highlights',
            accent: '#C494FF',
            statusBadge: { text: 'LOUNGE OPEN', color: '#C494FF' },
            kpis: [
              { label: 'SEATING', value: `${lounges}`, color: '#C494FF' },
              { label: 'CELEBRATING', value: `${allAgents.filter(a => a.status === 'celebrate').length}`, color: '#38bdf8' },
            ],
            rows: auditLog.length > 0
              ? auditLog.slice(0, 4).map(a => ({ text: `★ ${a.text}`, color: '#e9d5ff' }))
              : [
                { text: '★ Team milestone celebrations appear here', color: '#e9d5ff' },
                { text: '★ Coffee & brainstorm corner active all day', color: '#cbd5e1' },
                { text: `★ ${allAgents.length} members registered in Atelier HQ`, color: '#94a3b8' },
              ],
            footerLines: roomLogs.slice(-2),
          };
        }
        return {
          title: 'AI CLUB LOUNGE',
          subtitle: 'Social Space, Breaks & Team Pulse',
          accent: '#C494FF',
          statusBadge: { text: `${allAgents.filter(a => a.status === 'idle').length} AT REST`, color: '#C494FF' },
          kpis: [
            { label: 'LOUNGE', value: `${lounges}`, color: '#C494FF' },
            { label: 'VISITORS', value: `${roomAgents.length}`, color: '#7FD6A0' },
            { label: 'IDLE', value: `${allAgents.filter(a => a.status === 'idle').length}`, color: '#cbd5e1' },
          ],
          rows: roomAgents.length > 0
            ? agentRows(roomAgents)
            : [
              { text: 'Lounge Status: Open for team coffee & social breaks', color: '#e9d5ff' },
              { text: `Team Pulse: ${workingCount} focused · ${allAgents.length - workingCount} available`, color: '#cbd5e1' },
            ],
          footerLines: roomLogs.slice(-2),
        };
      }

      case 'reception':
      default: {
        const arrivals = allAgents.filter(a => a.status === 'walking');
        const receptionStaff = roomAgents.length > 0
          ? roomAgents
          : allAgents.filter(a => a.role === 'Receptionist');
        return {
          title: banner?.text || 'ATELIER HQ RECEPTION',
          subtitle: 'Welcome Desk & Visitor Directory',
          accent: '#E8A15D',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'STAFF', value: `${allAgents.length}`, color: '#E8A15D' },
            { label: 'ARRIVING', value: `${arrivals.length}`, color: '#38bdf8' },
            { label: 'ROOMS', value: `${ROOM_ZONES.length}`, color: '#cbd5e1' },
          ],
          rows: [
            ...(receptionStaff.length > 0
              ? receptionStaff.map(a => ({ text: `HOST: ${a.config?.name || a.name} (${(a.status || 'idle').toUpperCase()})`, color: '#34d399' }))
              : [{ text: 'Front Desk Check-In Active', color: '#E8A15D' }]),
            ...(arrivals.length > 0
              ? arrivals.slice(0, 3).map(a => ({ text: `→ Arriving: ${a.config?.name || a.name}`, color: '#38bdf8' }))
              : [{ text: `All ${allAgents.length} company personnel checked in`, color: '#cbd5e1' }]),
          ],
          footerLines: auditLog.slice(0, 2).map(a => `[${a.time}] ${a.text}`),
        };
      }
    }
  }

  private drawBoard(
    group: THREE.Object3D,
    targetScreenType: 'room_board' | 'dag',
    model: RoomDisplayModel,
  ): void {
    const signature = JSON.stringify(model);

    group.traverse(c => {
      if (!(c instanceof THREE.Mesh)) return;
      if (!c.userData.isScreen || c.userData.screenType !== targetScreenType) return;

      if (!c.userData.screenData) {
        const bundle = targetScreenType === 'dag'
          ? this.screenManager.createProjectorTexture()
          : this.screenManager.createScreenTexture();
        if (targetScreenType === 'dag') {
          const mat = c.material as THREE.MeshBasicMaterial;
          mat.map = bundle.texture;
          mat.color.setHex(0xffffff); // ensure neutral white multiplier so canvas colors render cleanly
          mat.transparent = false;
          mat.needsUpdate = true;
        } else {
          const mat = c.material as THREE.MeshStandardMaterial;
          mat.map = bundle.texture;
          mat.emissiveMap = bundle.texture;
          mat.color.setHex(0xffffff);
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity = 0.75;
          mat.roughness = 0.25;
          mat.needsUpdate = true;
        }
        c.userData.screenData = bundle;
      }

      if (c.userData.lastBoardSig === signature) return;
      c.userData.lastBoardSig = signature;

      const { canvas, ctx, texture } = c.userData.screenData as {
        canvas: HTMLCanvasElement;
        ctx: CanvasRenderingContext2D;
        texture: THREE.CanvasTexture;
      };
      const scale = canvas.width / 512;

      ctx.save();
      ctx.scale(scale, scale);

      // Dark glass background matching AtelierOS tokens
      ctx.fillStyle = '#0e1118';
      ctx.fillRect(0, 0, 512, 256);

      ctx.strokeStyle = model.accent;
      ctx.globalAlpha = 0.48;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(7, 7, 498, 242, 10);
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Top accent strip
      ctx.fillStyle = model.accent;
      ctx.fillRect(16, 15, 4, 34);

      // Header + subtitle
      ctx.textAlign = 'left';
      ctx.font = 'bold 19px Archivo, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(model.title, 28, 32);

      ctx.font = '12px Manrope, sans-serif';
      ctx.fillStyle = model.accent;
      ctx.fillText(model.subtitle, 28, 49);

      // Status pill top-right
      ctx.font = 'bold 10px JetBrains Mono, monospace';
      const badgeW = Math.max(92, ctx.measureText(model.statusBadge.text).width + 18);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath();
      ctx.roundRect(494 - badgeW, 16, badgeW, 22, 6);
      ctx.fill();
      ctx.fillStyle = model.statusBadge.color;
      ctx.textAlign = 'center';
      ctx.fillText(model.statusBadge.text, 494 - badgeW / 2, 31);
      ctx.textAlign = 'left';

      // KPI row
      const kpiW = (472 - (model.kpis.length - 1) * 8) / Math.max(1, model.kpis.length);
      model.kpis.forEach((k, i) => {
        const kx = 20 + i * (kpiW + 8);
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.roundRect(kx, 60, kpiW, 34, 6);
        ctx.fill();
        ctx.font = '9px JetBrains Mono, monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(k.label, kx + 8, 72);
        ctx.font = 'bold 13px JetBrains Mono, monospace';
        ctx.fillStyle = k.color || '#f8fafc';
        ctx.fillText(k.value, kx + 8, 88);
      });

      // Content rows
      const maxRows = model.dagSteps && model.dagSteps.length > 0 ? 2 : 4;
      model.rows.slice(0, maxRows).forEach((row, i) => {
        ctx.font = '12px JetBrains Mono, monospace';
        ctx.fillStyle = row.color;
        ctx.fillText(row.text.substring(0, 56), 20, 116 + i * 20);
      });

      // Optional compact DAG progress bar on Command/Brain/Showcase projectors
      if (model.dagSteps && model.dagSteps.length > 0) {
        const yBar = 160;
        const n = Math.min(4, model.dagSteps.length);
        const bw = (472 - (n - 1) * 8) / n;
        model.dagSteps.slice(0, n).forEach((step, idx) => {
          const bx = 20 + idx * (bw + 8);
          ctx.fillStyle = step.status === 'completed' ? 'rgba(16,185,129,0.22)' : step.status === 'working' ? 'rgba(217,119,6,0.25)' : 'rgba(255,255,255,0.06)';
          ctx.beginPath();
          ctx.roundRect(bx, yBar, bw, 32, 6);
          ctx.fill();
          ctx.font = 'bold 10px JetBrains Mono, monospace';
          ctx.fillStyle = '#f8fafc';
          ctx.fillText((step.role || 'Node').substring(0, 12), bx + 8, yBar + 14);
          ctx.font = '9px JetBrains Mono, monospace';
          ctx.fillStyle = statusColor(step.status);
          ctx.fillText(step.status.toUpperCase(), bx + 8, yBar + 26);
        });
      }

      // Footer bar
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(20, 206, 472, 1);
      ctx.font = '11px JetBrains Mono, monospace';
      ctx.fillStyle = '#7dd3fc';
      const foot = model.footerLines.slice(0, 2);
      if (foot.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.fillText(`● AtelierOS ${model.title} Telemetry Active`, 20, 226);
      } else {
        foot.forEach((line, i) => ctx.fillText(`> ${line.substring(0, 54)}`, 20, 224 + i * 16));
      }

      ctx.restore();
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
    });
  }
}
```

#### `client/atelier-planner/src/features/canvas/engine/Navigation.ts` (`L1-L96` of `96`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `ec4612c8a0e92473c092109b094c24c986eda728a4ff41b2057ffdb89271c168` · **LF SHA-256:** `f9b34c3a58ed92d11c3cae8e007ae445e8d4b01a4987edfb367b5d226d084361`

```ts
import * as THREE from 'three';
import { WORLD } from '../architecture/SpatialConfig';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import type { AgentNavStatus } from '../../simulation/types';

export const WAYPOINTS: Record<string, THREE.Vector3> = {
  reception_gate: new THREE.Vector3(21.4, WORLD.floorY, 0.0),
  reception: new THREE.Vector3(19.8, WORLD.floorY, 0.0),
  meeting_table: new THREE.Vector3(14.5, WORLD.floorY, 0.0),
  command_hub: new THREE.Vector3(6.0, WORLD.floorY, -0.3),
  brain_core: new THREE.Vector3(-8.8, WORLD.floorY + 0.73, -0.3),
  ceo_center: new THREE.Vector3(-8.8, WORLD.floorY + 0.73, -0.3),
  knowledge_center: new THREE.Vector3(6.2, WORLD.floorY, 11.4),
  ai_club: new THREE.Vector3(14.0, WORLD.floorY, -11.4),
  agent_space: new THREE.Vector3(-6.2, WORLD.floorY, 12.0),
  office_floor: new THREE.Vector3(-6.2, WORLD.floorY, -12.2),
  home_workspace: new THREE.Vector3(-12.5, WORLD.floorY, 11.4),
  showcase: new THREE.Vector3(-12.5, WORLD.floorY, -12.0),
  pond_bridge: new THREE.Vector3(28.0, 0, -6.5),
};

export interface RouteQueryResult {
  points: THREE.Vector3[];
  reachable: boolean;
  status: AgentNavStatus;
  doorIds: string[];
  blockedByDoorId?: string;
}

/**
 * 3D Room-to-Room & Coordinate Navigation Adapter backed by UnifiedNavGrid
 * (real GLB wall geometry, carved & physical doorway openings, dynamic furniture
 * footprints, outdoor terrain/pond obstacles, and door state recovery).
 */
export const Navigation = {
  /**
   * Compute collision-free waypoints from `start` to `end` in 3D world space.
   * Always routes through open architectural doorways and around furniture.
   */
  findCoordinatePath(
    start: THREE.Vector3,
    end: THREE.Vector3,
    opts?: { ignoreObstacleIds?: Set<string>; agentId?: string },
  ): THREE.Vector3[] {
    const res = unifiedNav3D.findPath(
      { x: start.x, z: start.z },
      { x: end.x, z: end.z },
      opts,
    );
    if (!res.reachable) {
      return [];
    }
    return res.waypoints.map((w) => new THREE.Vector3(w.x, end.y ?? WORLD.floorY, w.z));
  },

  /**
   * Rich route query returning nav status (`navigating` | `paused_door` | `blocked`)
   * and ordered doors along the path so agents open them automatically upon arrival
   * at each doorway threshold (or block cleanly when `autoRequestOpenDoor` is false).
   */
  findRouteDetailed(
    start: THREE.Vector3,
    end: THREE.Vector3,
    opts?: { ignoreObstacleIds?: Set<string>; agentId?: string; autoRequestOpenDoor?: boolean },
  ): RouteQueryResult {
    const res = unifiedNav3D.findPath(
      { x: start.x, z: start.z },
      { x: end.x, z: end.z },
      {
        ignoreObstacleIds: opts?.ignoreObstacleIds,
        agentId: opts?.agentId,
        allowAutoOpenDoors: opts?.autoRequestOpenDoor ?? false,
      },
    );
    return {
      points: res.waypoints.map((w) => new THREE.Vector3(w.x, end.y ?? WORLD.floorY, w.z)),
      reachable: res.reachable,
      status: res.status,
      doorIds: res.doorIds,
      blockedByDoorId: res.blockedByDoorId,
    };
  },

  isWalkable(x: number, z: number, ignoreObstacleIds?: Set<string>, pad?: number): boolean {
    return unifiedNav3D.isPointWalkable(x, z, { ignoreObstacleIds, pad });
  },

  findNearestWalkable(x: number, z: number, ignoreObstacleIds?: Set<string>): THREE.Vector3 {
    const p = unifiedNav3D.findNearestWalkable(x, z, { ignoreObstacleIds });
    return new THREE.Vector3(p.x, WORLD.floorY, p.z);
  },

  hasLineOfSight(a: THREE.Vector3, b: THREE.Vector3, ignoreObstacleIds?: Set<string>): boolean {
    return unifiedNav3D.hasLineOfSight({ x: a.x, z: a.z }, { x: b.x, z: b.z }, false, ignoreObstacleIds);
  },
};
```

#### `client/atelier-planner/src/features/simulation/doorGraph.ts` (`L1-L152` of `988`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Selective complete extraction (L1-L152 of 988) · Zone bounds, waypoints, ROOM_ARCHITECTURE_3D, DoorSpec types (omits L153-L710 static AUTHORITATIVE_DOORS array literal — 558 lines of door geometry specs)
- **On-Disk SHA-256:** `bf00023d11dbe65ce98fade5c4c5d02f9de992e86bff0c771ec88ef0541b9929` · **LF SHA-256:** `de6f8b5001ca08bfbac41be58da6ab5be479ffa5812f8b5cf2b11ea66bf5e77b`

```ts
import type {
  BoxXZ,
  DoorMotionState,
  DoorRuntimeState,
  DoorSpec,
  RoomArchitectureSpec,
  RoomId,
  Vec2XZ,
  ZoneId,
} from './types';

/**
 * Real physical architectural room & hallway zones inside agent-build-v1.glb
 * (measured directly from chest-height cross-sections of the scaled GLB).
 */
export const ZONE_BOUNDS_3D: Record<ZoneId, BoxXZ> = {
  // West Wing (North: Showcase + Office Floor; South: Home Workspace + Agent Space)
  showcase: { minX: -16.2, maxX: -9.8, minZ: -16.0, maxZ: -7.5 },
  office_floor: { minX: -9.8, maxX: -3.1, minZ: -16.0, maxZ: -7.5 },
  home_workspace: { minX: -16.2, maxX: -9.8, minZ: 6.7, maxZ: 15.8 },
  agent_space: { minX: -9.8, maxX: -3.1, minZ: 6.7, maxZ: 15.8 },

  // West Center Rotunda (Raised dais +0.73m)
  brain_chamber: { minX: -16.2, maxX: -3.2, minZ: -5.8, maxZ: 5.2 },

  // Central N-S Corridor Spine running full building height between X=-2.7 and X=+1.35
  corridor_spine: { minX: -2.7, maxX: 1.35, minZ: -16.2, maxZ: 16.0 },
  corridor_west: { minX: -2.7, maxX: -0.6, minZ: -16.2, maxZ: 16.0 },
  corridor_east: { minX: -0.6, maxX: 1.35, minZ: -16.2, maxZ: 16.0 },

  // East Hallways connecting spine to outer wing rooms & flat Reception foyer
  hall_north_east: { minX: 1.35, maxX: 20.4, minZ: -6.9, maxZ: -4.8 },
  hall_south_east: { minX: 1.35, maxX: 20.4, minZ: 4.3, maxZ: 6.1 },

  // East Wings (North: AI Club; Center: Command Hub -> Meeting Room -> Reception; South: Knowledge Hub)
  ai_club: { minX: 1.7, maxX: 20.2, minZ: -16.2, maxZ: -7.4 },
  command_hub: { minX: 1.7, maxX: 10.35, minZ: -4.6, maxZ: 3.7 },
  meeting_room: { minX: 10.65, maxX: 16.2, minZ: -4.6, maxZ: 3.7 },
  reception: { minX: 16.3, maxX: 21.8, minZ: -4.8, maxZ: 4.8 },
  knowledge_hub: { minX: 1.7, maxX: 20.2, minZ: 6.5, maxZ: 15.8 },

  exterior_plaza: { minX: 21.8, maxX: 36.0, minZ: -20.0, maxZ: 20.0 },
};

export const ROOM_WAYPOINTS_3D: Record<ZoneId, Vec2XZ> = {
  home_workspace: { x: -12.8, z: 11.4 },
  agent_space: { x: -6.2, z: 11.4 },
  showcase: { x: -12.8, z: -11.8 },
  office_floor: { x: -6.2, z: -12.2 },
  brain_chamber: { x: -11.1, z: -0.3 },
  command_hub: { x: 5.8, z: -0.3 },
  meeting_room: { x: 14.6, z: 0.0 },
  reception: { x: 20.2, z: 0.0 },
  ai_club: { x: 9.0, z: -11.4 },
  knowledge_hub: { x: 9.0, z: 11.4 },
  corridor_spine: { x: -0.8, z: 0.0 },
  corridor_west: { x: -1.3, z: 0.0 },
  corridor_east: { x: 0.2, z: 0.0 },
  hall_north_east: { x: 8.0, z: -5.85 },
  hall_south_east: { x: 8.0, z: 5.2 },
  exterior_plaza: { x: 23.2, z: 0.0 },
};

/**
 * Centralized single source of truth enforcing:
 *   1 enclosed architectural room/bay = 1 physical 3D entrance door.
 * Wing pairs (`showcase`/`office_floor` and `home_workspace`/`agent_space`)
 * occupy continuous open wings without dividing walls in agent-build-v1.glb
 * and share one spine entrance door.
 */
export const ROOM_ARCHITECTURE_3D: Record<RoomId, RoomArchitectureSpec> = {
  brain_chamber: {
    roomId: 'brain_chamber',
    boundaries: ZONE_BOUNDS_3D.brain_chamber,
    entranceDoorId: 'door_ch_brain',
    wallSide: 'right',
  },
  office_floor: {
    roomId: 'office_floor',
    wingGroup: 'nw_wing',
    boundaries: ZONE_BOUNDS_3D.office_floor,
    entranceDoorId: 'door_corr_e_office',
    wallSide: 'right',
  },
  showcase: {
    roomId: 'showcase',
    wingGroup: 'nw_wing',
    boundaries: ZONE_BOUNDS_3D.showcase,
    entranceDoorId: 'door_sc_office',
    wallSide: 'right',
  },
  agent_space: {
    roomId: 'agent_space',
    wingGroup: 'sw_wing',
    boundaries: ZONE_BOUNDS_3D.agent_space,
    entranceDoorId: 'door_corr_w_agent',
    wallSide: 'right',
  },
  home_workspace: {
    roomId: 'home_workspace',
    wingGroup: 'sw_wing',
    boundaries: ZONE_BOUNDS_3D.home_workspace,
    entranceDoorId: 'door_hw_agent',
    wallSide: 'right',
  },
  command_hub: {
    roomId: 'command_hub',
    boundaries: ZONE_BOUNDS_3D.command_hub,
    entranceDoorId: 'door_corr_w_command',
    wallSide: 'left',
  },
  meeting_room: {
    roomId: 'meeting_room',
    boundaries: ZONE_BOUNDS_3D.meeting_room,
    entranceDoorId: 'door_corr_w_meeting',
    wallSide: 'bottom',
  },
  reception: {
    roomId: 'reception',
    boundaries: ZONE_BOUNDS_3D.reception,
    entranceDoorId: 'door_rec_entrance',
    wallSide: 'right',
  },
  ai_club: {
    roomId: 'ai_club',
    boundaries: ZONE_BOUNDS_3D.ai_club,
    entranceDoorId: 'door_office_aiclub',
    wallSide: 'bottom',
  },
  knowledge_hub: {
    roomId: 'knowledge_hub',
    boundaries: ZONE_BOUNDS_3D.knowledge_hub,
    entranceDoorId: 'door_agent_know',
    wallSide: 'top',
  },
};

export function isPhysical3DDoor(door: DoorSpec): boolean {
  return (
    door.pos3D.mode === 'carved_door' ||
    door.pos3D.mode === 'glb_opening' ||
    door.pos3D.mode === 'glass_partition_door'
  );
}

/**
 * Authoritative door catalog maintaining full 2D DOOR_DEFS_2D ID compatibility
 * while enforcing strict 1-room = 1-door topology in 3D:
 *   - Exactly 7 physical 3D room doors (all starting CLOSED on boot)
 *   - Unobstructed open passages where corridors / wing sections flow continuously
 *   - Redundant/top-wall/curved-location carves explicitly marked `'removed'` in 3D
 */
```

#### `client/atelier-planner/src/features/simulation/doorGraph.ts` (`L711-L988` of `988`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Selective complete extraction (L711-L988 of 988) · SharedDoorRegistry, doorRegistry singleton, inferZone3D, inferRoomId3D (follows omitted L153-L710 AUTHORITATIVE_DOORS table)
- **On-Disk SHA-256:** `bf00023d11dbe65ce98fade5c4c5d02f9de992e86bff0c771ec88ef0541b9929` · **LF SHA-256:** `de6f8b5001ca08bfbac41be58da6ab5be479ffa5812f8b5cf2b11ea66bf5e77b`

```ts
export const PHYSICAL_3D_DOOR_IDS: ReadonlySet<string> = new Set(
  AUTHORITATIVE_DOORS.filter(isPhysical3DDoor).map((d) => d.id),
);

export type DoorStateListener = (doorId: string, isOpen: boolean) => void;

const DOOR_SWING_SPEED = 3.2; // openFraction/sec (~0.31s crisp swing)
const DOOR_AUTO_CLOSE_DELAY = 0.55; // seconds after last agent exits threshold

interface InternalDoorEntry {
  state: DoorMotionState;
  openFraction: number;
  userHoldOpen: boolean;
  activeAgents: Set<string>;
  closeTimer: number;
}

/**
 * Shared singleton synchronization & animation state machine for doors across 2D and 3D engines.
 * Every physical 3D room door boots strictly CLOSED (`state = 'CLOSED'`, `openFraction = 0`),
 * smoothly transitions CLOSED -> OPENING -> OPEN -> CLOSING on explicit user toggle or
 * multi-agent reference-counted doorway crossing, and blocks movement below clearance threshold.
 */
class SharedDoorRegistry {
  private entries = new Map<string, InternalDoorEntry>();
  private listeners = new Set<DoorStateListener>();

  constructor() {
    for (const d of AUTHORITATIVE_DOORS) {
      const startOpen = d.defaultOpen;
      this.entries.set(d.id, {
        state: startOpen ? 'OPEN' : 'CLOSED',
        openFraction: startOpen ? 1 : 0,
        userHoldOpen: false,
        activeAgents: new Set<string>(),
        closeTimer: 0,
      });
    }
  }

  getAll(): DoorSpec[] {
    return AUTHORITATIVE_DOORS.map((d) => ({
      ...d,
      open: this.isOpen(d.id),
    }));
  }

  getPhysical3D(): DoorSpec[] {
    return AUTHORITATIVE_DOORS.filter(isPhysical3DDoor).map((d) => ({
      ...d,
      open: this.isOpen(d.id),
    }));
  }

  get(doorId: string): DoorSpec | undefined {
    const base = AUTHORITATIVE_DOORS.find((d) => d.id === doorId);
    if (!base) return undefined;
    return { ...base, open: this.isOpen(doorId) };
  }

  getRuntimeState(doorId: string): DoorRuntimeState | undefined {
    const e = this.entries.get(doorId);
    if (!e) return undefined;
    return {
      doorId,
      state: e.state,
      open: e.state === 'OPEN' || e.state === 'OPENING',
      openFraction: e.openFraction,
      userHoldOpen: e.userHoldOpen,
      activeAgentCount: e.activeAgents.size,
    };
  }

  getAllRuntimeStates(): DoorRuntimeState[] {
    return AUTHORITATIVE_DOORS.filter(isPhysical3DDoor).map(
      (d) => this.getRuntimeState(d.id)!,
    );
  }

  isOpen(doorId: string): boolean {
    const e = this.entries.get(doorId);
    if (!e) return true;
    return e.state === 'OPEN' || e.state === 'OPENING';
  }

  isFullyClosed(doorId: string): boolean {
    const e = this.entries.get(doorId);
    if (!e) return false;
    return e.state === 'CLOSED' && e.openFraction <= 0.01;
  }

  hasPassableClearance(doorId: string): boolean {
    const base = AUTHORITATIVE_DOORS.find((d) => d.id === doorId);
    if (!base || !isPhysical3DDoor(base)) return true;
    const e = this.entries.get(doorId);
    if (!e) return true;
    return e.openFraction >= 0.72;
  }

  getOpenFraction(doorId: string): number {
    return this.entries.get(doorId)?.openFraction ?? 1;
  }

  /**
   * Explicitly open or close a door immediately or via smooth state machine.
   */
  setOpen(doorId: string, open: boolean, opts?: { instant?: boolean; userAction?: boolean }): boolean {
    const e = this.entries.get(doorId);
    if (!e) return false;
    const prevLogical = e.state === 'OPEN' || e.state === 'OPENING';
    if (opts?.userAction !== false) {
      e.userHoldOpen = open;
    }
    if (!open) {
      e.activeAgents.clear();
      e.closeTimer = 0;
    }
    if (opts?.instant) {
      e.state = open ? 'OPEN' : 'CLOSED';
      e.openFraction = open ? 1 : 0;
    } else {
      e.state = open ? (e.openFraction >= 0.99 ? 'OPEN' : 'OPENING') : (e.openFraction <= 0.01 ? 'CLOSED' : 'CLOSING');
    }
    if (prevLogical !== open) {
      for (const cb of this.listeners) cb(doorId, open);
      return true;
    }
    return false;
  }

  toggle(doorId: string): boolean {
    const next = !this.isOpen(doorId);
    this.setOpen(doorId, next, { userAction: true });
    return next;
  }

  /**
   * Called when an authorized agent approaches a closed or closing doorway.
   */
  requestAgentPass(doorId: string, agentId: string): void {
    const base = AUTHORITATIVE_DOORS.find((d) => d.id === doorId);
    const e = this.entries.get(doorId);
    if (!base || !e || !isPhysical3DDoor(base) || !base.autoOpenForAgents) return;
    e.activeAgents.add(agentId);
    e.closeTimer = 0;
    if (e.state === 'CLOSED' || e.state === 'CLOSING') {
      e.state = 'OPENING';
      for (const cb of this.listeners) cb(doorId, true);
    }
  }

  /**
   * Called once an agent has cleared the doorway threshold; starts auto-close delay
   * when no other agents are crossing and user hasn't pinned the door open.
   */
  releaseAgentPass(doorId: string, agentId: string): void {
    const e = this.entries.get(doorId);
    if (!e) return;
    if (!e.activeAgents.has(agentId)) return;
    e.activeAgents.delete(agentId);
    if (e.activeAgents.size === 0 && !e.userHoldOpen) {
      e.closeTimer = DOOR_AUTO_CLOSE_DELAY;
    }
  }

  /**
   * Clear all active agent doorway locks (used on scene reset or agent removal).
   */
  releaseAllForAgent(agentId: string): void {
    for (const [doorId, e] of this.entries.entries()) {
      if (e.activeAgents.has(agentId)) {
        this.releaseAgentPass(doorId, agentId);
      }
    }
  }

  /**
   * Advance smooth OPENING/CLOSING door transitions and auto-close countdowns.
   */
  step(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    for (const [doorId, e] of this.entries.entries()) {
      if (e.state === 'OPENING') {
        e.openFraction = Math.min(1, e.openFraction + safeDt * DOOR_SWING_SPEED);
        if (e.openFraction >= 1) {
          e.openFraction = 1;
          e.state = 'OPEN';
        }
      } else if (e.state === 'OPEN') {
        if (!e.userHoldOpen && e.activeAgents.size === 0 && e.closeTimer > 0) {
          e.closeTimer -= safeDt;
          if (e.closeTimer <= 0) {
            e.closeTimer = 0;
            e.state = 'CLOSING';
            for (const cb of this.listeners) cb(doorId, false);
          }
        }
      } else if (e.state === 'CLOSING') {
        e.openFraction = Math.max(0, e.openFraction - safeDt * DOOR_SWING_SPEED);
        if (e.openFraction <= 0) {
          e.openFraction = 0;
          e.state = 'CLOSED';
        }
      }
    }
  }

  resetDefaults(): void {
    for (const d of AUTHORITATIVE_DOORS) {
      const startOpen = d.defaultOpen;
      const e = this.entries.get(d.id);
      if (e) {
        e.state = startOpen ? 'OPEN' : 'CLOSED';
        e.openFraction = startOpen ? 1 : 0;
        e.userHoldOpen = false;
        e.activeAgents.clear();
        e.closeTimer = 0;
      }
    }
  }

  subscribe(cb: DoorStateListener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

export const doorRegistry = new SharedDoorRegistry();

/**
 * Infer a 3D zone ID strictly aligned to real GLB architecture walls.
 */
export function inferZone3D(x: number, z: number): ZoneId {
  const order: ZoneId[] = [
    'brain_chamber',
    'command_hub',
    'meeting_room',
    'reception',
    'ai_club',
    'knowledge_hub',
    'showcase',
    'office_floor',
    'home_workspace',
    'agent_space',
    'hall_north_east',
    'hall_south_east',
    'corridor_spine',
    'exterior_plaza',
  ];
  for (const id of order) {
    const b = ZONE_BOUNDS_3D[id];
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
      return id;
    }
  }
  return x > 21 ? 'exterior_plaza' : 'corridor_spine';
}

export function inferRoomId3D(x: number, z: number): RoomId {
  const zId = inferZone3D(x, z);
  if (
    zId === 'corridor_spine' ||
    zId === 'corridor_west' ||
    zId === 'corridor_east' ||
    zId === 'hall_north_east' ||
    zId === 'hall_south_east' ||
    zId === 'exterior_plaza'
  ) {
    if (x < -3 && z < -4) return 'office_floor';
    if (x < -3 && z > 4) return 'agent_space';
    if (x > 1 && z < -5) return 'ai_club';
    if (x > 1 && z > 5) return 'knowledge_hub';
    if (x > 16.25) return 'reception';
    if (x > 10.4) return 'meeting_room';
    return 'command_hub';
  }
  return zId;
}
```

#### `client/atelier-planner/src/features/simulation/ceoSync.ts` (`L1-L163` of `163`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file · Supporting 3D->2D CEO pose & room rotation mapper (+90 deg Y: +X_3D -> +Z_2D, -Z_3D -> +X_2D)
- **On-Disk SHA-256:** `8136fa54a7a0285dc1e7242f0bb2b58f46947f12607e5ba8053eee1f88b16d8d` · **LF SHA-256:** `4f56e9e12d3c3f49bc4ffd9a692a44ab4d25d4c81040b08a55f1d370b69338e6`

```ts
import { ROOM_ZONES_2D, CORRIDOR_ZONES_2D } from '../office2d/phaser/premium/planGeometry';
import { ZONE_BOUNDS_3D, inferRoomId3D, inferZone3D } from './doorGraph';
import type { RoomId, Vec2XZ, ZoneId } from './types';

export interface CeoExplorerSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  zoneId: ZoneId;
  roomId: RoomId | 'exterior';
  roomLabel: string;
  isFirstPerson: boolean;
  isSprinting: boolean;
  isMoving: boolean;
  pointerLocked: boolean;
  promptText: string | null;
  promptKind: 'door' | 'agent' | 'pet' | 'screen' | 'stairs' | null;
  interactionCount: number;
  pos2d: { x: number; z: number; yaw2d: number };
}

const ZONE_LABELS: Record<ZoneId, string> = {
  home_workspace: 'Home Workspace',
  brain_chamber: 'CEO Brain Core',
  showcase: 'Workspace Showcase',
  agent_space: 'Agent Space',
  command_hub: 'Command Hub',
  office_floor: 'Office Floor',
  knowledge_hub: 'Knowledge Hub',
  meeting_room: 'Meeting Room',
  ai_club: 'AI Club Lounge',
  reception: 'Reception',
  corridor_spine: 'Central Spine Corridor',
  corridor_west: 'West Spine Corridor',
  corridor_east: 'East Spine Corridor',
  hall_north_east: 'North-East Hallway',
  hall_south_east: 'South-East Hallway',
  exterior_plaza: 'Outdoor Campus',
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function getTarget2DRect(zoneId: ZoneId) {
  const roomRect = ROOM_ZONES_2D.find((r) => r.id === zoneId);
  if (roomRect) return roomRect;
  if (zoneId === 'corridor_west') return CORRIDOR_ZONES_2D[0];
  if (zoneId === 'corridor_east') return CORRIDOR_ZONES_2D[1];
  return null;
}

/**
 * Convert 3D Three.js character yaw (`0 = +Z`, `+PI/2 = +X`, `-PI/2 = -X`, `PI = -Z`)
 * and world `(x3, z3)` into synced 2D canvas `(x2, z2, yaw2d)` inside the matching
 * architectural room or exterior promenade.
 *
 * Notice the 2D canvas represents the building rotated +90 deg around Y relative to
 * the 3D GLB axes: +X_3D maps toward +Z_2D (Reception at bottom), while -Z_3D maps
 * toward +X_2D (Showcase / Office Floor / AI Club on East right).
 */
export function map3DTo2DCeoPose(
  x3: number,
  z3: number,
  yaw3: number,
): { x: number; z: number; yaw2d: number } {
  const forwardX3 = Math.sin(yaw3);
  const forwardZ3 = Math.cos(yaw3);
  const dir2X = -forwardZ3;
  const dir2Z = forwardX3;
  const yaw2d = Math.atan2(dir2Z, dir2X);

  // Exterior plaza / Compact Switchback Terrace / Campus grounds
  if (x3 >= 21.8 || Math.abs(z3) > 17.5 || x3 < -22.5) {
    if (x3 >= 21.8 && x3 <= 27.5 && z3 >= -4.5 && z3 <= 10.2) {
      // Compact Reception Switchback Terrace -> Reception South Courtyard promenade in 2D
      const x2 = THREE_CLAMP(-z3 * 0.9, -2.5, 2.5);
      const z2 = 21.4 + Math.min(4.5, (x3 - 21.8) * 0.78);
      return { x: x2, z: z2, yaw2d };
    }
    return {
      x: THREE_CLAMP(-z3 * 1.05, -35.0, 38.5),
      z: THREE_CLAMP(x3 * 0.65, -22.5, 26.8),
      yaw2d,
    };
  }

  const zoneId = inferZone3D(x3, z3);
  const b3 = ZONE_BOUNDS_3D[zoneId];
  const rect2 = getTarget2DRect(zoneId);
  if (b3 && rect2) {
    // 3D +X corresponds to 2D +Z; 3D -Z corresponds to 2D +X
    const uDepth = clamp01((x3 - b3.minX) / Math.max(0.1, b3.maxX - b3.minX));
    const vSide = clamp01((b3.maxZ - z3) / Math.max(0.1, b3.maxZ - b3.minZ));
    return {
      x: rect2.minX + vSide * (rect2.maxX - rect2.minX),
      z: rect2.minZ + uDepth * (rect2.maxZ - rect2.minZ),
      yaw2d,
    };
  }

  // Corridors / hallways fallback rotation
  return {
    x: THREE_CLAMP(-z3 * 0.92, -22.0, 24.0),
    z: THREE_CLAMP(x3 * 0.95, -20.0, 21.5),
    yaw2d,
  };
}

function THREE_CLAMP(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function describeCeoLocation3D(x: number, z: number): {
  zoneId: ZoneId;
  roomId: RoomId | 'exterior';
  roomLabel: string;
} {
  if (x > 27.2 || Math.abs(z) > 17.6 || x < -23.4) {
    if (Math.hypot(x - 31, z + 12.8) < 9.8) {
      return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Outdoor Campus · Koi Pond' };
    }
    if (x < -24.0 && Math.abs(z + 2.5) < 6.5) {
      return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Outdoor Campus · West Kiosk' };
    }
    return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Outdoor Campus' };
  }
  if (x >= 22.15 && z >= -2.35 && z <= 9.95) {
    return { zoneId: 'exterior_plaza', roomId: 'exterior', roomLabel: 'Reception Entrance Terrace' };
  }
  const zoneId = inferZone3D(x, z);
  const roomId = zoneId === 'exterior_plaza' ? 'exterior' : inferRoomId3D(x, z);
  return {
    zoneId,
    roomId,
    roomLabel: ZONE_LABELS[zoneId] ?? 'AtelierOS HQ',
  };
}

export function buildCeoSnapshot(params: {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  isFirstPerson: boolean;
  isSprinting: boolean;
  isMoving: boolean;
  pointerLocked: boolean;
  promptText: string | null;
  promptKind: CeoExplorerSnapshot['promptKind'];
  interactionCount: number;
}): CeoExplorerSnapshot {
  const loc = describeCeoLocation3D(params.x, params.z);
  const pos2d: Vec2XZ & { yaw2d: number } = map3DTo2DCeoPose(params.x, params.z, params.yaw);
  return {
    ...params,
    ...loc,
    pos2d: { x: pos2d.x, z: pos2d.z, yaw2d: pos2d.yaw2d },
  };
}
```

---

## 5. Application Integration Source Code

All 9 requested entry, React integration, TopBar chrome, persistence, gateway, quality-tier, and stylesheet modules.


#### `client/atelier-planner/src/main.tsx` (`L1-L37` of `37`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `375af64289de3292e543701569d5df13c6aa24a48217b07254218ada3f35be21` · **LF SHA-256:** `36e4c6ec27919c20029fb2deb580bb7fb0af5e650062a3c1d8a2f487d8f0d634`

```tsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/archivo/400.css';
import '@fontsource/archivo/500.css';
import '@fontsource/archivo/600.css';
import '@fontsource/archivo/700.css';
import '@fontsource/archivo/800.css';
import '@fontsource/archivo/900.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fortawesome/fontawesome-free/css/all.min.css';
import App from './app/App';
import { AppErrorBoundary } from './app/AppErrorBoundary';
import { bootstrapDesktopPersistence } from './platform/desktopBridge';
import './styles/index.css';

async function mountApplication(): Promise<void> {
  await bootstrapDesktopPersistence();
  const rootElement = document.getElementById('root');
  if (!rootElement) return;

  createRoot(rootElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>,
  );
}

void mountApplication();
```

#### `client/atelier-planner/src/app/App.tsx` (`L1-L1592` of `1592`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `3e2b46e51ee364f3d68ffd8886cc059a19237231aeaef56c75868e5d13562798` · **LF SHA-256:** `3e2b46e51ee364f3d68ffd8886cc059a19237231aeaef56c75868e5d13562798`

```tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import { ITEM_CATALOG } from '../features/furniture/catalog';
import { useAtelier } from '../features/workspace/hooks/useAtelier';
import { getGatewayConfig, setGatewayConfig, useGateway } from '../features/workspace/hooks/useGateway';
import type { GatewayMessage } from '../features/workspace/hooks/useGateway';
import type { Update } from '@tauri-apps/plugin-updater';
import {
  clearDesktopRecoveryNotice,
  createManualDatabaseBackup,
  flushDesktopPersistence,
  getDesktopRecoveryNotice,
  getDesktopRuntimeInfo,
  isTauriDesktop,
  revealDesktopWindow,
  setNativeDesktopFullscreen,
  type DesktopRuntimeInfo,
} from '../platform/desktopBridge';
import {
  checkForDesktopUpdate,
  classifyUpdaterError,
  formatUpdaterTimestamp,
  installDesktopUpdate,
  setDismissedUpdateVersion,
  type UpdateDownloadProgress,
  type UpdateLogEntry,
  type UpdateMetadata,
  type UpdaterStatus,
} from '../platform/updaterService';
import { useVoice } from '../features/workspace/hooks/useVoice';
import { useAgentSpeech } from '../features/workspace/hooks/useAgentSpeech';
import { routeVoiceCommand } from '../features/workspace/voice/voiceCommands';
import { TopBar } from '../features/workspace/components/TopBar';
import { LeftPanel } from '../features/workspace/components/LeftPanel';
import { RightPanel } from '../features/workspace/components/RightPanel';
import { AgentModal } from '../features/workspace/components/AgentModal';
import type { WorkstationChoice } from '../features/workspace/components/AgentModal';
import { DispatchModal } from '../features/workspace/components/DispatchModal';
import { RotationHud } from '../features/workspace/components/RotationHud';
import { CeoHudOverlay } from '../features/workspace/components/CeoHudOverlay';
import { PixelTransitionOverlay } from '../features/workspace/components/PixelTransitionOverlay';
import type { PixelTransitionTrigger } from '../features/workspace/components/PixelTransitionOverlay';
import { UpdatePromptCard } from '../features/workspace/components/UpdatePromptCard';
import { UpdatingScreen } from '../features/workspace/components/UpdatingScreen';
import { Office2DCanvas } from '../features/office2d';
import type {
  AgentRuntimeState2D,
  CameraCommand2D,
  HelperBotCapability,
  HelperBotSnapshot,
  SceneAction2D,
} from '../features/office2d';
import { BOUNDS } from '../features/canvas/architecture/SpatialConfig';
import type { RoomId } from '../features/canvas/architecture/SpatialConfig';
import {
  DAY_LENGTH_OPTIONS,
  DAY_PHASE_PRESETS,
  simulationTime,
  type SimulationTimeState,
} from '../features/simulation/SimulationTimeService';
import {
  loadSavedQualityTier,
  QUALITY_TIER_LIST,
  type QualityTier,
} from '../features/simulation/qualitySettings';
import {
  BRAIN_PRESET_LIST,
  loadSavedBrainPresetId,
  type BrainColorPresetId,
} from '../features/simulation/brainPresets';
import { isStaffEmployee, type AgentStatus, type AgentConfig, type PlacedItemMeta, type Task } from '../features/ai-agents/types';

const ROOM_AREA = 1800;
const MAX_CAPACITY = 100;
const BRAND_SWATCHES = ['#C75D3F', '#1F3A5F', '#6B8E4E', '#D49B3B', '#2A2826'];

const HELP_SHORTCUTS = [
  { keys: 'F', desc: 'Toggle 2D Full Screen Locked Frame' },
  { keys: 'R / 0', desc: 'Reset 2D Camera to Full Overview' },
  { keys: 'Scroll / Drag / WASD', desc: 'Zoom to pointer & pan inside locked bounds (2D)' },
  { keys: 'Click item + floor', desc: 'Place furniture/employee' },
  { keys: 'Drag item', desc: 'Move furniture/employee' },
  { keys: 'Q/E · R/Shift+R · Scroll', desc: 'Rotate ghost or selected item (Customize Mode)' },
  { keys: 'Delete / Backspace', desc: 'Remove selected item' },
  { keys: 'Ctrl+Z', desc: 'Undo last action' },
  { keys: 'Esc', desc: 'Cancel / close panels / exit Full Screen' },
];

interface DagStep {
  role: string;
  status: string;
}

function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const { engineRef, placedItems, selectedId, ghostDegrees, webglContextLost, engineError, sceneReady } = useAtelier(containerRef);
  const toastTimer = useRef<number | null>(null);
  const dagStepsRef = useRef<DagStep[]>([]);
  const [desktopInfo, setDesktopInfo] = useState<DesktopRuntimeInfo | null>(null);
  const [gatewayEnabled, setGatewayEnabled] = useState<boolean>(() => getGatewayConfig().enabled);

  const [view, setView] = useState<'office' | 'ceo' | 'command' | 'knowledge' | 'top'>('office');
  const [activeNavRoom, setActiveNavRoom] = useState<string>('overview');
  // Phase 14 — presentation mode: '3d' (engine) | '2d' (architectural renderer).
  // ViewMode NEVER touches app/engine state — it only swaps which renderer
  // displays the SAME live office. Nothing resets on switch, by construction.
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [fullscreen2d, setFullscreen2d] = useState(false);
  const enteredNativeFsRef = useRef(false);
  const [cameraCmd, setCameraCmd] = useState<CameraCommand2D | null>(null);
  const sendCameraCmd = useCallback((kind: CameraCommand2D['kind'], targetId?: string) => {
    setCameraCmd(prev => ({ kind, targetId, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);
  const toggleFullscreen2d = useCallback(() => {
    setFullscreen2d(prev => {
      const next = !prev;
      if (isTauriDesktop()) {
        enteredNativeFsRef.current = next;
        void setNativeDesktopFullscreen(next);
      } else if (next) {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen()
            .then(() => { enteredNativeFsRef.current = true; })
            .catch(() => { enteredNativeFsRef.current = false; });
        }
      } else {
        enteredNativeFsRef.current = false;
        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => { });
        }
      }
      return next;
    });
  }, []);
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && enteredNativeFsRef.current) {
        enteredNativeFsRef.current = false;
        setFullscreen2d(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const labelsVisibleRef = useRef(true);
  useEffect(() => {
    labelsVisibleRef.current = labelsVisible;
    engineRef.current?.setRoomLabelsVisible(labelsVisible);
  }, [labelsVisible, engineRef]);
  const [zonesVisible, setZonesVisible] = useState(false);
  const toggleZones = useCallback(() => setZonesVisible(prev => !prev), []);
  const toggleLabels = useCallback(() => {
    setLabelsVisible(prev => !prev);
  }, []);
  const [pixelTransition, setPixelTransition] = useState<PixelTransitionTrigger | null>(null);
  const pendingView3DRef = useRef<'office' | 'ceo' | 'command' | 'knowledge' | 'top'>('office');
  const [brandColor, setBrandColor] = useState('#C75D3F');
  const [brainPreset, setBrainPreset] = useState<BrainColorPresetId>(() => loadSavedBrainPresetId());
  const [qualityTier, setQualityTier] = useState<QualityTier>(() => loadSavedQualityTier());
  const [simTime, setSimTime] = useState<SimulationTimeState>(() => simulationTime.getState());
  useEffect(() => simulationTime.subscribe(setSimTime), []);
  const [fireActive, setFireActive] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hardwareGraphics, setHardwareGraphics] = useState<{ renderer: string; isSoftwareRenderer: boolean } | null>(null);
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isCustomizing, setIsCustomizing] = useState(false);
  // Phase 15 — VOICE COMMAND card mic state: 'idle' | 'listening' | 'processing' | 'speaking'
  const [voiceProcessing, setVoiceProcessing] = useState(false);

  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [hiringType, setHiringType] = useState<string | null>(null);
  const [availableWorkstations, setAvailableWorkstations] = useState<WorkstationChoice[]>([]);
  const [offboardTarget, setOffboardTarget] = useState<PlacedItemMeta | null>(null);
  const [auditLog, setAuditLog] = useState<Array<{ id: string; text: string; time: string }>>([]);
  const [agentRuntimeMap, setAgentRuntimeMap] = useState<Record<string, AgentRuntimeState2D>>({});
  const [helperBots, setHelperBots] = useState<HelperBotSnapshot[]>([]);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [sceneAction2D, setSceneAction2D] = useState<SceneAction2D | null>(null);

  const [dispatchModalOpen, setDispatchModalOpen] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [brainResponses, setBrainResponses] = useState<string[]>([]); // AI Brain Response card (img 4) — newest first, capped at 8

  const [approvalData, setApprovalData] = useState<{ taskId: string; command: string; subTaskId: string } | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdaterStatus>('idle');
  const [updateMetadata, setUpdateMetadata] = useState<UpdateMetadata | null>(null);
  const [showUpdatePrompt, setShowUpdatePrompt] = useState(false);
  const [updatingScreenActive, setUpdatingScreenActive] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress>({ downloadedBytes: 0, totalBytes: null, percent: 0 });
  const [updateLogs, setUpdateLogs] = useState<UpdateLogEntry[]>([]);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const updateHandleRef = useRef<Update | null>(null);
  const updateCheckingRef = useRef(false);
  const updateLogSeqRef = useRef(1);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 6000);
  }, []);

  const appendUpdateLog = useCallback((message: string, level: 'info' | 'success' | 'error' = 'info') => {
    const id = updateLogSeqRef.current++;
    setUpdateLogs((prev) => [...prev, { id, timestamp: formatUpdaterTimestamp(), message, level }]);
  }, []);

  const runUpdateCheck = useCallback(async (manual: boolean) => {
    if (!isTauriDesktop() || updateCheckingRef.current || updatingScreenActive) return;
    updateCheckingRef.current = true;
    setUpdateStatus('checking');
    try {
      const outcome = await checkForDesktopUpdate({ ignoreDismissed: manual });
      if (outcome.kind === 'available') {
        updateHandleRef.current = outcome.handle;
        setUpdateMetadata(outcome.metadata);
        setUpdateStatus('available');
        setShowUpdatePrompt(true);
      } else if (outcome.kind === 'dismissed') {
        updateHandleRef.current = outcome.handle;
        setUpdateMetadata(outcome.metadata);
        setUpdateStatus('available');
      } else if (outcome.kind === 'up-to-date') {
        updateHandleRef.current = null;
        setUpdateMetadata(null);
        setUpdateStatus('up-to-date');
        if (manual) {
          showToast(`AtelierOS v${desktopInfo?.appVersion ?? '1.1.0'} is up to date.`);
        }
      } else if (outcome.kind === 'error') {
        setUpdateStatus('idle');
        if (manual) showToast(outcome.message);
      } else {
        setUpdateStatus('idle');
      }
    } finally {
      updateCheckingRef.current = false;
    }
  }, [desktopInfo?.appVersion, showToast, updatingScreenActive]);

  const startInstallUpdate = useCallback(async () => {
    const handle = updateHandleRef.current;
    if (!handle) {
      showToast('Update package metadata expired; checking again...');
      await runUpdateCheck(true);
      return;
    }
    setDismissedUpdateVersion(null);
    setShowUpdatePrompt(false);
    setSettingsOpen(false);
    setUpdateError(null);
    setUpdateLogs([]);
    setUpdateProgress({ downloadedBytes: 0, totalBytes: null, percent: 0 });
    setUpdatingScreenActive(true);
    try {
      await installDesktopUpdate(handle, {
        onStatus: setUpdateStatus,
        onProgress: setUpdateProgress,
        onLog: appendUpdateLog,
        onBeforeInstall: async () => {
          await flushDesktopPersistence();
          return createManualDatabaseBackup(`pre-update-v${handle.version}`);
        },
      });
    } catch (err) {
      const classified = classifyUpdaterError(err);
      setUpdateStatus('error');
      setUpdateError(classified.message);
      appendUpdateLog(classified.message, 'error');
    }
  }, [appendUpdateLog, runUpdateCheck, showToast]);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    const initialTimer = window.setTimeout(() => {
      void runUpdateCheck(false);
    }, 4500);
    const intervalId = window.setInterval(() => {
      void runUpdateCheck(false);
    }, 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [runUpdateCheck]);

  useEffect(() => {
    const notice = getDesktopRecoveryNotice();
    if (notice) {
      queueMicrotask(() => showToast(notice.detail));
      clearDesktopRecoveryNotice();
    }
    if (isTauriDesktop()) {
      void getDesktopRuntimeInfo().then((info) => {
        if (info) setDesktopInfo(info);
      });
    }
  }, [showToast]);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    let cancelled = false;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        void revealDesktopWindow().then(() => {
          if (cancelled) return;
          engineRef.current?.resize();
          window.dispatchEvent(new Event('resize'));
        });
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [engineRef]);

  useEffect(() => {
    if (!settingsOpen && !sceneReady) return;
    const gfx = engineRef.current?.getHardwareGraphicsStatus() ?? null;
    if (gfx) {
      queueMicrotask(() => setHardwareGraphics(gfx));
    }
  }, [settingsOpen, sceneReady, engineRef]);

  const [ceoViewActive, setCeoViewActive] = useState(false);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const unsubView = engine.subscribeCeoViewChange((active) => setCeoViewActive(active));
    const unsubNotice = engine.subscribeCeoNotice((msg) => showToast(msg));
    return () => {
      unsubView();
      unsubNotice();
    };
  }, [engineRef, showToast, placedItems.length]);

  const handleToggleCeoView = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (viewMode === '2d') {
      setPixelTransition(null);
      setFullscreen2d(false);
      if (isTauriDesktop()) void setNativeDesktopFullscreen(false);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
      setViewMode('3d');
      engine.setRenderingPaused(false);
      engine.setRoomLabelsVisible(labelsVisibleRef.current);
      engine.enterCeoView();
      return;
    }
    engine.toggleCeoView();
  }, [engineRef, viewMode]);

  const handleExitCeoView = useCallback(() => {
    engineRef.current?.exitCeoView();
  }, [engineRef]);

  const handleGatewayMessage = useCallback((msg: GatewayMessage) => {
    if (msg.type === 'agent_status' && msg.agent_id && msg.status) {
      engineRef.current?.updateAgentStatus(msg.agent_id, msg.status as AgentStatus);
      if (msg.status === 'idle') {
        setTasks(prev => prev.map(t => t.id === msg.task_id ? { ...t, status: 'completed' } : t));
        showToast(`Task completed!`);
      }
    } else if (msg.type === 'terminal_log' && msg.agent_id && msg.log) {
      const agentId = msg.agent_id;
      const logMessage = msg.log;
      engineRef.current?.updateAgentLog(agentId, logMessage);
      setLogs(prev => {
        const currentLogs = prev[agentId] || [];
        return { ...prev, [agentId]: [...currentLogs, logMessage] };
      });
    } else if (msg.type === 'approval_required' && msg.command && msg.sub_task_id) {
      setApprovalData({ taskId: msg.task_id, command: msg.command, subTaskId: msg.sub_task_id });
      engineRef.current?.updateAgentStatus(msg.sub_task_id, 'waiting');
      const targetEmployee = placedItems.find(isStaffEmployee);
      if (targetEmployee) {
        engineRef.current?.updateAgentStatus(targetEmployee.id, 'waiting');
        engineRef.current?.updateAgentLog(targetEmployee.id, `REQ APPROVAL: ${msg.command}`);
      }
      showToast(`⚠️ Approval Required for destructive command!`);
    } else if (msg.type === 'cognitive_step') {
      const logMessage = `[${msg.role || 'CEO Brain'}] ${msg.message} (${msg.status})`;

      // Surface the step on the AI Brain Response card (newest first, cap 8)
      setBrainResponses(prev => [
        `[${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}] [${msg.role || 'CEO Brain'}] ${msg.message}`,
        ...prev,
      ].slice(0, 8));

      const newSteps = [...dagStepsRef.current];
      const existing = newSteps.findIndex(s => s.role === (msg.role || 'Decompose'));
      if (existing > -1) {
        newSteps[existing] = { ...newSteps[existing], status: msg.status || 'pending' };
      } else {
        newSteps.push({ role: msg.role || 'Decompose', status: msg.status || 'pending' });
      }
      dagStepsRef.current = newSteps;
      engineRef.current?.updateDAG(newSteps);

      const targetEmployee = placedItems.find(i => isStaffEmployee(i) && i.role?.toLowerCase() === msg.role?.toLowerCase());
      if (targetEmployee) {
        engineRef.current?.updateAgentLog(targetEmployee.id, logMessage);
        setLogs(prev => {
          const currentLogs = prev[targetEmployee.id] || [];
          return { ...prev, [targetEmployee.id]: [...currentLogs, logMessage] };
        });
        if (msg.status === 'working') {
          engineRef.current?.updateAgentStatus(targetEmployee.id, 'working');
        } else if (msg.status === 'completed') {
          engineRef.current?.updateAgentStatus(targetEmployee.id, 'celebrate');
          setTimeout(() => {
            engineRef.current?.updateAgentStatus(targetEmployee.id, 'idle');
          }, 2500);
        }
      } else {
        const fallbackEmployee = placedItems.find(isStaffEmployee);
        if (fallbackEmployee) {
          engineRef.current?.updateAgentLog(fallbackEmployee.id, logMessage);
        }
      }
      showToast(logMessage);
    } else if (msg.type === 'cognitive_complete') {
      setTasks(prev => prev.map(t => t.id === msg.task_id ? { ...t, status: 'completed' } : t));
      setTimeout(() => {
        dagStepsRef.current = [];
        engineRef.current?.updateDAG([]);
      }, 5000);
      showToast('DAG Execution Complete!');
    }
  }, [engineRef, showToast, placedItems]);

  // ── Gateway FIRST, so everything below can safely use sendMessage ──
  const { isConnected, sendMessage } = useGateway(handleGatewayMessage);

  // Phase 15B — agent speech (queue-based synthesis, global mute).
  const { speak, muted: speechMuted, setMuted: setSpeechMuted, speaking: agentSpeaking } = useAgentSpeech();

  const handleDispatch = useCallback((taskData: Omit<Task, 'id' | 'status' | 'createdAt'>) => {
    const newTask: Task = {
      ...taskData,
      id: Math.random().toString(36).slice(2, 11),
      status: 'running',
      createdAt: Date.now()
    };
    setTasks(prev => [...prev, newTask]);
    sendMessage({ type: 'dispatch', task_id: newTask.id, assignee_ids: newTask.assigneeIds, prompt: newTask.prompt });
    showToast(`Task dispatched to Python Engine!`);
  }, [sendMessage, showToast]);

  useEffect(() => {
    engineRef.current?.setLiveDisplayContext({
      isConnected,
      tasks,
      auditLog,
      brainResponses,
      dagNodes: dagStepsRef.current,
    });
  }, [engineRef, isConnected, tasks, auditLog, brainResponses, placedItems]);

  const handleTranscript = useCallback((text: string) => {
    showToast(`Heard: "${text}"`);
    const employees = placedItems.filter(isStaffEmployee);

    // Phase 15A — the router gets first refusal; only unhandled free speech
    // falls through to the legacy dispatch-to-first-employee path.
    setVoiceProcessing(true);
    window.setTimeout(() => setVoiceProcessing(false), 700);
    const handled = routeVoiceCommand(text, {
      employees,
      dispatch: (prompt, assigneeIds) => handleDispatch({ prompt, assigneeIds, priority: 'high' }),
      engine: engineRef.current,
      // Inline mirror of handleView's 3D branch (handleView is declared
      // below this callback — referencing it here would hit the TDZ).
      setView: (v) => {
        setViewMode('3d');
        engineRef.current?.setRenderingPaused(false);
        setView(v);
        engineRef.current?.setView(v);
      },
      speak,
      toast: showToast,
    });
    if (handled) return;

    if (employees.length > 0) {
      handleDispatch({ prompt: text, assigneeIds: [employees[0].id], priority: 'high' });
      showToast(`Task dispatched via voice!`);
    } else {
      showToast('Hire an employee first!');
    }
  }, [placedItems, handleDispatch, showToast, speak, engineRef]);

  const { isListening, startListening, stopListening, getAudioData } = useVoice(handleTranscript);
  const isListeningRef = useRef(isListening);
  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    const engine = engineRef.current;
    engine?.setVoiceAudioProvider(() => (isListeningRef.current ? getAudioData() : null));
    return () => engine?.setVoiceAudioProvider(null);
  }, [engineRef, getAudioData]);

  useEffect(() => {
    engineRef.current?.setBrainPreset(brainPreset);
  }, [engineRef, brainPreset]);

  const toggleListening = () => {
    if (isListening) stopListening();
    else startListening();
  };

  const handleApprove = () => {
    if (approvalData) {
      sendMessage({ type: 'approve_command', task_id: approvalData.taskId });
      showToast('Command Approved. Executing in Sandbox...');
      setApprovalData(null);
    }
  };

  const handleDeny = () => {
    if (approvalData) {
      sendMessage({ type: 'deny_command', task_id: approvalData.taskId });
      showToast('Command Denied by CEO.');
      setApprovalData(null);
    }
  };

  const seats = placedItems.reduce((s, i) => s + i.seats, 0);
  const total = placedItems.reduce((s, i) => s + i.price, 0);
  const employees = placedItems.filter(isStaffEmployee);
  // Phase 14.4 — live Brain state for the 2D rotunda core: active while any
  // task runs or a HITL approval pends. (DAG steps live in a ref, not state —
  // tasks/approvalData are the React-visible truth of "the Brain is busy".)
  const brainActive = tasks.some(t => t.status === 'running') || approvalData !== null;
  const errorCount = employees.filter(e => e.status === 'error').length;
  const systemHealth = isConnected ? Math.max(10, 100 - errorCount * 20) : null;

  const applyModeSwitch = useCallback((toMode: '2d' | '3d') => {
    if (toMode === '2d') {
      setViewMode('2d');
      engineRef.current?.setRenderingPaused(true); // sim keeps running; GPU skips the hidden canvas
      return;
    }
    setFullscreen2d(false);
    if (isTauriDesktop()) void setNativeDesktopFullscreen(false);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
    setViewMode('3d');
    engineRef.current?.setRenderingPaused(false);
    engineRef.current?.setRoomLabelsVisible(labelsVisibleRef.current);
    const v = pendingView3DRef.current;
    setView(v);
    engineRef.current?.setView(v);
  }, [engineRef]);

  const handleView = (
    v: 'office' | 'ceo' | 'command' | 'knowledge' | 'top' | '2d',
    origin?: { x: number; y: number },
  ) => {
    if (ceoViewActive) {
      engineRef.current?.exitCeoView();
    }
    const targetMode: '2d' | '3d' = v === '2d' ? '2d' : '3d';
    if (v !== '2d') pendingView3DRef.current = v;

    if (!pixelTransition && targetMode === viewMode) {
      if (v !== '2d') {
        setView(v);
        setActiveNavRoom(v === 'ceo' ? 'brain_chamber' : v === 'command' ? 'command_hub' : v === 'knowledge' ? 'knowledge_hub' : 'overview');
        engineRef.current?.setView(v);
      }
      return;
    }

    setPixelTransition(prev => ({
      id: (prev?.id ?? 0) + 1,
      toMode: targetMode,
      originX: origin?.x ?? Math.round(window.innerWidth * 0.65),
      originY: origin?.y ?? 30,
    }));
  };

  const handleSelectRoom2D = useCallback((roomId: string | 'overview') => {
    setActiveNavRoom(roomId);
    if (roomId === 'overview') sendCameraCmd('overview');
    else sendCameraCmd('room', roomId);
  }, [sendCameraCmd]);

  const handleFocusRoom3D = useCallback((roomId: string | 'overview') => {
    setActiveNavRoom(roomId);
    const engine = engineRef.current;
    if (!engine) return;
    if (roomId === 'overview') {
      setView('office');
      engine.setView('office');
    } else if (roomId === 'brain_chamber') {
      setView('ceo');
      engine.setView('ceo');
    } else {
      engine.focusRoom(roomId as RoomId);
    }
  }, [engineRef]);

  /** 2D selection routes through the ENGINE as the single hub — same path as
   *  3D clicks — so the selection ring, React selectedId, panels and both
   *  renderers stay in sync with one call. */
  const handle2DSelect = useCallback((id: string | null) => {
    if (id !== null) setSelectedBotId(null);
    engineRef.current?.setSelected(id);
  }, [engineRef]);

  const handle2DSelectBot = useCallback((botId: string | null) => {
    setSelectedBotId(botId);
    if (botId !== null) engineRef.current?.setSelected(null);
  }, [engineRef]);

  const handleBrand = (c: string) => {
    setBrandColor(c);
    engineRef.current?.setBrandColor(c);
  };

  const handleToggleFire = () => {
    setFireActive(prev => {
      const next = !prev;
      engineRef.current?.toggleFireEgress(next);
      return next;
    });
  };

  const appendAudit = useCallback((text: string) => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    setAuditLog(prev => [
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, time: `${hh}:${mm}:${ss}` },
      ...prev.slice(0, 19),
    ]);
  }, []);

  const handleSelectType = (type: string | null) => {
    setSelectedType(type);
    engineRef.current?.setSelectedItemType(type);
    if (type && !isCustomizing) {
      setIsCustomizing(true);
      engineRef.current?.setCustomizing(true);
    }
  };

  const handleExitCustomize = useCallback(() => {
    setIsCustomizing(false);
    setSelectedType(null);
    engineRef.current?.setSelectedItemType(null);
    engineRef.current?.setCustomizing(false);
    appendAudit('Exited Customize Mode');
    showToast('Exited Customize Mode');
  }, [appendAudit, engineRef, showToast]);

  const handleHireClick = (type: string) => {
    engineRef.current?.setSelected(null);
    setSelectedBotId(null);
    setAvailableWorkstations(
      (engineRef.current?.getAvailableWorkstations() ?? []).map(w => ({ id: w.id, label: w.label })),
    );
    setHiringType(type);
    setAgentModalOpen(true);
  };

  const handleOpenHireModal = () => {
    handleHireClick('__pick__');
  };

  const handleHire = (type: string, config: AgentConfig, seatId?: string | null) => {
    const engine = engineRef.current;
    if (engine) {
      engine.hireEmployee(type, config, { seatId, walkIn: viewMode === '3d' });
      appendAudit(`Hired ${config.name} (${type.replace('_desk', '').toUpperCase()})`);
      showToast(`${config.name} hired and seated in the office.`);
      return;
    }
    setSelectedType(type);
    showToast(`${config.name} hired. Click anywhere in the office to seat them.`);
  };

  const handleDeactivateEmployee = (id: string) => {
    const emp = placedItems.find(i => i.id === id && isStaffEmployee(i));
    if (!emp) return;
    if (engineRef.current?.deactivateEmployee(id)) {
      setSceneAction2D(prev => ({
        kind: 'unassignEmployee',
        agentId: id,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      const nm = emp.config?.name || emp.name;
      appendAudit(`Deactivated ${nm} (On Leave)`);
      showToast(`${nm} marked On Leave`);
    }
  };

  const handleReactivateEmployee = (id: string) => {
    const emp = placedItems.find(i => i.id === id && isStaffEmployee(i));
    if (!emp) return;
    if (engineRef.current?.reactivateEmployee(id)) {
      const nm = emp.config?.name || emp.name;
      appendAudit(`Reactivated ${nm} — returned to active duty`);
      showToast(`${nm} returned to active duty`);
    }
  };

  const handleConfirmOffboard = () => {
    const target = offboardTarget;
    if (!target) return;
    const nm = target.config?.name || target.name;
    setTasks(prev => prev.map(t => ({
      ...t,
      assigneeIds: t.assigneeIds.filter(aid => aid !== target.id),
    })));
    setSceneAction2D(prev => ({
      kind: 'unassignEmployee',
      agentId: target.id,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    engineRef.current?.offboardEmployee(target.id);
    appendAudit(`Offboarded ${nm} (${target.role ?? 'Employee'}) — released seat & unassigned tasks`);
    setOffboardTarget(null);
    showToast(`${nm} offboarded cleanly.`);
  };

  const handleConfigure = (id: string) => {
    engineRef.current?.setSelected(id);
    setHiringType(null);
    setAgentModalOpen(true);
  };

  const handleUpdateAgent = (id: string, config: AgentConfig) => {
    engineRef.current?.updateAgentConfig(id, config);
    showToast(`${config.name} updated.`);
  };

  const handleStartMeeting = () => {
    const ids = employees.map(e => e.id);
    if (ids.length === 0) {
      showToast("Hire employees before starting a meeting!");
      return;
    }
    engineRef.current?.startMeeting(ids);
    appendAudit("Team gathering in the Meeting Room...");
    showToast("Team gathering in the Meeting Room...");
  };

  const handleUndo = () => engineRef.current?.undo();

  const handleClear = () => {
    engineRef.current?.clearAll();
    setSelectedType(null);
    showToast('Canvas cleared');
  };

  const handleStatusChange = (id: string, status: AgentStatus) => engineRef.current?.updateAgentStatus(id, status);

  const handleExport = () => {
    if (placedItems.length === 0) { setExportOpen(false); showToast('Add some items before exporting'); return; }
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(20);
    doc.text('Atelier HQ — Floor Plan', 14, 18);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(100);
    doc.text(`Generated ${new Date().toLocaleString()}`, 14, 25); doc.setTextColor(0);
    doc.setDrawColor(0); doc.setLineWidth(0.4); doc.line(14, 29, 196, 29);

    const spanX = BOUNDS.maxX - BOUNDS.minX;
    const spanZ = BOUNDS.maxZ - BOUNDS.minZ;
    const scale = 150 / spanX;
    const ox = 14, oy = 42;
    doc.setLineWidth(0.8); doc.rect(ox, oy, spanX * scale, spanZ * scale);
    doc.setDrawColor(199, 93, 63); doc.setLineWidth(0.4);
    placedItems.forEach(item => {
      const cx = ox + (item.position.x - BOUNDS.minX) * scale;
      const cy = oy + (item.position.z - BOUNDS.minZ) * scale;
      const dim = ITEM_CATALOG[item.type]?.dim ?? [0.6, 0.6];
      const w = dim[0] * scale, h = dim[1] * scale;
      if (item.type === 'chair' || item.type === 'stool') doc.circle(cx, cy, 2.2);
      else doc.rect(cx - w / 2, cy - h / 2, w, h);
    });

    let y = 170;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Inventory', 14, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); y += 7;
    placedItems.forEach(item => {
      if (y > 278) return;
      doc.text(`${item.name}  (${item.position.x.toFixed(1)}, ${item.position.z.toFixed(1)})`, 14, y);
      doc.text(`$${item.price}`, 185, y, { align: 'right' }); y += 5;
    });
    y += 7; doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(`Seats: ${seats}    Estimated total: $${total.toLocaleString()}`, 14, y);
    doc.save('atelier-hq-floorplan.pdf'); setExportOpen(false); showToast('PDF exported');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ceoViewActive) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName ?? '';
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA';
      if (e.key === 'Escape') {
        if (fullscreen2d) {
          setFullscreen2d(false);
          if (isTauriDesktop()) void setNativeDesktopFullscreen(false);
          if (document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
          return;
        }
        setExportOpen(false); setHelpOpen(false); setSettingsOpen(false);
        setAgentModalOpen(false); setDispatchModalOpen(false); setSelectedType(null);
        engineRef.current?.setSelectedItemType(null);
        if (isCustomizing) handleExitCustomize();
        return;
      }
      if (!inInput && viewMode === '2d' && !helpOpen && !settingsOpen && !agentModalOpen && !dispatchModalOpen) {
        if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          toggleFullscreen2d();
          return;
        }
        if (e.key.toLowerCase() === 'r' || e.key === '0') {
          e.preventDefault();
          sendCameraCmd('overview');
          return;
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !helpOpen && !settingsOpen && !agentModalOpen && !dispatchModalOpen) {
        engineRef.current?.deleteSelected(); return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); engineRef.current?.undo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ceoViewActive, helpOpen, settingsOpen, agentModalOpen, dispatchModalOpen, engineRef, isCustomizing, handleExitCustomize, fullscreen2d, viewMode, toggleFullscreen2d, sendCameraCmd]);

  const selectedItem = placedItems.find(i => i.id === selectedId);
  const breakdown = placedItems.reduce<Record<string, { count: number; unit: number }>>((acc, i) => {
    const entry = acc[i.name] ?? { count: 0, unit: i.price };
    entry.count += 1; acc[i.name] = entry; return acc;
  }, {});

  return (
    // Phase 13 G — full-bleed glass shell: the 3D office runs edge-to-edge,
    // glass panels + HUD float above it. (The old flex-column shell crushed
    // the stage and stretched the panels to the full window.)
    <div className={`workspace-full ${viewMode === '2d' ? 'theme-pixel-2d' : ''} ${viewMode === '2d' && fullscreen2d ? 'fullscreen-2d-locked' : ''}`}>
      {/* 3D stage: NEVER unmounted — display:none only (unmount = engine
          dispose = state reset). Engine + simulation keep running in 2D mode. */}
      <div ref={containerRef} className={`blueprint-grid stage-full ${viewMode === '2d' ? 'stage-hidden' : ''}`} />
      {!sceneReady && !webglContextLost && !engineError && viewMode === '3d' && (
        <div
          role="status"
          data-testid="scene-loading-overlay"
          className="absolute inset-0 z-[40] flex items-center justify-center p-6 pointer-events-none"
        >
          <div
            className="px-5 py-3.5 rounded-xl border flex items-center gap-3 pointer-events-auto"
            style={{ background: 'rgba(28, 23, 21, 0.92)', borderColor: 'var(--glass-border)', backdropFilter: 'blur(10px)' }}
          >
            <i className="fa-solid fa-circle-notch fa-spin text-[14px]" style={{ color: 'var(--accent)' }} />
            <div>
              <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                Preparing 3D Office Workspace…
              </div>
              <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                {placedItems.length} objects · {placedItems.filter(i => Boolean(i.role)).length} staff ready
              </div>
            </div>
          </div>
        </div>
      )}
      {(webglContextLost || engineError) && viewMode === '3d' && (
        <div
          role="status"
          className="absolute inset-0 z-[95] flex items-center justify-center p-6 pointer-events-auto"
          style={{ background: 'rgba(18, 14, 13, 0.86)', backdropFilter: 'blur(8px)' }}
        >
          <div className="max-w-md w-full p-5 rounded-xl border" style={{ background: '#1C1715', borderColor: 'var(--glass-border)' }}>
            <div className="text-[13px] font-bold mb-1" style={{ color: 'var(--charcoal)' }}>
              {webglContextLost ? '3D Graphics Context Paused' : '3D Scene Initialization Issue'}
            </div>
            <p className="text-[11.5px] mb-4" style={{ color: 'var(--charcoal-3)' }}>
              {webglContextLost
                ? 'Windows GPU driver reset the WebGL context. You can continue working in 2D or reload the 3D stage.'
                : engineError}
            </p>
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-accent" onClick={() => handleView('2d')}>
                Switch to 2D View
              </button>
              <button type="button" className="btn" onClick={() => window.location.reload()}>
                Reload App
              </button>
            </div>
          </div>
        </div>
      )}
      {viewMode === '2d' && (
        <Office2DCanvas
          engineRef={engineRef}
          items={placedItems}
          selectedId={selectedId}
          labelsVisible={labelsVisible}
          zonesVisible={zonesVisible}
          brainActive={brainActive}
          brainPreset={brainPreset}
          fireActive={fireActive}
          isConnected={isConnected}
          fullscreenLocked={fullscreen2d}
          cameraCommand={cameraCmd}
          sceneAction={sceneAction2D}
          onSelect={handle2DSelect}
          onSelectBot={handle2DSelectBot}
          onAgentRuntimeUpdate={(snap) => {
            const next: Record<string, AgentRuntimeState2D> = {};
            for (const row of snap) next[row.id] = row;
            setAgentRuntimeMap(next);
          }}
          onHelperBotsUpdate={setHelperBots}
          onNavigationNotice={showToast}
        />
      )}
      <TopBar
        view={view} viewMode={viewMode} setView={handleView} brandColor={brandColor} setBrandColor={handleBrand}
        toggleFire={handleToggleFire} fireActive={fireActive}
        openExport={() => setExportOpen(true)} openHelp={() => setHelpOpen(true)}
        openSettings={() => setSettingsOpen(true)} openDispatch={() => setDispatchModalOpen(true)}
        simTime={simTime}
        onToggleTimePause={() => simulationTime.togglePaused()}
        onSetTimeMinutes={(m) => engineRef.current?.setSimulationTimeMinutes(m) ?? simulationTime.setTimeMinutes(m)}
        onSetDayPhase={(p) => engineRef.current?.setDayPhase(p) ?? simulationTime.setPhasePreset(p)}
        ceoViewActive={ceoViewActive}
        onToggleCeoView={handleToggleCeoView}
        isListening={isListening} toggleListening={toggleListening}
        labelsVisible={labelsVisible} toggleLabels={toggleLabels}
        fullscreen2d={fullscreen2d} toggleFullscreen2d={toggleFullscreen2d}
      />

      {ceoViewActive && viewMode === '3d' && (
        <CeoHudOverlay
          engineRef={engineRef}
          onExit={handleExitCeoView}
          onLockPointer={() => engineRef.current?.lockCeoPointer()}
          onInteract={() => engineRef.current?.interactCeo()}
        />
      )}

      <div className="floating-left" style={{ display: ceoViewActive ? 'none' : undefined }}>
        <LeftPanel
          mode={isCustomizing ? 'settings' : 'main'}
          viewMode={viewMode}
          selectedType={selectedType}
          onSelectType={handleSelectType}
          onUndo={handleUndo}
          onClear={handleClear}
          onExitCustomize={handleExitCustomize}
          placedCount={employees.length}
          employeesCount={employees.length}
          onHireClick={handleHireClick}
          onOpenHireModal={handleOpenHireModal}
          setView={(v) => handleView(v)}
          onSelectRoom2D={handleSelectRoom2D}
          onFocusRoom3D={handleFocusRoom3D}
          activeNavRoom={activeNavRoom}
        />
      </div>

      <div className="stage-hud-layer" style={{ display: ceoViewActive ? 'none' : undefined }}>
        {viewMode === '3d' && (
          <div className="hud hud-tr">
            <div className="flex items-center gap-4 text-[10.5px]">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full" style={{ background: isConnected ? 'var(--success)' : 'var(--danger)' }}></span>
                <span className="font-mono" style={{ color: 'var(--charcoal)' }}>
                  System Health: {isConnected ? `${systemHealth}%` : 'Offline'}
                </span>
              </div>
              <div className="font-mono" style={{ color: 'var(--charcoal-3)' }}>{employees.length} Agents</div>
            </div>
          </div>
        )}

        {fullscreen2d && (
          <div className="fullscreen-2d-pill glass-chip">
            {viewMode === '2d' && (
              <>
                <button className="btn" style={{ border: 'none', background: 'transparent', boxShadow: 'none' }} title="Overview (R / 0)" onClick={() => sendCameraCmd('overview')}>
                  <i className="fa-solid fa-house text-[11px]"></i>
                  <span>Overview</span>
                </button>
                <button className="btn btn-icon" style={{ border: 'none', background: 'transparent', boxShadow: 'none' }} title="Zoom Out" onClick={() => sendCameraCmd('zoomOut')}>
                  <i className="fa-solid fa-magnifying-glass-minus text-[11px]"></i>
                </button>
                <button className="btn btn-icon" style={{ border: 'none', background: 'transparent', boxShadow: 'none' }} title="Zoom In" onClick={() => sendCameraCmd('zoomIn')}>
                  <i className="fa-solid fa-magnifying-glass-plus text-[11px]"></i>
                </button>
              </>
            )}
            <button
              className="btn btn-icon btn-mode-2d-active"
              onClick={toggleFullscreen2d}
              aria-label="Exit Full Screen"
              title="Exit Full Screen (F / Esc)"
            >
              <i className="fa-solid fa-compress text-[11px]"></i>
            </button>
          </div>
        )}

        <div className="hud hud-bc">
          <div className="flex items-center gap-3 text-[10.5px]">
            {viewMode === '2d' ? (
              <>
                <button className="btn btn-icon" title="Overview Frame (R / 0)" onClick={() => sendCameraCmd('overview')}><i className="fa-solid fa-house text-[10px]"></i></button>
                <button className="btn btn-icon" title="Zoom In" onClick={() => sendCameraCmd('zoomIn')}><i className="fa-solid fa-magnifying-glass-plus text-[10px]"></i></button>
                <button className="btn btn-icon" title="Zoom Out" onClick={() => sendCameraCmd('zoomOut')}><i className="fa-solid fa-magnifying-glass-minus text-[10px]"></i></button>
                <button className="btn btn-icon" title={selectedId ? 'Focus Selected Agent / Station' : 'Center Campus Frame'} onClick={() => selectedId ? sendCameraCmd('entity', selectedId) : sendCameraCmd('overview')}><i className="fa-solid fa-crosshairs text-[10px]"></i></button>
                <button className="btn btn-icon" title="Lock Full Screen Frame (F)" onClick={toggleFullscreen2d}><i className="fa-solid fa-expand text-[10px]"></i></button>
              </>
            ) : (
              <>
                <button className="btn btn-icon" title="Overview Frame" onClick={() => handleFocusRoom3D('overview')}><i className="fa-solid fa-house text-[10px]"></i></button>
                <button className="btn btn-icon" title="Zoom In" onClick={() => engineRef.current?.zoomBy(0.8)}><i className="fa-solid fa-magnifying-glass-plus text-[10px]"></i></button>
                <button className="btn btn-icon" title="Zoom Out" onClick={() => engineRef.current?.zoomBy(1.25)}><i className="fa-solid fa-magnifying-glass-minus text-[10px]"></i></button>
                <button className="btn btn-icon" title={selectedId ? 'Focus Selected Agent / Item' : 'Center Campus Frame'} onClick={() => selectedId ? engineRef.current?.focusEntity(selectedId) : handleFocusRoom3D('overview')}><i className="fa-solid fa-crosshairs text-[10px]"></i></button>
                <button className="btn btn-icon" title="Top Dollhouse View" onClick={() => handleView('top')}><i className="fa-solid fa-paper-plane text-[10px]"></i></button>
              </>
            )}
            <button className={`btn ${zonesVisible ? 'btn-accent' : 'btn-icon'}`} title="Toggle Zones" onClick={toggleZones}>
              <i className="fa-solid fa-layer-group text-[10px]"></i>
            </button>
            <button className={`btn ${labelsVisible ? 'btn-accent' : 'btn-icon'}`} title="Toggle Labels" onClick={toggleLabels}>
              <i className="fa-solid fa-tags text-[10px]"></i>
            </button>

            <div className="w-px h-4" style={{ background: 'var(--line)' }}></div>

            <button className="btn btn-accent" title="Gather Team for Meeting" onClick={handleStartMeeting}>
              <i className="fa-solid fa-users-medical text-[10px]"></i> Start Standup
            </button>

            <div className="w-px h-4" style={{ background: 'var(--line)' }}></div>
            <span className="font-mono" style={{ color: 'var(--charcoal)' }}>{seats} Seats</span>
            <span className="w-px h-3" style={{ background: 'var(--line)' }}></span>
            <span className="flex items-center gap-1.5 font-mono">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: isConnected ? 'var(--success)' : 'var(--danger)' }}></span>
              <span style={{ color: isConnected ? 'var(--success)' : 'var(--danger)' }}>{isConnected ? 'Cognitive Engine Online' : 'Engine Offline'}</span>
            </span>
          </div>
        </div>

        {selectedItem && (
          <div className="hud hud-bl">
            <div className="flex items-center gap-2 mb-1">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--accent)' }}></span>
              <span className="text-[11px] font-bold" style={{ color: 'var(--charcoal)' }}>{selectedItem.config?.name || selectedItem.name}</span>
            </div>
            {logs[selectedItem.id] && (
              <div className="mt-1 p-2 rounded-md text-[9px] font-mono max-h-24 overflow-y-auto scroll-thin" style={{ background: '#000', color: 'var(--success)', border: '1px solid var(--line)' }}>
                {logs[selectedItem.id].map((l, i) => <div key={i}>{l}</div>)}
              </div>
            )}
          </div>
        )}

        <RotationHud
          customizing={isCustomizing}
          selectedType={selectedType}
          selectedItem={selectedItem}
          ghostDegrees={ghostDegrees}
          engineRef={engineRef}
          onUndo={handleUndo}
        />
      </div>

      <div className="floating-right" style={{ display: ceoViewActive ? 'none' : undefined }}>
        <RightPanel
          mode={isCustomizing ? 'settings' : 'main'}
          viewMode={viewMode}
          placedItems={placedItems}
          selectedId={selectedId}
          maxCapacity={MAX_CAPACITY}
          roomArea={ROOM_AREA}
          openCost={() => setSettingsOpen(true)}
          onStatusChange={handleStatusChange}
          onConfigure={handleConfigure}
          onWalkTo={(id, dest) => {
            const targetItem = placedItems.find(i => i.id === id);
            if (targetItem?.status === 'on_leave') {
              showToast('Employee is On Leave — reactivate before issuing movement.');
              return;
            }
            if (dest === 'desk') engineRef.current?.returnAgentToDesk(id);
            else engineRef.current?.walkAgentTo(id, dest);
            if (viewMode === '2d') {
              setSceneAction2D(prev => ({
                kind: 'movePreset',
                agentId: id,
                destination: dest,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
            }
          }}
          onDeactivate={handleDeactivateEmployee}
          onReactivate={handleReactivateEmployee}
          onOffboardRequest={setOffboardTarget}
          auditLog={auditLog}
          agentRuntimeMap={agentRuntimeMap}
          helperBots={helperBots}
          selectedBotId={selectedBotId}
          onSelectBot={(botId) => {
            handle2DSelectBot(botId);
            setSceneAction2D(prev => ({
              kind: 'selectBot',
              botId,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          }}
          onBotCapability={(botId: string, capability: HelperBotCapability) => {
            setSceneAction2D(prev => ({
              kind: 'botCapability',
              botId,
              capability,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          }}
          onReturnBotDock={(botId: string) => {
            setSceneAction2D(prev => ({
              kind: 'returnBotDock',
              botId,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          }}
          onSummonHelperBot={(empId: string, capability: HelperBotCapability) => {
            setSceneAction2D(prev => ({
              kind: 'summonBot',
              agentId: empId,
              capability,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          }}
          onOpenBlockingDoor={(doorId) => {
            setSceneAction2D(prev => ({
              kind: 'openDoor',
              doorId,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          }}
          brainResponses={brainResponses}
          isListening={isListening}
          toggleListening={toggleListening}
          getAudioData={getAudioData}
          voiceProcessing={voiceProcessing}
          agentSpeaking={agentSpeaking}
          speechMuted={speechMuted}
          toggleSpeechMuted={() => setSpeechMuted(m => !m)}
          tasks={tasks}
          isConnected={isConnected}
        />
      </div>

      <PixelTransitionOverlay
        trigger={pixelTransition}
        onMidpoint={applyModeSwitch}
        onComplete={() => setPixelTransition(null)}
      />

      {/* key remounts the modal per employee/hire session — enables lazy state init in AgentModal */}
      <AgentModal
        key={selectedItem && isStaffEmployee(selectedItem) ? selectedItem.id : `hire-${hiringType ?? 'none'}-${agentModalOpen ? '1' : '0'}`}
        isOpen={agentModalOpen} onClose={() => setAgentModalOpen(false)} onHire={handleHire}
        onUpdate={handleUpdateAgent} selectedEmployee={selectedItem && isStaffEmployee(selectedItem) ? selectedItem : null} hiringType={hiringType}
        availableWorkstations={availableWorkstations}
      />

      {/* Offboard Employee Confirmation Dialog */}
      <div
        data-testid="offboard-confirm-modal"
        className={`export-modal ${offboardTarget ? 'open' : ''}`}
        onClick={(e) => { if (e.target === e.currentTarget) setOffboardTarget(null); }}
      >
        {offboardTarget && (
          <div className="export-sheet" style={{ width: 440, background: 'var(--surface, #1f1916)', color: 'var(--charcoal)', borderColor: 'var(--danger)' }}>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: 'rgba(220,38,38,0.18)', color: '#f87171' }}>
                <i className="fa-solid fa-user-minus"></i>
              </div>
              <div>
                <h3 className="panel-section-title" style={{ margin: 0 }}>Confirm Offboard Employee</h3>
                <div className="text-[11px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                  {offboardTarget.config?.name || offboardTarget.name} · {offboardTarget.role}
                </div>
              </div>
            </div>
            <p className="text-[12px] leading-relaxed mb-4" style={{ color: 'var(--charcoal-2)' }}>
              Removing this employee will release their workstation seat, unassign active tasks and helper bots, and remove them from both the 2D and 3D office while preserving a lifecycle audit log entry.
            </p>
            <div className="flex gap-2">
              <button type="button" className="btn flex-1 justify-center" onClick={() => setOffboardTarget(null)}>Cancel</button>
              <button
                type="button"
                data-testid="confirm-offboard-btn"
                className="btn flex-1 justify-center"
                style={{ background: '#dc2626', borderColor: '#ef4444', color: '#fff' }}
                onClick={handleConfirmOffboard}
              >
                Confirm Offboard
              </button>
            </div>
          </div>
        )}
      </div>
      <DispatchModal
        isOpen={dispatchModalOpen} onClose={() => setDispatchModalOpen(false)} onDispatch={handleDispatch} employees={employees}
      />

      <div className={`export-modal ${approvalData ? 'open' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) handleDeny(); }}>
        <div className="export-sheet" style={{ width: 500, borderColor: 'var(--warn)' }}>
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ background: 'var(--warn)' }}>
              <i className="fa-solid fa-shield-halved text-white"></i>
            </div>
            <div>
              <h3 className="panel-section-title" style={{ margin: 0 }}>Security Approval Required</h3>
              <div className="text-[11px] font-mono" style={{ color: 'var(--charcoal-3)' }}>Agent requesting destructive execution</div>
            </div>
          </div>
          <div className="p-3 rounded-md border mb-4" style={{ borderColor: 'var(--line)', background: '#000' }}>
            <div className="text-[9px] uppercase mb-1" style={{ color: 'var(--warn)' }}>Proposed Command</div>
            <div className="font-mono text-[12px]" style={{ color: 'var(--success)' }}>{approvalData?.command}</div>
          </div>
          <div className="flex gap-2">
            <button className="btn flex-1 justify-center" onClick={handleDeny}><i className="fa-solid fa-ban text-[11px]"></i> Deny</button>
            <button className="btn btn-accent flex-1 justify-center" onClick={handleApprove}><i className="fa-solid fa-check text-[11px]"></i> Approve & Execute</button>
          </div>
        </div>
      </div>

      <div className={`export-modal ${exportOpen ? 'open' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) setExportOpen(false); }}>
        <div className="export-sheet">
          <div className="flex items-center justify-between mb-4">
            <h3 className="panel-section-title" style={{ margin: 0 }}>Export Floor Plan</h3>
            <button className="btn btn-icon" onClick={() => setExportOpen(false)}><i className="fa-solid fa-xmark"></i></button>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg border mb-4" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
            <div>
              <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>{placedItems.length} items</div>
              <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>${total.toLocaleString()} · {seats} seats</div>
            </div>
            <button className="btn btn-primary" onClick={handleExport}><i className="fa-solid fa-file-arrow-down text-[11px]"></i>Generate PDF</button>
          </div>
          <div className="flex items-center gap-3">
            {BRAND_SWATCHES.map(c => (
              <button key={c} type="button" className={`w-7 h-7 rounded-full border-2 ${brandColor.toLowerCase() === c.toLowerCase() ? 'border-[var(--charcoal)]' : 'border-transparent'}`} style={{ background: c }} onClick={() => handleBrand(c)} title={c} />
            ))}
          </div>
        </div>
      </div>

      <div className={`export-modal ${settingsOpen ? 'open' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) setSettingsOpen(false); }}>
        <div className="export-sheet" style={{ width: 600 }}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="panel-section-title" style={{ margin: 0 }}>Settings & Analytics</h3>
            <button className="btn btn-icon" onClick={() => setSettingsOpen(false)}><i className="fa-solid fa-xmark"></i></button>
          </div>
          <div className="grid grid-cols-1 gap-4">
            <div>
              <h4 className="text-[12px] font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Workspace</h4>
              <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>Customize Office Layout</div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>Switch to furniture placement mode</div>
                  </div>
                </div>
                <button className="btn btn-primary w-full justify-center" onClick={() => { setIsCustomizing(true); engineRef.current?.setCustomizing(true); setSettingsOpen(false); appendAudit("Entered Customization Mode"); showToast("Entered Customization Mode"); }}>
                  <i className="fa-solid fa-couch text-[11px]"></i> Enter Customization Mode
                </button>
                <button className="btn w-full justify-center mt-2" onClick={() => { engineRef.current?.resetOffice('default'); setSettingsOpen(false); showToast('Office reset to official Starter Workspace v1'); }}>
                  <i className="fa-solid fa-rotate text-[11px]"></i> Reset Office Layout
                </button>
              </div>
            </div>

            <div>
              <h4 className="text-[12px] font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Desktop Storage &amp; Runtime</h4>
              <div className="p-3 rounded-lg border space-y-2.5" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                      {desktopInfo ? `AtelierOS Desktop v${desktopInfo.appVersion}` : 'Local Web Storage Mode'}
                    </div>
                    <div className="text-[10px] font-mono break-all" style={{ color: 'var(--charcoal-3)' }}>
                      {desktopInfo ? `SQLite AppData · ${desktopInfo.appConfigDir}` : 'Runs offline in browser storage'}
                    </div>
                  </div>
                  {isTauriDesktop() && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid="check-updates-btn"
                        className="btn shrink-0"
                        disabled={updateStatus === 'checking'}
                        onClick={() => void runUpdateCheck(true)}
                      >
                        <i className={`fa-solid ${updateStatus === 'checking' ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'} text-[11px]`} />
                        {updateStatus === 'checking' ? 'Checking...' : 'Updates'}
                      </button>
                      <button
                        type="button"
                        data-testid="desktop-backup-btn"
                        className="btn shrink-0"
                        onClick={() => {
                          void createManualDatabaseBackup('manual')
                            .then((path) => showToast(path ? 'SQLite database backup saved' : 'Database not initialized yet'))
                            .catch(() => showToast('Failed to create database backup'));
                        }}
                      >
                        <i className="fa-solid fa-shield-halved text-[11px]" /> Backup DB
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                  <div>
                    <div className="text-[11.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>Optional Developer Gateway</div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      {gatewayEnabled ? 'Connecting to local Python engine (ws://127.0.0.1:8000)' : 'Disabled (Standalone local workspace mode)'}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="gateway-toggle-btn"
                    className="btn shrink-0"
                    onClick={() => {
                      const next = !gatewayEnabled;
                      setGatewayEnabled(next);
                      setGatewayConfig(next);
                      showToast(next ? 'Developer Cognitive Gateway enabled' : 'Switched to standalone offline mode');
                    }}
                  >
                    {gatewayEnabled ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>
            </div>

            <div>
              <h4 className="text-[12px] font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Brain Core Neural Theme</h4>
              <div className="grid grid-cols-3 gap-2">
                {BRAIN_PRESET_LIST.map(preset => {
                  const selected = brainPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`brain-preset-${preset.id}`}
                      onClick={() => {
                        setBrainPreset(preset.id);
                        engineRef.current?.setBrainPreset(preset.id);
                        appendAudit(`Brain preset: ${preset.label}`);
                        showToast(`Brain preset: ${preset.label}`);
                      }}
                      className="p-2.5 rounded-lg border text-left transition-all"
                      style={{
                        borderColor: selected ? preset.ringHex : 'var(--line-soft)',
                        background: selected ? 'rgba(255,255,255,0.06)' : 'var(--surface-2)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 mb-1">
                        <span className="w-3 h-3 rounded-full" style={{ background: preset.primaryHex }} />
                        <span className="w-3 h-3 rounded-full" style={{ background: preset.secondaryHex }} />
                        <span className="w-3 h-3 rounded-full" style={{ background: preset.highlightHex }} />
                      </div>
                      <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>{preset.label}</div>
                      <div className="text-[9.5px] leading-tight mt-0.5" style={{ color: 'var(--charcoal-3)' }}>{preset.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <h4 className="text-[12px] font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Time & Atmosphere</h4>
              <div className="p-3 rounded-lg border space-y-2.5" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[12px] font-mono font-semibold" style={{ color: 'var(--charcoal)' }}>
                      {simTime.formattedTime} · {simTime.phaseLabel} (Day {simTime.dayCount})
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      {simTime.isNightShiftHours ? 'Night shift schedule window' : 'Day shift schedule window'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      data-testid="day-length-select"
                      value={simTime.dayLengthRealMinutes}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        engineRef.current?.setDayLengthRealMinutes(val);
                        simulationTime.setDayLengthRealMinutes(val);
                      }}
                      className="rounded-md px-2 py-1 text-[11px] font-mono border"
                      style={{ borderColor: 'var(--line-soft)', background: 'var(--surface)', color: 'var(--charcoal)' }}
                    >
                      {DAY_LENGTH_OPTIONS.map(opt => (
                        <option key={opt.realMinutes} value={opt.realMinutes}>{opt.label}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      data-testid="settings-time-pause"
                      className="btn btn-icon"
                      onClick={() => simulationTime.togglePaused()}
                      title={simTime.paused ? 'Resume clock' : 'Pause clock'}
                    >
                      <i className={`fa-solid ${simTime.paused ? 'fa-play' : 'fa-pause'} text-[11px]`} />
                    </button>
                  </div>
                </div>
                <input
                  data-testid="settings-time-scrubber"
                  type="range"
                  min={0}
                  max={1439}
                  step={5}
                  value={Math.floor(simTime.minutesOfDay)}
                  onChange={(e) => {
                    const mins = Number(e.target.value);
                    if (engineRef.current) engineRef.current.setSimulationTimeMinutes(mins);
                    else simulationTime.setTimeMinutes(mins);
                  }}
                  className="w-full accent-[#D4622B] cursor-pointer"
                />
                <div className="grid grid-cols-6 gap-1.5">
                  {DAY_PHASE_PRESETS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`settings-phase-${p.id}`}
                      onClick={() => {
                        if (engineRef.current) engineRef.current.setDayPhase(p.id);
                        else simulationTime.setPhasePreset(p.id);
                      }}
                      className="px-2 py-1.5 rounded-md text-[10.5px] font-semibold border text-center transition-all"
                      style={{
                        borderColor: simTime.phase === p.id ? p.badgeColor : 'var(--line-soft)',
                        background: simTime.phase === p.id ? 'rgba(255,255,255,0.09)' : 'var(--surface)',
                        color: 'var(--charcoal)',
                      }}
                    >
                      {p.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <h4 className="text-[12px] font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Graphics & Environment Quality</h4>
              <div className="grid grid-cols-3 gap-2">
                {QUALITY_TIER_LIST.map(q => {
                  const selected = qualityTier === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      data-testid={`quality-tier-${q.id}`}
                      onClick={() => {
                        setQualityTier(q.id);
                        engineRef.current?.setQualityTier(q.id);
                        appendAudit(`Graphics quality: ${q.label}`);
                        showToast(`Graphics quality: ${q.label}`);
                      }}
                      className="p-2.5 rounded-lg border text-left transition-all"
                      style={{
                        borderColor: selected ? 'var(--accent)' : 'var(--line-soft)',
                        background: selected ? 'rgba(212, 98, 43, 0.14)' : 'var(--surface-2)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>{q.label}</span>
                        {q.badge && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-mono" style={{ background: selected ? 'var(--accent)' : 'var(--surface)', color: selected ? '#fff' : 'var(--charcoal-3)' }}>
                            {q.badge}
                          </span>
                        )}
                      </div>
                      <div className="text-[9.5px] leading-tight mt-1" style={{ color: 'var(--charcoal-3)' }}>{q.description}</div>
                    </button>
                  );
                })}
              </div>
              {hardwareGraphics && (
                <div className="mt-2 text-[10px] font-mono px-2.5 py-1.5 rounded border" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-3)' }}>
                  {hardwareGraphics.isSoftwareRenderer ? 'Software WebGL Fallback -> Conservative Eco Profile · ' : 'GPU Hardware WebGL · '}
                  {hardwareGraphics.renderer}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-[12px] font-semibold mb-2" style={{ color: 'var(--charcoal)' }}>Cost Breakdown</h4>
              <div className="p-3 rounded-lg border" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}>
                {Object.keys(breakdown).length === 0 ? (
                  <div className="text-[11px] text-center py-2" style={{ color: 'var(--charcoal-3)' }}>No items placed yet.</div>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto scroll-thin">
                    {Object.entries(breakdown).map(([name, { count, unit }]) => (
                      <div key={name} className="flex items-center justify-between p-2 rounded-md border" style={{ borderColor: 'var(--line-soft)', background: 'var(--surface)' }}>
                        <div>
                          <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>{name}</div>
                          <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>× {count} @ ${unit}</div>
                        </div>
                        <div className="font-display font-bold text-[13px]" style={{ color: 'var(--charcoal)' }}>${(count * unit).toLocaleString()}</div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex items-baseline justify-between mt-3 pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                  <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>Estimated total</span>
                  <span className="font-display font-black text-lg" style={{ color: 'var(--charcoal)' }}>${total.toLocaleString()}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className={`export-modal ${helpOpen ? 'open' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) setHelpOpen(false); }}>
        <div className="export-sheet">
          <div className="flex items-center justify-between mb-4">
            <h3 className="panel-section-title" style={{ margin: 0 }}>Shortcuts</h3>
            <button className="btn btn-icon" onClick={() => setHelpOpen(false)}><i className="fa-solid fa-xmark"></i></button>
          </div>
          <div className="space-y-2.5">
            {HELP_SHORTCUTS.map(s => (
              <div key={s.desc} className="flex items-center justify-between gap-4">
                <span className="text-[12px]" style={{ color: 'var(--charcoal-3)' }}>{s.desc}</span>
                <span className="font-mono text-[11px] px-2 py-1 rounded-md" style={{ background: 'var(--bg-2)', color: 'var(--charcoal)' }}>{s.keys}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {showUpdatePrompt && updateMetadata && !updatingScreenActive && (
        <UpdatePromptCard
          update={updateMetadata}
          onUpdateNow={() => void startInstallUpdate()}
          onRemindLater={() => {
            setDismissedUpdateVersion(updateMetadata.version);
            setShowUpdatePrompt(false);
          }}
        />
      )}

      {updatingScreenActive && updateMetadata && (
        <UpdatingScreen
          status={updateStatus}
          update={updateMetadata}
          progress={updateProgress}
          logs={updateLogs}
          errorMessage={updateError}
          onRetry={() => void startInstallUpdate()}
          onCancelToWorkspace={() => {
            setUpdatingScreenActive(false);
            setUpdateStatus(updateHandleRef.current ? 'available' : 'idle');
          }}
        />
      )}

      <div className={`toast ${toast ? 'show' : ''}`} data-testid="workspace-toast" role="status" aria-live="polite"><i className="fa-solid fa-circle-check"></i>{toast}</div>
    </div>
  );
}

export default App;
```

#### `client/atelier-planner/src/features/workspace/components/TopBar.tsx` (`L1-L367` of `367`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `1fc32715171766da3da932c499de1ac914589374919a8e4680d5fb80cd6dfc6c` · **LF SHA-256:** `b0b2365869899629a302f0a9b1de74f40c54d0ce76ad936369e444a7102ea036`

```tsx
import React, { useState, useRef, useEffect } from 'react';
import { DAY_PHASE_PRESETS, type DayPhaseId, type SimulationTimeState } from '../../simulation/SimulationTimeService';
import {
  closeDesktopWindow,
  isTauriDesktop,
  minimizeDesktopWindow,
  startDesktopWindowDragging,
  subscribeDesktopWindowMaximized,
  toggleMaximizeDesktopWindow,
} from '../../../platform/desktopBridge';

export type ViewKey = 'office' | 'ceo' | 'command' | 'knowledge' | 'top' | '2d';
export type ViewMode = '3d' | '2d';

export const TopBar: React.FC<{ 
  view: ViewKey; viewMode: ViewMode; setView: (v: ViewKey, origin?: { x: number; y: number }) => void;
  brandColor: string; setBrandColor: (c: string) => void;
  toggleFire: () => void; fireActive: boolean;
  openExport: () => void; openHelp: () => void;
  openSettings: () => void;
  openDispatch: () => void;
  isListening: boolean;
  toggleListening: () => void;
  labelsVisible: boolean;
  toggleLabels: () => void;
  fullscreen2d?: boolean;
  toggleFullscreen2d?: () => void;
  simTime?: SimulationTimeState;
  onToggleTimePause?: () => void;
  onSetTimeMinutes?: (minutes: number) => void;
  onSetDayPhase?: (phase: DayPhaseId) => void;
  ceoViewActive?: boolean;
  onToggleCeoView?: () => void;
}> = ({ view, viewMode, setView, brandColor, setBrandColor, toggleFire, fireActive, openExport, openHelp, openSettings, openDispatch, isListening, toggleListening, labelsVisible, toggleLabels, fullscreen2d = false, toggleFullscreen2d, simTime, onToggleTimePause, onSetTimeMinutes, onSetDayPhase, ceoViewActive = false, onToggleCeoView }) => {
  const [timeMenuOpen, setTimeMenuOpen] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(true);
  const desktopMode = isTauriDesktop();
  const timePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!desktopMode) return;
    return subscribeDesktopWindowMaximized(setWindowMaximized);
  }, [desktopMode]);

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (!desktopMode || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [data-no-drag="true"]')) return;
    if (e.detail === 2) {
      void toggleMaximizeDesktopWindow();
      return;
    }
    void startDesktopWindowDragging();
  };

  useEffect(() => {
    if (!timeMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (timePopoverRef.current && !timePopoverRef.current.contains(e.target as Node)) {
        setTimeMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [timeMenuOpen]);

  const phaseIcon = simTime?.phase === 'night'
    ? 'fa-moon'
    : simTime?.phase === 'sunset' || simTime?.phase === 'golden_hour' || simTime?.phase === 'dawn'
      ? 'fa-cloud-sun'
      : 'fa-sun';
  const phaseColor = simTime?.phase === 'night'
    ? '#93C5FD'
    : simTime?.phase === 'sunset'
      ? '#F472B6'
      : simTime?.phase === 'golden_hour' || simTime?.phase === 'dawn'
        ? '#FDBA74'
        : '#FDE047';
  // Phase 14 — 2D is a PRESENTATION mode, not a camera rig: the button swaps
  // renderers; Office/CEO/Cmd are 3D rigs (clicking any of them from 2D
  // returns to 3D at that rig). 'top' (ortho dollhouse) remains a valid rig —
  // reachable via the HUD Fly button / LeftPanel — but the chip now means 2D.
  return (
    <header className="topbar-glass" data-tauri-drag-region onMouseDown={handleHeaderMouseDown}>
      <div className="glass-chip shrink-0" data-tauri-drag-region>
        <div
          className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
          data-tauri-drag-region
          style={{
            background: 'linear-gradient(135deg, var(--accent), #7c3aed)',
            boxShadow: '0 4px 12px rgba(212, 98, 43, 0.35)',
          }}
        >
          <i className="fa-solid fa-brain text-white text-sm" data-tauri-drag-region></i>
        </div>
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <span className="font-display font-bold text-[15px] leading-none whitespace-nowrap" data-tauri-drag-region style={{ color: 'var(--charcoal)' }}>
            AtelierOS
          </span>
          <span className="topbar-beta-pill" data-testid="beta-badge" data-tauri-drag-region>
            BETA
          </span>
        </div>
      </div>

      <div className="flex-1 min-w-[16px] h-full" data-tauri-drag-region />

      <div className="topbar-scroll" data-no-drag="true">
        <button className="btn btn-accent whitespace-nowrap" onClick={openDispatch}>
          <i className="fa-solid fa-paper-plane text-[11px]"></i>
          <span>Dispatch Task</span>
        </button>

        <div className="glass-chip">
          <button
            className={`btn whitespace-nowrap ${isListening ? 'active' : ''}`}
            style={{ border: 'none', background: isListening ? 'var(--danger)' : 'transparent', color: isListening ? 'white' : 'var(--charcoal)', boxShadow: isListening ? '0 4px 12px rgba(220, 38, 38, 0.3)' : 'none' }}
            onClick={toggleListening}
          >
            <i className={`fa-solid ${isListening ? 'fa-wave-square' : 'fa-microphone'} text-[11px]`}></i>
            <span>{isListening ? 'Listening...' : 'Speak'}</span>
          </button>
        </div>

        <div className="glass-chip">
          {([
            ['office', 'fa-building', 'Office'],
            ['ceo', 'fa-brain', 'CEO Brain'],
            ['2d', 'fa-vector-square', '2D'],
            ['top', 'fa-cube', '3D'],
          ] as const).map(([v, icon, label]) => {
            const is2D = v === '2d';
            const is3D = v === 'top';
            const isAct = !ceoViewActive && (is2D ? viewMode === '2d' : is3D ? viewMode === '3d' : view === v && viewMode === '3d');
            const clickTarget = is2D ? '2d' : is3D ? 'office' : v;
            
            return (
              <button
                key={v}
                data-testid={is2D ? 'mode-2d-btn' : is3D ? 'mode-3d-btn' : undefined}
                className={is2D && isAct ? 'btn-mode-2d-active whitespace-nowrap' : 'whitespace-nowrap'}
                style={{
                  padding: '5px 9px',
                  border: 'none',
                  background: is2D && isAct ? '#7c3aed' : isAct ? (v === 'ceo' ? '#7c3aed' : 'var(--accent)') : 'transparent',
                  color: isAct ? '#ffffff' : v === 'ceo' ? '#c084fc' : 'var(--charcoal-2)',
                  fontSize: '11px',
                  borderRadius: '7px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  transition: 'all 0.2s',
                  boxShadow: is2D && isAct
                    ? '0 2px 10px rgba(124, 58, 237, 0.5)'
                    : isAct
                      ? '0 2px 10px rgba(212, 98, 43, 0.42)'
                      : 'none',
                }}
                onClick={(e) => setView(clickTarget, { x: e.clientX, y: e.clientY })}
              >
                <i className={`fa-solid ${icon} text-[10px]`}></i> {label}
              </button>
            );
          })}
          {onToggleCeoView && (
            <button
              type="button"
              data-testid="ceo-view-btn"
              aria-pressed={ceoViewActive}
              onClick={onToggleCeoView}
              className="whitespace-nowrap"
              style={{
                padding: '5px 10px',
                border: ceoViewActive ? '1px solid rgba(251, 191, 36, 0.55)' : '1px solid transparent',
                background: ceoViewActive ? 'linear-gradient(135deg, #d97706, #b45309)' : 'transparent',
                color: ceoViewActive ? '#ffffff' : '#fbbf24',
                fontSize: '11px',
                borderRadius: '7px',
                cursor: 'pointer',
                fontWeight: 700,
                letterSpacing: '0.04em',
                transition: 'all 0.2s',
                boxShadow: ceoViewActive ? '0 2px 12px rgba(217, 119, 6, 0.5)' : 'none',
              }}
              title="Enter CEO First-Person Exploration Mode (WASD + Mouse Look + E)"
            >
              <i className="fa-solid fa-person-walking text-[10px]"></i> CEO VIEW
            </button>
          )}
        </div>

        <div className="glass-chip">
          <span className="text-[11px] font-medium" style={{ color: 'var(--charcoal-3)' }}>Brand</span>
          <div className="w-6 h-6 rounded-md border-2 cursor-pointer transition-transform hover:scale-110" style={{ background: brandColor, borderColor: 'var(--charcoal-3)' }} onClick={() => {
            const c = prompt("Enter color hex:", brandColor);
            if (c) setBrandColor(c);
          }}></div>
        </div>

        <div className="glass-chip">
          <button
            data-testid="labels-toggle-btn"
            aria-pressed={labelsVisible}
            className={`btn ${labelsVisible ? 'active' : ''}`}
            onClick={toggleLabels}
            style={{
              border: 'none',
              background: labelsVisible ? 'rgba(124, 58, 237, 0.86)' : 'transparent',
              color: labelsVisible ? '#ffffff' : 'var(--charcoal-3)',
              boxShadow: 'none',
            }}
            title={labelsVisible ? 'Hide room labels' : 'Show room labels'}
          >
            <i className={`fa-solid ${labelsVisible ? 'fa-tags' : 'fa-eye-slash'} text-[11px]`}></i>
            <span>Labels</span>
          </button>
          {toggleFullscreen2d && (
            <button
              data-testid="fullscreen-toggle-btn"
              aria-label={fullscreen2d ? 'Exit Full Screen' : 'Full Screen'}
              aria-pressed={fullscreen2d}
              className={`btn btn-icon ${fullscreen2d ? 'active' : ''}`}
              onClick={toggleFullscreen2d}
              style={{
                border: 'none',
                background: fullscreen2d ? '#7c3aed' : 'transparent',
                color: fullscreen2d ? '#fff' : undefined,
                boxShadow: 'none',
              }}
              title={fullscreen2d ? 'Exit Full Screen (F)' : 'Lock Full Screen Frame (F)'}
            >
              <i className={`fa-solid ${fullscreen2d ? 'fa-compress' : 'fa-expand'} text-[11px]`}></i>
            </button>
          )}
          <button className={`btn ${fireActive ? 'active' : ''}`} onClick={toggleFire} style={{ border: 'none', background: 'transparent', boxShadow: 'none' }}>
            <i className="fa-solid fa-route text-[11px]"></i><span>Fire</span>
          </button>
          {simTime && (
            <div ref={timePopoverRef} className="relative">
              <button
                type="button"
                data-testid="time-clock-pill"
                className="btn h-[34px] px-2.5 flex items-center gap-1.5 font-mono text-[11px]"
                onClick={() => setTimeMenuOpen(o => !o)}
                title={`Simulated Time: ${simTime.formattedTime} (${simTime.phaseLabel})`}
              >
                <i className={`fa-solid ${phaseIcon} text-[11px]`} style={{ color: phaseColor }} />
                <span>{simTime.formattedTime}</span>
              </button>
              {timeMenuOpen && (
                <div
                  data-testid="time-popover"
                  className="absolute right-0 top-[42px] w-[268px] p-3 rounded-xl z-[140] border"
                  style={{
                    borderColor: 'var(--glass-border)',
                    background: 'rgba(18, 15, 14, 0.96)',
                    backdropFilter: 'blur(20px)',
                    WebkitBackdropFilter: 'blur(20px)',
                    boxShadow: '0 20px 48px rgba(0, 0, 0, 0.72)',
                  }}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="text-[12px] font-mono font-bold" style={{ color: 'var(--charcoal)' }}>
                        {simTime.formattedTime} · {simTime.phaseLabel}
                      </div>
                      <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        Day {simTime.dayCount} · {simTime.isNightShiftHours ? 'Night Shift Active' : 'Day Shift Active'}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="time-pause-btn"
                      className="btn btn-icon"
                      onClick={() => onToggleTimePause?.()}
                      title={simTime.paused ? 'Resume Simulation Clock' : 'Pause Simulation Clock'}
                    >
                      <i className={`fa-solid ${simTime.paused ? 'fa-play' : 'fa-pause'} text-[10px]`} />
                    </button>
                  </div>
                  <input
                    data-testid="time-scrubber"
                    type="range"
                    min={0}
                    max={1439}
                    step={5}
                    value={Math.floor(simTime.minutesOfDay)}
                    onChange={(e) => onSetTimeMinutes?.(Number(e.target.value))}
                    className="w-full accent-[#D4622B] cursor-pointer mb-2.5"
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    {DAY_PHASE_PRESETS.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`phase-preset-${p.id}`}
                        onClick={() => onSetDayPhase?.(p.id)}
                        className="px-2 py-1 rounded-md text-[10px] font-semibold border transition-all text-center"
                        style={{
                          borderColor: simTime.phase === p.id ? p.badgeColor : 'var(--line-soft)',
                          background: simTime.phase === p.id ? 'rgba(255,255,255,0.09)' : 'var(--surface-2)',
                          color: 'var(--charcoal)',
                        }}
                      >
                        {p.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <button className="btn btn-primary" onClick={openExport}><i className="fa-solid fa-file-arrow-down text-[11px]"></i><span>Export</span></button>
          <button className="btn btn-icon" onClick={openHelp}><i className="fa-solid fa-keyboard text-[11px]"></i></button>
          <button className="btn btn-icon" onClick={openSettings} title="Settings"><i className="fa-solid fa-gear text-[11px]"></i></button>
        </div>
      </div>

      {desktopMode && (
        <div className="glass-chip window-controls-group" data-no-drag="true">
          <button
            type="button"
            data-testid="win-minimize-btn"
            aria-label="Minimize window"
            title="Minimize"
            className="win-ctrl-btn"
            onClick={() => void minimizeDesktopWindow()}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="M1.5 5.25H8.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            data-testid="win-maximize-btn"
            aria-label={windowMaximized ? 'Restore window' : 'Maximize window'}
            title={windowMaximized ? 'Restore' : 'Maximize'}
            className="win-ctrl-btn"
            onClick={() => void toggleMaximizeDesktopWindow()}
          >
            {windowMaximized ? (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <rect x="2.75" y="1.25" width="6" height="6" rx="0.8" stroke="currentColor" strokeWidth="1.15" />
                <path d="M1.25 3.25V8.15C1.25 8.48 1.52 8.75 1.85 8.75H6.75" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <rect x="1.5" y="1.5" width="7" height="7" rx="0.8" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            )}
          </button>
          <button
            type="button"
            data-testid="win-close-btn"
            aria-label="Close window"
            title="Close"
            className="win-ctrl-btn win-ctrl-btn-close"
            onClick={() => void closeDesktopWindow()}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="M2 2L8 8M8 2L2 8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
    </header>
  );
};
```

#### `client/atelier-planner/src/features/workspace/hooks/useAtelier.ts` (`L1-L100` of `100`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `fd02be79d6ec30fbc5eee1f7dae2ee9f64b6a5fedafbcd55e1020e6e8f1f2650` · **LF SHA-256:** `fd02be79d6ec30fbc5eee1f7dae2ee9f64b6a5fedafbcd55e1020e6e8f1f2650`

```ts
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { AtelierEngine } from '../../canvas/engine/AtelierEngine';
import type { PlacedItemMeta } from '../../ai-agents/types';
import { ITEM_CATALOG } from '../../furniture/catalog';
import { loadOrInitializeWorkspace, resolveActiveWorkspaceId } from '../../../data/starter-workspace';

declare global {
  interface Window {
    /** Console diagnostics: window.atelierEngine.validateLayout() etc. (Quirk #5) */
    atelierEngine?: AtelierEngine;
  }
}

function loadInitialPreviewStats(): PlacedItemMeta[] {
  try {
    const wsId = resolveActiveWorkspaceId();
    const { record } = loadOrInitializeWorkspace(wsId);
    return record.items.map((item) => {
      const def = ITEM_CATALOG[item.type];
      return {
        id: item.id,
        type: item.type,
        name: item.config?.name ?? def?.name ?? item.type,
        position: { x: item.x, y: item.dy ?? 0, z: item.z },
        rotation: item.rotation ?? 0,
        price: def?.price ?? 0,
        seats: def?.seats ?? 0,
        role: item.role,
        ws: item.ws,
        status: item.status,
        config: item.config,
      };
    });
  } catch {
    return [];
  }
}

export function useAtelier(containerRef: RefObject<HTMLDivElement | null>) {
  const engineRef = useRef<AtelierEngine | null>(null);
  const [placedItems, setPlacedItems] = useState<PlacedItemMeta[]>(loadInitialPreviewStats);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ghostDegrees, setGhostDegrees] = useState(0);
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [sceneReady, setSceneReady] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let engine: AtelierEngine;
    try {
      engine = new AtelierEngine(container, {
        // Engine mutates its internal array in place — clone to trigger re-render.
        onStatsUpdate: (items) => setPlacedItems([...items]),
        onSelect: (id) => setSelectedId(id),
        // Live ghost yaw for the rotation HUD (Customize Mode placement).
        onGhostRotate: (degrees) => setGhostDegrees(degrees),
        onContextLost: () => setWebglContextLost(true),
        onContextRestored: () => setWebglContextLost(false),
        onEngineError: (message) => setEngineError(message),
        onSceneReady: () => setSceneReady(true),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to initialize 3D WebGL scene';
      queueMicrotask(() => setEngineError(message));
      return;
    }
    engineRef.current = engine;
    window.atelierEngine = engine;

    let resizeRaf = 0;
    const scheduleResize = () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        engine.resize();
      });
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(scheduleResize)
      : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', scheduleResize);

    return () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleResize);
      window.atelierEngine = undefined;
      engine.dispose();
      engineRef.current = null;
    };
  }, [containerRef]);

  return { engineRef, placedItems, selectedId, ghostDegrees, webglContextLost, engineError, sceneReady };
}
```

#### `client/atelier-planner/src/features/workspace/hooks/useGateway.ts` (`L1-L184` of `184`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `8762b4718e334e72b0b466de3e3aacf38c1a33ff0bf148dcd6e0805cc547d29d` · **LF SHA-256:** `8762b4718e334e72b0b466de3e3aacf38c1a33ff0bf148dcd6e0805cc547d29d`

```ts
import { useCallback, useEffect, useRef, useState } from 'react';
import { syncDesktopSetting } from '../../../platform/desktopBridge';

export interface GatewayMessage {
  type: 'agent_status' | 'terminal_log' | 'cognitive_step' | 'cognitive_complete' | 'approval_required';
  task_id: string;
  agent_id?: string;
  status?: string;
  log?: string;
  step?: string;
  message?: string;
  sub_task_id?: string;
  role?: string;
  command?: string;
}

export const DEFAULT_GATEWAY_URL = 'ws://127.0.0.1:8000/ws/cognitive';
const GATEWAY_ENABLED_KEY = 'atelier.gatewayEnabled.v1';
const GATEWAY_URL_KEY = 'atelier.gatewayUrl.v1';
const GATEWAY_CONFIG_EVENT = 'atelier:gateway-config';

export function sanitizeGatewayUrl(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocalHost =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1';
    if (parsed.protocol === 'wss:' || (parsed.protocol === 'ws:' && isLocalHost)) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function closeWebSocketSafely(socket: WebSocket | null): void {
  if (!socket) return;
  socket.onopen = null;
  socket.onclose = null;
  socket.onmessage = null;
  if (socket.readyState === WebSocket.CONNECTING) {
    // Closing synchronously while CONNECTING emits Chromium's "WebSocket is closed before the connection is established" warning.
    socket.onerror = () => { };
    socket.addEventListener('open', () => socket.close(), { once: true });
    return;
  }
  socket.onerror = null;
  if (socket.readyState === WebSocket.OPEN) {
    socket.close();
  }
}

export function getGatewayConfig(): { enabled: boolean; url: string } {
  let storedEnabled: string | null = null;
  let storedUrl: string | null = null;
  let queryGateway: string | null = null;
  try {
    if (typeof window !== 'undefined') {
      storedEnabled = window.localStorage?.getItem(GATEWAY_ENABLED_KEY) ?? null;
      storedUrl = window.localStorage?.getItem(GATEWAY_URL_KEY) ?? null;
      if (window.location?.search) {
        queryGateway = new URLSearchParams(window.location.search).get('gateway');
      }
    }
  } catch {
    // Ignore storage read failures
  }

  if (queryGateway === 'off') {
    return { enabled: false, url: sanitizeGatewayUrl(storedUrl) ?? DEFAULT_GATEWAY_URL };
  }

  const queryValid = sanitizeGatewayUrl(queryGateway);
  if (queryValid) {
    return { enabled: true, url: queryValid };
  }

  const url = sanitizeGatewayUrl(storedUrl) ?? DEFAULT_GATEWAY_URL;
  // Standalone local workspace mode stays offline unless explicitly enabled via Settings or ?gateway=<ws-url>.
  const enabled = storedEnabled === 'true';
  return { enabled, url };
}

export function setGatewayConfig(enabled: boolean, url?: string): void {
  syncDesktopSetting(GATEWAY_ENABLED_KEY, enabled ? 'true' : 'false');
  if (url !== undefined) {
    const valid = sanitizeGatewayUrl(url) ?? DEFAULT_GATEWAY_URL;
    syncDesktopSetting(GATEWAY_URL_KEY, valid);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GATEWAY_CONFIG_EVENT));
  }
}

export const useGateway = (onMessage: (msg: GatewayMessage) => void) => {
  const [socketConnected, setSocketConnected] = useState(false);
  const [configVersion, setConfigVersion] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const cbRef = useRef(onMessage);
  useEffect(() => {
    cbRef.current = onMessage;
  });

  useEffect(() => {
    const onConfigChange = () => setConfigVersion((v) => v + 1);
    window.addEventListener(GATEWAY_CONFIG_EVENT, onConfigChange);
    return () => window.removeEventListener(GATEWAY_CONFIG_EVENT, onConfigChange);
  }, []);

  const { enabled: gatewayEnabled, url: gatewayUrl } = getGatewayConfig();

  useEffect(() => {
    if (!gatewayEnabled) {
      closeWebSocketSafely(wsRef.current);
      wsRef.current = null;
      return;
    }

    let disposed = false;
    let retry = 0;
    let connectTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(gatewayUrl);
      } catch {
        setSocketConnected(false);
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        if (disposed) {
          closeWebSocketSafely(ws);
          return;
        }
        retry = 0;
        setSocketConnected(true);
      };
      ws.onclose = () => {
        setSocketConnected(false);
        if (!disposed) {
          const delayMs = Math.min(10_000, 1000 * 2 ** retry++);
          reconnectTimer = window.setTimeout(connect, delayMs);
        }
      };
      ws.onerror = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
      ws.onmessage = (e) => {
        try {
          cbRef.current(JSON.parse(e.data) as GatewayMessage);
        } catch (err) {
          console.error('WS parse error', err);
        }
      };
    };

    connectTimer = window.setTimeout(connect, 0);
    return () => {
      disposed = true;
      if (connectTimer !== null) window.clearTimeout(connectTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      closeWebSocketSafely(ws);
      wsRef.current = null;
    };
  }, [gatewayEnabled, gatewayUrl, configVersion]);

  const sendMessage = useCallback((msg: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  return { isConnected: gatewayEnabled && socketConnected, sendMessage };
};
```

#### `client/atelier-planner/src/platform/desktopBridge.ts` (`L1-L518` of `518`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `005bab5060037841f88ac84df9b555235ec43d6ba40ad7933dad8ed7d2df7382` · **LF SHA-256:** `df7bf86da66d88bfa92b28e8e681b7ad2b051bd21f10a0d0e91086156d1dc3dd`

```ts
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import Database from '@tauri-apps/plugin-sql';
import {
  ACTIVE_WORKSPACE_KEY,
  WORKSPACE_KEY_PREFIX,
  createStarterWorkspaceRecord,
  listPersistedWorkspaceIds,
  parseWorkspaceRecord,
  registerWorkspacePersistenceObserver,
  resolveActiveWorkspaceId,
  sanitizeWorkspaceId,
  workspaceStorageKey,
  writeWorkspaceRecordAtomic,
} from '../data/starter-workspace/workspacePersistence';
import type { PersistedWorkspaceRecord } from '../data/starter-workspace/types';

export const DESKTOP_DB_URL = 'sqlite:atelieros.db';
export const DESKTOP_SCHEMA_VERSION = 1;

const DESKTOP_SETTING_KEYS = [
  ACTIVE_WORKSPACE_KEY,
  'atelier.qualityTier.v1',
  'atelier.brainPreset.v1',
  'atelier.simTime.v1',
  'atelier.gatewayEnabled.v1',
  'atelier.gatewayUrl.v1',
] as const;

export interface DesktopRuntimeInfo {
  appName: string;
  appVersion: string;
  identifier: string;
  appDataDir: string;
  appConfigDir: string;
  sqliteDbUrl: string;
  sqliteDbExists: boolean;
  os: string;
  arch: string;
  debugBuild: boolean;
}

export interface DesktopRecoveryNotice {
  kind: 'restored_from_backup' | 'reseeded_starter';
  workspaceId: string;
  detail: string;
}

interface WorkspaceSqlRow {
  workspace_id: string;
  payload_json: string;
  updated_at: string;
}

interface WorkspaceBackupSqlRow {
  id: number;
  payload_json: string;
  created_at: string;
}

interface SettingSqlRow {
  key: string;
  value: string;
}

let dbInstancePromise: Promise<Database> | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let recoveryNotice: DesktopRecoveryNotice | null = null;
let cachedRuntimeInfo: DesktopRuntimeInfo | null = null;
let persistenceBootstrapped = false;

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getDesktopRecoveryNotice(): DesktopRecoveryNotice | null {
  return recoveryNotice;
}

export function clearDesktopRecoveryNotice(): void {
  recoveryNotice = null;
}

export function computeRecordChecksum(payload: string): string {
  // Fast FNV-1a 32-bit integrity digest for detecting truncated/corrupted JSON rows.
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

async function getDesktopDb(): Promise<Database> {
  if (!dbInstancePromise) {
    dbInstancePromise = Database.load(DESKTOP_DB_URL);
  }
  return dbInstancePromise;
}

function enqueueDbTask(task: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(task).catch((err) => {
    console.warn('[desktopBridge] SQLite write skipped/recovered:', err);
  });
  writeQueue = next;
  return next;
}

async function ensureSchemaMeta(db: Database): Promise<void> {
  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO schema_meta (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ['app_schema_version', String(DESKTOP_SCHEMA_VERSION), now],
  );
  let appVersion = '1.1.0';
  try {
    appVersion = await getVersion();
  } catch {
    // Fallback when running outside desktop bundle context
  }
  await db.execute(
    `INSERT INTO schema_meta (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ['app_version', appVersion, now],
  );
}

async function upsertWorkspaceRow(
  db: Database,
  record: PersistedWorkspaceRecord,
  backupReason?: string,
): Promise<void> {
  const payload = JSON.stringify(record);
  const checksum = computeRecordChecksum(payload);
  const safeId = sanitizeWorkspaceId(record.workspaceId);

  if (backupReason) {
    const existingRows = await db.select<WorkspaceSqlRow[]>(
      'SELECT workspace_id, payload_json, updated_at FROM workspaces WHERE workspace_id = $1 LIMIT 1',
      [safeId],
    );
    if (existingRows.length > 0 && existingRows[0].payload_json) {
      await db.execute(
        'INSERT INTO workspace_backups (workspace_id, reason, payload_json, created_at) VALUES ($1, $2, $3, $4)',
        [safeId, backupReason, existingRows[0].payload_json, new Date().toISOString()],
      );
      await db.execute(
        `DELETE FROM workspace_backups
         WHERE workspace_id = $1
           AND id NOT IN (
             SELECT id FROM workspace_backups WHERE workspace_id = $1 ORDER BY id DESC LIMIT 12
           )`,
        [safeId],
      );
    }
  }

  await db.execute(
    `INSERT INTO workspaces (
       workspace_id, preset, starter_preset_id, starter_preset_version,
       workspace_schema_version, item_count, payload_json, checksum,
       initialized_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT(workspace_id) DO UPDATE SET
       preset = excluded.preset,
       starter_preset_id = excluded.starter_preset_id,
       starter_preset_version = excluded.starter_preset_version,
       workspace_schema_version = excluded.workspace_schema_version,
       item_count = excluded.item_count,
       payload_json = excluded.payload_json,
       checksum = excluded.checksum,
       initialized_at = excluded.initialized_at,
       updated_at = excluded.updated_at`,
    [
      safeId,
      record.preset,
      record.initialization.starterPresetId,
      record.initialization.starterPresetVersion,
      record.initialization.workspaceSchemaVersion,
      record.items.length,
      payload,
      checksum,
      record.initialization.initializedAt,
      record.initialization.updatedAt,
    ],
  );
}

async function upsertSettingRow(db: Database, key: string, value: string): Promise<void> {
  await db.execute(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, new Date().toISOString()],
  );
}

async function recoverCorruptWorkspaceRow(
  db: Database,
  workspaceId: string,
  corruptPayload: string,
): Promise<void> {
  const safeId = sanitizeWorkspaceId(workspaceId);
  try {
    await invoke<string>('backup_workspace_database', { reason: 'corrupt_quarantine' });
  } catch {
    // Non-fatal if OS copy cannot run; SQLite quarantine still preserves payload
  }

  await db.execute(
    'INSERT INTO workspace_backups (workspace_id, reason, payload_json, created_at) VALUES ($1, $2, $3, $4)',
    [safeId, 'corrupt_quarantine', corruptPayload, new Date().toISOString()],
  );

  const backupCandidates = await db.select<WorkspaceBackupSqlRow[]>(
    `SELECT id, payload_json, created_at
     FROM workspace_backups
     WHERE workspace_id = $1 AND reason != 'corrupt_quarantine'
     ORDER BY id DESC
     LIMIT 5`,
    [safeId],
  );

  for (const candidate of backupCandidates) {
    const parsed = parseWorkspaceRecord(candidate.payload_json);
    if (parsed) {
      await upsertWorkspaceRow(db, parsed);
      writeWorkspaceRecordAtomic(parsed);
      recoveryNotice = {
        kind: 'restored_from_backup',
        workspaceId: safeId,
        detail: `Recovered workspace "${safeId}" from snapshot dated ${candidate.created_at}.`,
      };
      return;
    }
  }

  const seeded = createStarterWorkspaceRecord(safeId);
  await upsertWorkspaceRow(db, seeded);
  writeWorkspaceRecordAtomic(seeded);
  recoveryNotice = {
    kind: 'reseeded_starter',
    workspaceId: safeId,
    detail: `Corrupted layout data for "${safeId}" was quarantined and restored to Starter Workspace v1.`,
  };
}

function attachDesktopObservers(): void {
  registerWorkspacePersistenceObserver({
    onWorkspaceSaved: (record, reason) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        const db = await getDesktopDb();
        await upsertWorkspaceRow(db, record, reason);
      });
    },
    onWorkspaceReset: (record) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        const db = await getDesktopDb();
        await upsertWorkspaceRow(db, record, 'pre_reset');
      });
    },
    onActiveWorkspaceChanged: (workspaceId) => {
      if (!isTauriDesktop()) return;
      void enqueueDbTask(async () => {
        const db = await getDesktopDb();
        await upsertSettingRow(db, ACTIVE_WORKSPACE_KEY, workspaceId);
      });
    },
  });

  if (typeof window !== 'undefined') {
    const flushNow = () => {
      void flushDesktopPersistence();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushNow();
    });
  }
}

export async function bootstrapDesktopPersistence(timeoutMs = 2500): Promise<void> {
  if (persistenceBootstrapped) return;
  persistenceBootstrapped = true;

  if (!isTauriDesktop()) return;

  attachDesktopObservers();

  const runBootstrap = async () => {
    const db = await getDesktopDb();
    await ensureSchemaMeta(db);

    const settingRows = await db.select<SettingSqlRow[]>('SELECT key, value FROM app_settings');
    const settingsMap = new Map(settingRows.map((row) => [row.key, row.value]));

    for (const key of DESKTOP_SETTING_KEYS) {
      const fromDb = settingsMap.get(key);
      if (fromDb !== undefined) {
        window.localStorage.setItem(key, fromDb);
      } else {
        const fromLocal = window.localStorage.getItem(key);
        if (fromLocal !== null) {
          await upsertSettingRow(db, key, fromLocal);
        }
      }
    }

    const sqlRows = await db.select<WorkspaceSqlRow[]>(
      'SELECT workspace_id, payload_json, updated_at FROM workspaces',
    );
    const syncedWorkspaceIds = new Set<string>();

    for (const row of sqlRows) {
      const parsed = parseWorkspaceRecord(row.payload_json);
      if (!parsed) {
        await recoverCorruptWorkspaceRow(db, row.workspace_id, row.payload_json);
        syncedWorkspaceIds.add(sanitizeWorkspaceId(row.workspace_id));
        continue;
      }

      // Guard against partial item truncation on valid JSON envelope with empty payload mismatch
      writeWorkspaceRecordAtomic(parsed);
      syncedWorkspaceIds.add(parsed.workspaceId);
    }

    // Preserve any existing localStorage workspace records not yet recorded in SQLite.
    for (const localId of listPersistedWorkspaceIds()) {
      if (syncedWorkspaceIds.has(localId)) continue;
      const rawLocal = window.localStorage.getItem(workspaceStorageKey(localId));
      const parsedLocal = parseWorkspaceRecord(rawLocal);
      if (parsedLocal) {
        await upsertWorkspaceRow(db, parsedLocal, 'initial_migration');
        syncedWorkspaceIds.add(localId);
      }
    }

    // First-run desktop launch: seed default Starter Workspace v1 directly into SQLite + localStorage.
    const activeId = resolveActiveWorkspaceId();
    if (!syncedWorkspaceIds.has(activeId)) {
      const starter = createStarterWorkspaceRecord(activeId);
      writeWorkspaceRecordAtomic(starter);
      await upsertWorkspaceRow(db, starter);
      await upsertSettingRow(db, ACTIVE_WORKSPACE_KEY, activeId);
    }

    try {
      cachedRuntimeInfo = await invoke<DesktopRuntimeInfo>('get_desktop_runtime_info');
    } catch {
      cachedRuntimeInfo = null;
    }
  };

  try {
    await Promise.race([
      runBootstrap(),
      new Promise<void>((resolve) => {
        window.setTimeout(() => {
          console.warn('[desktopBridge] SQLite bootstrap timed out; continuing with synchronous cache.');
          resolve();
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    console.warn('[desktopBridge] Falling back to localStorage persistence:', err);
  }
}

export async function flushDesktopPersistence(): Promise<void> {
  if (!isTauriDesktop()) return;
  await writeQueue;
}

export function syncDesktopSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
  if (!isTauriDesktop()) return;
  void enqueueDbTask(async () => {
    const db = await getDesktopDb();
    await upsertSettingRow(db, key, value);
  });
}

export async function getDesktopRuntimeInfo(): Promise<DesktopRuntimeInfo | null> {
  if (!isTauriDesktop()) return null;
  try {
    cachedRuntimeInfo = await invoke<DesktopRuntimeInfo>('get_desktop_runtime_info');
    return cachedRuntimeInfo;
  } catch {
    return cachedRuntimeInfo;
  }
}

export async function createManualDatabaseBackup(reason = 'manual'): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  await flushDesktopPersistence();
  return invoke<string>('backup_workspace_database', { reason });
}

export async function setNativeDesktopFullscreen(fullscreen: boolean): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    await invoke<void>('set_window_fullscreen', { fullscreen });
    return true;
  } catch {
    return false;
  }
}

let desktopWindowRevealed = false;

/** Show the hidden main window on first painted UI frame without white/black flash. */
export async function revealDesktopWindow(): Promise<void> {
  if (!isTauriDesktop() || desktopWindowRevealed) return;
  desktopWindowRevealed = true;
  try {
    const win = getCurrentWindow();
    const visible = await win.isVisible();
    if (!visible) {
      await win.show();
    }
    await win.setFocus();
  } catch {
    // Rust setup failsafe handles fallback visibility if frontend invoke fails
  }
}

export async function minimizeDesktopWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await getCurrentWindow().minimize();
  } catch {
    // Ignore when window handle is closing
  }
}

export async function toggleMaximizeDesktopWindow(): Promise<boolean | null> {
  if (!isTauriDesktop()) return null;
  try {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return await win.isMaximized();
  } catch {
    return null;
  }
}

export async function closeDesktopWindow(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await getCurrentWindow().close();
  } catch {
    // Ignore close errors during shutdown
  }
}

export async function startDesktopWindowDragging(): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await getCurrentWindow().startDragging();
  } catch {
    // Ignore unsupported drag calls
  }
}

export async function isDesktopWindowMaximized(): Promise<boolean> {
  if (!isTauriDesktop()) return true;
  try {
    return await getCurrentWindow().isMaximized();
  } catch {
    return false;
  }
}

export function subscribeDesktopWindowMaximized(
  onChange: (maximized: boolean) => void,
): () => void {
  if (!isTauriDesktop()) return () => { };
  let active = true;
  let unlisten: (() => void) | null = null;
  const win = getCurrentWindow();

  const sync = () => {
    void win.isMaximized().then((maximized) => {
      if (active) onChange(maximized);
    }).catch(() => { });
  };
  sync();

  void win.onResized(() => {
    sync();
  }).then((fn) => {
    if (!active) {
      fn();
    } else {
      unlisten = fn;
    }
  }).catch(() => { });

  return () => {
    active = false;
    unlisten?.();
    unlisten = null;
  };
}

export function hasDesktopStorageKey(key: string): boolean {
  return key.startsWith(WORKSPACE_KEY_PREFIX) || DESKTOP_SETTING_KEYS.includes(key as (typeof DESKTOP_SETTING_KEYS)[number]);
}
```

#### `client/atelier-planner/src/data/starter-workspace/workspacePersistence.ts` (`L1-L304` of `304`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `da4153fdb957e0d56ad788074c86a0676618e5b510c3f5f8b57b2f368d6acfa0` · **LF SHA-256:** `eea23f99ffdf4c7dafe75d0b4f83c6f5cce933e009723c9537ac8aeedf67731e`

```ts
import type { LayoutPreset } from '../../features/canvas/architecture/RoomFurnisher';
import { ITEM_CATALOG } from '../../features/furniture/catalog';
import {
  buildStarterWorkspaceItems,
  STARTER_WORKSPACE_V1_MANIFEST,
} from './starterWorkspaceV1';
import {
  STARTER_PRESET_ID,
  STARTER_PRESET_VERSION,
  WORKSPACE_SCHEMA_VERSION,
  type PersistedWorkspaceItem,
  type PersistedWorkspaceRecord,
} from './types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export interface WorkspacePersistenceObserver {
  onWorkspaceSaved?: (record: PersistedWorkspaceRecord, reason?: string) => void;
  onWorkspaceReset?: (record: PersistedWorkspaceRecord) => void;
  onActiveWorkspaceChanged?: (workspaceId: string) => void;
}

export const ACTIVE_WORKSPACE_KEY = 'atelier.activeWorkspaceId.v1';
export const WORKSPACE_KEY_PREFIX = 'atelier.workspace.v1.';
const DEFAULT_WORKSPACE_ID = 'default';

let persistenceObserver: WorkspacePersistenceObserver | null = null;

export function registerWorkspacePersistenceObserver(
  observer: WorkspacePersistenceObserver | null,
): void {
  persistenceObserver = observer;
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access failures in restricted environments
  }
  return null;
}

export function sanitizeWorkspaceId(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_');
  return safe.length > 0 ? safe.slice(0, 48) : DEFAULT_WORKSPACE_ID;
}

export function resolveActiveWorkspaceId(storage: StorageLike | null = getBrowserStorage()): string {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const fromUrl = new URLSearchParams(window.location.search).get('workspace');
      if (fromUrl && fromUrl.trim().length > 0) {
        const sanitized = sanitizeWorkspaceId(fromUrl);
        storage?.setItem(ACTIVE_WORKSPACE_KEY, sanitized);
        return sanitized;
      }
    }
    const stored = storage?.getItem(ACTIVE_WORKSPACE_KEY);
    if (stored && stored.trim().length > 0) {
      return sanitizeWorkspaceId(stored);
    }
  } catch {
    // Fallback cleanly
  }
  return DEFAULT_WORKSPACE_ID;
}

export function setActiveWorkspaceId(
  workspaceId: string,
  storage: StorageLike | null = getBrowserStorage(),
): string {
  const safe = sanitizeWorkspaceId(workspaceId);
  try {
    storage?.setItem(ACTIVE_WORKSPACE_KEY, safe);
  } catch {
    // Ignore quota errors
  }
  persistenceObserver?.onActiveWorkspaceChanged?.(safe);
  return safe;
}

export function workspaceStorageKey(workspaceId: string): string {
  return `${WORKSPACE_KEY_PREFIX}${sanitizeWorkspaceId(workspaceId)}`;
}

function isValidPersistedItem(raw: unknown): raw is PersistedWorkspaceItem {
  if (!raw || typeof raw !== 'object') return false;
  const item = raw as Partial<PersistedWorkspaceItem>;
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    typeof item.type === 'string' &&
    Boolean(ITEM_CATALOG[item.type]) &&
    typeof item.x === 'number' &&
    Number.isFinite(item.x) &&
    typeof item.z === 'number' &&
    Number.isFinite(item.z) &&
    typeof item.rotation === 'number' &&
    Number.isFinite(item.rotation)
  );
}

export function parseWorkspaceRecord(raw: string | null): PersistedWorkspaceRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceRecord>;
    if (
      !parsed ||
      typeof parsed.workspaceId !== 'string' ||
      !parsed.initialization ||
      parsed.initialization.initialized !== true ||
      !Array.isArray(parsed.items)
    ) {
      return null;
    }

    const seenIds = new Set<string>();
    const validItems: PersistedWorkspaceItem[] = [];
    for (const entry of parsed.items) {
      if (!isValidPersistedItem(entry) || seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      validItems.push({
        id: entry.id,
        type: entry.type,
        x: entry.x,
        z: entry.z,
        rotation: entry.rotation,
        dy: typeof entry.dy === 'number' && Number.isFinite(entry.dy) ? entry.dy : 0,
        ws: Boolean(entry.ws),
        role: typeof entry.role === 'string' ? entry.role : undefined,
        status: entry.status,
        config: entry.config ? { ...entry.config } : undefined,
      });
    }

    return {
      workspaceId: sanitizeWorkspaceId(parsed.workspaceId),
      preset: parsed.preset ?? 'default',
      initialization: {
        initialized: true,
        starterPresetId: String(parsed.initialization.starterPresetId || STARTER_PRESET_ID),
        starterPresetVersion: String(parsed.initialization.starterPresetVersion || STARTER_PRESET_VERSION),
        workspaceSchemaVersion: Number(parsed.initialization.workspaceSchemaVersion || WORKSPACE_SCHEMA_VERSION),
        initializedAt: String(parsed.initialization.initializedAt || new Date().toISOString()),
        updatedAt: String(parsed.initialization.updatedAt || new Date().toISOString()),
      },
      items: validItems,
    };
  } catch {
    return null;
  }
}

export function writeWorkspaceRecordAtomic(
  record: PersistedWorkspaceRecord,
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!storage) return false;
  const key = workspaceStorageKey(record.workspaceId);
  const nextRecord: PersistedWorkspaceRecord = {
    ...record,
    workspaceId: sanitizeWorkspaceId(record.workspaceId),
    initialization: {
      ...record.initialization,
      initialized: true,
      updatedAt: new Date().toISOString(),
    },
  };
  try {
    const serialized = JSON.stringify(nextRecord);
    storage.setItem(key, serialized);
    const verified = parseWorkspaceRecord(storage.getItem(key));
    return verified !== null && verified.items.length === nextRecord.items.length;
  } catch {
    return false;
  }
}

export function createStarterWorkspaceRecord(workspaceId: string): PersistedWorkspaceRecord {
  const now = new Date().toISOString();
  return {
    workspaceId: sanitizeWorkspaceId(workspaceId),
    preset: 'default',
    initialization: {
      initialized: true,
      starterPresetId: STARTER_WORKSPACE_V1_MANIFEST.presetId,
      starterPresetVersion: STARTER_WORKSPACE_V1_MANIFEST.presetVersion,
      workspaceSchemaVersion: STARTER_WORKSPACE_V1_MANIFEST.workspaceSchemaVersion,
      initializedAt: now,
      updatedAt: now,
    },
    items: buildStarterWorkspaceItems(),
  };
}

/**
 * Idempotent workspace initializer:
 * - Genuinely fresh workspaces (no existing valid record or initialized !== true) receive
 *   Starter Workspace v1 atomically on first open.
 * - Existing initialized workspaces are NEVER overwritten automatically, even if a future
 *   starter preset version or schema version ships.
 */
export function loadOrInitializeWorkspace(
  workspaceId = resolveActiveWorkspaceId(),
  storage: StorageLike | null = getBrowserStorage(),
): { record: PersistedWorkspaceRecord; wasFreshlySeeded: boolean } {
  const safeId = sanitizeWorkspaceId(workspaceId);
  const existing = storage ? parseWorkspaceRecord(storage.getItem(workspaceStorageKey(safeId))) : null;
  if (existing) {
    return { record: existing, wasFreshlySeeded: false };
  }

  const seeded = createStarterWorkspaceRecord(safeId);
  writeWorkspaceRecordAtomic(seeded, storage);
  return { record: seeded, wasFreshlySeeded: true };
}

export function saveWorkspaceItems(
  workspaceId: string,
  preset: LayoutPreset,
  items: PersistedWorkspaceItem[],
  storage: StorageLike | null = getBrowserStorage(),
): PersistedWorkspaceRecord {
  const safeId = sanitizeWorkspaceId(workspaceId);
  const existing = storage ? parseWorkspaceRecord(storage.getItem(workspaceStorageKey(safeId))) : null;
  const now = new Date().toISOString();
  const deduped: PersistedWorkspaceItem[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item?.id || seen.has(item.id) || !ITEM_CATALOG[item.type]) continue;
    seen.add(item.id);
    deduped.push({
      id: item.id,
      type: item.type,
      x: item.x,
      z: item.z,
      rotation: item.rotation,
      dy: item.dy,
      ws: item.ws,
      role: item.role,
      status: item.status,
      config: item.config ? { ...item.config } : undefined,
    });
  }

  const record: PersistedWorkspaceRecord = {
    workspaceId: safeId,
    preset,
    initialization: existing?.initialization ?? {
      initialized: true,
      starterPresetId: STARTER_PRESET_ID,
      starterPresetVersion: STARTER_PRESET_VERSION,
      workspaceSchemaVersion: WORKSPACE_SCHEMA_VERSION,
      initializedAt: now,
      updatedAt: now,
    },
    items: deduped,
  };
  writeWorkspaceRecordAtomic(record, storage);
  persistenceObserver?.onWorkspaceSaved?.(record);
  return record;
}

export function listPersistedWorkspaceIds(
  storage: StorageLike | null = getBrowserStorage(),
): string[] {
  if (!storage) return [];
  const ids: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(WORKSPACE_KEY_PREFIX)) {
      ids.push(key.slice(WORKSPACE_KEY_PREFIX.length));
    }
  }
  return ids.sort();
}

export function resetPersistedWorkspaceToStarter(
  workspaceId: string,
  preset: LayoutPreset = 'default',
  items?: PersistedWorkspaceItem[],
  storage: StorageLike | null = getBrowserStorage(),
): PersistedWorkspaceRecord {
  const safeId = sanitizeWorkspaceId(workspaceId);
  const base = createStarterWorkspaceRecord(safeId);
  const record: PersistedWorkspaceRecord = {
    ...base,
    preset,
    items: items ?? base.items,
  };
  writeWorkspaceRecordAtomic(record, storage);
  persistenceObserver?.onWorkspaceReset?.(record);
  return record;
}
```

#### `client/atelier-planner/src/features/simulation/qualitySettings.ts` (`L1-L116` of `116`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `bf18de1960412d07518d83038647d5bface04a37e83ab6ca6f7f1c293597c1ee` · **LF SHA-256:** `bf18de1960412d07518d83038647d5bface04a37e83ab6ca6f7f1c293597c1ee`

```ts
export type QualityTier = 'eco' | 'balanced' | 'ultra';

export interface QualityTierConfig {
  id: QualityTier;
  label: string;
  badge?: string;
  description: string;
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  bloomEnabled: boolean;
  bloomStrength: number;
  waterReflection: number;
  forestDensity: number;
  grassCount: number;
  cloudsEnabled: boolean;
  physicalGlass: boolean;
  ambientAnimated: boolean;
}

export const QUALITY_TIER_CONFIGS: Record<QualityTier, QualityTierConfig> = {
  eco: {
    id: 'eco',
    label: 'Eco',
    badge: 'Low Power',
    description: 'Lowest battery and GPU load for integrated graphics, virtual displays, and long idle sessions.',
    maxPixelRatio: 1,
    shadowMapSize: 512,
    shadowsEnabled: false,
    bloomEnabled: false,
    bloomStrength: 0,
    waterReflection: 0.14,
    forestDensity: 0.55,
    grassCount: 360,
    cloudsEnabled: false,
    physicalGlass: false,
    ambientAnimated: false,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    badge: 'Recommended',
    description: 'Default desktop profile: sharp visuals, demand-driven idle GPU, and smooth interactive framing.',
    maxPixelRatio: 1.25,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.24,
    waterReflection: 0.24,
    forestDensity: 0.75,
    grassCount: 720,
    cloudsEnabled: true,
    physicalGlass: false,
    ambientAnimated: true,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    badge: 'High Quality',
    description: 'Full 2048px soft shadows, dense campus foliage, physical clearcoat glass, and full bloom.',
    maxPixelRatio: 2,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    bloomEnabled: true,
    bloomStrength: 0.34,
    waterReflection: 0.42,
    forestDensity: 1.0,
    grassCount: 1450,
    cloudsEnabled: true,
    physicalGlass: true,
    ambientAnimated: true,
  },
};

export const QUALITY_TIER_LIST: readonly QualityTierConfig[] = [
  QUALITY_TIER_CONFIGS.eco,
  QUALITY_TIER_CONFIGS.balanced,
  QUALITY_TIER_CONFIGS.ultra,
];

const STORAGE_KEY = 'atelier.qualityTier.v1';
const MIGRATED_DEFAULT_KEY = 'atelier.qualityTier.migratedV2';

export function normalizeQualityTier(raw: unknown): QualityTier {
  if (raw === 'eco' || raw === 'balanced' || raw === 'ultra') return raw;
  if (raw === 'medium') return 'balanced';
  if (raw === 'high') return 'ultra';
  return 'balanced';
}

export function loadSavedQualityTier(): QualityTier {
  if (typeof window === 'undefined') return 'balanced';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return 'balanced';
    // Migrate untouched v1.0 default ('high') once to 'balanced' so upgraded laptops benefit immediately
    if (raw === 'high' && !window.localStorage.getItem(MIGRATED_DEFAULT_KEY)) {
      window.localStorage.setItem(STORAGE_KEY, 'balanced');
      window.localStorage.setItem(MIGRATED_DEFAULT_KEY, '1');
      return 'balanced';
    }
    return normalizeQualityTier(raw);
  } catch {
    return 'balanced';
  }
}

export function saveQualityTier(tier: QualityTier): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, tier);
    window.localStorage.setItem(MIGRATED_DEFAULT_KEY, '1');
  } catch {
    // ignore storage quota / private mode
  }
}
```

#### `client/atelier-planner/src/styles/index.css` (`L1-L347` of `347`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `2baa10a14cdff7d4d72eb982345c08622293ff730e59610b0017652ba7233867` · **LF SHA-256:** `692f59ee52826621504b8c3a506b3335e92ac095beab1995b0513e5f1a329dc5`

```css
@import './pixel-theme.css';

@tailwind base;
@tailwind components;
@tailwind utilities;

:root {
  /* Unified AtelierOS Dark Translucent Design Tokens (3D & 2D Chrome Parity) */
  --bg: #141110;
  --bg-2: #1e1816;
  --surface: rgba(24, 19, 18, 0.78);
  --surface-2: rgba(32, 25, 22, 0.80);

  --charcoal: #f5ede4;
  --charcoal-2: #d8cac0;
  --charcoal-3: #a89688;

  --line: rgba(118, 88, 72, 0.42);
  --line-soft: rgba(118, 88, 72, 0.28);

  --accent: #d4622b;
  --accent-rgb: 212, 98, 43;
  --accent-2: #be5321;
  --accent-soft: rgba(212, 98, 43, 0.22);

  --brain-accent: #a855f7;
  --brain-glow: rgba(168, 85, 247, 0.35);
  --success: #34d399;
  --warn: #fbbf24;
  --danger: #ef4444;

  --glass-bg: rgba(22, 18, 17, 0.72);
  --glass-bg-soft: rgba(28, 22, 20, 0.78);
  --glass-border: rgba(244, 232, 220, 0.14);
  --glass-blur: 16px;
  --chip-bg: rgba(22, 18, 17, 0.68);
  --chip-blur: 18px;
  --block-radius: 14px;
  --block-shadow: 0 14px 36px rgba(0, 0, 0, 0.46), inset 0 1px 0 rgba(255, 255, 255, 0.08);

  /* Compatibility aliases */
  --tech-cyan: #38bdf8;
  --tech-purple: var(--brain-accent);
  --oat: var(--bg);
  --oat-dark: var(--bg-2);
}

* { box-sizing: border-box; }
html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
body { font-family: 'Manrope', sans-serif; background: var(--bg); color: var(--charcoal); overflow: hidden; font-size: 13px; -webkit-font-smoothing: antialiased; }
.font-display { font-family: 'Archivo', sans-serif; letter-spacing: -0.02em; }
.font-mono { font-family: 'JetBrains Mono', monospace; }

.blueprint-grid {
  background-color: var(--bg);
  background-image:
    linear-gradient(rgba(244, 232, 220, 0.025) 1px, transparent 1px),
    linear-gradient(90deg, rgba(244, 232, 220, 0.025) 1px, transparent 1px),
    linear-gradient(rgba(244, 232, 220, 0.05) 1px, transparent 1px),
    linear-gradient(90deg, rgba(244, 232, 220, 0.05) 1px, transparent 1px);
  background-size: 24px 24px, 24px 24px, 120px 120px, 120px 120px;
  background-position: -1px -1px;
}

.meter { height: 6px; background: rgba(255, 255, 255, 0.08); border-radius: 3px; overflow: hidden; position: relative; }
.meter-fill { height: 100%; background: linear-gradient(90deg, var(--accent), var(--brain-accent)); transition: width 0.6s cubic-bezier(0.4, 0, 0.2, 1); position: relative; }
.meter-fill::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent); animation: shimmer 2.5s infinite; }
@keyframes shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(200%); } }

/* Unified Dark Translucent Buttons */
.btn {
  display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px;
  border: 1px solid var(--line); background: rgba(36, 29, 26, 0.85); color: var(--charcoal);
  font-family: 'Manrope', sans-serif; font-size: 12px; font-weight: 600; border-radius: 7px;
  cursor: pointer; transition: all 0.18s; white-space: nowrap; backdrop-filter: blur(10px);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
}
.btn:hover { background: rgba(52, 41, 35, 0.95); border-color: #63473b; color: #ffffff; }
.btn.active { background: #3e2d26; border-color: #7c5848; color: #ffffff; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35); }
.btn-primary { background: #2b221e; color: #ffffff; border-color: var(--line); }
.btn-primary:hover { background: #3d302a; color: #ffffff; border-color: #63473b; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45); }
.btn-accent { background: var(--accent); color: #ffffff; border-color: #e5723a; box-shadow: 0 4px 16px rgba(212, 98, 43, 0.42); }
.btn-accent:hover { background: var(--accent-2); color: #ffffff; border-color: var(--accent); box-shadow: 0 6px 20px rgba(212, 98, 43, 0.58); }
.btn-icon { width: 34px; height: 34px; padding: 0; justify-content: center; }

.btn-mode-2d-active {
  background: #7c3aed !important;
  border-color: #9333ea !important;
  color: #ffffff !important;
  box-shadow: 0 2px 12px rgba(124, 58, 237, 0.55) !important;
}

/* Shared Glass Surfaces & Floating HUDs */
.panel { background: var(--surface); backdrop-filter: blur(var(--glass-blur)); -webkit-backdrop-filter: blur(var(--glass-blur)); border: 1px solid var(--glass-border); box-shadow: var(--block-shadow); }
.panel-section { padding: 16px; border-bottom: 1px solid var(--line-soft); }
.panel-section.scroll { overflow-y: auto; flex: 1; }
.panel-title { font-family: 'Archivo', sans-serif; font-size: 10px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--charcoal-3); margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; }

.hud {
  position: absolute;
  background: linear-gradient(165deg, rgba(255, 255, 255, 0.06), transparent 48%), var(--glass-bg);
  backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  padding: 10px 14px;
  box-shadow: var(--block-shadow);
  color: var(--charcoal);
}
.hud-tl { top: 74px; left: 268px; }
.hud-tr { top: 74px; right: 328px; }
.hud-bl { bottom: 14px; left: 268px; }
.hud-bc { bottom: 14px; left: 50%; transform: translateX(-50%); }

.stat-row { display: flex; justify-content: space-between; align-items: baseline; padding: 5px 0; border-bottom: 1px solid rgba(118, 88, 72, 0.2); }
.stat-row:last-child { border-bottom: none; }
.stat-label { font-size: 11.5px; color: var(--charcoal-3); font-weight: 500; }
.stat-value { font-family: 'Archivo', sans-serif; font-weight: 700; color: var(--charcoal); font-size: 13px; }

.scroll-thin::-webkit-scrollbar { width: 4px; }
.scroll-thin::-webkit-scrollbar-track { background: transparent; }
.scroll-thin::-webkit-scrollbar-thumb { background: rgba(168, 150, 136, 0.4); border-radius: 2px; }

.item-card {
  display: flex; align-items: center; gap: 10px; padding: 9px 10px;
  border: 1px solid var(--line); border-radius: 8px; background: rgba(34, 27, 24, 0.72);
  color: var(--charcoal); cursor: pointer; transition: all 0.18s; text-align: left;
}
.item-card:hover { border-color: #7c5848; background: rgba(48, 38, 34, 0.92); transform: translateX(2px); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35); }
.item-card.active { border-color: var(--accent); background: var(--accent-soft); box-shadow: 0 0 0 2px var(--accent-soft); }
.item-icon { width: 34px; height: 34px; background: rgba(255, 255, 255, 0.06); border-radius: 6px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: var(--charcoal-2); transition: all 0.2s; }
.item-card.active .item-icon { background: var(--accent); color: white; }

.template-card { padding: 12px 10px; border: 1px solid var(--line); border-radius: 9px; cursor: pointer; transition: all 0.2s; background: rgba(34, 27, 24, 0.72); color: var(--charcoal); text-align: left; width: 100%; }
.template-card:hover { border-color: #7c5848; transform: translateY(-1px); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35); }
.template-card.active { border-color: var(--accent); background: var(--accent-soft); }

.export-modal { position: fixed; inset: 0; background: rgba(10, 8, 7, 0.72); backdrop-filter: blur(12px); display: none; align-items: center; justify-content: center; z-index: 100; opacity: 0; transition: opacity 0.3s; }
.export-modal.open { display: flex; opacity: 1; }
.export-sheet { background: rgba(24, 19, 18, 0.96); color: var(--charcoal); border: 1px solid var(--glass-border); border-radius: 14px; padding: 28px; width: 540px; max-width: 92vw; max-height: 92vh; overflow: auto; box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6); }
.export-sheet select option { background: #1c1715; color: #f5ede4; }

.toast { position: fixed; bottom: 74px; left: 50%; transform: translateX(-50%) translateY(calc(100% + 90px)); background: rgba(24, 19, 18, 0.94); color: var(--charcoal); border: 1px solid var(--glass-border); padding: 11px 18px; border-radius: 10px; font-size: 12px; font-weight: 500; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55); z-index: 200; transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.25s ease; opacity: 0; pointer-events: none; display: flex; align-items: center; gap: 8px; }
.toast.show { transform: translateX(-50%) translateY(0); opacity: 1; }

.workspace { display: grid; grid-template-columns: 240px 1fr 300px; height: 100%; min-height: 0; }
.panel-left { border-right: 1px solid var(--line); overflow-y: auto; background: var(--surface); backdrop-filter: blur(20px); }
.panel-right { border-left: 1px solid var(--line); overflow: hidden; background: var(--surface); backdrop-filter: blur(20px); }
.stage { position: relative; min-width: 0; min-height: 0; background-color: var(--bg); }
.stage > canvas { position: absolute; inset: 0; }

/* Unified Glass Cards, Chips, Sidebar Nav & CEO Badge across 3D and 2D */
.glass-surface {
  background: linear-gradient(165deg, rgba(255, 255, 255, 0.06), transparent 45%), var(--glass-bg);
  backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  border: 1px solid var(--glass-border);
  box-shadow: var(--block-shadow);
  color: var(--charcoal);
}
.glass-card {
  background: linear-gradient(165deg, rgba(255, 255, 255, 0.06), transparent 45%), var(--glass-bg);
  backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  border: 1px solid var(--glass-border);
  border-radius: var(--block-radius);
  box-shadow: var(--block-shadow);
  color: var(--charcoal);
  padding: 14px;
  flex-shrink: 0;
}
.glass-chip {
  background: linear-gradient(165deg, rgba(255, 255, 255, 0.06), transparent 45%), var(--chip-bg);
  backdrop-filter: blur(var(--chip-blur)) saturate(150%);
  -webkit-backdrop-filter: blur(var(--chip-blur)) saturate(150%);
  border: 1px solid var(--glass-border);
  border-radius: 11px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: var(--charcoal);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
}

.nav-item-pixel {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--charcoal-2);
  transition: all 0.16s ease;
  width: 100%;
  text-align: left;
  background: transparent;
  border: 1px solid transparent;
  cursor: pointer;
}
.nav-item-pixel:hover { background: rgba(45, 36, 32, 0.7); color: #ffffff; }
.nav-item-pixel.active {
  background: rgba(56, 39, 31, 0.85);
  border-color: rgba(212, 98, 43, 0.42);
  color: #ffffff;
  font-weight: 600;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
.nav-item-pixel.brain { color: #c084fc; }

.dept-item-pixel {
  display: flex; align-items: center; justify-content: space-between;
  padding: 6px 10px; border-radius: 7px; font-size: 11px; color: var(--charcoal-2);
  transition: background 0.15s ease;
}
.dept-item-pixel:hover { background: rgba(42, 33, 29, 0.6); }

.ceo-profile-card {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 13px;
  border-radius: 12px;
  background: linear-gradient(165deg, rgba(255, 255, 255, 0.06), transparent 45%), var(--glass-bg);
  backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(145%);
  border: 1px solid var(--glass-border);
  box-shadow: var(--block-shadow);
}
.ceo-avatar-badge {
  width: 38px; height: 38px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  background: radial-gradient(circle, #581c87 0%, #1e0b36 100%);
  border: 1.5px solid #a855f7;
  box-shadow: 0 0 14px rgba(168, 85, 247, 0.45);
  color: #e9d5ff; font-size: 16px; flex-shrink: 0;
}

.workspace-full { position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
.stage-full { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 0; }

.topbar-glass {
  position: absolute; top: 0; left: 0; right: 0; height: 54px;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 0 12px; z-index: 50; background: transparent; border: none;
  pointer-events: auto; user-select: none; -webkit-user-select: none;
}
.topbar-glass > * { pointer-events: auto; }
.topbar-scroll {
  display: flex; align-items: center; gap: 6px; min-width: 0;
  overflow-x: auto; scrollbar-width: none; -ms-overflow-style: none;
}
.topbar-scroll::-webkit-scrollbar { display: none; }
.topbar-beta-pill {
  font-family: 'JetBrains Mono', monospace;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.12em;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 999px;
  text-transform: uppercase;
  color: #f3e8ff;
  background: rgba(124, 58, 237, 0.24);
  border: 1px solid rgba(168, 85, 247, 0.42);
}
.window-controls-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  flex-shrink: 0;
}
.win-ctrl-btn {
  width: 30px;
  height: 28px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--charcoal-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}
.win-ctrl-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
.win-ctrl-btn-close:hover {
  background: rgba(220, 38, 38, 0.88);
  color: #ffffff;
}

.floating-left, .floating-right {
  position: absolute; top: 64px; bottom: 14px; z-index: 40;
  display: flex; flex-direction: column; gap: 10px;
  overflow-y: auto; overflow-x: hidden; padding: 2px;
  scrollbar-width: none; -ms-overflow-style: none;
}
.floating-left::-webkit-scrollbar,
.floating-right::-webkit-scrollbar { display: none; }
.floating-left { left: 14px; width: 240px; }
.floating-right { right: 14px; width: 300px; }
.floating-left > *, .floating-right > * { width: 100%; }

@media (max-width: 1380px) {
  .topbar-glass { padding: 0 10px; gap: 6px; }
  .floating-left { left: 10px; width: 222px; }
  .floating-right { right: 10px; width: 276px; }
  .hud-tl, .hud-bl { left: 244px; }
  .hud-tr { right: 298px; }
}
@media (max-height: 760px) {
  .floating-left, .floating-right { top: 60px; bottom: 10px; gap: 8px; }
  .hud-tl, .hud-tr { top: 60px; }
  .hud-bl, .hud-bc { bottom: 10px; }
}

.stage-hud-layer { position: absolute; inset: 0; z-index: 10; pointer-events: none; }
.stage-hud-layer .hud, .stage-hud-layer > * { pointer-events: auto; }

.panel-section-title { font-family: 'Archivo', sans-serif; font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.16em; color: #9c897b; margin: 0 0 10px; }

/* 2D Office Container & Tooltip */
.stage-hidden { display: none; }
.office2d-root { position: absolute; inset: 0; background: #141110; cursor: default; }
.office2d-root:active { cursor: default; }
.office2d-root canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.office2d-tooltip {
  position: absolute;
  pointer-events: none;
  background: rgba(24, 19, 18, 0.94);
  color: #f5ede4;
  border: 1px solid var(--glass-border);
  border-radius: 6px;
  padding: 6px 10px;
  font-family: 'Manrope', sans-serif;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  z-index: 20;
  white-space: nowrap;
  transform: translateY(-100%);
}
.office2d-tooltip-title { font-family: 'Archivo', sans-serif; font-size: 11px; font-weight: 700; line-height: 1.2; }
.office2d-tooltip-sub { font-size: 9px; opacity: 0.8; margin-top: 2px; letter-spacing: 0.05em; }
```

---

## 6. Asset Loading and GLB Source Code

### `client/atelier-planner/public/models/agent-build-v1.glb` Exact Binary Telemetry

| Attribute | Verified Value |
|---|---|
| **File Path & Size** | `client/atelier-planner/public/models/agent-build-v1.glb` · `14,567,240` bytes (`13.89 MB`, `57.72%` of `dist/`) |
| **SHA-256** | `5037a41b0b5dd4018442812893096fffa907edaf40dd6477ed4332a9ac129623` |
| **glTF Spec / Generator** | glTF `2.0` · `glTF-Transform v4.2.1` |
| **Compression Extensions** | `extensionsUsed`: `['EXT_meshopt_compression', 'KHR_mesh_quantization']` · `extensionsRequired`: `['EXT_meshopt_compression', 'KHR_mesh_quantization']` |
| **Scene Graph** | `1` scene · `1` node (`tripo_node_22cabdfa-4e7e-43bd-bf4b-060983432a1b`) · `1` mesh · `1` primitive · `0` animations |
| **Geometry Density** | `1,878,665` triangles (`5,635,995` indices) · `1,027,241` vertices |
| **Materials & Textures** | `1` material (`tripo_node_22cabdfa-4e7e-43bd-bf4b-060983432a1b_material`) · `1` texture · `1` embedded image (`tripo_rgb_f4fce58e-f7e1-44f4-88cb-3c8d9ba3939d`, `image/jpeg`, `2,840,777` B / `4096x4096`) |

### Asset Loading, Catalog, Manifest & Build Configuration Source


#### `client/atelier-planner/src/data/starter-workspace/assetManifest.ts` (`L1-L137` of `137`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `105be2016f8062e98577616a4505f4f1da9e9b1127101261da4997eef108a8a1` · **LF SHA-256:** `f5d85b956210122970bc28426d9a10abe583166363c7bc1a8dc1a49c851014ad`

```ts
import { ITEM_CATALOG } from '../../features/furniture/catalog';
import { BOUNDS } from '../../features/canvas/architecture/SpatialConfig';
import type { StarterWorkspaceManifest } from './types';

export const STARTER_V1_REQUIRED_PUBLIC_ASSETS = [
  'models/agent-build-v1.glb',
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
```

#### `client/atelier-planner/src/data/starter-workspace/starterWorkspaceV1.ts` (`L1-L85` of `85`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `f24f711663c3adf6e2e1d737686d6632dcace04a758b4fd9ce52f966143819d7` · **LF SHA-256:** `0d7bee40333937ce674cb3c49825b9876bab00b4fb3c4530d4322f0aab476257`

```ts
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
```

#### `client/atelier-planner/src/features/office2d/assets/atelierAssetRegistry.ts` (`L1-L87` of `87`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `4af6ba79472c360dc3b6b1eebb826ca468693ee8518adf304528c938d0a032d0` · **LF SHA-256:** `45a87684e80ce2853619a6d7f92324f71ad5abd0ec928b8c4877c3fefe168ea8`

```ts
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
```

#### `client/atelier-planner/src/features/furniture/catalog.ts` (`L1-L168` of `661`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Selective complete extraction (L1-L168 of 661) · Shared BufferGeometry cache (cachedGeo), shared AtelierWarmMaterials wiring, chair/avatar factories (compatible with StaticBatcher)
- **On-Disk SHA-256:** `18bee311be2b782cb0110092cfebdb51067519f2711a75eaaf5dea7079806a05` · **LF SHA-256:** `18bee311be2b782cb0110092cfebdb51067519f2711a75eaaf5dea7079806a05`

```ts
import * as THREE from 'three';
import type { Catalog } from '../ai-agents/types';
import { AtelierWarmMaterials } from '../canvas/architecture/MaterialTheme';
import { createAgentAvatar } from './factories/avatars';

// Shared geometry & material registries — prevents duplicate GPU VBO/shader allocations
// across 290+ placed items and enables automatic InstancedMesh batching in StaticBatcher.
const geoCache = new Map<string, THREE.BufferGeometry>();

function cachedGeo<T extends THREE.BufferGeometry>(key: string, create: () => T): T {
  let g = geoCache.get(key) as T | undefined;
  if (!g) {
    g = create();
    g.userData.sharedAsset = true;
    geoCache.set(key, g);
  }
  return g;
}

const sharedBox = (w: number, h: number, d: number) =>
  cachedGeo(`b:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d));
const sharedCyl = (rt: number, rb: number, h: number, seg = 10, open = false, ts = 0, tl = Math.PI * 2) =>
  cachedGeo(`c:${rt}:${rb}:${h}:${seg}:${open ? 1 : 0}:${ts.toFixed(3)}:${tl.toFixed(3)}`, () =>
    new THREE.CylinderGeometry(rt, rb, h, seg, 1, open, ts, tl),
  );
const sharedSphere = (r: number, ws = 10, hs = 8) =>
  cachedGeo(`s:${r}:${ws}:${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
const sharedDodec = (r: number, detail = 1) =>
  cachedGeo(`d:${r}:${detail}`, () => new THREE.DodecahedronGeometry(r, detail));
const sharedCone = (r: number, h: number, seg = 14, open = true) =>
  cachedGeo(`co:${r}:${h}:${seg}:${open ? 1 : 0}`, () => new THREE.ConeGeometry(r, h, seg, 1, open));
const sharedTorus = (r: number, tube: number, rs = 8, ts = 16) =>
  cachedGeo(`t:${r}:${tube}:${rs}:${ts}`, () => new THREE.TorusGeometry(r, tube, rs, ts));
const sharedPlane = (w: number, h: number) =>
  cachedGeo(`p:${w}:${h}`, () => new THREE.PlaneGeometry(w, h));
const sharedRing = (ri: number, ro: number, seg = 18, ts = 0, tl = Math.PI * 2) =>
  cachedGeo(`r:${ri}:${ro}:${seg}:${ts.toFixed(3)}:${tl.toFixed(3)}`, () =>
    new THREE.RingGeometry(ri, ro, seg, 1, ts, tl),
  );

function markShared<T extends THREE.Material>(m: T): T {
  m.userData.sharedAsset = true;
  return m;
}

// Shared PBR Architectural Furniture Materials (from MaterialTheme registry)
const oakMat = AtelierWarmMaterials.deskTop;
const boardSurfaceMat = AtelierWarmMaterials.boardSurface;
const darkMat = markShared(new THREE.MeshStandardMaterial({ color: 0x26211F, roughness: 0.42, metalness: 0.65, envMapIntensity: 0.45 }));
const metalMat = AtelierWarmMaterials.metal;
const brassMat = AtelierWarmMaterials.brass;
const fabricMat = AtelierWarmMaterials.fabric;
const chairMat = AtelierWarmMaterials.chair;
const woodDarkMat = AtelierWarmMaterials.woodDark;
const tableMat = AtelierWarmMaterials.table;
const potMat = AtelierWarmMaterials.pot;
const screenGlowMat = AtelierWarmMaterials.screen;
const bookMats = [0x824334, 0x5D3E2D, 0x4E6851, 0x3D5573, 0xA67546, 0x6F4660].map(c =>
  markShared(new THREE.MeshStandardMaterial({ color: c, roughness: 0.84 })),
);
const greenMats = [0x35643A, 0x467B48, 0x588C52].map(c => {
  const m = AtelierWarmMaterials.plant.clone();
  m.color.setHex(c);
  return markShared(m);
});
const projectorFrameMat = markShared(new THREE.MeshStandardMaterial({ color: 0x292827, roughness: 0.4, metalness: 0.6 }));
const receptionBodyMat = markShared(new THREE.MeshStandardMaterial({ map: AtelierWarmMaterials.woodDark.map, normalMap: AtelierWarmMaterials.woodDark.normalMap, roughnessMap: AtelierWarmMaterials.woodDark.roughnessMap, color: 0xDFC4AE, roughness: 0.62, side: THREE.DoubleSide }));
const receptionTopMat = markShared(new THREE.MeshStandardMaterial({ map: AtelierWarmMaterials.coping.map, normalMap: AtelierWarmMaterials.coping.normalMap, roughnessMap: AtelierWarmMaterials.coping.roughnessMap, color: 0xFFF7EA, roughness: 0.80, side: THREE.DoubleSide }));
const receptionTrimMat = markShared(new THREE.MeshStandardMaterial({ color: brassMat.color, roughness: 0.32, metalness: 0.85, side: THREE.DoubleSide }));
const consoleBodyMat = markShared(new THREE.MeshStandardMaterial({ color: 0x3b302a, roughness: 0.46, metalness: 0.35, side: THREE.DoubleSide }));
const consoleTrimMat = markShared(new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.32, metalness: 0.72, side: THREE.DoubleSide }));
const pendantBulbMat = markShared(new THREE.MeshStandardMaterial({ color: 0xFFF7EA, emissive: 0xFFD9A0, emissiveIntensity: 1.5 }));
const sconceBarMat = markShared(new THREE.MeshStandardMaterial({ color: 0xFFF4E0, emissive: 0xFFD9A0, emissiveIntensity: 1.6, roughness: 0.4 }));
const pathCapMat = markShared(new THREE.MeshStandardMaterial({ color: 0xFFF4E0, emissive: 0xFFD9A0, emissiveIntensity: 1.8, roughness: 0.35 }));

let sharedBrandShadeMat: THREE.MeshStandardMaterial | null = null;
function getSharedBrandShadeMat(brandColor: string): THREE.MeshStandardMaterial {
  if (!sharedBrandShadeMat) {
    sharedBrandShadeMat = markShared(new THREE.MeshStandardMaterial({
      color: brandColor,
      metalness: 0.78,
      roughness: 0.24,
      side: THREE.DoubleSide,
    }));
  } else {
    sharedBrandShadeMat.color.set(brandColor);
  }
  return sharedBrandShadeMat;
}

export function setCatalogBrandColor(color: string): void {
  sharedBrandShadeMat?.color.set(color);
}

let cachedEntranceMat: THREE.MeshStandardMaterial | null = null;
function getSharedEntranceMat(): THREE.MeshStandardMaterial {
  if (cachedEntranceMat) return cachedEntranceMat;
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#362c26';
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath(); ctx.roundRect(8, 8, 496, 240, 22); ctx.fill();
    ctx.strokeStyle = '#c89b5b'; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = 'rgba(241, 231, 216, 0.16)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(24, 24, 464, 208, 14); ctx.stroke();
  } else {
    ctx.fillRect(8, 8, 496, 240);
    ctx.strokeStyle = '#c89b5b'; ctx.lineWidth = 5; ctx.strokeRect(14, 14, 484, 228);
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1;
  for (let y = 32; y < 224; y += 8) {
    ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(480, y); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  tex.userData.sharedPBR = true;
  cachedEntranceMat = markShared(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.94 }));
  return cachedEntranceMat;
}

function mkChair(tallExecutive = false): THREE.Group {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(sharedBox(0.5, 0.08, 0.5), chairMat);
  seat.position.y = 0.44;
  seat.castShadow = true;
  seat.receiveShadow = true;
  g.add(seat);
  const backH = tallExecutive ? 0.74 : 0.58;
  const backY = tallExecutive ? 0.80 : 0.72;
  const back = new THREE.Mesh(sharedBox(0.5, backH, 0.06), chairMat);
  back.position.set(0, backY, 0.25);
  back.rotation.x = -0.1;
  back.castShadow = true;
  g.add(back);
  if (tallExecutive) {
    const head = new THREE.Mesh(sharedBox(0.32, 0.14, 0.07), chairMat);
    head.position.set(0, 1.22, 0.22);
    head.castShadow = true;
    g.add(head);
    for (const ax of [-0.26, 0.26]) {
      const arm = new THREE.Mesh(sharedBox(0.05, 0.04, 0.34), brassMat);
      arm.position.set(ax, 0.62, 0.04);
      g.add(arm);
    }
  }
  const pole = new THREE.Mesh(sharedCyl(0.03, 0.03, 0.40, 8), metalMat);
  pole.position.y = 0.22;
  g.add(pole);
  const base = new THREE.Mesh(sharedCyl(0.22, 0.22, 0.04, 12), metalMat);
  base.position.y = 0.02;
  g.add(base);
  return g;
}

function mkAgentSeatGroup(brandColor: string, role: string): THREE.Group {
  const g = new THREE.Group();
  const ch = mkChair(role === 'Receptionist');
  ch.userData.isAgentChair = true;
  g.add(ch);
  const avatar = createAgentAvatar(brandColor, role);
  avatar.position.set(0, 0, 0);
  avatar.rotation.y = Math.PI;
  avatar.userData.isAgent = true;
  avatar.userData.agentRole = role;
  g.add(avatar);
  return g;
}
```

#### `client/atelier-planner/src/features/furniture/catalog.ts` (`L531-L661` of `661`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Selective complete extraction (L531-L661 of 661) · Selected ITEM_CATALOG entries (command_console, archive_server, plants, pendant, entrance_mat, wall_sconce, path_light; omits L169-L530 intermediate furniture factory definitions)
- **On-Disk SHA-256:** `18bee311be2b782cb0110092cfebdb51067519f2711a75eaaf5dea7079806a05` · **LF SHA-256:** `18bee311be2b782cb0110092cfebdb51067519f2711a75eaaf5dea7079806a05`

```ts
  command_console: {
    name: 'Command Console', icon: 'fa-gauge-high', price: 3200, seats: 3, dim: [4.4, 1.6],
    factory: () => {
      const g = new THREE.Group();
      const arcCenterZ = 1.34;
      const outerShell = new THREE.Mesh(
        sharedCyl(2.04, 2.08, 0.72, 24, true, Math.PI * 0.67, Math.PI * 0.66),
        consoleBodyMat,
      );
      outerShell.position.set(0, 0.36, arcCenterZ);
      outerShell.castShadow = true;
      outerShell.receiveShadow = true;
      g.add(outerShell);

      const innerApron = new THREE.Mesh(
        sharedCyl(1.34, 1.36, 0.64, 20, true, Math.PI * 0.69, Math.PI * 0.62),
        consoleTrimMat,
      );
      innerApron.position.set(0, 0.40, arcCenterZ);
      innerApron.castShadow = true;
      g.add(innerApron);

      const plinthTrim = new THREE.Mesh(
        sharedCyl(2.09, 2.11, 0.07, 24, true, Math.PI * 0.67, Math.PI * 0.66),
        consoleTrimMat,
      );
      plinthTrim.position.set(0, 0.035, arcCenterZ);
      g.add(plinthTrim);

      const segs = 22;
      const halfSpan = Math.PI * 0.33;
      const rMid = 1.69;
      const segGeo = sharedBox(0.28, 0.06, 0.78);
      for (let i = 0; i <= segs; i++) {
        const a = -halfSpan + (i / segs) * (halfSpan * 2);
        const topSeg = new THREE.Mesh(segGeo, oakMat);
        topSeg.position.set(Math.sin(a) * rMid, 0.75, arcCenterZ - Math.cos(a) * rMid);
        topSeg.rotation.y = -a;
        topSeg.castShadow = true;
        topSeg.receiveShadow = true;
        g.add(topSeg);
      }

      const footGeo = sharedCyl(0.11, 0.13, 0.03, 10);
      const legGeo = sharedCyl(0.055, 0.065, 0.72, 10);
      [-Math.PI * 0.25, 0, Math.PI * 0.25].forEach((a) => {
        const lx = Math.sin(a) * rMid;
        const lz = arcCenterZ - Math.cos(a) * rMid;
        const foot = new THREE.Mesh(footGeo, consoleTrimMat);
        foot.position.set(lx, 0.015, lz);
        foot.receiveShadow = true;
        g.add(foot);
        const leg = new THREE.Mesh(legGeo, consoleTrimMat);
        leg.position.set(lx, 0.36, lz);
        leg.castShadow = true;
        g.add(leg);
      });

      const padGeo = sharedBox(0.46, 0.02, 0.16);
      [-0.36, 0, 0.36].forEach((a) => {
        const bay = new THREE.Group();
        bay.position.set(0, 0, arcCenterZ);
        bay.rotation.y = -a;
        const mon = mkMonitor(0);
        mon.position.set(0, 0.138, -1.54);
        bay.add(mon);
        const pad = new THREE.Mesh(padGeo, darkMat);
        pad.position.set(0, 0.79, -1.46);
        bay.add(pad);
        g.add(bay);
      });
      return g;
    }
  },
  archive_server: {
    name: 'Memory Server', icon: 'fa-server', price: 2800, seats: 0, dim: [0.9, 0.7],
    factory: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(sharedBox(0.8, 2, 0.6), darkMat); body.position.y = 1; body.castShadow = true; g.add(body);
      const ledGeo = sharedBox(0.6, 0.03, 0.02);
      [0.4, 0.8, 1.2, 1.6].forEach(y => { const led = new THREE.Mesh(ledGeo, screenGlowMat); led.position.set(0, y, 0.31); g.add(led); });
      return g;
    }
  },
  plant_large: { name: 'Large Planter', icon: 'fa-seedling', price: 140, seats: 0, dim: [0.8, 0.8], factory: () => mkPlant(1.8) },
  plant: { name: 'Planter', icon: 'fa-seedling', price: 85, seats: 0, dim: [0.5, 0.5], factory: () => mkPlant(1) },
  pendant: {
    name: 'Pendant Light', icon: 'fa-lightbulb', price: 165, seats: 0, dim: [0.4, 0.4],
    factory: (bc) => {
      const g = new THREE.Group();
      const cord = new THREE.Mesh(sharedCyl(0.012, 0.012, 1.7, 6), darkMat); cord.position.y = 1.15; g.add(cord);
      const shade = new THREE.Mesh(sharedCone(0.22, 0.28, 14, true), getSharedBrandShadeMat(bc));
      shade.position.y = 2.0; shade.userData.brand = true; g.add(shade);
      const ring = new THREE.Mesh(sharedTorus(0.22, 0.015, 6, 16), brassMat);
      ring.rotation.x = Math.PI / 2; ring.position.y = 1.86; g.add(ring);
      // Warm emissive bulb glows via UnrealBloomPass without adding per-fixture PointLights (17x shader bloat saved).
      const bulb = new THREE.Mesh(sharedSphere(0.06, 10, 8), pendantBulbMat);
      bulb.position.y = 1.9; g.add(bulb);
      return g;
    }
  },
  entrance_mat: {
    name: 'Entrance Mat', icon: 'fa-door-open', price: 140, seats: 0, dim: [3.2, 1.8],
    factory: () => {
      const g = new THREE.Group();
      const mat = new THREE.Mesh(sharedBox(3.2, 0.032, 1.8), getSharedEntranceMat());
      mat.position.y = 0.016; mat.receiveShadow = true; g.add(mat);
      return g;
    }
  },
  wall_sconce: {
    name: 'Wall Sconce', icon: 'fa-lightbulb', price: 95, seats: 0, dim: [0.5, 0.3],
    factory: () => {
      const g = new THREE.Group();
      const plate = new THREE.Mesh(sharedBox(0.16, 0.3, 0.04), metalMat); plate.position.set(0, 1.7, 0); g.add(plate);
      const bar = new THREE.Mesh(sharedBox(0.08, 0.22, 0.1), sconceBarMat);
      bar.position.set(0, 1.7, 0.07); g.add(bar);
      return g;
    }
  },
  path_light: {
    name: 'Path Light', icon: 'fa-lamp-street', price: 120, seats: 0, dim: [0.3, 0.3],
    factory: () => {
      const g = new THREE.Group();
      const post = new THREE.Mesh(sharedCyl(0.03, 0.05, 0.9, 8), metalMat); post.position.y = 0.45; post.castShadow = true; g.add(post);
      const cap = new THREE.Mesh(sharedSphere(0.09, 10, 8), pathCapMat);
      cap.position.y = 0.95; g.add(cap);
      return g;
    }
  },
};
```

#### `client/atelier-planner/src/features/office2d/phaser/premium/campusExterior.ts` (`L1-L293` of `580`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Selective complete extraction (L1-L293 of 580) · FAB_CAMPUS_TEXTURES (44 textures across 21 Fab tree species + 2 shrubs + oaks) & 87 CAMPUS_TREES_2D placements
- **On-Disk SHA-256:** `9f950786fa29c9bef5c1f73eda68f323bf2898c8e9f76c8701a09bee71a310cb` · **LF SHA-256:** `9f950786fa29c9bef5c1f73eda68f323bf2898c8e9f76c8701a09bee71a310cb`

```ts
import { BOUNDS_2D, CAMPUS_WORLD } from './planGeometry';

/**
 * Tile indices inside outdoor_tileset.png (16x8 grid of 16x16 tiles, 256x128 px).
 * Zero gradients: every tile is pure crisp pixel-art clusters rendered via a
 * standalone Phaser Tilemap + TilemapLayer (NOT nested inside a Container).
 */
export const OUTDOOR_TILE = {
  GRASS_A: 0,
  GRASS_B: 1,
  GRASS_SUN: 2,
  GRASS_DEEP: 3,
  GRASS_FLOWER: 4,
  DIRT_WARM: 5,
  DIRT_DEEP: 6,
  ABUTMENT_OCHRE: 7,
  SLAB_TL: 8,
  SLAB_TR: 9,
  SLAB_BL: 10,
  SLAB_BR: 11,
  CURB_N: 12,
  CURB_S: 13,
  CURB_W: 14,
  CURB_E: 15,
  PLAZA_A: 16,
  PLAZA_B: 17,
  PLAZA_C: 18,
  STEP_TRAIL_A: 20,
  STEP_TRAIL_B: 21,
  STEP_TRAIL_C: 22,
  BOARDWALK: 24,
  SOUTH_CURB_DIVIDER: 25,
  SLAB_ALT_COOL: 28,
  SLAB_ALT_WARM: 29,
} as const;

export const CAMPUS_TILEMAP_CONFIG = {
  tileSizePx: 32,
  tileMarginPx: 1,
  tileSpacingPx: 2,
  tileWorldSize: 1.0, // scale = 1 / 32 -> 1.0u per 32x32 extruded tile
  originX: -68.0,
  originZ: -46.0,
  cols: 140, // [-68.0, +72.0] seamless woodland fill behind sidebars & widescreen viewports
  rows: 96,  // [-46.0, +50.0]
} as const;

export const EXTENDED_CAMPUS_BOUNDS = {
  minX: CAMPUS_TILEMAP_CONFIG.originX,
  minZ: CAMPUS_TILEMAP_CONFIG.originZ,
  maxX: CAMPUS_TILEMAP_CONFIG.originX + CAMPUS_TILEMAP_CONFIG.cols * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
  maxZ: CAMPUS_TILEMAP_CONFIG.originZ + CAMPUS_TILEMAP_CONFIG.rows * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
  w: CAMPUS_TILEMAP_CONFIG.cols * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
  h: CAMPUS_TILEMAP_CONFIG.rows * CAMPUS_TILEMAP_CONFIG.tileWorldSize,
} as const;

export const DEPTH_BAND = {
  TILEMAP_GROUND: 0.02,
  POND_WATER: 0.14,
  POND_DETAILS: 0.18,
  BRIDGE_DECK: 0.46,
  FLOOR_ART: 0.65,
  WALL_MOUNT_MIN: 1.55,
  WALL_MOUNT_MAX: 1.92,
  ENTITY_MIN: 2.00,
  ENTITY_MAX: 6.00,
  CANOPY_MIN: 6.50,
  CANOPY_MAX: 6.95,
  LAMP_GLOW: 7.20,
  UI_LABELS: 7.50,
} as const;

/** Map ground-contact Z coordinate cleanly onto continuous depth band [2.00, 6.00]. */
export function groundContactDepth(bottomZ: number, bias = 0): number {
  const t = Math.max(0, Math.min(1, (bottomZ - CAMPUS_WORLD.minZ) / CAMPUS_WORLD.h));
  return DEPTH_BAND.ENTITY_MIN + t * (DEPTH_BAND.ENTITY_MAX - DEPTH_BAND.ENTITY_MIN) + bias;
}

export function canopyDepth(bottomZ: number): number {
  const t = Math.max(0, Math.min(1, (bottomZ - CAMPUS_WORLD.minZ) / CAMPUS_WORLD.h));
  return DEPTH_BAND.CANOPY_MIN + t * (DEPTH_BAND.CANOPY_MAX - DEPTH_BAND.CANOPY_MIN);
}

export function wallMountDepth(z: number): number {
  const t = Math.max(0, Math.min(1, (z - CAMPUS_WORLD.minZ) / CAMPUS_WORLD.h));
  return DEPTH_BAND.WALL_MOUNT_MIN + t * (DEPTH_BAND.WALL_MOUNT_MAX - DEPTH_BAND.WALL_MOUNT_MIN);
}

function hashCell(c: number, r: number, seed = 0): number {
  const n = ((c * 374761393 + r * 668265263 + seed * 1442695041) | 0) >>> 0;
  const x = (n ^ (n >>> 13)) >>> 0;
  return ((x * 1274126177) >>> 0) / 4294967295;
}

function pointInsideWestTrail(x: number, z: number): boolean {
  if (z < 2.2 || z > 46.0) return false;
  // Slightly meandering cobblestone footpath south of west_info_kiosk
  const center = -31.35 + Math.sin((z - 2.2) * 0.22) * 1.15 - Math.max(0, Math.min(z, 28) - 16) * 0.08;
  const halfW = z > 18 ? 2.15 : 1.75;
  return Math.abs(x - center) <= halfW;
}

function pointInsideWalkwayRing(x: number, z: number): boolean {
  // North, West, East, SW/SE bevel-adjacent, and South stone walkways
  if (x >= -26.4 && x <= 29.0 && z >= -23.0 && z <= 24.4) {
    // Keep strictly outside building polygon footprint + subtle chamfer buffer
    const inMainRect = x >= BOUNDS_2D.minX && x <= BOUNDS_2D.maxX && z >= BOUNDS_2D.minZ && z <= BOUNDS_2D.maxZ;
    if (!inMainRect) return true;
    // Chamfer cut corners outside SW and SE walls become exterior walkways
    if (x < -19.1 && z > 13.7 && (x - (-22.35)) * 1.08 - (17.20 - z) < -0.1) return true;
    if (x > 21.3 && z > 13.7 && (24.55 - x) * 1.08 - (17.20 - z) < -0.1) return true;
    return true;
  }
  return false;
}

export type TreeVariant =
  | 'tree_oak_lg'
  | 'tree_oak_md'
  | 'tree_oak_sm'
  | 'pine_fab_01'
  | 'pine_fab_03'
  | 'pine_fab_05'
  | 'willow_fab_24'
  | 'sapling_fab_47'
  | 'sapling_fab_48'
  | 'oak_fab_09'
  | 'oak_fab_12'
  | 'oak_fab_15'
  | 'oak_fab_18'
  | 'oak_fab_52'
  | 'oak_fab_53'
  | 'oak_fab_54'
  | 'oak_fab_57'
  | 'oak_fab_58'
  | 'oak_fab_59'
  | 'oak_fab_62'
  | 'oak_fab_63'
  | 'oak_fab_64'
  | 'oak_fab_67'
  | 'oak_fab_68';

export interface TreeDef {
  id: string;
  size: 'lg' | 'md' | 'sm';
  x: number;
  z: number; // ground-contact root center
  variant?: TreeVariant;
}

export const FAB_CAMPUS_TEXTURES: string[] = [
  'pine_fab_01_trunk', 'pine_fab_01_canopy',
  'pine_fab_03_trunk', 'pine_fab_03_canopy',
  'pine_fab_05_trunk', 'pine_fab_05_canopy',
  'willow_fab_24_trunk', 'willow_fab_24_canopy',
  'sapling_fab_47_trunk', 'sapling_fab_47_canopy',
  'sapling_fab_48_trunk', 'sapling_fab_48_canopy',
  'oak_fab_09_trunk', 'oak_fab_09_canopy',
  'oak_fab_12_trunk', 'oak_fab_12_canopy',
  'oak_fab_15_trunk', 'oak_fab_15_canopy',
  'oak_fab_18_trunk', 'oak_fab_18_canopy',
  'oak_fab_52_trunk', 'oak_fab_52_canopy',
  'oak_fab_53_trunk', 'oak_fab_53_canopy',
  'oak_fab_54_trunk', 'oak_fab_54_canopy',
  'oak_fab_57_trunk', 'oak_fab_57_canopy',
  'oak_fab_58_trunk', 'oak_fab_58_canopy',
  'oak_fab_59_trunk', 'oak_fab_59_canopy',
  'oak_fab_62_trunk', 'oak_fab_62_canopy',
  'oak_fab_63_trunk', 'oak_fab_63_canopy',
  'oak_fab_64_trunk', 'oak_fab_64_canopy',
  'oak_fab_67_trunk', 'oak_fab_67_canopy',
  'oak_fab_68_trunk', 'oak_fab_68_canopy',
  'shrub_fab_36', 'shrub_fab_38',
];

export interface CampusEntityDef {
  id: string;
  texture: string;
  x: number;
  z: number;
  w: number;
  h: number;
  depthMode: 'fixed' | 'ground' | 'canopy' | 'glow';
  fixedDepth?: number;
  alpha?: number;
  lampPulsePhase?: number;
}

/**
 * Hand-calibrated perimeter forest placement matching AtelierOS Pixel 2d-v1.png
 * Integrates ALL 21 compatible summer green Fab tree species (conifers #01/#03/#05,
 * weeping willow #24, broadleaf & fruiting oaks, and young saplings) cleanly outside pond & paths.
 */
export const CAMPUS_TREES_2D: TreeDef[] = [
  // Northwest oak & pine grove
  { id: 'tree_nw_01', size: 'lg', x: -34.0, z: -20.8, variant: 'pine_fab_01' },
  { id: 'tree_nw_02', size: 'lg', x: -28.6, z: -19.8, variant: 'oak_fab_09' },
  { id: 'tree_nw_03', size: 'md', x: -25.4, z: -21.2, variant: 'oak_fab_18' },
  { id: 'tree_nw_04', size: 'md', x: -25.8, z: -16.8, variant: 'oak_fab_62' },
  { id: 'tree_nw_05', size: 'lg', x: -33.2, z: -14.2, variant: 'oak_fab_15' },
  { id: 'tree_nw_06', size: 'md', x: -30.2, z: -9.4, variant: 'oak_fab_53' },
  { id: 'tree_nw_07', size: 'lg', x: -34.2, z: -3.2, variant: 'oak_fab_57' },
  { id: 'tree_nw_08', size: 'md', x: -29.2, z: -4.2, variant: 'sapling_fab_47' },
  { id: 'tree_nw_09', size: 'md', x: -35.6, z: -17.4, variant: 'pine_fab_03' },
  { id: 'tree_w_curb_1', size: 'sm', x: -23.7, z: -13.2, variant: 'oak_fab_67' },
  { id: 'tree_w_curb_2', size: 'sm', x: -23.7, z: -9.5, variant: 'oak_fab_68' },

  // North forest wall backdrop
  { id: 'tree_n_01', size: 'lg', x: -20.6, z: -22.5, variant: 'oak_fab_12' },
  { id: 'tree_n_02', size: 'md', x: -16.0, z: -22.8, variant: 'oak_fab_54' },
  { id: 'tree_n_03', size: 'lg', x: -12.6, z: -22.3, variant: 'pine_fab_05' },
  { id: 'tree_n_04', size: 'md', x: -7.8, z: -22.5, variant: 'oak_fab_52' },
  { id: 'tree_n_05', size: 'md', x: -2.0, z: -22.6, variant: 'sapling_fab_48' },
  { id: 'tree_n_06', size: 'md', x: 3.4, z: -22.5, variant: 'oak_fab_63' },
  { id: 'tree_n_07', size: 'lg', x: 8.8, z: -22.4, variant: 'oak_fab_58' },
  { id: 'tree_n_08', size: 'lg', x: 14.8, z: -22.3, variant: 'oak_fab_15' },
  { id: 'tree_n_09', size: 'md', x: 20.8, z: -22.4, variant: 'oak_fab_64' },
  { id: 'tree_n_10', size: 'lg', x: 26.8, z: -22.2, variant: 'pine_fab_01' },
  { id: 'tree_n_11', size: 'md', x: 32.0, z: -22.4, variant: 'oak_fab_52' },
  { id: 'tree_n_12', size: 'lg', x: 37.8, z: -21.6, variant: 'oak_fab_59' },

  // Northeast & East pondside grove (all coordinates verified strictly clear of pond basin & bridge!)
  { id: 'tree_ne_01', size: 'md', x: 27.2, z: -18.8, variant: 'oak_fab_62' },
  { id: 'tree_ne_02', size: 'lg', x: 28.4, z: -14.8, variant: 'willow_fab_24' },
  { id: 'tree_ne_03', size: 'md', x: 28.6, z: -10.8, variant: 'sapling_fab_47' },
  { id: 'tree_ne_04', size: 'lg', x: 41.2, z: -14.5, variant: 'pine_fab_03' },
  { id: 'tree_ne_05', size: 'md', x: 40.6, z: -19.2, variant: 'oak_fab_18' },
  { id: 'tree_e_pond_1', size: 'md', x: 29.2, z: -1.8, variant: 'oak_fab_53' },
  { id: 'tree_e_pond_2', size: 'lg', x: 36.2, z: 3.4, variant: 'willow_fab_24' },
  { id: 'tree_e_pond_3', size: 'md', x: 33.4, z: 5.8, variant: 'oak_fab_62' },
  { id: 'tree_e_pond_4', size: 'lg', x: 41.4, z: -2.2, variant: 'oak_fab_09' },
  { id: 'tree_e_curb_1', size: 'sm', x: 26.2, z: -9.2, variant: 'oak_fab_67' },
  { id: 'tree_e_curb_2', size: 'sm', x: 26.2, z: 2.2, variant: 'oak_fab_68' },
  { id: 'tree_e_curb_3', size: 'sm', x: 26.4, z: 9.8, variant: 'sapling_fab_48' },
  { id: 'tree_e_curb_4', size: 'sm', x: 25.4, z: 18.8, variant: 'tree_oak_sm' },

  // West stair trail & SW woodland
  { id: 'tree_w_trail_0', size: 'md', x: -34.8, z: -10.2, variant: 'pine_fab_05' },
  { id: 'tree_w_trail_1', size: 'lg', x: -34.5, z: 6.2, variant: 'oak_fab_12' },
  { id: 'tree_w_trail_2', size: 'md', x: -33.8, z: 12.0, variant: 'oak_fab_63' },
  { id: 'tree_w_trail_3', size: 'lg', x: -34.4, z: 17.5, variant: 'oak_fab_09' },
  { id: 'tree_w_trail_4', size: 'lg', x: -33.2, z: 22.8, variant: 'pine_fab_01' },
  { id: 'tree_w_trail_5', size: 'md', x: -35.6, z: 2.0, variant: 'oak_fab_54' },
  { id: 'tree_sw_01', size: 'md', x: -29.4, z: 24.5, variant: 'oak_fab_64' },
  { id: 'tree_sw_02', size: 'sm', x: -23.9, z: 3.0, variant: 'oak_fab_67' },
  { id: 'tree_sw_03', size: 'sm', x: -24.1, z: 15.8, variant: 'oak_fab_68' },
  { id: 'tree_sw_04', size: 'sm', x: -21.2, z: 19.8, variant: 'sapling_fab_47' },
  { id: 'tree_sw_05', size: 'sm', x: -10.8, z: 19.8, variant: 'tree_oak_sm' },
  { id: 'tree_sw_06', size: 'lg', x: -26.8, z: 26.2, variant: 'oak_fab_59' },

  // South-East patio & pondside woods
  { id: 'tree_se_01', size: 'sm', x: 10.8, z: 19.8, variant: 'oak_fab_67' },
  { id: 'tree_se_02', size: 'sm', x: 19.2, z: 19.8, variant: 'tree_oak_sm' },
  { id: 'tree_se_03', size: 'lg', x: 34.4, z: 9.5, variant: 'pine_fab_03' },
  { id: 'tree_se_04', size: 'lg', x: 37.6, z: 15.2, variant: 'oak_fab_58' },
  { id: 'tree_se_05', size: 'md', x: 32.2, z: 18.2, variant: 'oak_fab_18' },
  { id: 'tree_se_06', size: 'lg', x: 37.0, z: 24.8, variant: 'willow_fab_24' },
  { id: 'tree_se_07', size: 'md', x: 29.8, z: 25.6, variant: 'oak_fab_52' },
  { id: 'tree_se_08', size: 'lg', x: 24.0, z: 25.6, variant: 'oak_fab_57' },
  { id: 'tree_se_09', size: 'md', x: 38.4, z: 19.5, variant: 'oak_fab_62' },
  { id: 'tree_se_10', size: 'md', x: 31.0, z: 12.2, variant: 'sapling_fab_48' },

  // Outer perimeter woodland ring (fills behind translucent UI panels & 16:9/21:9 edges)
  { id: 'tree_outer_w01', size: 'lg', x: -40.5, z: -21.5, variant: 'oak_fab_15' },
  { id: 'tree_outer_w02', size: 'md', x: -43.5, z: -15.5, variant: 'pine_fab_05' },
  { id: 'tree_outer_w03', size: 'lg', x: -41.0, z: -8.5, variant: 'oak_fab_09' },
  { id: 'tree_outer_w04', size: 'md', x: -44.2, z: -1.5, variant: 'oak_fab_53' },
  { id: 'tree_outer_w05', size: 'lg', x: -41.5, z: 5.5, variant: 'oak_fab_57' },
  { id: 'tree_outer_w06', size: 'md', x: -43.0, z: 13.0, variant: 'willow_fab_24' },
  { id: 'tree_outer_w07', size: 'lg', x: -40.8, z: 20.5, variant: 'oak_fab_12' },
  { id: 'tree_outer_w08', size: 'md', x: -45.5, z: 26.0, variant: 'oak_fab_54' },
  { id: 'tree_outer_n01', size: 'lg', x: -30.5, z: -26.8, variant: 'oak_fab_57' },
  { id: 'tree_outer_n02', size: 'md', x: -18.0, z: -27.2, variant: 'pine_fab_03' },
  { id: 'tree_outer_n03', size: 'lg', x: -5.0, z: -27.0, variant: 'oak_fab_59' },
  { id: 'tree_outer_n04', size: 'lg', x: 11.5, z: -26.8, variant: 'oak_fab_12' },
  { id: 'tree_outer_n05', size: 'md', x: 24.5, z: -27.0, variant: 'oak_fab_63' },
  { id: 'tree_outer_e01', size: 'lg', x: 43.2, z: -19.5, variant: 'pine_fab_01' },
  { id: 'tree_outer_e02', size: 'md', x: 45.8, z: -11.5, variant: 'oak_fab_18' },
  { id: 'tree_outer_e03', size: 'lg', x: 44.5, z: -3.5, variant: 'willow_fab_24' },
  { id: 'tree_outer_e04', size: 'md', x: 43.8, z: 4.5, variant: 'oak_fab_64' },
  { id: 'tree_outer_e05', size: 'lg', x: 44.2, z: 12.8, variant: 'oak_fab_58' },
  { id: 'tree_outer_e06', size: 'lg', x: 43.0, z: 21.0, variant: 'pine_fab_05' },
  { id: 'tree_outer_s01', size: 'md', x: -20.5, z: 29.8, variant: 'oak_fab_52' },
  { id: 'tree_outer_s02', size: 'lg', x: -8.5, z: 30.2, variant: 'oak_fab_15' },
  { id: 'tree_outer_s03', size: 'lg', x: 11.5, z: 30.0, variant: 'oak_fab_09' },
  { id: 'tree_outer_s04', size: 'md', x: 22.0, z: 29.8, variant: 'oak_fab_62' },
  { id: 'tree_outer_fw1', size: 'lg', x: -49.5, z: -14.0, variant: 'oak_fab_12' },
  { id: 'tree_outer_fw2', size: 'lg', x: -49.0, z: 0.0, variant: 'pine_fab_01' },
  { id: 'tree_outer_fw3', size: 'lg', x: -49.5, z: 14.0, variant: 'oak_fab_57' },
  { id: 'tree_outer_fe1', size: 'lg', x: 50.5, z: -13.0, variant: 'oak_fab_15' },
  { id: 'tree_outer_fe2', size: 'lg', x: 50.0, z: 1.5, variant: 'pine_fab_03' },
  { id: 'tree_outer_fe3', size: 'lg', x: 50.5, z: 16.0, variant: 'oak_fab_59' },
];
```

#### `client/atelier-planner/vite.config.ts` (`L1-L26` of `26`)
- **Status:** CLEAN (`HEAD` `6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `3851ccdfaad2f852d9a63adada911cc6867d77b8c24c7984dbe5127bf328711e` · **LF SHA-256:** `a8edec7fdd2e1bc59a982cc40fc7b7c4e722b0e3de29cdb0292b0e25d2e863c8`

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // three.js + phaser are inherently large; raise the default 500 kB
    // threshold so the build stays quiet for this 3D+2D-heavy bundle.
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Phaser is dynamically imported by the 2D view — name its chunk so
        // it never sits in (or blocks) the main app bundle. NOTE: Vite 8
        // bundles with Rolldown, which supports only the FUNCTION form of
        // manualChunks (the classic `{ phaser: ['phaser'] }` object form is
        // Rollup-only and fails typecheck).
        manualChunks: (id: string) => {
          if (/node_modules[\\/]phaser[\\/]/.test(id)) return 'phaser';
          if (/node_modules[\\/]three[\\/]/.test(id)) return 'three';
          if (/node_modules[\\/](jspdf|html2canvas|dompurify)[\\/]/.test(id)) return 'vendor-pdf';
        },
      },
    },
  },
})
```

#### `client/atelier-planner/package.json` (`L1-L53` of `53`)
- **Status:** MODIFIED in working tree vs `HEAD` (`6ed59f6`) · **Coverage:** Complete file
- **On-Disk SHA-256:** `3d644033fd09d51632995c71d153db709a08ecd0cfa4b963f231e05d7753f67d` · **LF SHA-256:** `3d644033fd09d51632995c71d153db709a08ecd0cfa4b963f231e05d7753f67d`

```json
{
  "name": "atelier-planner",
  "private": true,
  "version": "1.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "lint": "eslint .",
    "preview": "vite preview",
    "typecheck": "tsc -b",
    "layout:census": "bun scripts/layout-census.ts",
    "test:starter": "bun scripts/starter-persistence-smoke.ts",
    "test:voice": "bun scripts/voice-router-smoke.ts",
    "test:updater": "bun scripts/updater-quality-smoke.ts",
    "tauri": "tauri"
  },
  "dependencies": {
    "@fontsource/archivo": "^5.3.0",
    "@fontsource/jetbrains-mono": "^5.3.0",
    "@fontsource/manrope": "^5.3.0",
    "@fortawesome/fontawesome-free": "^7.3.1",
    "@tauri-apps/api": "^2.13.0",
    "@tauri-apps/plugin-process": "^2.4.0",
    "@tauri-apps/plugin-sql": "^2.6.0",
    "@tauri-apps/plugin-updater": "^2.14.1",
    "@tauri-apps/plugin-window-state": "^2.5.1",
    "jspdf": "^4.2.1",
    "phaser": "3",
    "react": "^19.3.1",
    "react-dom": "^19.3.1",
    "three": "^0.185.1"
  },
  "devDependencies": {
    "@eslint/js": "^10.0.1",
    "@tauri-apps/cli": "^2.13.0",
    "@types/node": "^24.19.4",
    "@types/react": "^19.3.3",
    "@types/react-dom": "^19.3.0",
    "@types/three": "^0.185.4",
    "@vitejs/plugin-react": "^6.3.0",
    "autoprefixer": "^10.7.1",
    "eslint": "^10.16.0",
    "eslint-plugin-react-hooks": "^7.1.1",
    "eslint-plugin-react-refresh": "^0.5.8",
    "globals": "^17.14.0",
    "postcss": "^8.5.34",
    "tailwindcss": "^3.4.19",
    "typescript": "~6.0.3",
    "typescript-eslint": "^8.74.0",
    "vite": "^8.4.0"
  }
}
```

### Runtime Asset & Dependency Map

- **Eager Main Entry (`dist/assets/index-*.js` + `three-*.js` + `vendor-pdf-*.js`):**
  1. `main.tsx` -> imports `@fontsource/{archivo,manrope,jetbrains-mono}` (`113` font files across multi-script `.woff`/`.woff2`), `@fortawesome/fontawesome-free/css/all.min.css` (`4` `.woff2` files), `desktopBridge.bootstrapDesktopPersistence()`, and `<App />`.
  2. `App.tsx` -> statically imports `jsPDF` (`781.4 KB` eager chunk overhead), `ITEM_CATALOG` (`catalog.ts` -> **synchronously triggers `MaterialTheme.ts:59` `AtelierWarmMaterials = createMaterialRegistry()` -> `PBRTextures.getPBRTextures()` synthesizing `12 × 3 = 36` `512×512` procedural canvases at module evaluation time!**), `useAtelier`, and `Office2DCanvas` (pulling `Office2DCanvasFallback` + `Office2DRenderer` + `Camera2D` + `hitTest` + `planGeometry` into main JS bundle).
  3. `useAtelier.ts` -> instantiates `new AtelierEngine(container, callbacks)` -> calls `BuildingLoader.loadBuildingGLB('/models/agent-build-v1.glb')` via `GLTFLoader` + `MeshoptDecoder` -> `carveDoorwaysAndBakeWalls()` (`1.88M` tris) -> `applyMaterialTheme()` (custom triplanar `onBeforeCompile` GLSL shader) -> `DoorMeshManager` (doors + `ArchitecturalSeals`) -> `WallSurfaceIndex` -> `buildGlassAndBrandingArchitecture()` -> `setupCampus()` -> `LightingZoneManager` -> `applyPersistedWorkspaceItems()` (`catalog.ts` factories + `StaticBatcher` instancing).
- **On-Demand 2D Switch (`dist/assets/phaser-*.js` + `OfficeScene-*.js`):**
  - Clicking `2D` (`V` shortcut) fires `PixelTransitionOverlay` (`560ms`), pauses 3D rendering (`engine.setRenderingPaused(true)`), unmounts `<Office2DCanvas />` on switch back to 3D (`game.destroy(true)`), and runs `OfficeScene.preload()`:
    - Fetches `/data/atelieros-2d-layout.json` (`181.5 KB`, `226` room items + `60` tree stubs + `6` bots + `7` pets)
    - Preloads `359` tracked public PNGs across `furniture/`, `campus/`, `characters/*/spritesheet.png`, `pets/`, `ui/`, `effects/` (`183` actively rendered, `168` unrendered furniture textures preloaded into GPU VRAM incl. `reception_floor_medallion.png`, `2` unplayed/fallback sprite sheets, `6` fallback campus PNGs, plus `9` duplicate alias keys re-fetching `3` active PNGs), while `203` unreferenced `public/assets/pixel-world/` files (`4.27 MB`: `architecture/`, `rooms/`, `tilesets/`, `furniture/extracted/`, `characters/*/{front,back,left,right}.png`, `manifests/`, `ceo_brain_pulse.gif`) are copied into `dist/` and never requested by runtime code.

---

## 7. Render Lifecycle Source Code

Key exact-line excerpts governing WebGL context initialization, demand-driven `requestAnimationFrame` loops, Phaser sleep/wake transitions, `ResizeObserver`, `visibilitychange`, and cleanup/disposal (all full blocks appear in Sections 3–5):

| Lifecycle Stage | Location | Mechanism & Lifecycle Notes |
|---|---|---|
| **WebGLRenderer & Context Loss/Restore** | `AtelierEngine.ts:294-355` | `new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })` (`preserveDrawingBuffer` defaults `false`); `onWebGLContextLost` calls `e.preventDefault()`, sets `this.contextLost = true`, and invokes `onContextLost?.()` (causing `animate()` at `AtelierEngine.ts:3099` to skip GPU draws, rather than canceling `animFrameId` directly). |
| **StrictMode Mount / Async GLB Race** | `main.tsx:28-34`, `useAtelier.ts:49-97`, `AtelierEngine.ts:446-520`, `BuildingLoader.ts:73-120` | Dev `<React.StrictMode>` constructs Engine #1, calls `dispose()`, and constructs Engine #2. `loadBuildingGLB(...).then(...)` lacks `if (this.disposed) return;`, allowing disposed Engine #1 to run doorway carving, world mutation (`WORLD.floorY`), and `onSceneReady`. |
| **3D Demand Loop & Heartbeat** | `AtelierEngine.ts:366-390, 1429-1483, 2986-3161` | Uses manual `requestAnimationFrame(this.animate)` (not `renderer.setAnimationLoop`). Sleeps (`animFrameId = 0`) when idle/hidden/`renderingPaused`, woken by `invalidateRender()`, `startIdleHeartbeat()` (`1500ms` interval), camera `OrbitControls`, or active agents. |
| **2D Phaser Mount / Destroy & Sleep** | `Office2DCanvas.tsx:245-297, 335-347`, `OfficeScene.ts:742-780, 894-904, 2439-2483` | Constructs `new Phaser.Game` on mount and calls `game.destroy(true)` on unmount (`viewMode !== '2d'`), causing `preload()` (`~380+` Image/XHR objects) to re-run every toggle; sleeps at idle via `this.game.loop.sleep()` + `1500ms` timeout check. |
| **Resize & Desktop Reveal** | `useAtelier.ts:74-96`, `App.tsx:304-323`, `AtelierEngine.ts:3162-3175` | `useAtelier` debounces `ResizeObserver` + `window.resize` via `requestAnimationFrame` -> `engine.resize()`. `App.tsx` waits double-`rAF` before calling `revealDesktopWindow()`. |
| **Full Disposal & Listener Cleanup** | `AtelierEngine.ts:3177-3252`, `OfficeScene.ts:1290-1309` | `AtelierEngine.dispose()` stops `animFrameId`, timers, canvas pointer listeners, `OrbitControls`, `campus`, `doorManager`, geometries/materials/textures, and removes canvas. `OfficeScene.cleanupLifecycle()` clears wake timer, DOM wake listeners, door subscription, pets, and bots. |

---

## 8. Dependency and Call Graphs

### 3D Initialization & Render Graph (Verified Direct/Dynamic Edges)

```mermaid
flowchart TD
    Main["main.tsx: bootstrapDesktopPersistence() -> React.StrictMode -> App"] --> App["App.tsx (static jsPDF, ITEM_CATALOG, Office2DCanvas)"]
    App --> UseAt["useAtelier.ts (ResizeObserver + window.resize)"]
    UseAt -->|"new AtelierEngine()"| Engine["AtelierEngine.ts"]
    Engine -->|"WebGLRenderer + PostFX + OrbitControls"| Render["animate() / rAF demand loop"]
    Engine -->|"loadBuildingGLB('/models/agent-build-v1.glb')"| BL["BuildingLoader.ts (GLTFLoader + MeshoptDecoder)"]
    BL -->|"carveDoorwaysAndBakeWalls()"| Carver["BuildingDoorCarver.ts (Carve 1.88M tris + bake nav walls)"]
    BL -->|"applyMaterialTheme()"| MatTheme["MaterialTheme.ts (onBeforeCompile triplanar shader + PBRTextures)"]
    MatTheme -->|"module-eval getPBRTextures()"| PBR["PBRTextures.ts (12x3 = 36 canvases 512x512)"]
    Engine -->|"then()"| Doors["DoorMeshManager + ArchitecturalSeals"]
    Engine -->|"then()"| WallIdx["WallSurfaceIndex (DDA grid + raycast)"]
    WallIdx --> Glass["GlassArchitecture (probed perimeter + 18 fallback + 2 fullHeightBays + Brain arcs)"]
    Engine -->|"then()"| Campus["CampusEnvironment + AtmosphericSky + LightingZoneManager"]
    Engine -->|"applyPersistedWorkspaceItems()"| Catalog["catalog.ts + StaticBatcher (InstancedMesh)"]
```

### 2D Initialization & Fallback Bundle Graph

```mermaid
flowchart TD
    App2["App.tsx:45 static import Office2DCanvas"] -->|"static index-*.js"| O2DC["Office2DCanvas.tsx"]
    O2DC -->|"static import (:7) -> stays in main index chunk!"| Fallback["Office2DCanvasFallback.tsx -> Office2DRenderer.ts -> Camera2D + painters/* + hitTest.ts"]
    O2DC -->|"dynamic Promise.all() on 2D switch"| AsyncChunks["phaser-*.js + OfficeScene-*.js"]
    AsyncChunks --> Scene["OfficeScene.ts"]
    Scene -->|"fetch"| Json["/data/atelieros-2d-layout.json (226 items + 60 stubs + 6 bots + 7 pets)"]
    Scene -->|"preload()"| Pngs["359 public PNGs (183 rendered, 176 unrendered/fallback, 9 alias loads)"]
    Scene -->|"rebake()"| Bake["bakeStaticPlan.ts -> paintPremiumPlan -> floorTileLibrary + doorSystem + architecturalComponents"]
    Scene -->|"shared utils (cross-coupled into renderer/)"| Hit["renderer/hitTest.ts & renderer/theme.ts (P2D, STATUS_2D)"]
    Scene -->|"shared doorRegistry"| Doors2D["simulation/doorGraph.ts"]
```

### Graph Verification Notes
- **Cyclic Dependencies (`SCCs`):** `0` runtime module cycles (`client/atelier-planner/src` static import graph is a strict DAG; `GlassPresets`/`MaterialTheme`/`SpatialConfig`/`doorGraph` act as shared leaf/mid-layer singletons).
- **Initialization Order (`3D`):** `bootstrapDesktopPersistence()` (async max `2.5s` race) -> `useAtelier` initial `loadInitialPreviewStats()` -> `new AtelierEngine()` (`WebGLRenderer`, `PostFX`, lights, `LightingZoneManager`, floor/plinth, async `loadBuildingGLB(...)` start, `ScreenManager`, `startIdleHeartbeat()`, `AgentController`, `RoomBoards`, `setupSelectionRing()`, `setupEventListeners()`, `invalidateRender(1)` -> `animate()`) -> inside async `loadBuildingGLB().then()`: sets `WORLD.floorY`, carves GLB doorways, applies triplanar PBR shader, builds `DoorMeshManager`, `WallSurfaceIndex`, `GlassArchitecture`, `CampusEnvironment`, `CEOPlayerEntity`/`CEOFirstPersonController`, `loadWorkspaceOnBoot()` (`applyPersistedWorkspaceItems`), `initBrain`, `markShadowsDirty()`, `rebuildStaticBatches()`, and fires `onSceneReady()`. *(Note: module import evaluation runs `AtelierWarmMaterials = createMaterialRegistry()` synchronously before React mounts.)*
- **Destruction Order:** On dev StrictMode or unmount -> `useAtelier` cleanup cancels `resizeRaf`, disconnects `ResizeObserver`, calls `engine.dispose()`, which cancels `animFrameId` / timers, removes listeners, disposes `PostFX`, `DoorMeshManager`, `LightingZoneManager`, `AtmosphericSky`, `CampusEnvironment`, traverses scene geometries/materials/textures (`!sharedAsset` & `!sharedPBR`), and calls `renderer.dispose()`.

---

## 9. GLB Versus Procedural Analysis

| Component | GLB source (`agent-build-v1.glb`) | Procedural source | Runtime usage | Possible duplication |
|---|---|---|---|---|
| **Exterior walls** | Monolithic GLB masonry shell (chamfered SW/SE walls, `1.88M` combined tris) | `BuildingDoorCarver.ts` (`carveDoorwaysAndBakeWalls`), `ArchitecturalSeals.ts` corner seams, coping & baseboard seals, `MaterialTheme.ts` triplanar PBR shader | GLB shell rendered directly with custom GLSL `onBeforeCompile` shader; JS carves holes for openings | Low geometry duplication (procedural strips only patch seams/edges), **high boot CPU cost** from scanning 1.88M tris |
| **Interior walls** | GLB interior partitions & spine (`agent-build-v1.glb`) | `BuildingDoorCarver.ts` slices 12+ arch/door openings + adds jambs/headers/wainscot; `GlassArchitecture.ts` adds interior curved Brain partitions | Both rendered together | Minimal duplication, **heavy boot JS carve (`79,269` tris sliced)** |
| **Floors** | Partial GLB concrete slab & plinth | `ArchitecturalSeals.ts` + `BuildingDoorCarver.buildPhaseHArchitecturalSeals` + `AtelierEngine` plinth/room subfloors (`oak`, `walnut`, granite moat) | Procedural slabs cover/seal z-fighting & doorway voids over GLB slab | **Moderate overlap** at GLB floor base where procedural slabs sit slightly proud to hide GLB floor artifacts |
| **Doors** | None kept (overlapping GLB geometry carved out at boot) | `100%` Procedural `DoorMeshManager` (`BuildingDoorCarver.ts`) synced with `doorGraph.ts` (`doorRegistry`) | Dynamic hinged single/double oak & glass doors + click hitboxes | **Zero duplication** (carved first, then replaced procedurally) |
| **Windows** | Wall apertures/voids molded inside GLB mesh | `100%` Procedural (`GlassArchitecture.ts` + `GlassPresets.ts` + `WallSurfaceIndex.ts` DDA wall probe -> raycasted openings merged with `18` `fallbackArchitecturalWindows` + `2` `fullHeightBays`; `GlassArchitecture.ts:276-667`, measured `32` perimeter windows in runtime scene probe) | Rendered as procedural bronze frames + glass presets | **Zero geometry duplication**; `WallSurfaceIndex` raycasts 1.88M tris at boot to auto-fit mullions |
| **Roof** | None (dollhouse cutaway) | None on HQ (`CampusEnvironment.ts:257` builds pyramid roof on outdoor West Info Kiosk only) | Open top cutaway | None |
| **Furniture** | None | `100%` Procedural multi-part Three.js primitives (`catalog.ts`) + `StaticBatcher` (`90` GPU `InstancedMesh`es) + `ScreenManager` | All `284` starter furniture items generated procedurally in JS | None with GLB; 2D duplicates layout statically via `/data/atelieros-2d-layout.json` |
| **Trees** | None | `100%` Procedural (`CampusEnvironment.ts` displaced icosahedron/cone clusters + instanced grass/leaves) | Rendered around perimeter meadow (`qualityTier` scales density) | Independent procedural 2D Fab PNGs in `campusExterior.ts` |
| **Characters** | None | `100%` Procedural (`characterRig.ts` hierarchical articulated meshes + `CEOPlayerEntity` + `OfficePets3D`) | `7` staff + `4` pets + CEO entity animated procedurally | Separate 2D Phaser `48x48` PNG spritesheets |
| **Brain chamber** | GLB curved rotunda shell/dais carved & patinated | `100%` Procedural `NeuralBrainCore.ts` (lobes, nodes, edges, rotating holographic rings) + `GlassArchitecture` Brain curved glass + `ArchitecturalSeals` granite moat | Hybrid GLB rotunda + procedural Brain centerpiece & bloom | None |

### Technical Simplification & Optimization Assessment (`agent-build-v1.glb`)
1. **Why it is expensive right now:** Because `agent-build-v1.glb` is a single raw Tripo AI-generated solid mesh (`1,878,665` triangles, `1,027,241` vertices, `1` node, `4096×4096` embedded JPEG = `14.57 MB`), the browser must Meshopt-decode 1M+ vertices, scan all `1.88M` triangles in JS on the main thread (`BuildingDoorCarver`), DDA-raycast them (`WallSurfaceIndex`), and compile heavy 9-texture triplanar fragment shaders (`MaterialTheme` `onFirstUse`).
2. **How it can be simplified cleanly without losing visual fidelity:**
   - **Pre-carve & decimate offline (Blender / glTFpack):** Bake all doorway/arch cutouts (`BuildingDoorCarver` bounds) once offline into the GLB itself and decimate planar architectural walls/floors from `1.88M` triangles down to **`~120k–250k` triangles** (`-85%` vertex/triangle count, dramatically shrinking `.glb` download + GPU draw cost and **eliminating the runtime JS `carveMeshGeometry` pass altogether**).
   - **Split exterior walls, interior partitions, floor slabs, and rotunda into named glTF nodes (`4–6` meshes/materials instead of `1` monolith):** Allows standard lightweight PBR `MeshStandardMaterial`s per architectural zone (optionally eliminating or greatly simplifying the 9-sampler fragment branching inside `MaterialTheme.onBeforeCompile`) and avoids runtime bounding-box hacks (`ArchitecturalSeals` floor overlays) by exporting clean flat interior floors directly from the GLB.

---

## 10. Critical Performance Code


#### 1. WebGL Context Creation, Loss/Restore & Visibility Handling — `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` (`L295-L396` of `3252`)
- **Analysis:** Creates WebGLRenderer (preserveDrawingBuffer: false -> cleared backbuffer shows .blueprint-grid underneath if unpainted/lost); onWebGLContextLost sets contextLost = true (gating animate() at L3099) and visibilitychange cancels rAF on tabHidden.
- **On-Disk SHA-256:** `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3`

```ts
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = envPreset.exposure;
    this.renderer.transmissionResolutionScale = 0.25;
    container.appendChild(this.renderer.domElement);

    this.onWebGLContextLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.callbacks.onContextLost?.();
      console.warn('⚠️ WebGL context lost — pausing 3D frame render until restored');
    };
    this.onWebGLContextRestored = () => {
      this.contextLost = false;
      this.markShadowsDirty();
      this.callbacks.onContextRestored?.();
      console.log('♻️ WebGL context restored — resuming 3D rendering');
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onWebGLContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onWebGLContextRestored);

    const glCtx = this.renderer.getContext();
    this.isSoftwareRenderer = detectSoftwareWebGL(glCtx);
    const effectiveInitTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
    const initTierCfg = QUALITY_TIER_CONFIGS[effectiveInitTier];
    this.renderer.shadowMap.enabled = !this.isSoftwareRenderer && initTierCfg.shadowsEnabled;
    glassLibrary.setSoftwareRenderer(this.isSoftwareRenderer);
    this.renderer.setPixelRatio(this.effectivePixelRatio(effectiveInitTier));
    this.renderer.setSize(initW, initH);

    // Phase 13 H1 — cinematic post-processing (bloom + tone-mapped output); bypass on Eco or software WebGL.
    this.postfx = new PostFX(this.renderer, this.scene, this.camera, {
      disabled: this.isSoftwareRenderer,
    });
    this.postfx.setBloomEnabled(!this.isSoftwareRenderer && initTierCfg.bloomEnabled);
    this.postfx.setBloomParams(initTierCfg.bloomStrength);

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
      if (this.tabHidden) {
        if (this.animFrameId) {
          cancelAnimationFrame(this.animFrameId);
          this.animFrameId = 0;
        }
        if (this.frameYieldTimer !== null) {
          window.clearTimeout(this.frameYieldTimer);
          this.frameYieldTimer = null;
        }
      } else {
        this.lastFrameTime = performance.now();
        this.invalidateRender(3);
      }
    };
    document.addEventListener('visibilitychange', this.onVisibilityChange);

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
```

#### 2. Async GLB Boot Missing Disposal Guard (StrictMode Double-Boot Race) — `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` (`L446-L520` of `3252`)
- **Analysis:** React.StrictMode mounts & disposes Engine #1 before constructing Engine #2; async .then() lacks if (this.disposed) return, executing doorway carving, world mutation, campus build, and onSceneReady twice.
- **On-Disk SHA-256:** `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3`

```ts
    loadBuildingGLB('/models/agent-build-v1.glb', { softwareRenderer: this.isSoftwareRenderer }).then((building) => {
      this.buildingRoot.add(building);
      this.frameBuilding(building);
      // Phase 13 H3/I3 — sky-side campus (grass, trees, entrance walkway,
      // emissive path lights, contact shadow). Needs the loaded building for
      // its bbox, hence here — right after frameBuilding.
      // v4.3 — restored unconditionally: with the idle spin gone the world is
      // fully static, and the campus (grass, trees, walkway, path lights,
      // contact shadow) supplies the real depth the backdrop used to fake.
      const effectiveSceneTier: QualityTier = this.isSoftwareRenderer ? 'eco' : normalizeQualityTier(this.qualityTier);
      this.campus = setupCampus(this.scene, building, effectiveSceneTier);

      WORLD.floorY = (building.userData.floorY as number) ?? 0;
      this.floor.position.y = WORLD.floorY;
      this.selectionRing.position.y = WORLD.floorY + 0.12;
      this.agentController.floorY = WORLD.floorY;
      this.lightingZones?.syncFloorY(WORLD.floorY);
      doorRegistry.resetDefaults();
      this.doorManager = new DoorMeshManager(WORLD.floorY);
      this.scene.add(this.doorManager.group);
      const wallSurfaceIndex = new WallSurfaceIndex(building, WORLD.floorY);
      this.wallSurfaceIndex = wallSurfaceIndex;
      this.glassArchitecture = buildGlassAndBrandingArchitecture(building, WORLD.floorY, wallSurfaceIndex);
      this.scene.add(this.glassArchitecture.group);
      this.openingRegistry = buildArchitecturalOpeningRegistry(
        WORLD.floorY,
        this.glassArchitecture.windowSpecs,
      );
      glassLibrary.applyQualityTier(effectiveSceneTier);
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
    }).catch((err: unknown) => {
      console.error('Failed to load building GLB', err);
      const detail = err instanceof Error ? err.message : 'Unable to load 3D office building model';
      this.callbacks.onEngineError?.(detail);
    });
```

#### 3. Render-on-Demand Scheduler, Invalidation & 1500ms Idle Heartbeat — `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` (`L1429-L1483` of `3252`)
- **Analysis:** Manual rAF scheduling (0 uses of renderer.setAnimationLoop across repo) paired with 1500ms interval heartbeat to wake simulation ticks.
- **On-Disk SHA-256:** `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3`

```ts
  private scheduleAnimateFrame(): void {
    if (this.disposed || this.tabHidden || this.animFrameId !== 0 || this.frameYieldTimer !== null) return;
    this.lastFrameTime = performance.now();
    this.animFrameId = requestAnimationFrame(this.animate);
  }

  public invalidateRender(frames = 2): void {
    this.dirtyFramesRemaining = Math.max(this.dirtyFramesRemaining, frames);
    this.softwareRenderDirty = true;
    this.scheduleAnimateFrame();
  }

  private markSoftwareRenderDirty(): void {
    this.invalidateRender(2);
  }

  private startIdleHeartbeat(): void {
    if (this.idleHeartbeatTimer !== null) window.clearInterval(this.idleHeartbeatTimer);
    // Lightweight 1.5s simulation check only while window is visible and WebGL rAF is asleep
    this.idleHeartbeatTimer = window.setInterval(() => {
      if (this.disposed || this.tabHidden || this.animFrameId !== 0 || this.frameYieldTimer !== null) return;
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

```

#### 4. Three.js Main Render Loop, Wake/Sleep Gate & Demand Pausing — `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` (`L2986-L3161` of `3252`)
- **Analysis:** Updates lights/doors/agents/brain and skips composer/renderer work when idle, hidden, or renderingPaused (2D mode active).
- **On-Disk SHA-256:** `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3`

```ts
  private animate = () => {
    this.animFrameId = 0;
    if (this.disposed || this.tabHidden) return;
    const frameStart = performance.now();
    const now = frameStart;
    const dt = Math.min(Math.max((now - this.lastFrameTime) * 0.001, 0.001), 0.10);
    this.lastFrameTime = now;
    const t = now * 0.001;

    if (this.dirtyFramesRemaining > 0) this.dirtyFramesRemaining--;

    const agentsMoving = this.agentController.hasActiveAnimation();
    const cameraMoving =
      this.orbitInteracting || this.activeCameraTween !== null || this.isCeoFirstPerson;

    if (this.renderingPaused) {
      if (agentsMoving) {
        const simState = simulationTime.step(dt);
        const envState = evaluateEnvironmentAtTime(simState.minutesOfDay);
        this.applyEnvironmentState(envState, simState.minutesOfDay, t);
        doorRegistry.step(dt);
        this.agentController.update(dt, t, this.callbacks);
        if (!this.disposed && !this.tabHidden) {
          this.animFrameId = requestAnimationFrame(this.animate);
        }
      }
      return;
    }

    const simState = simulationTime.step(dt);
    const envState = evaluateEnvironmentAtTime(simState.minutesOfDay);
    this.applyEnvironmentState(envState, simState.minutesOfDay, t);
    this.lightingZones?.update(
      dt,
      envState.nightFactor,
      simState.minutesOfDay,
      this.placedItems,
      (x, z) => this.resolveRoomZoneAt(x, z),
      this.workstationRegistry?.getAllWorkstations() ?? [],
    );

    if (agentsMoving || this.dirtyFramesRemaining > 0) {
      this.campus?.update?.(t, dt);
    }
    doorRegistry.step(dt);
    this.doorManager?.update(dt);

    if (this.egressArrows.length > 0) {
      this.egressArrows.forEach(arrow => {
        const mat = arrow.material as THREE.MeshBasicMaterial;
        arrow.userData.phase = (arrow.userData.phase + dt * 0.35) % 1;
        const pos = arrow.userData.curve.getPoint(arrow.userData.phase);
        const tangent = arrow.userData.curve.getTangent(arrow.userData.phase).normalize();
        arrow.position.copy(pos); arrow.position.y = WORLD.floorY + 0.1;
        arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
        mat.opacity = 0.4 + Math.sin(arrow.userData.phase * Math.PI) * 0.6;
        mat.transparent = true;
      });
    }

    if (this.selectionRing.visible) {
      const s = 1 + Math.sin(now * 0.006) * 0.04;
      this.selectionRing.scale.set(s, s, 1);
    }

    if (this.screenManager.hudMesh) {
      this.screenManager.hudMesh.lookAt(this.activeCamera.position);
      this.screenManager.hudMesh.position.y = this.screenManager.hudBaseY + Math.sin(t * 1.5) * 0.1;
    }

    this.agentController.update(dt, t, this.callbacks);
    if (agentsMoving || cameraMoving || this.dirtyFramesRemaining > 0) {
      this.officePets?.update(dt, t);
    }
    this.ceoController?.update(dt);
    if (this.isCeoFirstPerson && now - this.lastCeoEmitTime >= 120) {
      this.lastCeoEmitTime = now;
      this.emitCeoPoseSnapshot(false);
    }

    const audioBytes = this.simAudioOverride ?? this.voiceAudioProvider?.() ?? null;
    const activeTasks = this.liveDisplayContext.tasks.filter(tsk => tsk.status === 'running').length;
    const workingAgents = this.placedItems.filter(i => i.status === 'working' || i.status === 'celebrate').length;
    const activityLevel = Math.min(1, activeTasks * 0.55 + workingAgents * 0.2);

    if (this.neuralBrain) {
      const env = this.neuralBrain.update(t, dt, audioBytes, activityLevel);
      if (this.brainLight) {
        this.brainLight.intensity = 1.15 + Math.sin(t * 2) * 0.22 + activityLevel * 0.35 + env.amplitude * 1.1;
      }
    } else if (this.brainLight) {
      this.brainLight.intensity = 1.15 + Math.sin(t * 2) * 0.25;
    }

    if (!this.isCeoFirstPerson) {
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
    if (this.roomLabelsGroup) updateBannerPlacement(this.roomLabelsGroup, this.activeCamera, WORLD.floorY);

    let softwareDidRender = false;
    if (!this.contextLost) {
      const shouldRender =
        !this.isSoftwareRenderer ||
        this.softwareRenderDirty ||
        cameraMoving ||
        agentsMoving ||
        now - this.lastSoftwareRenderAt >= 5000;
      if (shouldRender) {
        this.updateSmartDisplays(false);
        if (this.isSoftwareRenderer) {
          this.renderer.render(this.scene, this.activeCamera);
          this.softwareRenderDirty = false;
          this.lastSoftwareRenderAt = performance.now();
          softwareDidRender = true;
        } else {
          if (now - this.lastShadowUpdate > 240 && agentsMoving) {
            this.renderer.shadowMap.needsUpdate = true;
            this.lastShadowUpdate = now;
          }
          this.postfx.render();
        }
      }
    }

    // Re-check whether continuous rendering is still needed; otherwise sleep completely (0% idle GPU)
    const continueLoop =
      this.dirtyFramesRemaining > 0 ||
      this.orbitInteracting ||
      this.activeCameraTween !== null ||
      this.isCeoFirstPerson ||
      this.draggingId !== null ||
      this.selectedItemType !== null ||
      this.egressArrows.length > 0 ||
      this.agentController.hasActiveAnimation() ||
      Boolean(this.simAudioOverride) ||
      Boolean(this.idleSpinEnabled && this.controls.autoRotate);

    if (!this.disposed && !this.tabHidden && continueLoop) {
      const elapsedMs = performance.now() - frameStart;
      if (this.isSoftwareRenderer && softwareDidRender) {
        this.animFrameId = requestAnimationFrame(() => {
          this.lastSoftwareRenderAt = performance.now();
          if (this.disposed || this.tabHidden) { this.animFrameId = 0; return; }
          const breatherMs = this.softwareRenderDirty || cameraMoving ? 320 : 450;
          this.frameYieldTimer = window.setTimeout(() => {
            this.frameYieldTimer = null;
            this.scheduleAnimateFrame();
          }, breatherMs);
        });
      } else if (this.isSoftwareRenderer || elapsedMs > 50) {
        const yieldMs = this.isSoftwareRenderer
          ? 250
          : Math.max(32, Math.min(250, Math.round(elapsedMs * 0.6)));
        this.frameYieldTimer = window.setTimeout(() => {
          this.frameYieldTimer = null;
          this.scheduleAnimateFrame();
        }, yieldMs);
      } else {
        this.animFrameId = requestAnimationFrame(this.animate);
      }
    }
  };

```

#### 5. Import-Time Texture Synthesis (12 x 3 = 36 Procedural Canvases) — `client/atelier-planner/src/features/canvas/architecture/MaterialTheme.ts` (`L50-L62` of `367`)
- **Analysis:** Evaluates createMaterialRegistry() -> getPBRTextures() synchronously at module import time (15.7% cold boot CPU) before App mounts.
- **On-Disk SHA-256:** `8a4b709114c7dec8e3ac30d97a91cb378e66080d6a56e2f11b4be876c277f3a9`

```ts
    brainStone: texturedStd(pbr.brainStone, 0xFFFFFF, 0.72, 0.08, 0.65),
    plant:     texturedStd(pbr.foliage, 0xDCECC8, 0.88, 0.0, 0.45),
    pot:       texturedStd(pbr.stoneDark, 0xD48358, 0.82, 0.0, 0.35),
    stone:     texturedStd(pbr.stonePath, 0xF0E6D8, 0.88, 0.0, 0.60, { envMapIntensity: 0.28 }),
    default:   texturedStd(pbr.sandstone, 0xE6D1B8, 0.85, 0.0, 0.40),
    painted:   new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.84, metalness: 0.02, envMapIntensity: 0.28 }),
  };
}

export const AtelierWarmMaterials = createMaterialRegistry();

const BOOK_MATS = [0x824334, 0x5D3E2D, 0x4E6851, 0x3D5573, 0xA67546, 0x6F4660].map(c => M(c, 0.82));

```

#### 6. Custom Triplanar GLSL Shader Compilation (onBeforeCompile / onFirstUse) — `client/atelier-planner/src/features/canvas/architecture/MaterialTheme.ts` (`L124-L165` of `367`)
- **Analysis:** Replaces monolithic Tripo GLB material with 9 PBR uniform samplers + origMap triplanar blending (37.8% cold boot CPU on first-frame shader compile).
- **On-Disk SHA-256:** `8a4b709114c7dec8e3ac30d97a91cb378e66080d6a56e2f11b4be876c277f3a9`

```ts
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorY = { value: floorY };
    shader.uniforms.uBrainCenter = { value: new THREE.Vector2(brainCenter.x, brainCenter.z) };
    shader.uniforms.uBrainRadius = { value: brainRadius };
    shader.uniforms.uAiClubBounds = {
      value: new THREE.Vector4(aiClub?.minX ?? 1, aiClub?.maxX ?? 22.5, aiClub?.minZ ?? -16.5, aiClub?.maxZ ?? -8),
    };
    shader.uniforms.uRecBounds = {
      value: new THREE.Vector4(reception?.minX ?? 15, reception?.maxX ?? 22.5, reception?.minZ ?? -7.5, reception?.maxZ ?? 7.5),
    };
    shader.uniforms.uHasTripoMap = { value: origMap ? 1.0 : 0.0 };
    shader.uniforms.uSandMap = { value: pbr.sandstone.map };
    shader.uniforms.uSandNorm = { value: pbr.sandstone.normalMap };
    shader.uniforms.uCopingMap = { value: pbr.coping.map };
    shader.uniforms.uOakMap = { value: pbr.oak.map };
    shader.uniforms.uOakNorm = { value: pbr.oak.normalMap };
    shader.uniforms.uWalnutMap = { value: pbr.walnut.map };
    shader.uniforms.uStoneDarkMap = { value: pbr.stoneDark.map };
    shader.uniforms.uBrainMap = { value: pbr.brainStone.map };
    shader.uniforms.uStonePathMap = { value: pbr.stonePath.map };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAtelierWorldPos;
varying vec3 vAtelierWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 atelierWp = modelMatrix * vec4( transformed, 1.0 );
vAtelierWorldPos = atelierWp.xyz;
vAtelierWorldNorm = normalize( mat3( modelMatrix ) * objectNormal );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAtelierWorldPos;
varying vec3 vAtelierWorldNorm;
```

#### 7. Complete 1.88M-Triangle Runtime GLB Doorway Carving Loop — `client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts` (`L145-L370` of `1908`)
- **Analysis:** Complete carveMeshGeometry() implementation iterating 1,878,665 triangles of agent-build-v1.glb on boot JS thread to slice door/arch carve boxes while keeping untouched triangles indexed.
- **On-Disk SHA-256:** `729b1ef6828849a826985c50177b1aa56d451ad38420ff214a4af5096c2be944`

```ts
function carveMeshGeometry(
  mesh: THREE.Mesh,
  worldCarveBoxes: CarveVolume3D[],
): number {
  const geom = mesh.geometry as THREE.BufferGeometry;
  const posAttr = geom.getAttribute('position');
  if (!posAttr || worldCarveBoxes.length === 0) return 0;

  mesh.updateWorldMatrix(true, false);
  const mw = mesh.matrixWorld;
  const me = mw.elements;
  const affine = me[3] === 0 && me[7] === 0 && me[11] === 0 && me[15] === 1;
  const mwInv = mw.clone().invert();
  const normMatWorld = new THREE.Matrix3().getNormalMatrix(mw);
  const normMatLocal = new THREE.Matrix3().getNormalMatrix(mwInv);

  const normAttr = geom.getAttribute('normal');
  const uvAttr = geom.getAttribute('uv');
  const idx = geom.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount === 0) return 0;

  let unionMinX = Infinity, unionMaxX = -Infinity;
  let unionMinY = Infinity, unionMaxY = -Infinity;
  let unionMinZ = Infinity, unionMaxZ = -Infinity;
  for (const box of worldCarveBoxes) {
    if (box.minX < unionMinX) unionMinX = box.minX;
    if (box.maxX > unionMaxX) unionMaxX = box.maxX;
    if (box.minYRel < unionMinY) unionMinY = box.minYRel;
    if (box.maxYRel > unionMaxY) unionMaxY = box.maxYRel;
    if (box.minZ < unionMinZ) unionMinZ = box.minZ;
    if (box.maxZ > unionMaxZ) unionMaxZ = box.maxZ;
  }

  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  // Keep untouched triangles indexed instead of de-indexing the entire mesh (~1.88M tris).
  const keptIndices = new Uint32Array(triCount * 3);
  let keptCount = 0;

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  let carvedCount = 0;

  const readVertWorld = (vi: number): PolyVertex => {
    vTmp.set(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi)).applyMatrix4(mw);
    const pv: PolyVertex = { pos: [vTmp.x, vTmp.y, vTmp.z] };
    if (normAttr) {
      nTmp.set(normAttr.getX(vi), normAttr.getY(vi), normAttr.getZ(vi)).applyMatrix3(normMatWorld).normalize();
      pv.norm = [nTmp.x, nTmp.y, nTmp.z];
    }
    if (uvAttr) {
      pv.uv = [uvAttr.getX(vi), uvAttr.getY(vi)];
    }
    return pv;
  };

  const emitVertexLocal = (pv: PolyVertex) => {
    vTmp.set(pv.pos[0], pv.pos[1], pv.pos[2]).applyMatrix4(mwInv);
    outPos.push(vTmp.x, vTmp.y, vTmp.z);
    if (normAttr) {
      if (pv.norm) {
        nTmp.set(pv.norm[0], pv.norm[1], pv.norm[2]).applyMatrix3(normMatLocal).normalize();
        outNorm.push(nTmp.x, nTmp.y, nTmp.z);
      } else {
        outNorm.push(0, 1, 0);
      }
    }
    if (uvAttr) {
      outUv.push(pv.uv?.[0] ?? 0, pv.uv?.[1] ?? 0);
    }
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    let ax: number, ay: number, az: number;
    let bx: number, by: number, bz: number;
    let cx: number, cy: number, cz: number;

    if (affine) {
      const x0 = posAttr.getX(i0), y0 = posAttr.getY(i0), z0 = posAttr.getZ(i0);
      const x1 = posAttr.getX(i1), y1 = posAttr.getY(i1), z1 = posAttr.getZ(i1);
      const x2 = posAttr.getX(i2), y2 = posAttr.getY(i2), z2 = posAttr.getZ(i2);
      ax = me[0] * x0 + me[4] * y0 + me[8] * z0 + me[12];
      ay = me[1] * x0 + me[5] * y0 + me[9] * z0 + me[13];
      az = me[2] * x0 + me[6] * y0 + me[10] * z0 + me[14];
      bx = me[0] * x1 + me[4] * y1 + me[8] * z1 + me[12];
      by = me[1] * x1 + me[5] * y1 + me[9] * z1 + me[13];
      bz = me[2] * x1 + me[6] * y1 + me[10] * z1 + me[14];
      cx = me[0] * x2 + me[4] * y2 + me[8] * z2 + me[12];
      cy = me[1] * x2 + me[5] * y2 + me[9] * z2 + me[13];
      cz = me[2] * x2 + me[6] * y2 + me[10] * z2 + me[14];
    } else {
      vTmp.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)).applyMatrix4(mw);
      ax = vTmp.x; ay = vTmp.y; az = vTmp.z;
      vTmp.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1)).applyMatrix4(mw);
      bx = vTmp.x; by = vTmp.y; bz = vTmp.z;
      vTmp.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2)).applyMatrix4(mw);
      cx = vTmp.x; cy = vTmp.y; cz = vTmp.z;
    }

    const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    const minY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    const maxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
    const minZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    const maxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);

    let overlapsAny = false;
    if (
      maxX > unionMinX && minX < unionMaxX &&
      maxY > unionMinY && minY < unionMaxY &&
      maxZ > unionMinZ && minZ < unionMaxZ
    ) {
      for (let bIdx = 0; bIdx < worldCarveBoxes.length; bIdx++) {
        const box = worldCarveBoxes[bIdx];
        if (
          maxX > box.minX && minX < box.maxX &&
          maxY > box.minYRel && minY < box.maxYRel &&
          maxZ > box.minZ && minZ < box.maxZ
        ) {
          overlapsAny = true;
          break;
        }
      }
    }

    if (!overlapsAny) {
      keptIndices[keptCount++] = i0;
      keptIndices[keptCount++] = i1;
      keptIndices[keptCount++] = i2;
      continue;
    }

    let polys: PolyVertex[][] = [[readVertWorld(i0), readVertWorld(i1), readVertWorld(i2)]];

    for (const box of worldCarveBoxes) {
      const nextPolys: PolyVertex[][] = [];
      let changed = false;
      for (const p of polys) {
        const res = subtractBoxFromPolygon(p, box);
        if (res.length !== 1 || res[0] !== p) changed = true;
        nextPolys.push(...res);
      }
      if (changed) carvedCount++;
      polys = nextPolys;
      if (polys.length === 0) break;
    }

    for (const poly of polys) {
      for (let k = 1; k + 1 < poly.length; k++) {
        emitVertexLocal(poly[0]);
        emitVertexLocal(poly[k]);
        emitVertexLocal(poly[k + 1]);
      }
    }
  }

  if (carvedCount === 0 && keptCount === triCount * 3) {
    return 0;
  }

  const origVertCount = posAttr.count;
  const extraVertCount = Math.floor(outPos.length / 3);
  const totalVertCount = origVertCount + extraVertCount;

  const finalPos = new Float32Array(totalVertCount * 3);
  for (let i = 0; i < origVertCount; i++) {
    const o = i * 3;
    finalPos[o] = posAttr.getX(i);
    finalPos[o + 1] = posAttr.getY(i);
    finalPos[o + 2] = posAttr.getZ(i);
  }
  finalPos.set(outPos, origVertCount * 3);

  const nextGeom = new THREE.BufferGeometry();
  nextGeom.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));

  if (normAttr && outNorm.length === outPos.length) {
    const finalNorm = new Float32Array(totalVertCount * 3);
    for (let i = 0; i < origVertCount; i++) {
      const o = i * 3;
      finalNorm[o] = normAttr.getX(i);
      finalNorm[o + 1] = normAttr.getY(i);
      finalNorm[o + 2] = normAttr.getZ(i);
    }
    finalNorm.set(outNorm, origVertCount * 3);
    nextGeom.setAttribute('normal', new THREE.BufferAttribute(finalNorm, 3));
  } else {
    nextGeom.computeVertexNormals();
  }

  if (uvAttr) {
    const finalUv = new Float32Array(totalVertCount * 2);
    for (let i = 0; i < origVertCount; i++) {
      const o = i * 2;
      finalUv[o] = uvAttr.getX(i);
      finalUv[o + 1] = uvAttr.getY(i);
    }
    if (outUv.length === extraVertCount * 2) {
      finalUv.set(outUv, origVertCount * 2);
    }
    nextGeom.setAttribute('uv', new THREE.BufferAttribute(finalUv, 2));
  }

  const totalIdxCount = keptCount + extraVertCount;
  const finalIdx = totalVertCount <= 65535
    ? new Uint16Array(totalIdxCount)
    : new Uint32Array(totalIdxCount);
  finalIdx.set(keptIndices.subarray(0, keptCount), 0);
  for (let i = 0; i < extraVertCount; i++) {
    finalIdx[keptCount + i] = origVertCount + i;
  }
  nextGeom.setIndex(new THREE.BufferAttribute(finalIdx, 1));
  nextGeom.computeBoundingBox();
  nextGeom.computeBoundingSphere();

  geom.dispose();
  mesh.geometry = nextGeom;
  return carvedCount;
}
```

#### 8. DDA Spatial Wall Triangle Raycasting (14.0% Cold Boot CPU) — `client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts` (`L95-L188` of `713`)
- **Analysis:** Möller-Trumbore horizontal ray probes across carved GLB wall triangles used by GlassArchitecture window placement.
- **On-Disk SHA-256:** `60cb2f62fe6603617b3a1926d024ad30230725623b79900242b41bc5f6cbbee0`

```ts
  raycastHorizontal(
    ox: number,
    oy: number,
    oz: number,
    dxRaw: number,
    dzRaw: number,
    maxDist = 14.0,
  ): HorizontalRayHit | null {
    const len = Math.hypot(dxRaw, dzRaw);
    if (len < 1e-6) return null;
    const dx = dxRaw / len;
    const dz = dzRaw / len;

    let bestT = maxDist;
    let bestTri = null as TriData | null;
    const seen = new Set<TriData>();

    const stepSample = this.cellSize * 0.65;
    let prevKey = '';
    for (let s = 0; s <= maxDist; s += stepSample) {
      const cx = Math.floor((ox + dx * s) / this.cellSize);
      const cz = Math.floor((oz + dz * s) / this.cellSize);
      for (let oxCell = -1; oxCell <= 1; oxCell++) {
        for (let ozCell = -1; ozCell <= 1; ozCell++) {
          const key = `${cx + oxCell},${cz + ozCell}`;
          if (oxCell === 0 && ozCell === 0) {
            if (key === prevKey) continue;
            prevKey = key;
          }
          const bucket = this.bins.get(key);
          if (!bucket) continue;

          for (const tri of bucket) {
            if (seen.has(tri)) continue;
            seen.add(tri);

            // Fast Y-band reject before Möller–Trumbore
            if (
              (tri.ay < oy && tri.by < oy && tri.cy < oy) ||
              (tri.ay > oy && tri.by > oy && tri.cy > oy)
            ) {
              continue;
            }

            const e1x = tri.bx - tri.ax;
            const e1y = tri.by - tri.ay;
            const e1z = tri.bz - tri.az;
            const e2x = tri.cx - tri.ax;
            const e2y = tri.cy - tri.ay;
            const e2z = tri.cz - tri.az;

            // h = dir x e2 (dir.y === 0)
            const hx = -dz * e2y;
            const hy = dz * e2x - dx * e2z;
            const hz = dx * e2y;
            const a = e1x * hx + e1y * hy + e1z * hz;
            if (Math.abs(a) < 1e-7) continue;

            const f = 1 / a;
            const sx = ox - tri.ax;
            const sy = oy - tri.ay;
            const sz = oz - tri.az;
            const u = f * (sx * hx + sy * hy + sz * hz);
            if (u < -0.0001 || u > 1.0001) continue;

            const qx = sy * e1z - sz * e1y;
            const qy = sz * e1x - sx * e1z;
            const qz = sx * e1y - sy * e1x;
            const v = f * (dx * qx + dz * qz);
            if (v < -0.0001 || u + v > 1.0002) continue;

            const t = f * (e2x * qx + e2y * qy + e2z * qz);
            if (t > 0.01 && t < bestT) {
              bestT = t;
              bestTri = tri;
            }
          }
        }
      }
      if (bestTri && s > bestT + this.cellSize) break;
    }

    const hit = bestTri;
    if (!hit) return null;
    // Flip normal so it points back toward ray origin (double-sided GLB support)
    const dot = hit.nx * dx + hit.nz * dz;
    const sign = dot > 0 ? -1 : 1;
    return {
      dist: bestT,
      point: new THREE.Vector3(ox + dx * bestT, oy, oz + dz * bestT),
      normal: new THREE.Vector3(hit.nx * sign, hit.ny * sign, hit.nz * sign).normalize(),
    };
  }
}
```

#### 9. GPU InstancedMesh Static Batching & Shared Geometry Cache — `client/atelier-planner/src/features/canvas/engine/StaticBatcher.ts` (`L1-L95` of `131`)
- **Analysis:** Batches repeated static furniture sub-meshes sharing BufferGeometry + Material into InstancedMesh draw calls.
- **On-Disk SHA-256:** `1e5852a7309fa931abd7ce550d85b0dfc0908d20dbfd477b2b4fe5d8dc43413d`

```ts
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
```

#### 10. Phaser 2D Mount/Destroy Cycle & Visibility Listener — `client/atelier-planner/src/features/office2d/Office2DCanvas.tsx` (`L244-L298` of `397`)
- **Analysis:** Constructs Phaser.Game on every 2D view entry and calls game.destroy(true) on every 3D return, repeating preload() and ~1,100-2,000 Loader listener allocations.
- **On-Disk SHA-256:** `7ace8d179c0b670a3f8f888700773168262d2b57ee50e98d3245741d8d1e186a`

```tsx

  useEffect(() => {
    let disposed = false;
    let game: import('phaser').Game | null = null;
    Promise.all([import('phaser'), import('./phaser/OfficeScene')])
      .then(([phaserMod, { OfficeScene: Scene }]) => {
        const parent = hostRef.current;
        if (disposed || !parent) return;
        const Phaser = (phaserMod as unknown as { default?: typeof phaserMod }).default ?? phaserMod;
        const softwareRenderer = engineRef.current?.isSoftwareWebGL ?? detectSoftwareWebGL();
        const scene = new Scene({
          getAgents: () => agentsRef.current(),
          onSelect: (id) => onSelectRef.current(id),
          onSelectBot: (botId) => onSelectBotRef.current?.(botId),
          onHover: (hit, at) => hoverRef.current(hit, at),
          getViewportInsets: () => getInsets(),
          onAgentRuntimeUpdate: (snap) => onRuntimeRef.current?.(snap),
          onHelperBotsUpdate: (bots) => onBotsRef.current?.(bots),
          onNavigationNotice: (msg) => onNoticeRef.current?.(msg),
          softwareRenderer,
        });
        game = new Phaser.Game({
          type: softwareRenderer ? Phaser.CANVAS : Phaser.AUTO,
          parent,
          backgroundColor: '#201F2B',
          scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
          render: { antialias: false, pixelArt: true, roundPixels: true, preserveDrawingBuffer: true },
          fps: softwareRenderer
            ? { target: 10, limit: 10, forceSetTimeOut: true }
            : { target: 30, limit: 30 },
          scene: [scene],
        });
        sceneRef.current = scene;
        setMode('phaser');
      })
      .catch(() => { if (!disposed) setMode('fallback'); });
    const onVisibilityChange = () => {
      if (!game) return;
      if (document.hidden) {
        game.loop?.sleep();
      } else {
        sceneRef.current?.wakeLoop(10);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      sceneRef.current?.cleanupLifecycle();
      sceneRef.current = null;
      game?.destroy(true);
      game = null;
    };
  }, [getInsets, engineRef]);

```

#### 11. Phaser 2D Asset Preloading (~380+ Image/XHRs + 9 Alias Keys) — `client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts` (`L315-L408` of `2900`)
- **Analysis:** Preloads 359 PNGs (168 unrendered furniture textures) + 9 duplicate alias keys on every 2D mount.
- **On-Disk SHA-256:** `d2680672369af344e21f489edc563d9daa1527c84996a8d720e669574069b161`

```ts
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

    // 2. Layout JSON (230 reconstructed objects + workstations + pets)
    this.load.json('office_layout_data', '/data/atelieros-2d-layout.json');

    // 3. Environmental Effects & Animated Spritesheets
    this.load.spritesheet('ceo_brain_pulse_sheet', '/assets/pixel-world/effects/ceo_brain_pulse_sheet.png', {
      frameWidth: 64, frameHeight: 64,
    });
    this.load.spritesheet('monitor_telemetry_sheet', '/assets/pixel-world/effects/monitor_telemetry_sheet.png', {
      frameWidth: 24, frameHeight: 16,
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

    // 5. Typed Asset Catalog Preload (LimeZu mined props, P2 heroes, Campus Fab oaks/shrubs)
    for (const asset of getAssetTextureKeysForPreload()) {
      loadImg(asset.id, asset.url);
    }

    // Backwards-compatible short alias keys
    loadImg('limezu_exec_desk', '/assets/pixel-world/furniture/limezu_executive_mahogany_desk.png');
    loadImg('limezu_conf_table', '/assets/pixel-world/furniture/limezu_conference_table_long.png');
    loadImg('limezu_espresso_bar', '/assets/pixel-world/furniture/limezu_espresso_coffee_bar.png');
    loadImg('limezu_server_rack', '/assets/pixel-world/furniture/limezu_server_rack_dual.png');
    loadImg('limezu_cyber_monitor', '/assets/pixel-world/furniture/limezu_cyber_dual_monitor.png');
    loadImg('limezu_bookshelf_oak', '/assets/pixel-world/furniture/limezu_bookshelf_oak_tall.png');
    loadImg('limezu_monstera_plant', '/assets/pixel-world/furniture/limezu_potted_monstera_plant.png');
    loadImg('library_globe', '/assets/pixel-world/furniture/library_globe_pedestal.png');
    loadImg('reception_medallion', '/assets/pixel-world/furniture/reception_floor_medallion.png');

    // 6. Outdoor Campus 16x16 Tileset & Sprites (including pixel-converted green Fab oaks/shrubs)
    const campusSprites = [
      'outdoor_tileset', 'pond_water', 'pond_lilies_koi', 'bridge_wooden', 'west_info_kiosk', 'north_trellis_arch',
      'flowerbed_planter', 'flower_hedge_strip', 'park_bench_h', 'park_bench_v', 'campus_boulder',
      'lamp_post_amber', 'lamp_post_white', 'lamp_glow', 'bush_cluster', 'shrub_small',
      'tree_oak_lg_trunk', 'tree_oak_lg_canopy', 'tree_oak_md_trunk', 'tree_oak_md_canopy',
      'tree_oak_sm_trunk', 'tree_oak_sm_canopy',
      ...FAB_CAMPUS_TEXTURES,
    ];
    for (const cs of campusSprites) {
      loadImg(cs, `/assets/pixel-world/campus/${cs}.png`);
    }
  }

```

#### 12. Phaser 2D Wake/Sleep Idle Loop Gate & 1500ms Poll Timer — `client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts` (`L2439-L2483` of `2900`)
- **Analysis:** Sleeps Phaser main loop (game.loop.sleep()) when camera, drags, agents, bots, pets, and Brain are settled.
- **On-Disk SHA-256:** `d2680672369af344e21f489edc563d9daa1527c84996a8d720e669574069b161`

```ts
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
```

#### 13. ResizeObserver & Engine Creation/Teardown in React Hook — `client/atelier-planner/src/features/workspace/hooks/useAtelier.ts` (`L49-L98` of `100`)
- **Analysis:** Coalesces ResizeObserver + window resize via requestAnimationFrame and disconnects/disposes cleanly on unmount.
- **On-Disk SHA-256:** `fd02be79d6ec30fbc5eee1f7dae2ee9f64b6a5fedafbcd55e1020e6e8f1f2650`

```ts
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let engine: AtelierEngine;
    try {
      engine = new AtelierEngine(container, {
        // Engine mutates its internal array in place — clone to trigger re-render.
        onStatsUpdate: (items) => setPlacedItems([...items]),
        onSelect: (id) => setSelectedId(id),
        // Live ghost yaw for the rotation HUD (Customize Mode placement).
        onGhostRotate: (degrees) => setGhostDegrees(degrees),
        onContextLost: () => setWebglContextLost(true),
        onContextRestored: () => setWebglContextLost(false),
        onEngineError: (message) => setEngineError(message),
        onSceneReady: () => setSceneReady(true),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to initialize 3D WebGL scene';
      queueMicrotask(() => setEngineError(message));
      return;
    }
    engineRef.current = engine;
    window.atelierEngine = engine;

    let resizeRaf = 0;
    const scheduleResize = () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        engine.resize();
      });
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(scheduleResize)
      : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', scheduleResize);

    return () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleResize);
      window.atelierEngine = undefined;
      engine.dispose();
      engineRef.current = null;
    };
  }, [containerRef]);

```

#### 14. Static jsPDF Eager Import & Export Handler — `client/atelier-planner/src/app/App.tsx` (`L1-L10` of `1592`)
- **Analysis:** Top-level import { jsPDF } pulls 781.4 KB (vendor-pdf + index.es) into eager startup chunks purely for handleExport() (L772-L807).
- **On-Disk SHA-256:** `3e2b46e51ee364f3d68ffd8886cc059a19237231aeaef56c75868e5d13562798`

```tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import { ITEM_CATALOG } from '../features/furniture/catalog';
import { useAtelier } from '../features/workspace/hooks/useAtelier';
import { getGatewayConfig, setGatewayConfig, useGateway } from '../features/workspace/hooks/useGateway';
import type { GatewayMessage } from '../features/workspace/hooks/useGateway';
import type { Update } from '@tauri-apps/plugin-updater';
import {
  clearDesktopRecoveryNotice,
  createManualDatabaseBackup,
```

#### 15. Scene Disposal & Listener Cleanup (3D & 2D) — `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` (`L3177-L3252` of `3252`)
- **Analysis:** Disposes rAF, timers, canvas listeners, OrbitControls, subsystems, geometries/materials/textures, and WebGLRenderer (paired with OfficeScene.cleanupLifecycle() at L1290-L1309).
- **On-Disk SHA-256:** `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3`

```ts
  public dispose() {
    this.disposed = true;
    this.cancelCameraTween();
    cancelAnimationFrame(this.animFrameId);
    this.animFrameId = 0;
    if (this.idleHeartbeatTimer !== null) {
      window.clearInterval(this.idleHeartbeatTimer);
      this.idleHeartbeatTimer = null;
    }
    if (this.frameYieldTimer !== null) {
      window.clearTimeout(this.frameYieldTimer);
      this.frameYieldTimer = null;
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.staticBatcher.dispose();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('wheel', this.onWheel);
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
    this.postfx.dispose(); // Phase 13 H1 — release composer render targets
    if (this.lightingZones) { this.lightingZones.dispose(); this.lightingZones = undefined; }
    if (this.atmosphericSky) { this.atmosphericSky.dispose(); this.atmosphericSky = undefined; }
    if (this.campus) { this.campus.dispose(); this.campus = null; } // campus owns its subtree — out before the generic traverse
    const sharedMats = new Set<THREE.Material>(Object.values(AtelierWarmMaterials));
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
}
```

### Duplicated Loops & Lifecycle Hazards Summary
- **No permanent duplicate 3D + 2D GPU loops at steady state:** Switching to 2D calls `engine.setRenderingPaused(true)` (`App.tsx:553`), while returning to 3D unmounts `<Office2DCanvas />` and calls `game.destroy(true)` (`Office2DCanvas.tsx:294`).
- **Two genuine lifecycle issues confirmed in source:**
  1. **StrictMode Async Double-Boot (`AtelierEngine.ts:446` & `BuildingLoader.ts:78`):** Disposed Engine #1 still executes its asynchronous GLB `Promise` resolution alongside Engine #2 because neither checks `this.disposed` / an `AbortSignal`.
  2. **Uncached Phaser `destroy(true)` / Recreate Churn (`Office2DCanvas.tsx:248-296`):** Destroying Phaser instead of sleeping/hiding its canvas forces `OfficeScene.preload()` to re-allocate ~380 Image/XHR loaders (~1,100–2,000 pre-GC DOM listeners & Blink nodes) on every `2D <-> 3D` switch.
- **Note on `renderer.setAnimationLoop`:** Verified `0` calls in `client/atelier-planner/src/`; Three.js uses manual `requestAnimationFrame(this.animate)` (`AtelierEngine.ts:1432, 3009, 3157`, plus `scheduleAnimateFrame()` call at `L3145`).

---

## 11. Missing Files and Unresolved References

- **Requested Named Source Files Missing From Repo:** **ZERO (`0 / 34`)**. Every file explicitly requested in Sections 1–3 exists at the verified path under `client/atelier-planner/src/`.
- **Git / Index / Unresolved Code Issues Flagged:**
  1. `client/atelier-planner/src/features/canvas/engine/StaticBatcher.ts` exists on disk as **`UNTRACKED` (`??`)** and is **NOT committed at `HEAD` `6ed59f6f`**.
  2. `client/atelier-planner/src/features/canvas/architecture/buildingGenerator.ts` has **`0` callers** anywhere in `src/`, `scripts/`, or `server/` (`export function createBuilding` is unreachable dead code).
  3. `OfficeScene.ts:796-803` registers animation `'monitor_telemetry'` (`monitor_telemetry_sheet.png`) with **`0` `.play('monitor_telemetry')` calls**.
  4. `App.tsx:1051` renders `<i className="fa-solid fa-users-medical">`, which is a Font Awesome Pro icon class absent from `@fortawesome/fontawesome-free` `7.3.1`.
  5. `OfficeScene.ts:614, 683, 2734-2749` (`frameForHit()`) feeds 3D `this.state.items` coordinates into 2D `hitTestWorldPoint()`, mismatching workstation picking coordinates.
  6. `src/data/models.ts` `MODEL_REGISTRY` lacks `'glm-4'`, `'claude-3-5-sonnet'`, `'o1-preview'`, and `'gpt-4o-mini'` hardcoded by `AgentModal.tsx:52` & `AtelierEngine.ts:1907-1943`.
  7. `.github/workflows/release-windows.yml:159` expects `docs/release/RELEASE_NOTES_v1.1.0.md`, which does **not exist** yet in the repo.
  8. Notice files outside `src/` intentionally referenced by configs (`client/atelier-planner/package.json`, `client/atelier-planner/src-tauri/tauri.conf.json`, `client/atelier-planner/src-tauri/src/lib.rs`, `python_engine/main.py`) are documented in Section 2 & `docs/audit/TECH_STACK_AND_DEPENDENCIES.md`.

---

## 12. Integrity Verification and Source Hashes

**Recorded Git `HEAD`:** `6ed59f6f191cec3ed0ece95cf27b0f3de721201e` (`6ed59f6` on `feat/v1.1-performance-desktop-updater`).

| Repository-Relative Path | Git Status vs `HEAD` | Included Line Range(s) | Completeness | Size (B) | On-Disk SHA-256 (Raw Checkout) | LF-Normalized SHA-256 (`git diff` base) | `HEAD` Blob SHA-256 (`git show HEAD:`) |
|---|---|---:|---|---:|---|---|---|
| `client/atelier-planner/src/features/canvas/architecture/BuildingLoader.ts` | CLEAN | `L1-L123` (of `123`) | Complete | `4,751` | `eeaa231addbe9b9913d696c8993c82b087dc0411a0fbc60b14288504188b62b5` | `5307d21f12a7354014e61ed147dead95f0e9260c6c05bd8576f1744be495efa0` | `5307d21f12a7354014e61ed147dead95f0e9260c6c05bd8576f1744be495efa0` |
| `client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts` | MODIFIED (`M`) | `L1-L893, L1247-L3252` (of `3252`) | Selective Complete Methods | `137,141` | `6d38f9b67fbc2a01e22e5a4e7c14bc0329c3487e82063065f97cb4d68d6249f3` | `fbc80d7a0cc715417f82b5bc0e2d5eeb1d8080bf7e020e7ffc4eed0bbca0a236` | `4b1e543a61186c2d1f2f6633f06e12f8f056336d1919aae0d7b807cca8a98e0a` |
| `client/atelier-planner/src/features/canvas/engine/StaticBatcher.ts` | UNTRACKED (`??`) | `L1-L131` (of `131`) | Complete | `4,262` | `1e5852a7309fa931abd7ce550d85b0dfc0908d20dbfd477b2b4fe5d8dc43413d` | `1e5852a7309fa931abd7ce550d85b0dfc0908d20dbfd477b2b4fe5d8dc43413d` | N/A (Untracked) |
| `client/atelier-planner/src/features/canvas/architecture/BuildingDoorCarver.ts` | CLEAN | `L1-L1908` (of `1908`) | Complete | `78,082` | `729b1ef6828849a826985c50177b1aa56d451ad38420ff214a4af5096c2be944` | `c0aab43d6edd8aa3be69fd50c9b8a0cfba8936eb949cf0942f9f8615d0c10117` | `c0aab43d6edd8aa3be69fd50c9b8a0cfba8936eb949cf0942f9f8615d0c10117` |
| `client/atelier-planner/src/features/canvas/architecture/buildingGenerator.ts` | MODIFIED (`M`) | `L1-L181` (of `181`) | Complete | `9,288` | `8a696cbe46d250dcf70ca95b1332ba9008fa107dfc712b47c993cec94c5a3154` | `8a696cbe46d250dcf70ca95b1332ba9008fa107dfc712b47c993cec94c5a3154` | `42e71688025d409da1f417362921d85df4b9cad4ab7932351d3d840a5c2f8449` |
| `client/atelier-planner/src/features/canvas/architecture/MaterialTheme.ts` | CLEAN | `L1-L367` (of `367`) | Complete | `15,950` | `8a4b709114c7dec8e3ac30d97a91cb378e66080d6a56e2f11b4be876c277f3a9` | `b9dc50f133acc1b87502bc875b8d7aecd349222324b9474ab330a8aedd700051` | `b9dc50f133acc1b87502bc875b8d7aecd349222324b9474ab330a8aedd700051` |
| `client/atelier-planner/src/features/canvas/architecture/PBRTextures.ts` | CLEAN | `L1-L441` (of `441`) | Complete | `15,819` | `14879adcc8bbbf64a2116acf12aeea04ac97d4f569abdfcf3b07242cbd9df136` | `97baf067d9a9311662ce5678bbe7697e3ab99876136d7fff20c0d5acf011f826` | `97baf067d9a9311662ce5678bbe7697e3ab99876136d7fff20c0d5acf011f826` |
| `client/atelier-planner/src/features/canvas/architecture/GlassArchitecture.ts` | CLEAN | `L1-L711` (of `711`) | Complete | `25,807` | `fd9cf3a15ad0882b6654af6e5a020808b36e5fadc7210455d58e1c97313b60a9` | `43714fd7ac2adba48c428c431b8b4e08f0addd2b622033d10586559573f670ba` | `43714fd7ac2adba48c428c431b8b4e08f0addd2b622033d10586559573f670ba` |
| `client/atelier-planner/src/features/canvas/architecture/ArchitecturalSeals.ts` | CLEAN | `L1-L461` (of `461`) | Complete | `15,163` | `145faee3ce00073564e9734b90ba20ed1699e5ab3c11d56efd146ed754ce4c6f` | `a9a3e346343bac32ff3955315d58e23333b3ea35b2a2783d7b707c48521d1372` | `a9a3e346343bac32ff3955315d58e23333b3ea35b2a2783d7b707c48521d1372` |
| `client/atelier-planner/src/features/canvas/architecture/WallSurfaceIndex.ts` | CLEAN | `L1-L713` (of `713`) | Complete | `24,594` | `60cb2f62fe6603617b3a1926d024ad30230725623b79900242b41bc5f6cbbee0` | `9d597c7b0b04783780a54a85c478aa66285bec02c3b668904a3f149fd63843e7` | `9d597c7b0b04783780a54a85c478aa66285bec02c3b668904a3f149fd63843e7` |
| `client/atelier-planner/src/features/canvas/architecture/CampusEnvironment.ts` | MODIFIED (`M`) | `L1-L945` (of `945`) | Complete | `40,202` | `6dbb9cd77e6217ec45cde6741b5eea8354cc5d47421c5092b19b27f5b55de2bf` | `119744f3394dbf583240139007993d1319af3072beec37eec66275635fdea28a` | `3d73cf81c8e28d403ff4fe00c5e831f53e5369c602c249968011bdf8d749e4a4` |
| `client/atelier-planner/src/features/canvas/lighting/LightingZoneManager.ts` | CLEAN | `L1-L689` (of `689`) | Complete | `23,367` | `2e551fc11bb6318de32671c0503b2c55cd1e4de8bff5f9a06c75f7527cc10096` | `7027535b989ed2dee1d06f3d5469b848d35f708b1201d84ad7fb32289c97bce3` | `7027535b989ed2dee1d06f3d5469b848d35f708b1201d84ad7fb32289c97bce3` |
| `client/atelier-planner/src/features/canvas/engine/PostFX.ts` | MODIFIED (`M`) | `L1-L99` (of `99`) | Complete | `3,635` | `e4abb767ab3feee6239dc66412ea9ff09a71eb3f204bf4bf0fcc27a2c25b48f3` | `20b3bf4c3637970619db5d39f468bfc45cb70c4bb8d5f8c6911ad3e5b616cedc` | `53bfa3d53d86d8ea69f030831dd5d233ffe0d43f4cb947caa0e7104238f039d4` |
| `client/atelier-planner/src/features/canvas/materials/GlassPresets.ts` | MODIFIED (`M`) | `L1-L217` (of `217`) | Complete | `6,377` | `9e87c4c19f4e7fbe868466da23170f2465c086e48b5d1de09a0d85979818337f` | `dcbd6b9348003159023c7349e39ba3b29c3405e4fa93ca14f05731c05085229b` | `c8b635da87319fee9f9ee9ab62117816c073f0fa78a20619fa27f5efae92d47b` |
| `client/atelier-planner/src/features/office2d/index.ts` | CLEAN | `L1-L12` (of `12`) | Complete | `372` | `407f3349b2de057772576d02351d994bb8d9c2fb74aaff8769cf470a54a1a379` | `4e86ef26c1e34c8528fdde883d1d3f08eeeb9dafb5df01455a79cba1e3c7ad21` | `4e86ef26c1e34c8528fdde883d1d3f08eeeb9dafb5df01455a79cba1e3c7ad21` |
| `client/atelier-planner/src/features/office2d/types.ts` | CLEAN | `L1-L105` (of `105`) | Complete | `3,136` | `33833c7a3189f8323b25f335e27d220316f284161a1290c04d66a4663cdd6f7f` | `37d3fa3df555f2884f3ed03fac91ffc313d24b7d0abf3f72577cd7a1eff72b1f` | `37d3fa3df555f2884f3ed03fac91ffc313d24b7d0abf3f72577cd7a1eff72b1f` |
| `client/atelier-planner/src/features/office2d/Office2DCanvas.tsx` | MODIFIED (`M`) | `L1-L397` (of `397`) | Complete | `15,876` | `7ace8d179c0b670a3f8f888700773168262d2b57ee50e98d3245741d8d1e186a` | `952b03990143d7285e6d9fcdebcecb165591bfc3058ff2b57ad42880c9958b3f` | `98ffacadcbb827de313bfd26b9b306de71d2392426eb505a1dbe5c92b296deb4` |
| `client/atelier-planner/src/features/office2d/phaser/OfficeScene.ts` | MODIFIED (`M`) | `L1-L2900` (of `2900`) | Complete | `117,856` | `d2680672369af344e21f489edc563d9daa1527c84996a8d720e669574069b161` | `0a7ef3be12d3ed43a599faf3c96076def0bf9dfab519ba6b6adecfe013797cf8` | `885ba6125982d8c3416fd942a74a6da9ee1240515bd1262dc4c44bf8240a99c7` |
| `client/atelier-planner/src/features/office2d/Office2DCanvasFallback.tsx` | CLEAN | `L1-L49` (of `49`) | Complete | `2,099` | `10826988f3b351453020a6014c7b5c90640ce7a79bbd3b84fdba0e412125e77b` | `b795e3ecff73353ecdb94554fb24e896251070aae60fa572f126461be0f9b50c` | `b795e3ecff73353ecdb94554fb24e896251070aae60fa572f126461be0f9b50c` |
| `client/atelier-planner/src/features/office2d/renderer/Office2DRenderer.ts` | CLEAN | `L1-L182` (of `182`) | Complete | `7,756` | `1bb54509a755b2a5e6826b5074605cec9451406fee5f9b74d47c7892ac0e8d9c` | `b22984d07f03fe4738d175246808e8a6678404799741b033c9d5fb10ccc18a7c` | `b22984d07f03fe4738d175246808e8a6678404799741b033c9d5fb10ccc18a7c` |
| `client/atelier-planner/src/features/office2d/renderer/painters/architecture.ts` | CLEAN | `L1-L207` (of `207`) | Complete | `8,975` | `f000fa3ca31cf1502cfc5dc198708578b22156aaf784b517611abb29fbf60ac2` | `500a9572928ab93987605b9fce6e4c355b5522a48a462b3dc99f2355a00addf2` | `500a9572928ab93987605b9fce6e4c355b5522a48a462b3dc99f2355a00addf2` |
| `client/atelier-planner/src/features/office2d/renderer/Camera2D.ts` | CLEAN | `L1-L50` (of `50`) | Complete | `1,765` | `d23183f077a9b66f220ac870d9fdeb0dd89988d4ec3c492477328940ded58605` | `d522c2a0ef0ac4bc0ef0fdefa631d58068a88a937fac091767757ba55114f143` | `d522c2a0ef0ac4bc0ef0fdefa631d58068a88a937fac091767757ba55114f143` |
| `client/atelier-planner/src/features/office2d/renderer/theme.ts` | CLEAN | `L1-L51` (of `51`) | Complete | `2,259` | `38ac2ee26b7816aca68e8d2b00440b1af01f9ebe3eee3632ebccbf5c61db864d` | `7752a1f0c9b81ee8b083f9d9a375e49ca6890e5f84ad83428ba4eaa4136ba04c` | `7752a1f0c9b81ee8b083f9d9a375e49ca6890e5f84ad83428ba4eaa4136ba04c` |
| `client/atelier-planner/src/features/office2d/renderer/hitTest.ts` | CLEAN | `L1-L93` (of `93`) | Complete | `3,436` | `ae3ed06f8982490e9846137f765c71f9acfc5d4ed100c00a602d47900a224ce7` | `4386d1488b844ea70d71bcf6857412bcdc371da749fb8f6bf9c89741e0743da2` | `4386d1488b844ea70d71bcf6857412bcdc371da749fb8f6bf9c89741e0743da2` |
| `client/atelier-planner/src/features/office2d/phaser/bakeStaticPlan.ts` | CLEAN | `L1-L34` (of `34`) | Complete | `1,353` | `803fe8dce350a0f8c9d90a0197ca7d89a5fab7025512aafa362ec8868bf83f79` | `76769043e2f8986a9de6cb6a168a4f003bd242cc355b476040e9cb2178a497e1` | `76769043e2f8986a9de6cb6a168a4f003bd242cc355b476040e9cb2178a497e1` |
| `client/atelier-planner/src/features/workspace/components/PixelTransitionOverlay.tsx` | CLEAN | `L1-L200` (of `200`) | Complete | `6,384` | `b4835ed4fc270d2fdc90882c7c043d12011f0dc36289afc43a97800c5f47384b` | `a65216d3cbe9a1d4014cde5373b57a81f3ff5c600c78b1f29c4dc597352827bd` | `a65216d3cbe9a1d4014cde5373b57a81f3ff5c600c78b1f29c4dc597352827bd` |
| `client/atelier-planner/src/features/office2d/phaser/AgentSprite.ts` | CLEAN | `L1-L251` (of `251`) | Complete | `10,684` | `537147b4a340fd77b0056288b2ba0ad0d4d9fb24557bbb7bcafb2991f51a753a` | `fbbf5a998569b9651919bb182479d7f48b77f4cfafb92d9d44f2584d9a769ab2` | `fbbf5a998569b9651919bb182479d7f48b77f4cfafb92d9d44f2584d9a769ab2` |
| `client/atelier-planner/src/features/office2d/phaser/PetCompanion.ts` | CLEAN | `L1-L559` (of `559`) | Complete | `17,546` | `e88490a3329789c3ded49dcbbb0756f3d78b7d204127d9c3c78a48bb9620bf2e` | `1d108afd6a551fcdf319d98d5e27675541ba11b6eed16686731aa83817e58690` | `1d108afd6a551fcdf319d98d5e27675541ba11b6eed16686731aa83817e58690` |
| `client/atelier-planner/src/features/office2d/phaser/HelperBotManager.ts` | CLEAN | `L1-L676` (of `676`) | Complete | `23,630` | `3d1290d676094866ca1bbd268e41bc57bf586ae3e5c0bfd3f5daebf99139ecd3` | `8bcce55164fd8fcf15fa45d5e6e8ab7eedb07a79ab5f5a6616ab119d628bdde3` | `8bcce55164fd8fcf15fa45d5e6e8ab7eedb07a79ab5f5a6616ab119d628bdde3` |
| `client/atelier-planner/src/features/canvas/engine/RoomBoards.ts` | CLEAN | `L1-L577` (of `577`) | Complete | `25,548` | `dff0b19318de40d999ee1de854c961bd78f48126a5354661c7040d4979b07333` | `87d5b048cf7ec84f7cad16494c9ea30cc347b30174ff95a675f3bae0dfeba42b` | `87d5b048cf7ec84f7cad16494c9ea30cc347b30174ff95a675f3bae0dfeba42b` |
| `client/atelier-planner/src/features/canvas/engine/Navigation.ts` | CLEAN | `L1-L96` (of `96`) | Complete | `3,780` | `ec4612c8a0e92473c092109b094c24c986eda728a4ff41b2057ffdb89271c168` | `f9b34c3a58ed92d11c3cae8e007ae445e8d4b01a4987edfb367b5d226d084361` | `f9b34c3a58ed92d11c3cae8e007ae445e8d4b01a4987edfb367b5d226d084361` |
| `client/atelier-planner/src/features/simulation/doorGraph.ts` | CLEAN | `L1-L152, L711-L988` (of `988`) | Selective Complete Methods | `33,885` | `bf00023d11dbe65ce98fade5c4c5d02f9de992e86bff0c771ec88ef0541b9929` | `de6f8b5001ca08bfbac41be58da6ab5be479ffa5812f8b5cf2b11ea66bf5e77b` | `de6f8b5001ca08bfbac41be58da6ab5be479ffa5812f8b5cf2b11ea66bf5e77b` |
| `client/atelier-planner/src/features/simulation/ceoSync.ts` | CLEAN | `L1-L163` (of `163`) | Complete | `5,483` | `8136fa54a7a0285dc1e7242f0bb2b58f46947f12607e5ba8053eee1f88b16d8d` | `4f56e9e12d3c3f49bc4ffd9a692a44ab4d25d4c81040b08a55f1d370b69338e6` | `4f56e9e12d3c3f49bc4ffd9a692a44ab4d25d4c81040b08a55f1d370b69338e6` |
| `client/atelier-planner/src/main.tsx` | CLEAN | `L1-L37` (of `37`) | Complete | `1,264` | `375af64289de3292e543701569d5df13c6aa24a48217b07254218ada3f35be21` | `36e4c6ec27919c20029fb2deb580bb7fb0af5e650062a3c1d8a2f487d8f0d634` | `36e4c6ec27919c20029fb2deb580bb7fb0af5e650062a3c1d8a2f487d8f0d634` |
| `client/atelier-planner/src/app/App.tsx` | MODIFIED (`M`) | `L1-L1592` (of `1592`) | Complete | `74,891` | `3e2b46e51ee364f3d68ffd8886cc059a19237231aeaef56c75868e5d13562798` | `3e2b46e51ee364f3d68ffd8886cc059a19237231aeaef56c75868e5d13562798` | `a9f4959688bce559ef988f9605a39e4b83c9615bfdfb1ce83dc09349a5602b7d` |
| `client/atelier-planner/src/features/workspace/components/TopBar.tsx` | MODIFIED (`M`) | `L1-L367` (of `367`) | Complete | `17,334` | `1fc32715171766da3da932c499de1ac914589374919a8e4680d5fb80cd6dfc6c` | `b0b2365869899629a302f0a9b1de74f40c54d0ce76ad936369e444a7102ea036` | `848533edbd70fbdcecab8ded8686858f43503d5ffc355fd2aac6fd9043abd257` |
| `client/atelier-planner/src/features/workspace/hooks/useAtelier.ts` | MODIFIED (`M`) | `L1-L100` (of `100`) | Complete | `3,629` | `fd02be79d6ec30fbc5eee1f7dae2ee9f64b6a5fedafbcd55e1020e6e8f1f2650` | `fd02be79d6ec30fbc5eee1f7dae2ee9f64b6a5fedafbcd55e1020e6e8f1f2650` | `ca7c3bf838c48a9492148efd9df7b47cad9de079b28692e75ea5bb385003efe9` |
| `client/atelier-planner/src/features/workspace/hooks/useGateway.ts` | MODIFIED (`M`) | `L1-L184` (of `184`) | Complete | `5,764` | `8762b4718e334e72b0b466de3e3aacf38c1a33ff0bf148dcd6e0805cc547d29d` | `8762b4718e334e72b0b466de3e3aacf38c1a33ff0bf148dcd6e0805cc547d29d` | `b4b976cd64fef75b9ee62edf7592cebabc51c533852e5e31932eb75cba729101` |
| `client/atelier-planner/src/platform/desktopBridge.ts` | MODIFIED (`M`) | `L1-L518` (of `518`) | Complete | `16,142` | `005bab5060037841f88ac84df9b555235ec43d6ba40ad7933dad8ed7d2df7382` | `df7bf86da66d88bfa92b28e8e681b7ad2b051bd21f10a0d0e91086156d1dc3dd` | `f996c5b0a50815ad1d9d05a9ef2cc8a27d3e4a2c5e1c241622d2311851a18052` |
| `client/atelier-planner/src/data/starter-workspace/workspacePersistence.ts` | CLEAN | `L1-L304` (of `304`) | Complete | `10,303` | `da4153fdb957e0d56ad788074c86a0676618e5b510c3f5f8b57b2f368d6acfa0` | `eea23f99ffdf4c7dafe75d0b4f83c6f5cce933e009723c9537ac8aeedf67731e` | `eea23f99ffdf4c7dafe75d0b4f83c6f5cce933e009723c9537ac8aeedf67731e` |
| `client/atelier-planner/src/features/simulation/qualitySettings.ts` | MODIFIED (`M`) | `L1-L116` (of `116`) | Complete | `3,366` | `bf18de1960412d07518d83038647d5bface04a37e83ab6ca6f7f1c293597c1ee` | `bf18de1960412d07518d83038647d5bface04a37e83ab6ca6f7f1c293597c1ee` | `6bd00d19b0220aa188f53333fa27b83f1c729b37cd4c696b313bf7549dcb9cd8` |
| `client/atelier-planner/src/styles/index.css` | MODIFIED (`M`) | `L1-L347` (of `347`) | Complete | `15,911` | `2baa10a14cdff7d4d72eb982345c08622293ff730e59610b0017652ba7233867` | `692f59ee52826621504b8c3a506b3335e92ac095beab1995b0513e5f1a329dc5` | `83b187b82bb24b80b16e3ad68c7200f42340cc231a3a8afb9eeeb5ea3fde462a` |
| `client/atelier-planner/src/data/starter-workspace/assetManifest.ts` | CLEAN | `L1-L137` (of `137`) | Complete | `4,041` | `105be2016f8062e98577616a4505f4f1da9e9b1127101261da4997eef108a8a1` | `f5d85b956210122970bc28426d9a10abe583166363c7bc1a8dc1a49c851014ad` | `f5d85b956210122970bc28426d9a10abe583166363c7bc1a8dc1a49c851014ad` |
| `client/atelier-planner/src/data/starter-workspace/starterWorkspaceV1.ts` | CLEAN | `L1-L85` (of `85`) | Complete | `2,555` | `f24f711663c3adf6e2e1d737686d6632dcace04a758b4fd9ce52f966143819d7` | `0d7bee40333937ce674cb3c49825b9876bab00b4fb3c4530d4322f0aab476257` | `0d7bee40333937ce674cb3c49825b9876bab00b4fb3c4530d4322f0aab476257` |
| `client/atelier-planner/src/features/office2d/assets/atelierAssetRegistry.ts` | CLEAN | `L1-L87` (of `87`) | Complete | `2,496` | `4af6ba79472c360dc3b6b1eebb826ca468693ee8518adf304528c938d0a032d0` | `45a87684e80ce2853619a6d7f92324f71ad5abd0ec928b8c4877c3fefe168ea8` | `45a87684e80ce2853619a6d7f92324f71ad5abd0ec928b8c4877c3fefe168ea8` |
| `client/atelier-planner/src/features/furniture/catalog.ts` | MODIFIED (`M`) | `L1-L168, L531-L661` (of `661`) | Selective Complete Methods | `29,847` | `18bee311be2b782cb0110092cfebdb51067519f2711a75eaaf5dea7079806a05` | `18bee311be2b782cb0110092cfebdb51067519f2711a75eaaf5dea7079806a05` | `9b9b856668da883a40f919f2e6ed87c2e6280b7ebad2a4054cd6f8d61f64f122` |
| `client/atelier-planner/src/features/office2d/phaser/premium/campusExterior.ts` | MODIFIED (`M`) | `L1-L293` (of `580`) | Selective Complete Methods | `26,135` | `9f950786fa29c9bef5c1f73eda68f323bf2898c8e9f76c8701a09bee71a310cb` | `9f950786fa29c9bef5c1f73eda68f323bf2898c8e9f76c8701a09bee71a310cb` | `23b33d06bd3763d254d5dfa5e0648c6b566fc9c29a79f5733d65ddef73efb72b` |
| `client/atelier-planner/vite.config.ts` | CLEAN | `L1-L26` (of `26`) | Complete | `1,074` | `3851ccdfaad2f852d9a63adada911cc6867d77b8c24c7984dbe5127bf328711e` | `a8edec7fdd2e1bc59a982cc40fc7b7c4e722b0e3de29cdb0292b0e25d2e863c8` | `a8edec7fdd2e1bc59a982cc40fc7b7c4e722b0e3de29cdb0292b0e25d2e863c8` |
| `client/atelier-planner/package.json` | MODIFIED (`M`) | `L1-L53` (of `53`) | Complete | `1,594` | `3d644033fd09d51632995c71d153db709a08ecd0cfa4b963f231e05d7753f67d` | `3d644033fd09d51632995c71d153db709a08ecd0cfa4b963f231e05d7753f67d` | `e2fae90c754340fff5e193c73871fe68a3e49634344b9df79bcb5e850b638c53` |

