/** ── Modular Architectural Component Library (AtelierOS Pixel 2d-v1) ───────
 *  Production-grade 2D pixel-art architectural rendering system calibrated
 *  to AtelierOS Pixel 2d-v1.png:
 *
 *  Components:
 *    · Straight Wall Segments (3-tone sandstone coping, 0.72u running-bond
 *      masonry elevation, baseboards, and floor contact drop shadows)
 *    · North Roof Buttress Piers & Recessed Stone Cornices
 *    · Structural Support Pillars & Piers (raised stone caps, multi-tone
 *      faceted shafts, base plinths, and floor shadows)
 *    · Doorway Frames & Stone Threshold Plates (jamb pillars and floor sills)
 *    · 45-Degree Beveled Southern Corner Walls (stepped pixel-art coping)
 *    · Elliptical Perspective-Matched Rotunda Coping, Deep Concave Inner
 *      Masonry Wall & 5 Recessed Telemetry Alcoves
 *    · Concave Arched Reception Dome, Stepped Terraced Balustrades, Flanking
 *      Side Alcoves, Twin Exterior Staircases & Multi-Tier South Plinth */

import { P2 } from './palette';
import {
  BOUNDS_2D,
  CHAMFER_SE_2D,
  CHAMFER_SW_2D,
  EXTERIOR_STAIRS_2D,
  RECEPTION_ARCH_2D,
  ROTUNDA_2D,
  receptionArchZAtX,
} from './planGeometry';
import type { ButtressDef, CorniceDef, DoorGap, PillarDef, WallSeg } from './planGeometry';

const TAU = Math.PI * 2;
export const WALL_HEIGHT = 0.72; // Reference-calibrated 2.5D vertical masonry elevation (~14-15px at 20px/u)

// ════════════════════════════════════════════════════════════════════
// 1. STRAIGHT WALL SEGMENTS
// ════════════════════════════════════════════════════════════════════

export function drawWallSegment(
  ctx: CanvasRenderingContext2D,
  w: WallSeg,
  wallH = WALL_HEIGHT,
): void {
  const half = w.t / 2;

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

      // Floor contact drop shadow
      ctx.fillStyle = P2.walls.shadow;
      ctx.fillRect(s0 + 0.08, z + half + wallH, len, 0.22);
      ctx.fillStyle = P2.walls.shadowSoft;
      ctx.fillRect(s0 + 0.14, z + half + wallH + 0.18, len - 0.08, 0.14);

      // Vertical front elevation face (two stone courses + baseboard)
      ctx.fillStyle = P2.walls.side;
      ctx.fillRect(s0, z + half, len, wallH);

      ctx.fillStyle = P2.walls.sideDark;
      ctx.fillRect(s0, z + half + wallH * 0.52, len, wallH * 0.48);

      ctx.fillStyle = P2.walls.sideHighlight;
      ctx.fillRect(s0, z + half, len, 0.06);

      // Horizontal stone course seam
      ctx.fillStyle = P2.walls.mortar;
      ctx.fillRect(s0, z + half + wallH * 0.48, len, 0.03);

      // Baseboard trim at bottom of elevation face
      ctx.fillStyle = P2.walls.baseboard;
      ctx.fillRect(s0, z + half + wallH - 0.07, len, 0.07);

      // Staggered running-bond mortar joints
      ctx.strokeStyle = P2.walls.mortar;
      ctx.lineWidth = 0.028;
      ctx.beginPath();
      for (let x = s0 + 1.1; x < s1 - 0.2; x += 1.35) {
        ctx.moveTo(x, z + half + 0.06);
        ctx.lineTo(x, z + half + wallH * 0.48);
        if (x + 0.68 < s1 - 0.1) {
          ctx.moveTo(x + 0.68, z + half + wallH * 0.51);
          ctx.lineTo(x + 0.68, z + half + wallH - 0.07);
        }
      }
      ctx.stroke();

      // Sandstone coping top face
      ctx.fillStyle = P2.walls.top;
      ctx.fillRect(s0, z - half, len, w.t);

      // NW sunlight highlight edge
      ctx.fillStyle = P2.walls.topHighlight;
      ctx.fillRect(s0, z - half, len, 0.06);
      ctx.fillRect(s0, z - half, 0.05, w.t);

      // SE shadow groove along coping lower edge
      ctx.fillStyle = P2.walls.topShadow;
      ctx.fillRect(s0, z + half - 0.05, len, 0.05);
      ctx.fillRect(s1 - 0.05, z - half, 0.05, w.t);

      // Transverse coping stone joints every ~1.35u
      ctx.strokeStyle = P2.walls.topJoint;
      ctx.lineWidth = 0.024;
      ctx.beginPath();
      for (let x = s0 + 1.35; x < s1 - 0.15; x += 1.35) {
        ctx.moveTo(x, z - half + 0.03);
        ctx.lineTo(x, z + half - 0.03);
      }
      ctx.stroke();

      // Glint next to cut joint
      ctx.strokeStyle = 'rgba(255, 248, 232, 0.22)';
      ctx.lineWidth = 0.02;
      ctx.beginPath();
      for (let x = s0 + 1.38; x < s1 - 0.15; x += 1.35) {
        ctx.moveTo(x, z - half + 0.03);
        ctx.lineTo(x, z + half - 0.03);
      }
      ctx.stroke();

      // Crisp architectural boundary
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.044;
      ctx.strokeRect(s0, z - half, len, w.t + wallH);
    } else {
      // Vertical wall (axis === 'z')
      const x = w.at;
      const z0 = s0;
      const z1 = s1;
      const sideVis = Math.min(0.38, wallH * 0.52);

      // Floor contact drop shadow to east
      ctx.fillStyle = P2.walls.shadow;
      ctx.fillRect(x + half + sideVis, z0 + 0.08, 0.20, len);
      ctx.fillStyle = P2.walls.shadowSoft;
      ctx.fillRect(x + half + sideVis + 0.16, z0 + 0.14, 0.12, len - 0.08);

      // East-facing vertical bevel thickness
      ctx.fillStyle = P2.walls.side;
      ctx.fillRect(x + half, z0, sideVis, len);

      ctx.fillStyle = P2.walls.sideDark;
      ctx.fillRect(x + half + sideVis * 0.42, z0, sideVis * 0.58, len);

      ctx.fillStyle = P2.walls.sideHighlight;
      ctx.fillRect(x + half, z0, 0.05, len);

      ctx.fillStyle = P2.walls.baseboard;
      ctx.fillRect(x + half + sideVis - 0.06, z0, 0.06, len);

      // Horizontal masonry joints along vertical wall shaft
      ctx.strokeStyle = P2.walls.mortar;
      ctx.lineWidth = 0.024;
      ctx.beginPath();
      for (let z = z0 + 1.1; z < z1 - 0.2; z += 1.35) {
        ctx.moveTo(x + half + 0.05, z);
        ctx.lineTo(x + half + sideVis - 0.06, z);
      }
      ctx.stroke();

      // Sandstone coping top face
      ctx.fillStyle = P2.walls.top;
      ctx.fillRect(x - half, z0, w.t, len);

      ctx.fillStyle = P2.walls.topHighlight;
      ctx.fillRect(x - half, z0, 0.06, len);
      ctx.fillRect(x - half, z0, w.t, 0.05);

      ctx.fillStyle = P2.walls.topShadow;
      ctx.fillRect(x + half - 0.05, z0, 0.05, len);
      ctx.fillRect(x - half, z1 - 0.05, w.t, 0.05);

      ctx.strokeStyle = P2.walls.topJoint;
      ctx.lineWidth = 0.024;
      ctx.beginPath();
      for (let z = z0 + 1.35; z < z1 - 0.15; z += 1.35) {
        ctx.moveTo(x - half + 0.03, z);
        ctx.lineTo(x + half - 0.03, z);
      }
      ctx.stroke();

      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.044;
      ctx.strokeRect(x - half, z0, w.t + sideVis, len);
    }
  }
}

