import * as THREE from 'three';
import { AUTHORITATIVE_DOORS } from '../../simulation/doorGraph';
import { glassLibrary } from '../materials/GlassPresets';
import { mergeStaticGroupByMaterial } from '../engine/StaticBatcher';
import { BRAIN_ANCHOR } from './SpatialConfig';
import { WallSurfaceIndex } from './WallSurfaceIndex';

export type WallArtTheme =
  | 'terracotta_geometry'
  | 'neural_horizon'
  | 'bauhaus_arches'
  | 'botanical_pines'
  | 'topo_campus'
  | 'chiaroscuro_gold';

export interface WallArtCandidate {
  id: string;
  zoneLabel: string;
  theme: WallArtTheme;
  /** Origin inside the corridor/room shooting toward the flat masonry wall face */
  probe: [number, number];
  /** Horizontal ray direction toward the wall face */
  rayDir: [number, number];
  width: number;
  height: number;
  verticalCenterRel?: number;
}

export interface WallArtMetrics {
  mountedCount: number;
  themesUsed: string[];
  placementZones: string[];
}

const ART_CANDIDATES: readonly WallArtCandidate[] = [
  // Central Spine East Wall facing West into main circulation corridor
  { id: 'art_spine_north_01', zoneLabel: 'Central Spine North', theme: 'bauhaus_arches', probe: [0.2, -14.8], rayDir: [1, 0], width: 1.24, height: 0.90 },
  { id: 'art_spine_mid_02', zoneLabel: 'Central Spine Center', theme: 'neural_horizon', probe: [0.2, -3.9], rayDir: [1, 0], width: 1.18, height: 0.86 },
  { id: 'art_spine_south_03', zoneLabel: 'Central Spine South', theme: 'terracotta_geometry', probe: [0.2, 14.5], rayDir: [1, 0], width: 1.24, height: 0.90 },

  // North-East & South-East Hallways leading to Reception
  { id: 'art_nehall_04', zoneLabel: 'North-East Hallway', theme: 'topo_campus', probe: [7.2, -5.85], rayDir: [0, 1], width: 1.32, height: 0.92 },
  { id: 'art_sehall_05', zoneLabel: 'South-East Hallway', theme: 'chiaroscuro_gold', probe: [7.2, 5.15], rayDir: [0, -1], width: 1.32, height: 0.92 },

  // Wing & Common Room Interior Accent Walls (away from screens, doors & windows)
  { id: 'art_know_06', zoneLabel: 'Knowledge Hub Lounge', theme: 'botanical_pines', probe: [9.2, 8.8], rayDir: [1, 0], width: 1.15, height: 0.88 },
  { id: 'art_aiclub_07', zoneLabel: 'AI Club Lounge', theme: 'neural_horizon', probe: [9.2, -9.2], rayDir: [1, 0], width: 1.15, height: 0.88 },
  { id: 'art_meeting_08', zoneLabel: 'Meeting Room West-North', theme: 'terracotta_geometry', probe: [12.3, -3.3], rayDir: [0, -1], width: 1.16, height: 0.84 },
  // Restored Reception West Wall (replacing removed wrong Meeting Room doorway, balanced flanking AtelierOS sign)
  { id: 'art_rec_south_09', zoneLabel: 'Reception Gallery South', theme: 'chiaroscuro_gold', probe: [17.4, 2.25], rayDir: [-1, 0], width: 0.96, height: 0.80 },
  { id: 'art_rec_north_10', zoneLabel: 'Reception Gallery North', theme: 'bauhaus_arches', probe: [17.4, -2.35], rayDir: [-1, 0], width: 0.96, height: 0.80 },
];

