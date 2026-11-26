import * as THREE from 'three';
import { DAYTIME_ENVIRONMENT_PRESET, type EnvironmentPresetConfig } from './EnvironmentConfig';
import { getPBRTextures } from './PBRTextures';

/** Deterministic seeded RNG — campus never re-shuffles between loads. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface CampusEnvironment {
  dispose(): void;
  update?(t: number, dt: number): void;
}

/**
 * Data-driven daytime sky & atmospheric horizon backdrop.
 */
export function setupSky(scene: THREE.Scene, preset: EnvironmentPresetConfig = DAYTIME_ENVIRONMENT_PRESET): void {
  const sky = canvasTexture(32, 256, ctx => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.00, preset.skyZenith);
    g.addColorStop(0.32, preset.skyUpper);
    g.addColorStop(0.54, preset.skyHorizon);
    g.addColorStop(0.62, preset.skyGround);
    g.addColorStop(1.00, '#4E6244');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 256);
  });
  sky.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = sky;
  scene.fog = new THREE.Fog(preset.fogColor, preset.fogNear, preset.fogFar);
}

/**
 * Rebuilt 3D Outdoor Campus:
 *   - Textured grass lawn + distant undulating treeline berm (seamless horizon)
 *   - Stone perimeter sidewalk apron, curbs, grand +X entrance plaza & garden trails
 *   - Scenic Koi Pond (translucent rippling water, stone rim, lily pads, swimming koi)
 *   - Arched Timber Wooden Bridge spanning the pond with handrails & abutments
 *   - West Timber Info Kiosk, raised flowerbeds, benches, boulders & warm path lamps
 *   - 100+ deterministic instanced multi-species 3D trees (oaks, pines, weeping willows) & shrubs
 */
