import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlacedItemMeta } from '../../ai-agents/types';
import type { RoomId, WorkstationSpec } from '../../simulation/types';
import { AUTHORITATIVE_DOORS } from '../../simulation/doorGraph';
import { BRAIN_ANCHOR, ROOM_ZONES } from '../architecture/SpatialConfig';
import { WallSurfaceIndex } from '../architecture/WallSurfaceIndex';
import { isAgentOnDuty } from '../../simulation/shiftSchedule';
import { mergeStaticGroupByMaterial } from '../engine/StaticBatcher';

interface WallProbeCandidate {
  probeX: number;
  probeZ: number;
  dirX: number;
  dirZ: number;
  len?: number;
}

interface LedLuminaireSpec {
  roomId: RoomId;
  wallCandidates: readonly WallProbeCandidate[];
  fallbackX: number;
  fallbackZ: number;
  fallbackRotY: number;
  len: number;
  lightX: number;
  lightZ: number;
  safetyMinGlow: number;
  priorityBoost: number;
}

interface BuiltLuminaire {
  spec: LedLuminaireSpec;
  group: THREE.Group;
  diffuserMat: THREE.MeshStandardMaterial;
  currentLevel: number;
}

interface CorridorStripSpec {
  id: string;
  x: number;
  z: number;
  len: number;
  rotY: number;
}

interface TaskBarEntry {
  group: THREE.Group;
  diffuserMat: THREE.MeshStandardMaterial;
}

export interface LightingZoneMetrics {
  isNightMode: boolean;
  nightFactor: number;
  activeRoomIds: RoomId[];
  dimmedRoomIds: RoomId[];
  pooledPointLightsUsed: number;
  activeNightShiftAgents: number;
  ledFixturesCount: number;
  trofferFixturesCount: number;
  corridorSafetyStripsCount: number;
  activeWorkstationTaskLights: number;
}

const POOL_SIZE = 5;
const SCONCE_MOUNT_REL_Y = 2.18;