function paintArtworkCanvas(theme: WallArtTheme, wPx: number, hPx: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d')!;

  // Gallery matboard
  ctx.fillStyle = '#efe7da';
  ctx.fillRect(0, 0, wPx, hPx);

  // Subtle brass inner mat fillet
  const pad = Math.round(wPx * 0.085);
  ctx.strokeStyle = '#c49d5e';
  ctx.lineWidth = 3;
  ctx.strokeRect(pad - 3, pad - 3, wPx - (pad - 3) * 2, hPx - (pad - 3) * 2);

  const ax = pad;
  const ay = pad;
  const aw = wPx - pad * 2;
  const ah = hPx - pad * 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(ax, ay, aw, ah);
  ctx.clip();

  if (theme === 'terracotta_geometry') {
    const bg = ctx.createLinearGradient(ax, ay, ax + aw, ay + ah);
    bg.addColorStop(0, '#2a221e');
    bg.addColorStop(1, '#3d3028');
    ctx.fillStyle = bg;
    ctx.fillRect(ax, ay, aw, ah);

    ctx.fillStyle = '#c76d44';
    ctx.beginPath();
    ctx.arc(ax + aw * 0.36, ay + ah * 0.56, Math.min(aw, ah) * 0.34, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e8c499';
    ctx.fillRect(ax + aw * 0.54, ay + ah * 0.16, aw * 0.28, ah * 0.68);

    ctx.strokeStyle = '#f5eadb';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(ax + aw * 0.12, ay + ah * 0.78);
    ctx.lineTo(ax + aw * 0.88, ay + ah * 0.22);
    ctx.stroke();
  } else if (theme === 'neural_horizon') {
    const bg = ctx.createLinearGradient(ax, ay, ax, ay + ah);
    bg.addColorStop(0, '#131626');
    bg.addColorStop(0.55, '#271e3f');
    bg.addColorStop(1, '#18141f');
    ctx.fillStyle = bg;
    ctx.fillRect(ax, ay, aw, ah);

    const pts: Array<[number, number]> = [
      [0.16, 0.62], [0.30, 0.36], [0.46, 0.52], [0.62, 0.28], [0.78, 0.48], [0.86, 0.68],
      [0.36, 0.72], [0.58, 0.68], [0.74, 0.24],
    ];
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
    ctx.lineWidth = 2;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i][0] - pts[j][0];
        const dy = pts[i][1] - pts[j][1];
        if (Math.hypot(dx, dy) < 0.36) {
          ctx.beginPath();
          ctx.moveTo(ax + pts[i][0] * aw, ay + pts[i][1] * ah);
          ctx.lineTo(ax + pts[j][0] * aw, ay + pts[j][1] * ah);
          ctx.stroke();
        }
      }
    }
    for (const [px, py] of pts) {
      ctx.fillStyle = '#e9d5ff';
      ctx.beginPath();
      ctx.arc(ax + px * aw, ay + py * ah, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(245, 198, 128, 0.85)';
    ctx.fillRect(ax + aw * 0.10, ay + ah * 0.82, aw * 0.80, 3);
  } else if (theme === 'bauhaus_arches') {
    ctx.fillStyle = '#f3ece0';
    ctx.fillRect(ax, ay, aw, ah);

    ctx.fillStyle = '#b96d3d';
    ctx.beginPath();
    ctx.arc(ax + aw * 0.35, ay + ah * 0.86, aw * 0.24, Math.PI, 0);
    ctx.fill();

    ctx.fillStyle = '#2d4a5a';
    ctx.beginPath();
    ctx.arc(ax + aw * 0.66, ay + ah * 0.86, aw * 0.22, Math.PI, 0);
    ctx.fill();

    ctx.strokeStyle = '#241e1a';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(ax + aw * 0.50, ay + ah * 0.86, aw * 0.36, Math.PI, 0);
    ctx.stroke();
  } else if (theme === 'botanical_pines') {
    const bg = ctx.createLinearGradient(ax, ay, ax, ay + ah);
    bg.addColorStop(0, '#e5eadf');
    bg.addColorStop(1, '#ccd6c3');
    ctx.fillStyle = bg;
    ctx.fillRect(ax, ay, aw, ah);

    ctx.fillStyle = '#334d39';
    for (let t = 0; t < 3; t++) {
      const cx = ax + aw * (0.28 + t * 0.22);
      const baseY = ay + ah * 0.88;
      const h = ah * (0.58 - (t === 1 ? 0 : 0.10));
      ctx.fillRect(cx - 4, baseY - h * 0.32, 8, h * 0.32);
      ctx.beginPath();
      ctx.moveTo(cx, baseY - h);
      ctx.lineTo(cx - aw * 0.14, baseY - h * 0.26);
      ctx.lineTo(cx + aw * 0.14, baseY - h * 0.26);
      ctx.closePath();
      ctx.fill();
    }
  } else if (theme === 'topo_campus') {
    ctx.fillStyle = '#1d242b';
    ctx.fillRect(ax, ay, aw, ah);
    ctx.strokeStyle = 'rgba(214, 173, 96, 0.55)';
    ctx.lineWidth = 2.5;
    const cx = ax + aw * 0.52;
    const cy = ay + ah * 0.5;
    for (let r = 24; r <= Math.min(aw, ah) * 0.46; r += 26) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 1.25, r * 0.82, 0.28, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#f1d39b';
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // chiaroscuro_gold
    const bg = ctx.createRadialGradient(ax + aw * 0.42, ay + ah * 0.42, 16, ax + aw * 0.5, ay + ah * 0.5, aw * 0.72);
    bg.addColorStop(0, '#5a432a');
    bg.addColorStop(0.65, '#2b2119');
    bg.addColorStop(1, '#181310');
    ctx.fillStyle = bg;
    ctx.fillRect(ax, ay, aw, ah);

    ctx.strokeStyle = '#e2be76';
    ctx.lineWidth = 4;
    ctx.strokeRect(ax + aw * 0.22, ay + ah * 0.18, aw * 0.56, ah * 0.64);
    ctx.fillStyle = 'rgba(226, 190, 118, 0.26)';
    ctx.fillRect(ax + aw * 0.30, ay + ah * 0.26, aw * 0.40, ah * 0.48);
  }

  ctx.restore();
  return canvas;
}

