import * as THREE from 'three';
import { ROOM_WAYPOINTS_3D, ZONE_BOUNDS_3D, inferZone3D } from '../../simulation/doorGraph';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import type { ZoneId } from '../../simulation/types';

export type PetSpecies3D = 'cat' | 'dog';
export type PetState3D = 'idle' | 'walking' | 'sitting' | 'sleeping' | 'sniffing' | 'playing';

export interface PetSpec3D {
  id: string;
  name: string;
  species: PetSpecies3D;
  coat: 'ginger' | 'calico' | 'biscuit' | 'husky';
  homeZone: ZoneId;
  spawn: { x: number; z: number };
  roamZones: ZoneId[];
}

export interface PetSnapshot3D {
  id: string;
  name: string;
  species: PetSpecies3D;
  state: PetState3D;
  x: number;
  z: number;
  roomId: string;
  facing: 'down' | 'up' | 'left' | 'right';
}

/**
 * Reuses the exact 4 existing indoor companion identities defined in the 2D layout
 * (`Pixel`, `Mochi`, `Biscuit`, `Frost`), avoiding duplicate companion registries.
 */
export const INDOOR_PET_SPECS: readonly PetSpec3D[] = [
  {
    id: 'pet_pixel_cat',
    name: 'Pixel',
    species: 'cat',
    coat: 'ginger',
    homeZone: 'home_workspace',
    spawn: { x: -12.6, z: 9.6 },
    roamZones: ['home_workspace', 'agent_space', 'corridor_spine'],
  },
  {
    id: 'pet_mochi_cat',
    name: 'Mochi',
    species: 'cat',
    coat: 'calico',
    homeZone: 'knowledge_hub',
    spawn: { x: 6.4, z: 11.4 },
    roamZones: ['knowledge_hub', 'hall_south_east', 'reception'],
  },
  {
    id: 'pet_biscuit_dog',
    name: 'Biscuit',
    species: 'dog',
    coat: 'biscuit',
    homeZone: 'reception',
    spawn: { x: 19.6, z: 2.3 },
    roamZones: ['reception', 'hall_north_east', 'hall_south_east', 'ai_club'],
  },
  {
    id: 'pet_frost_husky',
    name: 'Frost',
    species: 'dog',
    coat: 'husky',
    homeZone: 'ai_club',
    spawn: { x: 8.6, z: -10.8 },
    roamZones: ['ai_club', 'hall_north_east', 'corridor_spine'],
  },
];

interface PetRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  tailPivot: THREE.Group;
  legs: THREE.Group[]; // [FL, FR, BL, BR]
  baseBodyY: number;
}

interface RuntimePet3D {
  spec: PetSpec3D;
  rig: PetRig;
  x: number;
  z: number;
  yaw: number;
  state: PetState3D;
  timer: number;
  path: Array<{ x: number; z: number }>;
  rng: { v: number };
  phase: number;
  speed: number;
}

function rand01(rng: { v: number }): number {
  rng.v = (rng.v * 1664525 + 1013904223) >>> 0;
  return rng.v / 4294967296;
}

function normAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out <= -Math.PI) out += Math.PI * 2;
  return out;
}