// ════════════════════════════════════════════════════════════════════
// 2. NORTH ROOF BUTTRESSES, CORNICES & STRUCTURAL SUPPORT PIERS
// ════════════════════════════════════════════════════════════════════

export function drawNorthRoofCorniceAndButtresses(
  ctx: CanvasRenderingContext2D,
  cornices: CorniceDef[],
  buttresses: ButtressDef[],
): void {
  // Recessed stone parapet cornice spanning between each wing's twin buttresses
  for (const c of cornices) {
    const w = c.toX - c.fromX;
    const h = c.zBot - c.zTop;
    ctx.fillStyle = P2.walls.shadow;
    ctx.fillRect(c.fromX, c.zTop - 0.08, w, h + 0.16);

    ctx.fillStyle = P2.walls.side;
    ctx.fillRect(c.fromX, c.zTop, w, h);

    ctx.fillStyle = P2.walls.top;
    ctx.fillRect(c.fromX, c.zTop, w, 0.34);

    ctx.fillStyle = P2.walls.topHighlight;
    ctx.fillRect(c.fromX, c.zTop, w, 0.06);

    ctx.fillStyle = P2.walls.sideDark;
    ctx.fillRect(c.fromX, c.zTop + 0.34, w, h - 0.34);

    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.042;
    ctx.strokeRect(c.fromX, c.zTop, w, h);
  }

  // Projecting stone roof buttresses with raised beveled caps
  for (const b of buttresses) {
    const hw = b.width / 2;
    const h = b.zBot - b.zTop;
    ctx.fillStyle = P2.walls.shadow;
    ctx.fillRect(b.x - hw + 0.08, b.zTop + 0.12, b.width + 0.12, h + 0.14);

    // Lower front shaft projecting down onto wall face
    ctx.fillStyle = P2.walls.pillarShaft;
    ctx.fillRect(b.x - hw, b.zTop, b.width, h);
    ctx.fillStyle = P2.walls.pillarShaftDark;
    ctx.fillRect(b.x, b.zTop, hw, h);

    // Upper stone parapet extension
    ctx.fillStyle = P2.walls.top;
    ctx.fillRect(b.x - hw, b.zTop, b.width, h * 0.56);

    // Projecting square cap over north coping line
    const capZ = BOUNDS_2D.minZ - 0.35;
    const capS = b.width + 0.24;
    ctx.fillStyle = P2.walls.pillarTop;
    ctx.fillRect(b.x - capS / 2, capZ, capS, capS);
    ctx.fillStyle = P2.walls.pillarCapHighlight;
    ctx.fillRect(b.x - capS / 2, capZ, capS, 0.07);
    ctx.fillStyle = P2.walls.pillarShaftDark;
    ctx.fillRect(b.x - capS / 2, capZ + capS, capS, 0.32);

    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.042;
    ctx.strokeRect(b.x - hw, b.zTop, b.width, h);
    ctx.strokeRect(b.x - capS / 2, capZ, capS, capS + 0.32);
  }
}