/**
 * Deterministically validates candidate corridor/common walls in agent-build-v1.glb
 * and mounts slender framed architectural paintings strictly clear of doors, windows,
 * wall displays, signage, and circular Brain Core walls.
 */
export class WallArtGallery {
  public readonly group = new THREE.Group();
  private metrics: WallArtMetrics = { mountedCount: 0, themesUsed: [], placementZones: [] };

  constructor(
    buildingRoot: THREE.Object3D,
    floorY: number,
    screenPositions: Array<{ x: number; z: number }>,
    wallIndex?: WallSurfaceIndex,
  ) {
    this.group.name = 'AtelierCorridorWallArt';
    this.group.userData.isArchitecturalAddition = true;
    this.populate(wallIndex ?? new WallSurfaceIndex(buildingRoot, floorY), floorY, screenPositions);
  }

  private populate(
    wallIndex: WallSurfaceIndex,
    floorY: number,
    screenPositions: Array<{ x: number; z: number }>,
  ): void {
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x261d17,
      roughness: 0.46,
      metalness: 0.16,
    });
    const brassTrimMat = glassLibrary.brushedBrassPullMat;
    const texCache = new Map<WallArtTheme, THREE.CanvasTexture>();

    const tangent = new THREE.Vector3();

    const hitAt = (px: number, py: number, pz: number, dx: number, dz: number) => {
      const h = wallIndex.raycastHorizontal(px, py, pz, dx, dz, 3.2);
      if (!h || h.dist < 0.18) return null;
      return { dist: h.dist, point: h.point, norm: h.normal };
    };

    const mountedPositions: Array<{ x: number; z: number }> = [];
    const themes = new Set<string>();
    const zones: string[] = [];

    for (const c of ART_CANDIDATES) {
      const yMid = floorY + (c.verticalCenterRel ?? 1.66);
      const dir = new THREE.Vector2(c.rayDir[0], c.rayDir[1]).normalize();
      tangent.set(-dir.y, 0, dir.x); // perpendicular in XZ plane

      const centerHit = hitAt(c.probe[0], yMid, c.probe[1], dir.x, dir.y);
      if (!centerHit || Math.abs(centerHit.norm.y) > 0.25) continue;

      // Ensure outward normal points generally back toward probe (not back-face grazing)
      const toProbeX = -dir.x;
      const toProbeZ = -dir.y;
      if (centerHit.norm.x * toProbeX + centerHit.norm.z * toProbeZ < 0.72) continue;

      // Check solid continuous wall across painting width & height (never bridge a window or doorway cut)
      const hw = c.width * 0.44;
      const leftHit = hitAt(c.probe[0] + tangent.x * hw, yMid, c.probe[1] + tangent.z * hw, dir.x, dir.y);
      const rightHit = hitAt(c.probe[0] - tangent.x * hw, yMid, c.probe[1] - tangent.z * hw, dir.x, dir.y);
      const lowHit = hitAt(c.probe[0], yMid - c.height * 0.42, c.probe[1], dir.x, dir.y);
      const highHit = hitAt(c.probe[0], yMid + c.height * 0.42, c.probe[1], dir.x, dir.y);

      if (!leftHit || !rightHit || !lowHit || !highHit) continue;
      if (
        Math.abs(leftHit.dist - centerHit.dist) > 0.12 ||
        Math.abs(rightHit.dist - centerHit.dist) > 0.12 ||
        Math.abs(lowHit.dist - centerHit.dist) > 0.12 ||
        Math.abs(highHit.dist - centerHit.dist) > 0.12
      ) {
        continue;
      }

      const wx = centerHit.point.x;
      const wz = centerHit.point.z;

      // Exclusion guards: Brain Core, doors, Reception sign (16.56, 0), wall screens, other paintings
      if (Math.hypot(wx - BRAIN_ANCHOR.x, wz - BRAIN_ANCHOR.z) < 7.2) continue;
      if (Math.hypot(wx - 16.56, wz - 0.0) < 2.2) continue;
      if (AUTHORITATIVE_DOORS.some((dr) => dr.pos3D.mode !== 'removed' && Math.hypot(wx - dr.pos3D.x, wz - dr.pos3D.z) < 1.55)) {
        continue;
      }
      if (screenPositions.some((sp) => Math.hypot(wx - sp.x, wz - sp.z) < 1.65)) {
        continue;
      }
      if (mountedPositions.some((mp) => Math.hypot(wx - mp.x, wz - mp.z) < 1.85)) {
        continue;
      }

      let tex = texCache.get(c.theme);
      if (!tex) {
        const cvs = paintArtworkCanvas(c.theme, 512, 384);
        tex = new THREE.CanvasTexture(cvs);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        texCache.set(c.theme, tex);
      }

      const paintingGroup = new THREE.Group();
      paintingGroup.name = c.id;
      paintingGroup.userData.isArchitecturalAddition = true;
      paintingGroup.position.set(
        wx + centerHit.norm.x * 0.032,
        yMid,
        wz + centerHit.norm.z * 0.032,
      );
      paintingGroup.rotation.y = Math.atan2(centerHit.norm.x, centerHit.norm.z);

      const outerFrame = new THREE.Mesh(
        new THREE.BoxGeometry(c.width + 0.08, c.height + 0.08, 0.042),
        frameMat,
      );
      outerFrame.castShadow = true;
      outerFrame.receiveShadow = true;
      paintingGroup.add(outerFrame);

      const brassLip = new THREE.Mesh(
        new THREE.BoxGeometry(c.width + 0.02, c.height + 0.02, 0.046),
        brassTrimMat,
      );
      paintingGroup.add(brassLip);

      const canvasFace = new THREE.Mesh(
        new THREE.PlaneGeometry(c.width - 0.02, c.height - 0.02),
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.56,
          metalness: 0.04,
          envMapIntensity: 0.38,
        }),
      );
      canvasFace.position.z = 0.025;
      paintingGroup.add(canvasFace);

      this.group.add(paintingGroup);
      mountedPositions.push({ x: wx, z: wz });
      themes.add(c.theme);
      zones.push(c.zoneLabel);
    }

    mergeStaticGroupByMaterial(this.group);

    this.metrics = {
      mountedCount: mountedPositions.length,
      themesUsed: Array.from(themes),
      placementZones: zones,
    };
  }

  public getMetrics(): WallArtMetrics {
    return this.metrics;
  }
}
