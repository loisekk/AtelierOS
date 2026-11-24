/** ── Modular Architectural Component Library (Reference A Reconstruction) ──
 *  Production-grade 2D pixel-art architectural rendering system strictly
 *  matched to AtelierOS Pixel 2d.png.
 *
 *  Components:
 *    · Straight Wall Segments (with 3-tone sandstone coping, running-bond
 *      masonry elevation, baseboards, and floor contact drop shadows)
 *    · Structural Support Pillars & Piers (raised stone caps, multi-tone
 *      faceted shafts, base plinths, and floor shadows)
 *    · Doorway Frames & Stone Threshold Plates (jamb pillars and floor sills)
 *    · 45-Degree Beveled Southern Corner Walls (stepped pixel-art brick coping)
 *    · Circular Rotunda Coping & Radial Masonry (concentric rings, radial joints)
 *    · Foundation Slab & Exterior Curbing (multi-tier beveled ground plinths)
 */

import { P2 } from './palette';
import type { WallSeg, DoorGap, PillarDef } from './planGeometry';

const TAU = Math.PI * 2;
export const WALL_HEIGHT = 0.36; // Isometric extrusion height in world units

// ════════════════════════════════════════════════════════════════════
// 1. STRAIGHT WALL SEGMENTS
// ════════════════════════════════════════════════════════════════════

