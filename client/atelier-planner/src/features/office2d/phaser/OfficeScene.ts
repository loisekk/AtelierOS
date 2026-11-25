import Phaser from 'phaser';
import { ROOM_ZONES_2D, BOUNDS_2D, ROTUNDA_2D, DOOR_DEFS_2D, CAMPUS_WORLD } from './premium/planGeometry';
import { hitTestWorldPoint } from '../renderer/hitTest';
import type { HitTarget } from '../renderer/hitTest';
import { bakeLayeredStaticPlan, PLAN_WORLD } from './bakeStaticPlan';
import { floorTileLibrary } from './premium/floorTileLibrary';
import type { FloorLayerId } from './premium/paintFloorLayers';
import { doorAssetLibrary, isPointBlockedByClosedDoor, verifyCirculationGraph } from './premium/doorSystem';
import {
  CAMPUS_TILEMAP_CONFIG,
  DEPTH_BAND,
  buildCampusEntities,
  buildCampusTilemapData,
  groundContactDepth,
  isCampusPointWalkable,
  wallMountDepth,
} from './premium/campusExterior';
import { AgentSprite } from './AgentSprite';
import { persist } from './persist';
import type { Agent2D } from '../types';
import type { PlacedItemMeta } from '../../ai-agents/types';

export interface OfficeSceneDeps {
  getAgents: () => Agent2D[];
  onSelect: (id: string | null) => void;
  onHover: (hit: HitTarget | null, at: { x: number; y: number }) => void;
}

export interface Office2DAppState {
  items: PlacedItemMeta[];
  selectedId: string | null;
  labelsVisible: boolean;
  zonesVisible: boolean;
  brainActive: boolean;
  fireActive: boolean;
  pixelArtMode?: boolean;
}

const TAU = Math.PI * 2;
const ROTUNDA_R = ROTUNDA_2D.rOuter; // 7.55
const ZOOM_MIN = 8.0;
const ZOOM_MAX = 45.0;
const BRAIN_ANCHOR_2D = { x: ROTUNDA_2D.cx, z: ROTUNDA_2D.daisCz }; // -0.05, -13.38
const MEETING_ANCHOR_2D = { x: 0.0, z: 7.4 };
const CAMPUS_CENTER_X = (CAMPUS_WORLD.minX + CAMPUS_WORLD.maxX) / 2; // 1.825
const CAMPUS_CENTER_Z = (CAMPUS_WORLD.minZ + CAMPUS_WORLD.maxZ) / 2; // 2.025

interface FurnitureItemDef {
  id: string;
  asset: string;
  name: string;
  x: number;
  z: number;
  width: number;
  height: number;
  rotation?: number;
  depth?: number;
  mountZ?: number;
  role?: string;
  isWorkstation?: boolean;
  workstationRole?: string;
  isHologram?: boolean;
  isNeon?: boolean;
}

export class OfficeScene extends Phaser.Scene {
  private deps: OfficeSceneDeps;
  private state: Office2DAppState = {
    items: [],
    selectedId: null,
    labelsVisible: true,
    zonesVisible: false,
    brainActive: false,
    fireActive: false,
    pixelArtMode: true,
  };
  private outdoorTileLayer: Phaser.Tilemaps.TilemapLayer | null = null;
  private campusEntities: Phaser.GameObjects.GameObject[] = [];
  private campusLampGlows: Array<{ img: Phaser.GameObjects.Image; baseAlpha: number; phase: number }> = [];
  private pondDetailsSprite: Phaser.GameObjects.Image | null = null;
  private exteriorImage: Phaser.GameObjects.Image | null = null;
  private floorLayerImages = new Map<FloorLayerId, Phaser.GameObjects.Image>();
  private architectureImage: Phaser.GameObjects.Image | null = null;
  private doorLayer: Phaser.GameObjects.Container | null = null;
  private doorSprites = new Map<string, Phaser.GameObjects.Image>();
  private openDoorIds = new Set<string>(
    DOOR_DEFS_2D.filter(d => d.defaultState === 'open').map(d => d.id),
  );
  private furnitureSprites: Phaser.GameObjects.Image[] = [];
  private plaqueLayer: Phaser.GameObjects.Container | null = null;
  private brainPixelSprite: Phaser.GameObjects.Sprite | null = null;
  private neonClubSign: Phaser.GameObjects.Image | null = null;
  private camMode: 'default' | 'full_campus' = 'default';
  private camFocusX = CAMPUS_CENTER_X;
  private camFocusZ = CAMPUS_CENTER_Z;
  private bakedKeys: string[] = [];
  private bakeSeq = 0;
  private created = false;
  private zoneFx!: Phaser.GameObjects.Graphics;
  private fx!: Phaser.GameObjects.Graphics;
  private brainCore!: Phaser.GameObjects.Image;
  private brainGlow!: Phaser.GameObjects.Image;
  private brainDots: Phaser.GameObjects.Image[] = [];
  private sprites = new Map<string, AgentSprite>();
  private labelLayer!: Phaser.GameObjects.Container;
  private labelSyncAt = 0;
  private lastPersist = 0;
  private lastCamW = 0;
  private lastCamH = 0;

