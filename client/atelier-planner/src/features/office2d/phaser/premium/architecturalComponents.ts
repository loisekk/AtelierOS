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
import { ROTUNDA_2D, RECEPTION_ARCH_2D, receptionArchZAtX } from './planGeometry';
import type { WallSeg, DoorGap, PillarDef } from './planGeometry';

const TAU = Math.PI * 2;
export const WALL_HEIGHT = 0.46; // Isometric extrusion height in world units (calibrated to v1)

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
// 5. CIRCULAR ROTUNDA COPING & RADIAL ARCHITECTURE (No Oval Squash)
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
  const minZ = ROTUNDA_2D.northClipZ;
  const maxZ = ROTUNDA_2D.southClipZ;

  ctx.save();
  // Clip radial wall cleanly between exterior north wall and Command Hub divider
  ctx.beginPath();
  ctx.rect(cx - rOuter - 1.0, minZ - 0.15, (rOuter + 1.0) * 2, maxZ - minZ + 0.85);
  ctx.clip();

  // ── 1. Floor Drop Shadow inside north half & along southern curve ──
  ctx.fillStyle = P2.walls.shadow;
  ctx.beginPath();
  ctx.arc(cx, cz + wallH + 0.14, rOuter + 0.18, 0, Math.PI);
  ctx.arc(cx, cz + wallH + 0.14, Math.max(0.5, rOuter - thickness), Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();

  // ── 2. Extruded South Outer Masonry Face ──
  ctx.fillStyle = P2.walls.side;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter, 0, Math.PI);
  ctx.lineTo(cx - rOuter, cz + wallH);
  ctx.arc(cx, cz + wallH, rOuter, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = P2.walls.sideDark;
  ctx.beginPath();
  ctx.arc(cx, cz + wallH * 0.52, rOuter, 0, Math.PI);
  ctx.lineTo(cx - rOuter, cz + wallH);
  ctx.arc(cx, cz + wallH, rOuter, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();

  // ── 3. Visible Concave Inner North Masonry Wall Facing Into Rotunda ──
  ctx.fillStyle = P2.walls.sideDark;
  ctx.beginPath();
  ctx.arc(cx, cz, rInner, Math.PI, TAU);
  ctx.arc(cx, cz + wallH * 0.9, rInner, TAU, Math.PI, true);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.036;
  ctx.beginPath();
  ctx.arc(cx, cz + wallH * 0.9, rInner, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  // ── 4. Radial Stone Block Segments Around True Circular Ring ──
  const segments = 32;
  for (let i = 0; i < segments; i++) {
    const a0 = (i * TAU) / segments;
    const a1 = ((i + 1) * TAU) / segments;
    ctx.fillStyle = i % 2 === 0 ? P2.walls.top : '#DFB88D';
    ctx.beginPath();
    ctx.arc(cx, cz, rOuter, a0, a1);
    ctx.arc(cx, cz, rInner, a1, a0, true);
    ctx.closePath();
    ctx.fill();
  }

  // Concentric NW highlight & SE shadow bevels
  ctx.strokeStyle = P2.walls.topHighlight;
  ctx.lineWidth = 0.045;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter - 0.03, 0, TAU);
  ctx.stroke();

  ctx.strokeStyle = P2.walls.topShadow;
  ctx.lineWidth = 0.045;
  ctx.beginPath();
  ctx.arc(cx, cz, rInner + 0.03, 0, TAU);
  ctx.stroke();

  // Radial mortar cuts
  ctx.strokeStyle = P2.walls.topJoint;
  ctx.lineWidth = 0.024;
  for (let i = 0; i < segments; i++) {
    const angle = (i * TAU) / segments;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * rInner, cz + Math.sin(angle) * rInner);
    ctx.lineTo(cx + Math.cos(angle) * rOuter, cz + Math.sin(angle) * rOuter);
    ctx.stroke();
  }

  // Crisp inner and outer circular ink outlines
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.042;
  ctx.beginPath();
  ctx.arc(cx, cz, rOuter, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cz, rInner, 0, TAU);
  ctx.stroke();

  ctx.restore();
}