export function drawWallSegment(
  ctx: CanvasRenderingContext2D,
  w: WallSeg,
  wallH = WALL_HEIGHT,
): void {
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

  for (const [s0, s1] of spans) {
    if (s1 <= s0) continue;
    const len = s1 - s0;

    if (w.axis === 'x') {
      const z = w.at;

      // ── Floor Contact Drop Shadow ──
      ctx.fillStyle = P2.walls.shadow;
      ctx.fillRect(s0 + 0.08, z + half + wallH, len, 0.20);
      ctx.fillStyle = P2.walls.shadowSoft;
      ctx.fillRect(s0 + 0.14, z + half + wallH + 0.16, len - 0.08, 0.12);

      // ── Vertical Front Elevation Face ──
      // Base masonry face
      ctx.fillStyle = P2.walls.side;
      ctx.fillRect(s0, z + half, len, wallH);

      // Lower dark stone course
      ctx.fillStyle = P2.walls.sideDark;
      ctx.fillRect(s0, z + half + wallH * 0.55, len, wallH * 0.45);

      // Top sunlit edge highlight
      ctx.fillStyle = P2.walls.sideHighlight;
      ctx.fillRect(s0, z + half, len, 0.05);

      // Baseboard trim at bottom of face
      ctx.fillStyle = P2.walls.baseboard;
      ctx.fillRect(s0, z + half + wallH - 0.05, len, 0.05);

      // Vertical running-bond mortar joints every ~1.4u
      ctx.strokeStyle = P2.walls.mortar;
      ctx.lineWidth = 0.024;
      ctx.beginPath();
      for (let x = s0 + 1.2; x < s1; x += 1.4) {
        ctx.moveTo(x, z + half + 0.05);
        ctx.lineTo(x, z + half + wallH - 0.05);
      }
      ctx.stroke();

      // ── Sandstone Coping Top Face ──
      ctx.fillStyle = P2.walls.top;
      ctx.fillRect(s0, z - half, len, w.t);

      // NW sunlight highlight edge along top of coping
      ctx.fillStyle = P2.walls.topHighlight;
      ctx.fillRect(s0, z - half, len, 0.04);
      ctx.fillRect(s0, z - half, 0.04, w.t);

      // SE shadow groove along bottom of coping
      ctx.fillStyle = P2.walls.topShadow;
      ctx.fillRect(s0, z + half - 0.04, len, 0.04);
      ctx.fillRect(s1 - 0.04, z - half, 0.04, w.t);

      // Transverse coping stone joints every ~1.4u
      ctx.strokeStyle = P2.walls.topJoint;
      ctx.lineWidth = 0.022;
      ctx.beginPath();
      for (let x = s0 + 1.4; x < s1; x += 1.4) {
        ctx.moveTo(x, z - half + 0.02);
        ctx.lineTo(x, z + half - 0.02);
      }
      ctx.stroke();

      // Faint light glint along stone cut
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 0.016;
      ctx.beginPath();
      for (let x = s0 + 1.42; x < s1; x += 1.4) {
        ctx.moveTo(x, z - half + 0.02);
        ctx.lineTo(x, z + half - 0.02);
      }
      ctx.stroke();

      // Crisp architectural boundary
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.038;
      ctx.strokeRect(s0, z - half, len, w.t + wallH);
    } else {
      // ── Vertical Wall (axis === 'z') ──
      const x = w.at;
      const z0 = s0;
      const z1 = s1;

      // Floor Contact Drop Shadow to the east
      ctx.fillStyle = P2.walls.shadow;
      ctx.fillRect(x + half + wallH, z0 + 0.08, 0.20, len);
      ctx.fillStyle = P2.walls.shadowSoft;
      ctx.fillRect(x + half + wallH + 0.16, z0 + 0.14, 0.12, len - 0.08);

      // Extruded side elevation face
      ctx.fillStyle = P2.walls.side;
      ctx.fillRect(x + half, z0, wallH, len);

      // Darker right-facing stone course
      ctx.fillStyle = P2.walls.sideDark;
      ctx.fillRect(x + half + wallH * 0.45, z0, wallH * 0.55, len);

      // Left sunlit edge
      ctx.fillStyle = P2.walls.sideHighlight;
      ctx.fillRect(x + half, z0, 0.05, len);

      // Baseboard trim on east bottom edge
      ctx.fillStyle = P2.walls.baseboard;
      ctx.fillRect(x + half + wallH - 0.05, z0, 0.05, len);

      // Horizontal masonry joints every ~1.4u
      ctx.strokeStyle = P2.walls.mortar;
      ctx.lineWidth = 0.024;
      ctx.beginPath();
      for (let z = z0 + 1.2; z < z1; z += 1.4) {
        ctx.moveTo(x + half + 0.05, z);
        ctx.lineTo(x + half + wallH - 0.05, z);
      }
      ctx.stroke();

      // Sandstone Coping Top Face
      ctx.fillStyle = P2.walls.top;
      ctx.fillRect(x - half, z0, w.t, len);

      // NW sunlight highlight along west edge
      ctx.fillStyle = P2.walls.topHighlight;
      ctx.fillRect(x - half, z0, 0.04, len);
      ctx.fillRect(x - half, z0, w.t, 0.04);

      // SE shadow groove along east edge
      ctx.fillStyle = P2.walls.topShadow;
      ctx.fillRect(x + half - 0.04, z0, 0.04, len);
      ctx.fillRect(x - half, z1 - 0.04, w.t, 0.04);

      // Transverse coping stone joints every ~1.4u
      ctx.strokeStyle = P2.walls.topJoint;
      ctx.lineWidth = 0.022;
      ctx.beginPath();
      for (let z = z0 + 1.4; z < z1; z += 1.4) {
        ctx.moveTo(x - half + 0.02, z);
        ctx.lineTo(x + half - 0.02, z);
      }
      ctx.stroke();

      // Crisp architectural boundary
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.038;
      ctx.strokeRect(x - half, z0, w.t + wallH, len);
    }
  }
}

// ════════════════════════════════════════════════════════════════════
// 2. STRUCTURAL SUPPORT PILLARS & PIERS
// ════════════════════════════════════════════════════════════════════

