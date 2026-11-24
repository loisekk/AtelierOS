import Phaser from 'phaser';
import { ROOM_ZONES_2D, BOUNDS_2D, ROTUNDA_2D, DOOR_DEFS_2D, CAMPUS_WORLD } from './premium/planGeometry';
import { hitTestWorldPoint } from '../renderer/hitTest';
import type { HitTarget } from '../renderer/hitTest';
import { bakeLayeredStaticPlan, PLAN_WORLD } from './bakeStaticPlan';
import { floorTileLibrary } from './premium/floorTileLibrary';
import type { FloorLayerId } from './premium/paintFloorLayers';
import { doorAssetLibrary, verifyCirculationGraph } from './premium/doorSystem';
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
const BRAIN_ANCHOR_2D = { x: ROTUNDA_2D.cx, z: ROTUNDA_2D.cz }; // -0.05, -13.55
const MEETING_ANCHOR_2D = { x: 0.0, z: 7.0 };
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
  private exteriorImage: Phaser.GameObjects.Image | null = null;
  private floorLayerImages = new Map<FloorLayerId, Phaser.GameObjects.Image>();
  private architectureImage: Phaser.GameObjects.Image | null = null;
  private doorLayer: Phaser.GameObjects.Container | null = null;
  private doorSprites = new Map<string, Phaser.GameObjects.Image>();
  private openDoorIds = new Set<string>(
    DOOR_DEFS_2D.filter(d => d.defaultState === 'open').map(d => d.id),
  );
  private hybridFurnitureLayer: Phaser.GameObjects.Container | null = null;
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

    // 6. Mined individual props & reference furniture assets
    const minedProps = [
      'prop_pc_monitor_lit', 'prop_pc_monitor_dark', 'prop_laptop_silver', 'prop_laptop_dark',
      'prop_telephone_desk', 'prop_server_rack_small', 'prop_chair_swivel_north', 'prop_chair_swivel_south',
      'prop_chair_swivel_west', 'prop_chair_swivel_east', 'prop_chair_guest_wood', 'prop_chair_lounge_blue',
      'prop_filing_cabinet_tall', 'prop_filing_cabinet_low', 'prop_bookshelf_dark_tall', 'prop_bookshelf_scrolls',
      'prop_cabinet_credenza', 'prop_water_cooler_dispenser', 'prop_coffee_maker_station', 'prop_whiteboard_sprint',
      'prop_corkboard_pinned', 'prop_wall_clock_analog', 'prop_desk_lamp_green', 'prop_trash_bin_paper',
      'prop_coffee_mug_tray', 'prop_plant_monstera_large', 'prop_plant_ficus_tall', 'prop_plant_desk_succulent',
      'prop_plant_terracotta_fern', 'prop_desk_office_wood', 'prop_table_cafe_round', 'prop_table_conference_end',
      'limezu_executive_mahogany_desk', 'limezu_conference_table_long', 'limezu_espresso_coffee_bar',
      'limezu_server_rack_dual', 'library_globe_pedestal', 'reception_floor_medallion'
    ];
    for (const p of minedProps) {
      this.load.image(p, `/assets/pixel-world/furniture/${p}.png`);
    }
  }

  create(): void {
    this.registerAnimations();
    this.zoneFx = this.add.graphics().setDepth(2);
    this.fx = this.add.graphics().setDepth(4);

    this.rebake(false);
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
    cam.setRoundPixels(true);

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
    this.hybridFurnitureLayer?.setVisible(visible);
    this.neonClubSign?.setVisible(visible);
    this.brainPixelSprite?.setVisible(visible);
    this.brainGlow?.setVisible(visible);
    for (const d of this.brainDots) d.setVisible(visible && this.state.brainActive);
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
        .setOrigin(0.5, d.kind === 'side_portal' ? 0.5 : 0.54);
      if (d.kind !== 'side_portal') {
        sprite.setInteractive({ useHandCursor: true });
      }
      this.doorSprites.set(d.id, sprite);
      this.doorLayer.add(sprite);
    }
  }

  // ── Handcrafted Hybrid Furniture Layer ────────────────────────────────
  private buildFurniture(): void {
    this.hybridFurnitureLayer = this.add.container(0, 0).setDepth(3);

    const addFurn = (key: string, x: number, z: number, w: number, h: number, alpha = 1) => {
      let texKey = key;
      if (!this.textures.exists(texKey)) {
        if (texKey === 'limezu_executive_mahogany_desk') texKey = 'limezu_exec_desk';
        else if (texKey === 'limezu_conference_table_long') texKey = 'limezu_conf_table';
        else if (texKey === 'limezu_espresso_coffee_bar') texKey = 'limezu_espresso_bar';
        else if (texKey === 'limezu_server_rack_dual') texKey = 'limezu_server_rack';
        else if (texKey === 'library_globe_pedestal') texKey = 'library_globe';
        else if (texKey === 'reception_floor_medallion') texKey = 'reception_medallion';
        else if (texKey === 'limezu_exec_desk') texKey = 'limezu_executive_mahogany_desk';
        else if (texKey === 'limezu_conf_table') texKey = 'limezu_conference_table_long';
        else if (texKey === 'limezu_espresso_bar') texKey = 'limezu_espresso_coffee_bar';
        else if (texKey === 'limezu_server_rack') texKey = 'limezu_server_rack_dual';
      }
      if (this.textures.exists(texKey)) {
        const tex = this.textures.get(texKey);
        if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
        const img = this.add.image(x, z, texKey).setDisplaySize(w, h).setAlpha(alpha);
        this.hybridFurnitureLayer?.add(img);
      }
    };

    // Load from layout data if cached, or use canonical fallback
    const layout = this.cache.json.get('office_layout_data');
    let itemsToPlace: FurnitureItemDef[] = [];

    if (layout?.rooms) {
      for (const room of layout.rooms) {
        if (room.furniture) {
          itemsToPlace.push(...room.furniture);
        }
      }
    }

    if (itemsToPlace.length === 0) {
      // Canonical fallback matching Reference A
      itemsToPlace = [
        // 1. Home Workspace (CEO Private Studio)
        { id: 'hw_desk_ceo', asset: 'limezu_exec_desk', name: 'Executive Mahogany Desk', x: -15.55, z: -13.2, width: 3.4, height: 2.0 },
        { id: 'hw_monitor_ceo', asset: 'limezu_cyber_monitor', name: 'Cyber Dual Monitor', x: -15.55, z: -14.0, width: 1.6, height: 1.1 },
        { id: 'hw_chair_ceo', asset: 'chair_office_up', name: 'Executive Swivel Chair', x: -15.55, z: -12.0, width: 1.0, height: 1.0 },
        { id: 'hw_bookshelf_1', asset: 'limezu_bookshelf_oak', name: 'Oak Bookshelf', x: -20.5, z: -18.2, width: 2.0, height: 2.6 },
        { id: 'hw_bookshelf_2', asset: 'limezu_bookshelf_scrolls', name: 'Scroll Bookshelf', x: -10.5, z: -18.2, width: 2.0, height: 2.6 },
        { id: 'hw_couch', asset: 'sofa_couch_blue', name: 'Blue Velvet Sofa', x: -15.55, z: -8.2, width: 3.0, height: 1.6 },
        { id: 'hw_cat', asset: 'cat_sleeping', name: 'Sleeping Cat', x: -12.5, z: -9.0, width: 1.2, height: 0.9 },
        { id: 'hw_plant', asset: 'limezu_monstera_plant', name: 'Monstera Pot', x: -21.2, z: -8.2, width: 1.4, height: 1.8 },

        // 2. CEO Brain Core
        { id: 'brain_wall_consoles', asset: 'rotunda_wall_consoles', name: 'Curved Wall Telemetry Displays', x: 0.0, z: -17.2, width: 4.8, height: 1.2 },
        { id: 'brain_operator_desk', asset: 'desk_curved_command', name: 'Operator Command Console', x: 0.0, z: -8.8, width: 4.2, height: 2.2 },
        { id: 'brain_operator_chair', asset: 'chair_office_up', name: 'Operator High-Back Chair', x: 0.0, z: -7.8, width: 0.9, height: 0.9 },
        { id: 'brain_server_w', asset: 'limezu_server_rack', name: 'Primary Server Rack West', x: -4.6, z: -13.0, width: 2.0, height: 2.8 },
        { id: 'brain_server_e', asset: 'limezu_server_rack', name: 'Primary Server Rack East', x: 4.6, z: -13.0, width: 2.0, height: 2.8 },
        { id: 'brain_plant_w', asset: 'plant_ficus_pot', name: 'Ficus Pot Left', x: -4.6, z: -8.8, width: 1.2, height: 1.6 },
        { id: 'brain_plant_e', asset: 'plant_ficus_pot', name: 'Ficus Pot Right', x: 4.6, z: -8.8, width: 1.2, height: 1.6 },

        // 3. Workspace Showcase
        { id: 'sc_table_main', asset: 'limezu_conf_table', name: 'Project Showcase Table', x: 15.55, z: -13.8, width: 4.8, height: 2.2 },
        { id: 'sc_monitor_main', asset: 'limezu_cyber_monitor', name: 'Showcase Monitor', x: 15.55, z: -14.8, width: 1.6, height: 1.2 },
        { id: 'sc_workstation_team', asset: 'desk_team', name: 'Demo Workstation Desk', x: 11.5, z: -13.8, width: 3.0, height: 2.0 },
        { id: 'sc_corkboard_east', asset: 'whiteboard_corkboard', name: 'Architecture Project Board', x: 21.4, z: -13.8, width: 3.0, height: 1.8 },
        { id: 'sc_couch', asset: 'sofa_couch_blue', name: 'Observer Couch', x: 15.55, z: -8.4, width: 3.0, height: 1.6 },
        { id: 'sc_arcade', asset: 'arcade_cabinet', name: 'Arcade Cabinet', x: 21.2, z: -18.0, width: 1.4, height: 1.8 },
        { id: 'sc_plant', asset: 'limezu_monstera_plant', name: 'Corner Monstera', x: 9.8, z: -18.2, width: 1.4, height: 1.8 },

        // 4. Agent Space (AI Employees)
        { id: 'as_pod_nw', asset: 'desk_circular_pod', name: 'Engineering Pod', x: -18.0, z: -3.5, width: 3.4, height: 3.4 },
        { id: 'as_pod_ne', asset: 'desk_circular_pod', name: 'QA Pod', x: -13.0, z: -3.5, width: 3.4, height: 3.4 },
        { id: 'as_pod_sw', asset: 'desk_circular_pod', name: 'Design Pod', x: -18.0, z: 1.6, width: 3.4, height: 3.4 },
        { id: 'as_pod_se', asset: 'desk_circular_pod', name: 'Operations Pod', x: -13.0, z: 1.6, width: 3.4, height: 3.4 },
        { id: 'as_server', asset: 'limezu_server_rack', name: 'Team Server Rack', x: -21.2, z: -1.0, width: 2.0, height: 2.8 },
        { id: 'as_plant', asset: 'limezu_monstera_plant', name: 'Monstera Greenery', x: -9.8, z: 3.2, width: 1.4, height: 1.8 },

        // 5. Command Hub
        { id: 'ch_desk_main', asset: 'desk_curved_command', name: 'Command Panoramic Desk', x: 0.0, z: -1.8, width: 4.6, height: 2.4 },
        { id: 'ch_monitor_main', asset: 'limezu_cyber_monitor', name: 'Multi-Monitor Telemetry', x: 0.0, z: -2.8, width: 2.4, height: 1.2 },
        { id: 'ch_chair', asset: 'chair_office_up', name: 'Operator Chair', x: 0.0, z: -0.6, width: 0.9, height: 0.9 },
        { id: 'ch_server_w', asset: 'limezu_server_rack', name: 'Telemetry Node Left', x: -4.8, z: -1.8, width: 2.0, height: 2.8 },
        { id: 'ch_server_e', asset: 'limezu_server_rack', name: 'Telemetry Node Right', x: 4.8, z: -1.8, width: 2.0, height: 2.8 },
        { id: 'ch_plant_w', asset: 'plant_ficus_pot', name: 'Hub Plant Left', x: -4.8, z: 1.6, width: 1.2, height: 1.6 },
        { id: 'ch_plant_e', asset: 'plant_ficus_pot', name: 'Hub Plant Right', x: 4.8, z: 1.6, width: 1.2, height: 1.6 },

        // 6. Office Floor (6-Desk Arrangement)
        { id: 'of_desk_1', asset: 'desk_team', name: 'Team Desk NW', x: 12.0, z: -3.8, width: 3.2, height: 2.0 },
        { id: 'of_desk_2', asset: 'desk_team', name: 'Team Desk NE', x: 18.5, z: -3.8, width: 3.2, height: 2.0 },
        { id: 'of_desk_3', asset: 'desk_team', name: 'Team Desk MW', x: 12.0, z: -1.1, width: 3.2, height: 2.0 },
        { id: 'of_desk_4', asset: 'desk_team', name: 'Team Desk ME', x: 18.5, z: -1.1, width: 3.2, height: 2.0 },
        { id: 'of_desk_5', asset: 'desk_team', name: 'Team Desk SW', x: 12.0, z: 1.6, width: 3.2, height: 2.0 },
        { id: 'of_desk_6', asset: 'desk_team', name: 'Team Desk SE', x: 18.5, z: 1.6, width: 3.2, height: 2.0 },
        { id: 'of_water_cooler', asset: 'water_cooler', name: 'Mineral Water Dispenser', x: 9.8, z: -4.2, width: 1.0, height: 1.8 },
        { id: 'of_bookshelf', asset: 'limezu_bookshelf_oak', name: 'Office Bookshelf', x: 21.4, z: -1.1, width: 2.0, height: 2.8 },

        // 7. Knowledge Hub
        { id: 'kh_shelf_oak_1', asset: 'limezu_bookshelf_oak', name: 'Library Oak Shelf 1', x: -21.0, z: 6.2, width: 2.0, height: 2.8 },
        { id: 'kh_shelf_scrolls', asset: 'limezu_bookshelf_scrolls', name: 'Scrolls Archive', x: -18.0, z: 6.2, width: 2.0, height: 2.8 },
        { id: 'kh_shelf_oak_2', asset: 'limezu_bookshelf_oak', name: 'Library Oak Shelf 2', x: -15.0, z: 6.2, width: 2.0, height: 2.8 },
        { id: 'kh_table_study', asset: 'desk_circular_pod', name: 'Circular Study Table', x: -15.55, z: 11.8, width: 3.4, height: 3.4 },
        { id: 'kh_chair_1', asset: 'chair_office_up', name: 'Study Chair 1', x: -15.55, z: 13.8, width: 0.9, height: 0.9 },
        { id: 'kh_couch', asset: 'sofa_couch_blue', name: 'Reading Armchair', x: -12.0, z: 17.2, width: 3.0, height: 1.6 },
        { id: 'kh_globe', asset: 'library_globe', name: 'Terrestrial Globe', x: -20.5, z: 12.0, width: 1.0, height: 1.5 },
        { id: 'kh_plant', asset: 'limezu_monstera_plant', name: 'Library Plant', x: -20.5, z: 17.2, width: 1.4, height: 1.8 },

        // 8. Meeting Room
        { id: 'mr_table_conf', asset: 'limezu_conf_table', name: 'Boardroom Table', x: 0.0, z: 7.6, width: 5.0, height: 2.2 },
        { id: 'mr_screen', asset: 'strategy_wall_screen', name: 'Strategy Wall Screen', x: 0.0, z: 4.2, width: 3.2, height: 1.6 },
        { id: 'mr_chair_n1', asset: 'chair_office_down', name: 'Meeting Chair N1', x: -1.6, z: 6.2, width: 0.8, height: 0.8 },
        { id: 'mr_chair_n2', asset: 'chair_office_down', name: 'Meeting Chair N2', x: 0.0, z: 6.2, width: 0.8, height: 0.8 },
        { id: 'mr_chair_n3', asset: 'chair_office_down', name: 'Meeting Chair N3', x: 1.6, z: 6.2, width: 0.8, height: 0.8 },
        { id: 'mr_chair_s1', asset: 'chair_office_up', name: 'Meeting Chair S1', x: -1.6, z: 9.0, width: 0.8, height: 0.8 },
        { id: 'mr_chair_s2', asset: 'chair_office_up', name: 'Meeting Chair S2', x: 0.0, z: 9.0, width: 0.8, height: 0.8 },
        { id: 'mr_chair_s3', asset: 'chair_office_up', name: 'Meeting Chair S3', x: 1.6, z: 9.0, width: 0.8, height: 0.8 },
        { id: 'mr_plant_w', asset: 'plant_ficus_pot', name: 'Ficus Meeting Left', x: -4.8, z: 7.6, width: 1.2, height: 1.6 },
        { id: 'mr_plant_e', asset: 'plant_ficus_pot', name: 'Ficus Meeting Right', x: 4.8, z: 7.6, width: 1.2, height: 1.6 },

        // 9. AI Club Lounge
        { id: 'ac_espresso_bar', asset: 'limezu_espresso_bar', name: 'Espresso Bar', x: 12.0, z: 7.0, width: 3.4, height: 2.2 },
        { id: 'ac_pool_table', asset: 'pool_table_billiards', name: 'Club Pool Table', x: 15.55, z: 12.0, width: 4.2, height: 2.2 },
        { id: 'ac_sofa_1', asset: 'sofa_couch_blue', name: 'Club Couch', x: 15.55, z: 16.8, width: 3.2, height: 1.6 },
        { id: 'ac_arcade', asset: 'arcade_cabinet', name: 'Lounge Arcade', x: 21.2, z: 11.0, width: 1.4, height: 1.8 },
        { id: 'ac_plant', asset: 'limezu_monstera_plant', name: 'Club Monstera', x: 9.8, z: 17.5, width: 1.4, height: 1.8 },

        // 10. Reception
        { id: 'rec_desk_arc', asset: 'reception_counter', name: 'Curved Greeting Desk', x: 0.0, z: 16.2, width: 4.5, height: 2.4 },
        { id: 'rec_monitor', asset: 'computer_dual_monitor', name: 'Receptionist Terminal', x: 0.0, z: 15.6, width: 1.4, height: 1.0 },
        { id: 'rec_chair', asset: 'chair_office_up', name: 'Receptionist Chair', x: 0.0, z: 17.2, width: 0.9, height: 0.9 },
        { id: 'rec_medallion', asset: 'reception_medallion', name: 'Floor Medallion', x: 0.0, z: 16.5, width: 3.0, height: 3.0 },
        { id: 'rec_lantern_w', asset: 'plant_ficus_pot', name: 'Entrance Planter West', x: -4.8, z: 18.2, width: 1.2, height: 1.6 },
        { id: 'rec_lantern_e', asset: 'plant_ficus_pot', name: 'Entrance Planter East', x: 4.8, z: 18.2, width: 1.2, height: 1.6 },
      ];
    }

    const sortedItems = [...itemsToPlace].sort((a, b) => (a.depth ?? 3) - (b.depth ?? 3));
    for (const item of sortedItems) {
      if (item.isHologram || item.isNeon || item.role === 'floor_art') continue;
      addFurn(item.asset, item.x, item.z, item.width, item.height);
    }

    // AI Club Purple Neon Sign
    if (this.textures.exists('ai_club_neon')) {
      this.neonClubSign = this.add.image(18.5, 6.8, 'ai_club_neon')
        .setDepth(4)
        .setDisplaySize(2.2, 2.2)
        .setAlpha(0.95);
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
      this.brainPixelSprite = this.add.sprite(BRAIN_ANCHOR_2D.x, BRAIN_ANCHOR_2D.z - 0.35, 'ceo_brain_large')
        .setDepth(5)
        .setDisplaySize(4.6, 3.6);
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

    // Authentic Reference 2D Workstation Anchor Mapping for Seated / Idle Agents
    const WORKSTATION_MAP_2D: Record<string, { x: number; z: number }> = {
      ceo: { x: -15.80, z: -14.8 },       // Home Workspace Executive Desk
      engineering: { x: -18.20, z: -4.2 }, // Agent Space NW Pod
      qa: { x: -12.60, z: -4.2 },          // Agent Space NE Pod
      design: { x: -18.20, z: 1.0 },       // Agent Space SW Pod
      operations: { x: 0.0, z: -1.4 },     // Command Hub Console
      research: { x: -17.20, z: 11.4 },    // Knowledge Hub Circular Table
      marketing: { x: 19.60, z: -4.0 },    // Office Floor NE Desk
      receptionist: { x: 0.0, z: 16.5 },   // Reception Greeting Desk
    };

    // Project raw engine agents to 2D reference coordinates
    const agents = rawAgents.map(a => {
      const role = (a.role ?? '').toLowerCase();
      const id = (a.id ?? '').toLowerCase();
      let matchedRole = 'engineering';
      if (id.includes('ceo') || role.includes('ceo')) matchedRole = 'ceo';
      else if (id.includes('echo') || role.includes('qa')) matchedRole = 'qa';
      else if (id.includes('research') || role.includes('research') || id.includes('bob')) matchedRole = 'research';
      else if (id.includes('design') || role.includes('design') || id.includes('navi') || id.includes('charlie')) matchedRole = 'design';
      else if (id.includes('ops') || role.includes('ops') || id.includes('nova')) matchedRole = 'operations';
      else if (id.includes('market') || role.includes('market') || id.includes('dave')) matchedRole = 'marketing';
      else if (id.includes('recept') || role.includes('recept') || id.includes('iris')) matchedRole = 'receptionist';
      else if (id.includes('alice') || role.includes('engineer')) matchedRole = 'engineering';

      const deskAnchor = WORKSTATION_MAP_2D[matchedRole];
      if (deskAnchor && (a.seated || a.status === 'idle' || a.status === 'working')) {
        return { ...a, x: deskAnchor.x, z: deskAnchor.z };
      }
      return a;
    });

    // sync agent sprites
    const live = new Set(agents.map(a => a.id));
    for (const [id, sp] of this.sprites) {
      if (!live.has(id)) { sp.destroy(); this.sprites.delete(id); }
    }
    for (const a of agents) {
      let sp = this.sprites.get(a.id);
      const ox = sp ? sp.glyph.x : a.x, oz = sp ? sp.glyph.y : a.z;
      if (!sp) { sp = new AgentSprite(this, a); this.sprites.set(a.id, sp); }
      sp.sync(a, zoom, t);

      // motion streak for walkers
      if (!a.seated && Math.hypot(a.x - ox, a.z - oz) > 0.02) {
        this.fx.lineStyle(0.09, 0x49D8EC, 0.35);
        this.fx.beginPath(); this.fx.moveTo(ox, oz); this.fx.lineTo(a.x, a.z); this.fx.strokePath();
      }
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
      const pBase = ROTUNDA_R * 0.58;
      this.brainPixelSprite.setDisplaySize(pBase * pBreathe, pBase * pBreathe);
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