export function drawStructuralPillar(
  ctx: CanvasRenderingContext2D,
  pillar: PillarDef,
  wallH = WALL_HEIGHT,
): void {
  const { x, z, size: s } = pillar;
  const hs = s / 2;
  const shaftH = Math.min(wallH, s * 1.15);

  // Floor Drop Shadow
  ctx.fillStyle = P2.walls.shadow;
  ctx.fillRect(x - hs + 0.08, z + hs + shaftH, s, 0.20);
  ctx.fillStyle = P2.walls.shadowSoft;
  ctx.fillRect(x - hs + 0.12, z + hs + shaftH + 0.16, s - 0.06, 0.10);

  // Plinth Base
  ctx.fillStyle = P2.walls.pillarPlinth;
  ctx.fillRect(x - hs - 0.02, z + hs + shaftH - 0.07, s + 0.04, 0.07);

  // Pillar Shaft Face
  const leftW = s * 0.35;
  const midW = s * 0.35;
  const rightW = s - leftW - midW;

  ctx.fillStyle = P2.walls.pillarShaftLight;
  ctx.fillRect(x - hs, z + hs, leftW, shaftH - 0.07);
  ctx.fillStyle = P2.walls.pillarShaft;
  ctx.fillRect(x - hs + leftW, z + hs, midW, shaftH - 0.07);
  ctx.fillStyle = P2.walls.pillarShaftDark;
  ctx.fillRect(x - hs + leftW + midW, z + hs, rightW, shaftH - 0.07);

  // Raised Square Stone Cap
  ctx.fillStyle = P2.walls.pillarTop;
  ctx.fillRect(x - hs, z - hs, s, s);

  ctx.fillStyle = P2.walls.pillarCapHighlight;
  ctx.fillRect(x - hs, z - hs, s, 0.06);
  ctx.fillRect(x - hs, z - hs, 0.06, s);

  ctx.fillStyle = P2.walls.pillarCapShadow;
  ctx.fillRect(x - hs, z + hs - 0.05, s, 0.05);
  ctx.fillRect(x + hs - 0.05, z - hs, 0.05, s);

  if (s >= 0.56) {
    ctx.strokeStyle = 'rgba(74, 52, 36, 0.40)';
    ctx.lineWidth = 0.022;
    ctx.strokeRect(x - hs + 0.10, z - hs + 0.10, s - 0.20, s - 0.20);
  }

  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.042;
  ctx.strokeRect(x - hs, z - hs, s, s + shaftH);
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
    ctx.fillStyle = P2.walls.threshold;
    ctx.fillRect(dStart, z - half, dLen, wall.t + 0.25);

    ctx.fillStyle = P2.walls.thresholdDark;
    ctx.fillRect(dStart, z + half + 0.19, dLen, 0.06);

    ctx.strokeStyle = P2.walls.thresholdJoint;
    ctx.lineWidth = 0.024;
    ctx.beginPath();
    ctx.moveTo(door.at, z - half);
    ctx.lineTo(door.at, z + half + 0.25);
    ctx.stroke();

    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.036;
    ctx.strokeRect(dStart, z - half, dLen, wall.t + 0.25);
  } else {
    const x = wall.at;
    ctx.fillStyle = P2.walls.threshold;
    ctx.fillRect(x - half, dStart, wall.t, dLen);

    ctx.fillStyle = P2.walls.thresholdDark;
    ctx.fillRect(x + half - 0.05, dStart, 0.05, dLen);

    ctx.strokeStyle = P2.walls.thresholdJoint;
    ctx.lineWidth = 0.024;
    ctx.beginPath();
    ctx.moveTo(x - half, door.at);
    ctx.lineTo(x + half, door.at);
    ctx.stroke();

    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.036;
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
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len === 0) return;

  const nx = -dz / len;
  const nz = dx / len;
  // Ensure normal points outward-south (+Z component)
  const sign = nz < 0 ? -1 : 1;
  const hnX = sign * nx * (thickness / 2);
  const hnZ = sign * nz * (thickness / 2);

  // Drop shadow along diagonal face
  ctx.fillStyle = P2.walls.shadow;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX + 0.08, z1 + hnZ + wallH);
  ctx.lineTo(x2 + hnX + 0.08, z2 + hnZ + wallH);
  ctx.lineTo(x2 + hnX + 0.08, z2 + hnZ + wallH + 0.22);
  ctx.lineTo(x1 + hnX + 0.08, z1 + hnZ + wallH + 0.22);
  ctx.closePath();
  ctx.fill();

  // Extruded south elevation face
  ctx.fillStyle = P2.walls.side;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX, z1 + hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ + wallH);
  ctx.lineTo(x1 + hnX, z1 + hnZ + wallH);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = P2.walls.sideDark;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX, z1 + hnZ + wallH * 0.52);
  ctx.lineTo(x2 + hnX, z2 + hnZ + wallH * 0.52);
  ctx.lineTo(x2 + hnX, z2 + hnZ + wallH);
  ctx.lineTo(x1 + hnX, z1 + hnZ + wallH);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = P2.walls.baseboard;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX, z1 + hnZ + wallH - 0.07);
  ctx.lineTo(x2 + hnX, z2 + hnZ + wallH - 0.07);
  ctx.lineTo(x2 + hnX, z2 + hnZ + wallH);
  ctx.lineTo(x1 + hnX, z1 + hnZ + wallH);
  ctx.closePath();
  ctx.fill();

  // Sandstone coping top face
  ctx.fillStyle = P2.walls.top;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX, z1 - hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ);
  ctx.lineTo(x1 + hnX, z1 + hnZ);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = P2.walls.topHighlight;
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX, z1 - hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ);
  ctx.stroke();

  ctx.strokeStyle = P2.walls.topShadow;
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(x1 + hnX, z1 + hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ);
  ctx.stroke();

  ctx.strokeStyle = P2.walls.topJoint;
  ctx.lineWidth = 0.026;
  const steps = Math.max(2, Math.floor(len / 1.25));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = x1 + dx * t;
    const pz = z1 + dz * t;
    ctx.beginPath();
    ctx.moveTo(px - hnX, pz - hnZ);
    ctx.lineTo(px + hnX, pz + hnZ);
    ctx.stroke();
  }

  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.044;
  ctx.beginPath();
  ctx.moveTo(x1 - hnX, z1 - hnZ);
  ctx.lineTo(x2 - hnX, z2 - hnZ);
  ctx.lineTo(x2 + hnX, z2 + hnZ + wallH);
  ctx.lineTo(x1 + hnX, z1 + hnZ + wallH);
  ctx.closePath();
  ctx.stroke();
}