function buildPetRig(spec: PetSpec3D): PetRig {
  const isDog = spec.species === 'dog';
  const root = new THREE.Group();
  root.name = `pet3d_${spec.id}`;
  root.userData.petId = spec.id;
  root.userData.petName = spec.name;

  const palettes: Record<
    PetSpec3D['coat'],
    { main: number; belly: number; ear: number; patch: number; collar?: number }
  > = {
    ginger: { main: 0xd97736, belly: 0xf7ead6, ear: 0xb6551e, patch: 0x9c4215 },
    calico: { main: 0xf5efe6, belly: 0xfffaf2, ear: 0x3b3330, patch: 0xcc7a45 },
    biscuit: { main: 0xcfa061, belly: 0xf3e2c7, ear: 0x7a5337, patch: 0x8f6241, collar: 0x2ea8b8 },
    husky: { main: 0x64748b, belly: 0xf1f5f9, ear: 0x334155, patch: 0x475569, collar: 0x38bdf8 },
  };
  const pal = palettes[spec.coat];

  const mainMat = new THREE.MeshStandardMaterial({ color: pal.main, roughness: 0.78 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: pal.belly, roughness: 0.82 });
  const earMat = new THREE.MeshStandardMaterial({ color: pal.ear, roughness: 0.74 });
  const patchMat = new THREE.MeshStandardMaterial({ color: pal.patch, roughness: 0.80 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x1a1715, roughness: 0.2, metalness: 0.1 });
  const noseMat = new THREE.MeshStandardMaterial({ color: 0x261d19, roughness: 0.35 });

  const scale = isDog ? 1.15 : 0.92;
  const legH = 0.16 * scale;
  const baseBodyY = legH + 0.08 * scale;

  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = baseBodyY;
  root.add(bodyGroup);

  // Subtle floor contact shadow disc
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.24 * scale, 16),
    new THREE.MeshBasicMaterial({ color: 0x161210, transparent: true, opacity: 0.22, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.008;
  root.add(shadow);

  // Torso & chest tuff
  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.22 * scale, 0.18 * scale, 0.42 * scale),
    mainMat,
  );
  torso.castShadow = true;
  torso.userData.petId = spec.id;
  bodyGroup.add(torso);

  const chest = new THREE.Mesh(
    new THREE.BoxGeometry(0.18 * scale, 0.14 * scale, 0.16 * scale),
    bellyMat,
  );
  chest.position.set(0, -0.02 * scale, 0.16 * scale);
  bodyGroup.add(chest);

  if (spec.coat === 'calico') {
    const spotA = new THREE.Mesh(new THREE.BoxGeometry(0.12 * scale, 0.08 * scale, 0.14 * scale), patchMat);
    spotA.position.set(0.06 * scale, 0.06 * scale, -0.04 * scale);
    const spotB = new THREE.Mesh(new THREE.BoxGeometry(0.11 * scale, 0.07 * scale, 0.12 * scale), earMat);
    spotB.position.set(-0.06 * scale, 0.07 * scale, 0.07 * scale);
    bodyGroup.add(spotA, spotB);
  }

  if (pal.collar) {
    const collar = new THREE.Mesh(
      new THREE.BoxGeometry(0.20 * scale, 0.05 * scale, 0.07 * scale),
      new THREE.MeshStandardMaterial({ color: pal.collar, roughness: 0.4, metalness: 0.25 }),
    );
    collar.position.set(0, 0.05 * scale, 0.20 * scale);
    bodyGroup.add(collar);
  }

  // Head + muzzle + ears + eyes
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.12 * scale, 0.24 * scale);
  bodyGroup.add(headGroup);

  const cranium = new THREE.Mesh(
    new THREE.BoxGeometry(0.21 * scale, 0.18 * scale, 0.20 * scale),
    mainMat,
  );
  cranium.castShadow = true;
  cranium.userData.petId = spec.id;
  headGroup.add(cranium);

  if (spec.coat === 'husky') {
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.16 * scale, 0.10 * scale, 0.04 * scale), bellyMat);
    mask.position.set(0, -0.02 * scale, 0.095 * scale);
    headGroup.add(mask);
  }

  const snout = new THREE.Mesh(
    new THREE.BoxGeometry(0.11 * scale, 0.08 * scale, (isDog ? 0.12 : 0.06) * scale),
    bellyMat,
  );
  snout.position.set(0, -0.03 * scale, (isDog ? 0.13 : 0.11) * scale);
  headGroup.add(snout);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.04 * scale, 0.03 * scale, 0.025 * scale), noseMat);
  nose.position.set(0, -0.005 * scale, (isDog ? 0.195 : 0.142) * scale);
  headGroup.add(nose);

  for (const sx of [-1, 1] as const) {
    const ear = new THREE.Mesh(
      new THREE.ConeGeometry(0.046 * scale, isDog ? 0.09 * scale : 0.105 * scale, 4),
      earMat,
    );
    ear.position.set(sx * 0.072 * scale, 0.12 * scale, -0.01 * scale);
    ear.rotation.y = Math.PI * 0.25;
    if (isDog) ear.rotation.x = 0.22;
    headGroup.add(ear);

    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.032 * scale, 0.032 * scale, 0.02 * scale), eyeMat);
    eye.position.set(sx * 0.056 * scale, 0.025 * scale, 0.098 * scale);
    headGroup.add(eye);
  }

  // Tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.04 * scale, -0.21 * scale);
  bodyGroup.add(tailPivot);

  const tailMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.055 * scale, 0.055 * scale, (isDog ? 0.22 : 0.28) * scale),
    mainMat,
  );
  tailMesh.position.set(0, isDog ? 0.05 * scale : 0.11 * scale, -0.09 * scale);
  tailMesh.rotation.x = isDog ? -0.55 : -0.95;
  tailPivot.add(tailMesh);

  // Articulated 4 legs
  const legOffsets: Array<[number, number]> = [
    [-0.07 * scale, 0.14 * scale],
    [0.07 * scale, 0.14 * scale],
    [-0.07 * scale, -0.14 * scale],
    [0.07 * scale, -0.14 * scale],
  ];
  const legs: THREE.Group[] = [];
  for (const [lx, lz] of legOffsets) {
    const lp = new THREE.Group();
    lp.position.set(lx, -0.06 * scale, lz);
    const legMesh = new THREE.Mesh(new THREE.BoxGeometry(0.058 * scale, legH, 0.058 * scale), bellyMat);
    legMesh.position.y = -legH * 0.5;
    legMesh.castShadow = true;
    lp.add(legMesh);
    bodyGroup.add(lp);
    legs.push(lp);
  }

  return { root, bodyGroup, headGroup, tailPivot, legs, baseBodyY };
}

