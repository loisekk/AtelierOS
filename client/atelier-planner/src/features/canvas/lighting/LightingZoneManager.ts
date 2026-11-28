import * as THREE from 'three';
import type { PlacedItemMeta } from '../../ai-agents/types';
import type { RoomId, WorkstationSpec } from '../../simulation/types';
import { ROOM_ZONES } from '../architecture/SpatialConfig';
import { isAgentOnDuty } from '../../simulation/shiftSchedule';

interface LedLuminaireSpec {
  roomId: RoomId;
  x: number;
  z: number;
  len: number;
  rotY: number;
  lightX: number;
  lightZ: number;
  safetyMinGlow: number;
  priorityBoost: number;
  trofferOffset?: { dx: number; dz: number; rotY?: number };
}

interface BuiltLuminaire {
  spec: LedLuminaireSpec;
  group: THREE.Group;
  diffuserMat: THREE.MeshStandardMaterial;
  trofferDiffuserMat: THREE.MeshStandardMaterial | null;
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

const ROOM_LED_SPECS: readonly LedLuminaireSpec[] = [
  {
    roomId: 'home_workspace',
    x: -16.2,
    z: 9.2,
    len: 4.8,
    rotY: 0,
    lightX: -16.2,
    lightZ: 11.2,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
    trofferOffset: { dx: 0, dz: 2.6, rotY: 0 },
  },
  {
    roomId: 'showcase',
    x: -16.2,
    z: -9.2,
    len: 4.8,
    rotY: 0,
    lightX: -16.2,
    lightZ: -11.5,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
    trofferOffset: { dx: 0, dz: -2.6, rotY: 0 },
  },
  {
    roomId: 'agent_space',
    x: -6.4,
    z: 9.2,
    len: 4.4,
    rotY: 0,
    lightX: -6.4,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
    trofferOffset: { dx: 0, dz: 2.6, rotY: 0 },
  },
  {
    roomId: 'office_floor',
    x: -6.4,
    z: -9.2,
    len: 4.4,
    rotY: 0,
    lightX: -6.4,
    lightZ: -11.6,
    safetyMinGlow: 0.12,
    priorityBoost: 2,
    trofferOffset: { dx: 0, dz: -2.6, rotY: 0 },
  },
  {
    roomId: 'command_hub',
    x: 5.8,
    z: -3.2,
    len: 4.6,
    rotY: 0,
    lightX: 5.8,
    lightZ: -0.5,
    safetyMinGlow: 0.24,
    priorityBoost: 3,
    trofferOffset: { dx: -0.8, dz: 1.8, rotY: 0 },
  },
  {
    roomId: 'meeting_room',
    x: 13.3,
    z: -2.6,
    len: 3.4,
    rotY: 0,
    lightX: 13.3,
    lightZ: -0.5,
    safetyMinGlow: 0.06,
    priorityBoost: 0,
    trofferOffset: { dx: -0.4, dz: 1.8, rotY: Math.PI / 2 },
  },
  {
    roomId: 'knowledge_hub',
    x: 15.2,
    z: 9.2,
    len: 4.6,
    rotY: 0,
    lightX: 11.5,
    lightZ: 11.4,
    safetyMinGlow: 0.08,
    priorityBoost: 1,
    trofferOffset: { dx: -1.6, dz: 2.8, rotY: 0 },
  },
  {
    roomId: 'ai_club',
    x: 15.2,
    z: -9.2,
    len: 4.6,
    rotY: 0,
    lightX: 11.5,
    lightZ: -11.5,
    safetyMinGlow: 0.10,
    priorityBoost: 0,
    trofferOffset: { dx: -1.6, dz: -2.8, rotY: 0 },
  },
  {
    roomId: 'reception',
    x: 18.4,
    z: 0.0,
    len: 4.6,
    rotY: Math.PI / 2,
    lightX: 18.4,
    lightZ: 0.0,
    safetyMinGlow: 0.65,
    priorityBoost: 4,
    trofferOffset: { dx: 0.2, dz: 0, rotY: Math.PI / 2 },
  },
];

const CORRIDOR_SAFETY_STRIPS: readonly CorridorStripSpec[] = [
  { id: 'spine_west', x: -4.88, z: 0.0, len: 10.6, rotY: Math.PI / 2 },
  { id: 'spine_east', x: 1.45, z: -1.4, len: 7.4, rotY: Math.PI / 2 },
  { id: 'hall_ne', x: 5.4, z: -5.85, len: 4.4, rotY: 0 },
  { id: 'hall_se', x: 5.4, z: 5.45, len: 4.4, rotY: 0 },
  { id: 'reception_threshold', x: 17.15, z: 0.2, len: 3.2, rotY: Math.PI / 2 },
];

/**
 * Commercial Office Architectural LED Zone Manager.
 * Installs sleek linear anodized LED luminaires, commercial ceiling troffer panels,
 * low-glare corridor plinth safety strips, and active workstation task-lighting bars,
 * synced cleanly to true building floorY within a strict 5-light GPU budget.
 */
export class LightingZoneManager {
  public readonly group = new THREE.Group();
  private floorY: number;
  private readonly luminaires: BuiltLuminaire[] = [];
  private readonly lightPool: THREE.PointLight[] = [];
  private readonly porticoStripMat: THREE.MeshStandardMaterial;
  private readonly corridorSafetyMat: THREE.MeshStandardMaterial;
  private readonly housingMat: THREE.MeshStandardMaterial;
  private readonly taskLightsGroup = new THREE.Group();
  private readonly taskBars = new Map<string, TaskBarEntry>();
  private trofferCount = 0;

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
      color: 0x262930,
      roughness: 0.36,
      metalness: 0.78,
    });

    for (const spec of ROOM_LED_SPECS) {
      const fixture = new THREE.Group();
      fixture.name = `led_luminaire_${spec.roomId}`;
      fixture.position.set(spec.x, 2.86, spec.z);
      fixture.rotation.y = spec.rotY;

      const channel = new THREE.Mesh(
        new THREE.BoxGeometry(spec.len, 0.06, 0.16),
        this.housingMat,
      );
      channel.position.y = 0.025;
      fixture.add(channel);

      const diffuserMat = new THREE.MeshStandardMaterial({
        color: 0xF5F1EA,
        emissive: 0xFFE3B8,
        emissiveIntensity: 0.25,
        roughness: 0.25,
        metalness: 0.05,
      });
      const diffuser = new THREE.Mesh(
        new THREE.BoxGeometry(spec.len - 0.14, 0.028, 0.11),
        diffuserMat,
      );
      diffuser.position.y = -0.012;
      fixture.add(diffuser);
      this.group.add(fixture);

      let trofferDiffuserMat: THREE.MeshStandardMaterial | null = null;
      if (spec.trofferOffset) {
        const troffer = new THREE.Group();
        troffer.name = `ceiling_troffer_${spec.roomId}`;
        troffer.position.set(
          spec.x + spec.trofferOffset.dx,
          2.88,
          spec.z + spec.trofferOffset.dz,
        );
        troffer.rotation.y = spec.trofferOffset.rotY ?? 0;

        const bezel = new THREE.Mesh(
          new THREE.BoxGeometry(1.52, 0.042, 0.34),
          this.housingMat,
        );
        bezel.position.y = 0.016;
        troffer.add(bezel);

        trofferDiffuserMat = new THREE.MeshStandardMaterial({
          color: 0xFAF6EE,
          emissive: 0xFFE6BE,
          emissiveIntensity: 0.22,
          roughness: 0.22,
          metalness: 0.06,
        });
        // Dual low-glare louver diffuser strips
        for (const zOff of [-0.075, 0.075]) {
          const panel = new THREE.Mesh(
            new THREE.BoxGeometry(1.40, 0.018, 0.11),
            trofferDiffuserMat,
          );
          panel.position.set(0, -0.01, zOff);
          troffer.add(panel);
        }

        this.group.add(troffer);
        this.trofferCount++;
      }

      this.luminaires.push({
        spec,
        group: fixture,
        diffuserMat,
        trofferDiffuserMat,
        currentLevel: 0.2,
      });
    }

    // Continuous low-glare corridor plinth safety guide strips (emissive-only, 0 PointLights)
    this.corridorSafetyMat = new THREE.MeshStandardMaterial({
      color: 0x4A3A28,
      emissive: 0xFFCE8A,
      emissiveIntensity: 0.03,
      roughness: 0.35,
      metalness: 0.15,
    });
    for (const c of CORRIDOR_SAFETY_STRIPS) {
      const stripGroup = new THREE.Group();
      stripGroup.name = `corridor_safety_${c.id}`;
      stripGroup.position.set(c.x, 0.045, c.z);
      stripGroup.rotation.y = c.rotY;

      const trim = new THREE.Mesh(new THREE.BoxGeometry(c.len, 0.032, 0.045), this.housingMat);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(c.len - 0.06, 0.018, 0.052), this.corridorSafetyMat);
      lens.position.y = 0.004;
      stripGroup.add(trim, lens);
      this.group.add(stripGroup);
    }

    // Reception entrance facade architectural LED soffit strip
    this.porticoStripMat = new THREE.MeshStandardMaterial({
      color: 0xF8F4ED,
      emissive: 0xFFDDA8,
      emissiveIntensity: 0.2,
      roughness: 0.28,
    });
    const porticoHousing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 5.2), this.housingMat);
    porticoHousing.position.set(22.15, 3.05, 0);
    const porticoLens = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.03, 5.05), this.porticoStripMat);
    porticoLens.position.set(22.15, 3.01, 0);
    this.group.add(porticoHousing, porticoLens);

    // Workstation task-lighting group (synced cleanly per occupied desk)
    this.taskLightsGroup.name = 'WorkstationTaskLights';
    this.group.add(this.taskLightsGroup);

    // Fixed WebGL-safe PointLight pool (strict <= 5 dynamic interior point lights)
    for (let i = 0; i < POOL_SIZE; i++) {
      const pl = new THREE.PointLight(0xFFE7C2, 0, 14.5, 1.75);
      pl.castShadow = false;
      pl.name = `pooled_room_led_${i}`;
      pl.position.set(0, 2.58, 0);
      this.group.add(pl);
      this.lightPool.push(pl);
    }

    scene.add(this.group);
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
    const activeDeskIds = new Set<string>();
    const agentById = new Map<string, PlacedItemMeta>();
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
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.024, 0.044), this.housingMat);
        visor.position.y = 0.012;
        // Clip-on rear counterbalance jaw + neck anchoring physically onto the upper monitor bezel
        const neckArm = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.036, 0.036), this.housingMat);
        neckArm.position.set(0, -0.008, -0.026);
        const clampJaw = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.042, 0.028), this.housingMat);
        clampJaw.position.set(0, -0.024, -0.036);
        const diffuserMat = new THREE.MeshStandardMaterial({
          color: 0xF5EFE6,
          emissive: 0xFFE3B3,
          emissiveIntensity: 0.05,
          roughness: 0.25,
          metalness: 0.05,
        });
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.014, 0.030), diffuserMat);
        bar.position.y = -0.005;
        g.add(visor, neckArm, clampJaw, bar);
        this.taskLightsGroup.add(g);
        entry = { group: g, diffuserMat };
        this.taskBars.set(ws.id, entry);
      }

      // Mount flush onto the upper bezel edge of each workstation's monitor (respecting dais/reception/console height)
      const localMonY = ws.monitorPosition.y - this.floorY;
      const mountY = Math.max(0.95, localMonY + 0.195);
      entry.group.position.set(ws.monitorPosition.x, mountY, ws.monitorPosition.z);
      entry.group.rotation.y = ws.deskOrientationRad;

      const targetEmissive = isActive
        ? 0.35 + duskBoost * 1.25
        : isNightMode
          ? 0.04
          : 0.02;
      entry.diffuserMat.emissiveIntensity = targetEmissive;

      if (isActive) {
        activeDeskIds.add(ws.id);
        litCount++;
      }
    }

    // Hide any removed desk task bars cleanly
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
    const activeByRoom = new Map<RoomId, number>();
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

    const activeRooms: RoomId[] = [];
    const dimmedRooms: RoomId[] = [];
    const rankedCandidates: Array<{ lum: BuiltLuminaire; score: number; target: number }> = [];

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

      // Emissive LED bar + ceiling troffer panel response
      const beamEmissive = 0.28 + lum.currentLevel * (0.28 + duskBoost * 1.45);
      lum.diffuserMat.emissiveIntensity = beamEmissive;
      if (lum.trofferDiffuserMat) {
        lum.trofferDiffuserMat.emissiveIntensity = isLit
          ? 0.26 + duskBoost * (0.85 + Math.min(0.6, onDutyCount * 0.2))
          : 0.08 + duskBoost * lum.spec.safetyMinGlow * 0.8;
      }

      const zone = ROOM_ZONES.find((z) => z.id === rid);
      const occupiedFactor = onDutyCount > 0 ? 10 + onDutyCount * 3 : 0;
      const score = (isLit ? 5 : 0) + occupiedFactor + lum.spec.priorityBoost + (zone ? 0.1 : 0);
      rankedCandidates.push({ lum, score, target: lum.currentLevel });
    }

    this.porticoStripMat.emissiveIntensity = 0.25 + duskBoost * 1.35;
    // Continuous low-glare warm plinth safety guides along main hallways & reception threshold
    this.corridorSafetyMat.emissiveIntensity = 0.02 + duskBoost * 0.42;

    const activeTaskLights = this.syncWorkstationTaskLights(
      placedItems,
      workstations,
      minutesOfDay,
      duskBoost,
      isNightMode,
    );

    // Sort highest-priority lit rooms and bind the 5 pooled PointLights cleanly
    rankedCandidates.sort((a, b) => b.score - a.score);
    let lightsUsed = 0;
    for (let i = 0; i < this.lightPool.length; i++) {
      const pl = this.lightPool[i];
      const cand = rankedCandidates[i];
      if (!cand || duskBoost < 0.08 || cand.target < 0.2) {
        pl.intensity = 0;
        continue;
      }
      pl.position.set(cand.lum.spec.lightX, 2.58, cand.lum.spec.lightZ);
      pl.intensity = duskBoost * cand.target * 4.4;
      lightsUsed++;
    }

    this.lastMetrics = {
      isNightMode,
      nightFactor: Number(nightFactor.toFixed(3)),
      activeRoomIds: activeRooms,
      dimmedRoomIds: dimmedRooms,
      pooledPointLightsUsed: lightsUsed,
      activeNightShiftAgents: nightWorkers,
      ledFixturesCount: this.luminaires.length + 1,
      trofferFixturesCount: this.trofferCount,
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
        obj.geometry?.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
    this.taskBars.clear();
    this.group.parent?.remove(this.group);
  }
}
