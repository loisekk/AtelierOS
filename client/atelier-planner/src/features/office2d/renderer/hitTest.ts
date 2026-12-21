import { ROOM_ZONES_2D } from '../phaser/premium/planGeometry';
import { map3DTo2DCeoPose } from '../../simulation/ceoSync';
import type { Camera2D } from './Camera2D';
import type { Agent2D, HelperBotSnapshot, Office2DFrame } from '../types';
import type { PlacedItemMeta } from '../../ai-agents/types';

/** Project 3D PlacedItemMeta coordinates into 2D Phaser plan space for accurate 2D hit testing. */
export function projectItems3DTo2D(items: readonly PlacedItemMeta[]): PlacedItemMeta[] {
  return items.map((item) => {
    const pos2d = map3DTo2DCeoPose(item.position.x, item.position.z, item.rotation);
    return {
      ...item,
      position: { x: pos2d.x, z: pos2d.z },
      rotation: pos2d.yaw2d,
    };
  });
}

/** Project fallback 3D engine agent coordinates into 2D Phaser plan space before runtimeAgents spawn. */
export function projectAgents3DTo2D(agents: readonly Agent2D[]): Agent2D[] {
  return agents.map((agent) => {
    const pos2d = map3DTo2DCeoPose(agent.x, agent.z, 0);
    return {
      ...agent,
      x: pos2d.x,
      z: pos2d.z,
    };
  });
}

/** ── Phase 14.5/18 — hit testing ─────────────────────────────────────────
 *  Priority: agent > helper bot > pet > workstation > room. Pure functions:
 *  read state, return a hit description, mutate nothing. */

export interface PetHitCandidate {
  id: string;
  name: string;
  species: 'cat' | 'dog' | 'bird' | 'duck' | 'squirrel';
  state: string;
  x: number;
  z: number;
}

export type HitTarget =
  | { kind: 'agent'; id: string; agent: Agent2D }
  | { kind: 'bot'; id: string; bot: HelperBotSnapshot }
  | { kind: 'pet'; id: string; name: string; species: PetHitCandidate['species']; state: string }
  | { kind: 'workstation'; id: string; label: string }
  | { kind: 'display'; id: string; label: string; displayType: 'wall_screen' | 'projector_screen' }
  | { kind: 'room'; id: string; label: string }
  | null;

/** World-space hit test — shared by both renderers. */
export function hitTestWorldPoint(
  f: Pick<Office2DFrame, 'items' | 'agents'>,
  wx: number,
  wz: number,
  pets: PetHitCandidate[] = [],
  bots: HelperBotSnapshot[] = [],
): HitTarget {
  // ── 1. agents — nearest within ~0.75 world units ──
  let bestAgent: Agent2D | null = null;
  let bestD = 0.75;
  for (const a of f.agents) {
    const d = Math.hypot(a.x - wx, a.z - wz);
    if (d < bestD) { bestD = d; bestAgent = a; }
  }
  if (bestAgent) return { kind: 'agent', id: bestAgent.id, agent: bestAgent };

  // ── 2. helper bots — nearest within ~0.75 world units ──
  let bestBot: HelperBotSnapshot | null = null;
  let bestBD = 0.75;
  for (const b of bots) {
    const d = Math.hypot(b.x - wx, b.z - wz);
    if (d < bestBD) { bestBD = d; bestBot = b; }
  }
  if (bestBot) return { kind: 'bot', id: bestBot.id, bot: bestBot };

  // ── 3. pets & campus wildlife — nearest within ~0.75 world units ──
  let bestPet: PetHitCandidate | null = null;
  let bestPD = 0.75;
  for (const p of pets) {
    const d = Math.hypot(p.x - wx, p.z - wz);
    if (d < bestPD) { bestPD = d; bestPet = p; }
  }
  if (bestPet) {
    return {
      kind: 'pet',
      id: bestPet.id,
      name: bestPet.name,
      species: bestPet.species,
      state: bestPet.state,
    };
  }

  // ── 3. workstations — ws-flagged furniture items within ~1.0 world units ──
  let bestWs: { id: string; label: string } | null = null;
  let bestWD = 1.0;
  for (const it of f.items) {
    if (!it.ws) continue;
    const d = Math.hypot(it.position.x - wx, it.position.z - wz);
    if (d < bestWD) { bestWD = d; bestWs = { id: it.id, label: it.name }; }
  }
  if (bestWs) return { kind: 'workstation', id: bestWs.id, label: bestWs.label };

  // ── 3b. room displays & projectors — selectable without altering building geometry ──
  let bestDisp: { id: string; label: string; displayType: 'wall_screen' | 'projector_screen' } | null = null;
  let bestDispD = 1.2;
  for (const it of f.items) {
    if (it.type !== 'wall_screen' && it.type !== 'projector_screen') continue;
    const d = Math.hypot(it.position.x - wx, it.position.z - wz);
    if (d < bestDispD) {
      bestDispD = d;
      bestDisp = {
        id: it.id,
        label: it.name || (it.type === 'projector_screen' ? 'Projector Screen' : 'Wall Display'),
        displayType: it.type,
      };
    }
  }
  if (bestDisp) return { kind: 'display', ...bestDisp };

  // ── 4. room — the zone containing the world point ──
  const zone = ROOM_ZONES_2D.find(z =>
    wx >= z.minX && wx <= z.maxX && wz >= z.minZ && wz <= z.maxZ);
  if (zone) return { kind: 'room', id: zone.id, label: zone.label };

  return null;
}

/** Screen-space entry (Canvas renderer path) — converts then delegates. */
export function hitTest(
  cam: Camera2D, f: Office2DFrame, sx: number, sy: number,
): HitTarget {
  const world = cam.screenToWorld(sx, sy);
  return hitTestWorldPoint(f, world.x, world.z);
}