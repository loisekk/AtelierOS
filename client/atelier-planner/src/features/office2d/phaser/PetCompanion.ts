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
