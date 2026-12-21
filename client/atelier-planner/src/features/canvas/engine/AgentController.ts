import * as THREE from 'three';
import { isStaffEmployee, type AgentStatus, type PlacedItemMeta } from '../../ai-agents/types';
import { MEETING_ANCHOR, WORLD } from '../architecture/SpatialConfig';
import type { WorkstationRegistry } from '../architecture/WorkstationRegistry';
import { createAgentAvatar, getCharacterClips } from '../../furniture/factories/avatars';
import type { CharacterClipName } from '../../furniture/factories/avatars';
import { Navigation, WAYPOINTS } from './Navigation';
import type { ForensicProfiler } from './ForensicProfiler';
import { ScreenManager } from './ScreenManager';
import {
  IdleWalkManager,
  type IdleBehaviorAgentSnapshot,
  type IdleWalkStartRequest,
} from '../simulation/IdleWalkManager';
import { doorRegistry } from '../../simulation/doorGraph';
import { dirToSpriteFacing2D } from '../../simulation/orientation';
import { isInsideBuildingInterior3D, unifiedNav3D } from '../../simulation/unifiedNav';
import type {
  AgentNavStatus,
  SitAnimationState,
  SpriteFacing2D,
  WorkstationSpec,
} from '../../simulation/types';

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

