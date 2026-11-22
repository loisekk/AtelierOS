import Phaser from 'phaser';
import { ROOM_ZONES, BOUNDS, BRAIN_ANCHOR, MEETING_ANCHOR, EGRESS_POINTS } from '../../canvas/architecture/SpatialConfig';
import type { RoomZone } from '../../canvas/architecture/SpatialConfig';
import { ITEM_CATALOG } from '../../furniture/catalog';
import { P2D } from '../renderer/theme';
import { hitTestWorldPoint } from '../renderer/hitTest';
import type { HitTarget } from '../renderer/hitTest';
import { bakeStaticPlan, PLAN_WORLD } from './bakeStaticPlan';
import { AgentSprite } from './AgentSprite';
import { persist } from './persist';
import { P2 } from './premium/palette';
import type { Agent2D } from '../types';
import type { PlacedItemMeta } from '../../ai-agents/types';

export interface OfficeSceneDeps {
  getAgents: () => Agent2D[];
  onSelect: (id: string | null) => void;
  onHover: (hit: HitTarget | null, at: { x: number; y: number }) => void;
}

/** React-pushed presentation state (the live runtime stays in the engine). */
export interface Office2DAppState {
  items: PlacedItemMeta[];
  selectedId: string | null;
  labelsVisible: boolean;
  zonesVisible: boolean;
  brainActive: boolean;
  /** v2 — fire-egress drill overlay (parity with the 3D Fire button). */
  fireActive: boolean;
  /** Pixel-art world mode toggle */
  pixelArtMode?: boolean;
}

const TAU = Math.PI * 2;
const ROTUNDA_R = 6.1;
const ZOOM_MIN = 3, ZOOM_MAX = 60;

/** Sheet-content signature — exactly what the static bake paints (items geometry). */
function bakeSigOf(items: PlacedItemMeta[]): string {
  return items.map(i =>
    `${i.id},${i.type},${i.name},${i.role ?? ''},${i.ws ? 1 : 0},` +
    `${i.position.x},${i.position.z},${i.y ?? ''},${i.rotation}`).join(';');
}

interface LabelPill {
  room: RoomZone | null;          // null = the rotunda (brain) pill
  name: Phaser.GameObjects.Text;
  sub: Phaser.GameObjects.Text;
  bg: Phaser.GameObjects.Graphics;
}

export class OfficeScene extends Phaser.Scene {
  private deps: OfficeSceneDeps;
  private state: Office2DAppState = {
    items: [], selectedId: null, labelsVisible: true, zonesVisible: false, brainActive: false, fireActive: false,
    pixelArtMode: false,
  };
  private planImage: Phaser.GameObjects.Image | null = null;
  private hybridFurnitureLayer: Phaser.GameObjects.Container | null = null;
  private brainPixelSprite: Phaser.GameObjects.Sprite | null = null;
  private neonClubSign: Phaser.GameObjects.Image | null = null;
  private planKey = '';
  private bakeSeq = 0;
  /** create() finished? setAppState can arrive BEFORE Phaser boots the scene */
  private created = false;
  /** Signature of the last actual bake */
  private bakeSig = '';
  private zoneFx!: Phaser.GameObjects.Graphics;
  private fx!: Phaser.GameObjects.Graphics;
  private brainCore!: Phaser.GameObjects.Image;
  private brainGlow!: Phaser.GameObjects.Image;
  private brainDots: Phaser.GameObjects.Image[] = [];
  private sprites = new Map<string, AgentSprite>();
  /** v2 — floating room-label pills */
  private labelLayer!: Phaser.GameObjects.Container;
  private labelPills: LabelPill[] = [];
  private labelSyncAt = 0;
  private panning = false;
  private moved = false;
  private downX = 0; private downY = 0;
  private lastPersist = 0;
  private lastCamW = 0;
  private lastCamH = 0;

  constructor(deps: OfficeSceneDeps) {
    super('office');
    this.deps = deps;
  }

  preload(): void {
    // 1. Room layers & UI plaques
    const rooms = [
      'home_workspace', 'brain_chamber', 'showcase',
      'agent_space', 'command_hub', 'office_floor',
      'knowledge_hub', 'meeting_room', 'reception', 'ai_club',
    ];
    for (const r of rooms) {
      this.load.image(`room_${r}`, `/assets/pixel-world/rooms/${r}.png`);
      this.load.image(`ui_plaque_${r}`, `/assets/pixel-world/ui/${r}_plaque.png`);
    }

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
  }

