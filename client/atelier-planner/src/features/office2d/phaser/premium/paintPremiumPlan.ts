/** ── Premium sheet painter (Reference A Reconstruction) ───────────────────
 *  Strictly aligned with AtelierOS Pixel 2d.png:
 *    1. Dark slate background (#201F2B) matching application shell
 *    2. Exterior landscaping: lush pixel-art tree groves, shrubs, cobblestone
 *       courtyard, and grand limestone entrance stairs
 *    3. Beveled 45-degree chamfers at southwest and southeast corners
 *    4. Rich, warm per-room floors: authentic oak planks, tile, and carpet
 *    5. High-tech violet CEO Brain rotunda with concentric purple rings and spokes
 *    6. Two-face extruded stone walls with warm sandstone coping and decorative piers
 *    7. Clean doorway portals into the longitudinal corridor spine
 *
 *  Furniture is rendered exclusively by the Phaser sprite layer from canonical
 *  hybrid assets, avoiding duplicate or misaligned 3D procedural shapes. */

import type { PlacedItemMeta } from '../../../ai-agents/types';
import { P2 } from './palette';
import { computePlanGeometry, ROTUNDA_2D, BOUNDS_2D } from './planGeometry';
import type { WallSeg, RoomZone } from './planGeometry';

const TAU = Math.PI * 2;

export interface PlanWorldRect { minX: number; minZ: number; w: number; h: number }