interface PendingWalkGoal {
  targetKey: string;
  destWorld: THREE.Vector3;
  seatSpec?: WorkstationSpec;
}

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out <= -Math.PI) out += Math.PI * 2;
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
  private workstationRegistry: WorkstationRegistry | null = null;

  public floorY: number = WORLD.floorY;

  private agentPaths = new Map<string, THREE.Vector3[]>();
  private agentWalkTargets = new Map<string, string>();
  private agentGoals = new Map<string, PendingWalkGoal>();
  private agentRouteDoors = new Map<string, string[]>();
  private agentAutoOpen = new Map<string, boolean>();
  private sitStates = new Map<string, SitAnimationState>();
  private navStatusMap = new Map<string, { status: AgentNavStatus; reason?: string; blockedByDoorId?: string }>();
  private animStates = new Map<string, AgentAnimState>();
  private animationsPaused = false;
  private idleWalkManager = new IdleWalkManager();
  private profiler: ForensicProfiler | null = null;
  private forensicPatrolCallbacks: EngineCallbacksLike | null = null;
  private forensicAgentIds: string[] = [];
  private forensicPatrolActive = false;

  private meetingBubble!: THREE.Mesh;
  private meetingBubbleLight!: THREE.PointLight;
  private meetingTimer: number | null = null;
  private meetingAgents: string[] = [];

  private _dir = new THREE.Vector3();
  private _worldPos = new THREE.Vector3();
  private _worldQuat = new THREE.Quaternion();
  private navProbeCooldown = new Map<string, number>();
  private ignoreObstaclesCache = new Map<string, Set<string>>();
  private waitingForDoorMap = new Map<string, string | null>();
  private doorUnsub: (() => void) | null = null;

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
    this.doorUnsub = doorRegistry.subscribe((doorId, isOpen) => {
      if (isOpen) {
        // Only wake agents waiting on a closed door or block; do not interrupt mid-stride walkers.
        this.replanInterruptedAgents(undefined, true);
        return;
      }
      for (const [agentId, doors] of this.agentRouteDoors.entries()) {
        if (doors.includes(doorId) && this.agentAutoOpen.get(agentId) === false) {
          this.replanInterruptedAgents();
          break;
        }
      }
    });
  }

  public setWorkstationRegistry(reg: WorkstationRegistry | null): void {
    this.workstationRegistry = reg;
    this.ignoreObstaclesCache.clear();
  }

  public setProfiler(profiler: ForensicProfiler | null): void {
    this.profiler = profiler;
  }

  private sampleFloorY(x: number, z: number): number {
    return this.getGroundY ? this.getGroundY(x, z) : this.floorY;
  }

  private getIgnoreObstaclesForAgent(agentId: string): Set<string> {
    const cached = this.ignoreObstaclesCache.get(agentId);
    if (cached) return cached;
    const out = new Set<string>([agentId]);
    const spec = this.workstationRegistry?.getByAgentId(agentId)?.spec;
    if (spec?.deskItemId) out.add(spec.deskItemId);
    const mesh = this.meshes.get(agentId);
    const hiddenId = mesh?.userData.hiddenDeskChairId as string | undefined;
    if (hiddenId) out.add(hiddenId);
    this.ignoreObstaclesCache.set(agentId, out);
    return out;
  }

  private pickBestApproachPoint(spec: WorkstationSpec, ignoreIds: Set<string>): THREE.Vector3 {
    const candidates = [spec.approachAnchor, ...spec.alternateApproachAnchors, spec.seatAnchor];
    for (const c of candidates) {
      if (Navigation.isWalkable(c.x, c.z, ignoreIds)) {
        return new THREE.Vector3(c.x, this.sampleFloorY(c.x, c.z), c.z);
      }
    }
    return Navigation.findNearestWalkable(spec.approachAnchor.x, spec.approachAnchor.z, ignoreIds);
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
    this.meetingBubble.position.set(MEETING_ANCHOR.x, MEETING_ANCHOR.y + this.floorY, MEETING_ANCHOR.z);
    this.meetingBubble.visible = false;
    this.scene.add(this.meetingBubble);

    this.meetingBubbleLight = new THREE.PointLight(0xa56bff, 0, 12);
    this.meetingBubbleLight.position.set(MEETING_ANCHOR.x, MEETING_ANCHOR.y + this.floorY, MEETING_ANCHOR.z);
    this.meetingBubbleLight.visible = false;
    this.scene.add(this.meetingBubbleLight);
  }

  public registerAvatar(agentId: string, avatar: THREE.Group, startSeated = true) {
    avatar.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.frustumCulled = false;
      }
    });
    const mixer = new THREE.AnimationMixer(avatar);
    const clips = getCharacterClips();
    const actions = {} as Record<CharacterClipName, THREE.AnimationAction>;

    (Object.keys(clips) as CharacterClipName[]).forEach(name => {
      const action = mixer.clipAction(clips[name]);
      if (name === 'sit_down' || name === 'stand_up' || name === 'turn' || name === 'interact' || name === 'celebrate') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions[name] = action;
    });

    const initialClip: CharacterClipName = startSeated ? 'seated_idle' : 'idle_stand';
    actions[initialClip].enabled = true;
    actions[initialClip].play();
    mixer.update(0.016);
    avatar.userData.activeClip = initialClip;

    this.sitStates.set(agentId, startSeated ? 'seated_idle' : 'walking_away');
    this.navStatusMap.set(agentId, { status: startSeated ? 'idle' : 'arrived' });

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
      const item = this.placedItems.find(i => i.id === agentId);
      if (st.current === 'sit_down') {
        const sitState: SitAnimationState = item?.status === 'working' ? 'seated_work' : 'seated_idle';
        this.sitStates.set(agentId, sitState);
        this.workstationRegistry?.setSitStateByAgent(agentId, sitState);
      } else if (st.current === 'stand_up') {
        this.sitStates.set(agentId, 'walking_away');
        this.workstationRegistry?.setSitStateByAgent(agentId, 'walking_away');
      }
      if (st.pendingAfterOnce) {
        const next = st.pendingAfterOnce;
        st.pendingAfterOnce = null;
        this.transitionClip(agentId, next, 0.16);
      }
    });

    this.animStates.set(agentId, state);
  }

  private transitionClip(
    agentId: string,
    next: CharacterClipName,
    fadeSeconds = 0.2,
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
    const staffIds = agentIds.filter((id) => {
      const item = this.placedItems.find((i) => i.id === id);
      return item ? isStaffEmployee(item) : false;
    });
    if (staffIds.length === 0) return;
    this.meetingAgents = staffIds;
    this.meetingBubble.visible = true;
    this.meetingBubbleLight.intensity = 3;
    this.meetingBubbleLight.visible = true;
    staffIds.forEach(id => this.walkAgentTo(id, 'meeting_table'));
  }

  /**
   * Immediately seats an agent at their assigned WorkstationSpec (used for initial boot
   * or direct seat synchronization), aligning chair and CharacterRig yaw with the monitor.
   */
  public seatAgentImmediatelyAtWorkstation(agentId: string, spec: WorkstationSpec): void {
    const chairGroup = this.meshes.get(agentId);
    const avatar = this.avatars.get(agentId);
    const item = this.placedItems.find(i => i.id === agentId);
    if (!chairGroup || !avatar) return;

    const seatY = spec.deskPosition.y || this.sampleFloorY(spec.seatAnchor.x, spec.seatAnchor.z);
    chairGroup.position.set(spec.seatAnchor.x, seatY, spec.seatAnchor.z);
    chairGroup.rotation.y = spec.chairTargetYaw3D;
    if (item) {
      item.position = { x: spec.seatAnchor.x, z: spec.seatAnchor.z };
      item.y = seatY;
      item.rotation = spec.chairTargetYaw3D;
    }

    if (avatar.parent !== chairGroup) {
      chairGroup.attach(avatar);
    }
    avatar.position.set(0, 0, 0);
    avatar.rotation.set(0, Math.PI, 0); // clear any X/Z PI Euler decomposition from attach()
    this.sitStates.set(agentId, item?.status === 'working' ? 'seated_work' : 'seated_idle');
    this.navStatusMap.set(agentId, { status: 'idle' });
    this.workstationRegistry?.setSitStateByAgent(agentId, this.sitStates.get(agentId)!);
    this.transitionClip(agentId, item?.status === 'working' ? 'seated_work' : 'seated_idle', 0.08);
  }

  /**
   * Spawns a standing employee at the Reception threshold and guides them via
   * unobstructed doorway-aware A* waypoints to their workstation's approach anchor.
   */
  public arriveAgentFromReception(agentId: string, _targetPos?: THREE.Vector3, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar || !isStaffEmployee(item)) return;

    if (avatar.parent !== this.scene) this.scene.attach(avatar);

    const gate = WAYPOINTS.reception_gate || new THREE.Vector3(20.6, this.floorY, 2.35);
    const walkableGate = Navigation.findNearestWalkable(gate.x, gate.z);
    avatar.position.set(walkableGate.x, this.sampleFloorY(walkableGate.x, walkableGate.z), walkableGate.z);
    avatar.rotation.y = -Math.PI / 2;

    const seatSpec = this.workstationRegistry?.getByAgentId(agentId)?.spec;
    const ignoreIds = this.getIgnoreObstaclesForAgent(agentId);
    const destWorld = seatSpec
      ? this.pickBestApproachPoint(seatSpec, ignoreIds)
      : Navigation.findNearestWalkable(item.position.x, item.position.z, ignoreIds);

    const route = Navigation.findRouteDetailed(avatar.position, destWorld, {
      ignoreObstacleIds: ignoreIds,
      agentId,
      autoRequestOpenDoor: true,
    });

    this.agentGoals.set(agentId, { targetKey: 'desk', destWorld, seatSpec });
    this.agentAutoOpen.set(agentId, true);

    if (route.reachable && route.points.length > 0) {
      this.agentPaths.set(agentId, route.points);
      this.agentWalkTargets.set(agentId, 'desk');
      this.agentRouteDoors.set(agentId, route.doorIds);
      this.sitStates.set(agentId, 'approaching');
      this.navStatusMap.set(agentId, { status: 'navigating' });
      const st = this.animStates.get(agentId);
      if (st) st.standDelay = 0;
      this.transitionClip(agentId, 'walk', 0.12);
      this.updateAgentStatus(agentId, 'walking', callbacks);
    } else if (seatSpec) {
      this.agentRouteDoors.delete(agentId);
      this.seatAgentImmediatelyAtWorkstation(agentId, seatSpec);
      this.updateAgentStatus(agentId, 'idle', callbacks);
    }
  }

  private beginStandingWalk(
    agentId: string,
    avatar: THREE.Group,
    path: THREE.Vector3[],
    targetKey: string,
    goal: PendingWalkGoal,
    callbacks?: EngineCallbacksLike,
    doorMeta?: { routeDoorIds?: string[]; autoOpenDoors?: boolean },
  ) {
    const wasSeated = avatar.parent !== this.scene;
    if (wasSeated) {
      avatar.getWorldPosition(this._worldPos);
      avatar.getWorldQuaternion(this._worldQuat);
      this.scene.attach(avatar);
      avatar.position.set(this._worldPos.x, this.sampleFloorY(this._worldPos.x, this._worldPos.z), this._worldPos.z);
      const euler = new THREE.Euler().setFromQuaternion(this._worldQuat, 'YXZ');
      avatar.rotation.set(0, euler.y, 0);
    }

    this.agentPaths.set(agentId, path);
    this.agentWalkTargets.set(agentId, targetKey);
    this.agentGoals.set(agentId, goal);
    this.agentRouteDoors.set(agentId, doorMeta?.routeDoorIds ?? []);
    this.agentAutoOpen.set(agentId, doorMeta?.autoOpenDoors ?? true);
    this.navStatusMap.set(agentId, { status: 'navigating' });

    const st = this.animStates.get(agentId);
    if (st && wasSeated) {
      st.standDelay = 0.36;
      this.sitStates.set(agentId, 'standing_up');
      this.workstationRegistry?.setSitStateByAgent(agentId, 'standing_up');
      this.transitionClip(agentId, 'stand_up', 0.14, 'walk');
    } else {
      if (st) st.standDelay = 0;
      this.sitStates.set(agentId, targetKey === 'desk' ? 'approaching' : 'walking_away');
      this.transitionClip(agentId, 'walk', 0.16);
    }

    this.updateAgentStatus(agentId, 'walking', callbacks);
  }

  public walkAgentBackToDesk(agentId: string, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar) return;

    const seatSpec = this.workstationRegistry?.getByAgentId(agentId)?.spec;
    const ignoreIds = this.getIgnoreObstaclesForAgent(agentId);
    const currPos = new THREE.Vector3();
    avatar.getWorldPosition(currPos);

    const approachTarget = seatSpec
      ? this.pickBestApproachPoint(seatSpec, ignoreIds)
      : new THREE.Vector3(item.position.x, this.floorY, item.position.z);

    if (Math.hypot(currPos.x - approachTarget.x, currPos.z - approachTarget.z) < 0.42 && seatSpec) {
      // Already right beside chair -> transition through align -> turn -> sit_down
      if (avatar.parent !== this.scene) {
        this.scene.attach(avatar);
      }
      this.agentPaths.delete(agentId);
      this.agentWalkTargets.delete(agentId);
      this.agentRouteDoors.delete(agentId);
      doorRegistry.releaseAllForAgent(agentId);
      this.agentGoals.set(agentId, { targetKey: 'desk', destWorld: approachTarget, seatSpec });
      this.sitStates.set(agentId, 'aligning');
      this.navStatusMap.set(agentId, { status: 'arrived' });
      return;
    }

    const route = Navigation.findRouteDetailed(currPos, approachTarget, {
      ignoreObstacleIds: ignoreIds,
      agentId,
      autoRequestOpenDoor: true,
    });
    if (route.reachable && route.points.length > 0) {
      this.beginStandingWalk(
        agentId,
        avatar,
        route.points,
        'desk',
        { targetKey: 'desk', destWorld: approachTarget, seatSpec },
        callbacks,
        { routeDoorIds: route.doorIds, autoOpenDoors: true },
      );
    } else {
      this.agentRouteDoors.delete(agentId);
      this.navStatusMap.set(agentId, {
        status: route.status,
        reason: route.blockedByDoorId ? `Door closed: ${route.blockedByDoorId}` : 'Route blocked',
        blockedByDoorId: route.blockedByDoorId,
      });
      this.transitionClip(agentId, 'idle_stand', 0.16);
      this.updateAgentStatus(agentId, 'waiting', callbacks);
    }
  }

  public walkAgentTo(agentId: string, destinationKey: string, callbacks?: EngineCallbacksLike) {
    if (destinationKey === 'desk') {
      this.walkAgentBackToDesk(agentId, callbacks);
      return;
    }

    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar || !isStaffEmployee(item)) return;
    this.idleWalkManager.markExternalWalk(agentId);

    const currPos = new THREE.Vector3();
    avatar.getWorldPosition(currPos);

    const rawDest = WAYPOINTS[destinationKey];
    if (!rawDest) return;

    const ignoreIds = this.getIgnoreObstaclesForAgent(agentId);
    const destWP = Navigation.findNearestWalkable(rawDest.x, rawDest.z, ignoreIds);
    const route = Navigation.findRouteDetailed(currPos, destWP, {
      ignoreObstacleIds: ignoreIds,
      agentId,
      autoRequestOpenDoor: true,
    });

    if (route.reachable && route.points.length > 0) {
      this.beginStandingWalk(
        agentId,
        avatar,
        route.points,
        destinationKey,
        { targetKey: destinationKey, destWorld: destWP },
        callbacks,
        { routeDoorIds: route.doorIds, autoOpenDoors: true },
      );
    } else {
      this.agentRouteDoors.delete(agentId);
      this.navStatusMap.set(agentId, {
        status: route.status,
        reason: route.blockedByDoorId ? `Blocked by door ${route.blockedByDoorId}` : 'Destination unreachable',
        blockedByDoorId: route.blockedByDoorId,
      });
      this.updateAgentStatus(agentId, 'waiting', callbacks);
    }
  }

  /**
   * Walk an agent to explicit world coordinates `(x, z)` along doorway-aware A*.
   */
  public walkAgentToPoint(
    agentId: string,
    x: number,
    z: number,
    callbacks?: EngineCallbacksLike,
    opts?: { autoOpenDoors?: boolean; targetKey?: string },
  ): {
    reachable: boolean;
    status: AgentNavStatus;
    blockedByDoorId?: string;
  } {
    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar || !isStaffEmployee(item)) return { reachable: false, status: 'blocked' };

    const targetKey = opts?.targetKey ?? 'point';
    if (targetKey !== 'idle_wander') {
      this.idleWalkManager.markExternalWalk(agentId);
    }

    const autoOpenDoors = opts?.autoOpenDoors ?? true;
    const currPos = new THREE.Vector3();
    avatar.getWorldPosition(currPos);
    const ignoreIds = this.getIgnoreObstaclesForAgent(agentId);
    const goalXZ = unifiedNav3D.findNearestWalkable(x, z, {
      ignoreObstacleIds: ignoreIds,
      ignoreClosedDoors: autoOpenDoors,
      restrictToInterior: isInsideBuildingInterior3D(currPos.x, currPos.z) && isInsideBuildingInterior3D(x, z),
    });
    const goal = new THREE.Vector3(goalXZ.x, this.sampleFloorY(goalXZ.x, goalXZ.z), goalXZ.z);
    const route = Navigation.findRouteDetailed(currPos, goal, {
      ignoreObstacleIds: ignoreIds,
      agentId,
      autoRequestOpenDoor: autoOpenDoors,
    });

    if (route.reachable && route.points.length > 0) {
      this.beginStandingWalk(
        agentId,
        avatar,
        route.points,
        targetKey,
        { targetKey, destWorld: goal },
        callbacks,
        { routeDoorIds: route.doorIds, autoOpenDoors },
      );
      return { reachable: true, status: 'navigating' };
    }

    this.agentPaths.delete(agentId);
    this.agentRouteDoors.delete(agentId);
    this.agentAutoOpen.set(agentId, autoOpenDoors);
    this.agentGoals.set(agentId, { targetKey: 'point', destWorld: goal });
    this.navStatusMap.set(agentId, {
      status: route.status,
      reason: route.blockedByDoorId ? `Door closed: ${route.blockedByDoorId}` : 'Path blocked',
      blockedByDoorId: route.blockedByDoorId,
    });
    if (avatar.parent === this.scene) {
      this.transitionClip(agentId, 'idle_stand', 0.16);
    }
    this.updateAgentStatus(agentId, 'waiting', callbacks);
    return { reachable: false, status: route.status, blockedByDoorId: route.blockedByDoorId };
  }

  private replanSingleAgent(agentId: string, goal: PendingWalkGoal, callbacks?: EngineCallbacksLike): void {
    const avatar = this.avatars.get(agentId);
    if (!avatar) return;
    const nav = this.navStatusMap.get(agentId);
    const currPos = avatar.parent === this.scene
      ? this._worldPos.copy(avatar.position)
      : avatar.getWorldPosition(this._worldPos);
    const ignoreIds = this.getIgnoreObstaclesForAgent(agentId);
    const autoOpenDoors = this.agentAutoOpen.get(agentId) ?? (nav?.status !== 'paused_door');
    const route = Navigation.findRouteDetailed(currPos, goal.destWorld, {
      ignoreObstacleIds: ignoreIds,
      agentId,
      autoRequestOpenDoor: autoOpenDoors,
    });

    if (route.reachable && route.points.length > 0) {
      this.navProbeCooldown.set(agentId, 0);
      if (avatar.parent !== this.scene) {
        this.beginStandingWalk(agentId, avatar, route.points, goal.targetKey, goal, callbacks, {
          routeDoorIds: route.doorIds,
          autoOpenDoors,
        });
      } else {
        this.agentPaths.set(agentId, route.points);
        this.agentWalkTargets.set(agentId, goal.targetKey);
        this.agentRouteDoors.set(agentId, route.doorIds);
        this.agentAutoOpen.set(agentId, autoOpenDoors);
        this.navStatusMap.set(agentId, { status: 'navigating' });
        this.sitStates.set(agentId, goal.targetKey === 'desk' ? 'approaching' : 'walking_away');
        this.transitionClip(agentId, 'walk', 0.16);
        this.updateAgentStatus(agentId, 'walking', callbacks);
      }
    } else if (nav?.status === 'navigating') {
      this.agentPaths.delete(agentId);
      this.agentRouteDoors.delete(agentId);
      doorRegistry.releaseAllForAgent(agentId);
      this.navStatusMap.set(agentId, {
        status: route.status,
        reason: route.blockedByDoorId ? `Door closed: ${route.blockedByDoorId}` : 'Obstacle blocking path',
        blockedByDoorId: route.blockedByDoorId,
      });
      this.transitionClip(agentId, 'idle_stand', 0.16);
      this.updateAgentStatus(agentId, 'waiting', callbacks);
    }
  }

  public replanInterruptedAgents(callbacks?: EngineCallbacksLike, pausedOnly = false): void {
    this.ignoreObstaclesCache.clear();
    for (const [agentId, goal] of this.agentGoals.entries()) {
      const nav = this.navStatusMap.get(agentId);
      const hasPath = this.agentPaths.has(agentId);
      if (pausedOnly) {
        if (nav?.status !== 'paused_door' && nav?.status !== 'blocked') continue;
      } else if (!hasPath && nav?.status !== 'paused_door' && nav?.status !== 'blocked') {
        continue;
      }
      this.replanSingleAgent(agentId, goal, callbacks);
    }
  }

  public returnAgentToDesk(agentId: string, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === agentId);
    const avatar = this.avatars.get(agentId);
    if (!item || !avatar) return;

    const seatSpec = this.workstationRegistry?.getByAgentId(agentId)?.spec;
    const chairGroup = this.meshes.get(item.id);
    if (chairGroup) {
      if (seatSpec) {
        chairGroup.position.set(
          seatSpec.seatAnchor.x,
          seatSpec.deskPosition.y || this.sampleFloorY(seatSpec.seatAnchor.x, seatSpec.seatAnchor.z),
          seatSpec.seatAnchor.z,
        );
        chairGroup.rotation.y = seatSpec.chairTargetYaw3D;
      }
      if (avatar.parent !== chairGroup) {
        chairGroup.attach(avatar);
      }
      avatar.position.set(0, 0, 0);    // Bone_Root sole grounded directly at chair floor
      avatar.rotation.set(0, Math.PI, 0); // clear X/Z PI Euler decomposition so +Z faces -Z monitors!
    }

    this.agentPaths.delete(agentId);
    this.agentWalkTargets.delete(agentId);
    this.agentGoals.delete(agentId);
    this.navStatusMap.set(agentId, { status: 'idle' });

    const prevStatus = item.status;
    const pendingTaskStatus = this.idleWalkManager.consumePendingStatus(agentId);
    const targetStatus: AgentStatus =
      pendingTaskStatus ?? (prevStatus === 'working' ? 'working' : 'idle');
    this.updateAgentStatus(agentId, targetStatus, callbacks);
    const nextClip: CharacterClipName = targetStatus === 'working' ? 'seated_work' : 'seated_idle';
    const nextSit: SitAnimationState = targetStatus === 'working' ? 'seated_work' : 'seated_idle';
    this.sitStates.set(agentId, 'sitting_down');
    this.workstationRegistry?.setSitStateByAgent(agentId, 'sitting_down');
    this.transitionClip(agentId, 'sit_down', 0.16, nextClip);
    // pending listener shifts sitStates to nextSit when sit_down clip ends
    void nextSit;
  }

  public getAgentPositions() {
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const fwd = new THREE.Vector3();
    return this.placedItems
      .filter(i => isStaffEmployee(i))
      .flatMap(i => {
        const avatar = this.avatars.get(i.id);
        if (!avatar) return [];
        avatar.getWorldPosition(p);
        avatar.getWorldQuaternion(q);
        // CharacterRig native forward is +Z
        fwd.set(0, 0, 1).applyQuaternion(q);
        const yaw = Math.atan2(fwd.x, fwd.z);
        const facing2D: SpriteFacing2D = dirToSpriteFacing2D({ x: fwd.x, z: fwd.z });
        const nav = this.navStatusMap.get(i.id) ?? { status: 'idle' as AgentNavStatus };
        const sitState = this.sitStates.get(i.id) ?? (avatar.parent !== this.scene ? 'seated_idle' : 'walking_away');
        const wsSpec = this.workstationRegistry?.getByAgentId(i.id)?.spec;
        return [{
          id: i.id,
          name: i.config?.name || i.name,
          role: i.role,
          status: i.status,
          x: p.x,
          y: p.y,
          z: p.z,
          yaw,
          facing2D,
          seated: avatar.parent !== this.scene,
          sitState,
          navStatus: nav.status,
          blockedReason: nav.reason,
          blockedByDoorId: nav.blockedByDoorId,
          workstationId: wsSpec?.id ?? null,
          monitorPos: wsSpec ? { ...wsSpec.monitorPosition } : null,
          seatAnchor: wsSpec ? { ...wsSpec.seatAnchor } : null,
        }];
      });
  }

  public updateAgentStatus(id: string, status: AgentStatus, callbacks?: EngineCallbacksLike) {
    const item = this.placedItems.find(i => i.id === id);
    if (!item) return;

    if (this.idleWalkManager.isAutonomousActive(id) && status !== 'walking' && status !== 'idle') {
      const shouldReturn = this.idleWalkManager.interruptForStatusChange(id, status);
      if (shouldReturn) {
        this.walkAgentBackToDesk(id, callbacks);
        return;
      }
    }

    item.status = status;
    if (status === 'on_leave') {
      this.agentPaths.delete(id);
      this.agentWalkTargets.delete(id);
      this.agentGoals.delete(id);
      this.meetingAgents = this.meetingAgents.filter(m => m !== id);
    }

    const mesh = this.meshes.get(id);
    if (mesh) {
      this.screenManager.updateAgentScreenStatus(mesh, status);
    }

    const st = this.animStates.get(id);
    const avatar = this.avatars.get(id);
    if (avatar) {
      avatar.visible = status !== 'on_leave';
    }
    if (st && avatar && status !== 'on_leave') {
      const seated = avatar.parent !== this.scene;
      if (status === 'working') {
        if (seated) {
          this.sitStates.set(id, 'seated_work');
          this.workstationRegistry?.setSitStateByAgent(id, 'seated_work');
          if (st.current !== 'sit_down') {
            this.transitionClip(id, 'seated_work', 0.24);
          } else {
            st.pendingAfterOnce = 'seated_work';
          }
        } else if (!this.agentPaths.has(id) && this.sitStates.get(id) === 'walking_away') {
          this.transitionClip(id, 'thinking', 0.24);
        }
      } else if (status === 'idle') {
        if (seated) {
          this.sitStates.set(id, 'seated_idle');
          this.workstationRegistry?.setSitStateByAgent(id, 'seated_idle');
          if (st.current !== 'sit_down') {
            this.transitionClip(id, 'seated_idle', 0.24);
          } else {
            st.pendingAfterOnce = 'seated_idle';
          }
        } else if (!this.agentPaths.has(id)) {
          this.transitionClip(id, 'idle_stand', 0.24);
        }
      } else if (status === 'waiting') {
        if (seated) this.transitionClip(id, 'seated_idle', 0.2);
        else if (!this.agentPaths.has(id)) this.transitionClip(id, 'idle_stand', 0.2);
      } else if (status === 'celebrate') {
        this.transitionClip(id, 'celebrate', 0.16, seated ? 'seated_idle' : 'idle_stand');
      }
    }

    if (callbacks) callbacks.onStatsUpdate(this.placedItems);
  }

  public cleanupRemovedAgent(agentId: string) {
    this.agentPaths.delete(agentId);
    this.agentWalkTargets.delete(agentId);
    this.agentGoals.delete(agentId);
    this.agentRouteDoors.delete(agentId);
    this.agentAutoOpen.delete(agentId);
    doorRegistry.releaseAllForAgent(agentId);
    this.sitStates.delete(agentId);
    this.navStatusMap.delete(agentId);
    unifiedNav3D.removeAgent(agentId);
    const st = this.animStates.get(agentId);
    const avatar = this.avatars.get(agentId);
    if (st) {
      st.mixer.stopAllAction();
      if (avatar) st.mixer.uncacheRoot(avatar);
      this.animStates.delete(agentId);
    }
  }

  public clearAll() {
    this.agentPaths.clear();
    this.agentWalkTargets.clear();
    this.agentGoals.clear();
    this.agentRouteDoors.clear();
    this.agentAutoOpen.clear();
    doorRegistry.resetDefaults();
    this.sitStates.clear();
    this.navStatusMap.clear();
    this.idleWalkManager.clear();
    this.meetingTimer = null;
    this.meetingBubble.visible = false;
    this.meetingBubbleLight.intensity = 0;
    this.meetingBubbleLight.visible = false;
    this.navProbeCooldown.clear();
    this.ignoreObstaclesCache.clear();
    this.waitingForDoorMap.clear();
    this.meetingAgents = [];
    this.animStates.forEach((st, id) => {
      st.mixer.stopAllAction();
      const avatar = this.avatars.get(id);
      if (avatar) st.mixer.uncacheRoot(avatar);
    });
    this.animStates.clear();
  }

  public dispose() {
    this.clearAll();
    if (this.doorUnsub) {
      this.doorUnsub();
      this.doorUnsub = null;
    }
  }

  private startAutonomousWanderWalk(req: IdleWalkStartRequest, callbacks?: EngineCallbacksLike): boolean {
    const res = this.walkAgentToPoint(req.agentId, req.destPoint.x, req.destPoint.z, callbacks, {
      autoOpenDoors: true,
      targetKey: 'idle_wander',
    });
    return res.reachable;
  }

  public getIdleBehaviorSnapshot(): IdleBehaviorAgentSnapshot[] {
    return this.idleWalkManager.getSnapshots(this.placedItems);
  }

  public getAgentSitStates(): ReadonlyMap<string, SitAnimationState> {
    return this.sitStates;
  }

  public advanceIdleTimers(seconds: number): void {
    this.idleWalkManager.advanceIdleTimers(seconds);
  }

  public triggerIdleWanderNow(
    agentId: string,
    preferredDestKey?: string,
    callbacks?: EngineCallbacksLike,
  ): boolean {
    const item = this.placedItems.find((i) => i.id === agentId);
    const av = this.avatars.get(agentId);
    if (!item || !isStaffEmployee(item) || !av || item.status !== 'idle') return false;
    const req = this.idleWalkManager.pickDestinationForAgent(
      item,
      av.position,
      this.placedItems,
      this.avatars,
      preferredDestKey,
    );
    if (!req) return false;
    const ok = this.startAutonomousWanderWalk(req, callbacks);
    if (ok) this.idleWalkManager.startWalk(agentId, req);
    return ok;
  }

  public setAnimationsPaused(paused: boolean): void {
    const next = Boolean(paused);
    if (this.animationsPaused === next) return;
    this.animationsPaused = next;
    const scale = next ? 0 : 1;
    this.animStates.forEach((st) => {
      st.mixer.timeScale = scale;
    });
  }

  public areAnimationsPaused(): boolean {
    return this.animationsPaused;
  }

  public update(dt: number, t: number, callbacks: EngineCallbacksLike) {
    if (this.animationsPaused) return;
    const safeDt = Math.min(Math.max(dt, 0.001), 0.10);
    const fyBase = this.floorY;
    const prof = this.profiler?.enabled ? this.profiler : null;

    const tIdle0 = prof ? performance.now() : 0;
    this.idleWalkManager.tick(
      safeDt,
      this.placedItems,
      this.avatars,
      this.sitStates,
      this.agentPaths,
      this.meetingAgents,
      (req) => this.startAutonomousWanderWalk(req, callbacks),
      (id) => this.walkAgentBackToDesk(id, callbacks),
    );
    if (prof) prof.record('agent_idle_walk', performance.now() - tIdle0);

    let navDoorsSum = 0;
    let floorSampleSum = 0;
    let mixerSum = 0;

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
        this.meetingBubbleLight.visible = false;
        this.meetingAgents.forEach(id => this.walkAgentBackToDesk(id, callbacks));
        this.meetingAgents = [];
      }
    }

    this.placedItems.forEach(item => {
      if (!item.role) return;
      const avatar = this.avatars.get(item.id);
      if (!avatar || item.status === 'on_leave') return;

      const st = this.animStates.get(item.id);
      const sitPhase = this.sitStates.get(item.id);
      const seated = avatar.parent !== this.scene;

      // Update shared agent position for soft crowd separation without forcing matrix traversal on standing roots
      const tAgent0 = prof ? performance.now() : 0;
      if (seated) {
        avatar.getWorldPosition(this._worldPos);
        unifiedNav3D.updateAgentPosition(item.id, { x: this._worldPos.x, z: this._worldPos.z });
      } else {
        unifiedNav3D.updateAgentPosition(item.id, { x: avatar.position.x, z: avatar.position.z });
      }

      if (!seated) {
        if (sitPhase === 'aligning') {
          const goal = this.agentGoals.get(item.id);
          const seatSpec = goal?.seatSpec ?? this.workstationRegistry?.getByAgentId(item.id)?.spec;
          if (!seatSpec) {
            this.returnAgentToDesk(item.id, callbacks);
          } else {
            const dx = seatSpec.seatAnchor.x - avatar.position.x;
            const dz = seatSpec.seatAnchor.z - avatar.position.z;
            const d = Math.hypot(dx, dz);
            if (d < 0.04) {
              avatar.position.x = seatSpec.seatAnchor.x;
              avatar.position.z = seatSpec.seatAnchor.z;
              this.sitStates.set(item.id, 'turning');
              this.workstationRegistry?.setSitStateByAgent(item.id, 'turning');
            } else {
              const step = Math.min(d, WALK_SPEED * 0.85 * safeDt);
              avatar.position.x += (dx / d) * step;
              avatar.position.z += (dz / d) * step;
              const moveYaw = Math.atan2(dx, dz);
              avatar.rotation.y = rotateYawTowards(avatar.rotation.y, moveYaw, safeDt * 10.0);
              if (st && st.current !== 'walk') {
                this.transitionClip(item.id, 'walk', 0.14);
              }
            }
          }
        } else if (sitPhase === 'turning') {
          const goal = this.agentGoals.get(item.id);
          const seatSpec = goal?.seatSpec ?? this.workstationRegistry?.getByAgentId(item.id)?.spec;
          if (!seatSpec) {
            this.returnAgentToDesk(item.id, callbacks);
          } else {
            avatar.rotation.y = rotateYawTowards(avatar.rotation.y, seatSpec.characterTargetYaw3D, safeDt * 9.5);
            const diff = Math.abs(normalizeAngle(seatSpec.characterTargetYaw3D - avatar.rotation.y));
            if (diff < 0.05) {
              this.returnAgentToDesk(item.id, callbacks);
            } else if (st && st.current !== 'turn' && st.current !== 'idle_stand') {
              this.transitionClip(item.id, 'turn', 0.12, 'idle_stand');
            }
          }
        } else if (st && st.standDelay > 0) {
          st.standDelay = Math.max(0, st.standDelay - safeDt);
        } else {
          const path = this.agentPaths.get(item.id);
          if (path && path.length > 0) {
            const target = path[0];
            const pos = avatar.position;
            const allowAutoOpen = this.agentAutoOpen.get(item.id) ?? true;
            const routeDoorIds = this.agentRouteDoors.get(item.id) ?? [];

            const cooldown = (this.navProbeCooldown.get(item.id) ?? 0) - safeDt;
            const runHeavyProbe = cooldown <= 0 || this.waitingForDoorMap.get(item.id) != null;
            if (runHeavyProbe) {
              this.navProbeCooldown.set(item.id, 0.09);
            }

            let waitingForDoor: string | null = runHeavyProbe
              ? null
              : (this.waitingForDoorMap.get(item.id) ?? null);
            if (runHeavyProbe) {
              for (const door of doorRegistry.getPhysical3D()) {
                const distToDoor = Math.hypot(pos.x - door.pos3D.x, pos.z - door.pos3D.z);
                if (distToDoor > 1.65) {
                  doorRegistry.releaseAgentPass(door.id, item.id);
                  continue;
                }
                const spanOffset = door.pos3D.axis === 'z'
                  ? Math.abs(pos.z - door.pos3D.z)
                  : Math.abs(pos.x - door.pos3D.x);
                const crossOffset = door.pos3D.axis === 'z'
                  ? Math.abs(pos.x - door.pos3D.x)
                  : Math.abs(pos.z - door.pos3D.z);
                const inDoorwayApproachCorridor =
                  spanOffset <= door.pos3D.width * 0.58 && crossOffset <= 1.45;
                const onRoute = routeDoorIds.includes(door.id) || inDoorwayApproachCorridor;
                if (!onRoute) continue;
                if (allowAutoOpen && distToDoor <= 1.55) {
                  doorRegistry.requestAgentPass(door.id, item.id);
                }
                if (!doorRegistry.hasPassableClearance(door.id) && distToDoor <= 1.32) {
                  const toDoorX = door.pos3D.x - pos.x;
                  const toDoorZ = door.pos3D.z - pos.z;
                  const toTargetX = target.x - pos.x;
                  const toTargetZ = target.z - pos.z;
                  const dot = toDoorX * toTargetX + toDoorZ * toTargetZ;
                  if (dot >= -0.15 || distToDoor < 0.78) {
                    waitingForDoor = door.id;
                    break;
                  }
                }
              }
              this.waitingForDoorMap.set(item.id, waitingForDoor);
            }

            if (waitingForDoor) {
              const doorSpec = doorRegistry.getPhysical3D().find((d) => d.id === waitingForDoor);
              if (doorSpec) {
                const faceYaw = Math.atan2(doorSpec.pos3D.x - pos.x, doorSpec.pos3D.z - pos.z);
                avatar.rotation.y = rotateYawTowards(avatar.rotation.y, faceYaw, safeDt * 8.5);
              }
              if (st && st.current !== 'idle_stand') {
                this.transitionClip(item.id, 'idle_stand', 0.14);
              }
              if (!allowAutoOpen) {
                this.agentPaths.delete(item.id);
                this.agentRouteDoors.delete(item.id);
                this.waitingForDoorMap.delete(item.id);
                doorRegistry.releaseAllForAgent(item.id);
                this.navStatusMap.set(item.id, {
                  status: 'paused_door',
                  reason: `Door closed: ${waitingForDoor}`,
                  blockedByDoorId: waitingForDoor,
                });
                this.updateAgentStatus(item.id, 'waiting', callbacks);
              }
            } else {
              const dir = this._dir.set(target.x - pos.x, 0, target.z - pos.z);
              const dist = dir.length();

              let replanned = false;
              if (runHeavyProbe && dist > 0.12) {
                const ignoreIds = this.getIgnoreObstaclesForAgent(item.id);
                const stepLookDist = Math.min(dist, 0.24);
                if (stepLookDist > 0.12) {
                  const probeX = pos.x + (dir.x / dist) * stepLookDist;
                  const probeZ = pos.z + (dir.z / dist) * stepLookDist;
                  if (
                    !unifiedNav3D.isPointWalkable(probeX, probeZ, {
                      ignoreClosedDoors: allowAutoOpen,
                      ignoreObstacleIds: ignoreIds,
                      pad: 0.06,
                    })
                  ) {
                    // Replan only the blocked agent instead of scanning the entire team
                    const singleGoal = this.agentGoals.get(item.id);
                    if (singleGoal) {
                      this.replanSingleAgent(item.id, singleGoal, callbacks);
                    }
                    replanned = true;
                  }
                }
              }

              if (!replanned) {
                if (dist < 0.12) {
                  this.navProbeCooldown.set(item.id, 0);
                  path.shift();
                  if (path.length === 0) {
                    this.agentPaths.delete(item.id);
                    const targetKey = this.agentWalkTargets.get(item.id);
                    this.agentWalkTargets.delete(item.id);
                    this.agentRouteDoors.delete(item.id);
                    doorRegistry.releaseAllForAgent(item.id);

                    if (targetKey === 'desk') {
                      // Enter structured sit alignment sequence (never teleport!)
                      this.sitStates.set(item.id, 'aligning');
                      this.navStatusMap.set(item.id, { status: 'arrived' });
                      this.workstationRegistry?.setSitStateByAgent(item.id, 'aligning');
                    } else if (targetKey === 'idle_wander') {
                      this.navStatusMap.set(item.id, { status: 'arrived' });
                      const { faceTargetXZ } = this.idleWalkManager.onReachedWanderTarget(item.id);
                      if (faceTargetXZ) {
                        avatar.rotation.y = Math.atan2(
                          faceTargetXZ.x - avatar.position.x,
                          faceTargetXZ.z - avatar.position.z,
                        );
                      }
                      this.transitionClip(item.id, 'idle_stand', 0.16);
                      item.status = 'idle';
                      callbacks.onStatsUpdate(this.placedItems);
                    } else if (targetKey === 'meeting_table') {
                      this.navStatusMap.set(item.id, { status: 'arrived' });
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
                    } else if (targetKey === 'forensic_patrol' && this.forensicPatrolActive) {
                      this.dispatchNextPatrolLeg(item.id, this.forensicPatrolCallbacks ?? callbacks);
                    } else {
                      this.navStatusMap.set(item.id, { status: 'arrived' });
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
          }
        }

        // Anchor Bone_Root flush on real floor / stairs / dais height at current XZ and enforce visibility
        const tFloor0 = prof ? performance.now() : 0;
        if (avatar.parent === this.scene) {
          avatar.position.y = this.sampleFloorY(avatar.position.x, avatar.position.z);
        }
        if (prof) floorSampleSum += performance.now() - tFloor0;
        avatar.visible = true;
      } else {
        // Seated safety guard: seated employees must NEVER play walk animation
        if (st && st.current === 'walk') {
          this.transitionClip(item.id, item.status === 'working' ? 'seated_work' : 'seated_idle', 0.12);
        }
      }

      if (prof) navDoorsSum += Math.max(0, performance.now() - tAgent0);

      if (st) {
        const tMix0 = prof ? performance.now() : 0;
        st.mixer.update(safeDt);
        if (prof) mixerSum += performance.now() - tMix0;
      }
    });
    if (prof) {
      prof.record('agent_nav_doors', Math.max(0, navDoorsSum - floorSampleSum));
      prof.record('agent_floor_sample', floorSampleSum);
      prof.record('agent_mixer', mixerSum);
    }
  }

  private dispatchNextPatrolLeg(agentId: string, callbacks: EngineCallbacksLike): void {
    const wpList = Object.values(WAYPOINTS);
    if (wpList.length === 0) return;
    const item = this.placedItems.find((i) => i.id === agentId);
    const av = this.avatars.get(agentId);
    if (!item || !av) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      const idx = Math.floor(Math.random() * wpList.length);
      const pt = wpList[idx];
      if (Math.hypot(pt.x - av.position.x, pt.z - av.position.z) < 3.0) continue;
      const res = this.walkAgentToPoint(agentId, pt.x, pt.z, callbacks, {
        autoOpenDoors: true,
        targetKey: 'forensic_patrol',
      });
      if (res.reachable) return;
    }
  }

  public spawnForensicStressAgents(
    targetTotalAgents: number,
    callbacks: EngineCallbacksLike,
    activeCountTarget?: number,
  ): { totalStaff: number; activeWalkers: number } {
    this.clearForensicStressAgents(callbacks, false);
    this.forensicPatrolCallbacks = callbacks;
    this.forensicPatrolActive = true;

    const realStaff = this.placedItems.filter((i) => isStaffEmployee(i) && i.status !== 'on_leave');
    const roles = ['Frontend', 'Backend', 'QA', 'Research', 'Operations', 'Design'];
    const needExtra = Math.max(0, targetTotalAgents - realStaff.length);
    const wpList = Object.values(WAYPOINTS);

    for (let i = 0; i < needExtra; i++) {
      const id = `__forensic_agent_${i}`;
      const role = roles[i % roles.length];
      const spawnPt = wpList[(i * 3) % wpList.length] ?? { x: 0, z: 2 };
      const walkable = Navigation.findNearestWalkable(spawnPt.x, spawnPt.z, new Set([id]));
      const avatar = createAgentAvatar('#D4622B', role, `Stress ${i + 1}`);
      avatar.position.set(walkable.x, this.sampleFloorY(walkable.x, walkable.z), walkable.z);
      avatar.userData.__forensicStress = true;
      this.scene.add(avatar);
      this.avatars.set(id, avatar);

      const meta: PlacedItemMeta = {
        id,
        type: 'frontend_desk',
        name: `Stress Agent ${i + 1}`,
        price: 0,
        seats: 0,
        position: { x: walkable.x, z: walkable.z },
        y: this.sampleFloorY(walkable.x, walkable.z),
        rotation: 0,
        role,
        status: 'walking',
      };
      this.placedItems.push(meta);
      this.forensicAgentIds.push(id);
      this.registerAvatar(id, avatar, false);
    }

    const allAgents = this.placedItems.filter((i) => isStaffEmployee(i) && i.status !== 'on_leave');
    const maxWalkers = activeCountTarget ?? allAgents.length;
    let walkingCount = 0;
    for (let idx = 0; idx < allAgents.length && walkingCount < maxWalkers; idx++) {
      this.dispatchNextPatrolLeg(allAgents[idx].id, callbacks);
      if (this.agentPaths.has(allAgents[idx].id)) {
        walkingCount++;
      }
    }
    return { totalStaff: allAgents.length, activeWalkers: walkingCount };
  }

  public clearForensicStressAgents(callbacks?: EngineCallbacksLike, returnRealToDesk = true): number {
    this.forensicPatrolActive = false;
    const removedCount = this.forensicAgentIds.length;
    for (const id of this.forensicAgentIds) {
      this.cleanupRemovedAgent(id);
      const av = this.avatars.get(id);
      if (av) {
        av.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          if (m.material) {
            if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
            else m.material.dispose();
          }
        });
        this.scene.remove(av);
        this.avatars.delete(id);
      }
      const idx = this.placedItems.findIndex((i) => i.id === id);
      if (idx >= 0) this.placedItems.splice(idx, 1);
    }
    this.forensicAgentIds = [];

    if (returnRealToDesk) {
      for (const item of this.placedItems) {
        if (isStaffEmployee(item) && item.status !== 'on_leave') {
          this.walkAgentBackToDesk(item.id, callbacks);
        }
      }
    }
    return removedCount;
  }

  /** Returns true while any agent is actively walking, turning, aligning, celebrating, or gathering in a meeting. */
  public hasActiveAnimation(): boolean {
    if (this.meetingTimer !== null || this.meetingAgents.length > 0) return true;
    for (const phase of this.sitStates.values()) {
      if (phase !== 'seated_idle' && phase !== 'seated_work') return true;
    }
    return this.placedItems.some((i) => Boolean(i.role) && (i.status === 'walking' || i.status === 'celebrate'));
  }
}