// ════════════════════════════════════════════════════════════════════
// 5. ELLIPTICAL PERSPECTIVE ROTUNDA COPING & CONCAVE CONSOLE WALL
// ════════════════════════════════════════════════════════════════════

function traceEllipticalArc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cz: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  ccw = false,
  moveToFirst = false,
): void {
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const frac = ccw ? 1 - i / steps : i / steps;
    const a = a0 + (a1 - a0) * frac;
    const x = cx + Math.cos(a) * rx;
    const z = cz + Math.sin(a) * ry;
    if (i === 0 && moveToFirst) ctx.moveTo(x, z);
    else ctx.lineTo(x, z);
  }
}

export function drawRotundaWall(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cz: number,
  rxOuter: number,
  thickness: number,
  wallH = WALL_HEIGHT,
  ryOuter = ROTUNDA_2D.ryOuter,
): void {
  const rxInner = rxOuter - thickness;
  const ryInner = ryOuter - thickness * 0.92;
  const concaveDrop = 1.48; // deep concave inner masonry wall facing south into Brain Core

  // Door gap at south apex (angle PI/2) for door_ch_brain (x = -0.02, half = 1.12u)
  const doorGapAngleHalf = Math.asin(Math.min(0.9, 1.12 / rxOuter));
  const southApex = Math.PI / 2;

  ctx.save();
  // Clip cleanly at building north wall & Command Hub divider
  ctx.beginPath();
  ctx.rect(cx - rxOuter - 1.2, ROTUNDA_2D.northClipZ - 0.9, (rxOuter + 1.2) * 2, ROTUNDA_2D.southClipZ - ROTUNDA_2D.northClipZ + 1.9);
  ctx.clip();

  // ── 1. Outer South Floor Drop Shadow ──
  ctx.fillStyle = P2.walls.shadow;
  ctx.beginPath();
  traceEllipticalArc(ctx, cx, cz + wallH + 0.16, rxOuter + 0.16, ryOuter + 0.12, 0.08, Math.PI - 0.08, false, true);
  traceEllipticalArc(ctx, cx, cz + wallH + 0.16, rxInner, ryInner, 0.08, Math.PI - 0.08, true, false);
  ctx.closePath();
  ctx.fill();

  // ── 2. Extruded South Outer Masonry Elevation Face (with door opening) ──
  const outerSpans: [number, number][] = [
    [0.02, southApex - doorGapAngleHalf],
    [southApex + doorGapAngleHalf, Math.PI - 0.02],
  ];
  for (const [a0, a1] of outerSpans) {
    ctx.fillStyle = P2.walls.side;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxOuter, ryOuter, a0, a1, false, true);
    traceEllipticalArc(ctx, cx, cz + wallH * 0.88, rxOuter, ryOuter, a0, a1, true, false);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = P2.walls.sideDark;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz + wallH * 0.44, rxOuter, ryOuter, a0, a1, false, true);
    traceEllipticalArc(ctx, cx, cz + wallH * 0.88, rxOuter, ryOuter, a0, a1, true, false);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = P2.walls.baseboard;
    ctx.lineWidth = 0.07;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz + wallH * 0.88, rxOuter, ryOuter, a0, a1, false, true);
    ctx.stroke();
  }

  // ── 3. Deep Concave Inner North Masonry Wall Facing Into Rotunda ──
  ctx.fillStyle = '#6D5446';
  ctx.beginPath();
  traceEllipticalArc(ctx, cx, cz, rxInner, ryInner, Math.PI * 1.03, Math.PI * 1.97, false, true);
  traceEllipticalArc(ctx, cx, cz + concaveDrop, rxInner * 0.99, ryInner * 0.99, Math.PI * 1.03, Math.PI * 1.97, true, false);
  ctx.closePath();
  ctx.fill();

  // Lower dark stone course on concave inner wall
  ctx.fillStyle = '#4B372D';
  ctx.beginPath();
  traceEllipticalArc(ctx, cx, cz + concaveDrop * 0.48, rxInner * 0.995, ryInner * 0.995, Math.PI * 1.05, Math.PI * 1.95, false, true);
  traceEllipticalArc(ctx, cx, cz + concaveDrop, rxInner * 0.99, ryInner * 0.99, Math.PI * 1.05, Math.PI * 1.95, true, false);
  ctx.closePath();
  ctx.fill();

  // Concave radial stone pilasters & recessed architectural console alcoves along top arc
  const nicheAngles = [-2.55, -2.18, -1.86, -1.28, -0.96, -0.59];
  for (const ang of nicheAngles) {
    const nx = cx + Math.cos(ang) * (rxInner - 0.15);
    const nz = cz + Math.sin(ang) * (ryInner - 0.12);
    // Stone pilaster rib descending concave face
    ctx.fillStyle = P2.walls.side;
    ctx.fillRect(nx - 0.14, nz, 0.28, concaveDrop * 0.95);
    ctx.fillStyle = P2.walls.line;
    ctx.fillRect(nx - 0.16, nz, 0.04, concaveDrop * 0.95);
    ctx.fillRect(nx + 0.12, nz, 0.04, concaveDrop * 0.95);
  }

  // 5 arched stone telemetry alcove recesses inside concave rotunda wall
  const alcoveDefs = [
    { a: -2.38, w: 0.92, glow: '#2C72AD', frame: '#4C3B35' },
    { a: -2.02, w: 0.92, glow: '#3688C4', frame: '#4C3B35' },
    { a: -1.57, w: 1.48, glow: '#7C42C8', frame: '#48344E' },
    { a: -1.12, w: 0.92, glow: '#3688C4', frame: '#4C3B35' },
    { a: -0.76, w: 0.92, glow: '#2C72AD', frame: '#4C3B35' },
  ];
  for (const al of alcoveDefs) {
    const ax = cx + Math.cos(al.a) * (rxInner - 0.04);
    const az = cz + Math.sin(al.a) * (ryInner - 0.04) + 0.24;
    ctx.fillStyle = al.frame;
    ctx.fillRect(ax - al.w / 2, az, al.w, 1.04);
    ctx.fillStyle = '#1B1520';
    ctx.fillRect(ax - al.w / 2 + 0.10, az + 0.12, al.w - 0.20, 0.78);
    ctx.fillStyle = al.glow;
    ctx.fillRect(ax - al.w / 2 + 0.16, az + 0.18, al.w - 0.32, 0.58);
    ctx.fillStyle = 'rgba(220, 245, 255, 0.35)';
    ctx.fillRect(ax - al.w / 2 + 0.20, az + 0.24, al.w - 0.40, 0.10);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.04;
    ctx.strokeRect(ax - al.w / 2, az, al.w, 1.04);
  }

  // Bottom baseboard contour of concave inner wall
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.042;
  ctx.beginPath();
  traceEllipticalArc(ctx, cx, cz + concaveDrop, rxInner * 0.99, ryInner * 0.99, Math.PI * 1.04, Math.PI * 1.96, false, true);
  ctx.stroke();

  // ── 4. Radial Stone Block Segments Around Elliptical Coping Ring ──
  const segments = 36;
  for (let i = 0; i < segments; i++) {
    const a0 = (i * TAU) / segments;
    const a1 = ((i + 1) * TAU) / segments;
    const aMid = (a0 + a1) * 0.5;
    // Leave south door gap open at bottom apex
    if (Math.abs(aMid - southApex) < doorGapAngleHalf * 0.95) continue;

    ctx.fillStyle = i % 2 === 0 ? P2.walls.top : '#DFB88D';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a0) * rxOuter, cz + Math.sin(a0) * ryOuter);
    ctx.lineTo(cx + Math.cos(a1) * rxOuter, cz + Math.sin(a1) * ryOuter);
    ctx.lineTo(cx + Math.cos(a1) * rxInner, cz + Math.sin(a1) * ryInner);
    ctx.lineTo(cx + Math.cos(a0) * rxInner, cz + Math.sin(a0) * ryInner);
    ctx.closePath();
    ctx.fill();
  }

  // Concentric highlight & shadow coping bevels
  const ringArcs: [number, number][] = [
    [southApex + doorGapAngleHalf, TAU + southApex - doorGapAngleHalf],
  ];
  for (const [a0, a1] of ringArcs) {
    ctx.strokeStyle = P2.walls.topHighlight;
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxOuter - 0.04, ryOuter - 0.04, a0, a1, false, true);
    ctx.stroke();

    ctx.strokeStyle = P2.walls.topShadow;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxInner + 0.04, ryInner + 0.04, a0, a1, false, true);
    ctx.stroke();
  }

  // Radial stone joints
  ctx.strokeStyle = P2.walls.topJoint;
  ctx.lineWidth = 0.025;
  for (let i = 0; i < segments; i++) {
    const angle = (i * TAU) / segments;
    if (Math.abs(angle - southApex) < doorGapAngleHalf * 0.92) continue;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * rxInner, cz + Math.sin(angle) * ryInner);
    ctx.lineTo(cx + Math.cos(angle) * rxOuter, cz + Math.sin(angle) * ryOuter);
    ctx.stroke();
  }

  // Crisp inner and outer ink contours
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.046;
  for (const [a0, a1] of ringArcs) {
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxOuter, ryOuter, a0, a1, false, true);
    ctx.stroke();
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxInner, ryInner, a0, a1, false, true);
    ctx.stroke();
  }

  ctx.restore();
}

