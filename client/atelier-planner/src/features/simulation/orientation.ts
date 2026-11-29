import type {
  BoxXZ,
  CardinalFacing,
  RoomId,
  SitAnimationState,
  SpriteFacing2D,
  Vec2XZ,
  Vec3XYZ,
  WorkstationSpec,
} from './types';

/**
 * Normalize an angle into [-PI, PI].
 */
export function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Three.js Y-axis rotation helper matching Object3D.rotation.y:
 * local (lx, lz) -> world (x + lx*cos(theta) + lz*sin(theta), z - lx*sin(theta) + lz*cos(theta))
 */
export function rotateLocalXZ(lx: number, lz: number, rotY: number): Vec2XZ {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return {
    x: lx * c + lz * s,
    z: -lx * s + lz * c,
  };
}

/**
 * Normalized 2D unit direction vector from `(fromX, fromZ)` toward `(toX, toZ)`.
 */
export function unitDirXZ(fromX: number, fromZ: number, toX: number, toZ: number): Vec2XZ {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const len = Math.hypot(dx, dz);
  if (len < 1e-5) return { x: 0, z: 1 };
  return { x: dx / len, z: dz / len };
}

/**
 * CharacterRig native forward is +Z (`yaw = Math.atan2(dir.x, dir.z)`).
 * mkChair / mkAgentSeatGroup native forward is -Z (`chairYaw = characterYaw - Math.PI`).
 */
export function dirToCharacterYaw3D(dir: Vec2XZ): number {
  return normalizeAngle(Math.atan2(dir.x, dir.z));
}

export function dirToChairYaw3D(dir: Vec2XZ): number {
  return normalizeAngle(Math.atan2(dir.x, dir.z) - Math.PI);
}

export function dirToSpriteFacing2D(dir: Vec2XZ): SpriteFacing2D {
  if (Math.abs(dir.x) >= Math.abs(dir.z)) {
    return dir.x >= 0 ? 'right' : 'left';
  }
  return dir.z >= 0 ? 'down' : 'up';
}

export function spriteFacingToCardinal(f: SpriteFacing2D): CardinalFacing {
  switch (f) {
    case 'up': return 'north';
    case 'down': return 'south';
    case 'left': return 'west';
    case 'right': return 'east';
  }
}

export function cardinalToDir(f: CardinalFacing | SpriteFacing2D): Vec2XZ {
  switch (f) {
    case 'north':
    case 'up':
      return { x: 0, z: -1 };
    case 'south':
    case 'down':
      return { x: 0, z: 1 };
    case 'east':
    case 'right':
      return { x: 1, z: 0 };
    case 'west':
    case 'left':
      return { x: -1, z: 0 };
  }
}

interface DeskLocalProfile {
  hasMonitor: boolean;
  /** Monitor screen center in desk local space. */
  monitorLocal: Vec3XYZ;
  /** Outward vector FROM monitor screen toward seated user in desk local space. */
  monitorNormalLocal: Vec2XZ;
  /** Seat / chair center in desk local space. */
  seatLocal: Vec3XYZ;
  /** Primary clear approach point in desk local space (behind or beside chair). */
  approachLocal: Vec3XYZ;
  /** Alternate clear approach points when primary is against a wall/desk. */
  alternateApproachesLocal: Vec3XYZ[];
  /** Physical desk collision extents (local XZ half-sizes centered on deskBodyOffset). */
  bodyCenterLocal: Vec2XZ;
  halfWidth: number;
  halfDepth: number;
}