/** Deterministic seeded random generator */
function seedFrom(s: string): () => number {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const MATERIAL: Record<string, 'wood' | 'carpet' | 'tile' | 'none'> = {
  home_workspace: 'wood', showcase: 'wood', office_floor: 'wood', agent_space: 'wood',
  knowledge_hub: 'wood', meeting_room: 'wood', command_hub: 'tile', reception: 'tile',
  ai_club: 'carpet', brain_chamber: 'none',
};

// ════════════════════════════════════════════════════════════════════
export function paintPremiumPlan(
  ctx: CanvasRenderingContext2D,
  _items: PlacedItemMeta[], // Unused: 3D procedural furniture disabled in 2D
  ppu: number,
  world: PlanWorldRect,
): void {
  const plan = computePlanGeometry();
  const W = Math.round(world.w * ppu);
  const H = Math.round(world.h * ppu);

  // ── 1. Dark Slate Canvas Background (#201F2B) ───────────────────────
  ctx.fillStyle = P2.paper;
  ctx.fillRect(0, 0, W, H);

  // ── Enter World Space ──────────────────────────────────────────────
  ctx.save();
  ctx.setTransform(ppu, 0, 0, ppu, -world.minX * ppu, -world.minZ * ppu);

  // ── 2. Exterior Landscaping (Courtyard, Stairs, Trees) ──────────────
  paintExteriorCourtyard(ctx);
  paintGrandEntranceStairs(ctx);
  paintExteriorTrees(ctx);

  // ── 3. Building Slab & Contact Shadow ───────────────────────────────
  paintBuildingSlab(ctx);

  // ── 4. Corridors & Room Floors ──────────────────────────────────────
  paintCorridors(ctx);
  for (const room of plan.rooms) {
    paintRoomFloor(ctx, room);
  }
  paintRotundaFloor(ctx);
  paintReceptionMedallion(ctx);

  // ── 5. Architectural Walls (Two-Face Extrusion) ────────────────────
  for (const w of plan.walls) {
    paintWall(ctx, w);
  }
  paintBeveledCorners(ctx);
  paintRotundaWall(ctx);
  paintPillarsAndLintels(ctx, plan.rooms);

  ctx.restore(); // Back to screen space
}

// ── Exterior Cobblestone Courtyard ───────────────────────────────────
function paintExteriorCourtyard(ctx: CanvasRenderingContext2D): void {
  const pad = 3.6;
  const minX = BOUNDS_2D.minX - pad;
  const maxX = BOUNDS_2D.maxX + pad;
  const minZ = BOUNDS_2D.minZ - pad;
  const maxZ = BOUNDS_2D.maxZ + pad;

  // Outer Cobblestone Apron with 45° beveled southern corners
  ctx.fillStyle = P2.exterior.cobble;
  ctx.beginPath();
  ctx.moveTo(minX, minZ);
  ctx.lineTo(maxX, minZ);
  ctx.lineTo(maxX, maxZ - 5.0);
  ctx.lineTo(maxX - 5.0, maxZ);
  ctx.lineTo(minX + 5.0, maxZ);
  ctx.lineTo(minX, maxZ - 5.0);
  ctx.closePath();
  ctx.fill();

  // Cobblestone Joint Grid Pattern
  ctx.strokeStyle = P2.exterior.cobbleJoint;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  for (let x = Math.ceil(minX); x <= maxX; x += 1.0) {
    ctx.moveTo(x, minZ); ctx.lineTo(x, maxZ);
  }
  for (let z = Math.ceil(minZ); z <= maxZ; z += 1.0) {
    ctx.moveTo(minX, z); ctx.lineTo(maxX, z);
  }
  ctx.stroke();

  // Stone Curb Border
  ctx.strokeStyle = P2.exterior.curb;
  ctx.lineWidth = 0.22;
  ctx.stroke();
}

// ── Grand Limestone Entrance Stairs (South of Reception) ────────────
function paintGrandEntranceStairs(ctx: CanvasRenderingContext2D): void {
  const stairW = 10.8;
  const steps = 5;
  const startZ = 19.4;
  const stepDepth = 0.58;

  for (let s = 0; s < steps; s++) {
    const sw = stairW - s * 0.45;
    const sz = startZ + s * stepDepth;

    // Step side shadow
    ctx.fillStyle = P2.exterior.stairSide;
    ctx.fillRect(-sw / 2, sz + stepDepth - 0.12, sw, 0.12);

    // Step top tread
    ctx.fillStyle = s % 2 === 0 ? P2.exterior.stairTop : '#CFC0A7';
    ctx.fillRect(-sw / 2, sz, sw, stepDepth - 0.12);

    // Step border
    ctx.strokeStyle = P2.exterior.stairBorder;
    ctx.lineWidth = 0.04;
    ctx.strokeRect(-sw / 2, sz, sw, stepDepth);
  }

  // Flanking Stone Balustrades with Planters
  for (const side of [-1, 1]) {
    const bx = side * (stairW / 2 + 0.35);
    ctx.fillStyle = P2.walls.side;
    ctx.fillRect(bx - 0.45, startZ, 0.9, steps * stepDepth);
    ctx.fillStyle = P2.walls.top;
    ctx.fillRect(bx - 0.45, startZ, 0.9, 0.4);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.04;
    ctx.strokeRect(bx - 0.45, startZ, 0.9, steps * stepDepth);

    // Entrance stone urn planter
    drawOrnamentalPlanter(ctx, bx, startZ + 2.0);
  }
}

// ── Exterior Pixel-Art Tree Groves & Shrubbery ───────────────────────
function paintExteriorTrees(ctx: CanvasRenderingContext2D): void {
  // Organic, densely clustered trees and shrubs matching Reference A:
  // West grove (left side dense forest)
  const westTrees = [
    { x: -26.2, z: -21.5, r: 2.3 },
    { x: -24.2, z: -19.5, r: 1.7 },
    { x: -25.8, z: -16.5, r: 2.1 },
    { x: -23.8, z: -13.5, r: 1.6 },
    { x: -26.0, z: -11.0, r: 2.4 },
    { x: -24.0, z: -7.5,  r: 1.8 },
    { x: -25.8, z: -4.0,  r: 2.2 },
    { x: -23.8, z: -1.0,  r: 1.7 },
    { x: -26.0, z: 2.5,   r: 2.3 },
    { x: -24.0, z: 6.0,   r: 1.8 },
    { x: -25.8, z: 9.5,   r: 2.2 },
    { x: -23.8, z: 13.0,  r: 1.7 },
    { x: -26.0, z: 16.5,  r: 2.4 },
    { x: -24.2, z: 19.5,  r: 1.9 },
    { x: -22.5, z: 22.8,  r: 2.0 },
    { x: -25.2, z: 23.5,  r: 1.6 },
  ];

  // East grove (right side dense forest)
  const eastTrees = [
    { x: 26.2, z: -21.5, r: 2.3 },
    { x: 24.2, z: -19.5, r: 1.7 },
    { x: 25.8, z: -16.5, r: 2.1 },
    { x: 23.8, z: -13.5, r: 1.6 },
    { x: 26.0, z: -11.0, r: 2.4 },
    { x: 24.0, z: -7.5,  r: 1.8 },
    { x: 25.8, z: -4.0,  r: 2.2 },
    { x: 23.8, z: -1.0,  r: 1.7 },
    { x: 26.0, z: 2.5,   r: 2.3 },
    { x: 24.0, z: 6.0,   r: 1.8 },
    { x: 25.8, z: 9.5,   r: 2.2 },
    { x: 23.8, z: 13.0,  r: 1.7 },
    { x: 26.0, z: 16.5,  r: 2.4 },
    { x: 24.2, z: 19.5,  r: 1.9 },
    { x: 22.5, z: 22.8,  r: 2.0 },
    { x: 25.2, z: 23.5,  r: 1.6 },
  ];

  // North trees (flanking and crowning rotunda)
  const northTrees = [
    { x: -21.0, z: -22.5, r: 2.0 },
    { x: -16.0, z: -22.8, r: 1.8 },
    { x: -11.0, z: -22.5, r: 1.9 },
    { x: -6.5,  z: -23.2, r: 1.7 },
    { x: 6.5,   z: -23.2, r: 1.7 },
    { x: 11.0,  z: -22.5, r: 1.9 },
    { x: 16.0,  z: -22.8, r: 1.8 },
    { x: 21.0,  z: -22.5, r: 2.0 },
  ];

  // South entrance trees (flanking grand stairs)
  const southTrees = [
    { x: -13.5, z: 23.0, r: 2.1 },
    { x: -9.5,  z: 23.2, r: 1.9 },
    { x: -7.0,  z: 24.0, r: 1.6 },
    { x: 7.0,   z: 24.0, r: 1.6 },
    { x: 9.5,   z: 23.2, r: 1.9 },
    { x: 13.5,  z: 23.0, r: 2.1 },
  ];

  const allTrees = [...westTrees, ...eastTrees, ...northTrees, ...southTrees];
  for (const t of allTrees) {
    drawPixelTree(ctx, t.x, t.z, t.r);
  }

  // Small bushes and shrubs nestled between trees
  const shrubs = [
    { x: -23.0, z: -16.5, r: 0.9 },
    { x: -23.2, z: -10.5, r: 0.8 },
    { x: -23.1, z: -4.5,  r: 0.85 },
    { x: -23.0, z: 3.5,   r: 0.9 },
    { x: -23.2, z: 10.5,  r: 0.8 },
    { x: -23.1, z: 16.5,  r: 0.85 },
    { x: 23.0,  z: -16.5, r: 0.9 },
    { x: 23.2,  z: -10.5, r: 0.8 },
    { x: 23.1,  z: -4.5,  r: 0.85 },
    { x: 23.0,  z: 3.5,   r: 0.9 },
    { x: 23.2,  z: 10.5,  r: 0.8 },
    { x: 23.1,  z: 16.5,  r: 0.85 },
  ];
  for (const s of shrubs) {
    drawPixelShrub(ctx, s.x, s.z, s.r);
  }
}

function drawPixelShrub(ctx: CanvasRenderingContext2D, x: number, z: number, r: number): void {
  ctx.fillStyle = 'rgba(16, 12, 8, 0.35)';
  ctx.beginPath();
  ctx.ellipse(x, z + r * 0.4, r, r * 0.5, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = P2.exterior.treeDark;
  ctx.beginPath(); ctx.arc(x, z, r, 0, TAU); ctx.fill();
  ctx.fillStyle = P2.exterior.treeMid;
  ctx.beginPath(); ctx.arc(x - 0.05, z - 0.05, r * 0.8, 0, TAU); ctx.fill();
  ctx.fillStyle = P2.exterior.treeLight;
  ctx.beginPath(); ctx.arc(x - 0.1, z - 0.1, r * 0.55, 0, TAU); ctx.fill();
}

function drawPixelTree(ctx: CanvasRenderingContext2D, x: number, z: number, r: number): void {
  // Tree Trunk & Ground Shadow
  ctx.fillStyle = 'rgba(16, 12, 8, 0.45)';
  ctx.beginPath();
  ctx.ellipse(x + 0.25, z + r * 0.75, r * 0.85, r * 0.45, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = P2.exterior.trunk;
  ctx.fillRect(x - 0.25, z, 0.5, r * 0.75);
  ctx.fillStyle = P2.exterior.trunkShadow;
  ctx.fillRect(x, z, 0.25, r * 0.75);

  // Multi-tier Foliage Canopy (Shadow → Mid → Light → Highlight)
  const lobes = [
    { ox: 0,     oz: 0,      rad: r },
    { ox: -0.4,  oz: -0.2,   rad: r * 0.85 },
    { ox: 0.4,   oz: -0.2,   rad: r * 0.85 },
    { ox: 0,     oz: -0.45,  rad: r * 0.75 },
    { ox: -0.25, oz: 0.25,   rad: r * 0.8 },
    { ox: 0.25,  oz: 0.25,   rad: r * 0.8 },
  ];

  // Base outline & dark shadow
  ctx.fillStyle = P2.exterior.treeDark;
  ctx.strokeStyle = P2.exterior.treeBorder;
  ctx.lineWidth = 0.08;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox, z + l.oz, l.rad, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }

  // Mid foliage
  ctx.fillStyle = P2.exterior.treeMid;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox - 0.08, z + l.oz - 0.08, l.rad * 0.85, 0, TAU);
    ctx.fill();
  }

  // Light green sunlight layer
  ctx.fillStyle = P2.exterior.treeLight;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox - 0.16, z + l.oz - 0.16, l.rad * 0.65, 0, TAU);
    ctx.fill();
  }

  // Sunlight highlight glint (NW facing)
  ctx.fillStyle = P2.exterior.treeHighlight;
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(x + l.ox - 0.24, z + l.oz - 0.24, l.rad * 0.35, 0, TAU);
    ctx.fill();
  }
}