// ════════════════════════════════════════════════════════════════════
// 6. RECEPTION CURVED ARCH, STEPPED BALUSTRADE, SOUTH PLINTH & STAIRS
// ════════════════════════════════════════════════════════════════════

export function drawReceptionArchedWall(
  ctx: CanvasRenderingContext2D,
  _wallH = WALL_HEIGHT,
): void {
  const { cx, cz, rxArch, ryArch, sideXLeft, sideXRight, thickness, gateHalfW, gateZ, sideEndZ } = RECEPTION_ARCH_2D;
  const rxIn = rxArch - thickness / 2;
  const ryIn = ryArch - thickness / 2;
  const rxOut = rxArch + thickness / 2;
  const ryOut = ryArch + thickness / 2;

  const angleLeft = Math.atan2((receptionArchZAtX(sideXLeft) - cz) / ryArch, (sideXLeft - cx) / rxArch);
  const angleRight = Math.atan2((receptionArchZAtX(sideXRight) - cz) / ryArch, (sideXRight - cx) / rxArch);
  const doorGapAngleHalf = Math.asin(Math.min(0.85, 1.08 / rxArch));
  const apexAngle = -Math.PI / 2;
  const concaveDrop = 0.92;

  const arcSpans: [number, number][] = [
    [angleLeft, apexAngle - doorGapAngleHalf],
    [apexAngle + doorGapAngleHalf, angleRight],
  ];

  // 1. Concave north stone arch with interior elevation facing south into Reception
  for (const [a0, a1] of arcSpans) {
    ctx.fillStyle = P2.walls.side;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxIn, ryIn, a0, a1, false, true);
    traceEllipticalArc(ctx, cx, cz + concaveDrop, rxIn, ryIn, a0, a1, true, false);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = P2.walls.sideDark;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz + concaveDrop * 0.48, rxIn, ryIn, a0, a1, false, true);
    traceEllipticalArc(ctx, cx, cz + concaveDrop, rxIn, ryIn, a0, a1, true, false);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = P2.walls.baseboard;
    ctx.lineWidth = 0.065;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz + concaveDrop, rxIn, ryIn, a0, a1, false, true);
    ctx.stroke();

    // Radial stone coping along arch
    const spanSteps = 14;
    for (let i = 0; i < spanSteps; i++) {
      const s0 = a0 + ((a1 - a0) * i) / spanSteps;
      const s1 = a0 + ((a1 - a0) * (i + 1)) / spanSteps;
      ctx.fillStyle = i % 2 === 0 ? P2.walls.top : '#E2BB8F';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(s0) * rxOut, cz + Math.sin(s0) * ryOut);
      ctx.lineTo(cx + Math.cos(s1) * rxOut, cz + Math.sin(s1) * ryOut);
      ctx.lineTo(cx + Math.cos(s1) * rxIn, cz + Math.sin(s1) * ryIn);
      ctx.lineTo(cx + Math.cos(s0) * rxIn, cz + Math.sin(s0) * ryIn);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = P2.walls.topJoint;
      ctx.lineWidth = 0.022;
      ctx.stroke();
    }

    ctx.strokeStyle = P2.walls.topHighlight;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxOut - 0.04, ryOut - 0.04, a0, a1, false, true);
    ctx.stroke();

    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.044;
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxOut, ryOut, a0, a1, false, true);
    ctx.stroke();
    ctx.beginPath();
    traceEllipticalArc(ctx, cx, cz, rxIn, ryIn, a0, a1, false, true);
    ctx.stroke();
  }

  // 2. Flanking corridor-to-Reception stone alcoves (between exterior stairs & arch piers)
  for (const side of [-1, 1]) {
    const ax0 = side < 0 ? EXTERIOR_STAIRS_2D.west.maxX : sideXRight + 0.25;
    const ax1 = side < 0 ? sideXLeft - 0.25 : EXTERIOR_STAIRS_2D.east.minX;
    const aw = ax1 - ax0;
    // Alcove backdrop & dark floor recess
    ctx.fillStyle = P2.walls.sideDark;
    ctx.fillRect(ax0, 17.30, aw, 2.85);
    ctx.fillStyle = '#38302D';
    ctx.fillRect(ax0 + 0.12, 17.55, aw - 0.24, 2.35);
    // Small stone plinth & warm red-roofed post box inside alcove
    ctx.fillStyle = P2.walls.plinth;
    ctx.fillRect(ax0 + 0.20, 19.35, aw - 0.40, 0.95);
    ctx.fillStyle = '#A8423B';
    ctx.fillRect(ax0 + aw * 0.25, 18.85, aw * 0.50, 0.52);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.036;
    ctx.strokeRect(ax0, 17.30, aw, 3.00);
  }

  // 3. Stepped Sandstone Forecourt Balustrade Wings & Twin Interior Vestibule Steps
  for (const side of [-1, 1]) {
    const outerX = side < 0 ? sideXLeft : sideXRight;
    const gateEdgeX = side < 0 ? -gateHalfW : gateHalfW;
    // 3 stepped sandstone balustrade piers stepping from (outerX, sideEndZ) inward to (gateEdgeX, gateZ)
    const tiers = 3;
    for (let t = 0; t < tiers; t++) {
      const f0 = t / tiers;
      const f1 = (t + 1) / tiers;
      const tx0 = outerX + (gateEdgeX - outerX) * f0;
      const tx1 = outerX + (gateEdgeX - outerX) * f1;
      const minTX = Math.min(tx0, tx1);
      const wT = Math.abs(tx1 - tx0);
      const tz = sideEndZ + (gateZ - sideEndZ) * (f0 * 0.92);

      // Exterior plinth drop below stepped balustrade (stops cleanly at gateZ + 0.35)
      const plinthDrop = Math.max(0.55, (gateZ + 0.35) - tz);
      ctx.fillStyle = P2.walls.plinth;
      ctx.fillRect(minTX, tz + 0.16, wT, plinthDrop);
      ctx.fillStyle = P2.walls.plinthDark;
      ctx.fillRect(minTX, gateZ - 0.15, wT, 0.50);

      // Coping cap on balustrade tier
      ctx.fillStyle = P2.walls.top;
      ctx.fillRect(minTX - 0.04, tz - 0.24, wT + 0.08, 0.50);
      ctx.fillStyle = P2.walls.topHighlight;
      ctx.fillRect(minTX - 0.04, tz - 0.24, wT + 0.08, 0.06);
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.04;
      ctx.strokeRect(minTX - 0.04, tz - 0.24, wT + 0.08, 0.50 + Math.max(0.32, plinthDrop * 0.55));
    }

    // Twin interior 3-step staircases inside vestibule flanking front double door
    const stepBaseX = side < 0 ? -2.42 : 1.50;
    for (let st = 0; st < 3; st++) {
      const sx = stepBaseX + st * (side < 0 ? 0.16 : -0.16);
      const sy = 19.75 + st * 0.42;
      ctx.fillStyle = st % 2 === 0 ? P2.exterior.stairTop : '#DEC293';
      ctx.fillRect(sx, sy, 0.78, 0.38);
      ctx.fillStyle = P2.exterior.stairSide;
      ctx.fillRect(sx, sy + 0.30, 0.78, 0.08);
      ctx.strokeStyle = P2.walls.line;
      ctx.lineWidth = 0.03;
      ctx.strokeRect(sx, sy, 0.78, 0.38);
    }
  }
}