// ════════════════════════════════════════════════════════════════════
// 6. RECEPTION CURVED NORTH DOME, SOUTH FACADE PLINTH & STAIRCASES
// ════════════════════════════════════════════════════════════════════

export function drawReceptionArchedWall(
  ctx: CanvasRenderingContext2D,
  wallH = WALL_HEIGHT,
): void {
  const { cx, cz, archRadius, sideXLeft, sideXRight, thickness } = RECEPTION_ARCH_2D;
  const rMid = archRadius;
  const rInner = rMid - thickness / 2;
  const rOuter = rMid + thickness / 2;

  const angleLeft = Math.atan2(receptionArchZAtX(sideXLeft) - cz, sideXLeft - cx);
  const angleRight = Math.atan2(receptionArchZAtX(sideXRight) - cz, sideXRight - cx);
  const doorGapAngleHalf = 1.05 / rMid;
  const apexAngle = -Math.PI / 2;

  const arcSpans: [number, number][] = [
    [angleLeft, apexAngle - doorGapAngleHalf],
    [apexAngle + doorGapAngleHalf, angleRight],
  ];

  // Inner extruded stone wall beneath the arch facing into Reception
  for (const [a0, a1] of arcSpans) {
    ctx.fillStyle = P2.walls.side;
    ctx.beginPath();
    ctx.arc(cx, cz, rInner, a0, a1);
    ctx.arc(cx, cz + wallH * 0.95, rInner, a1, a0, true);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = P2.walls.sideDark;
    ctx.beginPath();
    ctx.arc(cx, cz + wallH * 0.45, rInner, a0, a1);
    ctx.arc(cx, cz + wallH * 0.95, rInner, a1, a0, true);
    ctx.closePath();
    ctx.fill();

    // Baseboard shadow inside Reception
    ctx.strokeStyle = P2.walls.baseboard;
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.arc(cx, cz + wallH * 0.95, rInner, a0, a1);
    ctx.stroke();

    // Coping radial stones along curved dome
    const spanSteps = 12;
    for (let i = 0; i < spanSteps; i++) {
      const s0 = a0 + ((a1 - a0) * i) / spanSteps;
      const s1 = a0 + ((a1 - a0) * (i + 1)) / spanSteps;
      ctx.fillStyle = i % 2 === 0 ? P2.walls.top : '#E2BB8F';
      ctx.beginPath();
      ctx.arc(cx, cz, rOuter, s0, s1);
      ctx.arc(cx, cz, rInner, s1, s0, true);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = P2.walls.topJoint;
      ctx.lineWidth = 0.022;
      ctx.stroke();
    }

    // Highlight + dark contour
    ctx.strokeStyle = P2.walls.topHighlight;
    ctx.lineWidth = 0.04;
    ctx.beginPath();
    ctx.arc(cx, cz, rOuter - 0.03, a0, a1);
    ctx.stroke();

    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.04;
    ctx.beginPath();
    ctx.arc(cx, cz, rOuter, a0, a1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cz, rInner, a0, a1);
    ctx.stroke();
  }

  // Interior stepped corner terrace balustrades flanking south vestibule
  for (const side of [-1, 1]) {
    const sx = side < 0 ? sideXLeft + 0.25 : sideXRight - 3.35;
    // Upper corner landing plinth
    ctx.fillStyle = P2.walls.top;
    ctx.fillRect(sx, 17.55, 1.35, 1.65);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.036;
    ctx.strokeRect(sx, 17.55, 1.35, 1.65);

    // 3 short interior steps curving down toward center vestibule door
    for (let st = 0; st < 3; st++) {
      const stepX = side < 0 ? sx + 1.35 + st * 0.45 : sx + 1.35 - (st + 1) * 0.45;
      ctx.fillStyle = st % 2 === 0 ? P2.exterior.stairTop : '#D8BC8E';
      ctx.fillRect(stepX, 18.60 + st * 0.22, 0.45, 1.35);
      ctx.strokeRect(stepX, 18.60 + st * 0.22, 0.45, 1.35);
    }
  }
}

