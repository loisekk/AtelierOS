import * as THREE from 'three';
import { AUTHORITATIVE_DOORS } from '../../simulation/doorGraph';
import type { DoorSpec } from '../../simulation/types';
import type { ArchitecturalWindowSpec } from './GlassArchitecture';
import { BRAIN_ANCHOR, ROOM_ZONES } from './SpatialConfig';

export type ArchitecturalOpeningType =
  | 'door'
  | 'window'
  | 'glass-wall'
  | 'open-arch'
  | 'exterior-entrance'
  | 'stair-opening'
  | 'intentional-cutaway';

export type ExpectedOpeningVisibility = 'open' | 'transparent' | 'opaque-when-closed';

export interface ArchitecturalOpening {
  id: string;
  type: ArchitecturalOpeningType;
  roomIds: string[];
  bounds: THREE.Box3;
  surfaceId: string;
  expectedVisibility: ExpectedOpeningVisibility;
  expectedWalkability: boolean;
  ownerMeshIds: string[];
  doorId?: string;
  notes?: string;
}

function makeBox3(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): THREE.Box3 {
  return new THREE.Box3(
    new THREE.Vector3(minX, minY, minZ),
    new THREE.Vector3(maxX, maxY, maxZ),
  );
}

/**
 * Centralized single source of truth for EVERY legitimate architectural opening
 * in AtelierOS (doors, glazed windows, interior glass walls, open arches,
 * stairwells, exterior portico entrance, and open-top dollhouse cutaway).
 *
 * Any structural visibility leak outside these registered apertures (or below
 * their floor/sill elevation) is classified as a geometry defect by the scanner.
 */
export class ArchitecturalOpeningRegistry {
  private readonly openings: ArchitecturalOpening[];
  private readonly floorY: number;

  constructor(floorY: number, openings: ArchitecturalOpening[]) {
    this.floorY = floorY;
    this.openings = openings;
  }

  getAll(): readonly ArchitecturalOpening[] {
    return this.openings;
  }

  getByType(type: ArchitecturalOpeningType): ArchitecturalOpening[] {
    return this.openings.filter((o) => o.type === type);
  }

  getById(id: string): ArchitecturalOpening | undefined {
    return this.openings.find((o) => o.id === id);
  }

  /**
   * Returns all registered openings whose world-space bounds contain `(x, y, z)`
   * (expanded by `margin`).
   */
  findAtPoint(x: number, y: number, z: number, margin = 0): ArchitecturalOpening[] {
    const out: ArchitecturalOpening[] = [];
    for (const op of this.openings) {
      if (
        x >= op.bounds.min.x - margin &&
        x <= op.bounds.max.x + margin &&
        y >= op.bounds.min.y - margin &&
        y <= op.bounds.max.y + margin &&
        z >= op.bounds.min.z - margin &&
        z <= op.bounds.max.z + margin
      ) {
        out.push(op);
      }
    }
    return out;
  }

  /**
   * Checks whether a ray sample point `(x, y, z)` lies inside a legitimate
   * registered architectural opening. Never excuses gaps below `floorY - 0.04`
   * except on the exterior switchback staircase opening.
   */
  isPointInLegitimateOpening(
    x: number,
    y: number,
    z: number,
    opts?: {
      includeOpaqueClosedDoors?: boolean;
      includeCutaway?: boolean;
      margin?: number;
      allowBelowFloor?: boolean;
    },
  ): ArchitecturalOpening | null {
    const margin = opts?.margin ?? 0.02;
    for (const op of this.openings) {
      if (!opts?.includeCutaway && op.type === 'intentional-cutaway') continue;
      if (!opts?.includeOpaqueClosedDoors && op.expectedVisibility === 'opaque-when-closed') continue;
      if (!opts?.allowBelowFloor && y < this.floorY - 0.04 && op.id !== 'stair_exterior_terrace') continue;
      if (
        x >= op.bounds.min.x - margin &&
        x <= op.bounds.max.x + margin &&
        y >= op.bounds.min.y - margin &&
        y <= op.bounds.max.y + margin &&
        z >= op.bounds.min.z - margin &&
        z <= op.bounds.max.z + margin
      ) {
        return op;
      }
    }
    return null;
  }