function drawOrnamentalPlanter(ctx: CanvasRenderingContext2D, x: number, z: number): void {
  // Stone pedestal
  ctx.fillStyle = P2.walls.side;
  ctx.fillRect(x - 0.35, z - 0.35, 0.7, 0.7);
  ctx.fillStyle = P2.walls.top;
  ctx.fillRect(x - 0.35, z - 0.35, 0.7, 0.2);
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.04;
  ctx.strokeRect(x - 0.35, z - 0.35, 0.7, 0.7);

  // Potted Ficus
  ctx.fillStyle = P2.exterior.treeDark;
  ctx.beginPath(); ctx.arc(x, z - 0.3, 0.45, 0, TAU); ctx.fill();
  ctx.fillStyle = P2.exterior.treeLight;
  ctx.beginPath(); ctx.arc(x - 0.1, z - 0.4, 0.3, 0, TAU); ctx.fill();
}

// ── Building Slab & Ground Drop Shadow ───────────────────────────────
function paintBuildingSlab(ctx: CanvasRenderingContext2D): void {
  const bw = BOUNDS_2D.maxX - BOUNDS_2D.minX;
  const bh = BOUNDS_2D.maxZ - BOUNDS_2D.minZ;

  // Layered isometric contact shadow
  ctx.fillStyle = 'rgba(16, 12, 8, 0.50)';
  ctx.fillRect(BOUNDS_2D.minX + 0.45, BOUNDS_2D.minZ + 0.55, bw, bh);
  ctx.fillStyle = 'rgba(16, 12, 8, 0.30)';
  ctx.fillRect(BOUNDS_2D.minX + 0.22, BOUNDS_2D.minZ + 0.28, bw, bh);

  // Sturdy Foundation Slab
  ctx.fillStyle = P2.floorBase;
  ctx.fillRect(BOUNDS_2D.minX, BOUNDS_2D.minZ, bw, bh);
}