  constructor(deps: OfficeSceneDeps) {
    super('office');
    this.deps = deps;
  }

  preload(): void {
    // 1. Room layers & High-Resolution UI plaques
    const rooms = [
      'home_workspace', 'brain_chamber', 'showcase',
      'agent_space', 'command_hub', 'office_floor',
      'knowledge_hub', 'meeting_room', 'reception', 'ai_club',
    ];
    for (const r of rooms) {
      this.load.image(`room_${r}`, `/assets/pixel-world/rooms/${r}.png`);
      this.load.image(`ui_plaque_${r}`, `/assets/pixel-world/ui/${r}_plaque.png`);
    }

    // 2. Layout JSON
    this.load.json('office_layout_data', '/data/atelieros-2d-layout.json');

    // 3. Environmental Effects
    this.load.spritesheet('ceo_brain_pulse_sheet', '/assets/pixel-world/effects/ceo_brain_pulse_sheet.png', {
      frameWidth: 64, frameHeight: 64,
    });
    this.load.image('ai_club_neon', '/assets/pixel-world/effects/ai_club_neon.png');
    this.load.spritesheet('monitor_telemetry_sheet', '/assets/pixel-world/effects/monitor_telemetry_sheet.png', {
      frameWidth: 24, frameHeight: 16,
    });

    // 4. Character Spritesheets (8 archetypes, 32x32 frames)
    const characters = ['ceo', 'engineering', 'research', 'design', 'qa', 'operations', 'marketing', 'receptionist'];
    for (const c of characters) {
      this.load.spritesheet(`char_${c}`, `/assets/pixel-world/characters/${c}/spritesheet.png`, {
        frameWidth: 32, frameHeight: 32,
      });
    }

    // 5. LimeZu Hybrid & Pixel Furniture Assets
    this.load.image('limezu_exec_desk', '/assets/pixel-world/furniture/limezu_executive_mahogany_desk.png');
    this.load.image('limezu_conf_table', '/assets/pixel-world/furniture/limezu_conference_table_long.png');
    this.load.image('limezu_espresso_bar', '/assets/pixel-world/furniture/limezu_espresso_coffee_bar.png');
    this.load.image('limezu_server_rack', '/assets/pixel-world/furniture/limezu_server_rack_dual.png');
    this.load.image('limezu_cyber_monitor', '/assets/pixel-world/furniture/limezu_cyber_dual_monitor.png');
    this.load.image('limezu_bookshelf_oak', '/assets/pixel-world/furniture/limezu_bookshelf_oak_tall.png');
    this.load.image('limezu_bookshelf_scrolls', '/assets/pixel-world/furniture/limezu_bookshelf_scrolls.png');
    this.load.image('limezu_monstera_plant', '/assets/pixel-world/furniture/limezu_potted_monstera_plant.png');

    // Supplemental office furniture & environment
    this.load.image('ceo_brain_large', '/assets/pixel-world/effects/ceo_brain_large.png');
    this.load.image('rotunda_wall_consoles', '/assets/pixel-world/furniture/rotunda_wall_consoles.png');
    this.load.image('strategy_wall_screen', '/assets/pixel-world/furniture/strategy_wall_screen.png');
    this.load.image('pool_table_billiards', '/assets/pixel-world/furniture/pool_table_billiards.png');
    this.load.image('water_cooler', '/assets/pixel-world/furniture/water_cooler.png');
    this.load.image('whiteboard_corkboard', '/assets/pixel-world/furniture/whiteboard_corkboard.png');
    this.load.image('library_globe', '/assets/pixel-world/furniture/library_globe_pedestal.png');
    this.load.image('reception_medallion', '/assets/pixel-world/furniture/reception_floor_medallion.png');

    this.load.image('reception_counter', '/assets/pixel-world/furniture/reception_counter.png');
    this.load.image('desk_circular_pod', '/assets/pixel-world/furniture/desk_circular_pod.png');
    this.load.image('desk_curved_command', '/assets/pixel-world/furniture/desk_curved_command.png');
    this.load.image('desk_team', '/assets/pixel-world/furniture/desk_team.png');
    this.load.image('desk_executive', '/assets/pixel-world/furniture/desk_executive.png');
    this.load.image('table_conference', '/assets/pixel-world/furniture/table_conference.png');
    this.load.image('sofa_couch_blue', '/assets/pixel-world/furniture/sofa_couch_blue.png');
    this.load.image('arcade_cabinet', '/assets/pixel-world/furniture/arcade_cabinet.png');
    this.load.image('plant_ficus_pot', '/assets/pixel-world/furniture/plant_ficus_pot.png');
    this.load.image('cat_sleeping', '/assets/pixel-world/furniture/cat_sleeping.png');
    this.load.image('bookshelf_tall', '/assets/pixel-world/furniture/bookshelf_tall.png');
    this.load.image('computer_dual_monitor', '/assets/pixel-world/furniture/computer_dual_monitor.png');
    this.load.image('chair_office_up', '/assets/pixel-world/furniture/chair_office_up.png');
    this.load.image('chair_office_down', '/assets/pixel-world/furniture/chair_office_down.png');
    this.load.image('chair_office_left', '/assets/pixel-world/furniture/chair_office_left.png');
    this.load.image('chair_office_right', '/assets/pixel-world/furniture/chair_office_right.png');

    // 6. Mined individual props, campus tileset/sprites, and v1 hero furniture
    const minedProps = [
      'prop_pc_monitor_lit', 'prop_pc_monitor_dark', 'prop_laptop_silver', 'prop_laptop_dark',
      'prop_telephone_desk', 'prop_server_rack_small', 'prop_chair_swivel_north', 'prop_chair_swivel_south',
      'prop_chair_swivel_west', 'prop_chair_swivel_east', 'prop_chair_guest_wood', 'prop_chair_lounge_blue',
      'prop_filing_cabinet_tall', 'prop_filing_cabinet_low', 'prop_bookshelf_dark_tall', 'prop_bookshelf_scrolls',
      'prop_cabinet_credenza', 'prop_water_cooler_dispenser', 'prop_coffee_maker_station', 'prop_whiteboard_sprint',
      'prop_corkboard_pinned', 'prop_wall_clock_analog', 'prop_desk_lamp_green', 'prop_trash_bin_paper',
      'prop_coffee_mug_tray', 'prop_plant_monstera_large', 'prop_plant_ficus_tall', 'prop_plant_desk_succulent',
      'prop_plant_terracotta_fern', 'prop_desk_office_wood', 'prop_table_cafe_round', 'prop_table_conference_end',
      'prop_vending_snack',
      'limezu_executive_mahogany_desk', 'limezu_conference_table_long', 'limezu_espresso_coffee_bar',
      'limezu_server_rack_dual', 'library_globe_pedestal', 'reception_floor_medallion',
      'v1_ceo_exec_desk', 'v1_hw_team_desk', 'v1_hw_media_wall', 'v1_sofa_blue', 'v1_sofa_blue_v', 'v1_sofa_mauve',
      'v1_ginger_cat', 'v1_potted_ficus', 'v1_potted_bush', 'v1_bar_stool', 'v1_dark_stool',
      'v1_brain_holo', 'v1_brain_north_arc', 'v1_brain_front_console', 'v1_brain_side_console', 'v1_brain_beacon',
      'v1_showcase_table_long', 'v1_showcase_table_sec', 'v1_showcase_blueprint_wall', 'v1_showcase_chart_wall', 'v1_showcase_pinboard',
      'v1_agent_round_pod', 'v1_agent_holo_pod', 'v1_ai_bot_npc',
      'v1_command_curved_wall', 'v1_command_dispatch_desk', 'v1_command_speaker_tower',
      'v1_office_workstation_oak', 'v1_framed_chart',
      'v1_knowledge_globe_shelf', 'v1_knowledge_study_table', 'v1_knowledge_bar_counter', 'v1_knowledge_hedge',
      'v1_meeting_table', 'v1_meeting_screen', 'v1_meeting_side_panel',
      'v1_ai_club_neon', 'v1_ai_club_game_table', 'v1_ai_club_dj_counter', 'v1_pool_table', 'v1_vending_rack', 'v1_vertical_arcade_wall',
      'v1_reception_crescent', 'v1_reception_back_wall', 'v1_worker_npc_a', 'v1_worker_npc_b',
    ];
    for (const p of minedProps) {
      this.load.image(p, `/assets/pixel-world/furniture/${p}.png`);
    }

    // 7. Outdoor Campus 16x16 Tileset & Independent Sprites
    const campusSprites = [
      'outdoor_tileset', 'pond_water', 'pond_lilies_koi', 'bridge_wooden', 'west_info_kiosk', 'north_trellis_arch',
      'flowerbed_planter', 'flower_hedge_strip', 'park_bench_h', 'park_bench_v', 'campus_boulder',
      'lamp_post_amber', 'lamp_post_white', 'lamp_glow', 'bush_cluster', 'shrub_small',
      'tree_oak_lg_trunk', 'tree_oak_lg_canopy', 'tree_oak_md_trunk', 'tree_oak_md_canopy',
      'tree_oak_sm_trunk', 'tree_oak_sm_canopy',
    ];
    for (const cs of campusSprites) {
      this.load.image(cs, `/assets/pixel-world/campus/${cs}.png`);
    }
  }

