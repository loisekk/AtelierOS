import * as THREE from 'three';

export type CharacterClipName =
  | 'idle_stand'
  | 'walk'
  | 'run'
  | 'turn'
  | 'sit_down'
  | 'seated_idle'
  | 'seated_work'
  | 'thinking'
  | 'stand_up'
  | 'interact'
  | 'celebrate';

export interface RoleAppearance {
  topColor: number;
  pantsColor: number;
  shoeColor: number;
  skinColor: number;
  hairColor: number;
  accentColor: number;
  hasTie?: boolean;
}

const ROLE_PALETTES: Record<string, Partial<RoleAppearance>> = {
  CEO:          { topColor: 0x26232a, pantsColor: 0x1c1b20, accentColor: 0xd4622b, hasTie: true },
  Frontend:     { topColor: 0x3b6088, pantsColor: 0x252830, accentColor: 0x60a5fa },
  Backend:      { topColor: 0x346b57, pantsColor: 0x222726, accentColor: 0x34d399 },
  QA:           { topColor: 0xb06834, pantsColor: 0x2a2523, accentColor: 0xf59e0b },
  Research:     { topColor: 0xebe6dd, pantsColor: 0x2d3038, accentColor: 0xa855f7 },
  Operations:   { topColor: 0x695088, pantsColor: 0x26242d, accentColor: 0xc084fc },
  Design:       { topColor: 0xb84e62, pantsColor: 0x292427, accentColor: 0xf472b6 },
  Receptionist: { topColor: 0x4b5c4d, pantsColor: 0x232624, accentColor: 0xeab308, hasTie: true },
};

const SKIN_TONES = [0xe0ac69, 0xd49b5e, 0xf1c27d, 0xc68642, 0x8d5524] as const;
const HAIR_TONES = [0x3b2a1a, 0x1f1916, 0x5c3a21, 0x2a2321, 0x7b532f] as const;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function resolveAppearance(role?: string, agentName?: string): RoleAppearance {
  const seed = hashString(`${role ?? 'Staff'}:${agentName ?? 'Agent'}`);
  const preset = (role && ROLE_PALETTES[role]) || {};
  return {
    topColor: preset.topColor ?? 0xf0ebe2,
    pantsColor: preset.pantsColor ?? 0x2a2a2e,
    shoeColor: preset.shoeColor ?? 0x1c1c1e,
    skinColor: preset.skinColor ?? SKIN_TONES[seed % SKIN_TONES.length],
    hairColor: preset.hairColor ?? HAIR_TONES[(seed >>> 3) % HAIR_TONES.length],
    accentColor: preset.accentColor ?? 0xd4622b,
    hasTie: preset.hasTie ?? false,
  };
}

// ── RIG METRICS (meters; Bone_Root y=0 touches the floor sole cleanly) ──
export const STAND_HIP_Y = 0.89;
export const SEATED_HIP_Y = 0.56;
const HIP_TO_THIGH_Y = -0.04;
const THIGH_LEN = 0.38;
const SHIN_LEN = 0.38;
const SOLE_OFFSET = 0.09; // Bottom of shoe in Bone_Foot local space = -0.09

const q = (rx = 0, ry = 0, rz = 0): [number, number, number, number] => {
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  return [quat.x, quat.y, quat.z, quat.w];
};

function quatTrack(boneName: string, times: number[], poses: Array<[number, number, number]>): THREE.QuaternionKeyframeTrack {
  const values: number[] = [];
  for (const [rx, ry, rz] of poses) {
    values.push(...q(rx, ry, rz));
  }
  return new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values);
}

function posTrack(boneName: string, times: number[], positions: Array<[number, number, number]>): THREE.VectorKeyframeTrack {
  const values: number[] = [];
  for (const [x, y, z] of positions) {
    values.push(x, y, z);
  }
  return new THREE.VectorKeyframeTrack(`${boneName}.position`, times, values);
}

let cachedClips: Record<CharacterClipName, THREE.AnimationClip> | null = null;

/**
 * Shared skeletal AnimationClip library aligned to Bone_* names inside every character rig.
 * Walk and run clips perform zero XZ root translation; navigation drives planar motion.
 */
