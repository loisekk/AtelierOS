import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { AUTHORITATIVE_DOORS, doorRegistry, isPhysical3DDoor } from '../../simulation/doorGraph';
import { unifiedNav3D } from '../../simulation/unifiedNav';
import { WORLD } from '../architecture/SpatialConfig';
import type { DoorMeshManager } from '../architecture/BuildingDoorCarver';
import type { PlacedItemMeta } from '../../ai-agents/types';
import type { CeoExplorerSnapshot } from '../../simulation/ceoSync';
import { buildCeoSnapshot } from '../../simulation/ceoSync';
import type { CEOPlayerEntity } from './CEOPlayerEntity';
import type { OfficePets3D } from '../simulation/OfficePets3D';

export interface CeoControllerDeps {
  domElement: HTMLElement;
  entity: CEOPlayerEntity;
  getFloorYAt: (x: number, z: number) => number;
  getDoorManager: () => DoorMeshManager | null;
  getAvatars: () => Map<string, THREE.Group>;
  getPlacedMeshes: () => Map<string, THREE.Group>;
  getPlacedItems: () => PlacedItemMeta[];
  getOfficePets: () => OfficePets3D | null;
  onToggleDoor: (doorId: string) => boolean;
  onSelectEntity: (id: string | null) => void;
  onInteractionNotice?: (message: string) => void;
  onRequestExit?: () => void;
}

export interface InteractTarget {
  kind: 'door' | 'agent' | 'pet' | 'screen' | 'stairs';
  id: string;
  label: string;
}

const CAPSULE_RADIUS = 0.28;
const WALK_SPEED = 3.55;
const SPRINT_SPEED = 5.95;
const VELOCITY_DAMP = 14.0;
const PITCH_LIMIT = Math.PI * 0.44;

const EXTERIOR_PLANTER_BOXES: readonly (readonly [number, number, number, number])[] = [
  [25.8, -5.6, 4.75, 2.55],
  [30.2, 5.8, 4.75, 2.55],
  [-25.6, -12.6, 3.95, 2.55],
  [-25.6, 12.6, 3.95, 2.55],
  [12.0, -20.2, 6.75, 2.45],
  [-12.0, 20.2, 6.75, 2.45],
];

const RING_SAMPLES: readonly [number, number][] = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.707, 0.707],
  [-0.707, 0.707],
  [0.707, -0.707],
  [-0.707, -0.707],
];

/**
 * First-Person Exploration Controller for AtelierOS CEO View (Camera B).
 *
 * Uses Three.js `PointerLockControls` on a dedicated `THREE.PerspectiveCamera`
 * anchored to the physical `CEOPlayerEntity`, with capsule sliding collision
 * against walls, closed doors, fixed glass windows, furniture, perimeter drops,
 * and exterior pond/landscaping, plus drag-look fallback when unlocked.
 */