export function drawSouthFacadePlinth(
  ctx: CanvasRenderingContext2D,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  dropH = 2.65,
  windowCount = 4,
): void {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) return;

  // Ground drop shadow
  ctx.fillStyle = P2.walls.shadow;
  ctx.beginPath();
  ctx.moveTo(x1 + 0.08, z1 + dropH + 0.22);
  ctx.lineTo(x2 + 0.08, z2 + dropH + 0.22);
  ctx.lineTo(x2 + 0.08, z2 + dropH + 0.56);
  ctx.lineTo(x1 + 0.08, z1 + dropH + 0.56);
  ctx.closePath();
  ctx.fill();

  // Upper recessed masonry transom band
  ctx.fillStyle = P2.walls.plinth;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + 0.28);
  ctx.lineTo(x2, z2 + 0.28);
  ctx.lineTo(x2, z2 + dropH * 0.56);
  ctx.lineTo(x1, z1 + dropH * 0.56);
  ctx.closePath();
  ctx.fill();

  // Projecting bright horizontal stone belt-course molding ledge
  ctx.fillStyle = P2.walls.topHighlight;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + dropH * 0.54);
  ctx.lineTo(x2, z2 + dropH * 0.54);
  ctx.lineTo(x2, z2 + dropH * 0.62);
  ctx.lineTo(x1, z1 + dropH * 0.62);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = P2.walls.plinthTrim;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + dropH * 0.62);
  ctx.lineTo(x2, z2 + dropH * 0.62);
  ctx.lineTo(x2, z2 + dropH * 0.74);
  ctx.lineTo(x1, z1 + dropH * 0.74);
  ctx.closePath();
  ctx.fill();

  // Lower shaded stone foundation course
  ctx.fillStyle = P2.walls.plinthDark;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + dropH * 0.74);
  ctx.lineTo(x2, z2 + dropH * 0.74);
  ctx.lineTo(x2, z2 + dropH);
  ctx.lineTo(x1, z1 + dropH);
  ctx.closePath();
  ctx.fill();

  // Recessed dark basement window transoms (works along both straight & 45° chamfer spans!)
  for (let i = 0; i < windowCount; i++) {
    const t0 = (i + 0.24) / windowCount;
    const t1 = (i + 0.72) / windowCount;
    const wx0 = x1 + dx * t0;
    const wz0 = z1 + dz * t0 + 0.74;
    const wx1 = x1 + dx * t1;
    const wz1 = z1 + dz * t1 + 0.74;

    ctx.fillStyle = P2.walls.windowGlass;
    ctx.beginPath();
    ctx.moveTo(wx0, wz0);
    ctx.lineTo(wx1, wz1);
    ctx.lineTo(wx1, wz1 + 0.52);
    ctx.lineTo(wx0, wz0 + 0.52);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = P2.walls.windowFrame;
    ctx.lineWidth = 0.05;
    ctx.stroke();

    // Window pane crossbar & sill highlight
    ctx.strokeStyle = P2.walls.plinthTrim;
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    ctx.moveTo(wx0, wz0 + 0.54);
    ctx.lineTo(wx1, wz1 + 0.54);
    ctx.stroke();
  }

  // Outer perimeter outline + mid-ledge ink border
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.044;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + 0.28);
  ctx.lineTo(x2, z2 + 0.28);
  ctx.lineTo(x2, z2 + dropH);
  ctx.lineTo(x1, z1 + dropH);
  ctx.closePath();
  ctx.stroke();

  ctx.lineWidth = 0.032;
  ctx.beginPath();
  ctx.moveTo(x1, z1 + dropH * 0.74);
  ctx.lineTo(x2, z2 + dropH * 0.74);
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
  ctx.fillRect(minX - 0.06, minZ + 0.16, w + 0.24, h + 0.20);

  // Side sandstone balustrade stringers
  ctx.fillStyle = P2.walls.top;
  ctx.fillRect(minX, minZ, 0.26, h);
  ctx.fillRect(maxX - 0.26, minZ, 0.26, h);

  // Upper framed architectural transom window box (matching audit_crop_reception.png)
  ctx.fillStyle = P2.walls.plinth;
  ctx.fillRect(minX + 0.26, minZ, w - 0.52, 1.48);
  ctx.fillStyle = P2.walls.windowGlass;
  ctx.fillRect(minX + 0.36, minZ + 0.28, w - 0.72, 0.92);
  ctx.strokeStyle = P2.walls.plinthTrim;
  ctx.lineWidth = 0.05;
  ctx.strokeRect(minX + 0.36, minZ + 0.28, w - 0.72, 0.92);
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.042;
  ctx.strokeRect(minX + 0.32, minZ + 0.24, w - 0.64, 1.00);

  // 4 wide sandstone stair treads descending south to plaza
  const treadStartZ = minZ + 1.52;
  const steps = 4;
  const stepH = (maxZ - treadStartZ) / steps;
  for (let s = 0; s < steps; s++) {
    const sy = treadStartZ + s * stepH;
    ctx.fillStyle = s % 2 === 0 ? P2.exterior.stairTop : '#E4CC9E';
    ctx.fillRect(minX + 0.26, sy, w - 0.52, stepH - 0.10);
    ctx.fillStyle = P2.exterior.stairSide;
    ctx.fillRect(minX + 0.26, sy + stepH - 0.10, w - 0.52, 0.10);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.032;
    ctx.strokeRect(minX + 0.26, sy, w - 0.52, stepH);
  }

  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.044;
  ctx.strokeRect(minX, minZ, w, h);
}