// ── Corridors ────────────────────────────────────────────────────────
function paintCorridors(ctx: CanvasRenderingContext2D): void {
  // West Longitudinal Corridor (x = -8.4 to -6.4)
  ctx.fillStyle = P2.corridor;
  ctx.fillRect(-8.4, BOUNDS_2D.minZ, 2.0, BOUNDS_2D.maxZ - BOUNDS_2D.minZ);

  // East Longitudinal Corridor (x = 6.4 to 8.4)
  ctx.fillRect(6.4, BOUNDS_2D.minZ, 2.0, BOUNDS_2D.maxZ - BOUNDS_2D.minZ);

  // Central Transverse Passages
  ctx.fillRect(-6.4, 2.2, 12.8, 1.2);   // Command Hub <-> Meeting Room
  ctx.fillRect(-6.4, 11.6, 12.8, 1.2);  // Meeting Room <-> Reception

  // Corridor Tile Joint Lines
  ctx.strokeStyle = P2.corridorJoint;
  ctx.lineWidth = 0.03;
  ctx.beginPath();
  for (let z = BOUNDS_2D.minZ; z <= BOUNDS_2D.maxZ; z += 1.2) {
    ctx.moveTo(-8.4, z); ctx.lineTo(-6.4, z);
    ctx.moveTo(6.4, z);  ctx.lineTo(8.4, z);
  }
  ctx.stroke();
}

