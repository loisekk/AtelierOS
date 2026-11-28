import * as THREE from 'three';
import {
  createCharacterRig,
  getCharacterClips,
  type CharacterClipName,
} from '../../furniture/factories/characterRig';

/**
 * Persistent player-controlled CEO physical world entity.
 *
 * Uses the shared articulated CharacterRig ('CEO' tailored suit & terracotta tie)
 * completely independent of AgentController / placedItems so employee counts and
 * NPC desk assignments are never mutated.
 */
export class CEOPlayerEntity {
  public readonly root: THREE.Group;
  private mixer: THREE.AnimationMixer;
  private actions: Record<CharacterClipName, THREE.AnimationAction>;
  private activeClip: CharacterClipName = 'idle_stand';
  private headBone: THREE.Object3D | null = null;
  private chestBone: THREE.Object3D | null = null;
  private firstPersonHidden = false;
  private interactCooldown = 0;

  constructor(scene: THREE.Scene, spawnX = 19.0, spawnY = 0, spawnZ = 2.0, spawnYaw = -Math.PI / 2) {
    this.root = createCharacterRig('#d4622b', 'CEO', 'CEO (You)');
    this.root.name = 'CEOPlayerEntity';
    this.root.userData.isCeoEntity = true;
    // Never pretend to be a draggable furniture item or hireable agent
    delete this.root.userData.isAvatar;

    this.root.position.set(spawnX, spawnY, spawnZ);
    this.root.rotation.y = spawnYaw;

    this.headBone = this.root.getObjectByName('Bone_Head') ?? null;
    this.chestBone = this.root.getObjectByName('Bone_Chest') ?? null;

    this.mixer = new THREE.AnimationMixer(this.root);
    const clips = getCharacterClips();
    this.actions = {} as Record<CharacterClipName, THREE.AnimationAction>;

    (Object.keys(clips) as CharacterClipName[]).forEach((name) => {
      const action = this.mixer.clipAction(clips[name]);
      if (name === 'sit_down' || name === 'stand_up' || name === 'turn' || name === 'interact' || name === 'celebrate') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      this.actions[name] = action;
    });

    this.actions.idle_stand.enabled = true;
    this.actions.idle_stand.play();
    this.mixer.update(0.016);
    scene.add(this.root);
  }

  public setPositionAndYaw(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
  }

  /**
   * Hide ONLY the head/face/glasses/neck bone hierarchy while First-Person Camera B
   * sits inside the eye anchor, restoring it cleanly when returning to Overview Camera A.
   */
  public setFirstPersonMode(active: boolean): void {
    this.firstPersonHidden = active;
    if (this.headBone) {
      this.headBone.visible = !active;
    }
    // Slight chest retraction in FP view prevents looking straight down from clipping suit lapels
    if (this.chestBone) {
      this.chestBone.visible = !active;
    }
  }

  public isHeadVisible(): boolean {
    return this.headBone ? this.headBone.visible : !this.firstPersonHidden;
  }

  public playInteract(): void {
    this.interactCooldown = 0.45;
    this.crossfadeTo('interact', 0.12);
  }

  private crossfadeTo(next: CharacterClipName, fadeSec = 0.16): void {
    if (this.activeClip === next) return;
    const prevAction = this.actions[this.activeClip];
    const nextAction = this.actions[next];
    nextAction.enabled = true;
    nextAction.reset();
    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, fadeSec, false);
    }
    nextAction.play();
    this.activeClip = next;
  }

  public update(dt: number, isMoving: boolean, isSprinting: boolean): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);
    if (this.interactCooldown > 0) {
      this.interactCooldown = Math.max(0, this.interactCooldown - safeDt);
    }
    if (this.interactCooldown <= 0) {
      const targetClip: CharacterClipName = isMoving ? (isSprinting ? 'run' : 'walk') : 'idle_stand';
      this.crossfadeTo(targetClip, 0.14);
    }
    this.mixer.update(safeDt);
  }

  /**
   * Eye anchor world coordinates driven directly by the CEO entity's position
   * (~1.62m architectural human eye height over standing soles).
   */
  public getEyeWorldPosition(target: THREE.Vector3, bobOffset = 0): THREE.Vector3 {
    target.set(
      this.root.position.x,
      this.root.position.y + 1.62 + bobOffset,
      this.root.position.z,
    );
    return target;
  }

  public dispose(scene: THREE.Scene): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    scene.remove(this.root);
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m?.dispose());
      }
    });
  }
}