export function drawSouthFacadePlinth(
  ctx: CanvasRenderingContext2D,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  dropH = 1.95,
  windowCount = 3,
): void {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) return;

  // Drop shadow on front stone walkway
  ctx.fillStyle = P2.walls.shadow;
  ctx.beginPath();
  ctx.moveTo(x1 + 0.08, z1 + dropH + 0.22);
  ctx.lineTo(x2 + 0.08, z2 + dropH + 0.22);
  ctx.lineTo(x2 + 0.08, z2 + dropH + 0.52);
  ctx.lineTo(x1 + 0.08, z1 + dropH + 0.52);
  ctx.closePath();
  ctx.fill();

  // Main upper sandstone plinth wall
  ctx.fillStyle = P2.walls.plinth;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + 0.24);
  ctx.lineTo(x2, z2 + 0.24);
  ctx.lineTo(x2, z2 + dropH * 0.58);
  ctx.lineTo(x1, z1 + dropH * 0.58);
  ctx.closePath();
  ctx.fill();

  // Mid horizontal trim stone ledge
  ctx.fillStyle = P2.walls.plinthTrim;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + dropH * 0.56);
  ctx.lineTo(x2, z2 + dropH * 0.56);
  ctx.lineTo(x2, z2 + dropH * 0.72);
  ctx.lineTo(x1, z1 + dropH * 0.72);
  ctx.closePath();
  ctx.fill();

  // Lower plinth base course
  ctx.fillStyle = P2.walls.plinthDark;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + dropH * 0.72);
  ctx.lineTo(x2, z2 + dropH * 0.72);
  ctx.lineTo(x2, z2 + dropH);
  ctx.lineTo(x1, z1 + dropH);
  ctx.closePath();
  ctx.fill();

  // Recessed horizontal basement window transoms along upper band
  for (let i = 0; i < windowCount; i++) {
    const t0 = (i + 0.28) / windowCount;
    const t1 = (i + 0.72) / windowCount;
    const wx0 = x1 + dx * t0;
    const wz0 = z1 + dz * t0 + 0.36;
    const wx1 = x1 + dx * t1;
    const wz1 = z1 + dz * t1 + 0.36;
    ctx.fillStyle = P2.walls.windowGlass;
    ctx.beginPath();
    ctx.moveTo(wx0, wz0);
    ctx.lineTo(wx1, wz1);
    ctx.lineTo(wx1, wz1 + 0.42);
    ctx.lineTo(wx0, wz0 + 0.42);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = P2.walls.windowFrame;
    ctx.lineWidth = 0.04;
    ctx.stroke();
  }

  // Vertical masonry courses & outline
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + 0.24);
  ctx.lineTo(x2, z2 + 0.24);
  ctx.lineTo(x2, z2 + dropH);
  ctx.lineTo(x1, z1 + dropH);
  ctx.closePath();
  ctx.stroke();
}