// ── Room Floors with Authentic Materials ─────────────────────────────
function paintRoomFloor(ctx: CanvasRenderingContext2D, room: RoomZone): void {
  const w = room.maxX - room.minX;
  const h = room.maxZ - room.minZ;
  ctx.fillStyle = P2.rooms[room.id] ?? P2.floorBase;
  ctx.fillRect(room.minX, room.minZ, w, h);

  ctx.save();
  ctx.beginPath();
  ctx.rect(room.minX, room.minZ, w, h);
  ctx.clip();

  const mat = MATERIAL[room.id] ?? 'wood';
  const rnd = seedFrom(room.id);

  if (mat === 'wood') {
    // Horizontal wood planks
    const plankH = 0.44;
    ctx.strokeStyle = P2.materials.wood;
    ctx.lineWidth = 0.022;
    ctx.beginPath();
    for (let z = room.minZ + plankH; z < room.maxZ; z += plankH) {
      ctx.moveTo(room.minX, z); ctx.lineTo(room.maxX, z);
    }
    ctx.stroke();

    // Staggered vertical plank joints
    ctx.strokeStyle = P2.materials.woodEdge;
    ctx.lineWidth = 0.018;
    ctx.beginPath();
    let row = 0;
    for (let z = room.minZ; z < room.maxZ; z += plankH, row++) {
      const offset = room.minX + ((row * 0.73) % 1.6);
      for (let x = offset; x < room.maxX; x += 1.6) {
        ctx.moveTo(x, z); ctx.lineTo(x, z + plankH);
      }
    }
    ctx.stroke();
  } else if (mat === 'carpet') {
    // Soft stippled cozy club lounge pattern
    ctx.fillStyle = P2.materials.carpet;
    for (let z = room.minZ + 0.2; z < room.maxZ; z += 0.35) {
      for (let x = room.minX + 0.2; x < room.maxX; x += 0.35) {
        ctx.beginPath();
        ctx.arc(x + (rnd() - 0.5) * 0.16, z + (rnd() - 0.5) * 0.16, 0.038, 0, TAU);
        ctx.fill();
      }
    }
  } else if (mat === 'tile') {
    // Elegant grid tiles for Command Hub & Reception
    const tileSize = 0.72;
    ctx.strokeStyle = P2.materials.tile;
    ctx.lineWidth = 0.02;
    ctx.beginPath();
    for (let x = room.minX + tileSize; x < room.maxX; x += tileSize) {
      ctx.moveTo(x, room.minZ); ctx.lineTo(x, room.maxZ);
    }
    for (let z = room.minZ + tileSize; z < room.maxZ; z += tileSize) {
      ctx.moveTo(room.minX, z); ctx.lineTo(room.maxX, z);
    }
    ctx.stroke();
  }

  // Inset Ambient Shadow along Top & Left Walls
  let ao = ctx.createLinearGradient(0, room.minZ, 0, room.minZ + 0.75);
  ao.addColorStop(0, P2.aoTop);
  ao.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = ao;
  ctx.fillRect(room.minX, room.minZ, w, 0.75);

  ao = ctx.createLinearGradient(room.minX, 0, room.minX + 0.55, 0);
  ao.addColorStop(0, P2.aoTop);
  ao.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = ao;
  ctx.fillRect(room.minX, room.minZ, 0.55, h);

  ctx.restore();
}