export function drawStructuralPillar(
  ctx: CanvasRenderingContext2D,
  pillar: PillarDef,
  wallH = WALL_HEIGHT,
): void {
  const { x, z, size: s } = pillar;
  const hs = s / 2;

  // ── 1. Floor Drop Shadow ──
  ctx.fillStyle = P2.walls.shadow;
  ctx.fillRect(x - hs + 0.08, z + hs + wallH, s, 0.18);
  ctx.fillStyle = P2.walls.shadowSoft;
  ctx.fillRect(x - hs + 0.12, z + hs + wallH + 0.14, s - 0.06, 0.10);

  // ── 2. Plinth Base (Anchors column to foundation floor) ──
  ctx.fillStyle = P2.walls.pillarPlinth;
  ctx.fillRect(x - hs - 0.02, z + hs + wallH - 0.06, s + 0.04, 0.06);

  // ── 3. Pillar Shaft Face (Vertical Extrusion) ──
  // Multi-tone faceted shading (NW sunlight)
  const leftW = s * 0.35;
  const midW = s * 0.35;
  const rightW = s - leftW - midW;

  // Left face (light)
  ctx.fillStyle = P2.walls.pillarShaftLight;
  ctx.fillRect(x - hs, z + hs, leftW, wallH - 0.06);

  // Middle face (neutral)
  ctx.fillStyle = P2.walls.pillarShaft;
  ctx.fillRect(x - hs + leftW, z + hs, midW, wallH - 0.06);

  // Right face (dark)
  ctx.fillStyle = P2.walls.pillarShaftDark;
  ctx.fillRect(x - hs + leftW + midW, z + hs, rightW, wallH - 0.06);

  // ── 4. Raised Square Stone Cap ──
  ctx.fillStyle = P2.walls.pillarTop;
  ctx.fillRect(x - hs, z - hs, s, s);

  // NW sunlight bevel highlight on cap
  ctx.fillStyle = P2.walls.pillarCapHighlight;
  ctx.fillRect(x - hs, z - hs, s, 0.04);
  ctx.fillRect(x - hs, z - hs, 0.04, s);

  // SE shadow bevel on cap
  ctx.fillStyle = P2.walls.pillarCapShadow;
  ctx.fillRect(x - hs, z + hs - 0.04, s, 0.04);
  ctx.fillRect(x + hs - 0.04, z - hs, 0.04, s);

  // Center subtle recess or decorative inlay
  if (s >= 0.50) {
    ctx.strokeStyle = 'rgba(74, 52, 36, 0.45)';
    ctx.lineWidth = 0.02;
    ctx.strokeRect(x - hs + 0.08, z - hs + 0.08, s - 0.16, s - 0.16);
  }

  // ── 5. Crisp Architectural Outline ──
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.038;
  ctx.strokeRect(x - hs, z - hs, s, s + wallH);
}

// ════════════════════════════════════════════════════════════════════
// 3. DOORWAY FRAMES & THRESHOLD PLATES
// ════════════════════════════════════════════════════════════════════

export function drawDoorwayThreshold(
  ctx: CanvasRenderingContext2D,
  door: DoorGap,
  wall: WallSeg,
): void {
  const dStart = door.at - door.half;
  const dLen = door.half * 2;
  const half = wall.t / 2;

  if (wall.axis === 'x') {
    const z = wall.at;

    // Stone sill plate spanning opening
    ctx.fillStyle = P2.walls.threshold;
    ctx.fillRect(dStart, z - half, dLen, wall.t);

    // Inner bevel shadow and joints
    ctx.fillStyle = P2.walls.thresholdDark;
    ctx.fillRect(dStart, z + half - 0.04, dLen, 0.04);

    // Threshold slab dividers (2 or 3 slabs across doorway)
    ctx.strokeStyle = P2.walls.thresholdJoint;
    ctx.lineWidth = 0.022;
    ctx.beginPath();
    ctx.moveTo(door.at, z - half);
    ctx.lineTo(door.at, z + half);
    ctx.stroke();

    // Dark border
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.032;
    ctx.strokeRect(dStart, z - half, dLen, wall.t);
  } else {
    const x = wall.at;

    // Stone sill plate spanning opening
    ctx.fillStyle = P2.walls.threshold;
    ctx.fillRect(x - half, dStart, wall.t, dLen);

    // Inner bevel shadow and joints
    ctx.fillStyle = P2.walls.thresholdDark;
    ctx.fillRect(x + half - 0.04, dStart, 0.04, dLen);

    // Threshold slab dividers
    ctx.strokeStyle = P2.walls.thresholdJoint;
    ctx.lineWidth = 0.022;
    ctx.beginPath();
    ctx.moveTo(x - half, door.at);
    ctx.lineTo(x + half, door.at);
    ctx.stroke();

    // Dark border
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.032;
    ctx.strokeRect(x - half, dStart, wall.t, dLen);
  }
}

// ════════════════════════════════════════════════════════════════════
// 4. 45-DEGREE BEVELED SOUTHERN CORNER WALLS
// ════════════════════════════════════════════════════════════════════