const ROOM_LED_SPECS: readonly LedLuminaireSpec[] = [
  {
    roomId: 'home_workspace',
    wallCandidates: [
      { probeX: -11.4, probeZ: 12.2, dirX: 1, dirZ: 0 },
      { probeX: -12.6, probeZ: 7.4, dirX: 0, dirZ: -1 },
      { probeX: -19.5, probeZ: 15.2, dirX: 0, dirZ: 1 },
    ],
    fallbackX: -10.22,
    fallbackZ: 12.2,
    fallbackRotY: -Math.PI / 2,
    len: 1.18,
    lightX: -15.6,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'showcase',
    wallCandidates: [
      { probeX: -11.4, probeZ: -12.2, dirX: 1, dirZ: 0 },
      { probeX: -13.0, probeZ: -8.0, dirX: 0, dirZ: 1 },
      { probeX: -19.5, probeZ: -15.2, dirX: 0, dirZ: -1 },
    ],
    fallbackX: -10.22,
    fallbackZ: -12.2,
    fallbackRotY: -Math.PI / 2,
    len: 1.18,
    lightX: -15.6,
    lightZ: -11.6,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'agent_space',
    wallCandidates: [
      { probeX: -8.6, probeZ: 11.6, dirX: -1, dirZ: 0 },
      { probeX: -4.1, probeZ: 11.6, dirX: 1, dirZ: 0 },
      { probeX: -6.4, probeZ: 8.0, dirX: 0, dirZ: -1 },
    ],
    fallbackX: -9.85,
    fallbackZ: 11.6,
    fallbackRotY: Math.PI / 2,
    len: 1.16,
    lightX: -6.4,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'office_floor',
    wallCandidates: [
      { probeX: -8.6, probeZ: -12.0, dirX: -1, dirZ: 0 },
      { probeX: -4.1, probeZ: -12.0, dirX: 1, dirZ: 0 },
      { probeX: -6.4, probeZ: -8.4, dirX: 0, dirZ: 1 },
    ],
    fallbackX: -9.85,
    fallbackZ: -12.0,
    fallbackRotY: Math.PI / 2,
    len: 1.16,
    lightX: -6.4,
    lightZ: -11.6,
    safetyMinGlow: 0.12,
    priorityBoost: 2,
  },
  {
    roomId: 'command_hub',
    wallCandidates: [
      { probeX: 8.6, probeZ: -2.0, dirX: 1, dirZ: 0 },
      { probeX: 8.6, probeZ: 2.0, dirX: 1, dirZ: 0 },
      { probeX: 6.4, probeZ: -2.6, dirX: 0, dirZ: -1 },
    ],
    fallbackX: 9.92,
    fallbackZ: -2.0,
    fallbackRotY: -Math.PI / 2,
    len: 1.14,
    lightX: 5.8,
    lightZ: -0.4,
    safetyMinGlow: 0.24,
    priorityBoost: 3,
  },
  {
    roomId: 'meeting_room',
    wallCandidates: [
      { probeX: 13.8, probeZ: -2.6, dirX: 0, dirZ: -1 },
      { probeX: 13.8, probeZ: 2.6, dirX: 0, dirZ: 1 },
      { probeX: 11.4, probeZ: -2.2, dirX: -1, dirZ: 0 },
    ],
    fallbackX: 13.8,
    fallbackZ: -3.72,
    fallbackRotY: 0,
    len: 1.14,
    lightX: 13.2,
    lightZ: -0.3,
    safetyMinGlow: 0.06,
    priorityBoost: 0,
  },
  {
    roomId: 'knowledge_hub',
    wallCandidates: [
      { probeX: 14.2, probeZ: 8.2, dirX: 0, dirZ: -1 },
      { probeX: 4.8, probeZ: 8.2, dirX: 0, dirZ: -1 },
      { probeX: 3.1, probeZ: 14.4, dirX: -1, dirZ: 0 },
    ],
    fallbackX: 14.2,
    fallbackZ: 6.45,
    fallbackRotY: 0,
    len: 1.18,
    lightX: 12.2,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
  },
  {
    roomId: 'ai_club',
    wallCandidates: [
      { probeX: 14.2, probeZ: -8.6, dirX: 0, dirZ: 1 },
      { probeX: 4.8, probeZ: -8.6, dirX: 0, dirZ: 1 },
      { probeX: 3.1, probeZ: -14.6, dirX: -1, dirZ: 0 },
    ],
    fallbackX: 14.2,
    fallbackZ: -7.15,
    fallbackRotY: Math.PI,
    len: 1.18,
    lightX: 12.2,
    lightZ: -11.5,
    safetyMinGlow: 0.10,
    priorityBoost: 0,
  },
  {
    roomId: 'reception',
    wallCandidates: [
      { probeX: 17.6, probeZ: 2.25, dirX: -1, dirZ: 0 },
      { probeX: 17.6, probeZ: -2.35, dirX: -1, dirZ: 0 },
      { probeX: 19.8, probeZ: 3.2, dirX: 1, dirZ: 0 },
    ],
    fallbackX: 16.62,
    fallbackZ: 2.25,
    fallbackRotY: Math.PI / 2,
    len: 0.96,
    lightX: 18.5,
    lightZ: 0.0,
    safetyMinGlow: 0.65,
    priorityBoost: 4,
  },
];

const CORRIDOR_SAFETY_STRIPS: readonly CorridorStripSpec[] = [
  { id: 'spine_east', x: 1.48, z: -1.4, len: 7.0, rotY: Math.PI / 2 },
  { id: 'hall_ne', x: 5.4, z: -5.85, len: 4.2, rotY: 0 },
  { id: 'hall_se', x: 5.4, z: 5.45, len: 4.2, rotY: 0 },
  { id: 'reception_threshold', x: 17.15, z: 0.2, len: 3.0, rotY: Math.PI / 2 },
];

/**
 * Commercial Office Architectural Wall-Sconce & Lighting Zone Manager.
 * Installs sleek wall-anchored architectural linear sconces directly on solid masonry
 * interior walls via WallSurfaceIndex (zero mid-air floating bars over cutaway rooms),
 * low-glare corridor plinth safety strips, and active workstation task-lighting bars,
 * synced cleanly to true building floorY within a strict 5-light GPU budget.
 */
