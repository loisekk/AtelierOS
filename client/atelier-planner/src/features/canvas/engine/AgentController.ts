import * as THREE from 'three';
import type { AgentStatus, PlacedItemMeta } from '../../ai-agents/types';
import { MEETING_ANCHOR, WORLD } from '../architecture/SpatialConfig';
import { getCharacterClips } from '../../furniture/factories/avatars';
import type { CharacterClipName } from '../../furniture/factories/avatars';
import { findCoordinatePath, WAYPOINTS } from './Navigation';
import { ScreenManager } from './ScreenManager';

const WALK_SPEED = 1.6; // human office pace — no running

interface EngineCallbacksLike {
  onStatsUpdate: (items: PlacedItemMeta[]) => void;
  onSelect: (id: string | null) => void;
}

interface AgentAnimState {
  mixer: THREE.AnimationMixer;
  actions: Record<CharacterClipName, THREE.AnimationAction>;
  current: CharacterClipName;
  pendingAfterOnce: CharacterClipName | null;
  standDelay: number;
  isSeatedPose: boolean;
}

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function rotateYawTowards(current: number, target: number, maxStep: number): number {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxStep) return target;
  return normalizeAngle(current + Math.sign(diff) * maxStep);
}

export class AgentController {
  private scene: THREE.Scene;
  private screenManager: ScreenManager;
  private placedItems: PlacedItemMeta[];
  private meshes: Map<string, THREE.Group>;
  private avatars: Map<string, THREE.Group>;
  private getGroundY?: (x: number, z: number) => number;

  public floorY: number = WORLD.floorY;

  private agentPaths = new Map<string, THREE.Vector3[]>();
  private agentWalkTargets = new Map<string, string>();
  private animStates = new Map<string, AgentAnimState>();

  private meetingBubble!: THREE.Mesh;
  private meetingBubbleLight!: THREE.PointLight;
  private meetingTimer: number | null = null;
  private meetingAgents: string[] = [];

