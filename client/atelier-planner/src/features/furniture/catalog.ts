import * as THREE from 'three';
import type { Catalog } from '../ai-agents/types';
import { getAtelierWarmMaterials, type AtelierMaterialRegistry } from '../canvas/architecture/MaterialTheme';
import { createAgentAvatar } from './factories/avatars';

// Shared geometry & material registries — prevents duplicate GPU VBO/shader allocations
// across 290+ placed items and enables automatic InstancedMesh batching in StaticBatcher.
const geoCache = new Map<string, THREE.BufferGeometry>();

function cachedGeo<T extends THREE.BufferGeometry>(key: string, create: () => T): T {
  let g = geoCache.get(key) as T | undefined;
  if (!g) {
    g = create();
    g.userData.sharedAsset = true;
    geoCache.set(key, g);
  }
  return g;
}

const sharedBox = (w: number, h: number, d: number) =>
  cachedGeo(`b:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d));
const sharedCyl = (rt: number, rb: number, h: number, seg = 10, open = false, ts = 0, tl = Math.PI * 2) =>
  cachedGeo(`c:${rt}:${rb}:${h}:${seg}:${open ? 1 : 0}:${ts.toFixed(3)}:${tl.toFixed(3)}`, () =>
    new THREE.CylinderGeometry(rt, rb, h, seg, 1, open, ts, tl),
  );
const sharedSphere = (r: number, ws = 10, hs = 8) =>
  cachedGeo(`s:${r}:${ws}:${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
const sharedDodec = (r: number, detail = 1) =>
  cachedGeo(`d:${r}:${detail}`, () => new THREE.DodecahedronGeometry(r, detail));
const sharedCone = (r: number, h: number, seg = 14, open = true) =>
  cachedGeo(`co:${r}:${h}:${seg}:${open ? 1 : 0}`, () => new THREE.ConeGeometry(r, h, seg, 1, open));
const sharedTorus = (r: number, tube: number, rs = 8, ts = 16) =>
  cachedGeo(`t:${r}:${tube}:${rs}:${ts}`, () => new THREE.TorusGeometry(r, tube, rs, ts));
const sharedPlane = (w: number, h: number) =>
  cachedGeo(`p:${w}:${h}`, () => new THREE.PlaneGeometry(w, h));
const sharedRing = (ri: number, ro: number, seg = 18, ts = 0, tl = Math.PI * 2) =>
  cachedGeo(`r:${ri}:${ro}:${seg}:${ts.toFixed(3)}:${tl.toFixed(3)}`, () =>
    new THREE.RingGeometry(ri, ro, seg, 1, ts, tl),
  );

function markShared<T extends THREE.Material>(m: T): T {
  m.userData.sharedAsset = true;
  return m;
}

// Lazily bound PBR furniture materials (deferred until first 3D furniture factory call).
let oakMat!: THREE.MeshStandardMaterial;
let boardSurfaceMat!: THREE.MeshStandardMaterial;
const darkMat = markShared(new THREE.MeshStandardMaterial({ color: 0x26211F, roughness: 0.42, metalness: 0.65, envMapIntensity: 0.45 }));
let metalMat!: THREE.MeshStandardMaterial;
let brassMat!: THREE.MeshStandardMaterial;
let fabricMat!: THREE.MeshStandardMaterial;
let chairMat!: THREE.MeshStandardMaterial;
let woodDarkMat!: THREE.MeshStandardMaterial;
let tableMat!: THREE.MeshStandardMaterial;
let potMat!: THREE.MeshStandardMaterial;
let screenGlowMat!: THREE.MeshStandardMaterial;
const bookMats = [0x824334, 0x5D3E2D, 0x4E6851, 0x3D5573, 0xA67546, 0x6F4660].map(c =>
  markShared(new THREE.MeshStandardMaterial({ color: c, roughness: 0.84 })),
);
let greenMats!: THREE.MeshStandardMaterial[];
const projectorFrameMat = markShared(new THREE.MeshStandardMaterial({ color: 0x292827, roughness: 0.4, metalness: 0.6 }));
let receptionBodyMat!: THREE.MeshStandardMaterial;
let receptionTopMat!: THREE.MeshStandardMaterial;
let receptionTrimMat!: THREE.MeshStandardMaterial;
const consoleBodyMat = markShared(new THREE.MeshStandardMaterial({ color: 0x3b302a, roughness: 0.46, metalness: 0.35, side: THREE.DoubleSide }));
const consoleTrimMat = markShared(new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.32, metalness: 0.72, side: THREE.DoubleSide }));
const pendantBulbMat = markShared(new THREE.MeshStandardMaterial({ color: 0xFFF7EA, emissive: 0xFFD9A0, emissiveIntensity: 1.5 }));
const sconceBarMat = markShared(new THREE.MeshStandardMaterial({ color: 0xFFF4E0, emissive: 0xFFD9A0, emissiveIntensity: 1.6, roughness: 0.4 }));
const pathCapMat = markShared(new THREE.MeshStandardMaterial({ color: 0xFFF4E0, emissive: 0xFFD9A0, emissiveIntensity: 1.8, roughness: 0.35 }));