export function drawCorridorStepTransition(
  ctx: CanvasRenderingContext2D,
  minX: number,
  maxX: number,
  zTop: number,
  steps = 4,
): void {
  const w = maxX - minX;
  const stepH = 0.34;
  // Upper dark riser sill beneath rotunda terrace wall
  ctx.fillStyle = P2.walls.sideDark;
  ctx.fillRect(minX, zTop, w, 0.28);
  ctx.strokeStyle = P2.walls.line;
  ctx.lineWidth = 0.03;
  ctx.strokeRect(minX, zTop, w, 0.28);

  for (let i = 0; i < steps; i++) {
    const z = zTop + 0.28 + i * stepH;
    ctx.fillStyle = i % 2 === 0 ? '#E5CFAF' : '#D5BC99';
    ctx.fillRect(minX, z, w, stepH - 0.07);
    ctx.fillStyle = P2.walls.sideDark;
    ctx.fillRect(minX, z + stepH - 0.07, w, 0.07);
    ctx.strokeStyle = P2.walls.line;
    ctx.lineWidth = 0.028;
    ctx.strokeRect(minX, z, w, stepH);
  }
}

// ════════════════════════════════════════════════════════════════════
// 7. FOUNDATION SLAB & EXTERIOR DROP SHADOW (v1 Footprint)
// ════════════════════════════════════════════════════════════════════