  private _dir = new THREE.Vector3();
  private _worldPos = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    screenManager: ScreenManager,
    placedItems: PlacedItemMeta[],
    meshes: Map<string, THREE.Group>,
    avatars: Map<string, THREE.Group>,
    getGroundY?: (x: number, z: number) => number,
  ) {
    this.scene = scene;
    this.screenManager = screenManager;
    this.placedItems = placedItems;
    this.meshes = meshes;
    this.avatars = avatars;
    this.getGroundY = getGroundY;
    this.setupMeetingBubble();
  }

  private sampleFloorY(x: number, z: number): number {
    return this.getGroundY ? this.getGroundY(x, z) : this.floorY;
  }

  private setupMeetingBubble() {
    const geo = new THREE.SphereGeometry(1.5, 32, 32);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x7c3aed,
      emissive: 0x7c3aed,
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0.22,
      roughness: 0.12,
      depthWrite: false,
    });
    this.meetingBubble = new THREE.Mesh(geo, mat);
    this.meetingBubble.position.copy(MEETING_ANCHOR);
    this.meetingBubble.visible = false;
    this.scene.add(this.meetingBubble);

    this.meetingBubbleLight = new THREE.PointLight(0x7c3aed, 0, 10);
    this.meetingBubbleLight.position.copy(this.meetingBubble.position);
    this.scene.add(this.meetingBubbleLight);
  }

  /**
   * Binds a THREE.AnimationMixer and all locomotion/work/seat clips to an avatar rig.
   */
  public registerAvatar(agentId: string, avatar: THREE.Group, startSeated = true) {
    const existing = this.animStates.get(agentId);
    if (existing) {
      existing.mixer.stopAllAction();
      existing.mixer.uncacheRoot(avatar);
    }

    const mixer = new THREE.AnimationMixer(avatar);
    const clips = getCharacterClips();
    const actions = {} as Record<CharacterClipName, THREE.AnimationAction>;

    (Object.keys(clips) as CharacterClipName[]).forEach(name => {
      const action = mixer.clipAction(clips[name]);
      if (name === 'sit_down' || name === 'stand_up' || name === 'interact') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions[name] = action;
    });

    const initialClip: CharacterClipName = startSeated ? 'seated_idle' : 'idle_stand';
    const initialAction = actions[initialClip];
    initialAction.reset().setEffectiveWeight(1).play();
    mixer.update(0.016);
    avatar.userData.activeClip = initialClip;

    const state: AgentAnimState = {
      mixer,
      actions,
      current: initialClip,
      pendingAfterOnce: null,
      standDelay: 0,
      isSeatedPose: startSeated,
    };

    mixer.addEventListener('finished', (event: { action: THREE.AnimationAction }) => {
      const st = this.animStates.get(agentId);
      if (!st || st.actions[st.current] !== event.action) return;
      if (st.pendingAfterOnce) {
        const next = st.pendingAfterOnce;
        st.pendingAfterOnce = null;
        this.transitionClip(agentId, next, 0.2);
      }
    });

    this.animStates.set(agentId, state);
  }

  private transitionClip(
    agentId: string,
    next: CharacterClipName,
    fadeSeconds = 0.22,
    pendingAfterOnce: CharacterClipName | null = null,
  ) {
    const st = this.animStates.get(agentId);
    if (!st) return;

    if (st.current === next && pendingAfterOnce === st.pendingAfterOnce) return;

    const prevAction = st.actions[st.current];
    const nextAction = st.actions[next];
    if (!nextAction) return;

    nextAction.enabled = true;
    nextAction.reset();
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);
    nextAction.play();

    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, fadeSeconds, true);
    }

    st.current = next;
    st.pendingAfterOnce = pendingAfterOnce;
    st.isSeatedPose = next === 'seated_idle' || next === 'seated_work' || next === 'sit_down';
    const av = this.avatars.get(agentId);
    if (av) av.userData.activeClip = next;
  }

  public startMeeting(agentIds: string[]) {
    if (agentIds.length === 0) return;
    this.meetingAgents = agentIds;
    this.meetingBubble.visible = true;
    this.meetingBubbleLight.intensity = 3;
    agentIds.forEach(id => this.walkAgentTo(id, 'meeting_table'));
  }

  /**
   * Spawns the standing employee at the Reception threshold and guides them via
   * unobstructed corridor waypoints to their assigned desk.
   */
  public arriveAgentFromReception(agentId: string, targetPos?: THREE.Vector3, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar) return;

    if (avatar.parent !== this.scene) this.scene.attach(avatar);

    const gate = WAYPOINTS.reception_gate || new THREE.Vector3(19.6, this.floorY, 1.8);
    const fy = this.sampleFloorY(gate.x, gate.z);
    avatar.position.set(gate.x, fy, gate.z);
    avatar.rotation.y = -Math.PI / 2;

    const deskPos = targetPos || new THREE.Vector3(item.position.x, this.floorY, item.position.z);
    const path = findCoordinatePath(gate, deskPos);

    if (path.length > 0) {
      this.agentPaths.set(agentId, path);
      this.agentWalkTargets.set(agentId, 'desk');
      const st = this.animStates.get(agentId);
      if (st) st.standDelay = 0;
      this.transitionClip(agentId, 'walk', 0.12);
      this.updateAgentStatus(agentId, 'walking', callbacks);
    } else {
      this.returnAgentToDesk(agentId, callbacks);
    }
  }

  private beginStandingWalk(agentId: string, avatar: THREE.Group, path: THREE.Vector3[], targetKey: string, callbacks?: EngineCallbacksLike) {
    const wasSeated = avatar.parent !== this.scene;
    if (wasSeated) {
      avatar.getWorldPosition(this._worldPos);
      this.scene.attach(avatar);
      avatar.position.set(this._worldPos.x, this.sampleFloorY(this._worldPos.x, this._worldPos.z), this._worldPos.z);
    }

    this.agentPaths.set(agentId, path);
    this.agentWalkTargets.set(agentId, targetKey);

    const st = this.animStates.get(agentId);
    if (st && wasSeated) {
      st.standDelay = 0.34;
      this.transitionClip(agentId, 'stand_up', 0.14, 'walk');
    } else {
      if (st) st.standDelay = 0;
      this.transitionClip(agentId, 'walk', 0.18);
    }

    this.updateAgentStatus(agentId, 'walking', callbacks);
  }

  public walkAgentBackToDesk(agentId: string, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar) return;

    const deskPos = new THREE.Vector3(item.position.x, this.floorY, item.position.z);
    const currPos = new THREE.Vector3();
    avatar.getWorldPosition(currPos);

    if (Math.hypot(currPos.x - deskPos.x, currPos.z - deskPos.z) < 0.6) {
      this.returnAgentToDesk(agentId, callbacks);
      return;
    }

    const path = findCoordinatePath(currPos, deskPos);
    if (path.length > 0) {
      this.beginStandingWalk(agentId, avatar, path, 'desk', callbacks);
    } else {
      this.returnAgentToDesk(agentId, callbacks);
    }
  }

  public walkAgentTo(agentId: string, destinationKey: string, callbacks?: EngineCallbacksLike) {
    if (destinationKey === 'desk') {
      this.walkAgentBackToDesk(agentId, callbacks);
      return;
    }

    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar) return;

    const currPos = new THREE.Vector3();
    avatar.getWorldPosition(currPos);

    const destWP = WAYPOINTS[destinationKey];
    const path = destWP ? findCoordinatePath(currPos, destWP) : [];

    if (path.length > 0) {
      this.beginStandingWalk(agentId, avatar, path, destinationKey, callbacks);
    }
  }

  public returnAgentToDesk(agentId: string, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar) return;

    const deskMesh = this.meshes.get(item.id);
    if (deskMesh) {
      deskMesh.attach(avatar);
      avatar.position.set(0, 0, 0);   // Bone_Root sole grounded directly at chair floor
      avatar.rotation.y = Math.PI;    // +Z faces -Z (monitors/desk)
    }

    this.agentPaths.delete(agentId);
    this.agentWalkTargets.delete(agentId);

    const prevStatus = item.status;
    this.updateAgentStatus(agentId, prevStatus === 'working' ? 'working' : 'idle', callbacks);
    const nextClip: CharacterClipName = prevStatus === 'working' ? 'seated_work' : 'seated_idle';
    this.transitionClip(agentId, 'sit_down', 0.16, nextClip);
  }

  public getAgentPositions() {
    const p = new THREE.Vector3();
    return this.placedItems
      .filter(i => i.role)
      .flatMap(i => {
        const avatar = this.avatars.get(i.id);
        if (!avatar) return [];
        avatar.getWorldPosition(p);
        return [{
          id: i.id,
          name: i.config?.name || i.name,
          role: i.role,
          status: i.status,
          x: p.x,
          z: p.z,
          seated: avatar.parent !== this.scene,
        }];
      });
  }

  public updateAgentStatus(id: string, status: AgentStatus, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === id);
    if (!item) return;

    item.status = status;
    if (status === 'on_leave') {
      this.agentPaths.delete(id);
      this.agentWalkTargets.delete(id);
      this.meetingAgents = this.meetingAgents.filter(m => m !== id);
    }

    const mesh = this.meshes.get(id);
    if (mesh) {
      this.screenManager.updateAgentScreenStatus(mesh, status);
    }

    const avatar = this.avatars.get(id);
    if (avatar) {
      avatar.visible = status !== 'on_leave';
      const seated = avatar.parent !== this.scene;
      if (status !== 'on_leave' && this.animStates.has(id)) {
        this.syncClipForStatus(id, status, seated);
      }
    }

    if (callbacks?.onStatsUpdate) callbacks.onStatsUpdate(this.placedItems);
  }

  private syncClipForStatus(id: string, status: AgentStatus, seated: boolean) {
    const st = this.animStates.get(id);
    if (!st) return;

    if (status === 'walking' && !seated) {
      if (st.current !== 'walk' && st.current !== 'stand_up') {
        this.transitionClip(id, 'walk', 0.18);
      }
      return;
    }

    if (seated) {
      if (status === 'working') {
        if (st.current === 'sit_down') {
          st.pendingAfterOnce = 'seated_work';
        } else {
          this.transitionClip(id, 'seated_work', 0.22);
        }
      } else if (status === 'celebrate') {
        this.transitionClip(id, 'celebrate', 0.2);
      } else {
        if (st.current === 'sit_down') {
          st.pendingAfterOnce = 'seated_idle';
        } else {
          this.transitionClip(id, 'seated_idle', 0.24);
        }
      }
      return;
    }

    // Standing free on floor
    if (status === 'celebrate') {
      this.transitionClip(id, 'celebrate', 0.18);
    } else if (status === 'error') {
      this.transitionClip(id, 'thinking', 0.22);
    } else if (status === 'waiting') {
      this.transitionClip(id, 'idle_stand', 0.22);
    } else {
      this.transitionClip(id, 'idle_stand', 0.22);
    }
  }

  public cleanupRemovedAgent(id: string): void {
    this.agentPaths.delete(id);
    this.agentWalkTargets.delete(id);
    this.meetingAgents = this.meetingAgents.filter(m => m !== id);

    const st = this.animStates.get(id);
    const avatar = this.avatars.get(id);
    if (st) {
      st.mixer.stopAllAction();
      if (avatar) st.mixer.uncacheRoot(avatar);
      this.animStates.delete(id);
    }
  }

  public clearAll(): void {
    this.agentPaths.clear();
    this.agentWalkTargets.clear();
    this.meetingAgents = [];
    this.animStates.forEach((st, id) => {
      st.mixer.stopAllAction();
      const avatar = this.avatars.get(id);
      if (avatar) st.mixer.uncacheRoot(avatar);
    });
    this.animStates.clear();
  }

  public update(dt: number, t: number, callbacks: EngineCallbacksLike) {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.10);
    const fyBase = this.floorY;

    if (this.meetingBubble.visible) {
      this.meetingBubble.rotation.y += safeDt * 0.6;
      this.meetingBubble.position.y = MEETING_ANCHOR.y + fyBase + Math.sin(t * 2) * 0.2;
    }

    if (this.meetingTimer !== null) {
      this.meetingTimer -= safeDt;
      if (this.meetingTimer <= 0) {
        this.meetingTimer = null;
        this.meetingBubble.visible = false;
        this.meetingBubbleLight.intensity = 0;
        this.meetingAgents.forEach(id => this.walkAgentBackToDesk(id, callbacks));
        this.meetingAgents = [];
      }
    }

    this.placedItems.forEach(item => {
      if (!item.role) return;
      const avatar = this.avatars.get(item.id);
      if (!avatar || item.status === 'on_leave') return;

      const st = this.animStates.get(item.id);
      const seated = avatar.parent !== this.scene;

      if (!seated) {
        if (st && st.standDelay > 0) {
          st.standDelay = Math.max(0, st.standDelay - safeDt);
        } else {
          const path = this.agentPaths.get(item.id);
          if (path && path.length > 0) {
            const target = path[0];
            const pos = avatar.position;
            const dir = this._dir.set(target.x - pos.x, 0, target.z - pos.z);
            const dist = dir.length();

            if (dist < 0.42) {
              path.shift();
              if (path.length === 0) {
                this.agentPaths.delete(item.id);
                const targetKey = this.agentWalkTargets.get(item.id);
                this.agentWalkTargets.delete(item.id);

                if (targetKey === 'desk') {
                  this.returnAgentToDesk(item.id, callbacks);
                } else if (targetKey === 'meeting_table') {
                  this.updateAgentStatus(item.id, 'waiting', callbacks);
                  avatar.rotation.y = Math.atan2(
                    MEETING_ANCHOR.x - avatar.position.x,
                    MEETING_ANCHOR.z - avatar.position.z,
                  );

                  const allArrived = this.meetingAgents.every(id => {
                    const agentItem = this.placedItems.find(i => i.id === id);
                    return agentItem && (agentItem.status === 'waiting' || agentItem.status === 'idle');
                  });
                  if (allArrived && this.meetingTimer === null && this.meetingAgents.length > 0) {
                    this.meetingTimer = 6.0;
                  }
                } else {
                  this.updateAgentStatus(item.id, 'idle', callbacks);
                }
              }
            } else {
              dir.normalize();
              const step = Math.min(dist, WALK_SPEED * safeDt);
              avatar.position.x += dir.x * step;
              avatar.position.z += dir.z * step;
              const desiredYaw = Math.atan2(dir.x, dir.z);
              avatar.rotation.y = rotateYawTowards(avatar.rotation.y, desiredYaw, safeDt * 8.5);
              if (st && st.current !== 'walk' && st.current !== 'stand_up') {
                this.transitionClip(item.id, 'walk', 0.16);
              }
            }
          }
        }

        // Anchor Bone_Root flush on real floor / raised dais height at current XZ (no floating offsets)
        if (avatar.parent === this.scene) {
          avatar.position.y = this.sampleFloorY(avatar.position.x, avatar.position.z);
        }
      }

      // Advance skeletal AnimationMixer every frame after state updates
      if (st) {
        st.mixer.update(safeDt);
      }
    });
  }
}