export function setupCampus(scene: THREE.Scene, building: THREE.Object3D): CampusEnvironment {
  const localTextures: THREE.Texture[] = [];
  const localMaterials: THREE.Material[] = [];
  const localGeos: THREE.BufferGeometry[] = [];
  const group = new THREE.Group();
  group.name = 'campus';
  scene.add(group);

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { localGeos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { localMaterials.push(m); return m; };
  const trackTex = <T extends THREE.Texture>(t: T): T => { localTextures.push(t); return t; };

  const bBox = new THREE.Box3().setFromObject(building);
  const bSize = bBox.getSize(new THREE.Vector3());
  const GROUND_Y = 0.0; // Matches building exterior ground-floor base (min.y === 0)
  const pbr = getPBRTextures();

  const cloneTiledTex = (src: THREE.CanvasTexture, rx: number, ry: number, isColor: boolean) => {
    const tex = src.clone();
    tex.repeat.set(rx, ry);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return trackTex(tex);
  };

  // ── 1. Lush Textured Campus Lawn + Distant Rolling Horizon Treeline Berm ──
  const grassMap = cloneTiledTex(pbr.grass.map, 36, 36, true);
  const grassNorm = cloneTiledTex(pbr.grass.normalMap, 36, 36, false);
  const grassRough = cloneTiledTex(pbr.grass.roughnessMap, 36, 36, false);
  const groundMat = trackMat(new THREE.MeshStandardMaterial({
    map: grassMap,
    normalMap: grassNorm,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: grassRough,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.22,
  }));
  const ground = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(155, 64)), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = GROUND_Y - 0.03;
  ground.receiveShadow = true;
  group.add(ground);

  // Rolling distant woodland horizon ring so world never ends abruptly
  const bermGeo = trackGeo(new THREE.CylinderGeometry(128, 146, 11, 64, 1, true));
  const bPos = bermGeo.attributes.position;
  for (let i = 0; i < bPos.count; i++) {
    const vx = bPos.getX(i);
    const vy = bPos.getY(i);
    const vz = bPos.getZ(i);
    if (vy > 0) {
      const ang = Math.atan2(vz, vx);
      bPos.setY(i, 2.5 + Math.sin(ang * 7) * 2.2 + Math.cos(ang * 13) * 1.4);
    } else {
      bPos.setY(i, -1.5);
    }
  }
  bermGeo.computeVertexNormals();
  const bermMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x557347,
    roughness: 0.96,
    side: THREE.DoubleSide,
  }));
  const berm = new THREE.Mesh(bermGeo, bermMat);
  berm.position.y = GROUND_Y + 0.5;
  group.add(berm);

  // ── 2. Stone Perimeter Apron, Plaza & Garden Walkways (avoiding Z-fight under building) ──
  const stoneMat = trackMat(new THREE.MeshStandardMaterial({
    map: cloneTiledTex(pbr.stonePath.map, 6, 6, true),
    normalMap: cloneTiledTex(pbr.stonePath.normalMap, 6, 6, false),
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughness: 0.88,
    envMapIntensity: 0.24,
  }));
  const stonePlazaMat = trackMat(new THREE.MeshStandardMaterial({
    map: cloneTiledTex(pbr.coping.map, 8, 2, true),
    normalMap: cloneTiledTex(pbr.coping.normalMap, 8, 2, false),
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.84,
    envMapIntensity: 0.26,
  }));
  const curbMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7A6C5C, roughness: 0.90 }));

  const halfBX = bSize.x * 0.5;
  const halfBZ = bSize.z * 0.5;
  const apronW = 3.2;

  const addStoneStrip = (x: number, z: number, w: number, d: number, mat: THREE.Material = stoneMat, y = GROUND_Y + 0.015) => {
    const strip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.05, d)), mat);
    strip.position.set(x, y, z);
    strip.receiveShadow = true;
    group.add(strip);
  };

  // Four perimeter stone walkways framing the building cleanly
  addStoneStrip(0, -(halfBZ + apronW * 0.5), bSize.x + apronW * 2, apronW); // -Z flank
  addStoneStrip(0, halfBZ + apronW * 0.5, bSize.x + apronW * 2, apronW);    // +Z flank
  addStoneStrip(-(halfBX + apronW * 0.5), 0, apronW, bSize.z);              // -X rear
  addStoneStrip(halfBX + apronW * 0.5, 0, apronW, bSize.z);                 // +X front

  // Front Reception Grand Approach Plaza (+X axis)
  addStoneStrip(halfBX + apronW + 14.5, 0, 29, 4.8, stonePlazaMat, GROUND_Y + 0.02);
  addStoneStrip(halfBX + apronW + 14.5, -2.55, 29, 0.25, curbMat, GROUND_Y + 0.04);
  addStoneStrip(halfBX + apronW + 14.5, 2.55, 29, 0.25, curbMat, GROUND_Y + 0.04);

  // West garden cobblestone trail to the Info Kiosk (-X side)
  addStoneStrip(-(halfBX + apronW + 3.8), -2.5, 7.6, 2.6, stoneMat, GROUND_Y + 0.012);

  // ── 3. Scenic Koi Pond & Arched Wooden Bridge (East / Front-Right Garden) ──
  const pondCx = 31.0;
  const pondCz = -12.8;
  const pondRx = 5.2;
  const pondRz = 7.2;

  // Connecting boardwalk path from building -Z/+X apron onto the wooden bridge
  addStoneStrip(25.1, pondCz, 2.6, 3.0, stoneMat, GROUND_Y + 0.018);
  addStoneStrip(36.9, pondCz, 2.8, 3.0, stoneMat, GROUND_Y + 0.018);
  addStoneStrip(37.6, pondCz + 4.5, 2.2, 9.0, stoneMat, GROUND_Y + 0.014);

  const pondShape = new THREE.Shape();
  const pondSegs = 36;
  for (let i = 0; i <= pondSegs; i++) {
    const a = (i / pondSegs) * Math.PI * 2;
    const wobble = 1 + 0.08 * Math.sin(a * 3 + 0.4) + 0.05 * Math.cos(a * 5);
    const px = Math.cos(a) * pondRx * wobble;
    const py = Math.sin(a) * pondRz * wobble;
    if (i === 0) pondShape.moveTo(px, py);
    else pondShape.lineTo(px, py);
  }

  const pondBedMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1D3B40, roughness: 0.95 }));
  const pondBed = new THREE.Mesh(trackGeo(new THREE.ShapeGeometry(pondShape)), pondBedMat);
  pondBed.rotation.x = -Math.PI / 2;
  pondBed.position.set(pondCx, GROUND_Y - 0.14, pondCz);
  pondBed.receiveShadow = true;
  group.add(pondBed);

  const waterNormTex = trackTex(pbr.fabric.normalMap.clone());
  waterNormTex.repeat.set(4, 5);
  waterNormTex.wrapS = waterNormTex.wrapT = THREE.RepeatWrapping;
  waterNormTex.colorSpace = THREE.NoColorSpace;
  waterNormTex.needsUpdate = true;

  const waterMat = trackMat(new THREE.MeshPhysicalMaterial({
    color: 0x267C92,
    roughness: 0.12,
    metalness: 0.05,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    normalMap: waterNormTex,
    normalScale: new THREE.Vector2(0.25, 0.25),
    transparent: true,
    opacity: 0.78,
    envMapIntensity: 0.8,
  }));
  const waterMesh = new THREE.Mesh(trackGeo(new THREE.ShapeGeometry(pondShape)), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.set(pondCx, GROUND_Y + 0.01, pondCz);
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // Stone boulders & pebbles around pond shoreline
  const rockGeo = trackGeo(new THREE.DodecahedronGeometry(0.55, 1));
  const rockMat = trackMat(new THREE.MeshStandardMaterial({
    map: pbr.stoneDark.map,
    roughness: 0.9,
    color: 0x9C9286,
  }));
  const rng = mulberry32(2026);
  const shoreCount = 28;
  const shoreRocks = new THREE.InstancedMesh(rockGeo, rockMat, shoreCount);
  shoreRocks.castShadow = true;
  shoreRocks.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < shoreCount; i++) {
    const a = (i / shoreCount) * Math.PI * 2;
    const wobble = 1 + 0.08 * Math.sin(a * 3 + 0.4) + 0.05 * Math.cos(a * 5);
    const rx = pondCx + Math.cos(a) * (pondRx * wobble + 0.15);
    const rz = pondCz + Math.sin(a) * (pondRz * wobble + 0.15);
    // Keep bridge abutment openings clear
    if (Math.abs(rz - pondCz) < 1.5 && (rx < pondCx - 3.6 || rx > pondCx + 3.6)) {
      dummy.scale.set(0, 0, 0);
    } else {
      dummy.position.set(rx, GROUND_Y + 0.05, rz);
      dummy.rotation.set(rng() * 0.5, rng() * Math.PI * 2, rng() * 0.5);
      dummy.scale.set(0.75 + rng() * 0.85, 0.45 + rng() * 0.4, 0.75 + rng() * 0.85);
    }
    dummy.updateMatrix();
    shoreRocks.setMatrixAt(i, dummy.matrix);
  }
  group.add(shoreRocks);

  // Lily pads & lotus blooms
  const lilyMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3D7A44, roughness: 0.7 }));
  const lotusMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xF29BB2, emissive: 0x6A263C, emissiveIntensity: 0.15, roughness: 0.5 }));
  const lilyGeo = trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 0.025, 14, 1, false, 0.25, Math.PI * 1.85));
  const lotusGeo = trackGeo(new THREE.DodecahedronGeometry(0.14, 0));
  const lilySpots: Array<[number, number, number, boolean]> = [
    [pondCx - 1.8, pondCz - 3.2, 0.95, true],
    [pondCx - 1.1, pondCz - 3.8, 0.72, false],
    [pondCx + 1.6, pondCz - 4.1, 1.05, true],
    [pondCx + 2.2, pondCz - 3.1, 0.80, false],
    [pondCx - 2.1, pondCz + 3.3, 1.0, true],
    [pondCx - 1.3, pondCz + 4.1, 0.75, false],
    [pondCx + 1.7, pondCz + 3.4, 0.92, true],
    [pondCx + 0.8, pondCz + 4.3, 0.68, false],
  ];
  lilySpots.forEach(([lx, lz, ls, hasFlower]) => {
    const pad = new THREE.Mesh(lilyGeo, lilyMat);
    pad.position.set(lx, GROUND_Y + 0.025, lz);
    pad.rotation.y = rng() * Math.PI * 2;
    pad.scale.setScalar(ls);
    pad.receiveShadow = true;
    group.add(pad);
    if (hasFlower) {
      const flower = new THREE.Mesh(lotusGeo, lotusMat);
      flower.position.set(lx, GROUND_Y + 0.09, lz);
      group.add(flower);
    }
  });

  // Swimming Koi Fish below translucent water
  const koiColors = [0xF97316, 0xFB923C, 0xF8FAFC];
  const koiGeo = trackGeo(new THREE.ConeGeometry(0.11, 0.45, 6));
  koiGeo.rotateX(Math.PI / 2);
  const koiActors: Array<{ mesh: THREE.Mesh; cx: number; cz: number; rx: number; rz: number; speed: number; phase: number }> = [];
  koiColors.forEach((col, i) => {
    const koiMat = trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.4 }));
    const koi = new THREE.Mesh(koiGeo, koiMat);
    koi.position.set(pondCx, GROUND_Y - 0.06, pondCz);
    group.add(koi);
    koiActors.push({
      mesh: koi,
      cx: pondCx + (i - 1) * 0.9,
      cz: pondCz + (i === 1 ? 2.4 : -2.6),
      rx: 1.4 + i * 0.4,
      rz: 1.8 + i * 0.35,
      speed: 0.45 + i * 0.14,
      phase: i * 2.1,
    });
  });

  // ── Arched Wooden Bridge spanning across the Koi Pond ──
  const bridgeWoodMat = trackMat(new THREE.MeshStandardMaterial({
    map: cloneTiledTex(pbr.oak.map, 1, 1, true),
    normalMap: cloneTiledTex(pbr.oak.normalMap, 1, 1, false),
    roughness: 0.72,
    color: 0xC68C58,
  }));
  const bridgeBeamMat = trackMat(new THREE.MeshStandardMaterial({
    map: pbr.walnut.map,
    roughness: 0.75,
    color: 0x7A4F32,
  }));
  const bridgeGroup = new THREE.Group();
  bridgeGroup.position.set(pondCx, GROUND_Y, pondCz);
  const bridgeSpan = 10.6;
  const bridgeWidth = 2.3;
  const plankCount = 17;
  const plankGeo = trackGeo(new THREE.BoxGeometry(0.52, 0.09, bridgeWidth));
  const archY = (u: number) => 0.14 + Math.cos(u * Math.PI * 0.5) * 0.68; // parabolic arch peaking at +0.82m

  for (let i = 0; i < plankCount; i++) {
    const u = (i / (plankCount - 1)) * 2 - 1; // -1..+1
    const px = u * (bridgeSpan * 0.5);
    const py = archY(u);
    const slope = -Math.sin(u * Math.PI * 0.5) * 0.21;
    const plank = new THREE.Mesh(plankGeo, bridgeWoodMat);
    plank.position.set(px, py, 0);
    plank.rotation.z = slope;
    plank.castShadow = true;
    plank.receiveShadow = true;
    bridgeGroup.add(plank);
  }

  // Bridge posts & curved side handrails
  const postGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.92, 0.14));
  const railGeo = trackGeo(new THREE.BoxGeometry(bridgeSpan / 4, 0.08, 0.10));
  for (const side of [-1, 1]) {
    const zPos = side * (bridgeWidth * 0.5 - 0.1);
    for (let pIdx = 0; pIdx <= 4; pIdx++) {
      const u = (pIdx / 4) * 2 - 1;
      const px = u * (bridgeSpan * 0.48);
      const py = archY(u);
      const post = new THREE.Mesh(postGeo, bridgeBeamMat);
      post.position.set(px, py + 0.42, zPos);
      post.castShadow = true;
      bridgeGroup.add(post);
      if (pIdx < 4) {
        const uNext = ((pIdx + 1) / 4) * 2 - 1;
        const xNext = uNext * (bridgeSpan * 0.48);
        const yNext = archY(uNext);
        const rail = new THREE.Mesh(railGeo, bridgeBeamMat);
        rail.position.set((px + xNext) * 0.5, (py + yNext) * 0.5 + 0.82, zPos);
        rail.rotation.z = Math.atan2(yNext - py, xNext - px);
        rail.castShadow = true;
        bridgeGroup.add(rail);
      }
    }
  }
  // Stone abutments anchoring bridge ends cleanly into ground
  const abutGeo = trackGeo(new THREE.BoxGeometry(0.95, 0.32, bridgeWidth + 0.4));
  [-bridgeSpan * 0.5 - 0.15, bridgeSpan * 0.5 + 0.15].forEach(ax => {
    const abut = new THREE.Mesh(abutGeo, curbMat);
    abut.position.set(ax, 0.06, 0);
    abut.castShadow = true;
    abut.receiveShadow = true;
    bridgeGroup.add(abut);
  });
  group.add(bridgeGroup);

  // ── 4. West Info Kiosk, Raised Flowerbeds, Park Benches & Path Lamps ──
  const kiosk = new THREE.Group();
  kiosk.position.set(-31.2, GROUND_Y, -2.5);
  const kBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.6, 0.14, 2.6)), curbMat);
  kBase.position.y = 0.07; kBase.receiveShadow = true; kiosk.add(kBase);
  const kDesk = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.8, 0.95, 0.85)), bridgeBeamMat);
  kDesk.position.set(0, 0.55, 0.25); kDesk.castShadow = true; kiosk.add(kDesk);
  const kPostGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.09, 2.4, 8));
  [[-1.05, -1.05], [1.05, -1.05], [-1.05, 1.05], [1.05, 1.05]].forEach(([kx, kz]) => {
    const kp = new THREE.Mesh(kPostGeo, bridgeBeamMat);
    kp.position.set(kx, 1.25, kz); kp.castShadow = true; kiosk.add(kp);
  });
  const kRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(2.2, 1.15, 4)), trackMat(new THREE.MeshStandardMaterial({ color: 0x8F4934, roughness: 0.78 })));
  kRoof.position.y = 2.95; kRoof.rotation.y = Math.PI / 4; kRoof.castShadow = true; kiosk.add(kRoof);
  group.add(kiosk);

  // Raised brick/stone flowerbeds flanking Reception approach
  const bedStoneMat = trackMat(new THREE.MeshStandardMaterial({ map: pbr.sandstone.map, color: 0xB8936E, roughness: 0.85 }));
  const flowerColors = [0xF97316, 0xFACC15, 0xE879F9, 0xFB7185];
  const flowerMats = flowerColors.map(c => trackMat(new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 })));
  const bloomGeo = trackGeo(new THREE.DodecahedronGeometry(0.18, 0));
  const bedLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3D6D3A, roughness: 0.88 }));

  [[-4.2], [4.2]].forEach(([fz]) => {
    const bx = 26.8;
    const wall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.4, 0.42, 1.5)), bedStoneMat);
    wall.position.set(bx, GROUND_Y + 0.21, fz);
    wall.castShadow = true; wall.receiveShadow = true;
    group.add(wall);
    const bush = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.0, 0.26, 1.15)), bedLeafMat);
    bush.position.set(bx, GROUND_Y + 0.45, fz);
    bush.castShadow = true;
    group.add(bush);
    for (let f = 0; f < 9; f++) {
      const fl = new THREE.Mesh(bloomGeo, flowerMats[f % flowerMats.length]);
      fl.position.set(bx - 1.6 + f * 0.4, GROUND_Y + 0.62, fz + ((f % 2) - 0.5) * 0.42);
      group.add(fl);
    }
  });

  // Park benches along paths & pond overlook
  const benchSeatGeo = trackGeo(new THREE.BoxGeometry(2.1, 0.08, 0.55));
  const benchBackGeo = trackGeo(new THREE.BoxGeometry(2.1, 0.45, 0.07));
  const benchLegGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.42, 0.5));
  const metalPostMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2E2620, roughness: 0.55, metalness: 0.55 }));
  [
    [32.5, 4.2, Math.PI * 0.5],
    [32.5, -21.5, 0],
    [12.0, 20.0, Math.PI],
    [-12.0, 20.0, Math.PI],
  ].forEach(([bx, bz, brot]) => {
    const b = new THREE.Group();
    b.position.set(bx, GROUND_Y, bz);
    b.rotation.y = brot;
    const seat = new THREE.Mesh(benchSeatGeo, bridgeWoodMat); seat.position.y = 0.44; seat.castShadow = true; b.add(seat);
    const back = new THREE.Mesh(benchBackGeo, bridgeWoodMat); back.position.set(0, 0.72, -0.24); back.castShadow = true; b.add(back);
    [-0.85, 0.85].forEach(lx => {
      const leg = new THREE.Mesh(benchLegGeo, metalPostMat); leg.position.set(lx, 0.21, 0); b.add(leg);
    });
    group.add(b);
  });

  // Emissive outdoor path lamps (no PointLight shadow cost)
  const lampPostGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.08, 1.35, 8));
  const lampBulbGeo = trackGeo(new THREE.SphereGeometry(0.14, 10, 10));
  const lampCapGeo = trackGeo(new THREE.ConeGeometry(0.24, 0.14, 8));
  const lampGlowMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFF7E2, emissive: 0xFFD288, emissiveIntensity: 1.9, roughness: 0.35,
  }));
  const lampCoords: Array<[number, number]> = [
    [29.5, -2.65], [29.5, 2.65],
    [35.5, -2.65], [35.5, 2.65],
    [41.5, -2.65], [41.5, 2.65],
    [47.5, -2.65], [47.5, 2.65],
    [24.8, -10.5], [24.8, -14.8],
    [36.5, -10.5], [36.5, -14.8],
    [-26.5, -4.5], [-26.5, 0.0],
  ];
  lampCoords.forEach(([lx, lz]) => {
    const post = new THREE.Mesh(lampPostGeo, metalPostMat);
    post.position.set(lx, GROUND_Y + 0.675, lz);
    post.castShadow = true;
    group.add(post);
    const bulb = new THREE.Mesh(lampBulbGeo, lampGlowMat);
    bulb.position.set(lx, GROUND_Y + 1.42, lz);
    group.add(bulb);
    const cap = new THREE.Mesh(lampCapGeo, metalPostMat);
    cap.position.set(lx, GROUND_Y + 1.56, lz);
    group.add(cap);
  });

  // ── 5. Dense Multi-Species Instanced 3D Forest (Oaks, Pines, Weeping Willows, Shrubs) ──
  const barkMat = trackMat(new THREE.MeshStandardMaterial({
    map: pbr.walnut.map,
    normalMap: pbr.walnut.normalMap,
    color: 0x8F6A4A,
    roughness: 0.94,
  }));
  const leafMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFFFFF, // multiplied by instanceColor
    map: pbr.foliage.map,
    roughnessMap: pbr.foliage.roughnessMap,
    roughness: 0.88,
    envMapIntensity: 0.25,
  }));

  const isPathOrBuildingClear = (x: number, z: number, pad = 1.4): boolean => {
    // Keep building + stone perimeter apron clear
    if (Math.abs(x) < halfBX + apronW + pad && Math.abs(z) < halfBZ + apronW + pad) return false;
    // Keep Reception grand approach plaza clear
    if (x > halfBX + apronW - 1 && x < 62 && Math.abs(z) < 4.5 + pad) return false;
    // Keep pond & bridge span clear
    const pNorm = Math.hypot((x - pondCx) / (pondRx + pad + 1.0), (z - pondCz) / (pondRz + pad + 0.8));
    if (pNorm < 1.0) return false;
    if (x > 23.0 && x < 39.0 && Math.abs(z - pondCz) < 2.8) return false;
    // Keep West Info Kiosk & trail clear
    if (x < -24.5 && x > -34.8 && z > -5.5 && z < 0.8) return false;
    return true;
  };

  interface TreeSpot { x: number; z: number; s: number; rot: number; kind: 'oak' | 'pine' | 'willow' }
  const spots: TreeSpot[] = [];
  const tooCloseToOther = (x: number, z: number, minGap: number) =>
    spots.some(sp => Math.hypot(sp.x - x, sp.z - z) < minGap);

  // Curated inner perimeter groves (frames all 4 sides cleanly like 2D forest)
  const curatedSeeds: Array<[number, number, 'oak' | 'pine' | 'willow', number]> = [
    // North / Rear (-X) dense layered woodland framing rear skyline
    [-28.5, -18.5, 'oak', 1.35], [-33.5, -13.0, 'pine', 1.45], [-29.2, -9.2, 'oak', 1.15],
    [-35.0, -7.2, 'oak', 1.30], [-30.0, 4.5, 'pine', 1.35], [-34.5, 9.8, 'oak', 1.40],
    [-29.2, 14.8, 'oak', 1.20], [-33.8, 19.8, 'pine', 1.50],
    [-38.5, -19.5, 'pine', 1.55], [-41.0, -10.5, 'oak', 1.48], [-39.0, 1.5, 'oak', 1.42],
    [-42.5, 13.0, 'pine', 1.62], [-37.5, 24.5, 'oak', 1.52], [-44.5, -2.5, 'pine', 1.58],
    [-46.0, 19.5, 'willow', 1.35], [-45.5, -16.5, 'oak', 1.45], [-30.5, 22.8, 'oak', 1.32],
    [-26.8, -22.5, 'oak', 1.25], [-26.2, 20.5, 'pine', 1.38], [-36.2, 14.2, 'pine', 1.46],
    // +Z side grove (near Home Workspace / Agent Space / Knowledge Hub)
    [-21.5, 23.5, 'oak', 1.35], [-14.2, 24.8, 'pine', 1.40], [-7.5, 23.4, 'oak', 1.10],
    [0.5, 24.5, 'oak', 1.32], [7.8, 23.2, 'pine', 1.25], [15.4, 24.2, 'oak', 1.38],
    [22.5, 23.0, 'oak', 1.15], [27.8, 19.5, 'willow', 1.25],
    // -Z side grove (near Showcase / Office Floor / AI Club)
    [-21.0, -23.5, 'pine', 1.45], [-13.5, -24.2, 'oak', 1.35], [-6.2, -23.2, 'oak', 1.15],
    [1.2, -24.6, 'pine', 1.45], [8.5, -23.4, 'oak', 1.30], [16.2, -23.8, 'oak', 1.25],
    [23.2, -23.2, 'pine', 1.40],
    // Pondside weeping willows & east lakeside woods
    [26.2, -21.2, 'willow', 1.30], [36.8, -21.0, 'willow', 1.38],
    [39.2, -16.2, 'oak', 1.30], [38.8, -7.8, 'willow', 1.28],
    [35.8, 7.8, 'oak', 1.22], [29.8, 12.2, 'pine', 1.32],
    [38.5, 13.5, 'oak', 1.42], [26.8, -6.4, 'willow', 1.15],
  ];
  for (const [cx, cz, kind, scale] of curatedSeeds) {
    if (isPathOrBuildingClear(cx, cz, 0.4)) {
      spots.push({ x: cx, z: cz, s: scale, rot: rng() * Math.PI * 2, kind });
    }
  }

  // Fill outer woodland ring deterministically up to ~115 total trees
  let guard = 0;
  while (spots.length < 116 && guard++ < 1400) {
    const angle = rng() * Math.PI * 2;
    const rad = 28 + rng() * 54;
    const x = Math.cos(angle) * rad * 1.12;
    const z = Math.sin(angle) * rad * 0.92;
    if (!isPathOrBuildingClear(x, z, 1.5)) continue;
    if (tooCloseToOther(x, z, 4.1)) continue;
    const roll = rng();
    const kind: 'oak' | 'pine' | 'willow' = roll < 0.54 ? 'oak' : roll < 0.88 ? 'pine' : 'willow';
    spots.push({ x, z, s: 0.9 + rng() * 0.95, rot: rng() * Math.PI * 2, kind });
  }

  const oakSpots = spots.filter(s => s.kind === 'oak');
  const pineSpots = spots.filter(s => s.kind === 'pine');
  const willowSpots = spots.filter(s => s.kind === 'willow');

  // Broadleaf Oak InstancedMeshes (trunk + 3 organic canopy lobes)
  if (oakSpots.length > 0) {
    const trunkG = trackGeo(new THREE.CylinderGeometry(0.18, 0.30, 2.2, 7));
    const lobeG = trackGeo(new THREE.DodecahedronGeometry(1.35, 1));
    const trunks = new THREE.InstancedMesh(trunkG, barkMat, oakSpots.length);
    const c1 = new THREE.InstancedMesh(lobeG, leafMat, oakSpots.length);
    const c2 = new THREE.InstancedMesh(lobeG, leafMat, oakSpots.length);
    const c3 = new THREE.InstancedMesh(lobeG, leafMat, oakSpots.length);
    [trunks, c1, c2, c3].forEach(im => { im.castShadow = true; im.receiveShadow = true; group.add(im); });

    const oakTints = [0x4D7D3A, 0x5E9144, 0x3D6931, 0x709C48, 0x45733A].map(c => new THREE.Color(c));
    const mat4 = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);

    oakSpots.forEach((sp, i) => {
      const s = sp.s;
      quat.setFromAxisAngle(up, sp.rot);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 1.1 * s, sp.z), quat, new THREE.Vector3(s, s, s));
      trunks.setMatrixAt(i, mat4);

      const dx = Math.cos(sp.rot) * 0.72 * s;
      const dz = Math.sin(sp.rot) * 0.72 * s;
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 2.85 * s, sp.z), quat, new THREE.Vector3(s * 1.12, s * 0.92, s * 1.12));
      c1.setMatrixAt(i, mat4);
      mat4.compose(new THREE.Vector3(sp.x + dx, GROUND_Y + 2.45 * s, sp.z + dz), quat, new THREE.Vector3(s * 0.85, s * 0.78, s * 0.85));
      c2.setMatrixAt(i, mat4);
      mat4.compose(new THREE.Vector3(sp.x - dx * 0.8, GROUND_Y + 2.55 * s, sp.z - dz * 0.8), quat, new THREE.Vector3(s * 0.80, s * 0.76, s * 0.80));
      c3.setMatrixAt(i, mat4);

      c1.setColorAt(i, oakTints[i % oakTints.length]);
      c2.setColorAt(i, oakTints[(i + 1) % oakTints.length]);
      c3.setColorAt(i, oakTints[(i + 2) % oakTints.length]);
    });
  }

  // Stylized Pine / Conifer InstancedMeshes (trunk + 3 tiered boughs)
  if (pineSpots.length > 0) {
    const trunkG = trackGeo(new THREE.CylinderGeometry(0.14, 0.25, 2.0, 6));
    const tier1G = trackGeo(new THREE.ConeGeometry(1.45, 2.3, 8));
    const tier2G = trackGeo(new THREE.ConeGeometry(1.12, 2.0, 8));
    const tier3G = trackGeo(new THREE.ConeGeometry(0.75, 1.7, 8));
    const trunks = new THREE.InstancedMesh(trunkG, barkMat, pineSpots.length);
    const t1 = new THREE.InstancedMesh(tier1G, leafMat, pineSpots.length);
    const t2 = new THREE.InstancedMesh(tier2G, leafMat, pineSpots.length);
    const t3 = new THREE.InstancedMesh(tier3G, leafMat, pineSpots.length);
    [trunks, t1, t2, t3].forEach(im => { im.castShadow = true; im.receiveShadow = true; group.add(im); });

    const pineTints = [0x2F5936, 0x3A683F, 0x264D2E, 0x457343].map(c => new THREE.Color(c));
    const mat4 = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);

    pineSpots.forEach((sp, i) => {
      const s = sp.s;
      quat.setFromAxisAngle(up, sp.rot);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 1.0 * s, sp.z), quat, new THREE.Vector3(s, s, s));
      trunks.setMatrixAt(i, mat4);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 2.3 * s, sp.z), quat, new THREE.Vector3(s, s, s));
      t1.setMatrixAt(i, mat4);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 3.45 * s, sp.z), quat, new THREE.Vector3(s, s, s));
      t2.setMatrixAt(i, mat4);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 4.45 * s, sp.z), quat, new THREE.Vector3(s, s, s));
      t3.setMatrixAt(i, mat4);

      const baseCol = pineTints[i % pineTints.length];
      t1.setColorAt(i, baseCol);
      t2.setColorAt(i, pineTints[(i + 1) % pineTints.length]);
      t3.setColorAt(i, pineTints[(i + 2) % pineTints.length]);
    });
  }

  // Weeping Willow InstancedMeshes (broad trunk + drooping canopy dome + drapes)
  if (willowSpots.length > 0) {
    const trunkG = trackGeo(new THREE.CylinderGeometry(0.22, 0.36, 2.3, 7));
    const crownG = trackGeo(new THREE.DodecahedronGeometry(1.55, 1));
    const drapeG = trackGeo(new THREE.CylinderGeometry(1.42, 1.65, 1.8, 9, 1, true));
    const trunks = new THREE.InstancedMesh(trunkG, barkMat, willowSpots.length);
    const crowns = new THREE.InstancedMesh(crownG, leafMat, willowSpots.length);
    const drapes = new THREE.InstancedMesh(drapeG, leafMat, willowSpots.length);
    [trunks, crowns, drapes].forEach(im => { im.castShadow = true; im.receiveShadow = true; group.add(im); });

    const willowTints = [0x6A9A48, 0x7BA953, 0x5B893E].map(c => new THREE.Color(c));
    const mat4 = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);

    willowSpots.forEach((sp, i) => {
      const s = sp.s;
      quat.setFromAxisAngle(up, sp.rot);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 1.15 * s, sp.z), quat, new THREE.Vector3(s, s, s));
      trunks.setMatrixAt(i, mat4);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 3.05 * s, sp.z), quat, new THREE.Vector3(s * 1.15, s * 0.85, s * 1.15));
      crowns.setMatrixAt(i, mat4);
      mat4.compose(new THREE.Vector3(sp.x, GROUND_Y + 2.1 * s, sp.z), quat, new THREE.Vector3(s, s, s));
      drapes.setMatrixAt(i, mat4);
      crowns.setColorAt(i, willowTints[i % willowTints.length]);
      drapes.setColorAt(i, willowTints[(i + 1) % willowTints.length]);
    });
  }

  // Garden Shrubs & Hedges along building apron, pond shoreline, and paths
  const shrubGeo = trackGeo(new THREE.DodecahedronGeometry(0.58, 1));
  const shrubPositions: Array<[number, number, number]> = [];
  for (let i = 0; i < 48; i++) {
    const sx = (rng() - 0.5) * 76;
    const sz = (rng() - 0.5) * 58;
    // Keep shrubs close to paths/edges without blocking entrances or paths
    if (!isPathOrBuildingClear(sx, sz, 0.35)) continue;
    shrubPositions.push([sx, sz, 0.65 + rng() * 0.65]);
  }
  if (shrubPositions.length > 0) {
    const shrubs = new THREE.InstancedMesh(shrubGeo, leafMat, shrubPositions.length);
    shrubs.castShadow = true; shrubs.receiveShadow = true;
    const shrubColors = [0x477738, 0x5B8C45, 0x3D6832].map(c => new THREE.Color(c));
    const mat4 = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    shrubPositions.forEach(([sx, sz, ss], i) => {
      quat.setFromAxisAngle(up, rng() * Math.PI * 2);
      mat4.compose(new THREE.Vector3(sx, GROUND_Y + 0.32 * ss, sz), quat, new THREE.Vector3(ss * 1.25, ss * 0.82, ss * 1.15));
      shrubs.setMatrixAt(i, mat4);
      shrubs.setColorAt(i, shrubColors[i % shrubColors.length]);
    });
    group.add(shrubs);
  }

  // ── 6. Contact shadow grounding the building onto the stone apron ──
  const shadowTex = trackTex(canvasTexture(256, 256, ctx => {
    const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 126);
    g.addColorStop(0, 'rgba(20, 14, 8, 0.36)');
    g.addColorStop(0.65, 'rgba(20, 14, 8, 0.14)');
    g.addColorStop(1, 'rgba(20, 14, 8, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }));
  const contactMat = trackMat(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  const contact = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(bSize.x + 10, bSize.z + 10)), contactMat);
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = GROUND_Y + 0.045;
  contact.renderOrder = 1;
  group.add(contact);

  return {
    update(t: number) {
      waterNormTex.offset.x = t * 0.025;
      waterNormTex.offset.y = Math.sin(t * 0.35) * 0.03;
      for (const koi of koiActors) {
        const ang = t * koi.speed + koi.phase;
        const nx = koi.cx + Math.cos(ang) * koi.rx;
        const nz = koi.cz + Math.sin(ang) * koi.rz;
        const dx = -Math.sin(ang) * koi.rx * koi.speed;
        const dz = Math.cos(ang) * koi.rz * koi.speed;
        koi.mesh.position.set(nx, GROUND_Y - 0.055, nz);
        koi.mesh.rotation.y = Math.atan2(dx, dz);
      }
    },
    dispose() {
      scene.remove(group);
      localGeos.forEach(g => g.dispose());
      localMaterials.forEach(m => m.dispose());
      localTextures.forEach(t => t.dispose());
    },
  };
}