let boundMaterials: AtelierMaterialRegistry | null = null;
function ensureCatalogMats(): void {
  const mats = getAtelierWarmMaterials();
  if (boundMaterials === mats) return;
  oakMat = mats.deskTop;
  boardSurfaceMat = mats.boardSurface;
  metalMat = mats.metal;
  brassMat = mats.brass;
  fabricMat = mats.fabric;
  chairMat = mats.chair;
  woodDarkMat = mats.woodDark;
  tableMat = mats.table;
  potMat = mats.pot;
  screenGlowMat = mats.screen;
  greenMats = [0x35643A, 0x467B48, 0x588C52].map(c => {
    const m = mats.plant.clone();
    m.color.setHex(c);
    return markShared(m);
  });
  receptionBodyMat = markShared(new THREE.MeshStandardMaterial({ map: mats.woodDark.map, normalMap: mats.woodDark.normalMap, roughnessMap: mats.woodDark.roughnessMap, color: 0xDFC4AE, roughness: 0.62, side: THREE.DoubleSide }));
  receptionTopMat = markShared(new THREE.MeshStandardMaterial({ map: mats.coping.map, normalMap: mats.coping.normalMap, roughnessMap: mats.coping.roughnessMap, color: 0xFFF7EA, roughness: 0.80, side: THREE.DoubleSide }));
  receptionTrimMat = markShared(new THREE.MeshStandardMaterial({ color: brassMat.color, roughness: 0.32, metalness: 0.85, side: THREE.DoubleSide }));
  boundMaterials = mats;
}

let sharedBrandShadeMat: THREE.MeshStandardMaterial | null = null;
function getSharedBrandShadeMat(brandColor: string): THREE.MeshStandardMaterial {
  if (!sharedBrandShadeMat) {
    sharedBrandShadeMat = markShared(new THREE.MeshStandardMaterial({
      color: brandColor,
      metalness: 0.78,
      roughness: 0.24,
      side: THREE.DoubleSide,
    }));
  } else {
    sharedBrandShadeMat.color.set(brandColor);
  }
  return sharedBrandShadeMat;
}

export function setCatalogBrandColor(color: string): void {
  sharedBrandShadeMat?.color.set(color);
}

let cachedEntranceMat: THREE.MeshStandardMaterial | null = null;
function getSharedEntranceMat(): THREE.MeshStandardMaterial {
  if (cachedEntranceMat) return cachedEntranceMat;
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#362c26';
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath(); ctx.roundRect(8, 8, 496, 240, 22); ctx.fill();
    ctx.strokeStyle = '#c89b5b'; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = 'rgba(241, 231, 216, 0.16)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(24, 24, 464, 208, 14); ctx.stroke();
  } else {
    ctx.fillRect(8, 8, 496, 240);
    ctx.strokeStyle = '#c89b5b'; ctx.lineWidth = 5; ctx.strokeRect(14, 14, 484, 228);
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1;
  for (let y = 32; y < 224; y += 8) {
    ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(480, y); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  tex.userData.sharedPBR = true;
  cachedEntranceMat = markShared(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.94 }));
  return cachedEntranceMat;
}

function mkChair(tallExecutive = false): THREE.Group {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(sharedBox(0.5, 0.08, 0.5), chairMat);
  seat.position.y = 0.44;
  seat.castShadow = true;
  seat.receiveShadow = true;
  g.add(seat);
  const backH = tallExecutive ? 0.74 : 0.58;
  const backY = tallExecutive ? 0.80 : 0.72;
  const back = new THREE.Mesh(sharedBox(0.5, backH, 0.06), chairMat);
  back.position.set(0, backY, 0.25);
  back.rotation.x = -0.1;
  back.castShadow = true;
  g.add(back);
  if (tallExecutive) {
    const head = new THREE.Mesh(sharedBox(0.32, 0.14, 0.07), chairMat);
    head.position.set(0, 1.22, 0.22);
    head.castShadow = true;
    g.add(head);
    for (const ax of [-0.26, 0.26]) {
      const arm = new THREE.Mesh(sharedBox(0.05, 0.04, 0.34), brassMat);
      arm.position.set(ax, 0.62, 0.04);
      g.add(arm);
    }
  }
  const pole = new THREE.Mesh(sharedCyl(0.03, 0.03, 0.40, 8), metalMat);
  pole.position.y = 0.22;
  g.add(pole);
  const base = new THREE.Mesh(sharedCyl(0.22, 0.22, 0.04, 12), metalMat);
  base.position.y = 0.02;
  g.add(base);
  return g;
}

