import * as THREE from 'three';
import { DAYTIME_ENVIRONMENT_PRESET, type DynamicEnvironmentState, type EnvironmentPresetConfig } from './EnvironmentConfig';
import { QUALITY_TIER_CONFIGS, type QualityTier } from '../../simulation/qualitySettings';
import { getPBRTextures } from './PBRTextures';
import { getAtelierWarmMaterials } from './MaterialTheme';
import { mergeStaticGroupByMaterial } from '../engine/StaticBatcher';

export interface CampusEnvironmentMetrics {
  qualityTier: QualityTier;
  treeCount: number;
  grassTuftCount: number;
  boulderCount: number;
  outdoorLampCount: number;
  pondActive: boolean;
}

export interface CampusEnvironment {
  update(t: number, dt?: number): void;
  updateAtmosphere(env: DynamicEnvironmentState): void;
  setQualityTier(tier: QualityTier): void;
  getMetrics(): CampusEnvironmentMetrics;
  dispose(): void;
}

/** Legacy sky fallback helper retained for API compatibility (dynamic Sky lives in AtmosphericSky.ts). */
export function setupSky(scene: THREE.Scene, preset: EnvironmentPresetConfig = DAYTIME_ENVIRONMENT_PRESET): void {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, preset.skyZenith);
  g.addColorStop(0.32, preset.skyUpper);
  g.addColorStop(0.7, preset.skyHorizon);
  g.addColorStop(1.0, preset.skyGround);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 256);
  const sky = new THREE.CanvasTexture(c);
  sky.colorSpace = THREE.SRGBColorSpace;
  scene.background = sky;
}

