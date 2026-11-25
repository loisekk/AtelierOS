import { ROOM_ZONES_2D } from '../phaser/premium/planGeometry';
import type { Camera2D } from './Camera2D';
import type { Agent2D, Office2DFrame } from '../types';

/** ── Phase 14.5/18 — hit testing ─────────────────────────────────────────
 *  Priority: agent > workstation (ws-flagged desk item) > room. Screen-space
 *  entry (Canvas renderer) + world-space entry (Phaser scene). Pure
 *  functions: read state, return a hit description, mutate nothing. */

export interface PetHitCandidate {
  id: string;
  name: string;
  species: 'cat' | 'dog';
  state: string;
  x: number;
  z: number;
}

export type HitTarget =
  | { kind: 'agent'; id: string; agent: Agent2D }
  | { kind: 'pet'; id: string; name: string; species: 'cat' | 'dog'; state: string }
  | { kind: 'workstation'; id: string; label: string }
  | { kind: 'room'; id: string; label: string }
  | null;

/** World-space hit test — shared by both renderers. Agents get a generous
 *  world radius (they are the primary interaction target); pets & workstations
 *  next; rooms are the catch-all. */
export function hitTestWorldPoint(
  f: Pick<Office2DFrame, 'items' | 'agents'>,
  wx: number,
  wz: number,
  pets: PetHitCandidate[] = [],
): HitTarget {
  // ── 1. agents — nearest within ~0.75 world units ──
  let bestAgent: Agent2D | null = null;
  let bestD = 0.75;
  for (const a of f.agents) {
    const d = Math.hypot(a.x - wx, a.z - wz);
    if (d < bestD) { bestD = d; bestAgent = a; }
  }
  if (bestAgent) return { kind: 'agent', id: bestAgent.id, agent: bestAgent };

  // ── 2. pets — nearest within ~0.75 world units ──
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

  // ── 3. room — the zone containing the world point ──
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