/**
 * Indoor articulated 3D Cat & Dog system sharing UnifiedNavGrid obstacle/doorway awareness.
 * Pets patrol permitted interior rooms cleanly without walking through walls, furniture, or closed doors.
 */
export class OfficePets3D {
  public readonly group = new THREE.Group();
  private readonly pets: RuntimePet3D[] = [];
  private readonly getGroundY: (x: number, z: number) => number;

  constructor(scene: THREE.Scene, getGroundY: (x: number, z: number) => number) {
    this.getGroundY = getGroundY;
    this.group.name = 'AtelierOfficePets3D';

    for (let i = 0; i < INDOOR_PET_SPECS.length; i++) {
      const spec = INDOOR_PET_SPECS[i];
      const safeSpawn = unifiedNav3D.findNearestWalkable(spec.spawn.x, spec.spawn.z, {
        ignoreClosedDoors: false,
        maxRadius: 3.2,
      });
      const rig = buildPetRig(spec);
      const y = this.getGroundY(safeSpawn.x, safeSpawn.z);
      rig.root.position.set(safeSpawn.x, y, safeSpawn.z);
      this.group.add(rig.root);

      const state: PetState3D = i === 0 ? 'sleeping' : i === 1 ? 'sitting' : 'idle';
      this.pets.push({
        spec,
        rig,
        x: safeSpawn.x,
        z: safeSpawn.z,
        yaw: i * 1.1,
        state,
        timer: 2.2 + i * 1.1,
        path: [],
        rng: { v: 0x9e3779b9 ^ ((i + 1) * 0x85ebca6b) },
        phase: i * 1.7,
        speed: spec.species === 'dog' ? 1.25 : 0.95,
      });
    }

    scene.add(this.group);
  }

  public getInteractiveMeshes(): THREE.Object3D[] {
    return this.pets.map((p) => p.rig.root);
  }

  public interact(petId: string): boolean {
    const pet = this.pets.find((p) => p.spec.id === petId);
    if (!pet) return false;
    pet.state = 'playing';
    pet.path = [];
    pet.timer = 4.2;
    return true;
  }