export function drawBeveledCornerWall(
  ctx: CanvasRenderingContext2D,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  thickness: number,
  wallH = WALL_HEIGHT,
): void {
  // Diagonal vector & perpendicular normal
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len === 0) return;

  const nx = -dz / len;
  const nz = dx / len;
  const hnX = nx * (thickness / 2);
  const hnZ = nz * (thickness / 2);

  // ── 1. Floor Drop Shadow along diagonal face ──
  ctx.fillStyle = P2.walls.shadow;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX + 0.10, z1 - hnZ + wallH + 0.08);
  ctx.lineTo(x2 - hnX + 0.10, z2 - hnZ + wallH + 0.08);
  ctx.lineTo(x2 - hnX + 0.10, z2 - hnZ + wallH + 0.26);
  ctx.lineTo(x1 - hnX + 0.10, z1 - hnZ + wallH + 0.26);
  ctx.closePath();
  ctx.fill();

  // ── 2. Extruded Elevation Face (Southward extrusion) ──
  ctx.fillStyle = P2.walls.side;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX, z1 - hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ + wallH);
  ctx.lineTo(x1 - hnX, z1 - hnZ + wallH);
  ctx.closePath();
  ctx.fill();

  // Lower dark stone course
  ctx.fillStyle = P2.walls.sideDark;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX, z1 - hnZ + wallH * 0.55);
  ctx.lineTo(x2 - hnX, z2 - hnZ + wallH * 0.55);
  ctx.lineTo(x2 - hnX, z2 - hnZ + wallH);
  ctx.lineTo(x1 - hnX, z1 - hnZ + wallH);
  ctx.closePath();
  ctx.fill();

  // Baseboard trim at floor line
  ctx.fillStyle = P2.walls.baseboard;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX, z1 - hnZ + wallH - 0.05);
  ctx.lineTo(x2 - hnX, z2 - hnZ + wallH - 0.05);
  ctx.lineTo(x2 - hnX, z2 - hnZ + wallH);
  ctx.lineTo(x1 - hnX, z1 - hnZ + wallH);
  ctx.closePath();
  ctx.fill();

  // ── 3. Sandstone Coping Top Face (Thick diagonal quad) ──
  ctx.fillStyle = P2.walls.top;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX, z1 + hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ);
  ctx.lineTo(x1 - hnX, z1 - hnZ);
  ctx.closePath();
  ctx.fill();

  // NW Highlight edge on coping
  ctx.strokeStyle = P2.walls.topHighlight;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX, z1 + hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ);
  ctx.stroke();

  // SE Shadow groove on coping
  ctx.strokeStyle = P2.walls.topShadow;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX, z1 - hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ);
  ctx.stroke();

  // Diagonal transverse masonry joints every ~1.3u
  ctx.strokeStyle = P2.walls.topJoint;
  ctx.lineWidth = 0.024;
  const steps = Math.floor(len / 1.3);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = x1 + dx * t;
    const pz = z1 + dz * t;
    ctx.beginPath();
    ctx.moveTo(px + hnX, pz + hnZ);
    ctx.lineTo(px - hnX, pz - hnZ);
    ctx.stroke();
  }

  // Crisp perimeter outlines
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.038;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX, z1 + hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ + wallH);
  ctx.lineTo(x1 - hnX, z1 - hnZ + wallH);
  ctx.closePath();
  ctx.stroke();
}

// ════════════════════════════════════════════════════════════════════
// 5. CIRCULAR ROTUNDA COPING & RADIAL ARCHITECTURE
// ════════════════════════════════════════════════════════════════════

