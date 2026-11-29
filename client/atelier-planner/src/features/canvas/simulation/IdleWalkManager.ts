import * as THREE from 'three';
import { isStaffEmployee, type AgentStatus, type PlacedItemMeta } from '../../ai-agents/types';
import type { SitAnimationState } from '../../simulation/types';
import { Navigation, WAYPOINTS } from '../engine/Navigation';

export type AutonomousWalkPhase = 'at_desk' | 'walking_out' | 'dwelling' | 'returning';

export interface IdleRuntimeEntry {
  phase: AutonomousWalkPhase;
  idleElapsedSec: number;
  nextBreakAtSec: number;
  dwellRemainingSec: number;
  walksCompleted: number;
  lastDestination: string | null;
  destinationPoint: { x: number; z: number } | null;
  faceTargetXZ: { x: number; z: number } | null;
  pendingTaskStatus: AgentStatus | null;
  rngState: number;
}

export interface IdleBehaviorAgentSnapshot {
  id: string;
  name: string;
  phase: AutonomousWalkPhase;
  idleElapsedSec: number;
  nextBreakAtSec: number;
  dwellRemainingSec: number;
  walksCompleted: number;
  lastDestination: string | null;
  pendingTaskStatus: AgentStatus | null;
}

export interface IdleWalkStartRequest {
  agentId: string;
  destPoint: THREE.Vector3;
  destinationLabel: string;
  faceTargetXZ: { x: number; z: number } | null;
}

const MAX_CONCURRENT_WANDERERS = 2;
const MIN_BREAK_WAIT_SEC = 60;
const MAX_BREAK_WAIT_SEC = 120;
const MIN_DWELL_SEC = 6;
const MAX_DWELL_SEC = 11;

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 0x9e3779b9;
}

function nextRand(entry: IdleRuntimeEntry): number {
  entry.rngState = (Math.imul(entry.rngState, 1664525) + 1013904223) >>> 0;
  return entry.rngState / 4294967296;
}

const LOUNGE_CANDIDATES: ReadonlyArray<{ label: string; point: THREE.Vector3; jitter: number }> = [
  { label: 'ai_club', point: WAYPOINTS.ai_club, jitter: 1.4 },
  { label: 'knowledge_center', point: WAYPOINTS.knowledge_center, jitter: 1.5 },
  { label: 'meeting_table', point: new THREE.Vector3(12.6, 0, 2.2), jitter: 0.9 },
  { label: 'office_floor', point: WAYPOINTS.office_floor, jitter: 1.2 },
  { label: 'corridor_spine_art', point: new THREE.Vector3(-2.6, 0, -2.8), jitter: 0.8 },
  { label: 'corridor_spine_south', point: new THREE.Vector3(-2.6, 0, 3.0), jitter: 0.8 },
];

/**
 * Coordinates natural autonomous breaks for idle seated employees (60-120s staggered
 * intervals, <=2 concurrent walkers, short strolls to shared lounges/colleagues through
 * real navigable doorways, and immediate prioritization back to desk when a task arrives).
 */
export class IdleWalkManager {
  private entries = new Map<string, IdleRuntimeEntry>();

  private ensureEntry(agentId: string): IdleRuntimeEntry {
    let entry = this.entries.get(agentId);
    if (!entry) {
      entry = {
        phase: 'at_desk',
        idleElapsedSec: 0,
        nextBreakAtSec: MIN_BREAK_WAIT_SEC,
        dwellRemainingSec: 0,
        walksCompleted: 0,
        lastDestination: null,
        destinationPoint: null,
        faceTargetXZ: null,
        pendingTaskStatus: null,
        rngState: hashString(agentId),
      };
      // Stagger initial timer between 60s and 120s deterministically per employee.
      entry.nextBreakAtSec = MIN_BREAK_WAIT_SEC + nextRand(entry) * (MAX_BREAK_WAIT_SEC - MIN_BREAK_WAIT_SEC);
      this.entries.set(agentId, entry);
    }
    return entry;
  }

  public removeAgent(agentId: string): void {
    this.entries.delete(agentId);
  }

  public clear(): void {
    this.entries.clear();
  }

  public advanceIdleTimers(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    for (const entry of this.entries.values()) {
      if (entry.phase === 'at_desk') {
        entry.idleElapsedSec += seconds;
      } else if (entry.phase === 'dwelling') {
        entry.dwellRemainingSec = Math.max(0, entry.dwellRemainingSec - seconds);
      }
    }
  }

  public isAutonomousActive(agentId: string): boolean {
    const entry = this.entries.get(agentId);
    return Boolean(entry && entry.phase !== 'at_desk');
  }

  public getEntry(agentId: string): IdleRuntimeEntry | undefined {
    return this.entries.get(agentId);
  }

