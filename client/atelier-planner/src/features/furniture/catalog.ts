import * as THREE from 'three';
import type { Catalog } from '../ai-agents/types';
import { AtelierWarmMaterials } from '../canvas/architecture/MaterialTheme';
import { createAgentAvatar } from './factories/avatars';

// Shared PBR Architectural Furniture Materials (from MaterialTheme registry)
const oakMat = AtelierWarmMaterials.deskTop;
const boardSurfaceMat = AtelierWarmMaterials.boardSurface;
const darkMat = new THREE.MeshStandardMaterial({ color: 0x26211F, roughness: 0.42, metalness: 0.65, envMapIntensity: 0.45 });
const metalMat = AtelierWarmMaterials.metal;
const brassMat = AtelierWarmMaterials.brass;
const fabricMat = AtelierWarmMaterials.fabric;
const chairMat = AtelierWarmMaterials.chair;
const woodDarkMat = AtelierWarmMaterials.woodDark;
const tableMat = AtelierWarmMaterials.table;
const potMat = AtelierWarmMaterials.pot;
const screenGlowMat = AtelierWarmMaterials.screen;
const bookMats = [0x824334, 0x5D3E2D, 0x4E6851, 0x3D5573, 0xA67546, 0x6F4660].map(
  c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.84 }),
);
const greenMats = [0x35643A, 0x467B48, 0x588C52].map(c => {
  const m = AtelierWarmMaterials.plant.clone();
  m.color.setHex(c);
  return m;
});

function mkChair(tallExecutive = false): THREE.Group {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.5), chairMat);
  seat.position.y = 0.44;
  seat.castShadow = true;
  seat.receiveShadow = true;
  g.add(seat);
  const backH = tallExecutive ? 0.74 : 0.58;
  const backY = tallExecutive ? 0.80 : 0.72;
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, backH, 0.06), chairMat);
  back.position.set(0, backY, 0.25);
  back.rotation.x = -0.1;
  back.castShadow = true;
  g.add(back);
  if (tallExecutive) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.07), chairMat);
    head.position.set(0, 1.22, 0.22);
    head.castShadow = true;
    g.add(head);
    for (const ax of [-0.26, 0.26]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.34), brassMat);
      arm.position.set(ax, 0.62, 0.04);
      g.add(arm);
    }
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.40, 8), metalMat);
  pole.position.y = 0.22;
  g.add(pole);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 16), metalMat);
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
  avatar.position.set(0, 0, 0); // Bone_Root sole touches floor y = 0 directly
  avatar.rotation.y = Math.PI;   // +Z forward faces -Z (monitors)
  avatar.userData.isAgent = true;
  avatar.userData.agentRole = role;
  g.add(avatar);
  return g;
}

function mkMonitor(x: number): THREE.Group {
  const g = new THREE.Group();
  // Weighted steel tabletop base plate + machined riser column + rear VESA bracket (no floating stems)
  const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.125, 0.018, 16), metalMat);
  basePlate.position.set(x, 0.648, -0.2);
  basePlate.castShadow = true;
  basePlate.receiveShadow = true;
  g.add(basePlate);
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.34, 10), metalMat);
  stand.position.set(x, 0.82, -0.205);
  stand.castShadow = true;
  g.add(stand);
  const vesaArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.03), metalMat);
  vesaArm.position.set(x, 0.99, -0.22);
  g.add(vesaArm);
  const screen = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.35, 0.02), screenGlowMat.clone()); screen.position.set(x, 0.99, -0.2);
  screen.userData.isScreen = true;
  screen.userData.screenType = 'terminal'; g.add(screen);
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.38, 0.014), darkMat); bezel.position.set(x, 0.99, -0.212); g.add(bezel);
  return g;
}

