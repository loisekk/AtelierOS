import * as THREE from 'three';
import type { PlacedItemMeta } from '../../ai-agents/types';
import { isAgentOnDuty } from '../../simulation/shiftSchedule';
import { ROOM_ZONES, type RoomId } from '../architecture/SpatialConfig';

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
}

interface BuiltLuminaire {
  spec: LedLuminaireSpec;
  group: THREE.Group;
  diffuserMat: THREE.MeshStandardMaterial;
  currentLevel: number;
}

export interface LightingZoneMetrics {
  isNightMode: boolean;
  nightFactor: number;
  activeRoomIds: RoomId[];
  dimmedRoomIds: RoomId[];
  pooledPointLightsUsed: number;
  activeNightShiftAgents: number;
  ledFixturesCount: number;
}

const POOL_SIZE = 5;

const ROOM_LED_SPECS: readonly LedLuminaireSpec[] = [
  // Sleek recessed/linear anodized architectural LED strips hugging top interior beams (zero flames/torches)
  { roomId: 'home_workspace', x: -16.2, z: 6.75, len: 5.2, rotY: 0, lightX: -16.2, lightZ: 11.2, safetyMinGlow: 0.08, priorityBoost: 1 },
  { roomId: 'showcase', x: -16.2, z: -7.45, len: 5.2, rotY: 0, lightX: -16.2, lightZ: -11.5, safetyMinGlow: 0.08, priorityBoost: 1 },
  { roomId: 'agent_space', x: -6.4, z: 6.75, len: 4.4, rotY: 0, lightX: -6.4, lightZ: 11.4, safetyMinGlow: 0.08, priorityBoost: 1 },
  { roomId: 'office_floor', x: -6.4, z: -7.45, len: 4.4, rotY: 0, lightX: -6.4, lightZ: -11.6, safetyMinGlow: 0.12, priorityBoost: 2 },
  { roomId: 'command_hub', x: 5.8, z: -4.55, len: 5.0, rotY: 0, lightX: 5.8, lightZ: -0.5, safetyMinGlow: 0.24, priorityBoost: 3 },
  { roomId: 'meeting_room', x: 13.3, z: -4.55, len: 3.6, rotY: 0, lightX: 13.3, lightZ: -0.5, safetyMinGlow: 0.06, priorityBoost: 0 },
  { roomId: 'knowledge_hub', x: 11.5, z: 6.45, len: 6.2, rotY: 0, lightX: 11.5, lightZ: 11.4, safetyMinGlow: 0.08, priorityBoost: 1 },
  { roomId: 'ai_club', x: 11.5, z: -7.45, len: 6.2, rotY: 0, lightX: 11.5, lightZ: -11.5, safetyMinGlow: 0.10, priorityBoost: 0 },
  { roomId: 'reception', x: 18.2, z: 0.0, len: 4.6, rotY: Math.PI / 2, lightX: 18.4, lightZ: 0.0, safetyMinGlow: 0.65, priorityBoost: 4 },
];

/**
 * Commercial Office Architectural LED Zone Manager.
 * Installs sleek linear 3500K-4000K anodized LED luminaires per room and Reception
 * portico soffit, illuminating occupied/night-shift rooms brightly while dimming
 * off-duty rooms to energy-saving safety standby within a strict 5-light GPU budget.
 */
export class LightingZoneManager {
  public readonly group = new THREE.Group();
  private readonly floorY: number;
  private readonly luminaires: BuiltLuminaire[] = [];
  private readonly lightPool: THREE.PointLight[] = [];
  private readonly porticoStripMat: THREE.MeshStandardMaterial;
  private lastMetrics: LightingZoneMetrics = {
    isNightMode: false,
    nightFactor: 0,
    activeRoomIds: [],
    dimmedRoomIds: [],
    pooledPointLightsUsed: 0,
    activeNightShiftAgents: 0,
    ledFixturesCount: 0,
  };