export class LightingZoneManager {
  public readonly group = new THREE.Group();
  private floorY: number;
  private readonly luminaires: BuiltLuminaire[] = [];
  private readonly wallSconcesGroup = new THREE.Group();
  private readonly lightPool: THREE.PointLight[] = [];
  private readonly porticoGroup = new THREE.Group();
  private readonly porticoStripMat: THREE.MeshStandardMaterial;
  private readonly corridorSafetyMat: THREE.MeshStandardMaterial;
  private readonly housingMat: THREE.MeshStandardMaterial;
  private readonly taskBarHousingGeo: THREE.BufferGeometry;
  private readonly taskLightsGroup = new THREE.Group();
  private readonly taskBars = new Map<string, TaskBarEntry>();
  private mountedSconcesCount = 0;

  // Scratch collections reused in update() / syncWorkstationTaskLights() to eliminate per-tick allocations
  private readonly roomZoneSet = new Set<RoomId>(ROOM_ZONES.map((z) => z.id));
  private readonly activeByRoomScratch = new Map<RoomId, number>();
  private readonly activeRoomsScratch: RoomId[] = [];
  private readonly dimmedRoomsScratch: RoomId[] = [];
  private readonly rankedCandidatesScratch: Array<{ lum: BuiltLuminaire; score: number; target: number }> = [];
  private readonly activeDeskIdsScratch = new Set<string>();
  private readonly agentByIdScratch = new Map<string, PlacedItemMeta>();

  private lastMetrics: LightingZoneMetrics = {
    isNightMode: false,
    nightFactor: 0,
    activeRoomIds: [],
    dimmedRoomIds: [],
    pooledPointLightsUsed: 0,
    activeNightShiftAgents: 0,
    ledFixturesCount: 0,
    trofferFixturesCount: 0,
    corridorSafetyStripsCount: 0,
    activeWorkstationTaskLights: 0,
  };

  constructor(scene: THREE.Scene, floorY: number) {
    this.floorY = floorY;
    this.group.name = 'AtelierLightingZones';
    this.group.position.y = floorY;

    this.housingMat = new THREE.MeshStandardMaterial({
      color: 0x3A3128,
      roughness: 0.34,
      metalness: 0.72,
    });

    const gVisor = new THREE.BoxGeometry(0.56, 0.024, 0.044);
    gVisor.translate(0, 0.012, 0);
    const gArm = new THREE.BoxGeometry(0.10, 0.036, 0.036);
    gArm.translate(0, -0.008, -0.026);
    const gJaw = new THREE.BoxGeometry(0.12, 0.042, 0.028);
    gJaw.translate(0, -0.024, -0.036);
    const mergedTaskHousing = mergeGeometries([gVisor, gArm, gJaw], false) ?? new THREE.BoxGeometry(0.56, 0.06, 0.06);
    gVisor.dispose();
    gArm.dispose();
    gJaw.dispose();
    mergedTaskHousing.userData.sharedAsset = true;
    this.taskBarHousingGeo = mergedTaskHousing;

    this.wallSconcesGroup.name = 'WallMountedSconces';
    this.group.add(this.wallSconcesGroup);
    this.buildInitialLuminaires();

    // Flush low-profile corridor plinth guide strips (emissive only at dusk/night)
    this.corridorSafetyMat = new THREE.MeshStandardMaterial({
      color: 0x4A3A28,
      emissive: 0xFFCE8A,
      emissiveIntensity: 0,
      roughness: 0.35,
      metalness: 0.15,
    });
    for (const c of CORRIDOR_SAFETY_STRIPS) {
      const stripGroup = new THREE.Group();
      stripGroup.name = `corridor_safety_${c.id}`;
      stripGroup.position.set(c.x, 0.016, c.z);
      stripGroup.rotation.y = c.rotY;

      const trim = new THREE.Mesh(new THREE.BoxGeometry(c.len, 0.014, 0.036), this.housingMat);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(c.len - 0.06, 0.010, 0.042), this.corridorSafetyMat);
      lens.position.y = 0.004;
      stripGroup.add(trim, lens);
      this.group.add(stripGroup);
    }