  create(): void {
    this.registerAnimations();
    this.zoneFx = this.add.graphics().setDepth(2);
    this.fx = this.add.graphics().setDepth(4);
    this.buildBrain();
    this.buildLabels();
    this.rebake(false);           // bakes this.state (possibly pre-filled by setAppState)

    // Handcrafted LimeZu Hybrid Furniture Layer
    this.hybridFurnitureLayer = this.add.container(0, 0).setDepth(3);
    const addFurn = (key: string, x: number, z: number, w: number, h: number, alpha = 1) => {
      if (this.textures.exists(key)) {
        const tex = this.textures.get(key);
        if (tex) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
        const img = this.add.image(x, z, key).setDisplaySize(w, h).setAlpha(alpha);
        this.hybridFurnitureLayer?.add(img);
      }
    };

    // 1. Home Workspace (CEO Private Studio) — [-22.5, -10] X, [8, 16.5] Z
    addFurn('limezu_exec_desk', -14.0, 11.8, 3.2, 1.8);
    addFurn('limezu_cyber_monitor', -14.0, 11.2, 1.5, 1.1);
    addFurn('chair_office_up', -14.0, 12.8, 0.9, 0.9);
    addFurn('limezu_bookshelf_oak', -16.8, 15.2, 1.8, 2.4);
    addFurn('limezu_bookshelf_scrolls', -12.0, 15.2, 1.8, 2.4);
    addFurn('limezu_monstera_plant', -21.0, 14.8, 1.2, 1.6);
    addFurn('plant_ficus_pot', -10.8, 9.0, 1.1, 1.4);

    // 2. CEO Brain Chamber — [-22.5, -10] X, [-7.5, 7.5] Z (Rotunda Dais at [-11.1, -0.3])
    addFurn('limezu_server_rack', -21.2, 3.0, 1.8, 2.4);
    addFurn('limezu_server_rack', -21.2, -3.0, 1.8, 2.4);
    addFurn('limezu_cyber_monitor', -18.5, 5.2, 1.6, 1.2);
    addFurn('limezu_cyber_monitor', -18.5, -5.2, 1.6, 1.2);
    addFurn('plant_ficus_pot', -21.0, 6.2, 1.1, 1.4);
    addFurn('plant_ficus_pot', -21.0, -6.2, 1.1, 1.4);

    // 3. Workspace Showcase — [-22.5, -10] X, [-16.5, -8] Z
    addFurn('desk_circular_pod', -16.0, -12.2, 3.4, 3.4);
    addFurn('limezu_cyber_monitor', -16.0, -12.6, 1.5, 1.1);
    addFurn('sofa_couch_blue', -16.0, -15.4, 2.8, 1.6);
    addFurn('arcade_cabinet', -21.0, -9.5, 1.3, 1.8);
    addFurn('bookshelf_tall', -21.0, -14.8, 1.8, 2.4);
    addFurn('plant_ficus_pot', -11.2, -9.5, 1.1, 1.4);

    // 4. Agent Space (Engineering Team Pod) — [-10, 1] X, [8, 16.5] Z
    addFurn('desk_team', -4.5, 12.8, 4.4, 2.2);
    addFurn('limezu_cyber_monitor', -5.6, 12.2, 1.4, 1.1);
    addFurn('limezu_cyber_monitor', -3.4, 12.2, 1.4, 1.1);
    addFurn('chair_office_up', -5.6, 13.9, 0.9, 0.9);
    addFurn('chair_office_up', -3.4, 13.9, 0.9, 0.9);
    addFurn('limezu_bookshelf_oak', -8.2, 15.2, 1.8, 2.4);
    addFurn('limezu_server_rack', -8.2, 9.6, 1.8, 2.4);
    addFurn('limezu_monstera_plant', -0.8, 9.6, 1.2, 1.6);

    // 5. Command Hub (Operations & Telemetry) — [-10, 1] X, [-7.5, 7.5] Z
    addFurn('desk_curved_command', -4.5, 2.5, 3.8, 2.0);
    addFurn('limezu_cyber_monitor', -4.5, 2.0, 1.8, 1.3);
    addFurn('chair_office_up', -4.5, 3.4, 0.9, 0.9);
    addFurn('limezu_server_rack', -8.2, 4.8, 1.8, 2.4);
    addFurn('limezu_server_rack', -8.2, -4.8, 1.8, 2.4);
    addFurn('plant_ficus_pot', -0.8, 5.5, 1.1, 1.4);
    addFurn('plant_ficus_pot', -8.2, 0.0, 1.1, 1.4);

    // 6. Office Floor (QA & Testing Workstations) — [-10, 1] X, [-16.5, -8] Z
    addFurn('desk_executive', -4.5, -12.5, 3.2, 1.8);
    addFurn('computer_dual_monitor', -4.5, -12.8, 1.5, 1.1);
    addFurn('chair_office_up', -4.5, -11.5, 0.9, 0.9);
    addFurn('bookshelf_tall', -8.2, -15.2, 1.8, 2.4);
    addFurn('sofa_couch_blue', -0.8, -12.5, 1.6, 2.6);
    addFurn('limezu_monstera_plant', -8.2, -9.6, 1.2, 1.6);

    // 7. Knowledge Hub (Library & Research) — [1, 22.5] X, [8, 16.5] Z
    addFurn('limezu_bookshelf_scrolls', 4.5, 15.2, 1.8, 2.4);
    addFurn('limezu_bookshelf_scrolls', 9.5, 15.2, 1.8, 2.4);
    addFurn('limezu_bookshelf_oak', 14.5, 15.2, 1.8, 2.4);
    addFurn('limezu_bookshelf_oak', 19.5, 15.2, 1.8, 2.4);
    addFurn('table_conference', 11.5, 11.8, 4.2, 2.0);
    addFurn('limezu_cyber_monitor', 11.5, 11.2, 1.6, 1.2);
    addFurn('chair_office_up', 10.2, 12.8, 0.9, 0.9);
    addFurn('chair_office_up', 12.8, 12.8, 0.9, 0.9);
    addFurn('sofa_couch_blue', 18.5, 10.0, 2.6, 1.6);
    addFurn('limezu_monstera_plant', 2.5, 14.8, 1.2, 1.6);
    addFurn('limezu_monstera_plant', 21.2, 14.8, 1.2, 1.6);

    // 8. Meeting Room (Boardroom & Standup) — [1, 15] X, [-7.5, 7.5] Z
    addFurn('limezu_conf_table', 6.0, 0.0, 4.8, 2.2);
    addFurn('chair_office_down', 4.5, -1.5, 0.8, 0.8);
    addFurn('chair_office_down', 6.0, -1.5, 0.8, 0.8);
    addFurn('chair_office_down', 7.5, -1.5, 0.8, 0.8);
    addFurn('chair_office_up', 4.5, 1.5, 0.8, 0.8);
    addFurn('chair_office_up', 6.0, 1.5, 0.8, 0.8);
    addFurn('chair_office_up', 7.5, 1.5, 0.8, 0.8);
    addFurn('limezu_cyber_monitor', 9.5, 0.0, 1.8, 1.4);
    addFurn('plant_ficus_pot', 2.5, 5.5, 1.1, 1.4);
    addFurn('plant_ficus_pot', 2.5, -5.5, 1.1, 1.4);
    addFurn('plant_ficus_pot', 13.5, 5.5, 1.1, 1.4);
    addFurn('plant_ficus_pot', 13.5, -5.5, 1.1, 1.4);

    // 9. Reception (Main Gate Entrance & Receptionist) — [15, 22.5] X, [-7.5, 7.5] Z
    addFurn('reception_counter', 17.2, -1.0, 2.4, 3.6);
    addFurn('computer_dual_monitor', 17.2, -1.0, 1.3, 0.9);
    addFurn('chair_office_right', 16.0, -1.0, 0.8, 0.8);
    addFurn('sofa_couch_blue', 20.5, 4.5, 2.8, 1.6);
    addFurn('plant_ficus_pot', 21.2, -5.5, 1.2, 1.5);
    addFurn('limezu_monstera_plant', 16.2, 5.8, 1.2, 1.6);

    // 10. AI Club Lounge & Espresso Bar — [1, 22.5] X, [-16.5, -8] Z
    addFurn('limezu_espresso_bar', 8.8, -10.5, 3.2, 2.2);
    addFurn('sofa_couch_blue', 15.5, -12.5, 2.6, 1.6);
    addFurn('sofa_couch_blue', 19.0, -12.5, 2.6, 1.6);
    addFurn('arcade_cabinet', 21.2, -14.8, 1.4, 1.8);
    addFurn('cat_sleeping', 13.5, -13.5, 1.2, 1.0);
    addFurn('plant_ficus_pot', 2.5, -14.8, 1.1, 1.4);
    addFurn('plant_ficus_pot', 21.2, -9.5, 1.1, 1.4);

    this.hybridFurnitureLayer.setVisible(true);

    if (this.textures.exists('ai_club_neon')) {
      this.neonClubSign = this.add.image(8.8, -8.6, 'ai_club_neon')
        .setDepth(4)
        .setDisplaySize(1.8, 1.8)
        .setAlpha(0.95);
    }

    this.created = true;

    const cam = this.cameras.main;
    cam.setBackgroundColor(P2D.paper);
    if (persist.zoom > 0) {
      cam.zoom = Phaser.Math.Clamp(persist.zoom, ZOOM_MIN, ZOOM_MAX);
      cam.centerOn(persist.x, persist.z);
    } else {
      this.fitCamera();
    }
    this.lastCamW = cam.width;
    this.lastCamH = cam.height;

    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.panning = true; this.moved = false;
      this.downX = p.x; this.downY = p.y;
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (this.panning) {
        if (Math.abs(p.x - this.downX) + Math.abs(p.y - this.downY) > 4) this.moved = true;
        if (this.moved) {
          cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom;
          cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom;
          this.deps.onHover(null, { x: -1, y: -1 });
          return;
        }
      }
      const hit = hitTestWorldPoint(this.frameForHit(), ...this.pointerWorld(p));
      this.deps.onHover(hit, { x: p.x, y: p.y });
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      const wasPan = this.panning && this.moved;
      this.panning = false;
      if (wasPan) return;
      const hit = hitTestWorldPoint(this.frameForHit(), ...this.pointerWorld(p));
      if (hit?.kind === 'agent' || hit?.kind === 'workstation') this.deps.onSelect(hit.id);
      else this.deps.onSelect(null);
    });
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const wp = cam.getWorldPoint(p.x, p.y);
      cam.zoom = Phaser.Math.Clamp(cam.zoom * Math.exp(-dy * 0.0012), ZOOM_MIN, ZOOM_MAX);
      cam.scrollX = wp.x - cam.width / 2 - (p.x - cam.width / 2) / cam.zoom;
      cam.scrollY = wp.y - cam.height / 2 - (p.y - cam.height / 2) / cam.zoom;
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
    const sig = bakeSigOf(next.items);
    this.state = next;
    if (!this.created) return;
    if (sig !== this.bakeSig) this.rebake(true);
    this.drawZones();
    this.labelLayer?.setVisible(next.labelsVisible);
  }

  // ── static sheet ─────────────────────────────────────────────────────
  private rebake(replace: boolean): void {
    const canvas = bakeStaticPlan(this.state.items);
    this.bakeSig = bakeSigOf(this.state.items);
    const key = `office-plan-${++this.bakeSeq}`;
    this.textures.addCanvas(key, canvas);
    if (this.planImage && replace) {
      const old = this.planKey;
      this.planImage.setTexture(key).setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h);
      if (old && this.textures.exists(old)) this.textures.remove(old);
    } else if (this.planImage) {
      this.planImage.setTexture(key).setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h);
    } else {
      this.planImage = this.add.image(0, 0, key)
        .setDisplaySize(PLAN_WORLD.w, PLAN_WORLD.h).setDepth(1);
    }
    this.planImage.setVisible(true);
    this.planKey = key;
  }

  // ── floating room-label pills ───────────────────────────────────────
  private buildLabels(): void {
    this.labelLayer = this.add.container(0, 0).setDepth(8);
    const mk = (name: string, cx: number, cz: number, room: RoomZone | null): void => {
      const bg = this.add.graphics();
      const nameT = this.add.text(0, -6, name.toUpperCase(), {
        fontFamily: 'Archivo, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fontSize: '11px',
        fontStyle: 'bold',
        color: P2.label.fg,
        resolution: 2,
      }).setOrigin(0.5, 1);
      const subT = this.add.text(0, -3, '', {
        fontFamily: 'Archivo, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fontSize: '8px',
        fontStyle: 'bold',
        color: P2.label.sub,
        resolution: 2,
      }).setOrigin(0.5, 0);
      const pill = this.add.container(cx, cz, [bg, nameT, subT]);
      this.labelLayer.add(pill);
      this.labelPills.push({ room, name: nameT, sub: subT, bg });
    };

    for (const z of ROOM_ZONES) {
      if (z.id === 'brain_chamber') continue;
      // Position label along top/north edge of each room so it never collides with center furniture or seated agents
      const cx = (z.minX + z.maxX) / 2;
      const cz = z.minZ + 1.6;
      mk(z.label, cx, cz, z);
    }
    mk('CEO BRAIN CORE', BRAIN_ANCHOR.x, -5.8, null);
    this.labelLayer.setVisible(this.state.labelsVisible);
    this.syncLabels(true);
  }

  private syncLabels(force = false): void {
    const agents = this.deps.getAgents();
    for (const p of this.labelPills) {
      let sub: string;
      if (p.room) {
        const room = p.room;
        const n = agents.filter(a =>
          a.x >= room.minX && a.x <= room.maxX &&
          a.z >= room.minZ && a.z <= room.maxZ).length;
        sub = n > 0 ? `${n} ACTIVE` : 'STANDBY';
      } else {
        sub = this.state.brainActive ? 'PROCESSING' : 'IDLE';
      }
      if (force || p.sub.text !== sub) {
        p.sub.setText(sub);
        const w = Math.max(p.name.width, p.sub.width) + 18;
        const h = p.name.height + p.sub.height + 7;
        p.bg.clear();
        // Warm ivory parchment badge
        p.bg.fillStyle(P2.label.bg, P2.label.bgAlpha);
        p.bg.fillRoundedRect(-w / 2, -h / 2 - 3, w, h + 6, 4);
        // Subtle architectural border
        p.bg.lineStyle(1, P2.label.border, P2.label.borderAlpha);
        p.bg.strokeRoundedRect(-w / 2, -h / 2 - 3, w, h + 6, 4);
        // Terracotta accent indicator on left edge
        p.bg.fillStyle(P2.label.accent, 1);
        p.bg.fillRoundedRect(-w / 2 + 4, -h / 2 - 1, 2.5, h + 2, 1);
      }
    }
  }

  // ── brain (dynamic) ───────────────────────────────────────────────────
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
      g.addColorStop(0, 'rgba(167, 95, 255, 0.45)');
      g.addColorStop(1, 'rgba(167, 95, 255, 0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    });
    const coreKey = mk(96, ctx => {
      ctx.fillStyle = P2D.brainCore;
      ctx.beginPath(); ctx.arc(48, 48, 42, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(241, 231, 216, 0.85)';
      ctx.beginPath(); ctx.arc(48, 48, 18, 0, TAU); ctx.fill();
    });
    const dotKey = mk(16, ctx => {
      ctx.fillStyle = '#C89BFF';
      ctx.beginPath(); ctx.arc(8, 8, 7, 0, TAU); ctx.fill();
    });
    this.brainGlow = this.add.image(BRAIN_ANCHOR.x, BRAIN_ANCHOR.z, glowKey).setDepth(3)
      .setDisplaySize(ROTUNDA_R * 1.24, ROTUNDA_R * 1.24);
    this.brainCore = this.add.image(BRAIN_ANCHOR.x, BRAIN_ANCHOR.z, coreKey).setDepth(4)
      .setDisplaySize(ROTUNDA_R * 0.44, ROTUNDA_R * 0.44);

    if (this.textures.exists('ceo_brain_pulse_sheet')) {
      this.brainPixelSprite = this.add.sprite(BRAIN_ANCHOR.x, BRAIN_ANCHOR.z, 'ceo_brain_pulse_sheet', 0)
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
    g.fillStyle(0xF1E7D8, 0.45);
    g.fillRect(BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxX - BOUNDS.minX, BOUNDS.maxZ - BOUNDS.minZ);
    for (const z of ROOM_ZONES) {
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

  // ── v2 — fire-egress drill overlay ───────────────────────────────────
  private drawEgress(t: number): void {
    this.fx.fillStyle(P2.egress, 0.045 + 0.02 * Math.sin(t * 3.2));
    this.fx.fillRect(BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxX - BOUNDS.minX, BOUNDS.maxZ - BOUNDS.minZ);
    EGRESS_POINTS.forEach(([x, , z], i) => {
      const pulse = (t * 1.3 + i * 0.25) % 1;
      this.fx.lineStyle(0.09, P2.egress, 0.9 * (1 - pulse));
      this.fx.strokeCircle(x, z, 0.45 + pulse * 1.25);
      const d = Math.hypot(x, z) || 1;
      const ux = x / d, uz = z / d;
      const px = x + ux * 1.45, pz = z + uz * 1.45;
      const s = 0.34;
      this.fx.fillStyle(P2.egress, 0.95);
      this.fx.fillTriangle(
        px + ux * s, pz + uz * s,
        px - ux * s * 0.5 - uz * s * 0.5, pz - uz * s * 0.5 + ux * s * 0.5,
        px - ux * s * 0.5 + uz * s * 0.5, pz - uz * s * 0.5 - ux * s * 0.5,
      );
    });
  }

  // ── per-frame live layer ──────────────────────────────────────────────
  update(time: number): void {
    this.fx.clear();
    const t = time / 1000;
    const cam = this.cameras.main;
    const zoom = cam.zoom;
    const agents = this.deps.getAgents();

    if (cam.width !== this.lastCamW || cam.height !== this.lastCamH) {
      if (persist.zoom === 0) {
        this.fitCamera();
      } else {
        const cx = cam.scrollX + this.lastCamW / 2;
        const cy = cam.scrollY + this.lastCamH / 2;
        cam.scrollX = cx - cam.width / 2;
        cam.scrollY = cy - cam.height / 2;
      }
      this.lastCamW = cam.width;
      this.lastCamH = cam.height;
    }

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

    // furniture selection
    const selItem = this.state.items.find(i => i.id === this.state.selectedId && !i.role);
    if (selItem) {
      const dim = ITEM_CATALOG[selItem.type]?.dim ?? [0.7, 0.7];
      const cos = Math.cos(-selItem.rotation), sin = Math.sin(-selItem.rotation);
      const pts = [[-dim[0] / 2, -dim[1] / 2], [dim[0] / 2, -dim[1] / 2],
                   [dim[0] / 2, dim[1] / 2], [-dim[0] / 2, dim[1] / 2]]
        .map(([lx, lz]) => [selItem.position.x + lx * cos - lz * sin,
                            selItem.position.z + lx * sin + lz * cos]);
      for (let i = 0; i < 4; i++) {
        const [x1, y1] = pts[i]!, [x2, y2] = pts[(i + 1) % 4]!;
        this.dashLine(this.fx, x1, y1, x2, y2, 0.4, 0.3);
      }
    }

    // meeting halo
    const meetN = agents.filter(a => Math.hypot(a.x - MEETING_ANCHOR.x, a.z - MEETING_ANCHOR.z) < 2.6).length;
    if (meetN >= 2) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 2);
      this.fx.fillStyle(0x7C3AED, 0.10 + 0.06 * pulse);
      this.fx.fillCircle(MEETING_ANCHOR.x, MEETING_ANCHOR.z, 2.3);
      this.fx.lineStyle(0.04, 0x7C3AED, 0.35 + 0.25 * pulse);
      for (let i = 0; i < 16; i++) {
        const a0 = (i / 16) * TAU, a1 = a0 + (TAU / 16) * 0.55;
        this.fx.beginPath();
        this.fx.arc(MEETING_ANCHOR.x, MEETING_ANCHOR.z, 2.3, a0, a1);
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
          BRAIN_ANCHOR.x + Math.cos(a) * ROTUNDA_R * 0.40,
          BRAIN_ANCHOR.z + Math.sin(a) * ROTUNDA_R * 0.40,
        ).setVisible(true).setTint(i === 1 ? 0x5FE7F2 : 0xC89BFF);
      }
      const ph = (t * 0.9) % 1;
      this.fx.lineStyle(0.03, 0xA75FFF, 0.5 * (1 - ph));
      this.fx.beginPath();
      this.fx.arc(BRAIN_ANCHOR.x, BRAIN_ANCHOR.z, (base / 2) * breathe + ph * ROTUNDA_R * 0.35, 0, TAU);
      this.fx.strokePath();
    } else {
      this.brainDots.forEach(d => d.setVisible(false));
    }

    // Fire egress
    if (this.state.fireActive) this.drawEgress(t);

    // Label pills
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
    const availW = Math.max(360, cam.width - 620);
    const availH = Math.max(300, cam.height - 90);
    const targetZoom = Math.min(availW / 48, availH / 34);
    cam.zoom = Phaser.Math.Clamp(targetZoom, ZOOM_MIN, ZOOM_MAX);
    cam.centerOn(0, 0);
  }

  private persistCamera(): void {
    const cam = this.cameras.main;
    const mid = cam.getWorldPoint(cam.width / 2, cam.height / 2);
    persist.x = mid.x; persist.z = mid.y; persist.zoom = cam.zoom;
    this.lastPersist = this.time.now;
  }
}