  /**
   * Slab ray-AABB test against all legitimate registered openings along `[minT, maxT]`.
   * Returns the nearest matching legitimate opening intersected by the ray segment, if any.
   */
  rayIntersectsOpening(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxT: number,
    opts?: {
      includeOpaqueClosedDoors?: boolean;
      includeCutaway?: boolean;
      margin?: number;
      minT?: number;
      allowBelowFloor?: boolean;
    },
  ): ArchitecturalOpening | null {
    const margin = opts?.margin ?? 0.04;
    const minT = opts?.minT ?? 0.0;
    let bestT = maxT;
    let bestOp: ArchitecturalOpening | null = null;

    for (const op of this.openings) {
      if (!opts?.includeCutaway && op.type === 'intentional-cutaway') continue;
      if (!opts?.includeOpaqueClosedDoors && op.expectedVisibility === 'opaque-when-closed') continue;

      const minX = op.bounds.min.x - margin;
      const maxX = op.bounds.max.x + margin;
      const minY = (opts?.allowBelowFloor || op.id === 'stair_exterior_terrace')
        ? op.bounds.min.y - margin
        : Math.max(op.bounds.min.y - margin, this.floorY - 0.03);
      const maxY = op.bounds.max.y + margin;
      const minZ = op.bounds.min.z - margin;
      const maxZ = op.bounds.max.z + margin;

      let tMin = minT;
      let tMax = bestT;

      const slabs: Array<[number, number, number, number]> = [
        [ox, dx, minX, maxX],
        [oy, dy, minY, maxY],
        [oz, dz, minZ, maxZ],
      ];
      let missed = false;
      for (const [o, d, bMin, bMax] of slabs) {
        if (Math.abs(d) < 1e-8) {
          if (o < bMin || o > bMax) {
            missed = true;
            break;
          }
        } else {
          const inv = 1.0 / d;
          let t1 = (bMin - o) * inv;
          let t2 = (bMax - o) * inv;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          tMin = Math.max(tMin, t1);
          tMax = Math.min(tMax, t2);
          if (tMin > tMax) {
            missed = true;
            break;
          }
        }
      }
      if (!missed && tMax >= minT && tMin <= bestT) {
        bestT = tMin;
        bestOp = op;
      }
    }
    return bestOp;
  }

  getSummary(): { total: number; byType: Record<string, number> } {
    const byType: Record<string, number> = {};
    for (const o of this.openings) {
      byType[o.type] = (byType[o.type] ?? 0) + 1;
    }
    return { total: this.openings.length, byType };
  }
}