export function drawExteriorSideStaircase(
  ctx: CanvasRenderingContext2D,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): void {
  const w = maxX - minX;
  const h = maxZ - minZ;

  // Ground shadow
  ctx.fillStyle = P2.walls.shadow;
  ctx.fillRect(minX - 0.06, minZ + 0.15, w + 0.22, h + 0.18);

  // Side sandstone balustrade stringers
  ctx.fillStyle = P2.walls.top;
  ctx.fillRect(minX, minZ, 0.28, h);
  ctx.fillRect(maxX - 0.28, minZ, 0.28, h);

  // Upper landing plinth head & framed window box
  ctx.fillStyle = P2.walls.plinth;
  ctx.fillRect(minX + 0.28, minZ, w - 0.56, 1.05);
  ctx.fillStyle = P2.walls.windowGlass;
  ctx.fillRect(minX + 0.44, minZ + 0.22, w - 0.88, 0.58);
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.04;
  ctx.strokeRect(minX + 0.44, minZ + 0.22, w - 0.88, 0.58);

  // 5 stepped stone stair treads descending south
  const treadStartZ = minZ + 1.05;
  const steps = 5;
  const stepH = (maxZ - treadStartZ) / steps;
  for (let s = 0; s < steps; s++) {
    const sy = treadStartZ + s * stepH;
    ctx.fillStyle = s % 2 === 0 ? P2.exterior.stairTop : '#DEC293';
    ctx.fillRect(minX + 0.28, sy, w - 0.56, stepH - 0.08);
    ctx.fillStyle = P2.exterior.stairSide;
    ctx.fillRect(minX + 0.28, sy + stepH - 0.08, w - 0.56, 0.08);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.028;
    ctx.strokeRect(minX + 0.28, sy, w - 0.56, stepH);
  }

  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.042;
  ctx.strokeRect(minX, minZ, w, h);
}

export function drawCorridorStepTransition(
  ctx: CanvasRenderingContext2D,
  minX: number,
  maxX: number,
  zTop: number,
  steps = 3,
): void {
  const w = maxX - minX;
  const stepH = 0.34;
  for (let i = 0; i < steps; i++) {
    const z = zTop + i * stepH;
    ctx.fillStyle = i % 2 === 0 ? '#DEC6A6' : '#CEB28E';
    ctx.fillRect(minX, z, w, stepH - 0.06);
    ctx.fillStyle = P2.walls.sideDark;
    ctx.fillRect(minX, z + stepH - 0.06, w, 0.06);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.025;
    ctx.strokeRect(minX, z, w, stepH);
  }
}

// ════════════════════════════════════════════════════════════════════
// 7. FOUNDATION SLAB & EXTERIOR CURBING (v1 Footprint)
// ════════════════════════════════════════════════════════════════════

export function drawFoundationSlab(
  ctx: CanvasRenderingContext2D,
  minX: number,
  maxX: number,
  minZ: number,
  southWingZ: number,
  chamferX: number,
  chamferZ: number,
): void {
  const drawPoly = (ox: number, oz: number) => {
    ctx.beginPath();
    ctx.moveTo(minX + ox, minZ + 0.85 + oz);
    ctx.lineTo(-20.85 + ox, minZ + 0.85 + oz);
    ctx.lineTo(-20.85 + ox, minZ + oz);
    ctx.lineTo(23.05 + ox, minZ + oz);
    ctx.lineTo(23.05 + ox, minZ + 0.85 + oz);
    ctx.lineTo(maxX + ox, minZ + 0.85 + oz);
    ctx.lineTo(maxX + ox, southWingZ - chamferZ + oz);
    ctx.lineTo(maxX - chamferX + ox, southWingZ + 1.95 + oz);
    ctx.lineTo(RECEPTION_ARCH_2D.gateHalfW + ox, southWingZ + 1.95 + oz);
    ctx.lineTo(RECEPTION_ARCH_2D.gateHalfW + ox, RECEPTION_ARCH_2D.gateZ + 0.25 + oz);
    ctx.lineTo(-RECEPTION_ARCH_2D.gateHalfW + ox, RECEPTION_ARCH_2D.gateZ + 0.25 + oz);
    ctx.lineTo(-RECEPTION_ARCH_2D.gateHalfW + ox, southWingZ + 1.95 + oz);
    ctx.lineTo(minX + chamferX + ox, southWingZ + 1.95 + oz);
    ctx.lineTo(minX + ox, southWingZ - chamferZ + oz);
    ctx.closePath();
  };

  ctx.fillStyle = 'rgba(16, 12, 8, 0.45)';
  drawPoly(0.35, 0.45);
  ctx.fill();

  ctx.fillStyle = P2.floorBase;
  drawPoly(0, 0);
  ctx.fill();

  ctx.strokeStyle = P2.exterior.curb;
  ctx.lineWidth = 0.16;
  drawPoly(0, 0);
  ctx.stroke();
}