const DESK_PROFILES: Record<string, DeskLocalProfile> = {
  workstation_set: {
    hasMonitor: true,
    monitorLocal: { x: 0, y: 0.99, z: -0.20 },
    monitorNormalLocal: { x: 0, z: 1 },
    seatLocal: { x: 0, y: 0, z: 0.56 },
    approachLocal: { x: 0, y: 0, z: 1.05 },
    alternateApproachesLocal: [
      { x: 0.72, y: 0, z: 0.62 },
      { x: -0.72, y: 0, z: 0.62 },
    ],
    bodyCenterLocal: { x: 0, z: -0.05 },
    halfWidth: 0.94,
    halfDepth: 0.44,
  },
  reception_desk: {
    hasMonitor: true,
    // Reception crescent wraps +X (outer front arc at x=+1.85); inner counter shelf at x=+1.05..+1.76,
    // keyboard at x=+1.22, dual monitors at x=+1.42 facing -X toward receptionist seated at local x=+0.62.
    monitorLocal: { x: 1.42, y: 0.96, z: 0 },
    monitorNormalLocal: { x: -1, z: 0 },
    seatLocal: { x: 0.62, y: 0, z: 0 },
    approachLocal: { x: -0.35, y: 0, z: 0 },
    alternateApproachesLocal: [
      { x: 0.62, y: 0, z: 1.05 },
      { x: 0.62, y: 0, z: -1.05 },
    ],
    bodyCenterLocal: { x: 1.42, z: 0 },
    halfWidth: 0.55,
    halfDepth: 1.75,
  },
  command_console: {
    hasMonitor: true,
    // Curved console monitors sit near local z = -0.35; operator sits at +0.62 facing -Z into center displays.
    monitorLocal: { x: 0, y: 1.05, z: -0.38 },
    monitorNormalLocal: { x: 0, z: 1 },
    seatLocal: { x: 0, y: 0, z: 0.58 },
    approachLocal: { x: 0, y: 0, z: 1.25 },
    alternateApproachesLocal: [
      { x: 0.95, y: 0, z: 0.75 },
      { x: -0.95, y: 0, z: 0.75 },
    ],
    bodyCenterLocal: { x: 0, z: -0.15 },
    halfWidth: 1.45,
    halfDepth: 0.65,
  },
  reading_table: {
    hasMonitor: false,
    monitorLocal: { x: 0, y: 0.85, z: 0 },
    monitorNormalLocal: { x: 0, z: 1 },
    seatLocal: { x: 0, y: 0, z: 0.78 },
    approachLocal: { x: 0, y: 0, z: 1.28 },
    alternateApproachesLocal: [
      { x: 1.05, y: 0, z: 0.45 },
      { x: -1.05, y: 0, z: 0.45 },
    ],
    bodyCenterLocal: { x: 0, z: 0 },
    halfWidth: 0.95,
    halfDepth: 0.55,
  },
  conference_table: {
    hasMonitor: false,
    monitorLocal: { x: 0, y: 0.85, z: 0 },
    monitorNormalLocal: { x: 0, z: 1 },
    seatLocal: { x: 0, y: 0, z: 1.05 },
    approachLocal: { x: 0, y: 0, z: 1.55 },
    alternateApproachesLocal: [
      { x: 1.65, y: 0, z: 0.85 },
      { x: -1.65, y: 0, z: 0.85 },
    ],
    bodyCenterLocal: { x: 0, z: 0 },
    halfWidth: 1.75,
    halfDepth: 0.68,
  },
};

export function computeRotatedBoxXZ(
  centerX: number,
  centerZ: number,
  bodyCenterLocal: Vec2XZ,
  halfW: number,
  halfD: number,
  rotY: number,
): BoxXZ {
  const c = rotateLocalXZ(bodyCenterLocal.x, bodyCenterLocal.z, rotY);
  const wx = centerX + c.x;
  const wz = centerZ + c.z;
  const cos = Math.abs(Math.cos(rotY));
  const sin = Math.abs(Math.sin(rotY));
  const extX = halfW * cos + halfD * sin;
  const extZ = halfW * sin + halfD * cos;
  return {
    minX: wx - extX,
    maxX: wx + extX,
    minZ: wz - extZ,
    maxZ: wz + extZ,
  };
}

export interface BuildWorkstationParams {
  id: string;
  roomId: RoomId;
  label: string;
  roleHint?: string;
  deskType: string;
  deskItemId?: string;
  deskPosition: Vec3XYZ;
  deskOrientationRad: number;
  occupied?: boolean;
  occupiedByAgentId?: string | null;
  manual?: boolean;
  sitAnimationState?: SitAnimationState;
}

/**
 * Derive a complete, physically aligned WorkstationSpec whose seat anchor,
 * approach anchor, chair rotation, and character facing direction are all
 * computed deterministically from the monitor's world position and facing.
 */
