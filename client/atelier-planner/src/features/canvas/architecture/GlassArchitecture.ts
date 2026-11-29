import * as THREE from 'three';
import { AUTHORITATIVE_DOORS } from '../../simulation/doorGraph';
import { glassLibrary } from '../materials/GlassPresets';
import { BRAIN_ANCHOR } from './SpatialConfig';
import { WallSurfaceIndex } from './WallSurfaceIndex';

interface DetectedOpening {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  tangent: THREE.Vector3;
  width: number;
  height: number;
  rotY: number;
}

export interface ReceptionSignHandle {
  group: THREE.Group;
  updateLighting: (nightFactor: number) => void;
}

/**
 * Architectural wall-mounted backlit `AtelierOS` sign installed directly behind the
 * receptionist on Reception's center west dividing wall (x ≈ 16.56, z = 0).
 */
export function buildReceptionBrandSign(floorY: number): ReceptionSignHandle {
  const group = new THREE.Group();
  group.name = 'ReceptionAtelierBrandSign';
  group.userData.isArchitecturalAddition = true;
  // Mount flush on East face (+X) of the x≈16.44 Reception dividing wall, above curved desk & seated Robin
  group.position.set(16.56, floorY + 2.02, 0.0);
  group.rotation.y = Math.PI / 2;

  const boardW = 2.52;
  const boardH = 0.80;

  // Dark walnut / charcoal architectural backboard
  const backMat = new THREE.MeshStandardMaterial({
    color: 0x221b17,
    roughness: 0.48,
    metalness: 0.22,
  });
  const backBoard = new THREE.Mesh(new THREE.BoxGeometry(boardW, boardH, 0.045), backMat);
  backBoard.castShadow = true;
  backBoard.receiveShadow = true;
  group.add(backBoard);

  // Architectural brushed-brass perimeter bezel trim
  const trimMat = glassLibrary.brushedBrassPullMat;
  for (const sy of [-1, 1] as const) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(boardW + 0.06, 0.032, 0.065), trimMat);
    rail.position.set(0, sy * (boardH * 0.5 + 0.012), 0.008);
    group.add(rail);
  }
  for (const sx of [-1, 1] as const) {
    const stile = new THREE.Mesh(new THREE.BoxGeometry(0.032, boardH + 0.056, 0.065), trimMat);
    stile.position.set(sx * (boardW * 0.5 + 0.014), 0, 0.008);
    group.add(stile);
  }

  // Vertical acoustic wood slats flanking the wordmark centerpiece
  const slatMat = new THREE.MeshStandardMaterial({ color: 0x3b2a20, roughness: 0.62, metalness: 0.1 });
  for (const x of [-1.12, -1.04, 1.04, 1.12]) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.03, boardH - 0.08, 0.02), slatMat);
    slat.position.set(x, 0, 0.025);
    group.add(slat);
  }

  // Warm backlit architectural halo bar behind the illuminated emblem face
  const haloMat = new THREE.MeshStandardMaterial({
    color: 0xfff1d6,
    emissive: 0xffcd85,
    emissiveIntensity: 0.72,
    roughness: 0.25,
  });
  for (const sy of [-1, 1] as const) {
    const halo = new THREE.Mesh(new THREE.BoxGeometry(boardW - 0.26, 0.018, 0.025), haloMat);
    halo.position.set(0, sy * (boardH * 0.5 - 0.035), 0.024);
    group.add(halo);
  }

  // High-resolution AtelierOS architectural plaque face
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1024, 320);
  grad.addColorStop(0, '#1e1713');
  grad.addColorStop(0.5, '#2a201a');
  grad.addColorStop(1, '#1c1512');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 320);

  // Subtle brass frame inset line
  ctx.strokeStyle = 'rgba(226, 186, 114, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, 988, 284);

  // Subtle architectural monogram icon (glowing neural emblem left of wordmark)
  const cx = 196;
  const cy = 152;
  const badgeGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 62);
  badgeGrad.addColorStop(0, '#c084fc');
  badgeGrad.addColorStop(0.55, '#8b5cf6');
  badgeGrad.addColorStop(1, 'rgba(139, 92, 246, 0.08)');
  ctx.fillStyle = badgeGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 60, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#f3d49b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 40, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#fff5e4';
  ctx.font = 'bold 46px Archivo, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('A', cx, cy + 2);

  // Primary bold serif/geometric brand mark
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8efe2';
  ctx.font = 'bold 104px Archivo, sans-serif';
  ctx.fillText('AtelierOS', 284, 136);

  // Subtitle tracking line
  ctx.fillStyle = '#dfb56b';
  ctx.font = '600 28px Manrope, sans-serif';
  ctx.fillText('AI COMPANY OS  ·  HQ RECEPTION', 290, 224);

  const plaqueTex = new THREE.CanvasTexture(canvas);
  plaqueTex.colorSpace = THREE.SRGBColorSpace;
  plaqueTex.anisotropy = 4;
  plaqueTex.needsUpdate = true;

  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    emissiveMap: plaqueTex,
    emissive: new THREE.Color(0xffe7c4),
    emissiveIntensity: 0.42,
    roughness: 0.32,
    metalness: 0.18,
  });

  const plaqueFace = new THREE.Mesh(new THREE.PlaneGeometry(boardW - 0.16, boardH - 0.12), plaqueMat);
  plaqueFace.position.set(0, 0, 0.032);
  group.add(plaqueFace);

  return {
    group,
    updateLighting: (nightFactor: number) => {
      const f = Math.max(0, Math.min(1, nightFactor));
      haloMat.emissiveIntensity = 0.65 + f * 1.15;
      plaqueMat.emissiveIntensity = 0.36 + f * 0.58;
    },
  };
}