  private pickNextTarget(pet: RuntimePet3D): void {
    const roll = rand01(pet.rng);
    if (roll < 0.56) {
      const zoneId = pet.spec.roamZones[Math.floor(rand01(pet.rng) * pet.spec.roamZones.length)] ?? pet.spec.homeZone;
      const box = ZONE_BOUNDS_3D[zoneId];
      // Cap per-decision pathfinding attempts cleanly to prevent multi-A* single-frame hitches
      for (let attempt = 0; attempt < 2; attempt++) {
        const tx =
          attempt === 0
            ? box.minX + 1.0 + rand01(pet.rng) * Math.max(0.8, box.maxX - box.minX - 2.0)
            : ROOM_WAYPOINTS_3D[zoneId].x;
        const tz =
          attempt === 0
            ? box.minZ + 1.0 + rand01(pet.rng) * Math.max(0.8, box.maxZ - box.minZ - 2.0)
            : ROOM_WAYPOINTS_3D[zoneId].z;
        if (!unifiedNav3D.isPointWalkable(tx, tz, { ignoreClosedDoors: false, pad: 0.20 })) continue;
        const route = unifiedNav3D.findPath(
          { x: pet.x, z: pet.z },
          { x: tx, z: tz },
          { allowAutoOpenDoors: false },
        );
        if (route.reachable && route.waypoints.length > 0) {
          pet.path = route.waypoints;
          pet.state = 'walking';
          pet.timer = 7.0 + rand01(pet.rng) * 4.0;
          return;
        }
      }
    }

    if (roll < 0.74) {
      pet.state = 'sitting';
      pet.timer = 4.0 + rand01(pet.rng) * 3.5;
    } else if (roll < 0.90) {
      pet.state = pet.spec.species === 'cat' ? 'sleeping' : 'sniffing';
      pet.timer = 4.8 + rand01(pet.rng) * 4.0;
    } else {
      pet.state = 'playing';
      pet.timer = 3.2 + rand01(pet.rng) * 2.2;
    }
    pet.path = [];
  }