function mkAgentSeatGroup(brandColor: string, role: string): THREE.Group {
  const g = new THREE.Group();
  const ch = mkChair(role === 'Receptionist');
  ch.userData.isAgentChair = true;
  g.add(ch);
  const avatar = createAgentAvatar(brandColor, role);
  avatar.position.set(0, 0, 0);
  avatar.rotation.y = Math.PI;
  avatar.userData.isAgent = true;
  avatar.userData.agentRole = role;
  g.add(avatar);
  return g;
}

function mkMonitor(x: number): THREE.Group {
  const g = new THREE.Group();
  const basePlate = new THREE.Mesh(sharedCyl(0.11, 0.125, 0.018, 12), metalMat);
  basePlate.position.set(x, 0.648, -0.2);
  basePlate.castShadow = true;
  basePlate.receiveShadow = true;
  g.add(basePlate);
  const stand = new THREE.Mesh(sharedCyl(0.022, 0.026, 0.34, 8), metalMat);
  stand.position.set(x, 0.82, -0.205);
  stand.castShadow = true;
  g.add(stand);
  const vesaArm = new THREE.Mesh(sharedBox(0.14, 0.12, 0.03), metalMat);
  vesaArm.position.set(x, 0.99, -0.22);
  g.add(vesaArm);
  // Per-monitor material clone preserved so ScreenManager can stream independent CanvasTextures
  const screen = new THREE.Mesh(sharedBox(0.6, 0.35, 0.02), screenGlowMat.clone());
  screen.position.set(x, 0.99, -0.2);
  screen.userData.isScreen = true;
  screen.userData.screenType = 'terminal';
  g.add(screen);
  const bezel = new THREE.Mesh(sharedBox(0.63, 0.38, 0.014), darkMat);
  bezel.position.set(x, 0.99, -0.212);
  g.add(bezel);
  return g;
}

function mkDeskBody(): THREE.Group {
  const g = new THREE.Group();
  const pedGeo = sharedBox(0.42, 0.58, 0.74);
  [-0.66, 0.66].forEach(x => {
    const ped = new THREE.Mesh(pedGeo, woodDarkMat);
    ped.position.set(x, 0.29, 0);
    ped.castShadow = true;
    ped.receiveShadow = true;
    g.add(ped);
  });
  const modesty = new THREE.Mesh(sharedBox(0.92, 0.44, 0.04), woodDarkMat);
  modesty.position.set(0, 0.36, -0.34);
  modesty.castShadow = true;
  modesty.receiveShadow = true;
  g.add(modesty);
  const top = new THREE.Mesh(sharedBox(1.82, 0.05, 0.82), oakMat);
  top.position.y = 0.615;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);
  const kb = new THREE.Mesh(sharedBox(0.5, 0.02, 0.15), darkMat);
  kb.position.set(0, 0.65, 0.1);
  g.add(kb);
  return g;
}

function mkPlant(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(sharedCyl(0.27 * scale, 0.20 * scale, 0.4 * scale, 10), potMat);
  pot.position.y = 0.2 * scale; pot.castShadow = true; pot.receiveShadow = true; g.add(pot);
  const soil = new THREE.Mesh(sharedCyl(0.24 * scale, 0.24 * scale, 0.04 * scale, 10), woodDarkMat);
  soil.position.y = 0.39 * scale; g.add(soil);
  const trunk = new THREE.Mesh(sharedCyl(0.038 * scale, 0.052 * scale, 0.56 * scale, 7), woodDarkMat);
  trunk.position.y = 0.64 * scale; trunk.castShadow = true; g.add(trunk);
  const canopyOffsets: Array<[number, number, number, number]> = [
    [0, 1.06, 0, 0.34],
    [-0.14, 0.94, 0.10, 0.24],
    [0.14, 0.96, -0.09, 0.25],
    [0.04, 1.24, 0.03, 0.22],
  ];
  canopyOffsets.forEach(([ox, oy, oz, rad], idx) => {
    const leaf = new THREE.Mesh(sharedDodec(rad * scale, 1), greenMats[idx % greenMats.length]);
    leaf.position.set(ox * scale, oy * scale, oz * scale);
    leaf.scale.set(1.05, 0.88, 1.05);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    g.add(leaf);
  });
  return g;
}