export function drawRotundaWall(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cz: number,
  rOuter: number,
  thickness: number,
  wallH = WALL_HEIGHT,
): void {
  const rInner = rOuter - thickness;
  const rMid = (rOuter + rInner) / 2;

  // ── 1. Floor Drop Shadow along southern rotunda perimeter ──
  ctx.fillStyle = P2.walls.shadow;
  ctx.beginPath();
  ctx.arc(cx, cz + wallH + 0.12, rOuter, 0, Math.PI); // South semicircle shadow
  ctx.lineTo(cx - rOuter + 0.2, cz + wallH + 0.12);
  ctx.arc(cx, cz + wallH + 0.12, rOuter + 0.22, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();

  // ── 2. Extruded Side Face on South Curve ──
  ctx.fillStyle = P2.walls.side;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter, 0, Math.PI);
  ctx.lineTo(cx - rOuter, cz + wallH);
  ctx.arc(cx, cz + wallH, rOuter, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();

  // Darker lower course
  ctx.fillStyle = P2.walls.sideDark;
  ctx.beginPath();
  ctx.arc(cx, cz + wallH * 0.5, rOuter, 0, Math.PI);
  ctx.lineTo(cx - rOuter, cz + wallH);
  ctx.arc(cx, cz + wallH, rOuter, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();

  // ── 3. Sandstone Coping Ring ──
  ctx.fillStyle = P2.walls.top;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter, 0, TAU);
  ctx.arc(cx, cz, rInner, TAU, 0, true);
  ctx.closePath();
  ctx.fill();

  // Concentric NW Highlight on outer edge
  ctx.strokeStyle = P2.walls.topHighlight;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter - 0.02, 0, TAU);
  ctx.stroke();

  // Concentric Inner Shadow ring
  ctx.strokeStyle = P2.walls.topShadow;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.arc(cx, cz, rInner + 0.02, 0, TAU);
  ctx.stroke();

  // Radial Stone Block Dividers every 15 degrees
  ctx.strokeStyle = P2.walls.topJoint;
  ctx.lineWidth = 0.024;
  const segments = 24;
  for (let i = 0; i < segments; i++) {
    const angle = (i * TAU) / segments;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * rInner, cz + Math.sin(angle) * rInner);
    ctx.lineTo(cx + Math.cos(angle) * rOuter, cz + Math.sin(angle) * rOuter);
    ctx.stroke();
  }

  // Crisp Circular Outlines
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.038;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cz, rInner, 0, TAU);
  ctx.stroke();

  // South Portico / Archway Accent Ring facing Meeting Room
  ctx.strokeStyle = '#D4AF37';
  ctx.lineWidth = 0.055;
  ctx.beginPath();
  ctx.arc(cx, cz, rMid, Math.PI * 0.35, Math.PI * 0.65);
  ctx.stroke();
}

// ════════════════════════════════════════════════════════════════════
// 6. FOUNDATION SLAB & EXTERIOR CURBING
// ════════════════════════════════════════════════════════════════════

export function drawFoundationSlab(
  ctx: CanvasRenderingContext2D,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  chamfer: number,
): void {
  // Layered foundation footprint with 45° southern chamfers
  const drawSlabPoly = (ox: number, oz: number) => {
    ctx.beginPath();
    ctx.moveTo(minX + ox, minZ + oz);
    ctx.lineTo(maxX + ox, minZ + oz);
    ctx.lineTo(maxX + ox, maxZ - chamfer + oz);
    ctx.lineTo(maxX - chamfer + ox, maxZ + oz);
    ctx.lineTo(minX + chamfer + ox, maxZ + oz);
    ctx.lineTo(minX + ox, maxZ - chamfer + oz);
    ctx.closePath();
  };

  // 1. Foundation Drop Shadow onto Cobblestone Courtyard
  ctx.fillStyle = 'rgba(16, 12, 8, 0.50)';
  drawSlabPoly(0.40, 0.50);
  ctx.fill();

  ctx.fillStyle = 'rgba(16, 12, 8, 0.28)';
  drawSlabPoly(0.20, 0.25);
  ctx.fill();

  // 2. Foundation Stone Base Slab
  ctx.fillStyle = P2.floorBase;
  drawSlabPoly(0, 0);
  ctx.fill();

  // 3. Foundation Curb Outer Edge
  ctx.strokeStyle = P2.exterior.curb;
  ctx.lineWidth = 0.18;
  drawSlabPoly(0, 0);
  ctx.stroke();

  // 4. Highlight line on NW curb
  ctx.strokeStyle = 'rgba(255, 245, 230, 0.25)';
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(minX, maxZ - chamfer);
  ctx.lineTo(minX, minZ);
  ctx.lineTo(maxX, minZ);
  ctx.stroke();
}
