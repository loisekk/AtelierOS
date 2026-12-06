import * as THREE from 'three';
import { WORLD } from './SpatialConfig';
import { inferRoomId3D } from '../../simulation/doorGraph';
import { buildWorkstationSpec } from '../../simulation/orientation';
import type { BoxXZ, RoomId, SitAnimationState, WorkstationSpec } from '../../simulation/types';

export interface WorkstationAnchor {
  id: string;
  position: THREE.Vector3;
  occupied: boolean;
  manual?: boolean;
  rotY?: number;
  deskItemId?: string;
  spec: WorkstationSpec;
}

export class WorkstationRegistry {
  private anchors: WorkstationAnchor[] = [];
  private cachedSpecs: WorkstationSpec[] | null = null;
  private desksGroup: THREE.Group;

  constructor(_buildingRoot: THREE.Object3D, floorGroup: THREE.Group) {
    this.desksGroup = floorGroup;
    void this.desksGroup;
  }

  private toAnchor(spec: WorkstationSpec): WorkstationAnchor {
    return {
      id: spec.id,
      position: new THREE.Vector3(spec.deskPosition.x, spec.deskPosition.y, spec.deskPosition.z),
      occupied: spec.occupied,
      manual: spec.manual,
      rotY: spec.deskOrientationRad,
      deskItemId: spec.deskItemId,
      spec,
    };
  }

  /**
   * Register a workstation/desk anchor with full monitor, chair, seat, and facing metadata.
   */
  registerManualWorkstation(
    position: THREE.Vector3,
    rotY = 0,
    deskItemId?: string,
    opts?: {
      deskType?: string;
      roomId?: RoomId;
      label?: string;
      roleHint?: string;
      manual?: boolean;
    },
  ): string {
    const id = `ws_${this.anchors.length}_${position.x.toFixed(1)}_${position.z.toFixed(1)}`;
    const roomId = opts?.roomId ?? inferRoomId3D(position.x, position.z);
    const deskType = opts?.deskType ?? 'workstation_set';
    const spec = buildWorkstationSpec({
      id,
      roomId,
      label: opts?.label ?? `${roomId} Workstation`,
      roleHint: opts?.roleHint,
      deskType,
      deskItemId,
      deskPosition: { x: position.x, y: position.y || WORLD.floorY, z: position.z },
      deskOrientationRad: rotY,
      manual: opts?.manual ?? true,
    });
    this.anchors.push(this.toAnchor(spec));
    this.cachedSpecs = null;
    return id;
  }

  getAllWorkstations(): WorkstationSpec[] {
    if (!this.cachedSpecs) {
      this.cachedSpecs = this.anchors.map((a) => a.spec);
    }
    return this.cachedSpecs;
  }

  getAllAnchors(): WorkstationAnchor[] {
    return [...this.anchors];
  }

  getById(id: string): WorkstationAnchor | null {
    return this.anchors.find((a) => a.id === id) ?? null;
  }

  getByDeskItemId(deskItemId: string): WorkstationAnchor | null {
    return this.anchors.find((a) => a.deskItemId === deskItemId) ?? null;
  }

  getByAgentId(agentId: string): WorkstationAnchor | null {
    return this.anchors.find((a) => a.spec.occupiedByAgentId === agentId) ?? null;
  }

  getAvailableWorkstation(preferMonitor = true): WorkstationAnchor | null {
    if (preferMonitor) {
      const monWs = this.anchors.find((a) => !a.occupied && a.spec.hasMonitor);
      if (monWs) return monWs;
    }
    return this.anchors.find((a) => !a.occupied) ?? null;
  }

  findBestWorkstationNear(
    pos: { x: number; z: number },
    maxDist = 2.4,
    preferUnoccupied = true,
  ): WorkstationAnchor | null {
    let best: WorkstationAnchor | null = null;
    let bestScore = Infinity;
    for (const a of this.anchors) {
      if (preferUnoccupied && a.occupied) continue;
      // Match against either deskPosition or chairPosition/seatAnchor
      const dDesk = Math.hypot(a.spec.deskPosition.x - pos.x, a.spec.deskPosition.z - pos.z);
      const dSeat = Math.hypot(a.spec.seatAnchor.x - pos.x, a.spec.seatAnchor.z - pos.z);
      const d = Math.min(dDesk, dSeat);
      if (d <= maxDist && d < bestScore) {
        bestScore = d;
        best = a;
      }
    }
    if (!best && preferUnoccupied) {
      return this.findBestWorkstationNear(pos, maxDist, false);
    }
    return best;
  }

