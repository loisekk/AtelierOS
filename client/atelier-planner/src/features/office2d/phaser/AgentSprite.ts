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
      fontFamily: "'JetBrains Mono', ui-monospace, monospace", fontSize: '10px', color: P2D.label,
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