export function buildArchitecturalOpeningRegistry(
  floorY: number,
  windowSpecs: readonly ArchitecturalWindowSpec[] = [],
  doors: readonly DoorSpec[] = AUTHORITATIVE_DOORS,
): ArchitecturalOpeningRegistry {
  const openings: ArchitecturalOpening[] = [];

  // 1. Authoritative doors, open corridor portals, and Reception exterior entrance
  for (const d of doors) {
    if (d.pos3D.mode === 'removed') continue;

    const isExterior = d.id === 'door_rec_entrance';
    const isPortal = d.pos3D.mode === 'corridor_portal' && !isExterior;
    const isGlassDoor = d.pos3D.doorStyle === 'framed_glass';
    const isGlbOpening = d.pos3D.mode === 'glb_opening';

    const type: ArchitecturalOpeningType = isExterior
      ? 'exterior-entrance'
      : isPortal
        ? 'open-arch'
        : 'door';

    const expectedVisibility: ExpectedOpeningVisibility =
      isExterior || isPortal
        ? 'open'
        : isGlassDoor
          ? 'transparent'
          : 'opaque-when-closed';

    // Keep aperture bounds tight inside the frame/sill/lintel (from sillTop ~0.04m to frameHead)
    const halfSpan = Math.max(0.25, d.pos3D.width * 0.5 - (isExterior || isPortal ? 0.0 : 0.10));
    const halfThick = isExterior || isPortal ? 0.95 : 0.42;
    const minY = floorY + (d.pos3D.yOffset ?? 0) + (isExterior || isPortal ? 0.02 : 0.04);
    const maxY =
      floorY +
      (d.pos3D.yOffset ?? 0) +
      (isGlbOpening ? 3.50 : d.id === 'door_corr_w_rec' || d.id === 'door_corr_e_rec' ? 3.05 : d.pos3D.height - 0.04);

    const cx = d.pos3D.x;
    const cz = d.pos3D.z;
    const bounds =
      d.pos3D.axis === 'z'
        ? makeBox3(cx - halfThick, minY, cz - halfSpan, cx + halfThick, maxY, cz + halfSpan)
        : makeBox3(cx - halfSpan, minY, cz - halfThick, cx + halfSpan, maxY, cz + halfThick);

    openings.push({
      id: d.id,
      type,
      roomIds: [d.roomA, d.roomB],
      bounds,
      surfaceId: `${d.roomA}__${d.roomB}`,
      expectedVisibility,
      expectedWalkability: true,
      ownerMeshIds: isPortal ? ['AtelierPlanarReceptionArchitecture'] : [`door_assembly_${d.id}`],
      doorId: d.id,
      notes: d.label,
    });
  }

  // 2. Internal Wing Archways (NE AI Club & SE Knowledge Hub X=11.0 dividers)
  openings.push(
    {
      id: 'arch_ne_x11',
      type: 'open-arch',
      roomIds: ['ai_club'],
      bounds: makeBox3(10.35, floorY + 0.02, -13.0, 11.65, floorY + 2.38, -11.0),
      surfaceId: 'ai_club_x11_divider',
      expectedVisibility: 'open',
      expectedWalkability: true,
      ownerMeshIds: ['wing_archway_ne'],
      notes: 'AI Club West-to-East internal wing archway',
    },
    {
      id: 'arch_se_x11',
      type: 'open-arch',
      roomIds: ['knowledge_hub'],
      bounds: makeBox3(10.35, floorY + 0.02, 8.40, 11.65, floorY + 2.38, 10.40),
      surfaceId: 'knowledge_hub_x11_divider',
      expectedVisibility: 'open',
      expectedWalkability: true,
      ownerMeshIds: ['wing_archway_se'],
      notes: 'Knowledge Hub West-to-East internal wing archway',
    },
  );

  // 3. Interior Glass Walls (Home Workspace & Showcase partitions + Brain Core curved arcs)
  const glassWalls: Array<{ id: string; roomIds: string[]; z0: number; z1: number; owner: string }> = [
    { id: 'glass_wall_hw_agent_south', roomIds: ['home_workspace', 'agent_space'], z0: 6.45, z1: 10.42, owner: 'door_assembly_door_hw_agent' },
    { id: 'glass_wall_hw_agent_north', roomIds: ['home_workspace', 'agent_space'], z0: 12.38, z1: 16.90, owner: 'door_assembly_door_hw_agent' },
    { id: 'glass_wall_sc_office_north', roomIds: ['showcase', 'office_floor'], z0: -17.40, z1: -12.98, owner: 'door_assembly_door_sc_office' },
    { id: 'glass_wall_sc_office_south', roomIds: ['showcase', 'office_floor'], z0: -11.02, z1: -7.30, owner: 'door_assembly_door_sc_office' },
  ];
  for (const gw of glassWalls) {
    openings.push({
      id: gw.id,
      type: 'glass-wall',
      roomIds: gw.roomIds,
      bounds: makeBox3(-9.82, floorY + 0.06, gw.z0, -9.48, floorY + 2.32, gw.z1),
      surfaceId: `${gw.roomIds[0]}__${gw.roomIds[1]}_partition`,
      expectedVisibility: 'transparent',
      expectedWalkability: false,
      ownerMeshIds: [gw.owner],
      notes: 'Full-height bronze-framed architectural glass sidelight',
    });
  }

  // Brain Core curved glass screens (radius 5.42 around BRAIN_ANCHOR, yRel 0.98..2.44)
  const brainArcSpans: Array<[number, number]> = [
    [40, 76],
    [104, 146],
    [-146, -104],
    [-76, -40],
  ];
  brainArcSpans.forEach(([startDeg, endDeg], idx) => {
    const rad0 = (startDeg * Math.PI) / 180;
    const rad1 = (endDeg * Math.PI) / 180;
    const r = 5.42;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k <= 8; k++) {
      const a = rad0 + ((rad1 - rad0) * k) / 8;
      const px = BRAIN_ANCHOR.x + Math.cos(a) * r;
      const pz = BRAIN_ANCHOR.z + Math.sin(a) * r;
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minZ = Math.min(minZ, pz);
      maxZ = Math.max(maxZ, pz);
    }
    openings.push({
      id: `brain_glass_arc_${idx}`,
      type: 'glass-wall',
      roomIds: ['brain_chamber'],
      bounds: makeBox3(minX - 0.14, floorY + 0.99, minZ - 0.14, maxX + 0.14, floorY + 2.42, maxZ + 0.14),
      surfaceId: 'brain_rotunda_glass_bay',
      expectedVisibility: 'transparent',
      expectedWalkability: false,
      ownerMeshIds: ['BrainCoreCurvedGlassPartitions'],
      notes: `Brain Rotunda curved glazed partition bay #${idx}`,
    });
  });

  // 4. Perimeter Glazed Windows (tightly scoped inside sill/head/jamb frame bounds)
  for (const w of windowSpecs) {
    const isFullHeight = w.height >= 2.25;
    const halfSpan = Math.max(0.25, w.width * 0.5 - w.frameT * 0.5);
    const halfThick = Math.max(0.22, w.frameD * 0.85);
    const hx = Math.abs(w.tangent.x) * halfSpan + Math.abs(w.normal.x) * halfThick;
    const hz = Math.abs(w.tangent.z) * halfSpan + Math.abs(w.normal.z) * halfThick;
    const minY = w.center.y - w.height * 0.5 + (isFullHeight ? 0.04 : 0.05);
    const maxY = w.center.y + w.height * 0.5 - 0.05;
    openings.push({
      id: w.id,
      type: 'window',
      roomIds: ['exterior'],
      bounds: makeBox3(w.center.x - hx, minY, w.center.z - hz, w.center.x + hx, maxY, w.center.z + hz),
      surfaceId: `perimeter_${w.meshName}`,
      expectedVisibility: 'transparent',
      expectedWalkability: false,
      ownerMeshIds: [w.meshName],
      notes: 'Perimeter bronze-framed architectural window glazing',
    });
  }

  // 5. Stair Openings (Brain Core 4-step vestibule + Reception switchback exterior stair)
  openings.push(
    {
      id: 'stair_brain_rotunda',
      type: 'stair-opening',
      roomIds: ['brain_chamber', 'corridor_spine'],
      bounds: makeBox3(-5.55, floorY + 0.02, -1.42, -2.05, floorY + 2.60, 0.82),
      surfaceId: 'brain_rotunda_entrance_stairs',
      expectedVisibility: 'open',
      expectedWalkability: true,
      ownerMeshIds: ['BrainCoreEntranceVestibule'],
      notes: '4-step stone/brass staircase ascending into Brain Core Dais',
    },
    {
      id: 'stair_exterior_terrace',
      type: 'stair-opening',
      roomIds: ['reception', 'exterior_plaza'],
      bounds: makeBox3(22.15, 0.0, -2.35, 26.85, floorY + 1.40, 9.85),
      surfaceId: 'reception_switchback_terrace',
      expectedVisibility: 'open',
      expectedWalkability: true,
      ownerMeshIds: ['AtelierPlanarReceptionArchitecture'],
      notes: 'Exterior open-stringer switchback terrace stair connecting Reception to Plaza',
    },
  );

  // 6. Open-top Dollhouse Cutaway envelopes (strictly above wall coping tops, NEVER downward)
  for (const rz of ROOM_ZONES) {
    const isEastWing = rz.minX >= 1.0;
    const cutawayMinY = floorY + (isEastWing ? 2.90 : 3.65);
    openings.push({
      id: `cutaway_${rz.id}`,
      type: 'intentional-cutaway',
      roomIds: [rz.id],
      bounds: makeBox3(rz.minX, cutawayMinY, rz.minZ, rz.maxX, floorY + 30.0, rz.maxZ),
      surfaceId: `${rz.id}_open_top`,
      expectedVisibility: 'open',
      expectedWalkability: false,
      ownerMeshIds: [],
      notes: `Intentional open-top cutaway camera envelope above ${rz.label}`,
    });
  }

  // Low-height cutaway wall zones above KH South (Z=6.35) & AI Club North (Z=-7.05) dwarf & portal walls,
  // plus freestanding 2.35m HW/Agent & Showcase/Office glass partition cutaway tops & Reception open East colonnade
  openings.push(
    {
      id: 'cutaway_kh_low_wall',
      type: 'intentional-cutaway',
      roomIds: ['knowledge_hub', 'hall_south_east'],
      bounds: makeBox3(2.2, floorY + 1.88, 5.95, 8.45, floorY + 30.0, 6.75),
      surfaceId: 'kh_south_low_cutaway',
      expectedVisibility: 'open',
      expectedWalkability: false,
      ownerMeshIds: [],
      notes: 'Intentional cutaway above 1.84m Knowledge Hub South corridor partition',
    },
    {
      id: 'cutaway_kh_door_step_cutaway',
      type: 'intentional-cutaway',
      roomIds: ['knowledge_hub', 'hall_south_east'],
      bounds: makeBox3(8.35, floorY + 2.34, 5.95, 10.55, floorY + 30.0, 6.75),
      surfaceId: 'kh_door_top_cutaway',
      expectedVisibility: 'open',
      expectedWalkability: false,
      ownerMeshIds: [],
      notes: 'Intentional open-top cutaway above 2.34m Knowledge Hub doorway coping cap',
    },
    {
      id: 'cutaway_aiclub_low_wall',
      type: 'intentional-cutaway',
      roomIds: ['ai_club', 'hall_north_east'],
      bounds: makeBox3(2.2, floorY + 1.88, -7.45, 8.45, floorY + 30.0, -6.65),
      surfaceId: 'aiclub_north_low_cutaway',
      expectedVisibility: 'open',
      expectedWalkability: false,
      ownerMeshIds: [],
      notes: 'Intentional cutaway above 1.84m AI Club North corridor partition',
    },
    {
      id: 'cutaway_aiclub_door_step_cutaway',
      type: 'intentional-cutaway',
      roomIds: ['ai_club', 'hall_north_east'],
      bounds: makeBox3(8.35, floorY + 2.34, -7.45, 10.55, floorY + 30.0, -6.65),
      surfaceId: 'aiclub_door_top_cutaway',
      expectedVisibility: 'open',
      expectedWalkability: false,
      ownerMeshIds: [],
      notes: 'Intentional open-top cutaway above 2.34m AI Club doorway coping cap',
    },
    {
      id: 'cutaway_hw_agent_glass_top',
      type: 'intentional-cutaway',
      roomIds: ['home_workspace', 'agent_space'],
      bounds: makeBox3(-9.95, floorY + 2.28, 6.40, -9.35, floorY + 30.0, 16.95),
      surfaceId: 'hw_agent_glass_top',
      expectedVisibility: 'open',
      expectedWalkability: false,
      ownerMeshIds: ['door_assembly_door_hw_agent'],
      notes: 'Intentional open-top cutaway above 2.32m bronze glass partition',
    },
    {
      id: 'cutaway_sc_office_glass_top',
      type: 'intentional-cutaway',
      roomIds: ['showcase', 'office_floor'],
      bounds: makeBox3(-9.95, floorY + 2.28, -17.45, -9.35, floorY + 30.0, -7.25),
      surfaceId: 'sc_office_glass_top',
      expectedVisibility: 'open',
      expectedWalkability: false,
      ownerMeshIds: ['door_assembly_door_sc_office'],
      notes: 'Intentional open-top cutaway above 2.32m bronze glass partition',
    },
    {
      id: 'reception_east_portico_opening',
      type: 'exterior-entrance',
      roomIds: ['reception', 'exterior_plaza'],
      bounds: makeBox3(20.20, floorY + 0.02, -3.20, 22.50, floorY + 3.20, 3.20),
      surfaceId: 'reception_east_colonnade',
      expectedVisibility: 'open',
      expectedWalkability: true,
      ownerMeshIds: ['AtelierPlanarReceptionArchitecture'],
      notes: 'Open Reception East colonnade portico leading to entrance switchback stairs',
    },
  );

  return new ArchitecturalOpeningRegistry(floorY, openings);
}