  claimWorkstation(id: string, agentId: string): WorkstationAnchor | null {
    const target = this.anchors.find((a) => a.id === id);
    if (!target) return null;
    // Release any previous seat held by the same agent first
    this.releaseWorkstationByAgent(agentId);
    target.occupied = true;
    target.spec.occupied = true;
    target.spec.occupiedByAgentId = agentId;
    this.cachedSpecs = null;
    return target;
  }

  releaseWorkstation(id: string): void {
    const a = this.anchors.find((anchor) => anchor.id === id);
    if (a) {
      a.occupied = false;
      a.spec.occupied = false;
      a.spec.occupiedByAgentId = null;
      a.spec.sitAnimationState = 'seated_idle';
      this.cachedSpecs = null;
    }
  }

  releaseWorkstationByAgent(agentId: string): void {
    for (const a of this.anchors) {
      if (a.spec.occupiedByAgentId === agentId) {
        a.occupied = false;
        a.spec.occupied = false;
        a.spec.occupiedByAgentId = null;
        a.spec.sitAnimationState = 'walking_away';
        this.cachedSpecs = null;
      }
    }
  }

  setSitStateByAgent(agentId: string, state: SitAnimationState): void {
    for (const a of this.anchors) {
      if (a.spec.occupiedByAgentId === agentId) {
        a.spec.sitAnimationState = state;
      }
    }
  }

  removeWorkstation(id: string): void {
    const idx = this.anchors.findIndex((a) => a.id === id);
    if (idx !== -1) {
      this.anchors.splice(idx, 1);
      this.cachedSpecs = null;
    }
  }

  setRotByDesk(deskItemId: string, rotY: number): void {
    const a = this.anchors.find((anchor) => anchor.deskItemId === deskItemId);
    if (!a) return;
    a.rotY = rotY;
    const prevOcc = a.occupied;
    const prevAgent = a.spec.occupiedByAgentId;
    const prevSit = a.spec.sitAnimationState;
    const rebuilt = buildWorkstationSpec({
      id: a.id,
      roomId: a.spec.roomId,
      label: a.spec.label,
      roleHint: a.spec.roleHint,
      deskType: a.spec.deskType,
      deskItemId: a.deskItemId,
      deskPosition: a.spec.deskPosition,
      deskOrientationRad: rotY,
      occupied: prevOcc,
      occupiedByAgentId: prevAgent,
      manual: a.manual,
      sitAnimationState: prevSit,
    });
    a.spec = rebuilt;
    this.cachedSpecs = null;
  }

  updateDeskTransform(deskItemId: string, position: THREE.Vector3, rotY: number): void {
    const a = this.anchors.find((anchor) => anchor.deskItemId === deskItemId);
    if (!a) return;
    a.position.copy(position);
    a.rotY = rotY;
    a.spec = buildWorkstationSpec({
      id: a.id,
      roomId: inferRoomId3D(position.x, position.z),
      label: a.spec.label,
      roleHint: a.spec.roleHint,
      deskType: a.spec.deskType,
      deskItemId: a.deskItemId,
      deskPosition: { x: position.x, y: position.y, z: position.z },
      deskOrientationRad: rotY,
      occupied: a.occupied,
      occupiedByAgentId: a.spec.occupiedByAgentId,
      manual: a.manual,
      sitAnimationState: a.spec.sitAnimationState,
    });
    this.cachedSpecs = null;
  }

  removeByDesk(deskItemId: string): void {
    const idx = this.anchors.findIndex((anchor) => anchor.deskItemId === deskItemId);
    if (idx !== -1) {
      this.anchors.splice(idx, 1);
      this.cachedSpecs = null;
    }
  }

  getCollisionFootprints(): Array<{ id: string; box: BoxXZ; roomId: RoomId }> {
    return this.anchors.map((a) => ({
      id: a.deskItemId ?? a.id,
      box: a.spec.collisionFootprint,
      roomId: a.spec.roomId,
    }));
  }

  dispose(): void {
    this.anchors = [];
    this.cachedSpecs = null;
  }
}