export function drawFoundationSlab(
  ctx: CanvasRenderingContext2D,
  minX: number,
  maxX: number,
  minZ: number,
  southWingZ: number,
): void {
  const drawPoly = (ox: number, oz: number) => {
    ctx.beginPath();
    ctx.moveTo(BOUNDS_2D.minXUpper + ox, minZ + BOUNDS_2D.northStepDrop + oz);
    ctx.lineTo(BOUNDS_2D.nwStepX + ox, minZ + BOUNDS_2D.northStepDrop + oz);
    ctx.lineTo(BOUNDS_2D.nwStepX + ox, minZ + oz);
    ctx.lineTo(BOUNDS_2D.neStepX + ox, minZ + oz);
    ctx.lineTo(BOUNDS_2D.neStepX + ox, minZ + BOUNDS_2D.northStepDrop + oz);
    ctx.lineTo(BOUNDS_2D.maxXUpper + ox, minZ + BOUNDS_2D.northStepDrop + oz);
    ctx.lineTo(BOUNDS_2D.maxXUpper + ox, BOUNDS_2D.eastJogZ + oz);
    ctx.lineTo(maxX + ox, BOUNDS_2D.eastJogZ + oz);
    ctx.lineTo(maxX + ox, CHAMFER_SE_2D.z1 + oz);
    ctx.lineTo(CHAMFER_SE_2D.x2 + ox, southWingZ + 2.65 + oz);
    ctx.lineTo(RECEPTION_ARCH_2D.gateHalfW + ox, southWingZ + 2.65 + oz);
    ctx.lineTo(RECEPTION_ARCH_2D.gateHalfW + ox, RECEPTION_ARCH_2D.gateZ + 0.55 + oz);
    ctx.lineTo(-RECEPTION_ARCH_2D.gateHalfW + ox, RECEPTION_ARCH_2D.gateZ + 0.55 + oz);
    ctx.lineTo(-RECEPTION_ARCH_2D.gateHalfW + ox, southWingZ + 2.65 + oz);
    ctx.lineTo(CHAMFER_SW_2D.x2 + ox, southWingZ + 2.65 + oz);
    ctx.lineTo(minX + ox, CHAMFER_SW_2D.z1 + oz);
    ctx.lineTo(minX + ox, BOUNDS_2D.westJogZ + oz);
    ctx.lineTo(BOUNDS_2D.minXUpper + ox, BOUNDS_2D.westJogZ + oz);
    ctx.closePath();
  };

  ctx.fillStyle = 'rgba(16, 12, 8, 0.48)';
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