  public markExternalWalk(agentId: string): void {
    const entry = this.ensureEntry(agentId);
    entry.phase = 'at_desk';
    entry.idleElapsedSec = 0;
    entry.dwellRemainingSec = 0;
    entry.destinationPoint = null;
    entry.faceTargetXZ = null;
    entry.pendingTaskStatus = null;
    entry.nextBreakAtSec = MIN_BREAK_WAIT_SEC + nextRand(entry) * (MAX_BREAK_WAIT_SEC - MIN_BREAK_WAIT_SEC);
  }

  public consumePendingStatus(agentId: string): AgentStatus | null {
    const entry = this.entries.get(agentId);
    if (!entry) return null;
    const status = entry.pendingTaskStatus;
    entry.pendingTaskStatus = null;
    entry.phase = 'at_desk';
    entry.idleElapsedSec = 0;
    entry.dwellRemainingSec = 0;
    entry.destinationPoint = null;
    entry.faceTargetXZ = null;
    entry.nextBreakAtSec = MIN_BREAK_WAIT_SEC + nextRand(entry) * (MAX_BREAK_WAIT_SEC - MIN_BREAK_WAIT_SEC);
    return status;
  }

  /**
   * Called when an assigned task or status change interrupts an autonomous break.
   * Returns true if the caller should immediately route the agent back to their desk.
   */
  public interruptForStatusChange(agentId: string, nextStatus: AgentStatus): boolean {
    const entry = this.ensureEntry(agentId);
    const wasOut = entry.phase !== 'at_desk';
    if (!wasOut) {
      entry.idleElapsedSec = 0;
      entry.pendingTaskStatus = null;
      return false;
    }

    if (nextStatus === 'working' || nextStatus === 'waiting' || nextStatus === 'celebrate' || nextStatus === 'error') {
      const needsWalkBack = entry.phase === 'walking_out' || entry.phase === 'dwelling';
      entry.pendingTaskStatus = nextStatus;
      entry.phase = 'returning';
      entry.dwellRemainingSec = 0;
      return needsWalkBack;
    }

    // For explicit on_leave or reset, drop break cleanly without forcing walk back
    entry.phase = 'at_desk';
    entry.idleElapsedSec = 0;
    entry.dwellRemainingSec = 0;
    entry.pendingTaskStatus = null;
    return false;
  }

  public onReachedWanderTarget(agentId: string): { faceTargetXZ: { x: number; z: number } | null } {
    const entry = this.ensureEntry(agentId);
    if (entry.phase !== 'walking_out') {
      return { faceTargetXZ: null };
    }
    entry.phase = 'dwelling';
    entry.dwellRemainingSec = MIN_DWELL_SEC + nextRand(entry) * (MAX_DWELL_SEC - MIN_DWELL_SEC);
    entry.walksCompleted += 1;
    return { faceTargetXZ: entry.faceTargetXZ };
  }

  public pickDestinationForAgent(
    agent: PlacedItemMeta,
    avatarPos: THREE.Vector3,
    placedItems: PlacedItemMeta[],
    avatars: Map<string, THREE.Group>,
    preferredDestKey?: string,
  ): IdleWalkStartRequest | null {
    const entry = this.ensureEntry(agent.id);

    // Optional explicit test destination
    if (preferredDestKey && WAYPOINTS[preferredDestKey]) {
      const wp = WAYPOINTS[preferredDestKey];
      const goal = Navigation.findNearestWalkable(wp.x, wp.z);
      const route = Navigation.findRouteDetailed(avatarPos, goal, { autoRequestOpenDoor: true });
      if (route.reachable && route.points.length > 0) {
        return {
          agentId: agent.id,
          destPoint: goal,
          destinationLabel: preferredDestKey,
          faceTargetXZ: null,
        };
      }
    }

    // Receptionist Robin can briefly inspect nearby lounges too, but prefers closer zones (Meeting/Spine/Knowledge)
    const isReceptionist = agent.role?.toLowerCase().includes('reception');
    const colleagues = placedItems.filter(
      (other) => isStaffEmployee(other) && other.id !== agent.id && other.status !== 'on_leave',
    );

    const candidates: Array<{ label: string; raw: THREE.Vector3; faceTargetXZ: { x: number; z: number } | null }> = [];

    if (!isReceptionist && colleagues.length > 0 && nextRand(entry) < 0.36) {
      const col = colleagues[Math.floor(nextRand(entry) * colleagues.length)];
      const colAv = avatars.get(col.id);
      if (colAv) {
        const angle = nextRand(entry) * Math.PI * 2;
        const candidatePt = new THREE.Vector3(
          colAv.position.x + Math.cos(angle) * 1.45,
          0,
          colAv.position.z + Math.sin(angle) * 1.45,
        );
        candidates.push({
          label: `visit_${col.name || col.id}`,
          raw: candidatePt,
          faceTargetXZ: { x: colAv.position.x, z: colAv.position.z },
        });
      }
    }

    // Shuffle lounge candidates deterministically using agent RNG
    const lounges = [...LOUNGE_CANDIDATES];
    for (let i = lounges.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand(entry) * (i + 1));
      [lounges[i], lounges[j]] = [lounges[j], lounges[i]];
    }
    for (const l of lounges) {
      if (l.label === entry.lastDestination && lounges.length > 1) continue;
      if (isReceptionist && l.label === 'office_floor') continue;
      const offsetX = (nextRand(entry) - 0.5) * 2 * l.jitter;
      const offsetZ = (nextRand(entry) - 0.5) * 2 * l.jitter;
      candidates.push({
        label: l.label,
        raw: new THREE.Vector3(l.point.x + offsetX, 0, l.point.z + offsetZ),
        faceTargetXZ: null,
      });
    }