/**
 * Installs 4 curved tempered glass screen partitions between selected perimeter sandstone
 * piers around the Brain Core dais while leaving `door_ch_brain` east entrance unobstructed.
 */
function buildBrainCoreGlassPartitions(floorY: number): { group: THREE.Group; count: number } {
  const group = new THREE.Group();
  group.name = 'BrainCoreCurvedGlassPartitions';
  group.userData.isArchitecturalAddition = true;

  // Center aligned to Brain Rotunda measured center; arcs leave East stairwell (-38°..+38°) & cardinal piers open
  const cx = BRAIN_ANCHOR.x;
  const cz = BRAIN_ANCHOR.z;
  const radius = 5.42;
  const baseY = floorY + 0.98;
  const glassH = 1.46;

  const arcSpansDeg: Array<[number, number]> = [
    [40, 76],
    [104, 146],
    [-146, -104],
    [-76, -40],
  ];

  const bronze = glassLibrary.bronzeFrameMat;
  const mullion = glassLibrary.bronzeMullionMat;
  let arcCount = 0;

  for (const [startDeg, endDeg] of arcSpansDeg) {
    const startRad = (startDeg * Math.PI) / 180;
    const endRad = (endDeg * Math.PI) / 180;
    const thetaLength = endRad - startRad;
    const segs = 3; // faceted architectural chord panels per bay
    const subSpan = thetaLength / segs;

    for (let s = 0; s < segs; s++) {
      const a0 = startRad + s * subSpan;
      const a1 = a0 + subSpan;
      const aMid = (a0 + a1) * 0.5;
      const px = cx + Math.cos(aMid) * radius;
      const pz = cz + Math.sin(aMid) * radius;
      const chordW = 2 * radius * Math.sin(subSpan * 0.5) - 0.04;
      const panelGroup = new THREE.Group();
      panelGroup.position.set(px, baseY, pz);
      // Local +Z points radially outward along (cos(aMid), sin(aMid))
      panelGroup.rotation.y = Math.atan2(Math.cos(aMid), Math.sin(aMid));

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(chordW + 0.04, 0.06, 0.08), bronze);
      shoe.position.y = 0.03;
      panelGroup.add(shoe);

      const topRail = new THREE.Mesh(new THREE.BoxGeometry(chordW + 0.04, 0.055, 0.075), bronze);
      topRail.position.y = glassH - 0.025;
      panelGroup.add(topRail);

      const glassMesh = new THREE.Mesh(
        new THREE.BoxGeometry(chordW, glassH - 0.09, 0.024),
        glassLibrary.getMaterial('brain'),
      );
      glassMesh.position.y = glassH * 0.5;
      glassLibrary.registerGlassMesh(glassMesh, 'brain');
      panelGroup.add(glassMesh);

      group.add(panelGroup);
    }

    // End + interior vertical mullions along the arc
    for (let s = 0; s <= segs; s++) {
      const a = startRad + s * subSpan;
      const mx = cx + Math.cos(a) * radius;
      const mz = cz + Math.sin(a) * radius;
      const isEndPost = s === 0 || s === segs;
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(isEndPost ? 0.085 : 0.055, glassH + 0.04, isEndPost ? 0.095 : 0.07),
        isEndPost ? bronze : mullion,
      );
      post.position.set(mx, baseY + glassH * 0.5, mz);
      post.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
      post.castShadow = true;
      group.add(post);
    }

    arcCount++;
  }

  return { group, count: arcCount };
}