export class CEOFirstPersonController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: PointerLockControls;

  private deps: CeoControllerDeps;
  private enabled = false;
  private keys = new Set<string>();
  private dragLooking = false;
  private dragMoved = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private velX = 0;
  private velZ = 0;
  private walkBobPhase = 0;
  private interactionCount = 0;
  private activeTarget: InteractTarget | null = null;
  private lastForwardDir = new THREE.Vector3(-1, 0, 0);

  private raycaster = new THREE.Raycaster();
  private tmpEye = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private tmpForward = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private tmpWorldPos = new THREE.Vector3();

  constructor(aspect: number, deps: CeoControllerDeps) {
    this.deps = deps;
    this.camera = new THREE.PerspectiveCamera(68, Math.max(0.2, aspect), 0.12, 1600);
    this.camera.rotation.order = 'YXZ';

    this.controls = new PointerLockControls(this.camera, deps.domElement);
    this.controls.minPolarAngle = Math.PI * 0.5 - PITCH_LIMIT;
    this.controls.maxPolarAngle = Math.PI * 0.5 + PITCH_LIMIT;
    this.controls.pointerSpeed = 0.9;

    // Initial spawn look direction: level horizon aimed across Receptionist Robin, AtelierOS sign, and SE Hallway
    this.setLookAngles(-Math.PI * 0.68, 0);
    this.syncCameraToEntity(0);
    this.attachEvents();
  }

  private onKeyDownBound = (e: KeyboardEvent) => {
    if (!this.enabled) return;
    if (this.isTextInputFocused()) return;

    if (e.code === 'Escape') {
      e.preventDefault();
      this.deps.onRequestExit?.();
      return;
    }

    if (e.code === 'KeyE') {
      if (!e.repeat) {
        e.preventDefault();
        this.interact();
      }
      return;
    }

    if (
      e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD' ||
      e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight' ||
      e.code === 'ShiftLeft' || e.code === 'ShiftRight'
    ) {
      this.keys.add(e.code);
    }
  };

  private onKeyUpBound = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onBlurBound = () => {
    this.keys.clear();
    this.dragLooking = false;
  };

  private onPointerDownBound = (e: PointerEvent) => {
    if (!this.enabled || e.button !== 0) return;
    if (this.controls.isLocked) return;
    this.dragLooking = true;
    this.dragMoved = false;
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;
  };

  private onPointerMoveBound = (e: PointerEvent) => {
    if (!this.enabled || this.controls.isLocked || !this.dragLooking) return;
    const dx = e.clientX - this.lastDragX;
    const dy = e.clientY - this.lastDragY;
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;
    if (dx * dx + dy * dy > 2) this.dragMoved = true;
    this.rotateLookBy(-dx * 0.0032, -dy * 0.0028);
  };

  private onPointerUpBound = (e: PointerEvent) => {
    if (!this.enabled || e.button !== 0) return;
    const wasClick = this.dragLooking && !this.dragMoved && !this.controls.isLocked;
    this.dragLooking = false;
    this.dragMoved = false;
    if (wasClick) {
      this.tryRequestPointerLock();
    }
  };

  private attachEvents(): void {
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    this.deps.domElement.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
  }

  private isTextInputFocused(): boolean {
    const tag = (document.activeElement as HTMLElement | null)?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  public tryRequestPointerLock(): void {
    try {
      const maybePromise = this.deps.domElement.requestPointerLock?.() as unknown;
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        (maybePromise as Promise<void>).catch(() => {});
      }
    } catch {
      // Headless / sandboxed embeds without Pointer Lock seamlessly use drag-look
    }
  }

  public unlock(): void {
    this.keys.clear();
    this.dragLooking = false;
    try {
      if (document.pointerLockElement && this.controls.isLocked) {
        this.controls.unlock();
      }
    } catch {
      // Ignore if already unlocked
    }
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    this.keys.clear();
    this.dragLooking = false;
    this.velX = 0;
    this.velZ = 0;
    this.deps.entity.setFirstPersonMode(next);
    if (next) {
      this.syncCameraToEntity(0);
    } else {
      this.unlock();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public resize(aspect: number): void {
    if (aspect <= 0) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Align camera look direction toward `rigYaw` (CharacterRig convention: 0 = +Z, +PI/2 = +X)
   * and elevation `pitch` in [-PITCH_LIMIT, PITCH_LIMIT].
   */
  public setLookAngles(rigYaw: number, pitch = 0): void {
    const clampedPitch = THREE.MathUtils.clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT);
    const dirX = Math.sin(rigYaw);
    const dirZ = Math.cos(rigYaw);
    // PerspectiveCamera native forward is (0, 0, -1), so camYaw = atan2(-dirX, -dirZ)
    const camYaw = Math.atan2(-dirX, -dirZ);
    this.camera.rotation.set(clampedPitch, camYaw, 0, 'YXZ');
  }

  public rotateLookBy(deltaYaw: number, deltaPitch: number): void {
    const nextYaw = this.camera.rotation.y + deltaYaw;
    const nextPitch = THREE.MathUtils.clamp(this.camera.rotation.x + deltaPitch, -PITCH_LIMIT, PITCH_LIMIT);
    this.camera.rotation.set(nextPitch, nextYaw, 0, 'YXZ');
  }

  public teleportTo(x: number, z: number, rigYaw?: number, pitch?: number): boolean {
    const targetY = this.deps.getFloorYAt(x, z);
    if (!this.canOccupy(x, z, targetY)) return false;
    const yaw = rigYaw ?? this.getCharacterYaw();
    this.deps.entity.setPositionAndYaw(x, targetY, z, yaw);
    if (rigYaw !== undefined || pitch !== undefined) {
      this.setLookAngles(yaw, pitch ?? this.camera.rotation.x);
    }
    this.syncCameraToEntity(0);
    return true;
  }

  public getCharacterYaw(): number {
    this.controls.getDirection(this.tmpDir);
    if (Math.hypot(this.tmpDir.x, this.tmpDir.z) > 1e-4) {
      this.lastForwardDir.set(this.tmpDir.x, 0, this.tmpDir.z).normalize();
    }
    return Math.atan2(this.lastForwardDir.x, this.lastForwardDir.z);
  }

  private isExteriorPointWalkable(x: number, z: number): boolean {
    if (x < -52 || x > 52 || z < -40 || z > 40) return false;

    // Prevent walking through solid lower building plinth walls from outside ground level
    if (x >= -23.7 && x <= 22.25 && z >= -17.75 && z <= 17.75) return false;

    // Prevent walking underneath the structural upper stair/terrace piers at ground level
    if (x >= 22.2 && x <= 24.48 && z >= -2.35 && z <= 9.85) return false;
    if (x >= 24.48 && x <= 26.85 && z >= 2.2 && z <= 9.85) return false;

    // Koi Pond water shoreline ellipse around (31, -12.8)
    const pondNormSq = ((x - 31) / 5.5) ** 2 + ((z + 12.8) / 7.2) ** 2;
    if (pondNormSq <= 1.0) return false;

    // Raised soil flowerbed planters
    for (const [bx, bz, bw, bd] of EXTERIOR_PLANTER_BOXES) {
      if (Math.abs(x - bx) <= bw * 0.5 && Math.abs(z - bz) <= bd * 0.5) return false;
    }

    // West Welcome Kiosk counter & posts
    if (x >= -32.6 && x <= -29.8 && z >= -3.8 && z <= -1.2) return false;

    return true;
  }

  private isSingleSampleClear(px: number, pz: number, refY: number, prevY: number): boolean {
    const floorY = WORLD.floorY;

    // 1. Compact Switchback East Entrance Terrace surface & balustrade collision check
    const inPorticoDeck = px >= 22.10 && px <= 24.40 && Math.abs(pz) <= 2.10;
    const inUpperFlight = px >= 22.30 && px <= 24.34 && pz > 2.05 && pz <= 7.60;
    const inMidTerrace = px >= 22.30 && px <= 26.70 && pz > 7.60 && pz <= 9.60;
    const inLowerFlight = px >= 24.64 && px <= 26.70 && pz >= -1.95 && pz <= 7.60;
    if (inPorticoDeck || inUpperFlight || inMidTerrace || inLowerFlight) {
      const stairY = this.deps.getFloorYAt(px, pz);
      if (Math.max(refY, prevY) >= stairY - 0.65 && Math.abs(stairY - prevY) <= 0.88) {
        return true;
      }
    }

    // Divider balustrade between Upper Deck/Flight & Lower Flight
    if (px > 24.34 && px < 24.64 && pz >= -2.25 && pz <= 7.60) return false;
    if (px > 26.70 && px <= 26.90 && pz >= -1.85 && pz <= 9.85 && refY > 0.35) return false;

    // 2. Interior upper building slab (floorY + Brain dais)
    if (refY >= floorY - 0.55) {
      // Never step off elevated roof/terrace perimeter EXCEPT through East Reception center portico -> stairs!
      const inBuildingDeck = px >= -23.0 && px <= 22.25 && pz >= -17.3 && pz <= 17.3;
      const inPorticoThroat = px > 21.8 && px <= 22.5 && Math.abs(pz) <= 1.98;
      if (!inBuildingDeck && !inPorticoThroat) return false;

      // Prevent stepping off the un-railed Reception side apron flanks (X > 20.8 outside portico throat)
      if (px > 21.55 && Math.abs(pz) > 2.02) return false;

      // Check shared wall bitmap, closed doors, fixed glass windows, and furniture footprints
      if (!unifiedNav3D.isPointWalkable(px, pz, { pad: 0.03 })) return false;

      // Circular glow pedestal collision at Brain Core center
      if (Math.hypot(px + 11.1, pz + 0.3) < 1.35) return false;

      return true;
    }

    // 3. Exterior campus meadow / courtyard / plaza at GROUND_Y
    return this.isExteriorPointWalkable(px, pz);
  }

  public canOccupy(x: number, z: number, currentY?: number, prevY?: number): boolean {
    const sampleY = currentY ?? this.deps.getFloorYAt(x, z);
    const refPrev = prevY ?? sampleY;
    for (const [rx, rz] of RING_SAMPLES) {
      const px = x + rx * CAPSULE_RADIUS;
      const pz = z + rz * CAPSULE_RADIUS;
      if (!this.isSingleSampleClear(px, pz, sampleY, refPrev)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Apply a delta displacement `(dx, dz)` using sub-stepped capsule sliding collision.
   */
  public applyDisplacement(dxTotal: number, dzTotal: number): { moved: boolean; blocked: boolean } {
    const dist = Math.hypot(dxTotal, dzTotal);
    if (dist < 1e-6) return { moved: false, blocked: false };

    const steps = Math.max(1, Math.ceil(dist / 0.08));
    const stepX = dxTotal / steps;
    const stepZ = dzTotal / steps;

    let x = this.deps.entity.root.position.x;
    let z = this.deps.entity.root.position.z;
    let y = this.deps.entity.root.position.y;
    let movedAny = false;
    let hitWall = false;

    for (let s = 0; s < steps; s++) {
      const nx = x + stepX;
      const nz = z + stepZ;
      const nextYBoth = this.deps.getFloorYAt(nx, nz);

      if (Math.abs(nextYBoth - y) <= 0.85 && this.canOccupy(nx, nz, nextYBoth, y)) {
        x = nx;
        z = nz;
        y = nextYBoth;
        movedAny = true;
        continue;
      }

      // Slide independently along X and Z axes
      hitWall = true;
      let slidX = false;
      const nextYX = this.deps.getFloorYAt(nx, z);
      if (Math.abs(stepX) > 1e-6 && Math.abs(nextYX - y) <= 0.85 && this.canOccupy(nx, z, nextYX, y)) {
        x = nx;
        y = nextYX;
        movedAny = true;
        slidX = true;
      }
      const nextYZ = this.deps.getFloorYAt(x, nz);
      if (Math.abs(stepZ) > 1e-6 && Math.abs(nextYZ - y) <= 0.85 && this.canOccupy(x, nz, nextYZ, y)) {
        z = nz;
        y = nextYZ;
        movedAny = true;
      } else if (!slidX) {
        break;
      }
    }

    const yaw = this.getCharacterYaw();
    this.deps.entity.setPositionAndYaw(x, y, z, yaw);
    return { moved: movedAny, blocked: hitWall };
  }

  private isOccludedByWall(targetX: number, targetZ: number): boolean {
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    const dx = targetX - camX;
    const dz = targetZ - camZ;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.45) return false;
    const nx = dx / dist;
    const nz = dz / dist;
    const maxMarch = dist - 0.65;
    for (let t = 0.25; t < maxMarch; t += 0.20) {
      if (unifiedNav3D.isWallNear(camX + nx * t, camZ + nz * t, 0.01)) {
        return true;
      }
    }
    return false;
  }

  private findBestInteractable(): InteractTarget | null {
    this.controls.getDirection(this.tmpDir);
    this.tmpDir.normalize();
    this.raycaster.set(this.camera.position, this.tmpDir);
    this.raycaster.far = 3.2;

    const px = this.deps.entity.root.position.x;
    const pz = this.deps.entity.root.position.z;

    // 1. Direct raycast on doors (wall-occluded so walls block doors behind them)
    const doorMgr = this.deps.getDoorManager();
    if (doorMgr) {
      const hits = this.raycaster.intersectObjects(doorMgr.getInteractiveMeshes(), false);
      for (const hit of hits) {
        const doorId = hit.object.userData.doorId as string | undefined;
        const spec = doorId ? AUTHORITATIVE_DOORS.find((d) => d.id === doorId) : undefined;
        if (doorId && spec && isPhysical3DDoor(spec) && !this.isOccludedByWall(hit.point.x, hit.point.z)) {
          const isOpen = doorRegistry.isOpen(doorId);
          return {
            kind: 'door',
            id: doorId,
            label: `${isOpen ? 'Close' : 'Open'} ${spec.label}`,
          };
        }
      }
    }

    // 2. Proximity-hybrid doorway check (line-of-sight verified across walls)
    let bestDoor: InteractTarget | null = null;
    let bestDoorDist = 2.25;
    for (const d of AUTHORITATIVE_DOORS) {
      if (!isPhysical3DDoor(d)) continue;
      const dx = d.pos3D.x - px;
      const dz = d.pos3D.z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist <= bestDoorDist && dist > 1e-4) {
        const dot = (dx * this.tmpDir.x + dz * this.tmpDir.z) / dist;
        if (dot > 0.45 && !this.isOccludedByWall(d.pos3D.x, d.pos3D.z)) {
          bestDoorDist = dist;
          const isOpen = doorRegistry.isOpen(d.id);
          bestDoor = {
            kind: 'door',
            id: d.id,
            label: `${isOpen ? 'Close' : 'Open'} ${d.label}`,
          };
        }
      }
    }
    if (bestDoor) return bestDoor;

    // 3. Office Pets raycast / close proximity
    const pets = this.deps.getOfficePets();
    if (pets) {
      const petMeshes = pets.getInteractiveMeshes?.() ?? [];
      if (petMeshes.length > 0) {
        const pHits = this.raycaster.intersectObjects(petMeshes, true);
        if (pHits.length > 0 && !this.isOccludedByWall(pHits[0].point.x, pHits[0].point.z)) {
          let cur: THREE.Object3D | null = pHits[0].object;
          while (cur) {
            if (cur.userData.petId) {
              return {
                kind: 'pet',
                id: cur.userData.petId as string,
                label: `Interact with ${cur.userData.petName ?? 'Office Pet'}`,
              };
            }
            cur = cur.parent;
          }
        }
      }
    }

    // 4. Employees / avatars raycast
    const avatarObjs = Array.from(this.deps.getAvatars().values());
    if (avatarObjs.length > 0) {
      const aHits = this.raycaster.intersectObjects(avatarObjs, true);
      if (aHits.length > 0 && !this.isOccludedByWall(aHits[0].point.x, aHits[0].point.z)) {
        let cur: THREE.Object3D | null = aHits[0].object;
        while (cur) {
          const placedId = cur.userData.placedId as string | undefined;
          if (placedId) {
            const item = this.deps.getPlacedItems().find((i) => i.id === placedId);
            if (item) {
              return {
                kind: 'agent',
                id: placedId,
                label: `Inspect ${item.config?.name || item.name}${item.role ? ` (${item.role})` : ''}`,
              };
            }
          }
          cur = cur.parent;
        }
      }
    }

    // 5. Wall Screens & Command Consoles raycast
    const items = this.deps.getPlacedItems();
    const placedMeshes = this.deps.getPlacedMeshes();
    const screenObjs: THREE.Object3D[] = [];
    for (const item of items) {
      if (item.type === 'wall_screen' || item.type === 'projector_screen' || item.type === 'command_console') {
        const grp = placedMeshes.get(item.id);
        if (grp) screenObjs.push(grp);
      }
    }
    if (screenObjs.length > 0) {
      const sHits = this.raycaster.intersectObjects(screenObjs, true);
      if (sHits.length > 0 && !this.isOccludedByWall(sHits[0].point.x, sHits[0].point.z)) {
        let cur: THREE.Object3D | null = sHits[0].object;
        while (cur) {
          const placedId = cur.userData.placedId as string | undefined;
          if (placedId) {
            const item = items.find((i) => i.id === placedId);
            if (item) {
              return {
                kind: 'screen',
                id: placedId,
                label: `Inspect ${item.name}`,
              };
            }
          }
          cur = cur.parent;
        }
      }
    }

    // Check proximity to Reception entrance terrace stairs hint
    if (px >= 20.5 && px <= 22.8 && Math.abs(pz) <= 2.2) {
      return {
        kind: 'stairs',
        id: 'reception_stairs',
        label: 'Walk East onto Entrance Terrace to Outdoor Campus',
      };
    }

    void this.tmpWorldPos;
    return null;
  }

  public interact(): InteractTarget | null {
    const target = this.findBestInteractable();
    this.activeTarget = target;
    if (!target || target.kind === 'stairs') return target;

    this.interactionCount += 1;
    this.deps.entity.playInteract();

    if (target.kind === 'door') {
      const nextOpen = this.deps.onToggleDoor(target.id);
      const spec = AUTHORITATIVE_DOORS.find((d) => d.id === target.id);
      this.deps.onInteractionNotice?.(`${spec?.label ?? target.id}: ${nextOpen ? 'Opened' : 'Closed'}`);
      return target;
    }

    if (target.kind === 'pet') {
      this.deps.getOfficePets()?.interact(target.id);
      this.deps.onInteractionNotice?.(target.label);
      return target;
    }

    if (target.kind === 'agent' || target.kind === 'screen') {
      this.deps.onSelectEntity(target.id);
      this.deps.onInteractionNotice?.(target.label);
      return target;
    }

    return null;
  }

  private syncCameraToEntity(bobY: number): void {
    this.deps.entity.getEyeWorldPosition(this.tmpEye, bobY);
    this.camera.position.copy(this.tmpEye);
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);
    if (!this.enabled) {
      this.deps.entity.update(safeDt, false, false);
      return;
    }

    const forwardInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafeInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);

    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const maxSpeed = sprinting ? SPRINT_SPEED : WALK_SPEED;

    this.controls.getDirection(this.tmpDir);
    this.tmpForward.set(this.tmpDir.x, 0, this.tmpDir.z);
    if (this.tmpForward.lengthSq() > 1e-6) {
      this.tmpForward.normalize();
      this.lastForwardDir.copy(this.tmpForward);
    } else {
      this.tmpForward.copy(this.lastForwardDir);
    }
    this.tmpRight.crossVectors(this.tmpForward, this.tmpUp).normalize();

    let wishX = this.tmpForward.x * forwardInput + this.tmpRight.x * strafeInput;
    let wishZ = this.tmpForward.z * forwardInput + this.tmpRight.z * strafeInput;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1e-4) {
      wishX = (wishX / wishLen) * maxSpeed;
      wishZ = (wishZ / wishLen) * maxSpeed;
    }

    const blend = 1 - Math.exp(-VELOCITY_DAMP * safeDt);
    this.velX += (wishX - this.velX) * blend;
    this.velZ += (wishZ - this.velZ) * blend;

    const speed = Math.hypot(this.velX, this.velZ);
    if (speed > 0.03) {
      this.applyDisplacement(this.velX * safeDt, this.velZ * safeDt);
      this.walkBobPhase += safeDt * (sprinting ? 11.5 : 8.2);
    } else {
      this.velX = 0;
      this.velZ = 0;
      const yaw = this.getCharacterYaw();
      const pos = this.deps.entity.root.position;
      this.deps.entity.setPositionAndYaw(pos.x, this.deps.getFloorYAt(pos.x, pos.z), pos.z, yaw);
    }

    const isMoving = speed > 0.15;
    const bobOffset = isMoving ? Math.sin(this.walkBobPhase) * (sprinting ? 0.038 : 0.024) : 0;
    this.deps.entity.update(safeDt, isMoving, sprinting);
    this.syncCameraToEntity(bobOffset);

    this.activeTarget = this.findBestInteractable();
  }

  public getSnapshot(): CeoExplorerSnapshot {
    const pos = this.deps.entity.root.position;
    const isMoving = Math.hypot(this.velX, this.velZ) > 0.15;
    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const target = this.enabled ? this.activeTarget : null;
    const prefix = target?.kind === 'door' || target?.kind === 'agent' || target?.kind === 'pet' || target?.kind === 'screen' ? '[E] ' : '';
    return buildCeoSnapshot({
      x: pos.x,
      y: pos.y,
      z: pos.z,
      yaw: this.getCharacterYaw(),
      pitch: this.camera.rotation.x,
      isFirstPerson: this.enabled,
      isSprinting: sprinting,
      isMoving,
      pointerLocked: this.controls.isLocked,
      promptText: target ? `${prefix}${target.label}` : null,
      promptKind: target?.kind ?? null,
      interactionCount: this.interactionCount,
    });
  }

  public dispose(): void {
    this.unlock();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.deps.domElement.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    this.controls.dispose();
  }
}