    for (const cand of candidates) {
      const walkable = Navigation.findNearestWalkable(cand.raw.x, cand.raw.z);
      if (Math.hypot(walkable.x - avatarPos.x, walkable.z - avatarPos.z) < 2.8) continue;
      const route = Navigation.findRouteDetailed(avatarPos, walkable, { autoRequestOpenDoor: true });
      if (route.reachable && route.points.length > 0) {
        return {
          agentId: agent.id,
          destPoint: walkable,
          destinationLabel: cand.label,
          faceTargetXZ: cand.faceTargetXZ,
        };
      }
    }

    return null;
  }

  public startWalk(agentId: string, req: IdleWalkStartRequest): void {
    const entry = this.ensureEntry(agentId);
    entry.phase = 'walking_out';
    entry.idleElapsedSec = 0;
    entry.dwellRemainingSec = 0;
    entry.lastDestination = req.destinationLabel;
    entry.destinationPoint = { x: req.destPoint.x, z: req.destPoint.z };
    entry.faceTargetXZ = req.faceTargetXZ;
    entry.pendingTaskStatus = null;
  }

  public startReturn(agentId: string): void {
    const entry = this.ensureEntry(agentId);
    entry.phase = 'returning';
    entry.dwellRemainingSec = 0;
  }

  public tick(
    dt: number,
    placedItems: PlacedItemMeta[],
    avatars: Map<string, THREE.Group>,
    sitStates: Map<string, SitAnimationState>,
    agentPaths: Map<string, THREE.Vector3[]>,
    meetingAgents: string[],
    startWanderWalk: (req: IdleWalkStartRequest) => boolean,
    walkBackToDesk: (agentId: string) => void,
  ): void {
    let activeWanderCount = 0;
    for (const item of placedItems) {
      if (!isStaffEmployee(item)) continue;
      const entry = this.ensureEntry(item.id);
      if (entry.phase !== 'at_desk') {
        activeWanderCount++;
      }
    }

    for (const item of placedItems) {
      if (!isStaffEmployee(item)) continue;
      const entry = this.ensureEntry(item.id);

      // Update dwelling countdown
      if (entry.phase === 'dwelling') {
        if (item.status && item.status !== 'idle') {
          const needReturn = this.interruptForStatusChange(item.id, item.status);
          if (needReturn) walkBackToDesk(item.id);
          continue;
        }
        entry.dwellRemainingSec -= dt;
        if (entry.dwellRemainingSec <= 0) {
          this.startReturn(item.id);
          walkBackToDesk(item.id);
        }
        continue;
      }

      if (entry.phase === 'walking_out' || entry.phase === 'returning') {
        continue;
      }

      // Phase === 'at_desk': only accumulate idle timer while truly seated & idle without tasks/meetings
      const sit = sitStates.get(item.id);
      const isSeatedIdle = item.status === 'idle' && sit === 'seated_idle' && !agentPaths.has(item.id) && !meetingAgents.includes(item.id);
      if (!isSeatedIdle) {
        entry.idleElapsedSec = 0;
        continue;
      }

      entry.idleElapsedSec += dt;
      if (entry.idleElapsedSec >= entry.nextBreakAtSec && activeWanderCount < MAX_CONCURRENT_WANDERERS) {
        const av = avatars.get(item.id);
        if (!av) continue;
        const req = this.pickDestinationForAgent(item, av.position, placedItems, avatars);
        if (req && startWanderWalk(req)) {
          this.startWalk(item.id, req);
          activeWanderCount++;
        } else {
          // Back off slightly if no destination currently reachable
          entry.idleElapsedSec = Math.max(0, entry.nextBreakAtSec - 12);
        }
      }
    }
  }

  public getSnapshots(placedItems: PlacedItemMeta[]): IdleBehaviorAgentSnapshot[] {
    const out: IdleBehaviorAgentSnapshot[] = [];
    for (const item of placedItems) {
      if (!isStaffEmployee(item) || !item.role) continue;
      const e = this.ensureEntry(item.id);
      out.push({
        id: item.id,
        name: item.name || item.role,
        phase: e.phase,
        idleElapsedSec: Number(e.idleElapsedSec.toFixed(1)),
        nextBreakAtSec: Number(e.nextBreakAtSec.toFixed(1)),
        dwellRemainingSec: Number(e.dwellRemainingSec.toFixed(1)),
        walksCompleted: e.walksCompleted,
        lastDestination: e.lastDestination,
        pendingTaskStatus: e.pendingTaskStatus,
      });
    }
    return out;
  }
}
