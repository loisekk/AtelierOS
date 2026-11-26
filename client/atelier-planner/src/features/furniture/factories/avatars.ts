import * as THREE from 'three';
import { createCharacterRig, getCharacterClips, SEATED_HIP_Y, STAND_HIP_Y } from './characterRig';
import type { CharacterClipName } from './characterRig';

export type { CharacterClipName };
export { getCharacterClips, SEATED_HIP_Y, STAND_HIP_Y };

export function createAgentAvatar(
  brandColor: string,
  role?: string,
  agentName?: string,
): THREE.Group {
  return createCharacterRig(brandColor, role, agentName);
}