/**
 * Raycasts perimeter GLB walls at window heights to locate true architectural openings
 * (excluding doorways & the open Reception portico), then installs reusable bronze
 * frames, sills, mullions, and refractive glass panes across every opening.
 */
export interface WindowColliderBox {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ArchitecturalWindowSpec {
  id: string;
  meshName: string;
  center: THREE.Vector3;
  normal: THREE.Vector3;
  tangent: THREE.Vector3;
  width: number;
  height: number;
  rotY: number;
  frameT: number;
  frameD: number;
}

function buildPerimeterWindowGlazing(
  wallIndex: WallSurfaceIndex,
  floorY: number,
): { group: THREE.Group; windowCount: number; colliders: WindowColliderBox[]; windowSpecs: ArchitecturalWindowSpec[] } {
  const group = new THREE.Group();
  group.name = 'BuildingPerimeterWindowGlazing';
  group.userData.isArchitecturalAddition = true;

  const shoot = (ox: number, oyRel: number, oz: number, dx: number, dz: number): number | null => {
    const hit = wallIndex.raycastHorizontal(ox, floorY + oyRel, oz, dx, dz, 14.0);
    return hit ? hit.dist : null;
  };

  const nearPhysicalDoor = (x: number, z: number): boolean => {
    for (const d of AUTHORITATIVE_DOORS) {
      if (d.pos3D.mode === 'removed') continue;
      if (Math.hypot(x - d.pos3D.x, z - d.pos3D.z) < 1.9) return true;
    }
    return false;
  };

  interface FacadeScanSpec {
    axis: 'x' | 'z';
    scanCoordRange: [number, number];
    step: number;
    rayOutsideOffset: number;
    dir: [number, number];
    expectedWallDepthMax: number;
    normal: [number, number];
    rotY: number;
    yBands: Array<{ sillRel: number; headRel: number; probeY: number }>;
    skipSample?: (coord: number, wallHitPos: number) => boolean;
  }

  // Facade scans aligned to real outer perimeter faces of agent-build-v1.glb
  const scans: FacadeScanSpec[] = [
    // 1. West facade (+X ray from X=-25.5)
    {
      axis: 'z',
      scanCoordRange: [-15.2, 15.2],
      step: 0.22,
      rayOutsideOffset: -25.5,
      dir: [1, 0],
      expectedWallDepthMax: 9.8,
      normal: [-1, 0],
      rotY: -Math.PI / 2,
      yBands: [{ sillRel: 0.48, headRel: 2.55, probeY: 1.55 }],
    },
    // 2. East facade (-X ray from X=+24.8), strictly outside open Reception portico
    {
      axis: 'z',
      scanCoordRange: [-15.0, 15.0],
      step: 0.22,
      rayOutsideOffset: 24.8,
      dir: [-1, 0],
      expectedWallDepthMax: 7.4,
      normal: [1, 0],
      rotY: Math.PI / 2,
      yBands: [{ sillRel: 0.48, headRel: 2.55, probeY: 1.55 }],
      skipSample: (z) => Math.abs(z) <= 5.4,
    },
    // 3. North facade (+Z ray from Z=-20.5) main & upper clerestory
    {
      axis: 'x',
      scanCoordRange: [-15.8, 16.5],
      step: 0.22,
      rayOutsideOffset: -20.5,
      dir: [0, 1],
      expectedWallDepthMax: 5.8,
      normal: [0, -1],
      rotY: Math.PI,
      yBands: [
        { sillRel: 0.48, headRel: 2.48, probeY: 1.55 },
        { sillRel: 2.55, headRel: 3.92, probeY: 3.30 },
      ],
    },
    // 4. South facade (-Z ray from Z=+20.5), outside central Reception portico apron
    {
      axis: 'x',
      scanCoordRange: [-16.2, 16.5],
      step: 0.22,
      rayOutsideOffset: 20.5,
      dir: [0, -1],
      expectedWallDepthMax: 5.8,
      normal: [0, 1],
      rotY: 0,
      yBands: [{ sillRel: 0.48, headRel: 2.55, probeY: 1.55 }],
    },
  ];

  const openings: DetectedOpening[] = [];

  for (const spec of scans) {
    for (const band of spec.yBands) {
      let runCoords: number[] = [];
      let runDepths: number[] = [];

      const flushRun = () => {
        if (runCoords.length >= 1) {
          const cStart = runCoords[0];
          const cEnd = runCoords[runCoords.length - 1];
          const width = Math.max(0.42, cEnd - cStart + spec.step * 0.85);
          if (width >= 0.36 && width <= 4.4) {
            const avgDist = runDepths.reduce((s, v) => s + v, 0) / runDepths.length;
            const cMid = (cStart + cEnd) * 0.5;
            const wallCoord =
              spec.axis === 'z'
                ? spec.rayOutsideOffset + spec.dir[0] * avgDist + (spec.dir[0] > 0 ? 0.14 : -0.14)
                : spec.rayOutsideOffset + spec.dir[1] * avgDist + (spec.dir[1] > 0 ? 0.14 : -0.14);
            const wx = spec.axis === 'z' ? wallCoord : cMid;
            const wz = spec.axis === 'z' ? cMid : wallCoord;
            if (!nearPhysicalDoor(wx, wz)) {
              const h = band.headRel - band.sillRel;
              openings.push({
                center: new THREE.Vector3(wx, floorY + band.sillRel + h * 0.5, wz),
                normal: new THREE.Vector3(spec.normal[0], 0, spec.normal[1]),
                tangent: new THREE.Vector3(spec.axis === 'z' ? 0 : 1, 0, spec.axis === 'z' ? 1 : 0),
                width,
                height: h,
                rotY: spec.rotY,
              });
            }
          }
        }
        runCoords = [];
        runDepths = [];
      };

      for (let coord = spec.scanCoordRange[0]; coord <= spec.scanCoordRange[1]; coord += spec.step) {
        const ox = spec.axis === 'z' ? spec.rayOutsideOffset : coord;
        const oz = spec.axis === 'z' ? coord : spec.rayOutsideOffset;
        const dBase = shoot(ox, 0.42, oz, spec.dir[0], spec.dir[1]);
        const dMidA = shoot(ox, band.probeY - 0.25, oz, spec.dir[0], spec.dir[1]);
        const dMidB = shoot(ox, band.probeY + 0.25, oz, spec.dir[0], spec.dir[1]);
        const dMid =
          dMidA !== null && dMidB !== null ? Math.max(dMidA, dMidB) : dMidA ?? dMidB;

        const isWallAtBase = dBase !== null && dBase <= spec.expectedWallDepthMax;
        const hitWallCoord =
          dBase !== null ? spec.rayOutsideOffset + (spec.axis === 'z' ? spec.dir[0] : spec.dir[1]) * dBase : 0;

        if (spec.skipSample?.(coord, hitWallCoord)) {
          flushRun();
          continue;
        }

        const isWindowGap = isWallAtBase && (dMid === null || dMid - dBase > 0.85);
        if (isWindowGap && dBase !== null) {
          runCoords.push(coord);
          runDepths.push(dBase);
        } else {
          flushRun();
        }
      }
      flushRun();
    }
  }

  // Known architectural bay glazing behind stone GLB lattice grilles, narrow bays, & chamfer facades
  const fallbackArchitecturalWindows: Array<{ x: number; yRel: number; z: number; w: number; h: number; rotY: number }> = [
    // East Knowledge Hub + AI Club chamfer/wing windows & flanking sub-bays
    { x: 20.68, yRel: 1.75, z: -9.8, w: 2.05, h: 1.95, rotY: Math.PI / 2 },
    { x: 20.68, yRel: 1.75, z: 9.2, w: 2.05, h: 1.95, rotY: Math.PI / 2 },
    { x: 20.68, yRel: 1.65, z: -8.45, w: 0.96, h: 2.15, rotY: Math.PI / 2 },
    { x: 20.68, yRel: 1.65, z: 7.76, w: 1.08, h: 2.20, rotY: Math.PI / 2 },
    { x: 18.8, yRel: 1.80, z: 14.3, w: 2.20, h: 1.85, rotY: Math.PI * 0.25 },
    { x: 18.8, yRel: 1.80, z: -14.1, w: 2.20, h: 1.85, rotY: Math.PI * 0.75 },
    // West Brain Core curved bay sub-openings & Home Workspace / Showcase narrow West louver windows
    { x: -17.28, yRel: 1.55, z: -2.42, w: 1.08, h: 2.02, rotY: -Math.PI / 2 },
    { x: -17.26, yRel: 1.55, z: 0.60, w: 0.96, h: 2.02, rotY: -Math.PI / 2 },
    { x: -15.98, yRel: 1.55, z: -8.88, w: 0.88, h: 2.15, rotY: -Math.PI / 2 },
    { x: -15.98, yRel: 1.55, z: 8.18, w: 0.95, h: 2.15, rotY: -Math.PI / 2 },
    // North & South NW/SW narrow louver-backed glazed bays (X = -13.5 .. -8.1)
    { x: -13.28, yRel: 1.50, z: -17.55, w: 0.84, h: 1.95, rotY: Math.PI },
    { x: -11.90, yRel: 1.55, z: -17.55, w: 1.02, h: 2.05, rotY: Math.PI },
    { x: -10.05, yRel: 1.50, z: -17.56, w: 0.88, h: 1.95, rotY: Math.PI },
    { x: -8.52, yRel: 1.50, z: -17.56, w: 0.84, h: 1.95, rotY: Math.PI },
    { x: -13.00, yRel: 1.55, z: 16.80, w: 1.20, h: 2.05, rotY: 0 },
    { x: -11.88, yRel: 1.55, z: 16.80, w: 1.10, h: 2.05, rotY: 0 },
    { x: -10.45, yRel: 1.55, z: 16.80, w: 0.96, h: 2.05, rotY: 0 },
    { x: -8.52, yRel: 1.55, z: 16.80, w: 0.86, h: 2.05, rotY: 0 },
  ];

  for (const fw of fallbackArchitecturalWindows) {
    // If an auto-scanned narrow fragment sits inside the same bay, upgrade it cleanly to the curated bay width
    for (let oi = openings.length - 1; oi >= 0; oi--) {
      const op = openings[oi];
      if (
        Math.hypot(op.center.x - fw.x, op.center.z - fw.z) < 0.75 &&
        Math.abs(op.center.y - (floorY + fw.yRel)) < 0.9 &&
        op.width < fw.w - 0.15
      ) {
        openings.splice(oi, 1);
      }
    }
    const duplicate = openings.some(
      (op) => Math.hypot(op.center.x - fw.x, op.center.z - fw.z) < 0.45 && Math.abs(op.center.y - (floorY + fw.yRel)) < 0.9,
    );
    if (!duplicate) {
      openings.push({
        center: new THREE.Vector3(fw.x, floorY + fw.yRel, fw.z),
        normal: new THREE.Vector3(Math.sin(fw.rotY), 0, Math.cos(fw.rotY)),
        tangent: new THREE.Vector3(Math.cos(fw.rotY), 0, -Math.sin(fw.rotY)),
        width: fw.w,
        height: fw.h,
        rotY: fw.rotY,
      });
    }
  }

  // Scan and install floor-to-ceiling framed glass windows in the two full-height perimeter openings
  // (North center office facade & South center agent-space facade where GLB has full-height breaks)
  const fullHeightBays: Array<{
    name: string;
    xRange: [number, number];
    oz: number;
    dirZ: 1 | -1;
    rotY: number;
    fallbackX: number;
    fallbackW: number;
    fallbackZ: number;
    exactRect?: { x: number; z: number; w: number; h: number };
  }> = [
      {
        name: 'south_center',
        xRange: [-1.68, 0.28],
        oz: 18.4,
        dirZ: -1,
        rotY: 0,
        fallbackX: -0.70,
        fallbackW: 1.98,
        fallbackZ: 16.65,
        exactRect: { x: -0.70, z: 16.65, w: 1.98, h: 2.74 },
      },
      {
        name: 'north_center',
        xRange: [-1.68, 0.28],
        oz: -18.4,
        dirZ: 1,
        rotY: Math.PI,
        fallbackX: -0.70,
        fallbackW: 1.98,
        fallbackZ: -17.05,
        exactRect: { x: -0.70, z: -17.05, w: 1.98, h: 2.74 },
      },
    ];

  for (const bay of fullHeightBays) {
    if (bay.exactRect) {
      const r = bay.exactRect;
      openings.push({
        center: new THREE.Vector3(r.x, floorY + r.h * 0.5, r.z),
        normal: new THREE.Vector3(0, 0, -bay.dirZ),
        tangent: new THREE.Vector3(1, 0, 0),
        width: r.w,
        height: r.h,
        rotY: bay.rotY,
      });
      continue;
    }
    let gapStart: number | null = null;
    let gapEnd: number | null = null;
    const jambHitZs: number[] = [];
    for (let x = bay.xRange[0]; x <= bay.xRange[1]; x += 0.025) {
      const dMid = shoot(x, 1.25, bay.oz, 0, bay.dirZ);
      const isFlankWall = dMid !== null && dMid <= 2.35;
      if (!isFlankWall) {
        if (gapStart === null) gapStart = x;
        gapEnd = x;
      } else {
        jambHitZs.push(bay.oz + bay.dirZ * dMid);
      }
    }
    const cx = gapStart !== null && gapEnd !== null ? (gapStart + gapEnd) * 0.5 : bay.fallbackX;
    const spanW = gapStart !== null && gapEnd !== null ? Math.max(1.12, Math.min(2.25, gapEnd - gapStart + 0.22)) : bay.fallbackW + 0.12;
    const planeZ = jambHitZs.length > 0 ? jambHitZs.reduce((s, v) => s + v, 0) / jambHitZs.length - bay.dirZ * 0.06 : bay.fallbackZ;
    // Measure exact masonry header soffit height above floor so transom fits flush with zero top gap
    let measuredTopY = 2.68;
    for (let yProbe = 2.15; yProbe <= 3.18; yProbe += 0.04) {
      const dHead = shoot(cx, yProbe, bay.oz, 0, bay.dirZ);
      if (dHead !== null && dHead <= 2.35) {
        measuredTopY = yProbe + 0.05;
        break;
      }
    }
    const fullH = Math.max(2.48, Math.min(3.15, measuredTopY));
    const duplicate = openings.some(
      (op) => Math.hypot(op.center.x - cx, op.center.z - planeZ) < 1.15 && Math.abs(op.center.y - (floorY + fullH * 0.5)) < 1.0,
    );
    if (!duplicate) {
      openings.push({
        center: new THREE.Vector3(cx, floorY + fullH * 0.5, planeZ),
        normal: new THREE.Vector3(0, 0, -bay.dirZ),
        tangent: new THREE.Vector3(1, 0, 0),
        width: spanW,
        height: fullH,
        rotY: bay.rotY,
      });
    }
  }

  const bronze = glassLibrary.bronzeFrameMat;
  const mullion = glassLibrary.bronzeMullionMat;
  const colliders: WindowColliderBox[] = [];
  const windowSpecs: ArchitecturalWindowSpec[] = [];

  for (let i = 0; i < openings.length; i++) {
    const op = openings[i];
    const wg = new THREE.Group();
    wg.name = `glazed_window_${i}`;
    wg.position.copy(op.center);
    wg.rotation.y = op.rotY;

    const frameT = op.height >= 2.25 ? 0.075 : 0.055;
    const frameD = op.height >= 2.25 ? 0.18 : 0.14;
    const w = op.width;
    const h = op.height;

    windowSpecs.push({
      id: `window_${i}`,
      meshName: wg.name,
      center: op.center.clone(),
      normal: op.normal.clone(),
      tangent: op.tangent.clone(),
      width: w,
      height: h,
      rotY: op.rotY,
      frameT,
      frameD,
    });

    // Top header & bottom stone/bronze sill
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.065, frameD + 0.05), bronze);
    sill.position.set(0, -h * 0.5 + 0.02, 0);
    sill.castShadow = true;
    wg.add(sill);