function makeSeededRng(seedStart: number) {
  let s = seedStart | 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function displaceIrregularRock(geo: THREE.BufferGeometry, seed: number, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n =
      Math.sin(v.x * 3.1 + seed) * 0.16 +
      Math.cos(v.y * 4.2 + seed * 1.7) * 0.14 +
      Math.sin(v.z * 3.7 - seed * 0.9) * 0.15;
    const f = 1 + n;
    v.set(v.x * f * sx, v.y * f * sy, v.z * f * sz);
    if (v.y < -0.15 * sy) v.y *= 0.65; // sit solidly on soil/shore
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function displaceCanopyCluster(geo: THREE.BufferGeometry, seed: number): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const fold =
      Math.sin(v.x * 4.5 + seed) * 0.13 +
      Math.cos(v.y * 5.0 - seed * 0.7) * 0.11 +
      Math.sin(v.z * 4.1 + seed * 1.3) * 0.12;
    v.multiplyScalar(1 + fold);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Full outdoor Atelier Campus landscape & botanical world:
 *  - Undulating multi-zone terrain meadow with subtle vertex color variation
 *  - Layered stone courtyard, East Reception plaza & stepped Pond path
 *  - Instanced swaying grass tuft clusters
 *  - Multi-silhouette botanical trees (layered broadleaf oaks, tiered alpine pines, pondside willows)
 *  - Faceted irregular granite boulders & stone shoreline outcrops
 *  - Reflective animated Koi Pond with lily pads, blossoms & arched timber bridge
 *  - Dusk/night reactive pathway bollards & entrance/pond accent lights
 */
export function setupCampus(
  scene: THREE.Scene,
  building: THREE.Object3D,
  initialQuality: QualityTier = 'balanced',
): CampusEnvironment {
  const localTextures: THREE.Texture[] = [];
  const localMaterials: THREE.Material[] = [];
  const localGeos: THREE.BufferGeometry[] = [];
  const group = new THREE.Group();
  group.name = 'OutdoorCampusEnvironment';

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    localGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    localMaterials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    localTextures.push(t);
    return t;
  };

  const pbr = getPBRTextures();
  const warmMats = getAtelierWarmMaterials();
  const box = new THREE.Box3().setFromObject(building);
  const bSize = box.getSize(new THREE.Vector3());
  const GROUND_Y = 0.0; // Exterior campus ground level at GLB base (interior floor slab sits cleanly inside plinth)
  const rng = makeSeededRng(42077);
  let activeTier: QualityTier = initialQuality;

  // ── 1. Undulating Multi-Zone Meadow Ground (flat building/plaza pad, soft hills beyond 40m) ──
  const terrainGeo = trackGeo(new THREE.PlaneGeometry(310, 310, 48, 48));
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.attributes.position;
  const tColors = new Float32Array(tPos.count * 3);
  const col = new THREE.Color();

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);

    // Compute radial distance outside flat campus pad
    const padX = Math.max(0, Math.abs(x - 1.5) - 39);
    const padZ = Math.max(0, Math.abs(z) - 27);
    const padDist = Math.hypot(padX, padZ);
    const hillMask = THREE.MathUtils.smoothstep(padDist, 2, 46);

    const wave1 = Math.sin(x * 0.042 + 0.5) * Math.cos(z * 0.038 - 0.3) * 3.4;
    const wave2 = Math.sin((x + z) * 0.085) * 1.15;
    const ridge = Math.max(0, Math.sin(x * 0.024 - z * 0.022 + 1.2)) * 2.8;
    const elevation = hillMask * Math.max(0, wave1 + wave2 + ridge + 1.4);

    // Subtle depression under East Koi Pond (31, -12.8) so shoreline transitions organically
    const pondD = Math.hypot((x - 31) / 6.8, (z + 12.8) / 8.2);
    const pondDip = pondD < 1.15 ? -0.35 * (1 - THREE.MathUtils.smoothstep(pondD, 0.4, 1.15)) : 0;

    tPos.setY(i, GROUND_Y + elevation + pondDip);

    // Meadow color mottling: lush sunlit green patches, deep mossy tones under outer hills
    const nPatch = Math.sin(x * 0.14 + z * 0.11) * 0.5 + Math.cos(x * 0.27 - z * 0.21) * 0.5;
    if (hillMask > 0.45) {
      col.setRGB(0.56 - nPatch * 0.06, 0.72 + nPatch * 0.08, 0.44 - nPatch * 0.04);
    } else {
      col.setRGB(0.68 + nPatch * 0.08, 0.80 + nPatch * 0.06, 0.54 + nPatch * 0.05);
    }
    tColors[i * 3] = col.r;
    tColors[i * 3 + 1] = col.g;
    tColors[i * 3 + 2] = col.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(tColors, 3));
  terrainGeo.computeVertexNormals();

  const groundMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    vertexColors: true,
    map: pbr.grass.map,
    normalMap: pbr.grass.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: pbr.grass.roughnessMap,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.22,
  }));
  const ground = new THREE.Mesh(terrainGeo, groundMat);
  ground.name = 'SculptedMeadowTerrain';
  ground.receiveShadow = true;
  group.add(ground);

  // Soft perimeter forest treeline backdrop ring framing the far horizon cleanly
  const horizonRidgeMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x3D5B34,
    roughness: 0.96,
    metalness: 0,
    envMapIntensity: 0.18,
  }));
  const horizonGeo = trackGeo(new THREE.CylinderGeometry(132, 148, 7.5, 48, 1, true));
  const horizonRing = new THREE.Mesh(horizonGeo, horizonRidgeMat);
  horizonRing.position.set(0, GROUND_Y + 2.4, 0);
  horizonRing.material.side = THREE.BackSide;
  horizonRing.receiveShadow = true;
  group.add(horizonRing);

  // ── 2. Stone Courtyard Apron, Reception Promenade, West Path & Soil Beds ──
  const stonePathMat = trackMat(warmMats.stone.clone());
  const soilMat = trackMat(new THREE.MeshStandardMaterial({
    map: pbr.soil.map,
    normalMap: pbr.soil.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: pbr.soil.roughnessMap,
    roughness: 0.95,
    envMapIntensity: 0.2,
  }));
  const graniteMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x8E887E,
    map: pbr.granite.map,
    normalMap: pbr.granite.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: pbr.granite.roughnessMap,
    roughness: 0.86,
    metalness: 0.04,
    flatShading: true,
    envMapIntensity: 0.28,
  }));

  const courtyard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(49.2, 0.06, 37.2)), stonePathMat);
  courtyard.position.set(0, GROUND_Y + 0.015, 0);
  courtyard.receiveShadow = true;
  group.add(courtyard);

  const plaza = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(25.8, 0.06, 5.4)), stonePathMat);
  plaza.position.set(37.5, GROUND_Y + 0.015, 0);
  plaza.receiveShadow = true;
  group.add(plaza);

  // Stepped garden flagstones branching from Entrance Plaza North toward East Koi Pond
  for (let i = 0; i < 6; i++) {
    const stone = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.62, 0.68, 0.1, 7)), graniteMat);
    stone.scale.set(1.15, 1, 0.85);
    stone.rotation.y = rng() * Math.PI;
    stone.position.set(26.5 + i * 1.15, GROUND_Y + 0.07, -4.4 - i * 0.95);
    stone.receiveShadow = true;
    group.add(stone);
  }

  // Timber West Welcome Kiosk & gravel plaza (-31.2, -2.5)
  const kioskPad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.6, 0.14, 5.2)), graniteMat);
  kioskPad.position.set(-31.2, GROUND_Y + 0.07, -2.5);
  kioskPad.receiveShadow = true;
  group.add(kioskPad);

  const kiosk = new THREE.Group();
  const kioskPostGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.09, 2.5, 8));
  [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]].forEach(([kx, kz]) => {
    const post = new THREE.Mesh(kioskPostGeo, warmMats.woodDark);
    post.position.set(kx, 1.25, kz);
    post.castShadow = true;
    kiosk.add(post);
  });
  const counter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.2, 0.95, 0.7)), warmMats.deskTop);
  counter.position.set(0, 0.48, 0.75);
  counter.castShadow = true;
  kiosk.add(counter);
  const kioskRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(1.95, 0.95, 4)), warmMats.woodDark);
  kioskRoof.position.set(0, 2.85, 0);
  kioskRoof.rotation.y = Math.PI / 4;
  kioskRoof.castShadow = true;
  kiosk.add(kioskRoof);
  kiosk.position.set(-31.2, GROUND_Y + 0.12, -2.5);
  group.add(kiosk);

  // Sculpted Raised Soil Flowerbeds flanking Reception Plaza & West Kiosk
  const bedCoords: Array<[number, number, number, number]> = [
    [25.8, -5.6, 4.4, 2.2],
    [30.2, 5.8, 4.4, 2.2],
    [-25.6, -12.6, 3.6, 2.2],
    [-25.6, 12.6, 3.6, 2.2],
    [12.0, -20.2, 6.4, 2.1],
    [-12.0, 20.2, 6.4, 2.1],
  ];
  const flowerCols = [0xE66858, 0xE6BA4C, 0xD792CF, 0xFFF3DE];
  const flowerMats = flowerCols.map((hex) => trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72 })));
  const blossomGeo = trackGeo(new THREE.IcosahedronGeometry(0.14, 0));

  bedCoords.forEach(([bx, bz, bw, bd], bi) => {
    const curb = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(bw + 0.35, 0.28, bd + 0.35)), warmMats.wallDark);
    curb.position.set(bx, GROUND_Y + 0.14, bz);
    curb.castShadow = true;
    curb.receiveShadow = true;
    group.add(curb);

    const dirt = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(bw, 0.32, bd)), soilMat);
    dirt.position.set(bx, GROUND_Y + 0.15, bz);
    dirt.receiveShadow = true;
    group.add(dirt);

    for (let j = 0; j < 7; j++) {
      const fx = bx + (rng() - 0.5) * (bw - 0.5);
      const fz = bz + (rng() - 0.5) * (bd - 0.5);
      const shrub = new THREE.Mesh(
        trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(0.32 + rng() * 0.14, 1), bi * 11 + j)),
        warmMats.plant,
      );
      shrub.scale.set(1.1, 0.72, 1.0);
      shrub.position.set(fx, GROUND_Y + 0.42, fz);
      shrub.castShadow = true;
      group.add(shrub);

      const bloom = new THREE.Mesh(blossomGeo, flowerMats[(j + bi) % flowerMats.length]);
      bloom.position.set(fx + (rng() - 0.5) * 0.2, GROUND_Y + 0.62, fz + (rng() - 0.5) * 0.2);
      group.add(bloom);
    }
  });

  // Campus courtyard teak & cast-iron benches
  const benchData: Array<[number, number, number]> = [
    [25.6, -9.2, Math.PI * 0.75],
    [25.6, 9.2, Math.PI * 0.25],
    [-25.6, -5.2, Math.PI * 0.5],
    [-25.6, 5.2, Math.PI * 0.5],
    [0, -19.8, 0],
    [0, 19.8, Math.PI],
  ];
  const benchSeatGeo = trackGeo(new THREE.BoxGeometry(1.65, 0.1, 0.52));
  const benchBackGeo = trackGeo(new THREE.BoxGeometry(1.65, 0.38, 0.08));
  const benchLegGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.46, 0.48));
  benchData.forEach(([bx, bz, rot]) => {
    const bg = new THREE.Group();
    const s = new THREE.Mesh(benchSeatGeo, warmMats.wood);
    s.position.y = 0.46;
    s.castShadow = true;
    bg.add(s);
    const bk = new THREE.Mesh(benchBackGeo, warmMats.wood);
    bk.position.set(0, 0.72, -0.22);
    bk.castShadow = true;
    bg.add(bk);
    [-0.65, 0.65].forEach((lx) => {
      const leg = new THREE.Mesh(benchLegGeo, warmMats.metal);
      leg.position.set(lx, 0.23, 0);
      bg.add(leg);
    });
    bg.position.set(bx, GROUND_Y + 0.08, bz);
    bg.rotation.y = rot;
    group.add(bg);
  });

  // ── 3. Upgraded East Koi Pond (31, -12.8) — Pebbled Basin, Reflections, Lilies, Bridge ──
  const pondX = 31;
  const pondZ = -12.8;

  const pondBed = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(7.2, 32)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x263B3A, roughness: 0.96, map: pbr.granite.map })),
  );
  pondBed.rotation.x = -Math.PI / 2;
  pondBed.scale.set(0.84, 1.0, 1.15);
  pondBed.position.set(pondX, GROUND_Y - 0.16, pondZ);
  pondBed.receiveShadow = true;
  group.add(pondBed);

  // Procedural animated dual-ripple water normals + physical reflection
  const waterNormCanvas = document.createElement('canvas');
  waterNormCanvas.width = 256;
  waterNormCanvas.height = 256;
  const wCtx = waterNormCanvas.getContext('2d')!;
  const wImg = wCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const p = (y * 256 + x) * 4;
      const nx = Math.sin((x / 256) * Math.PI * 12 + Math.cos((y / 256) * Math.PI * 6)) * 0.26;
      const ny = Math.cos((y / 256) * Math.PI * 10 + Math.sin((x / 256) * Math.PI * 8)) * 0.26;
      wImg.data[p] = Math.round((nx * 0.5 + 0.5) * 255);
      wImg.data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      wImg.data[p + 2] = 240;
      wImg.data[p + 3] = 255;
    }
  }
  wCtx.putImageData(wImg, 0, 0);
  const waterNormTex = trackTex(new THREE.CanvasTexture(waterNormCanvas));
  waterNormTex.wrapS = waterNormTex.wrapT = THREE.RepeatWrapping;
  waterNormTex.repeat.set(3.5, 3.5);

  const waterMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x1E6578,
    roughness: 0.08,
    metalness: 0.26,
    normalMap: waterNormTex,
    normalScale: new THREE.Vector2(0.32, 0.32),
    envMapIntensity: QUALITY_TIER_CONFIGS[activeTier].waterReflection,
    transparent: true,
    opacity: 0.86,
  }));
  const pondWater = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(6.9, 36)), waterMat);
  pondWater.name = 'EastKoiPondWater';
  pondWater.userData.isDynamicCampus = true;
  pondWater.rotation.x = -Math.PI / 2;
  pondWater.scale.set(0.84, 1.0, 1.15);
  pondWater.position.set(pondX, GROUND_Y + 0.04, pondZ);
  pondWater.receiveShadow = true;
  group.add(pondWater);

  // Irregular granite shore boulders & soil banks around pond edge
  let boulderCount = 0;
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2 + (rng() - 0.5) * 0.12;
    const rad = 5.75 + rng() * 0.55;
    const bx = pondX + Math.cos(a) * rad * 0.88;
    const bz = pondZ + Math.sin(a) * rad * 1.14;
    const sx = 0.55 + rng() * 0.55;
    const sy = 0.28 + rng() * 0.34;
    const sz = 0.45 + rng() * 0.48;
    const rockGeo = trackGeo(displaceIrregularRock(new THREE.DodecahedronGeometry(0.65, 1), i * 17, sx, sy, sz));
    const rock = new THREE.Mesh(rockGeo, graniteMat);
    rock.position.set(bx, GROUND_Y + sy * 0.2, bz);
    rock.rotation.y = rng() * Math.PI * 2;
    rock.castShadow = true;
    rock.receiveShadow = true;
    group.add(rock);
    boulderCount++;
  }

  // Scattered scenic perimeter boulder outcrops framing the forest groves & West Kiosk
  const scenicRockClusters: Array<[number, number, number]> = [
    [-28.5, -18.5, 1.2], [-34.5, 9.5, 1.35], [22.0, -23.5, 1.1],
    [39.5, -5.5, 1.4], [38.0, 11.5, 1.25], [-16.0, 24.5, 1.3],
    [14.0, 24.5, 1.15], [-38.0, -14.5, 1.5],
  ];
  scenicRockClusters.forEach(([cx, cz, scale], ci) => {
    for (let k = 0; k < 3; k++) {
      const rx = cx + (rng() - 0.5) * 2.2;
      const rz = cz + (rng() - 0.5) * 2.2;
      const sc = scale * (0.55 + rng() * 0.65);
      const rg = trackGeo(displaceIrregularRock(new THREE.DodecahedronGeometry(0.85, 1), 900 + ci * 13 + k, sc * 1.2, sc * 0.72, sc));
      const mesh = new THREE.Mesh(rg, graniteMat);
      mesh.position.set(rx, GROUND_Y + sc * 0.22, rz);
      mesh.rotation.set(rng() * 0.2, rng() * Math.PI * 2, rng() * 0.2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      boulderCount++;
    }
  });

  // Lily pads, lotus blossoms, arched timber bridge & 4 animated Koi
  const padGeo = trackGeo(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 14, 1, false, 0.2, Math.PI * 1.8));
  const padMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3D7F44, roughness: 0.78 }));
  const lotusMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xF2A2BA, roughness: 0.55 }));
  const lotusGeo = trackGeo(new THREE.ConeGeometry(0.14, 0.18, 7));

  for (let i = 0; i < 12; i++) {
    const lx = pondX + (rng() - 0.5) * 7.4;
    const lz = pondZ + (rng() - 0.5) * 9.8;
    if (Math.hypot((lx - pondX) / 4.2, (lz - pondZ) / 6.0) > 1.0) continue;
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(lx, GROUND_Y + 0.06, lz);
    pad.rotation.y = rng() * Math.PI * 2;
    group.add(pad);
    if (i % 3 === 0) {
      const lotus = new THREE.Mesh(lotusGeo, lotusMat);
      lotus.position.set(lx, GROUND_Y + 0.14, lz);
      lotus.rotation.x = Math.PI;
      group.add(lotus);
    }
  }

  // Timber arched pond bridge across South bay
  const bridgeGroup = new THREE.Group();
  const plankGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.1, 2.3));
  for (let i = -5; i <= 5; i++) {
    const plank = new THREE.Mesh(plankGeo, warmMats.woodDark);
    plank.position.set(i * 0.48, Math.cos((i / 6) * Math.PI * 0.5) * 0.45 + 0.16, 0);
    plank.rotation.z = -Math.sin((i / 6) * Math.PI * 0.5) * 0.18;
    plank.castShadow = true;
    plank.receiveShadow = true;
    bridgeGroup.add(plank);
  }
  const railPostGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.06, 0.95, 6));
  [-2.3, 0, 2.3].forEach((px) => {
    [-1.08, 1.08].forEach((pz) => {
      const post = new THREE.Mesh(railPostGeo, warmMats.woodDark);
      post.position.set(px, 0.62, pz);
      post.castShadow = true;
      bridgeGroup.add(post);
    });
  });
  bridgeGroup.position.set(pondX + 0.3, GROUND_Y + 0.02, pondZ + 4.3);
  bridgeGroup.rotation.y = 0.2;
  group.add(bridgeGroup);

  const koiActors: Array<{ mesh: THREE.Group; phase: number; speed: number; rx: number; rz: number }> = [];
  const koiMatOrange = trackMat(new THREE.MeshStandardMaterial({ color: 0xF5793B, roughness: 0.35 }));
  const koiMatCream = trackMat(new THREE.MeshStandardMaterial({ color: 0xFBE9D7, roughness: 0.35 }));
  const koiBodyGeo = trackGeo(new THREE.CapsuleGeometry(0.09, 0.34, 4, 8));
  koiBodyGeo.rotateZ(Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const kg = new THREE.Group();
    const body = new THREE.Mesh(koiBodyGeo, i % 2 === 0 ? koiMatOrange : koiMatCream);
    const tail = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.09, 0.22, 4)), i % 2 === 0 ? koiMatCream : koiMatOrange);
    tail.rotation.z = -Math.PI / 2;
    tail.position.x = -0.26;
    kg.add(body, tail);
    kg.position.set(pondX, GROUND_Y - 0.03, pondZ);
    kg.userData.isDynamicCampus = true;
    group.add(kg);
    koiActors.push({ mesh: kg, phase: i * 1.65, speed: 0.32 + i * 0.07, rx: 1.8 + i * 0.45, rz: 2.8 + i * 0.5 });
  }

  // ── 4. Dusk/Night Reactive Pathway Bollards & Exterior Accent Lights ──
  const metalPostMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2F2925, roughness: 0.48, metalness: 0.72 }));
  const lampPostGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.08, 1.38, 8));
  const lampBulbGeo = trackGeo(new THREE.SphereGeometry(0.14, 10, 10));
  const lampCapGeo = trackGeo(new THREE.ConeGeometry(0.24, 0.14, 8));
  const lampGlowMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFF5DF,
    emissive: 0xFFCE88,
    emissiveIntensity: 0.2,
    roughness: 0.28,
  }));
  const lampCoords: Array<[number, number]> = [
    [24.2, -3.5], [27.8, 2.8],
    [29.5, -3.5], [29.5, 3.5],
    [-25.4, -8.5], [-25.4, 8.5],
    [-14.5, -18.8], [14.5, -18.8],
    [-14.5, 18.8], [14.5, 18.8],
    [24.2, -16.8], [25.6, 15.5],
    [37.8, -12.0], [-29.0, 0.0],
  ];
  lampCoords.forEach(([lx, lz]) => {
    const post = new THREE.Mesh(lampPostGeo, metalPostMat);
    post.position.set(lx, GROUND_Y + 0.69, lz);
    post.castShadow = true;
    group.add(post);
    const bulb = new THREE.Mesh(lampBulbGeo, lampGlowMat);
    bulb.position.set(lx, GROUND_Y + 1.44, lz);
    group.add(bulb);
    const cap = new THREE.Mesh(lampCapGeo, metalPostMat);
    cap.position.set(lx, GROUND_Y + 1.56, lz);
    group.add(cap);
  });

  // Two pooled outdoor dusk/night accent PointLights (plaza + pond bridge)
  const plazaNightLight = new THREE.PointLight(0xFFCF8A, 0, 16, 1.8);
  plazaNightLight.position.set(27.0, GROUND_Y + 2.8, 0.0);
  plazaNightLight.visible = false;
  const bridgeNightLight = new THREE.PointLight(0xFFCF8A, 0, 15, 1.8);
  bridgeNightLight.position.set(pondX + 0.3, GROUND_Y + 2.6, pondZ + 4.3);
  bridgeNightLight.visible = false;
  group.add(plazaNightLight, bridgeNightLight);

  // ── 5. Multi-Silhouette Botanical Trees & Swaying Grass Tuft Clusters ──
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5A3F2B, roughness: 0.92, map: pbr.walnut.map }));
  const oakLeafMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    roughness: 0.86,
    map: pbr.foliage.map,
    normalMap: pbr.foliage.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    flatShading: true,
    envMapIntensity: 0.24,
  }));
  const pineLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x355C36, roughness: 0.88, flatShading: true, envMapIntensity: 0.22 }));
  const willowLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x678D44, roughness: 0.84, flatShading: true, envMapIntensity: 0.25 }));

  const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.34, 2.7, 7));
  const oakSubCrownGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(1.5, 1), 101));
  const oakSideCrownGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(1.12, 1), 203));
  const pineConeGeo = trackGeo(new THREE.ConeGeometry(1.55, 2.7, 8));
  const willowCrownGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(1.85, 1), 307));
  const shrubGeo = trackGeo(displaceCanopyCluster(new THREE.DodecahedronGeometry(0.68, 1), 409));
  const frondGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.10, 1.75, 5));

  interface TreeSpot { x: number; z: number; scale: number; rot: number; kind: 'oak' | 'pine' | 'willow'; tint: number }
  const treeSpots: TreeSpot[] = [];

  const canPlaceTree = (tx: number, tz: number): boolean => {
    if (Math.abs(tx) < bSize.x / 2 + 3.2 && Math.abs(tz) < bSize.z / 2 + 3.2) return false;
    if (tx > 21.5 && tx < 34.5 && Math.abs(tz) < 11.2) return false; // clear entrance promenade & switchback terrace apron
    if (Math.hypot(tx + 31.2, tz + 2.5) < 4.5) return false;       // clear west kiosk
    if (Math.hypot((tx - pondX) / 7.8, (tz - pondZ) / 9.4) < 1.0) return false; // clear koi pond
    return true;
  };

  // Curated courtyard oaks + pond willows + multi-ring dense perimeter woodland
  const fixedCourtyardTrees: Array<[number, number, 'oak' | 'pine' | 'willow', number]> = [
    [-26.5, -16.8, 'oak', 1.05], [-26.5, 16.5, 'oak', 1.1],
    [-27.5, 0.2, 'pine', 1.0], [-14.0, -21.2, 'oak', 1.0],
    [13.5, -21.5, 'pine', 1.05], [-13.5, 21.2, 'oak', 1.0],
    [13.5, 21.2, 'oak', 1.1], [27.0, -20.5, 'willow', 1.15],
    [36.5, -16.2, 'willow', 1.2], [35.5, -5.0, 'willow', 1.05],
    [27.8, 14.8, 'oak', 1.08], [32.5, 11.2, 'pine', 1.0],
  ];
  const oakTints = [0x6E9A4E, 0x5B8642, 0x7DA856, 0x4F7A3B];
  fixedCourtyardTrees.forEach(([x, z, kind, scale], idx) => {
    treeSpots.push({ x, z, scale, rot: rng() * Math.PI * 2, kind, tint: oakTints[idx % oakTints.length] });
  });

  // Ring 1 & 2 natural perimeter woodland (max 158 total trees)
  for (let i = 0; i < 146; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = i < 65 ? (38 + rng() * 24) : (62 + rng() * 56);
    const tx = Math.cos(ang) * rad;
    const tz = Math.sin(ang) * rad;
    if (!canPlaceTree(tx, tz)) continue;
    const kind = i % 3 === 0 ? 'pine' : 'oak';
    treeSpots.push({
      x: tx,
      z: tz,
      scale: 0.92 + rng() * 0.68,
      rot: rng() * Math.PI * 2,
      kind,
      tint: oakTints[i % oakTints.length],
    });
  }

  // Group dynamic botanical meshes inside forestGroup so quality tier density toggles fast
  const forestGroup = new THREE.Group();
  forestGroup.name = 'BotanicalForestAndGrass';
  forestGroup.userData.isDynamicCampus = true;
  group.add(forestGroup);

  let builtTreeCount = 0;
  let builtGrassCount = 0;

  const rebuildBotanicalLayer = (tier: QualityTier) => {
    // Dispose existing children cleanly on quality toggle
    while (forestGroup.children.length > 0) {
      const ch = forestGroup.children.pop()!;
      forestGroup.remove(ch);
      ch.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
    }

    const cfg = QUALITY_TIER_CONFIGS[tier];
    const activeTrees = treeSpots.slice(0, Math.round(treeSpots.length * cfg.forestDensity));
    builtTreeCount = activeTrees.length;

    const oaks = activeTrees.filter((t) => t.kind === 'oak');
    const pines = activeTrees.filter((t) => t.kind === 'pine');
    const willows = activeTrees.filter((t) => t.kind === 'willow');

    const dummy = new THREE.Object3D();
    const tmpCol = new THREE.Color();

    const groundHeightAt = (x: number, z: number): number => {
      const padX = Math.max(0, Math.abs(x - 1.5) - 39);
      const padZ = Math.max(0, Math.abs(z) - 27);
      const padDist = Math.hypot(padX, padZ);
      const hillMask = THREE.MathUtils.smoothstep(padDist, 2, 46);
      const wave1 = Math.sin(x * 0.042 + 0.5) * Math.cos(z * 0.038 - 0.3) * 3.4;
      const wave2 = Math.sin((x + z) * 0.085) * 1.15;
      const ridge = Math.max(0, Math.sin(x * 0.024 - z * 0.022 + 1.2)) * 2.8;
      return GROUND_Y + hillMask * Math.max(0, wave1 + wave2 + ridge + 1.4);
    };

    // Instanced Multi-Crown Oaks (trunk + main crown + 2 asymmetric lobe sub-crowns)
    if (oaks.length > 0) {
      const trMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, oaks.length);
      const cMain = new THREE.InstancedMesh(oakSubCrownGeo, oakLeafMat, oaks.length);
      const cSide1 = new THREE.InstancedMesh(oakSideCrownGeo, oakLeafMat, oaks.length);
      const cSide2 = new THREE.InstancedMesh(oakSideCrownGeo, oakLeafMat, oaks.length);
      trMesh.castShadow = cMain.castShadow = true;
      cSide1.castShadow = cSide2.castShadow = false;
      cMain.receiveShadow = cSide1.receiveShadow = true;

      oaks.forEach((tr, i) => {
        const gy = groundHeightAt(tr.x, tr.z);
        dummy.position.set(tr.x, gy + 1.3 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.setScalar(tr.scale);
        dummy.updateMatrix();
        trMesh.setMatrixAt(i, dummy.matrix);

        tmpCol.setHex(tr.tint);
        dummy.position.set(tr.x, gy + 3.2 * tr.scale, tr.z);
        dummy.scale.set(1.05 * tr.scale, 0.92 * tr.scale, 1.02 * tr.scale);
        dummy.updateMatrix();
        cMain.setMatrixAt(i, dummy.matrix);
        cMain.setColorAt(i, tmpCol);

        dummy.position.set(tr.x + Math.cos(tr.rot) * 0.95 * tr.scale, gy + 2.75 * tr.scale, tr.z + Math.sin(tr.rot) * 0.95 * tr.scale);
        dummy.rotation.set(0.1, tr.rot + 1.1, 0);
        dummy.scale.set(0.9 * tr.scale, 0.78 * tr.scale, 0.9 * tr.scale);
        dummy.updateMatrix();
        cSide1.setMatrixAt(i, dummy.matrix);
        cSide1.setColorAt(i, tmpCol.clone().multiplyScalar(0.92));

        dummy.position.set(tr.x - Math.cos(tr.rot + 0.8) * 0.85 * tr.scale, gy + 2.85 * tr.scale, tr.z - Math.sin(tr.rot + 0.8) * 0.85 * tr.scale);
        dummy.rotation.set(-0.08, tr.rot - 1.2, 0);
        dummy.scale.set(0.84 * tr.scale, 0.74 * tr.scale, 0.84 * tr.scale);
        dummy.updateMatrix();
        cSide2.setMatrixAt(i, dummy.matrix);
        cSide2.setColorAt(i, tmpCol.clone().multiplyScalar(1.08));
      });
      trMesh.instanceMatrix.needsUpdate = true;
      cMain.instanceMatrix.needsUpdate = true;
      cSide1.instanceMatrix.needsUpdate = true;
      cSide2.instanceMatrix.needsUpdate = true;
      if (cMain.instanceColor) cMain.instanceColor.needsUpdate = true;
      if (cSide1.instanceColor) cSide1.instanceColor.needsUpdate = true;
      if (cSide2.instanceColor) cSide2.instanceColor.needsUpdate = true;
      forestGroup.add(trMesh, cMain, cSide1, cSide2);
    }

    // Instanced Multi-Tiered Alpine Pines (trunk + 3 stacked needle tiers)
    if (pines.length > 0) {
      const trMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, pines.length);
      const tier1 = new THREE.InstancedMesh(pineConeGeo, pineLeafMat, pines.length);
      const tier2 = new THREE.InstancedMesh(pineConeGeo, pineLeafMat, pines.length);
      const tier3 = new THREE.InstancedMesh(pineConeGeo, pineLeafMat, pines.length);
      trMesh.castShadow = tier1.castShadow = true;
      tier2.castShadow = tier3.castShadow = false;
      tier1.receiveShadow = tier2.receiveShadow = true;

      pines.forEach((tr, i) => {
        const gy = groundHeightAt(tr.x, tr.z);
        dummy.position.set(tr.x, gy + 1.25 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.setScalar(tr.scale);
        dummy.updateMatrix();
        trMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 2.65 * tr.scale, tr.z);
        dummy.scale.set(1.12 * tr.scale, 1.0 * tr.scale, 1.12 * tr.scale);
        dummy.updateMatrix();
        tier1.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 3.85 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot + 0.5, 0);
        dummy.scale.set(0.84 * tr.scale, 0.85 * tr.scale, 0.84 * tr.scale);
        dummy.updateMatrix();
        tier2.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 4.9 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot + 1.1, 0);
        dummy.scale.set(0.56 * tr.scale, 0.72 * tr.scale, 0.56 * tr.scale);
        dummy.updateMatrix();
        tier3.setMatrixAt(i, dummy.matrix);
      });
      [trMesh, tier1, tier2, tier3].forEach((m) => { m.instanceMatrix.needsUpdate = true; });
      forestGroup.add(trMesh, tier1, tier2, tier3);
    }

    // Lakeside Weeping Willows with drooping frond drapes
    if (willows.length > 0) {
      const trMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, willows.length);
      const wCrown = new THREE.InstancedMesh(willowCrownGeo, willowLeafMat, willows.length);
      const frondMesh = new THREE.InstancedMesh(frondGeo, willowLeafMat, willows.length * 6);
      trMesh.castShadow = wCrown.castShadow = true;

      willows.forEach((tr, i) => {
        const gy = groundHeightAt(tr.x, tr.z);
        dummy.position.set(tr.x, gy + 1.2 * tr.scale, tr.z);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.set(1.0 * tr.scale, 0.9 * tr.scale, 1.0 * tr.scale);
        dummy.updateMatrix();
        trMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, gy + 3.05 * tr.scale, tr.z);
        dummy.scale.set(1.22 * tr.scale, 0.86 * tr.scale, 1.22 * tr.scale);
        dummy.updateMatrix();
        wCrown.setMatrixAt(i, dummy.matrix);

        for (let f = 0; f < 6; f++) {
          const a = (f / 6) * Math.PI * 2 + tr.rot;
          dummy.position.set(
            tr.x + Math.cos(a) * 1.45 * tr.scale,
            gy + 2.0 * tr.scale,
            tr.z + Math.sin(a) * 1.45 * tr.scale,
          );
          dummy.rotation.set(0, 0, Math.cos(a) * 0.08);
          dummy.scale.setScalar(tr.scale);
          dummy.updateMatrix();
          frondMesh.setMatrixAt(i * 6 + f, dummy.matrix);
        }
      });
      trMesh.instanceMatrix.needsUpdate = true;
      wCrown.instanceMatrix.needsUpdate = true;
      frondMesh.instanceMatrix.needsUpdate = true;
      forestGroup.add(trMesh, wCrown, frondMesh);
    }

    // Undergrowth Shrub Clusters
    const shrubSpots: Array<[number, number, number]> = [];
    for (let i = 0; i < Math.round(78 * cfg.forestDensity); i++) {
      const ang = (i / 78) * Math.PI * 2 + 0.17;
      const rad = 32 + (i % 7) * 6.8;
      const sx = Math.cos(ang) * rad;
      const sz = Math.sin(ang) * rad;
      if (!canPlaceTree(sx, sz)) continue;
      shrubSpots.push([sx, sz, 0.65 + (i % 4) * 0.2]);
    }
    if (shrubSpots.length > 0) {
      const sMesh = new THREE.InstancedMesh(shrubGeo, warmMats.plant, shrubSpots.length);
      sMesh.castShadow = false;
      sMesh.receiveShadow = true;
      shrubSpots.forEach(([sx, sz, sc], i) => {
        const gy = groundHeightAt(sx, sz);
        dummy.position.set(sx, gy + 0.35 * sc, sz);
        dummy.rotation.set(0, i * 1.1, 0);
        dummy.scale.set(sc * 1.25, sc * 0.78, sc);
        dummy.updateMatrix();
        sMesh.setMatrixAt(i, dummy.matrix);
      });
      sMesh.instanceMatrix.needsUpdate = true;
      forestGroup.add(sMesh);
    }

    // Instanced Multi-Blade Slender Grass Tuft Clusters across courtyard borders, pond bank & meadow
    const grassCount = cfg.grassCount;
    builtGrassCount = grassCount;
    const bladeVerts: number[] = [];
    const bladeCount = 5;
    for (let b = 0; b < bladeCount; b++) {
      const ang = (b / bladeCount) * Math.PI * 2 + 0.35;
      const spreadX = Math.cos(ang) * 0.08;
      const spreadZ = Math.sin(ang) * 0.08;
      const tipX = Math.cos(ang) * 0.16;
      const tipZ = Math.sin(ang) * 0.16;
      const h = 0.24 + (b % 3) * 0.07;
      const perpX = -Math.sin(ang) * 0.028;
      const perpZ = Math.cos(ang) * 0.028;
      // Triangle blade: base left, base right, outward curved tip
      bladeVerts.push(
        spreadX - perpX, 0, spreadZ - perpZ,
        spreadX + perpX, 0, spreadZ + perpZ,
        tipX, h, tipZ,
      );
    }
    const tuftGeo = new THREE.BufferGeometry();
    tuftGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladeVerts, 3));
    tuftGeo.computeVertexNormals();
    const tuftMat = new THREE.MeshStandardMaterial({
      color: 0xFFFFFF,
      roughness: 0.88,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.2,
    });
    const grassMesh = new THREE.InstancedMesh(tuftGeo, tuftMat, grassCount);
    const grRng = makeSeededRng(88421);
    let placedTufts = 0;
    let attempts = 0;
    while (placedTufts < grassCount && attempts < grassCount * 6) {
      attempts++;
      let gx = (grRng() - 0.5) * 116;
      let gz = (grRng() - 0.5) * 96;
      // Bias extra tufts organically around pond bank just outside granite boulders
      if (placedTufts % 5 === 0) {
        const pa = grRng() * Math.PI * 2;
        const pr = 6.3 + grRng() * 2.5;
        gx = pondX + Math.cos(pa) * pr * 0.92;
        gz = pondZ + Math.sin(pa) * pr * 1.18;
      }
      // Exclude interior courtyard slab & pond water basin
      if (Math.abs(gx) < 24.5 && Math.abs(gz) < 18.5) continue;
      if (gx > 22.0 && gx < 51.0 && Math.abs(gz) < 3.4) continue;
      if (Math.hypot((gx - pondX) / 5.95, (gz - pondZ) / 7.95) < 1.0) continue;

      const gy = groundHeightAt(gx, gz);
      const sc = 0.78 + grRng() * 0.65;
      dummy.position.set(gx, gy + 0.01, gz);
      dummy.rotation.set(0, grRng() * Math.PI * 2, 0);
      dummy.scale.set(sc, sc * (0.85 + grRng() * 0.45), sc);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placedTufts, dummy.matrix);
      tmpCol.setHex(placedTufts % 3 === 0 ? 0x6D9B45 : placedTufts % 3 === 1 ? 0x56823A : 0x82AB4E);
      grassMesh.setColorAt(placedTufts, tmpCol);
      placedTufts++;
    }
    grassMesh.count = placedTufts;
    builtGrassCount = placedTufts;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    forestGroup.add(grassMesh);
  };

  rebuildBotanicalLayer(activeTier);

  // Clean subtle building floor shadow catcher (no brown overhang)
  const shTex = trackTex(new THREE.CanvasTexture((() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 18, 64, 64, 62);
    g.addColorStop(0, 'rgba(30,22,16,0.34)');
    g.addColorStop(0.65, 'rgba(30,22,16,0.12)');
    g.addColorStop(1, 'rgba(30,22,16,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return c;
  })()));
  const shadow = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(bSize.x * 1.12, bSize.z * 1.12)),
    trackMat(new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = GROUND_Y + 0.19;
  group.add(shadow);

  mergeStaticGroupByMaterial(group, {
    shouldSkipObject: (obj) => Boolean(obj.userData.isDynamicCampus),
  });

  scene.add(group);

  return {
    update(t: number) {
      waterNormTex.offset.x = t * 0.022;
      waterNormTex.offset.y = Math.sin(t * 0.35) * 0.032;
      for (const koi of koiActors) {
        const ang = t * koi.speed + koi.phase;
        const x = pondX + Math.cos(ang) * koi.rx;
        const z = pondZ + Math.sin(ang) * koi.rz;
        const nx = pondX + Math.cos(ang + 0.05) * koi.rx;
        const nz = pondZ + Math.sin(ang + 0.05) * koi.rz;
        koi.mesh.position.x = x;
        koi.mesh.position.z = z;
        koi.mesh.rotation.y = Math.atan2(-(nz - z), nx - x);
      }
    },
    updateAtmosphere(env: DynamicEnvironmentState) {
      const n = env.nightFactor;
      const d = env.duskFactor;
      lampGlowMat.emissiveIntensity = 0.18 + n * 2.25 + d * 0.65;
      const outdoorIntensity = Math.max(0, (n - 0.15) / 0.85) * 2.35;
      plazaNightLight.intensity = outdoorIntensity;
      plazaNightLight.visible = outdoorIntensity > 0.001;
      bridgeNightLight.intensity = outdoorIntensity * 0.88;
      bridgeNightLight.visible = outdoorIntensity > 0.001;
    },
    setQualityTier(tier: QualityTier) {
      if (tier === activeTier) return;
      activeTier = tier;
      waterMat.envMapIntensity = QUALITY_TIER_CONFIGS[tier].waterReflection;
      rebuildBotanicalLayer(tier);
    },
    getMetrics() {
      return {
        qualityTier: activeTier,
        treeCount: builtTreeCount,
        grassTuftCount: builtGrassCount,
        boulderCount,
        outdoorLampCount: lampCoords.length,
        pondActive: true,
      };
    },
    dispose() {
      scene.remove(group);
      localGeos.forEach((g) => g.dispose());
      localMaterials.forEach((m) => m.dispose());
      localTextures.forEach((tex) => tex.dispose());
      forestGroup.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          o.geometry?.dispose();
          if (!Array.isArray(o.material)) o.material?.dispose();
          o.dispose();
        }
      });
    },
  };
}