export const ITEM_CATALOG: Catalog = {
  // --- AI EMPLOYEES ---
  frontend_desk: {
    name: 'Frontend Engineer', icon: 'fa-code', price: 0, seats: 0, dim: [0.85, 0.85], role: 'Frontend',
    factory: (bc) => mkAgentSeatGroup(bc, 'Frontend'),
  },
  backend_desk: {
    name: 'Backend Engineer', icon: 'fa-server', price: 0, seats: 0, dim: [0.85, 0.85], role: 'Backend',
    factory: (bc) => mkAgentSeatGroup(bc, 'Backend'),
  },
  qa_desk: {
    name: 'QA Engineer', icon: 'fa-bug', price: 0, seats: 0, dim: [0.85, 0.85], role: 'QA',
    factory: (bc) => mkAgentSeatGroup(bc, 'QA'),
  },
  ceo_desk: {
    name: 'Chief Executive', icon: 'fa-crown', price: 0, seats: 0, dim: [0.85, 0.85], role: 'CEO',
    factory: (bc) => mkAgentSeatGroup(bc, 'CEO'),
  },
  research_desk: {
    name: 'Research Scientist', icon: 'fa-microscope', price: 0, seats: 0, dim: [0.85, 0.85], role: 'Research',
    factory: (bc) => mkAgentSeatGroup(bc, 'Research'),
  },
  operations_desk: {
    name: 'Operations Lead', icon: 'fa-gears', price: 0, seats: 0, dim: [0.85, 0.85], role: 'Operations',
    factory: (bc) => mkAgentSeatGroup(bc, 'Operations'),
  },
  design_desk: {
    name: 'Design Lead', icon: 'fa-pen-nib', price: 0, seats: 0, dim: [0.85, 0.85], role: 'Design',
    factory: (bc) => mkAgentSeatGroup(bc, 'Design'),
  },
  receptionist_desk: {
    name: 'Receptionist', icon: 'fa-bell-concierge', price: 0, seats: 0, dim: [0.85, 0.85], role: 'Receptionist',
    factory: (bc) => mkAgentSeatGroup(bc, 'Receptionist'),
  },

  // --- FURNITURE ---
  workstation_set: {
    name: 'Workstation', icon: 'fa-desktop', price: 950, seats: 1, dim: [2.0, 1.2],
    factory: () => {
      const g = new THREE.Group();
      g.add(mkDeskBody()); g.add(mkMonitor(-0.35)); g.add(mkMonitor(0.35));
      const ch = mkChair();
      ch.position.z = 0.56;
      ch.userData.isDeskChair = true;
      g.add(ch);
      return g;
    }
  },
  conference_table: {
    name: 'Conference Table', icon: 'fa-table', price: 2400, seats: 8, dim: [4.6, 1.7],
    factory: () => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(sharedBox(4.6, 0.06, 1.7), tableMat); top.position.y = 0.74; top.castShadow = true; g.add(top);
      const legGeo = sharedBox(0.12, 0.72, 1.4);
      [-2.0, 2.0].forEach(x => { const leg = new THREE.Mesh(legGeo, woodDarkMat); leg.position.set(x, 0.36, 0); leg.castShadow = true; g.add(leg); });
      [-1.6, -0.55, 0.55, 1.6].forEach(x => {
        const cn = mkChair(); cn.position.set(x, 0, -1.15); cn.rotation.y = Math.PI; g.add(cn);
        const cs = mkChair(); cs.position.set(x, 0, 1.15); g.add(cs);
      });
      return g;
    }
  },
  rect_table: {
    name: 'Office Table', icon: 'fa-table-cells', price: 620, seats: 0, dim: [1.7, 0.9],
    factory: () => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(sharedBox(1.6, 0.05, 0.85), oakMat); top.position.y = 0.74; top.castShadow = true; top.receiveShadow = true; g.add(top);
      const legGeo = sharedBox(0.05, 0.74, 0.05);
      [[-0.72, -0.35], [0.72, -0.35], [-0.72, 0.35], [0.72, 0.35]].forEach(([x, z]) => {
        const leg = new THREE.Mesh(legGeo, woodDarkMat); leg.position.set(x, 0.37, z); leg.castShadow = true; g.add(leg);
      });
      return g;
    }
  },
  round_table: {
    name: 'Round Table', icon: 'fa-circle', price: 480, seats: 0, dim: [1.2, 1.2],
    factory: () => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(sharedCyl(0.55, 0.55, 0.04, 20), oakMat); top.position.y = 0.74; top.castShadow = true; g.add(top);
      const pedestal = new THREE.Mesh(sharedCyl(0.06, 0.08, 0.74, 10), metalMat); pedestal.position.y = 0.37; g.add(pedestal);
      const base = new THREE.Mesh(sharedCyl(0.3, 0.3, 0.03, 12), darkMat); base.position.y = 0.015; g.add(base);
      return g;
    }
  },
  chair: { name: 'Office Chair', icon: 'fa-chair', price: 95, seats: 1, dim: [0.45, 0.45], factory: () => mkChair() },
  laptop: {
    name: 'Laptop', icon: 'fa-laptop', price: 180, seats: 0, dim: [0.35, 0.25],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(sharedBox(0.34, 0.02, 0.24), darkMat); base.position.y = 0.01; base.castShadow = true; g.add(base);
      const scr = new THREE.Mesh(sharedBox(0.34, 0.22, 0.015), screenGlowMat); scr.position.set(0, 0.11, -0.12); scr.rotation.x = -0.3; g.add(scr);
      return g;
    }
  },
  wall_screen: {
    name: 'TV Wall Screen', icon: 'fa-tv', price: 1200, seats: 0, dim: [4.2, 0.2],
    factory: () => {
      const g = new THREE.Group();
      const wallPlate = new THREE.Mesh(sharedBox(2.6, 0.48, 0.032), metalMat);
      wallPlate.position.set(0, 1.7, -0.095);
      wallPlate.castShadow = true;
      g.add(wallPlate);
      const mountRail = new THREE.Mesh(sharedBox(2.5, 0.28, 0.065), metalMat);
      mountRail.position.set(0, 1.7, -0.052);
      g.add(mountRail);
      const armGeo = sharedBox(0.12, 0.84, 0.075);
      [-0.88, 0.88].forEach((bx) => {
        const arm = new THREE.Mesh(armGeo, darkMat);
        arm.position.set(bx, 1.7, -0.055);
        g.add(arm);
      });
      const frame = new THREE.Mesh(sharedBox(4.2, 2.4, 0.08), darkMat);
      frame.position.set(0, 1.7, 0);
      frame.castShadow = true;
      g.add(frame);
      const scr = new THREE.Mesh(sharedPlane(4.0, 2.2), screenGlowMat.clone());
      scr.position.set(0, 1.7, 0.05);
      scr.userData.isScreen = true;
      scr.userData.screenType = 'room_board';
      g.add(scr);
      return g;
    }
  },
  projector_screen: {
    name: 'Projector Screen', icon: 'fa-projection-screen', price: 2400, seats: 0, dim: [6.4, 1.4],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(sharedBox(5.6, 0.18, 1.4), woodDarkMat);
      base.position.y = 0.09;
      base.castShadow = true;
      base.receiveShadow = true;
      g.add(base);
      const legGeo = sharedBox(0.22, 2.5, 0.22);
      const footGeo = sharedBox(0.24, 0.16, 0.92);
      [-2.55, 2.55].forEach(x => {
        const leg = new THREE.Mesh(legGeo, metalMat);
        leg.position.set(x, 1.25, 0);
        leg.castShadow = true;
        g.add(leg);
        const footGusset = new THREE.Mesh(footGeo, metalMat);
        footGusset.position.set(x, 0.17, 0);
        footGusset.castShadow = true;
        g.add(footGusset);
      });
      const beam = new THREE.Mesh(sharedBox(6.4, 0.16, 0.24), metalMat);
      beam.position.set(0, 2.42, 0);
      beam.castShadow = true;
      g.add(beam);
      const backShroud = new THREE.Mesh(sharedBox(6.28, 3.28, 0.04), darkMat);
      backShroud.position.set(0, 3.7, -0.055);
      backShroud.castShadow = true;
      g.add(backShroud);
      const frame = new THREE.Mesh(sharedBox(6.4, 3.4, 0.12), projectorFrameMat);
      frame.position.set(0, 3.7, 0);
      frame.castShadow = true;
      g.add(frame);
      const scr = new THREE.Mesh(sharedPlane(6.0, 3.0), new THREE.MeshBasicMaterial({ color: 0x0A0A12, transparent: true, side: THREE.DoubleSide }));
      scr.position.set(0, 3.7, 0.075);
      scr.userData.isScreen = true;
      scr.userData.screenType = 'dag';
      g.add(scr);
      return g;
    }
  },
  whiteboard: {
    name: 'Whiteboard', icon: 'fa-chalkboard', price: 240, seats: 0, dim: [1.9, 0.5],
    factory: () => {
      const g = new THREE.Group();
      const board = new THREE.Mesh(sharedBox(1.8, 1.1, 0.04), boardSurfaceMat); board.position.y = 1.35; board.castShadow = true; board.receiveShadow = true; g.add(board);
      const rim = new THREE.Mesh(sharedBox(1.88, 1.18, 0.02), metalMat); rim.position.set(0, 1.35, -0.03); g.add(rim);
      const legGeo = sharedCyl(0.03, 0.03, 1.35, 8);
      [-0.8, 0.8].forEach(x => { const leg = new THREE.Mesh(legGeo, metalMat); leg.position.set(x, 0.67, -0.05); g.add(leg); });
      return g;
    }
  },
  filing_cabinet: {
    name: 'Filing Cabinet', icon: 'fa-cabinet-filing', price: 310, seats: 0, dim: [0.55, 0.65],
    factory: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(sharedBox(0.5, 1.2, 0.6), metalMat); body.position.y = 0.6; body.castShadow = true; g.add(body);
      const drawerGeo = sharedBox(0.44, 0.28, 0.03);
      const handleGeo = sharedBox(0.2, 0.02, 0.02);
      [0.25, 0.6, 0.95].forEach(y => {
        const drawer = new THREE.Mesh(drawerGeo, darkMat); drawer.position.set(0, y, 0.31); g.add(drawer);
        const handle = new THREE.Mesh(handleGeo, metalMat); handle.position.set(0, y + 0.08, 0.33); g.add(handle);
      });
      return g;
    }
  },
  bookshelf_large: {
    name: 'Library Bookshelf', icon: 'fa-book', price: 680, seats: 0, dim: [1.9, 0.4],
    factory: () => {
      const g = new THREE.Group();
      const sideGeo = sharedBox(0.06, 2.2, 0.35);
      const shelfGeo = sharedBox(1.8, 0.04, 0.32);
      const bookGeo = sharedBox(0.14, 0.3, 0.22);
      [-0.92, 0.92].forEach(x => { const side = new THREE.Mesh(sideGeo, woodDarkMat); side.position.set(x, 1.1, 0); side.castShadow = true; g.add(side); });
      [0.25, 0.7, 1.15, 1.6, 2.05].forEach(y => { const sh = new THREE.Mesh(shelfGeo, woodDarkMat); sh.position.y = y; g.add(sh); });
      [0.45, 0.9, 1.35, 1.8].forEach((y, row) => {
        for (let i = 0; i < 7; i++) {
          const book = new THREE.Mesh(bookGeo, bookMats[(i + row) % bookMats.length]);
          book.position.set(-0.72 + i * 0.24, y + 0.17, 0); g.add(book);
        }
      });
      return g;
    }
  },
  reading_table: {
    name: 'Reading Table', icon: 'fa-circle-dot', price: 420, seats: 2, dim: [1.6, 1.6],
    factory: () => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(sharedCyl(0.7, 0.7, 0.05, 18), tableMat); top.position.y = 0.74; top.castShadow = true; g.add(top);
      const pole = new THREE.Mesh(sharedCyl(0.06, 0.08, 0.72, 10), metalMat); pole.position.y = 0.36; g.add(pole);
      const c1 = mkChair(); c1.position.set(0, 0, -1.0); c1.rotation.y = Math.PI; g.add(c1);
      const c2 = mkChair(); c2.position.set(0, 0, 1.0); g.add(c2);
      return g;
    }
  },
  lounge_sofa: {
    name: 'Lounge Sofa', icon: 'fa-couch', price: 1450, seats: 3, dim: [2.4, 1.0],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(sharedBox(2.2, 0.4, 0.9), fabricMat); base.position.y = 0.25; base.castShadow = true; g.add(base);
      const back = new THREE.Mesh(sharedBox(2.2, 0.55, 0.25), fabricMat); back.position.set(0, 0.65, -0.35); back.castShadow = true; g.add(back);
      const armGeo = sharedBox(0.22, 0.55, 0.9);
      [-1.1, 1.1].forEach(x => { const arm = new THREE.Mesh(armGeo, fabricMat); arm.position.set(x, 0.5, 0); arm.castShadow = true; g.add(arm); });
      return g;
    }
  },
  lounge_chair: {
    name: 'Accent Chair', icon: 'fa-chair', price: 520, seats: 1, dim: [1.1, 1.0],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(sharedBox(0.9, 0.4, 0.85), fabricMat); base.position.y = 0.25; base.castShadow = true; g.add(base);
      const back = new THREE.Mesh(sharedBox(0.9, 0.55, 0.22), fabricMat); back.position.set(0, 0.65, -0.32); back.castShadow = true; g.add(back);
      return g;
    }
  },
  coffee_table: {
    name: 'Coffee Table', icon: 'fa-circle-dot', price: 260, seats: 0, dim: [1.2, 1.2],
    factory: () => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(sharedCyl(0.6, 0.6, 0.05, 18), woodDarkMat); top.position.y = 0.4; top.castShadow = true; g.add(top);
      const pole = new THREE.Mesh(sharedCyl(0.05, 0.07, 0.38, 10), metalMat); pole.position.y = 0.2; g.add(pole);
      return g;
    }
  },
  reception_desk: {
    name: 'Reception Desk', icon: 'fa-bell-concierge', price: 1900, seats: 1, dim: [3.6, 1.9],
    factory: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(sharedCyl(1.8, 1.8, 1.05, 22, true, Math.PI * 0.15, Math.PI * 0.7), receptionBodyMat);
      body.position.y = 0.52; body.castShadow = true; body.receiveShadow = true; g.add(body);
      const top = new THREE.Mesh(sharedCyl(1.9, 1.9, 0.06, 22, true, Math.PI * 0.13, Math.PI * 0.74), receptionTopMat);
      top.position.y = 1.07; top.castShadow = true; g.add(top);
      const trim = new THREE.Mesh(sharedCyl(1.83, 1.83, 0.05, 22, true, Math.PI * 0.14, Math.PI * 0.72), receptionTrimMat);
      trim.position.y = 0.12; g.add(trim);
      const shelfGeo = sharedRing(1.05, 1.76, 18, -Math.PI * 0.34, Math.PI * 0.68);
      const shelf = new THREE.Mesh(shelfGeo, tableMat);
      shelf.rotation.x = -Math.PI / 2;
      shelf.position.y = 0.74;
      shelf.receiveShadow = true;
      g.add(shelf);
      const kb = new THREE.Mesh(sharedBox(0.18, 0.02, 0.42), metalMat);
      kb.position.set(1.22, 0.76, 0);
      g.add(kb);
      const monGroup = mkMonitor(0);
      monGroup.rotation.y = -Math.PI / 2;
      monGroup.position.set(1.42, 0.098, 0);
      g.add(monGroup);
      return g;
    }
  },
  waiting_bench: {
    name: 'Waiting Bench', icon: 'fa-bench-tree', price: 380, seats: 3, dim: [2.0, 0.6],
    factory: () => {
      const g = new THREE.Group();
      const seat = new THREE.Mesh(sharedBox(2, 0.08, 0.5), tableMat); seat.position.y = 0.45; seat.castShadow = true; g.add(seat);
      const legGeo = sharedBox(0.06, 0.45, 0.45);
      [-0.9, 0.9].forEach(x => { const leg = new THREE.Mesh(legGeo, metalMat); leg.position.set(x, 0.22, 0); g.add(leg); });
      const back = new THREE.Mesh(sharedBox(2, 0.5, 0.06), tableMat); back.position.set(0, 0.75, -0.25); g.add(back);
      return g;
    }
  },
  command_console: {
    name: 'Command Console', icon: 'fa-gauge-high', price: 3200, seats: 3, dim: [4.4, 1.6],
    factory: () => {
      const g = new THREE.Group();
      const arcCenterZ = 1.34;
      const outerShell = new THREE.Mesh(
        sharedCyl(2.04, 2.08, 0.72, 24, true, Math.PI * 0.67, Math.PI * 0.66),
        consoleBodyMat,
      );
      outerShell.position.set(0, 0.36, arcCenterZ);
      outerShell.castShadow = true;
      outerShell.receiveShadow = true;
      g.add(outerShell);

      const innerApron = new THREE.Mesh(
        sharedCyl(1.34, 1.36, 0.64, 20, true, Math.PI * 0.69, Math.PI * 0.62),
        consoleTrimMat,
      );
      innerApron.position.set(0, 0.40, arcCenterZ);
      innerApron.castShadow = true;
      g.add(innerApron);

      const plinthTrim = new THREE.Mesh(
        sharedCyl(2.09, 2.11, 0.07, 24, true, Math.PI * 0.67, Math.PI * 0.66),
        consoleTrimMat,
      );
      plinthTrim.position.set(0, 0.035, arcCenterZ);
      g.add(plinthTrim);

      const segs = 22;
      const halfSpan = Math.PI * 0.33;
      const rMid = 1.69;
      const segGeo = sharedBox(0.28, 0.06, 0.78);
      for (let i = 0; i <= segs; i++) {
        const a = -halfSpan + (i / segs) * (halfSpan * 2);
        const topSeg = new THREE.Mesh(segGeo, oakMat);
        topSeg.position.set(Math.sin(a) * rMid, 0.75, arcCenterZ - Math.cos(a) * rMid);
        topSeg.rotation.y = -a;
        topSeg.castShadow = true;
        topSeg.receiveShadow = true;
        g.add(topSeg);
      }

      const footGeo = sharedCyl(0.11, 0.13, 0.03, 10);
      const legGeo = sharedCyl(0.055, 0.065, 0.72, 10);
      [-Math.PI * 0.25, 0, Math.PI * 0.25].forEach((a) => {
        const lx = Math.sin(a) * rMid;
        const lz = arcCenterZ - Math.cos(a) * rMid;
        const foot = new THREE.Mesh(footGeo, consoleTrimMat);
        foot.position.set(lx, 0.015, lz);
        foot.receiveShadow = true;
        g.add(foot);
        const leg = new THREE.Mesh(legGeo, consoleTrimMat);
        leg.position.set(lx, 0.36, lz);
        leg.castShadow = true;
        g.add(leg);
      });

      const padGeo = sharedBox(0.46, 0.02, 0.16);
      [-0.36, 0, 0.36].forEach((a) => {
        const bay = new THREE.Group();
        bay.position.set(0, 0, arcCenterZ);
        bay.rotation.y = -a;
        const mon = mkMonitor(0);
        mon.position.set(0, 0.138, -1.54);
        bay.add(mon);
        const pad = new THREE.Mesh(padGeo, darkMat);
        pad.position.set(0, 0.79, -1.46);
        bay.add(pad);
        g.add(bay);
      });
      return g;
    }
  },
  archive_server: {
    name: 'Memory Server', icon: 'fa-server', price: 2800, seats: 0, dim: [0.9, 0.7],
    factory: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(sharedBox(0.8, 2, 0.6), darkMat); body.position.y = 1; body.castShadow = true; g.add(body);
      const ledGeo = sharedBox(0.6, 0.03, 0.02);
      [0.4, 0.8, 1.2, 1.6].forEach(y => { const led = new THREE.Mesh(ledGeo, screenGlowMat); led.position.set(0, y, 0.31); g.add(led); });
      return g;
    }
  },
  plant_large: { name: 'Large Planter', icon: 'fa-seedling', price: 140, seats: 0, dim: [0.8, 0.8], factory: () => mkPlant(1.8) },
  plant: { name: 'Planter', icon: 'fa-seedling', price: 85, seats: 0, dim: [0.5, 0.5], factory: () => mkPlant(1) },
  pendant: {
    name: 'Pendant Light', icon: 'fa-lightbulb', price: 165, seats: 0, dim: [0.4, 0.4],
    factory: (bc) => {
      const g = new THREE.Group();
      const cord = new THREE.Mesh(sharedCyl(0.012, 0.012, 1.7, 6), darkMat); cord.position.y = 1.15; g.add(cord);
      const shade = new THREE.Mesh(sharedCone(0.22, 0.28, 14, true), getSharedBrandShadeMat(bc));
      shade.position.y = 2.0; shade.userData.brand = true; g.add(shade);
      const ring = new THREE.Mesh(sharedTorus(0.22, 0.015, 6, 16), brassMat);
      ring.rotation.x = Math.PI / 2; ring.position.y = 1.86; g.add(ring);
      // Warm emissive bulb glows via UnrealBloomPass without adding per-fixture PointLights (17x shader bloat saved).
      const bulb = new THREE.Mesh(sharedSphere(0.06, 10, 8), pendantBulbMat);
      bulb.position.y = 1.9; g.add(bulb);
      return g;
    }
  },
  entrance_mat: {
    name: 'Entrance Mat', icon: 'fa-door-open', price: 140, seats: 0, dim: [3.2, 1.8],
    factory: () => {
      const g = new THREE.Group();
      const mat = new THREE.Mesh(sharedBox(3.2, 0.032, 1.8), getSharedEntranceMat());
      mat.position.y = 0.016; mat.receiveShadow = true; g.add(mat);
      return g;
    }
  },
  wall_sconce: {
    name: 'Wall Sconce', icon: 'fa-lightbulb', price: 95, seats: 0, dim: [0.5, 0.3],
    factory: () => {
      const g = new THREE.Group();
      const plate = new THREE.Mesh(sharedBox(0.16, 0.3, 0.04), metalMat); plate.position.set(0, 1.7, 0); g.add(plate);
      const bar = new THREE.Mesh(sharedBox(0.08, 0.22, 0.1), sconceBarMat);
      bar.position.set(0, 1.7, 0.07); g.add(bar);
      return g;
    }
  },
  path_light: {
    name: 'Path Light', icon: 'fa-lamp-street', price: 120, seats: 0, dim: [0.3, 0.3],
    factory: () => {
      const g = new THREE.Group();
      const post = new THREE.Mesh(sharedCyl(0.03, 0.05, 0.9, 8), metalMat); post.position.y = 0.45; post.castShadow = true; g.add(post);
      const cap = new THREE.Mesh(sharedSphere(0.09, 10, 8), pathCapMat);
      cap.position.y = 0.95; g.add(cap);
      return g;
    }
  },
};

for (const def of Object.values(ITEM_CATALOG)) {
  const rawFactory = def.factory;
  def.factory = (...args: Parameters<typeof rawFactory>) => {
    ensureCatalogMats();
    return rawFactory(...args);
  };
}