  create(): void {
    this.registerAnimations();
    this.zoneFx = this.add.graphics().setDepth(2);
    this.fx = this.add.graphics().setDepth(7.1);

    this.rebake(false);
    this.buildOutdoorCampus();
    this.buildDoors();
    this.buildBrain();
    this.buildFurniture();
    this.buildPlaques();
    this.buildLabels();
    this.plaqueLayer?.setVisible(this.state.labelsVisible);

    this.created = true;

    const cam = this.cameras.main;
    // Dark Charcoal theme matching AtelierOS shell
    cam.setBackgroundColor('#201F2B');
    // Keep camera roundPixels disabled in 1-unit meter world space (zoom ~20x):
    // Phaser MultiPipeline floors srcX/srcY to integer world units when true, causing 20px jumps.
    // All textures use FilterMode.NEAREST + pixelArt: true for crisp nearest-neighbor alignment.
    cam.setRoundPixels(false);

    // Enforce Fixed Center Camera
    this.fitCamera();
    this.lastCamW = cam.width;
    this.lastCamH = cam.height;

    // Strict Zoom-Only Input Configuration (No Panning or Dragging)
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      // Check interactive door toggle at pointer location first
      const [wx, wz] = this.pointerWorld(p);
      const clickedDoor = DOOR_DEFS_2D.find(
        d => d.kind !== 'side_portal' && Math.hypot(wx - d.x, wz - d.z) <= d.width * 0.65,
      );
      if (clickedDoor) {
        this.toggleDoor(clickedDoor.id);
        return;
      }

      const hit = hitTestWorldPoint(this.frameForHit(), wx, wz);
      if (hit?.kind === 'agent' || hit?.kind === 'workstation') {
        this.deps.onSelect(hit.id);
      } else {
        this.deps.onSelect(null);
      }
    });

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const hit = hitTestWorldPoint(this.frameForHit(), ...this.pointerWorld(p));
      this.deps.onHover(hit, { x: p.x, y: p.y });
    });

    this.input.on('wheel', (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      cam.zoom = Phaser.Math.Clamp(cam.zoom * Math.exp(-dy * 0.0012), ZOOM_MIN, ZOOM_MAX);
      cam.centerOn(this.camFocusX, this.camFocusZ);
    });

    this.events.once('shutdown', () => this.persistCamera());
    this.drawZones();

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

    const characters = ['ceo', 'engineering', 'research', 'design', 'qa', 'operations', 'marketing', 'receptionist'];
    for (const c of characters) {
      const texKey = `char_${c}`;
      if (!this.textures.exists(texKey)) continue;

      const animDefs = [
        { key: `${c}_idle`, start: 0, end: 3, frameRate: 4 },
        { key: `${c}_walk_down`, start: 4, end: 7, frameRate: 6 },
        { key: `${c}_walk_up`, start: 8, end: 11, frameRate: 6 },
        { key: `${c}_walk_left`, start: 12, end: 15, frameRate: 6 },
        { key: `${c}_walk_right`, start: 16, end: 19, frameRate: 6 },
        { key: `${c}_type`, start: 20, end: 23, frameRate: 6 },
        { key: `${c}_think`, start: 24, end: 27, frameRate: 4 },
        { key: `${c}_celebrate`, start: 28, end: 31, frameRate: 6 },
      ];

      for (const a of animDefs) {
        if (!this.anims.exists(a.key)) {
          this.anims.create({
            key: a.key,
            frames: this.anims.generateFrameNumbers(texKey, { start: a.start, end: a.end }),
            frameRate: a.frameRate,
            repeat: -1,
          });
        }
      }
    }
  }

  public setAppState(next: Office2DAppState): void {
    this.state = next;
    if (!this.created) return;
    this.drawZones();
    this.labelLayer?.setVisible(next.labelsVisible);
    this.plaqueLayer?.setVisible(next.labelsVisible);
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

    // 2. Modular Independent Campus Entities (Pond, Bridge, Kiosk, Benches, Lamps, Trunks, Canopies)
    const entities = buildCampusEntities();
    for (const ent of entities) {
      if (!this.textures.exists(ent.texture)) continue;
      const tex = this.textures.get(ent.texture);
      if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
      const depth =
        ent.depthMode === 'ground'
          ? groundContactDepth(ent.z + ent.h * 0.35)
          : (ent.fixedDepth ?? DEPTH_BAND.ENTITY_MIN);
      const img = this.add.image(ent.x, ent.z, ent.texture)
        .setDisplaySize(ent.w, ent.h)
        .setDepth(depth)
        .setAlpha(ent.alpha ?? 1);

      if (ent.texture === 'pond_lilies_koi') {
        this.pondDetailsSprite = img;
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
    this.fitCamera();
  }

  public getDoorStates(): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const d of DOOR_DEFS_2D) {
      out[d.id] = this.openDoorIds.has(d.id);
    }
    return out;
  }

  public toggleDoor(id: string): boolean | null {
    const def = DOOR_DEFS_2D.find(d => d.id === id);
    if (!def) return null;
    const nowOpen = !this.openDoorIds.has(id);
    if (nowOpen) this.openDoorIds.add(id);
    else this.openDoorIds.delete(id);

    const sprite = this.doorSprites.get(id);
    if (sprite) {
      sprite.setTexture(doorAssetLibrary.getTextureKeyForDoor(def, nowOpen));
    }
    return nowOpen;
  }

  public verifyCirculation() {
    return verifyCirculationGraph(DOOR_DEFS_2D);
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

  // ── Handcrafted Hybrid Furniture Layer (Ground-Contact Depth-Sorted) ──
  private buildFurniture(): void {
    const addFurn = (item: FurnitureItemDef, alpha = 1) => {
      let texKey = item.asset;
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

      const role = (item.role ?? '').toLowerCase();
      let depth: number;
      if (role === 'wall_art' || item.id.includes('_wall') || item.id.includes('_screen') || item.id.includes('_pinboard')) {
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

      const img = this.add.image(item.x, item.z, texKey)
        .setDisplaySize(item.width, item.height)
        .setDepth(depth)
        .setAlpha(alpha);
      this.furnitureSprites.push(img);
    };

    const layout = this.cache.json.get('office_layout_data');
    const itemsToPlace: FurnitureItemDef[] = [];
    if (layout?.rooms) {
      for (const room of layout.rooms) {
        if (room.furniture) itemsToPlace.push(...room.furniture);
      }
    }

    const sortedItems = [...itemsToPlace].sort((a, b) => (a.z - b.z) || ((a.depth ?? 3) - (b.depth ?? 3)));
    for (const item of sortedItems) {
      if (item.isHologram || item.isNeon || item.role === 'floor_art') continue;
      addFurn(item);
    }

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

  // ── High-Resolution Room UI Plaques ──────────────────────────────────
  private buildPlaques(): void {
    this.plaqueLayer = this.add.container(0, 0).setDepth(8);

    const plaques = [
      { key: 'ui_plaque_home_workspace', x: -15.35, z: -19.2 },
      { key: 'ui_plaque_brain_chamber', x: -0.05, z: -19.2 },
      { key: 'ui_plaque_showcase', x: 16.35, z: -19.2 },
      { key: 'ui_plaque_agent_space', x: -15.05, z: -6.4 },
      { key: 'ui_plaque_command_hub', x: 0.0, z: -5.2 },
      { key: 'ui_plaque_office_floor', x: 16.20, z: -6.1 },
      { key: 'ui_plaque_knowledge_hub', x: -15.35, z: 5.7 },
      { key: 'ui_plaque_meeting_room', x: 0.0, z: 3.8 },
      { key: 'ui_plaque_ai_club', x: 16.35, z: 5.0 },
      { key: 'ui_plaque_reception', x: 0.0, z: 13.4 },
    ];

    for (const p of plaques) {
      if (this.textures.exists(p.key)) {
        const tex = this.textures.get(p.key);
        if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
        const img = this.add.image(p.x, p.z, p.key)
          .setDisplaySize(6.8, 1.5)
          .setOrigin(0.5, 0.5);
        this.plaqueLayer.add(img);
      }
    }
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
      const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
      g.addColorStop(0, 'rgba(167, 95, 255, 0.55)');
      g.addColorStop(1, 'rgba(167, 95, 255, 0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    });
    const coreKey = mk(96, ctx => {
      ctx.fillStyle = '#7F5BB2';
      ctx.beginPath(); ctx.arc(48, 48, 42, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(241, 231, 216, 0.85)';
      ctx.beginPath(); ctx.arc(48, 48, 18, 0, TAU); ctx.fill();
    });
    const dotKey = mk(16, ctx => {
      ctx.fillStyle = '#C89BFF';
      ctx.beginPath(); ctx.arc(8, 8, 7, 0, TAU); ctx.fill();
    });
    this.brainGlow = this.add.image(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z, glowKey).setDepth(3)
      .setDisplaySize(ROTUNDA_R * 1.24, ROTUNDA_R * 1.24);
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
  update(time: number): void {
    this.fx.clear();
    const t = time / 1000;
    const cam = this.cameras.main;
    const zoom = cam.zoom;
    const rawAgents = this.deps.getAgents();

    // Always enforce centered campus camera
    cam.centerOn(this.camFocusX, this.camFocusZ);

    if (cam.width !== this.lastCamW || cam.height !== this.lastCamH) {
      this.fitCamera();
      this.lastCamW = cam.width;
      this.lastCamH = cam.height;
    }

    // Authentic Reference v1 2D Workstation Anchor Mapping for Seated / Idle Agents
    const WORKSTATION_MAP_2D: Record<string, { x: number; z: number }> = {
      ceo: { x: -15.35, z: -16.65 },      // Home Workspace Executive Desk (seated behind desk)
      engineering: { x: -17.15, z: -4.2 }, // Agent Space NW Workstation
      qa: { x: -9.90, z: 1.0 },            // Agent Space SE Pair Station
      design: { x: -15.40, z: 0.1 },       // Agent Space Center Holo Pod
      operations: { x: -0.05, z: -2.05 },  // Command Hub Front Dispatch Console
      research: { x: -18.20, z: 10.45 },   // Knowledge Hub Round Study Table
      marketing: { x: 19.60, z: -5.05 },   // Office Floor NE Lead Desk
      receptionist: { x: -0.05, z: 15.35 },// Reception Horseshoe Crescent Counter
    };

    // Project raw engine agents to 2D reference coordinates
    const bootCrowd = rawAgents.filter(a => !a.seated && a.status === 'walking' && Math.hypot(a.x - 17.45, a.z) < 2.2).length >= 3;
    const agents = rawAgents.map(a => {
      const role = (a.role ?? '').toLowerCase();
      const id = (a.id ?? '').toLowerCase();
      let matchedRole = 'engineering';
      if (id.includes('ceo') || role.includes('ceo')) matchedRole = 'ceo';
      else if (id.includes('echo') || role.includes('qa')) matchedRole = 'qa';
      else if (id.includes('research') || role.includes('research') || id.includes('bob')) matchedRole = 'research';
      else if (id.includes('front') || role.includes('front') || id.includes('design') || role.includes('design') || id.includes('navi') || id.includes('charlie')) matchedRole = 'design';
      else if (id.includes('operat') || role.includes('operat') || id.includes('ops') || role.includes('ops') || id.includes('nova')) matchedRole = 'operations';
      else if (id.includes('market') || role.includes('market') || id.includes('dave')) matchedRole = 'marketing';
      else if (id.includes('recept') || role.includes('recept') || id.includes('iris')) matchedRole = 'receptionist';
      else if (id.includes('back') || role.includes('back') || id.includes('alice') || role.includes('engineer')) matchedRole = 'engineering';

      const deskAnchor = WORKSTATION_MAP_2D[matchedRole];
      const atBootGate = bootCrowd && !a.seated && a.status === 'walking' && Math.hypot(a.x - 17.45, a.z) < 2.2;
      if (deskAnchor && (a.seated || a.status === 'idle' || a.status === 'working' || atBootGate)) {
        return { ...a, x: deskAnchor.x, z: deskAnchor.z, seated: true, status: atBootGate ? 'idle' as const : a.status };
      }
      return a;
    });

    // sync agent sprites + ground-contact Y-depth sorting
    const live = new Set(agents.map(a => a.id));
    for (const [id, sp] of this.sprites) {
      if (!live.has(id)) { sp.destroy(); this.sprites.delete(id); }
    }
    for (const a of agents) {
      let sp = this.sprites.get(a.id);
      const ox = sp ? sp.glyph.x : a.x, oz = sp ? sp.glyph.y : a.z;
      if (!sp) { sp = new AgentSprite(this, a); this.sprites.set(a.id, sp); }
      sp.sync(a, zoom, t);
      const agDepth = groundContactDepth(a.z + 0.14);
      sp.glyph.setDepth(agDepth);
      sp.aura.setDepth(agDepth - 0.02);
      sp.pill.setDepth(DEPTH_BAND.UI_LABELS);

      // motion streak for walkers
      if (!a.seated && Math.hypot(a.x - ox, a.z - oz) > 0.02) {
        this.fx.lineStyle(0.09, 0x49D8EC, 0.35);
        this.fx.beginPath(); this.fx.moveTo(ox, oz); this.fx.lineTo(a.x, a.z); this.fx.strokePath();
      }
    }

    // Outdoor subtle ambient animations (lamp warm flicker + pond koi shimmer)
    for (const glow of this.campusLampGlows) {
      glow.img.setAlpha(glow.baseAlpha * (0.88 + 0.12 * Math.sin(t * 2.4 + glow.phase)));
    }
    if (this.pondDetailsSprite) {
      this.pondDetailsSprite.setAlpha(0.94 + 0.06 * Math.sin(t * 1.5));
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

    // Brain animations
    const active = this.state.brainActive;
    const breathe = 1 + Math.sin(t * (active ? 4.2 : 1.2)) * (active ? 0.10 : 0.04);
    const base = ROTUNDA_R * 0.44;
    this.brainCore.setDisplaySize(base * breathe, base * breathe);
    this.brainGlow.setAlpha(active ? 0.9 + 0.1 * Math.sin(t * 4.2) : 0.45);

    if (this.brainPixelSprite) {
      this.brainPixelSprite.anims.timeScale = active ? 1.6 : 0.8;
      const pBreathe = 1 + Math.sin(t * (active ? 4.2 : 1.2)) * (active ? 0.08 : 0.03);
      const pBase = ROTUNDA_R * 0.64;
      this.brainPixelSprite.setDisplaySize(pBase * pBreathe, pBase * 0.94 * pBreathe);
    }

    if (this.neonClubSign) {
      this.neonClubSign.setAlpha(0.85 + 0.15 * Math.sin(t * 3));
    }

    if (active) {
      for (let i = 0; i < 3; i++) {
        const a = t * 1.7 + (i * TAU) / 3;
        this.brainDots[i].setPosition(
          BRAIN_ANCHOR_2D.x + Math.cos(a) * ROTUNDA_R * 0.40,
          BRAIN_ANCHOR_2D.z + Math.sin(a) * ROTUNDA_R * 0.40,
        ).setVisible(true).setTint(i === 1 ? 0x5FE7F2 : 0xC89BFF);
      }
      const ph = (t * 0.9) % 1;
      this.fx.lineStyle(0.03, 0xA75FFF, 0.5 * (1 - ph));
      this.fx.beginPath();
      this.fx.arc(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z, (base / 2) * breathe + ph * ROTUNDA_R * 0.35, 0, TAU);
      this.fx.strokePath();
    } else {
      this.brainDots.forEach(d => d.setVisible(false));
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
  }

  private frameForHit(): { items: PlacedItemMeta[]; agents: Agent2D[] } {
    return { items: this.state.items, agents: this.deps.getAgents() };
  }

  private pointerWorld(p: Phaser.Input.Pointer): [number, number] {
    const wp = this.cameras.main.getWorldPoint(p.x, p.y);
    return [wp.x, wp.y];
  }

  private fitCamera(): void {
    const cam = this.cameras.main;
    const availW = cam.width;
    const availH = cam.height;
    if (this.camMode === 'full_campus') {
      this.camFocusX = CAMPUS_CENTER_X;
      this.camFocusZ = CAMPUS_CENTER_Z;
      const targetZoom = Math.min(availW / CAMPUS_WORLD.w, availH / CAMPUS_WORLD.h);
      cam.zoom = Phaser.Math.Clamp(targetZoom, 6.0, ZOOM_MAX);
      cam.centerOn(this.camFocusX, this.camFocusZ);
      return;
    }
    this.camFocusX = 1.0;
    this.camFocusZ = 0.2;
    // Scale inside UI shell so full campus + pond + forest fit cleanly
    const targetZoom = Math.min(availW / 78.0, availH / 52.5);
    cam.zoom = Phaser.Math.Clamp(targetZoom, ZOOM_MIN, ZOOM_MAX);
    cam.centerOn(this.camFocusX, this.camFocusZ);
  }

  private persistCamera(): void {
    const cam = this.cameras.main;
    persist.x = this.camFocusX;
    persist.z = this.camFocusZ;
    persist.zoom = cam.zoom;
    this.lastPersist = this.time.now;
  }
}