  constructor(scene: THREE.Scene, floorY: number) {
    this.floorY = floorY;
    this.group.name = 'CommercialLEDLightingZones';

    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x262220,
      roughness: 0.42,
      metalness: 0.78,
    });

    for (const spec of ROOM_LED_SPECS) {
      const fixture = new THREE.Group();
      fixture.name = `led_luminaire_${spec.roomId}`;
      fixture.position.set(spec.x, this.floorY + 2.86, spec.z);
      fixture.rotation.y = spec.rotY;

      const channel = new THREE.Mesh(
        new THREE.BoxGeometry(spec.len, 0.06, 0.16),
        housingMat,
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
      this.luminaires.push({ spec, group: fixture, diffuserMat, currentLevel: 0.2 });
    }

    // Reception entrance facade architectural LED soffit strip
    this.porticoStripMat = new THREE.MeshStandardMaterial({
      color: 0xF8F4ED,
      emissive: 0xFFDDA8,
      emissiveIntensity: 0.2,
      roughness: 0.28,
    });
    const porticoHousing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 5.2), housingMat);
    porticoHousing.position.set(22.15, this.floorY + 3.05, 0);
    const porticoLens = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.03, 5.05), this.porticoStripMat);
    porticoLens.position.set(22.15, this.floorY + 3.01, 0);
    this.group.add(porticoHousing, porticoLens);

    // Fixed WebGL-safe PointLight pool (strict <= 5 dynamic interior point lights)
    for (let i = 0; i < POOL_SIZE; i++) {
      const pl = new THREE.PointLight(0xFFE7C2, 0, 14.0, 1.85);
      pl.castShadow = false;
      pl.name = `pooled_room_led_${i}`;
      pl.position.set(0, this.floorY + 2.6, 0);
      this.group.add(pl);
      this.lightPool.push(pl);
    }

    scene.add(this.group);
  }

  public update(
    dt: number,
    nightFactor: number,
    minutesOfDay: number,
    placedItems: PlacedItemMeta[],
    resolveRoomId: (x: number, z: number) => RoomId | null,
  ): LightingZoneMetrics {
    const activeByRoom = new Map<RoomId, number>();
    let nightWorkers = 0;
    for (const item of placedItems) {
      if (!item.role) continue;
      if (!isAgentOnDuty(item, minutesOfDay)) continue;
      nightWorkers++;
      const rid = resolveRoomId(item.position.x, item.position.z);
      if (rid) {
        activeByRoom.set(rid, (activeByRoom.get(rid) ?? 0) + 1);
      }
    }

    const isNightMode = nightFactor >= 0.25;
    const duskBoost = Math.min(1, nightFactor * 1.18);
    const smoothRate = 1 - Math.exp(-Math.max(0.001, dt) * 6.5);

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

      // Emissive LED bar response: warm architectural glow at dusk/night, clean subtle fixture look by day
      lum.diffuserMat.emissiveIntensity = 0.28 + lum.currentLevel * (0.28 + duskBoost * 1.45);

      const zone = ROOM_ZONES.find((z) => z.id === rid);
      const occupiedFactor = onDutyCount > 0 ? 10 + onDutyCount * 3 : 0;
      const score = (isLit ? 5 : 0) + occupiedFactor + lum.spec.priorityBoost + (zone ? 0.1 : 0);
      rankedCandidates.push({ lum, score, target: lum.currentLevel });
    }

    this.porticoStripMat.emissiveIntensity = 0.25 + duskBoost * 1.35;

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
      pl.position.set(cand.lum.spec.lightX, this.floorY + 2.6, cand.lum.spec.lightZ);
      pl.intensity = duskBoost * cand.target * 4.2;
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
    };
    return this.lastMetrics;
  }

  public getMetrics(): LightingZoneMetrics {
    return this.lastMetrics;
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
    this.group.parent?.remove(this.group);
  }
}