  public update(dt: number, _elapsedSec: number): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);

    for (const pet of this.pets) {
      pet.timer -= safeDt;
      pet.phase += safeDt * (pet.state === 'walking' ? 9.5 : pet.state === 'playing' ? 7.5 : 3.2);

      if (pet.state === 'walking' && pet.path.length > 0) {
        const nextPt = pet.path[0];
        const dx = nextPt.x - pet.x;
        const dz = nextPt.z - pet.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 0.14) {
          pet.path.shift();
          if (pet.path.length === 0) {
            pet.state = rand01(pet.rng) < 0.5 ? 'sitting' : 'sniffing';
            pet.timer = 3.5 + rand01(pet.rng) * 3.0;
          }
        } else {
          const step = Math.min(dist, pet.speed * safeDt);
          const nx = pet.x + (dx / dist) * step;
          const nz = pet.z + (dz / dist) * step;
          if (unifiedNav3D.isPointWalkable(nx, nz, { ignoreClosedDoors: false, pad: 0.16 })) {
            pet.x = nx;
            pet.z = nz;
            const targetYaw = Math.atan2(dx, dz);
            const deltaYaw = normAngle(targetYaw - pet.yaw);
            pet.yaw = normAngle(pet.yaw + Math.sign(deltaYaw) * Math.min(Math.abs(deltaYaw), safeDt * 7.5));
          } else {
            // Obstructed dynamically (door closed or agent stood there) -> calmly sit & repick next
            pet.path = [];
            pet.state = 'sitting';
            pet.timer = 2.4;
          }
        }
      } else if (pet.timer <= 0) {
        this.pickNextTarget(pet);
      }

      // Apply articulated pose animation cleanly
      const rig = pet.rig;
      rig.root.position.set(pet.x, this.getGroundY(pet.x, pet.z), pet.z);
      rig.root.rotation.y = pet.yaw;

      if (pet.state === 'walking') {
        const swing = Math.sin(pet.phase) * 0.55;
        rig.legs[0].rotation.x = swing;
        rig.legs[3].rotation.x = swing;
        rig.legs[1].rotation.x = -swing;
        rig.legs[2].rotation.x = -swing;
        rig.bodyGroup.position.y = rig.baseBodyY + Math.abs(Math.cos(pet.phase)) * 0.018;
        rig.bodyGroup.rotation.x = 0;
        rig.headGroup.rotation.x = 0.04 * Math.sin(pet.phase * 2);
        rig.headGroup.rotation.y = 0;
        rig.tailPivot.rotation.y = Math.sin(pet.phase * 0.9) * 0.35;
      } else if (pet.state === 'sleeping') {
        rig.legs.forEach((l) => (l.rotation.x = 1.15));
        rig.bodyGroup.position.y = rig.baseBodyY * 0.52 + Math.sin(pet.phase * 0.5) * 0.008;
        rig.bodyGroup.rotation.x = 0.06;
        rig.headGroup.rotation.x = 0.42;
        rig.headGroup.rotation.y = 0.38;
        rig.tailPivot.rotation.y = 0.45;
      } else if (pet.state === 'sitting') {
        rig.legs[0].rotation.x = -0.1;
        rig.legs[1].rotation.x = -0.1;
        rig.legs[2].rotation.x = 0.95;
        rig.legs[3].rotation.x = 0.95;
        rig.bodyGroup.position.y = rig.baseBodyY * 0.85;
        rig.bodyGroup.rotation.x = -0.22;
        rig.headGroup.rotation.x = 0.16;
        rig.headGroup.rotation.y = Math.sin(pet.phase * 0.4) * 0.18;
        rig.tailPivot.rotation.y = Math.sin(pet.phase * 1.4) * 0.42;
      } else if (pet.state === 'playing') {
        const bounce = Math.abs(Math.sin(pet.phase));
        rig.legs.forEach((l, idx) => (l.rotation.x = Math.sin(pet.phase + idx) * 0.35));
        rig.bodyGroup.position.y = rig.baseBodyY + bounce * 0.09;
        rig.bodyGroup.rotation.x = Math.sin(pet.phase) * 0.14;
        rig.headGroup.rotation.x = -0.12;
        rig.tailPivot.rotation.y = Math.sin(pet.phase * 2.4) * 0.65;
      } else if (pet.state === 'sniffing') {
        rig.legs.forEach((l) => (l.rotation.x = 0));
        rig.bodyGroup.position.y = rig.baseBodyY;
        rig.bodyGroup.rotation.x = 0.12;
        rig.headGroup.rotation.x = 0.36 + Math.sin(pet.phase * 2.2) * 0.08;
        rig.headGroup.rotation.y = Math.sin(pet.phase) * 0.25;
        rig.tailPivot.rotation.y = Math.sin(pet.phase) * 0.25;
      } else {
        rig.legs.forEach((l) => (l.rotation.x = 0));
        rig.bodyGroup.position.y = rig.baseBodyY;
        rig.bodyGroup.rotation.x = 0;
        rig.headGroup.rotation.x = Math.sin(pet.phase * 0.6) * 0.06;
        rig.headGroup.rotation.y = Math.sin(pet.phase * 0.35) * 0.18;
        rig.tailPivot.rotation.y = Math.sin(pet.phase * 1.1) * 0.32;
      }
    }
  }

  public getSnapshots(): PetSnapshot3D[] {
    return this.pets.map((p) => {
      const ax = Math.sin(p.yaw);
      const az = Math.cos(p.yaw);
      const facing: PetSnapshot3D['facing'] =
        Math.abs(ax) > Math.abs(az) ? (ax >= 0 ? 'right' : 'left') : az >= 0 ? 'down' : 'up';
      return {
        id: p.spec.id,
        name: p.spec.name,
        species: p.spec.species,
        state: p.state,
        x: Number(p.x.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        roomId: inferZone3D(p.x, p.z),
        facing,
      };
    });
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const m = obj.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m?.dispose();
      }
    });
    this.group.parent?.remove(this.group);
  }
}