    const head = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, frameT, frameD + 0.02), bronze);
    head.position.set(0, h * 0.5 - frameT * 0.5, 0);
    wg.add(head);

    // Side jambs (slightly wider on floor-to-ceiling assemblies so jamb channels seal into adjacent stonework)
    for (const sx of [-1, 1] as const) {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(frameT, h, frameD), bronze);
      jamb.position.set(sx * (w * 0.5 - frameT * 0.5), 0, 0);
      jamb.castShadow = true;
      wg.add(jamb);
    }

    // Center mullions (vertical + subtle transom bar on taller windows)
    const numCols = w > 1.75 ? 2 : 1;
    for (let c = 1; c < numCols + 1; c++) {
      if (numCols === 1 && w < 1.05) continue;
      const frac = numCols === 1 ? 0 : c === 1 ? -w * 0.17 : w * 0.17;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.036, h - frameT * 2, 0.055), mullion);
      bar.position.set(frac, 0, 0);
      wg.add(bar);
    }
    if (h >= 1.35) {
      const transom = new THREE.Mesh(new THREE.BoxGeometry(w - frameT * 2, 0.036, 0.055), mullion);
      transom.position.set(0, h * 0.14, 0);
      wg.add(transom);
    }

    // Glazed pane using shared GlassPresets tinted architectural glass
    const pane = new THREE.Mesh(
      new THREE.BoxGeometry(w - frameT * 2, h - frameT * 2, 0.02),
      glassLibrary.getMaterial('tinted'),
    );
    glassLibrary.registerGlassMesh(pane, 'tinted');
    wg.add(pane);

    group.add(wg);

    // Export XZ navigation & capsule collision box for every ground-level window pane
    if (op.center.y - floorY < 2.2) {
      const isFullBay = h >= 2.2;
      const halfSpan = w * 0.5 + (isFullBay ? 0.22 : 0.10);
      const halfThick = isFullBay ? 0.46 : 0.30;
      const hx = Math.abs(op.tangent.x) * halfSpan + Math.abs(op.normal.x) * halfThick;
      const hz = Math.abs(op.tangent.z) * halfSpan + Math.abs(op.normal.z) * halfThick;
      colliders.push({
        id: `fixed_window_${i}`,
        minX: op.center.x - hx,
        maxX: op.center.x + hx,
        minZ: op.center.z - hz,
        maxZ: op.center.z + hz,
      });
    }
  }

  return { group, windowCount: openings.length, colliders, windowSpecs };
}