function mkDeskBody(): THREE.Group {
  const g = new THREE.Group();
  // Left & right drawer pedestals with an open knee-well so seated legs never clip the desk.
  [-0.66, 0.66].forEach(x => {
    const ped = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.58, 0.74), woodDarkMat);
    ped.position.set(x, 0.29, 0);
    ped.castShadow = true;
    ped.receiveShadow = true;
    g.add(ped);
  });
  const modesty = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.44, 0.04), woodDarkMat);
  modesty.position.set(0, 0.36, -0.34);
  modesty.castShadow = true;
  modesty.receiveShadow = true;
  g.add(modesty);
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.05, 0.82), oakMat);
  top.position.y = 0.615;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);
  const kb = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 0.15), darkMat);
  kb.position.set(0, 0.65, 0.1);
  g.add(kb);
  return g;
}

function mkPlant(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.27 * scale, 0.20 * scale, 0.4 * scale, 14), potMat);
  pot.position.y = 0.2 * scale; pot.castShadow = true; pot.receiveShadow = true; g.add(pot);
  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * scale, 0.24 * scale, 0.04 * scale, 12), woodDarkMat);
  soil.position.y = 0.39 * scale; g.add(soil);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.038 * scale, 0.052 * scale, 0.56 * scale, 7), woodDarkMat);
  trunk.position.y = 0.64 * scale; trunk.castShadow = true; g.add(trunk);
  const canopyOffsets: Array<[number, number, number, number]> = [
    [0, 1.06, 0, 0.34],
    [-0.14, 0.94, 0.10, 0.24],
    [0.14, 0.96, -0.09, 0.25],
    [0.04, 1.24, 0.03, 0.22],
  ];
  canopyOffsets.forEach(([ox, oy, oz, rad], idx) => {
    const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(rad * scale, 1), greenMats[idx % greenMats.length]);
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
  // v4.2 — AGENT BODY ONLY: hiring spawns the seated humanoid itself, never a
  // bundled workstation (desks already exist from the layout — no duplicates).
  // Spawn point = wherever the CEO points. userData.isAgent/agentRole let the
  // engine's click-picking treat agents specially (always selectable, never
  // draggable furniture). Avatar is rotated π so its face/eyes look at the
  // desk-side (−z of its parent group = where monitors sit at −0.2).
  frontend_desk: {
    name: 'Frontend Engineer', icon: 'fa-code', price: 0, seats: 0, dim: [0.5, 0.5], role: 'Frontend',
    factory: (bc) => mkAgentSeatGroup(bc, 'Frontend'),
  },
  backend_desk: {
    name: 'Backend Engineer', icon: 'fa-server', price: 0, seats: 0, dim: [0.5, 0.5], role: 'Backend',
    factory: (bc) => mkAgentSeatGroup(bc, 'Backend'),
  },
  qa_desk: {
    name: 'QA Engineer', icon: 'fa-bug', price: 0, seats: 0, dim: [0.5, 0.5], role: 'QA',
    factory: (bc) => mkAgentSeatGroup(bc, 'QA'),
  },
  ceo_desk: {
    name: 'Chief Executive Officer', icon: 'fa-crown', price: 0, seats: 0, dim: [0.5, 0.5], role: 'CEO',
    factory: (bc) => mkAgentSeatGroup(bc, 'CEO'),
  },
  research_desk: {
    name: 'Research Scientist', icon: 'fa-flask', price: 0, seats: 0, dim: [0.5, 0.5], role: 'Research',
    factory: (bc) => mkAgentSeatGroup(bc, 'Research'),
  },
  operations_desk: {
    name: 'Operations Lead', icon: 'fa-sliders', price: 0, seats: 0, dim: [0.5, 0.5], role: 'Operations',
    factory: (bc) => mkAgentSeatGroup(bc, 'Operations'),
  },
  design_desk: {
    name: 'Product Designer', icon: 'fa-palette', price: 0, seats: 0, dim: [0.5, 0.5], role: 'Design',
    factory: (bc) => mkAgentSeatGroup(bc, 'Design'),
  },
  receptionist_desk: {
    name: 'Receptionist', icon: 'fa-bell-concierge', price: 0, seats: 0, dim: [0.5, 0.5], role: 'Receptionist',
    factory: (bc) => mkAgentSeatGroup(bc, 'Receptionist'),
  },

  // --- OFFICE FURNITURE ---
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
      const top = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.06, 1.7), tableMat); top.position.y = 0.74; top.castShadow = true; g.add(top);
      [-2.0, 2.0].forEach(x => { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.72, 1.4), woodDarkMat); leg.position.set(x, 0.36, 0); leg.castShadow = true; g.add(leg); });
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
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.05, 0.85), oakMat); top.position.y = 0.74; top.castShadow = true; top.receiveShadow = true; g.add(top);
      [[-0.72, -0.35], [0.72, -0.35], [-0.72, 0.35], [0.72, 0.35]].forEach(([x, z]) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.74, 0.05), woodDarkMat); leg.position.set(x, 0.37, z); leg.castShadow = true; g.add(leg);
      });
      return g;
    }
  },
  round_table: {
    name: 'Round Table', icon: 'fa-circle', price: 480, seats: 0, dim: [1.2, 1.2],
    factory: () => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.04, 32), oakMat); top.position.y = 0.74; top.castShadow = true; g.add(top);
      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.74, 12), metalMat); pedestal.position.y = 0.37; g.add(pedestal);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 16), darkMat); base.position.y = 0.015; g.add(base);
      return g;
    }
  },
  chair: { name: 'Office Chair', icon: 'fa-chair', price: 95, seats: 1, dim: [0.45, 0.45], factory: () => mkChair() },
  laptop: {
    name: 'Laptop', icon: 'fa-laptop', price: 180, seats: 0, dim: [0.35, 0.25],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.24), darkMat); base.position.y = 0.01; base.castShadow = true; g.add(base);
      const scr = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.015), screenGlowMat); scr.position.set(0, 0.11, -0.12); scr.rotation.x = -0.3; g.add(scr);
      return g;
    }
  },
  wall_screen: {
    name: 'TV Wall Screen', icon: 'fa-tv', price: 1200, seats: 0, dim: [2.75, 0.2],
    factory: () => {
      const g = new THREE.Group();
      // Heavy architectural VESA wall anchor plate + twin cantilevered arms extending to flush wall contact
      const wallPlate = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.36, 0.032), metalMat);
      wallPlate.position.set(0, 1.48, -0.095);
      wallPlate.castShadow = true;
      g.add(wallPlate);
      const mountRail = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.22, 0.065), metalMat);
      mountRail.position.set(0, 1.48, -0.052);
      g.add(mountRail);
      [-0.58, 0.58].forEach((bx) => {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.56, 0.075), darkMat);
        arm.position.set(bx, 1.48, -0.055);
        g.add(arm);
      });
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.75, 1.56, 0.07), darkMat);
      frame.position.set(0, 1.48, 0);
      frame.castShadow = true;
      g.add(frame);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.59, 1.42), screenGlowMat.clone());
      scr.position.set(0, 1.48, 0.04);
      scr.userData.isScreen = true;
      scr.userData.screenType = 'room_board';
      g.add(scr);
      return g;
    }
  },
  // --- DISPLAY (v4.2) ---
  // The old big DAG screen was a scene FIXTURE welded to the Command Hub north
  // wall (ScreenManager.createDAGScreen): unmovable, unselectable, unknown to
  // the catalog. Now a real Display item — placeable, movable, rotatable,
  // deletable — that ADOPTS the shared DAG canvas (engine wires it after
  // placement), so every projector streams the live task decomposition.
  projector_screen: {
    name: 'Projector Screen', icon: 'fa-projection-screen', price: 2400, seats: 0, dim: [3.5, 0.85],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.10, 0.68), woodDarkMat);
      base.position.y = 0.05;
      base.castShadow = true;
      base.receiveShadow = true;
      g.add(base);
      [-1.25, 1.25].forEach(x => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.24, 0.12), metalMat);
        leg.position.set(x, 1.12, -0.065);
        leg.castShadow = true;
        g.add(leg);
        const footGusset = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.56), metalMat);
        footGusset.position.set(x, 0.12, -0.02);
        footGusset.castShadow = true;
        g.add(footGusset);
      });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.09, 0.14), metalMat);
      beam.position.set(0, 0.74, -0.02);
      beam.castShadow = true;
      g.add(beam);
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.09, 0.11), metalMat);
      topBeam.position.set(0, 2.18, -0.06);
      topBeam.castShadow = true;
      g.add(topBeam);
      const backShroud = new THREE.Mesh(new THREE.BoxGeometry(3.38, 1.80, 0.03), darkMat);
      backShroud.position.set(0, 1.66, -0.055);
      backShroud.castShadow = true;
      g.add(backShroud);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(3.45, 1.88, 0.09), new THREE.MeshStandardMaterial({ color: 0x292827, roughness: 0.4, metalness: 0.6 }));
      frame.position.set(0, 1.66, 0);
      frame.castShadow = true;
      g.add(frame);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.25, 1.68), new THREE.MeshBasicMaterial({ color: 0x0A0A12, transparent: true, side: THREE.DoubleSide }));
      scr.position.set(0, 1.66, 0.055);
      scr.userData.isScreen = true;
      scr.userData.screenType = 'dag';   // engine adopts the shared DAG canvas
      g.add(scr);
      return g;
    }
  },
  whiteboard: {
    name: 'Whiteboard', icon: 'fa-chalkboard', price: 240, seats: 0, dim: [1.9, 0.5],
    factory: () => {
      const g = new THREE.Group();
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 0.04), boardSurfaceMat); board.position.y = 1.35; board.castShadow = true; board.receiveShadow = true; g.add(board);
      const rim = new THREE.Mesh(new THREE.BoxGeometry(1.88, 1.18, 0.02), metalMat); rim.position.set(0, 1.35, -0.03); g.add(rim);
      [-0.8, 0.8].forEach(x => { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.35, 8), metalMat); leg.position.set(x, 0.67, -0.05); g.add(leg); });
      return g;
    }
  },
  filing_cabinet: {
    name: 'Filing Cabinet', icon: 'fa-cabinet-filing', price: 310, seats: 0, dim: [0.55, 0.65],
    factory: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, 0.6), metalMat); body.position.y = 0.6; body.castShadow = true; g.add(body);
      [0.25, 0.6, 0.95].forEach(y => {
        const drawer = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.28, 0.03), darkMat); drawer.position.set(0, y, 0.31); g.add(drawer);
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.02), metalMat); handle.position.set(0, y + 0.08, 0.33); g.add(handle);
      });
      return g;
    }
  },
  bookshelf_large: {
    name: 'Library Bookshelf', icon: 'fa-book', price: 680, seats: 0, dim: [1.9, 0.4],
    factory: () => {
      const g = new THREE.Group();
      [-0.92, 0.92].forEach(x => { const side = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.2, 0.35), woodDarkMat); side.position.set(x, 1.1, 0); side.castShadow = true; g.add(side); });
      [0.25, 0.7, 1.15, 1.6, 2.05].forEach(y => { const sh = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.04, 0.32), woodDarkMat); sh.position.y = y; g.add(sh); });
      [0.45, 0.9, 1.35, 1.8].forEach((y, row) => {
        for (let i = 0; i < 7; i++) {
          const book = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.3, 0.22), bookMats[(i + row) % bookMats.length]);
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
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.05, 24), tableMat); top.position.y = 0.74; top.castShadow = true; g.add(top);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.72, 12), metalMat); pole.position.y = 0.36; g.add(pole);
      const c1 = mkChair(); c1.position.set(0, 0, -1.0); c1.rotation.y = Math.PI; g.add(c1);
      const c2 = mkChair(); c2.position.set(0, 0, 1.0); g.add(c2);
      return g;
    }
  },
  lounge_sofa: {
    name: 'Lounge Sofa', icon: 'fa-couch', price: 1450, seats: 3, dim: [2.4, 1.0],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.4, 0.9), fabricMat); base.position.y = 0.25; base.castShadow = true; g.add(base);
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 0.25), fabricMat); back.position.set(0, 0.65, -0.35); back.castShadow = true; g.add(back);
      [-1.1, 1.1].forEach(x => { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.55, 0.9), fabricMat); arm.position.set(x, 0.5, 0); arm.castShadow = true; g.add(arm); });
      return g;
    }
  },
  lounge_chair: {
    name: 'Accent Chair', icon: 'fa-chair', price: 520, seats: 1, dim: [1.1, 1.0],
    factory: () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.4, 0.85), fabricMat); base.position.y = 0.25; base.castShadow = true; g.add(base);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.22), fabricMat); back.position.set(0, 0.65, -0.32); back.castShadow = true; g.add(back);
      return g;
    }
  },
  coffee_table: {
    name: 'Coffee Table', icon: 'fa-circle-dot', price: 260, seats: 0, dim: [1.2, 1.2],
    factory: () => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.05, 24), woodDarkMat); top.position.y = 0.4; top.castShadow = true; g.add(top);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.38, 10), metalMat); pole.position.y = 0.2; g.add(pole);
      return g;
    }
  },
  reception_desk: {
    name: 'Reception Desk', icon: 'fa-bell-concierge', price: 1900, seats: 1, dim: [3.6, 1.9],
    factory: () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 1.05, 24, 1, true, Math.PI * 0.15, Math.PI * 0.7), new THREE.MeshStandardMaterial({ map: AtelierWarmMaterials.woodDark.map, normalMap: AtelierWarmMaterials.woodDark.normalMap, roughnessMap: AtelierWarmMaterials.woodDark.roughnessMap, color: 0xDFC4AE, roughness: 0.62, side: THREE.DoubleSide }));
      body.position.y = 0.52; body.castShadow = true; body.receiveShadow = true; g.add(body);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.06, 24, 1, true, Math.PI * 0.13, Math.PI * 0.74), new THREE.MeshStandardMaterial({ map: AtelierWarmMaterials.coping.map, normalMap: AtelierWarmMaterials.coping.normalMap, roughnessMap: AtelierWarmMaterials.coping.roughnessMap, color: 0xFFF7EA, roughness: 0.80, side: THREE.DoubleSide }));
      top.position.y = 1.07; top.castShadow = true; g.add(top);
      const trim = new THREE.Mesh(new THREE.CylinderGeometry(1.83, 1.83, 0.05, 24, 1, true, Math.PI * 0.14, Math.PI * 0.72), new THREE.MeshStandardMaterial({ color: brassMat.color, roughness: 0.32, metalness: 0.85, side: THREE.DoubleSide }));
      trim.position.y = 0.12; g.add(trim);
      // Inner worktop shelf (y = 0.74) for receptionist keyboard + monitor on +X curve
      const shelfGeo = new THREE.RingGeometry(1.05, 1.76, 20, 1, -Math.PI * 0.34, Math.PI * 0.68);
      const shelf = new THREE.Mesh(shelfGeo, tableMat);
      shelf.rotation.x = -Math.PI / 2;
      shelf.position.y = 0.74;
      shelf.receiveShadow = true;
      g.add(shelf);
      // Integrated reception workstation monitor & keyboard facing -X (toward receptionist at local x=+0.45..+0.75)
      const kb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.42), metalMat);
      kb.position.set(1.22, 0.76, 0);
      g.add(kb);
      const monGroup = mkMonitor(0);
      monGroup.rotation.y = -Math.PI / 2; // local +Z monitor screen faces -X toward seated receptionist
      // Inner worktop shelf top sits at y=0.74; mkMonitor basePlate starts at y=0.64 -> offset y=0.098 seats flush
      monGroup.position.set(1.42, 0.098, 0);
      g.add(monGroup);
      return g;
    }
  },
  waiting_bench: {
    name: 'Waiting Bench', icon: 'fa-bench-tree', price: 380, seats: 3, dim: [2.0, 0.6],
    factory: () => {
      const g = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2, 0.08, 0.5), tableMat); seat.position.y = 0.45; seat.castShadow = true; g.add(seat);
      [-0.9, 0.9].forEach(x => { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.45), metalMat); leg.position.set(x, 0.22, 0); g.add(leg); });
      const back = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 0.06), tableMat); back.position.set(0, 0.75, -0.25); g.add(back);
      return g;
    }
  },
  command_console: {
    name: 'Command Console', icon: 'fa-gauge-high', price: 3200, seats: 3, dim: [4.4, 1.6],
    factory: () => {
      const g = new THREE.Group();
      // Curved cockpit centered around (0, 0, +1.34) wrapping cleanly along -Z (theta = PI)
      const arcCenterZ = 1.34;
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3b302a, roughness: 0.46, metalness: 0.35, side: THREE.DoubleSide });
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.32, metalness: 0.72, side: THREE.DoubleSide });

      const outerShell = new THREE.Mesh(
        new THREE.CylinderGeometry(2.04, 2.08, 0.72, 30, 1, true, Math.PI * 0.67, Math.PI * 0.66),
        bodyMat,
      );
      outerShell.position.set(0, 0.36, arcCenterZ);
      outerShell.castShadow = true;
      outerShell.receiveShadow = true;
      g.add(outerShell);

      const innerApron = new THREE.Mesh(
        new THREE.CylinderGeometry(1.34, 1.36, 0.64, 24, 1, true, Math.PI * 0.69, Math.PI * 0.62),
        trimMat,
      );
      innerApron.position.set(0, 0.40, arcCenterZ);
      innerApron.castShadow = true;
      g.add(innerApron);

      const plinthTrim = new THREE.Mesh(
        new THREE.CylinderGeometry(2.09, 2.11, 0.07, 30, 1, true, Math.PI * 0.67, Math.PI * 0.66),
        trimMat,
      );
      plinthTrim.position.set(0, 0.035, arcCenterZ);
      g.add(plinthTrim);

      // Continuous solid oak crescent tabletop slab (y = 0.72..0.78) + 3 floor-anchored stanchion legs
      const segs = 22;
      const halfSpan = Math.PI * 0.33;
      const rMid = 1.69;
      for (let i = 0; i <= segs; i++) {
        const a = -halfSpan + (i / segs) * (halfSpan * 2);
        const topSeg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.78), oakMat);
        topSeg.position.set(Math.sin(a) * rMid, 0.75, arcCenterZ - Math.cos(a) * rMid);
        topSeg.rotation.y = -a;
        topSeg.castShadow = true;
        topSeg.receiveShadow = true;
        g.add(topSeg);
      }

      [-Math.PI * 0.25, 0, Math.PI * 0.25].forEach((a) => {
        const lx = Math.sin(a) * rMid;
        const lz = arcCenterZ - Math.cos(a) * rMid;
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.03, 14), trimMat);
        foot.position.set(lx, 0.015, lz);
        foot.receiveShadow = true;
        g.add(foot);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.72, 12), trimMat);
        leg.position.set(lx, 0.36, lz);
        leg.castShadow = true;
        g.add(leg);
      });

      // Three radially mounted workstations resting directly onto tabletop (y=0.78) facing the operator at +Z
      [-0.36, 0, 0.36].forEach((a) => {
        const bay = new THREE.Group();
        bay.position.set(0, 0, arcCenterZ);
        bay.rotation.y = -a;
        const mon = mkMonitor(0);
        // mkMonitor basePlate is at y=0.648, z=-0.20 -> +0.138 rests basePlate cleanly on tabletop y=0.78
        mon.position.set(0, 0.138, -1.54);
        bay.add(mon);
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.02, 0.16), darkMat);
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
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2, 0.6), darkMat); body.position.y = 1; body.castShadow = true; g.add(body);
      [0.4, 0.8, 1.2, 1.6].forEach(y => { const led = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.03, 0.02), screenGlowMat); led.position.set(0, y, 0.31); g.add(led); });
      return g;
    }
  },
  plant_large: { name: 'Large Planter', icon: 'fa-seedling', price: 140, seats: 0, dim: [0.8, 0.8], factory: () => mkPlant(1.8) },
  plant: { name: 'Planter', icon: 'fa-seedling', price: 85, seats: 0, dim: [0.5, 0.5], factory: () => mkPlant(1) },
  pendant: {
    name: 'Pendant Light', icon: 'fa-lightbulb', price: 165, seats: 0, dim: [0.4, 0.4],
    factory: (bc) => {
      const g = new THREE.Group();
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.7, 6), darkMat); cord.position.y = 1.15; g.add(cord);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.28, 18, 1, true), new THREE.MeshStandardMaterial({ color: bc, metalness: 0.78, roughness: 0.24, side: THREE.DoubleSide }));
      shade.position.y = 2.0; shade.userData.brand = true; g.add(shade);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.015, 8, 20), brassMat);
      ring.rotation.x = Math.PI / 2; ring.position.y = 1.86; g.add(ring);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 12), new THREE.MeshStandardMaterial({ color: 0xFFF7EA, emissive: 0xFFD9A0, emissiveIntensity: 1.5 }));
      bulb.position.y = 1.9; g.add(bulb);
      const light = new THREE.PointLight(0xFFD9A0, 0.45, 4); light.position.y = 1.8; g.add(light);
      return g;
    }
  },

  // ── Phase 13 — Cinematic Detail items (emissive-only accent lighting:
  // NO new PointLights — UnrealBloom (PostFX) makes them glow for free) ──
  entrance_mat: {
    name: 'Entrance Mat', icon: 'fa-door-open', price: 140, seats: 0, dim: [3.2, 1.8],
    factory: () => {
      const g = new THREE.Group();
      const c = document.createElement('canvas'); c.width = 512; c.height = 256;
      const ctx = c.getContext('2d')!;
      // Clean warm woven charcoal-taupe architectural mat with subtle brass inlay (no floor lettering)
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
      const mat = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 0.032, 1.8),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.94 }),
      );
      mat.position.y = 0.016; mat.receiveShadow = true; g.add(mat);
      return g;
    }
  },
  wall_sconce: {
    name: 'Wall Sconce', icon: 'fa-lightbulb', price: 95, seats: 0, dim: [0.5, 0.3],
    factory: () => {
      const g = new THREE.Group();
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, 0.04), metalMat); plate.position.set(0, 1.7, 0); g.add(plate);
      // Emissive warm bar — bloom does the glow, no PointLight cost.
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.22, 0.1),
        new THREE.MeshStandardMaterial({ color: 0xFFF4E0, emissive: 0xFFD9A0, emissiveIntensity: 1.6, roughness: 0.4 }),
      );
      bar.position.set(0, 1.7, 0.07); g.add(bar);
      return g;
    }
  },
  path_light: {
    name: 'Path Light', icon: 'fa-lamp-street', price: 120, seats: 0, dim: [0.3, 0.3],
    factory: () => {
      const g = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.9, 8), metalMat); post.position.y = 0.45; post.castShadow = true; g.add(post);
      // Emissive cap — glows via PostFX bloom at dusk angles.
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xFFF4E0, emissive: 0xFFD9A0, emissiveIntensity: 1.8, roughness: 0.35 }),
      );
      cap.position.y = 0.95; g.add(cap);
      return g;
    }
  },
};