// ── High-Tech Violet CEO Brain Rotunda ───────────────────────────────
function paintRotundaFloor(ctx: CanvasRenderingContext2D): void {
  const { cx, cz, rDais } = ROTUNDA_2D;

  // Cosmic dark violet dais base
  const g = ctx.createRadialGradient(cx, cz, 0.5, cx, cz, rDais);
  g.addColorStop(0, P2.brain.dais);
  g.addColorStop(1, P2.rooms.brain_chamber);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cz, rDais, 0, TAU);
  ctx.fill();

  // Concentric neon purple energy rings
  ctx.strokeStyle = P2.brain.daisRing;
  ctx.lineWidth = 0.045;
  for (const r of [1.4, 2.5, 3.6, 4.6]) {
    ctx.beginPath();
    ctx.arc(cx, cz, r, 0, TAU);
    ctx.stroke();
  }

  // 8 Radial Energy Spokes
  ctx.strokeStyle = P2.brain.spokes;
  ctx.lineWidth = 0.035;
  for (let a = 0; a < 8; a++) {
    const angle = (a * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 1.4, cz + Math.sin(angle) * 1.4);
    ctx.lineTo(cx + Math.cos(angle) * 4.6, cz + Math.sin(angle) * 4.6);
    ctx.stroke();
  }

  // Central glowing purple core under hologram
  const coreGlow = ctx.createRadialGradient(cx, cz, 0.2, cx, cz, 2.4);
  coreGlow.addColorStop(0, P2.brain.glow);
  coreGlow.addColorStop(1, 'rgba(168, 85, 247, 0)');
  ctx.fillStyle = coreGlow;
  ctx.beginPath();
  ctx.arc(cx, cz, 2.4, 0, TAU);
  ctx.fill();
}

// ── Reception Foyer Floor Medallion ──────────────────────────────────
function paintReceptionMedallion(ctx: CanvasRenderingContext2D): void {
  const cx = 0.0;
  const cz = 16.5;

  ctx.strokeStyle = 'rgba(74, 52, 36, 0.35)';
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.arc(cx, cz, 2.8, 0, TAU);
  ctx.stroke();

  ctx.fillStyle = 'rgba(216, 190, 160, 0.25)';
  ctx.beginPath();
  ctx.arc(cx, cz, 2.0, 0, TAU);
  ctx.fill();
}

// ── Two-Face Extruded Walls ──────────────────────────────────────────
function paintWall(ctx: CanvasRenderingContext2D, w: WallSeg): void {
  const wallH = 0.36; // Isometric extrusion height
  const half = w.t / 2;

  // Doorway split calculation
  const spans: [number, number][] = [];
  let cur = w.from;
  const doors = [...w.doors].sort((a, b) => a.at - b.at);

  for (const d of doors) {
    const dStart = d.at - d.half;
    const dEnd = d.at + d.half;
    if (dStart > cur) spans.push([cur, dStart]);
    cur = Math.max(cur, dEnd);
  }
  if (cur < w.to) spans.push([cur, w.to]);

  for (const [x0, x1] of spans) {
    if (x1 <= x0) continue;

    if (w.axis === 'x') {
      const z = w.at;
      // Floor shadow
      ctx.fillStyle = P2.walls.shadow;
      ctx.fillRect(x0 + 0.12, z + half + wallH, (x1 - x0), 0.24);

      // Vertical front elevation face
      ctx.fillStyle = P2.walls.side;
      ctx.fillRect(x0, z + half, (x1 - x0), wallH);

      // Top coping face
      ctx.fillStyle = P2.walls.top;
      ctx.fillRect(x0, z - half, (x1 - x0), w.t);

      // Crisp dark outline
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.04;
      ctx.strokeRect(x0, z - half, (x1 - x0), w.t + wallH);
    } else {
      const x = w.at;
      const z0 = x0;
      const z1 = x1;

      // Floor shadow
      ctx.fillStyle = P2.walls.shadow;
      ctx.fillRect(x + half + wallH, z0 + 0.12, 0.24, (z1 - z0));

      // Side elevation face
      ctx.fillStyle = P2.walls.side;
      ctx.fillRect(x + half, z0, wallH, (z1 - z0));

      // Top coping face
      ctx.fillStyle = P2.walls.top;
      ctx.fillRect(x - half, z0, w.t, (z1 - z0));

      // Crisp outline
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.04;
      ctx.strokeRect(x - half, z0, w.t + wallH, (z1 - z0));
    }
  }

  // Stone threshold floor plates at door openings
  for (const d of w.doors) {
    const dStart = d.at - d.half;
    const dLen = d.half * 2;
    ctx.fillStyle = '#CFC0A7';
    if (w.axis === 'x') {
      ctx.fillRect(dStart, w.at - half, dLen, w.t);
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.03;
      ctx.strokeRect(dStart, w.at - half, dLen, w.t);
    } else {
      ctx.fillRect(w.at - half, dStart, w.t, dLen);
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.03;
      ctx.strokeRect(w.at - half, dStart, w.t, dLen);
    }
  }
}