export interface ArchitecturalGlazingBundle {
  group: THREE.Group;
  windowColliders: WindowColliderBox[];
  windowSpecs: ArchitecturalWindowSpec[];
  receptionSign: ReceptionSignHandle;
  update: (nightFactor: number) => void;
}

export function buildGlassAndBrandingArchitecture(
  buildingRoot: THREE.Object3D,
  floorY: number,
  sharedWallIndex?: WallSurfaceIndex,
): ArchitecturalGlazingBundle {
  const wallIndex = sharedWallIndex ?? new WallSurfaceIndex(buildingRoot, floorY);
  const group = new THREE.Group();
  group.name = 'AtelierGlassAndBrandingArchitecture';
  group.userData.isArchitecturalAddition = true;

  const receptionSign = buildReceptionBrandSign(floorY);
  group.add(receptionSign.group);

  const brainPartitions = buildBrainCoreGlassPartitions(floorY);
  group.add(brainPartitions.group);

  const glazing = buildPerimeterWindowGlazing(wallIndex, floorY);
  group.add(glazing.group);

  glassLibrary.setCounts({
    windows: glazing.windowCount,
    brainArcs: brainPartitions.count,
  });

  return {
    group,
    windowColliders: glazing.colliders,
    windowSpecs: glazing.windowSpecs,
    receptionSign,
    update: (nightFactor: number) => {
      receptionSign.updateLighting(nightFactor);
    },
  };
}