export function buildWorkstationSpec(params: BuildWorkstationParams): WorkstationSpec {
  const profile = DESK_PROFILES[params.deskType] ?? DESK_PROFILES.workstation_set;
  const { deskPosition: dp, deskOrientationRad: rotY } = params;

  const monOffset = rotateLocalXZ(profile.monitorLocal.x, profile.monitorLocal.z, rotY);
  const monitorPosition: Vec3XYZ = {
    x: dp.x + monOffset.x,
    y: dp.y + profile.monitorLocal.y,
    z: dp.z + monOffset.z,
  };

  const seatOffset = rotateLocalXZ(profile.seatLocal.x, profile.seatLocal.z, rotY);
  const seatAnchor: Vec3XYZ = {
    x: dp.x + seatOffset.x,
    y: dp.y + profile.seatLocal.y,
    z: dp.z + seatOffset.z,
  };

  const approachOffset = rotateLocalXZ(profile.approachLocal.x, profile.approachLocal.z, rotY);
  const approachAnchor: Vec3XYZ = {
    x: dp.x + approachOffset.x,
    y: dp.y + profile.approachLocal.y,
    z: dp.z + approachOffset.z,
  };

  const alternateApproachAnchors: Vec3XYZ[] = profile.alternateApproachesLocal.map((loc) => {
    const off = rotateLocalXZ(loc.x, loc.z, rotY);
    return { x: dp.x + off.x, y: dp.y + loc.y, z: dp.z + off.z };
  });

  // Character faces FROM seat TOWARD monitor (exact monitor-facing inverse)
  const characterFacingDirection = unitDirXZ(
    seatAnchor.x,
    seatAnchor.z,
    monitorPosition.x,
    monitorPosition.z,
  );
  const monitorFacingDirection: Vec2XZ = {
    x: -characterFacingDirection.x,
    z: -characterFacingDirection.z,
  };

  const characterTargetYaw3D = dirToCharacterYaw3D(characterFacingDirection);
  const chairTargetYaw3D = dirToChairYaw3D(characterFacingDirection);
  const facing2D = dirToSpriteFacing2D(characterFacingDirection);

  const collisionFootprint = computeRotatedBoxXZ(
    dp.x,
    dp.z,
    profile.bodyCenterLocal,
    profile.halfWidth,
    profile.halfDepth,
    rotY,
  );

  return {
    id: params.id,
    roomId: params.roomId,
    label: params.label,
    roleHint: params.roleHint,
    deskType: params.deskType,
    deskItemId: params.deskItemId,
    hasMonitor: profile.hasMonitor,
    deskPosition: { ...dp },
    deskOrientationRad: normalizeAngle(rotY),
    monitorPosition,
    monitorFacingDirection,
    chairPosition: { ...seatAnchor },
    seatAnchor,
    approachAnchor,
    alternateApproachAnchors,
    characterFacingDirection,
    characterTargetYaw3D,
    chairTargetYaw3D,
    facing2D,
    sitAnimationState: params.sitAnimationState ?? 'seated_idle',
    collisionFootprint,
    occupied: Boolean(params.occupied),
    occupiedByAgentId: params.occupiedByAgentId ?? null,
    manual: params.manual,
  };
}

/**
 * Derive a 2D sprite facing ('up' | 'down' | 'left' | 'right') from
 * chair position, desk/monitor position, and asset naming (never hardcoded).
 */
export function resolve2DSeatFacing(
  chairX: number,
  chairZ: number,
  monitorOrDeskX?: number,
  monitorOrDeskZ?: number,
  chairAssetId?: string,
  deskWidth?: number,
  deskHeight?: number,
): SpriteFacing2D {
  if (typeof monitorOrDeskX === 'number' && typeof monitorOrDeskZ === 'number') {
    let targetX = monitorOrDeskX;
    let targetZ = monitorOrDeskZ;
    if (
      typeof deskWidth === 'number' &&
      deskWidth > 0 &&
      typeof deskHeight === 'number' &&
      deskHeight > 0
    ) {
      const halfW = Math.max(0.05, deskWidth * 0.5 - 0.05);
      const halfH = Math.max(0.05, deskHeight * 0.5 - 0.05);
      const dxLeft = chairX - (monitorOrDeskX - halfW);
      const dxRight = monitorOrDeskX + halfW - chairX;
      const dzTop = chairZ - (monitorOrDeskZ - halfH);
      const dzBottom = monitorOrDeskZ + halfH - chairZ;
      if (dxLeft >= 0 && dxRight >= 0 && dzTop >= 0 && dzBottom >= 0) {
        const minSide = Math.min(dxLeft, dxRight, dzTop, dzBottom);
        if (minSide === dxLeft) return 'right';
        if (minSide === dxRight) return 'left';
        if (minSide === dzTop) return 'down';
        return 'up';
      }
      targetX = Math.max(monitorOrDeskX - halfW, Math.min(monitorOrDeskX + halfW, chairX));
      targetZ = Math.max(monitorOrDeskZ - halfH, Math.min(monitorOrDeskZ + halfH, chairZ));
    }
    if (Math.hypot(targetX - chairX, targetZ - chairZ) > 0.08) {
      return dirToSpriteFacing2D(unitDirXZ(chairX, chairZ, targetX, targetZ));
    }
  }
  const asset = (chairAssetId ?? '').toLowerCase();
  if (asset.includes('_north')) return 'up';
  if (asset.includes('_south')) return 'down';
  if (asset.includes('_east')) return 'right';
  if (asset.includes('_west')) return 'left';
  if (asset.includes('_right')) return 'right';
  if (asset.includes('_left')) return 'left';
  return 'down';
}