// ── 45° Beveled Southwest & Southeast Exterior Corner Walls ──────────
function paintBeveledCorners(ctx: CanvasRenderingContext2D): void {
  const corners = [
    // Southwest bevel: (-22.7, 15.1) to (-18.4, 19.4)
    { x1: BOUNDS_2D.minX, z1: BOUNDS_2D.maxZ - 4.3, x2: BOUNDS_2D.minX + 4.3, z2: BOUNDS_2D.maxZ },
    // Southeast bevel: (22.7, 15.1) to (18.4, 19.4)
    { x1: BOUNDS_2D.maxX, z1: BOUNDS_2D.maxZ - 4.3, x2: BOUNDS_2D.maxX - 4.3, z2: BOUNDS_2D.maxZ },
  ];

  ctx.lineWidth = 0.44;
  for (const c of corners) {
    // Side extrusion
    ctx.strokeStyle = P2.walls.side;
    ctx.beginPath();
    ctx.moveTo(c.x1 + 0.15, c.z1 + 0.25);
    ctx.lineTo(c.x2 + 0.15, c.z2 + 0.25);
    ctx.stroke();

    // Top coping
    ctx.strokeStyle = P2.walls.top;
    ctx.beginPath();
    ctx.moveTo(c.x1, c.z1);
    ctx.lineTo(c.x2, c.z2);
    ctx.stroke();

    // Dark outline
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.05;
    ctx.stroke();
  }
}

// ── Rotunda Circular Extruded Wall ───────────────────────────────────
function paintRotundaWall(ctx: CanvasRenderingContext2D): void {
  const { cx, cz, rOuter } = ROTUNDA_2D;

  // Extruded side face
  ctx.strokeStyle = P2.walls.side;
  ctx.lineWidth = 0.46;
  ctx.beginPath();
  ctx.arc(cx + 0.14, cz + 0.22, rOuter, 0, TAU);
  ctx.stroke();

  // Top coping ring
  ctx.strokeStyle = P2.walls.top;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter, 0, TAU);
  ctx.stroke();

  // Outlines
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.045;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter + 0.23, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter - 0.23, 0, TAU);
  ctx.stroke();

  // Golden archway accents at south entryway
  ctx.strokeStyle = '#D4AF37';
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter, Math.PI * 0.35, Math.PI * 0.65);
  ctx.stroke();
}

// ── Decorative Pillars & Lintels ─────────────────────────────────────
function paintPillarsAndLintels(ctx: CanvasRenderingContext2D, rooms: RoomZone[]): void {
  const pierSize = 0.52;
  const drawPier = (px: number, pz: number) => {
    ctx.fillStyle = P2.walls.side;
    ctx.fillRect(px - pierSize / 2, pz - pierSize / 2, pierSize, pierSize + 0.15);
    ctx.fillStyle = P2.walls.pillarTop;
    ctx.fillRect(px - pierSize / 2, pz - pierSize / 2, pierSize, pierSize);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.04;
    ctx.strokeRect(px - pierSize / 2, pz - pierSize / 2, pierSize, pierSize + 0.15);
  };

  for (const r of rooms) {
    drawPier(r.minX, r.minZ);
    drawPier(r.maxX, r.minZ);
    drawPier(r.minX, r.maxZ);
    drawPier(r.maxX, r.maxZ);
  }
}