export function getCharacterClips(): Record<CharacterClipName, THREE.AnimationClip> {
  if (cachedClips) return cachedClips;

  // 1. idle_stand (loop, 3.0s) — Upright breathing stance, soles flush on y=0
  const idle_stand = new THREE.AnimationClip('idle_stand', 3.0, [
    posTrack('Bone_Hips', [0, 1.5, 3.0], [[0, STAND_HIP_Y, 0], [0, STAND_HIP_Y + 0.006, 0], [0, STAND_HIP_Y, 0]]),
    quatTrack('Bone_Hips', [0, 1.5, 3.0], [[0, 0, 0], [0, 0.02, 0], [0, 0, 0]]),
    quatTrack('Bone_Spine', [0, 1.5, 3.0], [[0.02, 0, 0], [0.0, 0, 0], [0.02, 0, 0]]),
    quatTrack('Bone_Chest', [0, 1.5, 3.0], [[0, 0, 0], [-0.02, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_Head', [0, 0.9, 2.0, 3.0], [[0, 0, 0], [0.02, 0.07, 0], [-0.01, -0.06, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighL', [0, 3.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighR', [0, 3.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinL', [0, 3.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinR', [0, 3.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootL', [0, 3.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', [0, 3.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', [0, 1.5, 3.0], [[0.04, 0, 0.08], [0.02, 0, 0.10], [0.04, 0, 0.08]]),
    quatTrack('Bone_UpperArmR', [0, 1.5, 3.0], [[0.04, 0, -0.08], [0.02, 0, -0.10], [0.04, 0, -0.08]]),
    quatTrack('Bone_ForearmL', [0, 3.0], [[-0.18, 0, 0], [-0.18, 0, 0]]),
    quatTrack('Bone_ForearmR', [0, 3.0], [[-0.18, 0, 0], [-0.18, 0, 0]]),
  ]);

  // 2. walk (loop, 0.88s) — Two full strides, zero root XZ offset, clear knee bend & opposite arm swing
  const wt = [0, 0.22, 0.44, 0.66, 0.88];
  const walk = new THREE.AnimationClip('walk', 0.88, [
    posTrack('Bone_Hips', wt, [
      [0, STAND_HIP_Y - 0.025, 0],
      [0, STAND_HIP_Y + 0.015, 0],
      [0, STAND_HIP_Y - 0.025, 0],
      [0, STAND_HIP_Y + 0.015, 0],
      [0, STAND_HIP_Y - 0.025, 0],
    ]),
    quatTrack('Bone_Hips', wt, [
      [0, -0.06, 0.02],
      [0, 0.0, -0.02],
      [0, 0.06, -0.02],
      [0, 0.0, 0.02],
      [0, -0.06, 0.02],
    ]),
    quatTrack('Bone_Spine', wt, [
      [0.05, 0.05, 0],
      [0.04, 0.0, 0],
      [0.05, -0.05, 0],
      [0.04, 0.0, 0],
      [0.05, 0.05, 0],
    ]),
    quatTrack('Bone_Chest', wt, [
      [0.02, 0.06, 0],
      [0.02, 0, 0],
      [0.02, -0.06, 0],
      [0.02, 0, 0],
      [0.02, 0.06, 0],
    ]),
    quatTrack('Bone_Head', wt, [
      [-0.04, -0.04, 0],
      [-0.03, 0, 0],
      [-0.04, 0.04, 0],
      [-0.03, 0, 0],
      [-0.04, -0.04, 0],
    ]),
    quatTrack('Bone_ThighL', wt, [
      [-0.48, 0, 0],
      [0.02, 0, 0],
      [0.42, 0, 0],
      [-0.28, 0, 0],
      [-0.48, 0, 0],
    ]),
    quatTrack('Bone_ShinL', wt, [
      [0.14, 0, 0],
      [0.06, 0, 0],
      [0.36, 0, 0],
      [0.78, 0, 0],
      [0.14, 0, 0],
    ]),
    quatTrack('Bone_FootL', wt, [
      [-0.12, 0, 0],
      [0.0, 0, 0],
      [0.24, 0, 0],
      [-0.08, 0, 0],
      [-0.12, 0, 0],
    ]),
    quatTrack('Bone_ThighR', wt, [
      [0.42, 0, 0],
      [-0.28, 0, 0],
      [-0.48, 0, 0],
      [0.02, 0, 0],
      [0.42, 0, 0],
    ]),
    quatTrack('Bone_ShinR', wt, [
      [0.36, 0, 0],
      [0.78, 0, 0],
      [0.14, 0, 0],
      [0.06, 0, 0],
      [0.36, 0, 0],
    ]),
    quatTrack('Bone_FootR', wt, [
      [0.24, 0, 0],
      [-0.08, 0, 0],
      [-0.12, 0, 0],
      [0.0, 0, 0],
      [0.24, 0, 0],
    ]),
    quatTrack('Bone_UpperArmL', wt, [
      [0.40, 0, 0.08],
      [0.0, 0, 0.08],
      [-0.42, 0, 0.08],
      [0.0, 0, 0.08],
      [0.40, 0, 0.08],
    ]),
    quatTrack('Bone_ForearmL', wt, [
      [-0.28, 0, 0],
      [-0.36, 0, 0],
      [-0.56, 0, 0],
      [-0.36, 0, 0],
      [-0.28, 0, 0],
    ]),
    quatTrack('Bone_UpperArmR', wt, [
      [-0.42, 0, -0.08],
      [0.0, 0, -0.08],
      [0.40, 0, -0.08],
      [0.0, 0, -0.08],
      [-0.42, 0, -0.08],
    ]),
    quatTrack('Bone_ForearmR', wt, [
      [-0.56, 0, 0],
      [-0.36, 0, 0],
      [-0.28, 0, 0],
      [-0.36, 0, 0],
      [-0.56, 0, 0],
    ]),
  ]);

  // 3. run (loop, 0.56s)
  const rt = [0, 0.14, 0.28, 0.42, 0.56];
  const run = new THREE.AnimationClip('run', 0.56, [
    posTrack('Bone_Hips', rt, [
      [0, STAND_HIP_Y - 0.04, 0],
      [0, STAND_HIP_Y + 0.03, 0],
      [0, STAND_HIP_Y - 0.04, 0],
      [0, STAND_HIP_Y + 0.03, 0],
      [0, STAND_HIP_Y - 0.04, 0],
    ]),
    quatTrack('Bone_Hips', rt, [[0, -0.09, 0], [0, 0, 0], [0, 0.09, 0], [0, 0, 0], [0, -0.09, 0]]),
    quatTrack('Bone_Spine', [0, 0.56], [[0.14, 0, 0], [0.14, 0, 0]]),
    quatTrack('Bone_Chest', [0, 0.56], [[0.04, 0, 0], [0.04, 0, 0]]),
    quatTrack('Bone_Head', [0, 0.56], [[-0.12, 0, 0], [-0.12, 0, 0]]),
    quatTrack('Bone_ThighL', rt, [[-0.70, 0, 0], [0.05, 0, 0], [0.58, 0, 0], [-0.45, 0, 0], [-0.70, 0, 0]]),
    quatTrack('Bone_ShinL', rt, [[0.24, 0, 0], [0.22, 0, 0], [0.64, 0, 0], [1.10, 0, 0], [0.24, 0, 0]]),
    quatTrack('Bone_FootL', rt, [[-0.10, 0, 0], [0, 0, 0], [0.25, 0, 0], [0, 0, 0], [-0.10, 0, 0]]),
    quatTrack('Bone_ThighR', rt, [[0.58, 0, 0], [-0.45, 0, 0], [-0.70, 0, 0], [0.05, 0, 0], [0.58, 0, 0]]),
    quatTrack('Bone_ShinR', rt, [[0.64, 0, 0], [1.10, 0, 0], [0.24, 0, 0], [0.22, 0, 0], [0.64, 0, 0]]),
    quatTrack('Bone_FootR', rt, [[0.25, 0, 0], [0, 0, 0], [-0.10, 0, 0], [0, 0, 0], [0.25, 0, 0]]),
    quatTrack('Bone_UpperArmL', rt, [[0.65, 0, 0.1], [0, 0, 0.1], [-0.65, 0, 0.1], [0, 0, 0.1], [0.65, 0, 0.1]]),
    quatTrack('Bone_UpperArmR', rt, [[-0.65, 0, -0.1], [0, 0, -0.1], [0.65, 0, -0.1], [0, 0, -0.1], [-0.65, 0, -0.1]]),
    quatTrack('Bone_ForearmL', [0, 0.56], [[-1.12, 0, 0], [-1.12, 0, 0]]),
    quatTrack('Bone_ForearmR', [0, 0.56], [[-1.12, 0, 0], [-1.12, 0, 0]]),
  ]);

  // 4. turn (loop, 0.6s) — Pivot preparation step
  const turn = new THREE.AnimationClip('turn', 0.6, [
    posTrack('Bone_Hips', [0, 0.3, 0.6], [[0, STAND_HIP_Y, 0], [0, STAND_HIP_Y - 0.02, 0], [0, STAND_HIP_Y, 0]]),
    quatTrack('Bone_Spine', [0, 0.3, 0.6], [[0.03, 0, 0], [0.05, 0.12, 0], [0.03, 0, 0]]),
    quatTrack('Bone_Head', [0, 0.3, 0.6], [[0, 0, 0], [0, 0.18, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighL', [0, 0.3, 0.6], [[0, 0, 0], [-0.14, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinL', [0, 0.3, 0.6], [[0, 0, 0], [0.20, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighR', [0, 0.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinR', [0, 0.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootL', [0, 0.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', [0, 0.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', [0, 0.6], [[0.06, 0, 0.12], [0.06, 0, 0.12]]),
    quatTrack('Bone_UpperArmR', [0, 0.6], [[0.06, 0, -0.12], [0.06, 0, -0.12]]),
  ]);

  // 5. sit_down (one-shot, 0.40s) — Smooth descent maintaining y=0 sole clearance
  const st = [0, 0.20, 0.40];
  const sit_down = new THREE.AnimationClip('sit_down', 0.40, [
    posTrack('Bone_Hips', st, [[0, STAND_HIP_Y, 0], [0, 0.78, 0.02], [0, SEATED_HIP_Y, 0]]),
    quatTrack('Bone_Spine', st, [[0.02, 0, 0], [0.16, 0, 0], [0.04, 0, 0]]),
    quatTrack('Bone_ThighL', st, [[0, 0, 0], [-0.78, 0, 0], [-1.45, 0, 0]]),
    quatTrack('Bone_ThighR', st, [[0, 0, 0], [-0.78, 0, 0], [-1.45, 0, 0]]),
    quatTrack('Bone_ShinL', st, [[0, 0, 0], [0.78, 0, 0], [1.45, 0, 0]]),
    quatTrack('Bone_ShinR', st, [[0, 0, 0], [0.78, 0, 0], [1.45, 0, 0]]),
    quatTrack('Bone_FootL', st, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', st, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', st, [[0, 0, 0.08], [-0.26, 0, 0.10], [-0.36, 0, 0.08]]),
    quatTrack('Bone_UpperArmR', st, [[0, 0, -0.08], [-0.26, 0, -0.10], [-0.36, 0, -0.08]]),
    quatTrack('Bone_ForearmL', st, [[-0.18, 0, 0], [-0.46, 0, 0], [-0.62, 0, 0]]),
    quatTrack('Bone_ForearmR', st, [[-0.18, 0, 0], [-0.46, 0, 0], [-0.62, 0, 0]]),
  ]);

  // 6. seated_idle (loop, 3.2s) — Calm seated posture on chair at SEATED_HIP_Y
  const seated_idle = new THREE.AnimationClip('seated_idle', 3.2, [
    posTrack('Bone_Hips', [0, 3.2], [[0, SEATED_HIP_Y, 0], [0, SEATED_HIP_Y, 0]]),
    quatTrack('Bone_Hips', [0, 3.2], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_Spine', [0, 1.6, 3.2], [[0.03, 0, 0], [0.05, 0, 0], [0.03, 0, 0]]),
    quatTrack('Bone_Chest', [0, 1.6, 3.2], [[0, 0, 0], [-0.02, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_Head', [0, 1.0, 2.2, 3.2], [[0, 0, 0], [0.02, 0.08, 0], [-0.03, -0.07, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighL', [0, 3.2], [[-1.45, 0, 0], [-1.45, 0, 0]]),
    quatTrack('Bone_ThighR', [0, 3.2], [[-1.45, 0, 0], [-1.45, 0, 0]]),
    quatTrack('Bone_ShinL', [0, 3.2], [[1.45, 0, 0], [1.45, 0, 0]]),
    quatTrack('Bone_ShinR', [0, 3.2], [[1.45, 0, 0], [1.45, 0, 0]]),
    quatTrack('Bone_FootL', [0, 3.2], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', [0, 3.2], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', [0, 1.6, 3.2], [[-0.36, 0, 0.08], [-0.33, 0, 0.08], [-0.36, 0, 0.08]]),
    quatTrack('Bone_UpperArmR', [0, 1.6, 3.2], [[-0.36, 0, -0.08], [-0.33, 0, -0.08], [-0.36, 0, -0.08]]),
    quatTrack('Bone_ForearmL', [0, 1.6, 3.2], [[-0.62, 0, 0], [-0.58, 0, 0], [-0.62, 0, 0]]),
    quatTrack('Bone_ForearmR', [0, 1.6, 3.2], [[-0.62, 0, 0], [-0.58, 0, 0], [-0.62, 0, 0]]),
  ]);

  // 7. seated_work (loop, 0.8s) — Active typing at keyboard + screen focus
  const tw = [0, 0.2, 0.4, 0.6, 0.8];
  const seated_work = new THREE.AnimationClip('seated_work', 0.8, [
    posTrack('Bone_Hips', [0, 0.8], [[0, SEATED_HIP_Y, 0], [0, SEATED_HIP_Y, 0]]),
    quatTrack('Bone_Hips', [0, 0.8], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_Spine', [0, 0.4, 0.8], [[0.10, 0, 0], [0.12, 0, 0], [0.10, 0, 0]]),
    quatTrack('Bone_Chest', [0, 0.4, 0.8], [[0.03, -0.03, 0], [0.03, 0.03, 0], [0.03, -0.03, 0]]),
    quatTrack('Bone_Head', [0, 0.4, 0.8], [[0.08, -0.04, 0], [0.06, 0.05, 0], [0.08, -0.04, 0]]),
    quatTrack('Bone_ThighL', [0, 0.8], [[-1.45, 0, 0], [-1.45, 0, 0]]),
    quatTrack('Bone_ThighR', [0, 0.8], [[-1.45, 0, 0], [-1.45, 0, 0]]),
    quatTrack('Bone_ShinL', [0, 0.8], [[1.45, 0, 0], [1.45, 0, 0]]),
    quatTrack('Bone_ShinR', [0, 0.8], [[1.45, 0, 0], [1.45, 0, 0]]),
    quatTrack('Bone_FootL', [0, 0.8], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', [0, 0.8], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', tw, [[-0.50, 0, 0.06], [-0.46, 0, 0.06], [-0.52, 0, 0.06], [-0.47, 0, 0.06], [-0.50, 0, 0.06]]),
    quatTrack('Bone_UpperArmR', tw, [[-0.47, 0, -0.06], [-0.52, 0, -0.06], [-0.46, 0, -0.06], [-0.50, 0, -0.06], [-0.47, 0, -0.06]]),
    quatTrack('Bone_ForearmL', tw, [[-0.64, 0, 0], [-0.78, 0, 0], [-0.62, 0, 0], [-0.76, 0, 0], [-0.64, 0, 0]]),
    quatTrack('Bone_ForearmR', tw, [[-0.76, 0, 0], [-0.62, 0, 0], [-0.78, 0, 0], [-0.64, 0, 0], [-0.76, 0, 0]]),
  ]);

  // 8. thinking (loop, 2.6s) — Upright contemplative hand-to-chin pose
  const thinking = new THREE.AnimationClip('thinking', 2.6, [
    posTrack('Bone_Hips', [0, 2.6], [[0, STAND_HIP_Y, 0], [0, STAND_HIP_Y, 0]]),
    quatTrack('Bone_Hips', [0, 2.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_Spine', [0, 1.3, 2.6], [[0.03, 0, 0], [0.05, 0.04, 0], [0.03, 0, 0]]),
    quatTrack('Bone_Head', [0, 1.3, 2.6], [[0.06, 0.04, 0.08], [0.04, -0.06, 0.10], [0.06, 0.04, 0.08]]),
    quatTrack('Bone_ThighL', [0, 2.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighR', [0, 2.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinL', [0, 2.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinR', [0, 2.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootL', [0, 2.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', [0, 2.6], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', [0, 2.6], [[0.04, 0, 0.08], [0.04, 0, 0.08]]),
    quatTrack('Bone_ForearmL', [0, 2.6], [[-0.45, 0, 0.15], [-0.45, 0, 0.15]]),
    quatTrack('Bone_UpperArmR', [0, 1.3, 2.6], [[-0.92, 0.18, -0.06], [-0.95, 0.18, -0.04], [-0.92, 0.18, -0.06]]),
    quatTrack('Bone_ForearmR', [0, 1.3, 2.6], [[-1.32, 0, -0.18], [-1.36, 0, -0.18], [-1.32, 0, -0.18]]),
  ]);

  // 9. stand_up (one-shot, 0.36s) — Reverse of sit_down with zero sole penetration
  const ut = [0, 0.18, 0.36];
  const stand_up = new THREE.AnimationClip('stand_up', 0.36, [
    posTrack('Bone_Hips', ut, [[0, SEATED_HIP_Y, 0], [0, 0.78, 0.02], [0, STAND_HIP_Y, 0]]),
    quatTrack('Bone_Spine', ut, [[0.04, 0, 0], [0.16, 0, 0], [0.02, 0, 0]]),
    quatTrack('Bone_ThighL', ut, [[-1.45, 0, 0], [-0.78, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighR', ut, [[-1.45, 0, 0], [-0.78, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinL', ut, [[1.45, 0, 0], [0.78, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinR', ut, [[1.45, 0, 0], [0.78, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootL', ut, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', ut, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', ut, [[-0.36, 0, 0.08], [-0.20, 0, 0.10], [0.04, 0, 0.08]]),
    quatTrack('Bone_UpperArmR', ut, [[-0.36, 0, -0.08], [-0.20, 0, -0.10], [0.04, 0, -0.08]]),
    quatTrack('Bone_ForearmL', ut, [[-0.62, 0, 0], [-0.38, 0, 0], [-0.18, 0, 0]]),
    quatTrack('Bone_ForearmR', ut, [[-0.62, 0, 0], [-0.38, 0, 0], [-0.18, 0, 0]]),
  ]);

  // 10. interact (one-shot, 1.0s) — Standing gesture / handshake / reach
  const interact = new THREE.AnimationClip('interact', 1.0, [
    posTrack('Bone_Hips', [0, 1.0], [[0, STAND_HIP_Y, 0], [0, STAND_HIP_Y, 0]]),
    quatTrack('Bone_Spine', [0, 0.5, 1.0], [[0.02, 0, 0], [0.08, -0.06, 0], [0.02, 0, 0]]),
    quatTrack('Bone_Head', [0, 0.35, 0.7, 1.0], [[0, 0, 0], [0.10, 0, 0], [-0.02, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighL', [0, 1.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ThighR', [0, 1.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinL', [0, 1.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_ShinR', [0, 1.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootL', [0, 1.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_FootR', [0, 1.0], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('Bone_UpperArmL', [0, 1.0], [[0.04, 0, 0.08], [0.04, 0, 0.08]]),
    quatTrack('Bone_UpperArmR', [0, 0.4, 0.7, 1.0], [[0.04, 0, -0.08], [-0.95, 0.12, -0.06], [-0.85, 0.10, -0.06], [0.04, 0, -0.08]]),
    quatTrack('Bone_ForearmR', [0, 0.4, 1.0], [[-0.18, 0, 0], [-0.42, 0, 0], [-0.18, 0, 0]]),
  ]);

  // 11. celebrate (loop, 0.8s) — Joyful cheer while keeping floor contact valid
  const ct = [0, 0.2, 0.4, 0.6, 0.8];
  const celebrate = new THREE.AnimationClip('celebrate', 0.8, [
    posTrack('Bone_Hips', ct, [
      [0, STAND_HIP_Y - 0.04, 0],
      [0, STAND_HIP_Y + 0.08, 0],
      [0, STAND_HIP_Y - 0.03, 0],
      [0, STAND_HIP_Y + 0.08, 0],
      [0, STAND_HIP_Y - 0.04, 0],
    ]),
    quatTrack('Bone_Spine', ct, [[-0.04, 0, 0], [-0.08, 0, 0.05], [-0.04, 0, 0], [-0.08, 0, -0.05], [-0.04, 0, 0]]),
    quatTrack('Bone_Head', ct, [[-0.10, 0, 0], [-0.14, 0, 0], [-0.08, 0, 0], [-0.14, 0, 0], [-0.10, 0, 0]]),
    quatTrack('Bone_ThighL', ct, [[-0.16, 0, 0], [0.04, 0, 0], [-0.14, 0, 0], [0.04, 0, 0], [-0.16, 0, 0]]),
    quatTrack('Bone_ThighR', ct, [[-0.16, 0, 0], [0.04, 0, 0], [-0.14, 0, 0], [0.04, 0, 0], [-0.16, 0, 0]]),
    quatTrack('Bone_ShinL', ct, [[0.32, 0, 0], [0.04, 0, 0], [0.28, 0, 0], [0.04, 0, 0], [0.32, 0, 0]]),
    quatTrack('Bone_ShinR', ct, [[0.32, 0, 0], [0.04, 0, 0], [0.28, 0, 0], [0.04, 0, 0], [0.32, 0, 0]]),
    quatTrack('Bone_FootL', ct, [[-0.14, 0, 0], [0, 0, 0], [-0.12, 0, 0], [0, 0, 0], [-0.14, 0, 0]]),
    quatTrack('Bone_FootR', ct, [[-0.14, 0, 0], [0, 0, 0], [-0.12, 0, 0], [0, 0, 0], [-0.14, 0, 0]]),
    quatTrack('Bone_UpperArmL', ct, [[-2.35, 0, 0.25], [-2.55, 0, 0.35], [-2.35, 0, 0.25], [-2.55, 0, 0.35], [-2.35, 0, 0.25]]),
    quatTrack('Bone_UpperArmR', ct, [[-2.35, 0, -0.25], [-2.55, 0, -0.35], [-2.35, 0, -0.25], [-2.55, 0, -0.35], [-2.35, 0, -0.25]]),
    quatTrack('Bone_ForearmL', [0, 0.8], [[-0.25, 0, 0], [-0.25, 0, 0]]),
    quatTrack('Bone_ForearmR', [0, 0.8], [[-0.25, 0, 0], [-0.25, 0, 0]]),
  ]);

  cachedClips = {
    idle_stand,
    walk,
    run,
    turn,
    sit_down,
    seated_idle,
    seated_work,
    thinking,
    stand_up,
    interact,
    celebrate,
  };
  return cachedClips;
}

function makePart(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  return m;
}

/**
 * Builds an articulated humanoid rig with hierarchical THREE.Bones rooted at
 * `Bone_Root` (exact foot-sole contact at y = 0). Forward faces +Z cleanly.
 */
export function createCharacterRig(
  brandColor: string,
  role?: string,
  agentName?: string,
): THREE.Group {
  const palette = resolveAppearance(role, agentName);

  const skinMat = new THREE.MeshStandardMaterial({ color: palette.skinColor, roughness: 0.62 });
  const topMat = new THREE.MeshStandardMaterial({ color: palette.topColor, roughness: 0.86 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: palette.pantsColor, roughness: 0.78 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: palette.shoeColor, roughness: 0.42, metalness: 0.14 });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d6, roughness: 0.82 });
  const hairMat = new THREE.MeshStandardMaterial({ color: palette.hairColor, roughness: 0.72 });
  const glassesMat = new THREE.MeshStandardMaterial({ color: brandColor, metalness: 0.82, roughness: 0.2 });
  const accentMat = new THREE.MeshStandardMaterial({ color: palette.accentColor, roughness: 0.55 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.12, metalness: 0.5 });

  const root = new THREE.Group();
  root.name = 'CharacterRig';

  const boneRoot = new THREE.Bone();
  boneRoot.name = 'Bone_Root';
  root.add(boneRoot);

  // Hips bone starts standing at y = STAND_HIP_Y (mixer drives pose transitions)
  const boneHips = new THREE.Bone();
  boneHips.name = 'Bone_Hips';
  boneHips.position.set(0, STAND_HIP_Y, 0);
  boneRoot.add(boneHips);

  // Pelvis geometry centered around hip pivot
  boneHips.add(makePart(new THREE.BoxGeometry(0.34, 0.15, 0.24), pantsMat, 0, 0, 0));
  // Belt trim
  boneHips.add(makePart(new THREE.BoxGeometry(0.35, 0.04, 0.25), shoeMat, 0, 0.06, 0, false));

  // Spine -> Chest -> Head
  const boneSpine = new THREE.Bone();
  boneSpine.name = 'Bone_Spine';
  boneSpine.position.set(0, 0.08, 0);
  boneHips.add(boneSpine);
  boneSpine.add(makePart(new THREE.BoxGeometry(0.35, 0.22, 0.23), topMat, 0, 0.10, 0));

  const boneChest = new THREE.Bone();
  boneChest.name = 'Bone_Chest';
  boneChest.position.set(0, 0.22, 0);
  boneSpine.add(boneChest);
  boneChest.add(makePart(new THREE.BoxGeometry(0.42, 0.26, 0.25), topMat, 0, 0.10, 0));
  boneChest.add(makePart(new THREE.CylinderGeometry(0.085, 0.11, 0.06, 12), topMat, 0, 0.24, 0, false));

  // Role badge / lanyard or executive tie
  if (palette.hasTie) {
    boneChest.add(makePart(new THREE.BoxGeometry(0.055, 0.24, 0.025), accentMat, 0, 0.08, 0.132, false));
  } else {
    boneChest.add(makePart(new THREE.BoxGeometry(0.08, 0.05, 0.015), accentMat, 0.10, 0.14, 0.13, false));
  }

  const boneHead = new THREE.Bone();
  boneHead.name = 'Bone_Head';
  boneHead.position.set(0, 0.26, 0);
  boneChest.add(boneHead);

  // Neck + sculpted head + styled hair + glasses facing +Z
  boneHead.add(makePart(new THREE.CylinderGeometry(0.062, 0.075, 0.10, 10), skinMat, 0, 0.01, 0, false));
  boneHead.add(makePart(new THREE.BoxGeometry(0.23, 0.26, 0.23), skinMat, 0, 0.16, 0));
  boneHead.add(makePart(new THREE.BoxGeometry(0.25, 0.11, 0.25), hairMat, 0, 0.30, -0.005));
  boneHead.add(makePart(new THREE.BoxGeometry(0.235, 0.17, 0.07), hairMat, 0, 0.18, -0.105));
  boneHead.add(makePart(new THREE.BoxGeometry(0.045, 0.13, 0.18), hairMat, -0.12, 0.19, -0.01));
  boneHead.add(makePart(new THREE.BoxGeometry(0.045, 0.13, 0.18), hairMat, 0.12, 0.19, -0.01));
  // Glasses & eyes on +Z face
  boneHead.add(makePart(new THREE.BoxGeometry(0.24, 0.022, 0.022), glassesMat, 0, 0.18, 0.118, false));
  boneHead.add(makePart(new THREE.BoxGeometry(0.082, 0.062, 0.012), eyeMat, -0.064, 0.18, 0.122, false));
  boneHead.add(makePart(new THREE.BoxGeometry(0.082, 0.062, 0.012), eyeMat, 0.064, 0.18, 0.122, false));
  boneHead.add(makePart(new THREE.BoxGeometry(0.018, 0.018, 0.12), glassesMat, -0.12, 0.18, 0.06, false));
  boneHead.add(makePart(new THREE.BoxGeometry(0.018, 0.018, 0.12), glassesMat, 0.12, 0.18, 0.06, false));

  // Articulated Arms
  const buildArm = (side: 'L' | 'R', xSign: number) => {
    const upper = new THREE.Bone();
    upper.name = `Bone_UpperArm${side}`;
    upper.position.set(xSign * 0.255, 0.18, 0);
    boneChest.add(upper);

    // Shoulder joint sphere + sleeve
    upper.add(makePart(new THREE.SphereGeometry(0.064, 10, 8), topMat, 0, 0, 0));
    upper.add(makePart(new THREE.BoxGeometry(0.105, 0.24, 0.11), topMat, 0, -0.12, 0));

    const forearm = new THREE.Bone();
    forearm.name = `Bone_Forearm${side}`;
    forearm.position.set(0, -0.24, 0);
    upper.add(forearm);

    forearm.add(makePart(new THREE.SphereGeometry(0.048, 8, 8), skinMat, 0, 0, 0, false));
    forearm.add(makePart(new THREE.BoxGeometry(0.086, 0.22, 0.09), skinMat, 0, -0.11, 0));
    forearm.add(makePart(new THREE.BoxGeometry(0.082, 0.08, 0.105), skinMat, 0, -0.24, 0.01));

    return { upper, forearm };
  };

  buildArm('L', -1);
  buildArm('R', 1);

  // Articulated Legs: Bone_Thigh -> Bone_Shin -> Bone_Foot (sole at local -0.09)
  const buildLeg = (side: 'L' | 'R', xSign: number) => {
    const thigh = new THREE.Bone();
    thigh.name = `Bone_Thigh${side}`;
    thigh.position.set(xSign * 0.102, HIP_TO_THIGH_Y, 0);
    boneHips.add(thigh);

    thigh.add(makePart(new THREE.SphereGeometry(0.08, 10, 8), pantsMat, 0, 0, 0));
    thigh.add(makePart(new THREE.BoxGeometry(0.155, THIGH_LEN, 0.16), pantsMat, 0, -THIGH_LEN / 2, 0));

    const shin = new THREE.Bone();
    shin.name = `Bone_Shin${side}`;
    shin.position.set(0, -THIGH_LEN, 0);
    thigh.add(shin);

    // Knee cap ensures seamless bend in seated & stride poses
    shin.add(makePart(new THREE.SphereGeometry(0.072, 10, 8), pantsMat, 0, 0, 0));
    shin.add(makePart(new THREE.BoxGeometry(0.14, SHIN_LEN, 0.145), pantsMat, 0, -SHIN_LEN / 2, 0));

    const foot = new THREE.Bone();
    foot.name = `Bone_Foot${side}`;
    foot.position.set(0, -SHIN_LEN, 0);
    shin.add(foot);

    // Ankle sphere + shoe body + sneaker sole flush at y = -SOLE_OFFSET (-0.09)
    foot.add(makePart(new THREE.SphereGeometry(0.056, 8, 8), shoeMat, 0, -0.01, 0, false));
    foot.add(makePart(new THREE.BoxGeometry(0.145, 0.062, 0.25), shoeMat, 0, -0.044, 0.048));
    foot.add(makePart(new THREE.BoxGeometry(0.15, 0.025, 0.26), soleMat, 0, -SOLE_OFFSET + 0.0125, 0.048, false));

    return { thigh, shin, foot };
  };

  buildLeg('L', -1);
  buildLeg('R', 1);

  root.userData.isAvatar = true;
  root.userData.isRiggedCharacter = true;
  root.userData.head = boneHead;
  root.userData.boneHips = boneHips;
  root.userData.skeletonRoot = boneRoot;

  return root;
}