    // Reception flanking entrance wall sconces (anchored to solid portico masonry piers, never mid-air)
    this.porticoStripMat = new THREE.MeshStandardMaterial({
      color: 0xF8F4ED,
      emissive: 0xFFDDA8,
      emissiveIntensity: 0,
      roughness: 0.28,
    });
    this.porticoGroup.name = 'ReceptionPorticoSconces';
    this.group.add(this.porticoGroup);

    // Workstation task-lighting group (synced cleanly per occupied desk)
    this.taskLightsGroup.name = 'WorkstationTaskLights';
    this.group.add(this.taskLightsGroup);

    // Fixed WebGL-safe PointLight pool (strict <= 5 dynamic interior point lights)
    for (let i = 0; i < POOL_SIZE; i++) {
      const pl = new THREE.PointLight(0xFFE7C2, 0, 16.5, 1.65);
      pl.castShadow = false;
      pl.visible = false;
      pl.name = `pooled_room_led_${i}`;
      pl.position.set(0, 2.28, 0);
      this.group.add(pl);
      this.lightPool.push(pl);
    }

    scene.add(this.group);
  }

  private createSconceMesh(len: number, diffuserMat: THREE.MeshStandardMaterial): THREE.Group {
    const sconce = new THREE.Group();
    const housing = new THREE.Mesh(new THREE.BoxGeometry(len, 0.056, 0.072), this.housingMat);
    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(len - 0.10, 0.022, 0.058), diffuserMat);
    diffuser.position.set(0, -0.024, 0.008);
    diffuser.userData.isLuminaireDiffuser = true;
    sconce.add(housing, diffuser);
    return sconce;
  }

  private buildInitialLuminaires(): void {
    this.luminaires.length = 0;
    this.wallSconcesGroup.clear();
    for (const spec of ROOM_LED_SPECS) {
      const diffuserMat = new THREE.MeshStandardMaterial({
        color: 0xEFE6D8,
        emissive: 0xFFE3B8,
        emissiveIntensity: 0,
        roughness: 0.26,
        metalness: 0.06,
      });
      const fixture = this.createSconceMesh(spec.len, diffuserMat);
      fixture.name = `wall_sconce_${spec.roomId}`;
      // Provisional position until attachWallLuminaires snaps onto real masonry wall faces
      fixture.position.set(spec.fallbackX, SCONCE_MOUNT_REL_Y, spec.fallbackZ);
      fixture.rotation.y = spec.fallbackRotY;
      fixture.visible = false;
      this.wallSconcesGroup.add(fixture);

      this.luminaires.push({
        spec,
        group: fixture,
        diffuserMat,
        currentLevel: 0.2,
      });
    }
  }

  /**
   * Probes actual GLB sandstone masonry via WallSurfaceIndex and anchors each room's
   * architectural sconce + Reception pier sconces directly against solid walls
   * (strictly avoiding doors, windows, wall screens, and Brain Core curves).
   */
  public attachWallLuminaires(
    wallIndex: WallSurfaceIndex,
    screenPositions: Array<{ x: number; z: number }>,
  ): void {
    const yWorld = this.floorY + SCONCE_MOUNT_REL_Y;
    const tangent = new THREE.Vector3();
    let mounted = 0;

    const findValidWallHit = (cand: WallProbeCandidate, sconceLen: number, roomId: RoomId) => {
      const len = cand.len ?? sconceLen;
      const dir = new THREE.Vector2(cand.dirX, cand.dirZ).normalize();
      tangent.set(-dir.y, 0, dir.x);
      const center = wallIndex.raycastHorizontal(cand.probeX, yWorld, cand.probeZ, dir.x, dir.y, 3.2);
      if (!center || center.dist < 0.22 || Math.abs(center.normal.y) > 0.25) return null;

      // Normal must face back toward room interior probe
      if (center.normal.x * -dir.x + center.normal.z * -dir.y < 0.72) return null;

      // Require continuous masonry across the sconce span & vertical clearance
      const hw = len * 0.45;
      const left = wallIndex.raycastHorizontal(
        cand.probeX + tangent.x * hw,
        yWorld,
        cand.probeZ + tangent.z * hw,
        dir.x,
        dir.y,
        3.2,
      );
      const right = wallIndex.raycastHorizontal(
        cand.probeX - tangent.x * hw,
        yWorld,
        cand.probeZ - tangent.z * hw,
        dir.x,
        dir.y,
        3.2,
      );
      const low = wallIndex.raycastHorizontal(cand.probeX, yWorld - 0.16, cand.probeZ, dir.x, dir.y, 3.2);
      const high = wallIndex.raycastHorizontal(cand.probeX, yWorld + 0.16, cand.probeZ, dir.x, dir.y, 3.2);

      if (!left || !right || !low || !high) return null;
      if (
        Math.abs(left.dist - center.dist) > 0.14 ||
        Math.abs(right.dist - center.dist) > 0.14 ||
        Math.abs(low.dist - center.dist) > 0.14 ||
        Math.abs(high.dist - center.dist) > 0.14
      ) {
        return null;
      }

      const wx = center.point.x;
      const wz = center.point.z;
      const zone = ROOM_ZONES.find((z) => z.id === roomId);
      if (zone) {
        const inX = wx + center.normal.x * 0.22;
        const inZ = wz + center.normal.z * 0.22;
        if (inX < zone.minX - 0.4 || inX > zone.maxX + 0.4 || inZ < zone.minZ - 0.4 || inZ > zone.maxZ + 0.4) {
          return null;
        }
      }
      if (Math.hypot(wx - BRAIN_ANCHOR.x, wz - BRAIN_ANCHOR.z) < 6.4) return null;
      if (
        AUTHORITATIVE_DOORS.some(
          (dr) => dr.pos3D.mode !== 'removed' && Math.hypot(wx - dr.pos3D.x, wz - dr.pos3D.z) < 1.35,
        )
      ) {
        return null;
      }
      if (screenPositions.some((sp) => Math.hypot(wx - sp.x, wz - sp.z) < 1.85)) return null;

      return { hit: center, len };
    };

    for (const lum of this.luminaires) {
      let placed = false;
      for (const cand of lum.spec.wallCandidates) {
        const res = findValidWallHit(cand, lum.spec.len, lum.spec.roomId);
        if (!res) continue;
        const { hit, len } = res;
        lum.group.position.set(
          hit.point.x + hit.normal.x * 0.042,
          SCONCE_MOUNT_REL_Y,
          hit.point.z + hit.normal.z * 0.042,
        );
        lum.group.rotation.y = Math.atan2(hit.normal.x, hit.normal.z);
        if (Math.abs(len - lum.spec.len) > 0.05) {
          lum.group.scale.x = len / lum.spec.len;
        } else {
          lum.group.scale.x = 1;
        }
        lum.group.visible = true;
        placed = true;
        mounted++;
        break;
      }
      if (!placed) {
        lum.group.visible = false;
      }
    }

    // Mount compact vertical architectural sconces flanking Reception on solid interior piers
    this.porticoGroup.clear();
    const pierProbes: readonly WallProbeCandidate[] = [
      { probeX: 17.6, probeZ: -1.4, dirX: -1, dirZ: 0, len: 0.42 },
      { probeX: 17.6, probeZ: 1.4, dirX: -1, dirZ: 0, len: 0.42 },
    ];
    for (let i = 0; i < pierProbes.length; i++) {
      const p = pierProbes[i];
      const dir = new THREE.Vector2(p.dirX, p.dirZ).normalize();
      const hit = wallIndex.raycastHorizontal(p.probeX, yWorld, p.probeZ, dir.x, dir.y, 3.0);
      if (hit && hit.dist > 0.25 && Math.abs(hit.normal.y) <= 0.25) {
        const sconce = new THREE.Group();
        sconce.name = `reception_pier_sconce_${i}`;
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.075), this.housingMat);
        const lens = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.48, 0.082), this.porticoStripMat);
        lens.position.z = 0.008;
        sconce.add(body, lens);
        sconce.position.set(
          hit.point.x + hit.normal.x * 0.042,
          SCONCE_MOUNT_REL_Y - 0.12,
          hit.point.z + hit.normal.z * 0.042,
        );
        sconce.rotation.y = Math.atan2(hit.normal.x, hit.normal.z);
        this.porticoGroup.add(sconce);
      }
    }

    this.mountedSconcesCount = mounted;

    // Merge static sconce housings, corridor safety strips, and portico bezels into ~3 draw calls
    mergeStaticGroupByMaterial(this.group, {
      shouldSkipObject: (obj) =>
        obj === this.taskLightsGroup ||
        obj.userData.isLuminaireDiffuser === true ||
        obj.userData.mergedFromStatic === true,
    });
  }

  /** Aligns all architectural fixtures & pooled lights cleanly once building floorY resolves. */
  public syncFloorY(floorY: number): void {
    this.floorY = floorY;
    this.group.position.y = floorY;
  }

  private syncWorkstationTaskLights(
    placedItems: PlacedItemMeta[],
    workstations: WorkstationSpec[],
    minutesOfDay: number,
    duskBoost: number,
    isNightMode: boolean,
  ): number {
    const activeDeskIds = this.activeDeskIdsScratch;
    activeDeskIds.clear();
    const agentById = this.agentByIdScratch;
    agentById.clear();
    for (const item of placedItems) {
      if (item.role) agentById.set(item.id, item);
    }

    let litCount = 0;
    for (const ws of workstations) {
      if (!ws.hasMonitor) continue;
      const occupant = ws.occupiedByAgentId ? agentById.get(ws.occupiedByAgentId) : undefined;
      const onDuty = occupant ? isAgentOnDuty(occupant, minutesOfDay) : false;
      const isActive = Boolean(
        occupant &&
          onDuty &&
          (occupant.status === 'working' ||
            occupant.status === 'celebrate' ||
            (isNightMode && occupant.status !== 'on_leave')),
      );

      let entry = this.taskBars.get(ws.id);
      if (!entry) {
        const g = new THREE.Group();
        g.name = `ws_task_bar_${ws.id}`;
        const housing = new THREE.Mesh(this.taskBarHousingGeo, this.housingMat);
        const diffuserMat = new THREE.MeshStandardMaterial({
          color: 0xF5EFE6,
          emissive: 0xFFE3B3,
          emissiveIntensity: 0,
          roughness: 0.25,
          metalness: 0.05,
        });
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.014, 0.030), diffuserMat);
        bar.position.y = -0.005;
        g.add(housing, bar);
        this.taskLightsGroup.add(g);
        entry = { group: g, diffuserMat };
        this.taskBars.set(ws.id, entry);
      }

      const localMonY = ws.monitorPosition.y - this.floorY;
      const mountY = Math.max(0.95, localMonY + 0.195);
      entry.group.position.set(ws.monitorPosition.x, mountY, ws.monitorPosition.z);
      entry.group.rotation.y = ws.deskOrientationRad;

      // Suppress emissive task glow in bright daytime so hardware looks natural
      const targetEmissive = duskBoost <= 0.01
        ? 0
        : isActive
          ? duskBoost * 1.45
          : isNightMode
            ? 0.04
            : 0;
      entry.diffuserMat.emissiveIntensity = targetEmissive;

      if (isActive) {
        activeDeskIds.add(ws.id);
        litCount++;
      }
    }

    for (const [id, entry] of this.taskBars.entries()) {
      const stillExists = workstations.some((ws) => ws.id === id && ws.hasMonitor);
      entry.group.visible = stillExists;
      if (!activeDeskIds.has(id) && !stillExists) {
        entry.diffuserMat.emissiveIntensity = 0;
      }
    }

    return litCount;
  }

  public update(
    dt: number,
    nightFactor: number,
    minutesOfDay: number,
    placedItems: PlacedItemMeta[],
    resolveRoomId: (x: number, z: number) => RoomId | null,
    workstations: WorkstationSpec[] = [],
  ): LightingZoneMetrics {
    const activeByRoom = this.activeByRoomScratch;
    activeByRoom.clear();
    let nightWorkers = 0;

    for (const item of placedItems) {
      if (!item.role) continue;
      if (!isAgentOnDuty(item, minutesOfDay)) continue;
      nightWorkers++;
      const rid = resolveRoomId(item.position.x, item.position.z);
      if (rid) activeByRoom.set(rid, (activeByRoom.get(rid) ?? 0) + 1);
    }

    const isNightMode = nightFactor >= 0.35;
    const duskBoost = THREE.MathUtils.clamp((nightFactor - 0.12) / 0.88, 0, 1);
    const smoothRate = Math.min(1, dt * 4.5);

    const activeRooms = this.activeRoomsScratch;
    activeRooms.length = 0;
    const dimmedRooms = this.dimmedRoomsScratch;
    dimmedRooms.length = 0;
    const rankedCandidates = this.rankedCandidatesScratch;
    rankedCandidates.length = 0;

    for (const lum of this.luminaires) {
      const rid = lum.spec.roomId;
      const onDutyCount = activeByRoom.get(rid) ?? 0;
      const isLit = onDutyCount > 0 || rid === 'reception';
      if (isLit) activeRooms.push(rid);
      else dimmedRooms.push(rid);

      const occupiedTarget = isNightMode ? 1.0 : 0.35;
      const unoccupiedTarget = isNightMode ? lum.spec.safetyMinGlow : 0.22;
      const targetLevel = isLit ? occupiedTarget : unoccupiedTarget;

      lum.currentLevel += (targetLevel - lum.currentLevel) * smoothRate;

      // Wall sconces stay off in bright daytime (duskBoost == 0) and glow warmly at dusk/night
      const beamEmissive = duskBoost <= 0.01
        ? 0
        : duskBoost * (0.28 + lum.currentLevel * 1.55);
      lum.diffuserMat.emissiveIntensity = beamEmissive;

      const occupiedFactor = onDutyCount > 0 ? 10 + onDutyCount * 3 : 0;
      const score = (isLit ? 5 : 0) + occupiedFactor + lum.spec.priorityBoost + (this.roomZoneSet.has(rid) ? 0.1 : 0);
      rankedCandidates.push({ lum, score, target: lum.currentLevel });
    }

    this.porticoStripMat.emissiveIntensity = duskBoost <= 0.01 ? 0 : duskBoost * 1.55;
    this.corridorSafetyMat.emissiveIntensity = duskBoost <= 0.01 ? 0 : duskBoost * 0.48;

    const activeTaskLights = this.syncWorkstationTaskLights(
      placedItems,
      workstations,
      minutesOfDay,
      duskBoost,
      isNightMode,
    );

    rankedCandidates.sort((a, b) => b.score - a.score);
    let lightsUsed = 0;
    for (let i = 0; i < this.lightPool.length; i++) {
      const pl = this.lightPool[i];
      const cand = rankedCandidates[i];
      if (!cand || duskBoost < 0.08 || cand.target < 0.16) {
        pl.intensity = 0;
        pl.visible = false;
        continue;
      }
      pl.position.set(cand.lum.spec.lightX, 2.28, cand.lum.spec.lightZ);
      pl.intensity = duskBoost * cand.target * 6.2;
      pl.visible = pl.intensity > 0.001;
      lightsUsed++;
    }

    this.lastMetrics = {
      isNightMode,
      nightFactor: Number(nightFactor.toFixed(3)),
      activeRoomIds: [...activeRooms],
      dimmedRoomIds: [...dimmedRooms],
      pooledPointLightsUsed: lightsUsed,
      activeNightShiftAgents: nightWorkers,
      ledFixturesCount: this.mountedSconcesCount + this.porticoGroup.children.length,
      trofferFixturesCount: 0,
      corridorSafetyStripsCount: CORRIDOR_SAFETY_STRIPS.length,
      activeWorkstationTaskLights: activeTaskLights,
    };
    return this.lastMetrics;
  }

  public getMetrics(): LightingZoneMetrics {
    return this.lastMetrics;
  }

  public getFloorY(): number {
    return this.floorY;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!obj.geometry?.userData?.sharedAsset) obj.geometry?.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
    this.taskBarHousingGeo.dispose();
    this.taskBars.clear();
    this.group.parent?.remove(this.group);
  }
}
