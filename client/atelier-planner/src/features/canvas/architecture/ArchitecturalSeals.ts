import * as THREE from 'three';
import { getPBRTextures, type PBRRegistry } from './PBRTextures';
import { glassLibrary } from '../materials/GlassPresets';

export type SealSurfaceMaterialKind =
  | 'oak'
  | 'walnut_floor'
  | 'stone_tile'
  | 'granite'
  | 'sandstone'
  | 'wainscot'
  | 'coping'
  | 'bronze';

export interface ArchitecturalSealMaterials {
  oak: THREE.MeshStandardMaterial;
  walnut_floor: THREE.MeshStandardMaterial;
  stone_tile: THREE.MeshStandardMaterial;
  granite: THREE.MeshStandardMaterial;
  sandstone: THREE.MeshStandardMaterial;
  wainscot: THREE.MeshStandardMaterial;
  coping: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
}

function buildPbrMat(
  kind: keyof PBRRegistry,
  opts: { color: number; roughness: number; metalness?: number },
): THREE.MeshStandardMaterial {
  const registry = getPBRTextures();
  const pbr = registry[kind];
  return new THREE.MeshStandardMaterial({
    color: opts.color,
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: pbr.roughnessMap,
    roughness: opts.roughness,
    metalness: opts.metalness ?? 0.04,
    side: THREE.FrontSide,
  });
}

let cachedMaterials: ArchitecturalSealMaterials | null = null;

/**
 * Shared PBR material library tuned to match `MaterialTheme.ts` triplanar shaders
 * so structural seals blend seamlessly with imported GLB surfaces.
 */
export function getArchitecturalSealMaterials(): ArchitecturalSealMaterials {
  if (cachedMaterials) return cachedMaterials;
  cachedMaterials = {
    oak: buildPbrMat('oak', { color: 0xe6c79c, roughness: 0.56 }),
    walnut_floor: buildPbrMat('walnut', { color: 0x7d583c, roughness: 0.52 }),
    stone_tile: buildPbrMat('stonePath', { color: 0xdedad0, roughness: 0.78 }),
    granite: buildPbrMat('granite', { color: 0x524c48, roughness: 0.56, metalness: 0.08 }),
    sandstone: buildPbrMat('sandstone', { color: 0xf4e8d4, roughness: 0.84 }),
    wainscot: buildPbrMat('walnut', { color: 0x4b2f1e, roughness: 0.48 }),
    coping: buildPbrMat('coping', { color: 0xf0e4cf, roughness: 0.76 }),
    bronze: glassLibrary.bronzeFrameMat,
  };
  return cachedMaterials;
}

/**
 * World-planar UVs for any axis-aligned `BoxGeometry` so procedural seals align
 * continuously with existing floor plank runs, stone tile grids, and ashlar blocks.
 */
export function applySealWorldPlanarUVs(
  geo: THREE.BufferGeometry,
  cx: number,
  cy: number,
  cz: number,
  scale = 0.35,
): void {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  if (!pos || !norm || !uv) return;

  for (let i = 0; i < pos.count; i++) {
    const wx = cx + pos.getX(i);
    const wy = cy + pos.getY(i);
    const wz = cz + pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));
    if (ny >= nx && ny >= nz) {
      uv.setXY(i, wx * scale, wz * scale);
    } else if (nx >= nz) {
      uv.setXY(i, wz * scale, wy * scale);
    } else {
      uv.setXY(i, wx * scale, wy * scale);
    }
  }
  uv.needsUpdate = true;
}

function tagSealMesh(mesh: THREE.Mesh, name: string, castShadow: boolean, receiveShadow = true): THREE.Mesh {
  mesh.name = name;
  mesh.userData.isArchitecturalAddition = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

export interface FloorSlabSealSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yTopRel?: number;
  thickness?: number;
  material?: SealSurfaceMaterialKind;
  uvScale?: number;
}

/** Solid flush floor slab spanning exact world XZ bounds with downward structural backing. */
export function addFloorSlabSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: FloorSlabSealSpec,
): THREE.Mesh {
  const w = Math.max(0.02, spec.maxX - spec.minX);
  const d = Math.max(0.02, spec.maxZ - spec.minZ);
  const h = Math.max(0.06, spec.thickness ?? 0.24);
  const yTop = spec.floorY + (spec.yTopRel ?? 0);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = yTop - h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  const uvScale = spec.uvScale ?? (spec.material === 'stone_tile' ? 0.55 : 0.35);
  applySealWorldPlanarUVs(geo, cx, cy, cz, uvScale);
  const mat = mats[spec.material ?? 'oak'];
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `FloorSlabSeal_${spec.id}`, false, true);
  parent.add(mesh);
  return mesh;
}

export interface AnnularFloorSealSpec {
  id: string;
  floorY: number;
  centerX: number;
  centerZ: number;
  innerRadius: number;
  outerRadius: number;
  startAngleRad?: number;
  endAngleRad?: number;
  yTopRel?: number;
  thickness?: number;
  material?: SealSurfaceMaterialKind;
}

/** Curved horizontal slab ring (full ring or arc sector) for circular rotunda transitions. */
export function addAnnularFloorSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: AnnularFloorSealSpec,
): THREE.Mesh {
  const outer = Math.max(0.2, spec.outerRadius);
  const inner = Math.max(0.05, Math.min(outer - 0.05, spec.innerRadius));
  const h = Math.max(0.08, spec.thickness ?? 0.24);
  const shape = new THREE.Shape();

  const isFullCircle =
    spec.startAngleRad === undefined ||
    spec.endAngleRad === undefined ||
    Math.abs(spec.endAngleRad - spec.startAngleRad) >= Math.PI * 1.999;

  if (isFullCircle) {
    shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  } else {
    const a0 = spec.startAngleRad!;
    const a1 = spec.endAngleRad!;
    shape.absarc(0, 0, outer, a0, a1, false);
    shape.lineTo(Math.cos(a1) * inner, Math.sin(a1) * inner);
    shape.absarc(0, 0, inner, a1, a0, true);
    shape.closePath();
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: false,
    curveSegments: 48,
  });
  // ExtrudeGeometry extrudes +Z; rotate -PI/2 around X so extrusion becomes vertical +Y, then place top flush at yTop
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();

  const yBottom = spec.floorY + (spec.yTopRel ?? 0) - h;
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      const wx = spec.centerX + pos.getX(i);
      const wz = spec.centerZ + pos.getZ(i);
      uv.setXY(i, wx * 0.35, wz * 0.35);
    }
    uv.needsUpdate = true;
  }

  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'granite']);
  mesh.position.set(spec.centerX, yBottom, spec.centerZ);
  tagSealMesh(mesh, `FloorSlabSeal_${spec.id}`, false, true);
  parent.add(mesh);
  return mesh;
}

export interface WallSectionSealSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottomYRel?: number;
  topYRel?: number;
  wainscotTopYRel?: number;
  includeCoping?: boolean;
  skipWainscot?: boolean;
}

/**
 * Reconstructs missing structural masonry walls with bottom foundation skirt,
 * matching dark walnut wainscot below `yRel=0.72`, cream sandstone ashlar wall body,
 * and optional top stone coping trim.
 */
export function addWallSectionWithWainscotSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: WallSectionSealSpec,
): THREE.Group {
  const g = new THREE.Group();
  g.name = `WallCornerSeal_${spec.id}`;
  g.userData.isArchitecturalAddition = true;

  const w = Math.max(0.04, spec.maxX - spec.minX);
  const d = Math.max(0.04, spec.maxZ - spec.minZ);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;
  const bottomYRel = spec.bottomYRel ?? -0.25;
  const topYRel = spec.topYRel ?? 3.60;
  const wainscotTop = spec.skipWainscot ? bottomYRel : Math.min(topYRel, spec.wainscotTopYRel ?? 0.72);

  if (!spec.skipWainscot && wainscotTop > bottomYRel + 0.02) {
    const wh = wainscotTop - bottomYRel;
    const wy = spec.floorY + bottomYRel + wh * 0.5;
    const wGeo = new THREE.BoxGeometry(w, wh, d);
    applySealWorldPlanarUVs(wGeo, cx, wy, cz, 0.38);
    const wMesh = new THREE.Mesh(wGeo, mats.wainscot);
    wMesh.position.set(cx, wy, cz);
    tagSealMesh(wMesh, `BaseboardCorner_${spec.id}`, true, true);
    g.add(wMesh);
  }

  const upperBottom = spec.skipWainscot ? bottomYRel : wainscotTop;
  if (topYRel > upperBottom + 0.02) {
    const uh = topYRel - upperBottom;
    const uy = spec.floorY + upperBottom + uh * 0.5;
    const uGeo = new THREE.BoxGeometry(w, uh, d);
    applySealWorldPlanarUVs(uGeo, cx, uy, cz, 0.35);
    const uMesh = new THREE.Mesh(uGeo, mats.sandstone);
    uMesh.position.set(cx, uy, cz);
    tagSealMesh(uMesh, `WallEndCap_${spec.id}`, true, true);
    g.add(uMesh);
  }

  if (spec.includeCoping) {
    const ch = 0.07;
    const cy = spec.floorY + topYRel + ch * 0.5;
    const cGeo = new THREE.BoxGeometry(w + 0.03, ch, d + 0.03);
    applySealWorldPlanarUVs(cGeo, cx, cy, cz, 0.35);
    const cMesh = new THREE.Mesh(cGeo, mats.coping);
    cMesh.position.set(cx, cy, cz);
    tagSealMesh(cMesh, `WallCopingSeal_${spec.id}`, true, true);
    g.add(cMesh);
  }

  parent.add(g);
  return g;
}

export interface BaseboardRunSealSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottomYRel?: number;
  topYRel?: number;
  material?: SealSurfaceMaterialKind;
}

/** Continuous solid baseboard/shoe molding sealing lower wall-to-floor perimeter joints. */
export function addBaseboardRunSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: BaseboardRunSealSpec,
): THREE.Mesh {
  const w = Math.max(0.03, spec.maxX - spec.minX);
  const d = Math.max(0.03, spec.maxZ - spec.minZ);
  const bRel = spec.bottomYRel ?? -0.20;
  const tRel = spec.topYRel ?? 0.14;
  const h = Math.max(0.04, tRel - bRel);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = spec.floorY + bRel + h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  applySealWorldPlanarUVs(geo, cx, cy, cz, 0.42);
  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'wainscot']);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `BaseboardCorner_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface PillarBasePlinthSpec {
  id: string;
  floorY: number;
  cx: number;
  cz: number;
  width: number;
  depth: number;
  bottomYRel?: number;
  topYRel?: number;
  material?: SealSurfaceMaterialKind;
}

/** Architectural column plinth collar seating structural piers firmly into floor slab. */
export function addPillarBasePlinthSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: PillarBasePlinthSpec,
): THREE.Mesh {
  const bRel = spec.bottomYRel ?? -0.28;
  const tRel = spec.topYRel ?? 0.20;
  const h = Math.max(0.05, tRel - bRel);
  const cy = spec.floorY + bRel + h * 0.5;
  const geo = new THREE.BoxGeometry(spec.width, h, spec.depth);
  applySealWorldPlanarUVs(geo, spec.cx, cy, spec.cz, 0.40);
  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'wainscot']);
  mesh.position.set(spec.cx, cy, spec.cz);
  tagSealMesh(mesh, `PillarBaseConnection_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface GlassChannelTrackSpec {
  id: string;
  floorY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottomYRel?: number;
  topYRel?: number;
}

/** Heavy anodized bronze floor track & junction closure under interior glass partitions. */
export function addGlassFrameJunctionSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: GlassChannelTrackSpec,
): THREE.Mesh {
  const w = Math.max(0.04, spec.maxX - spec.minX);
  const d = Math.max(0.04, spec.maxZ - spec.minZ);
  const bRel = spec.bottomYRel ?? -0.18;
  const tRel = spec.topYRel ?? 0.065;
  const h = Math.max(0.04, tRel - bRel);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = spec.floorY + bRel + h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, mats.bronze);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `GlassFrameJunction_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface FoundationSkirtSpec {
  id: string;
  bottomY: number;
  topY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  material?: SealSurfaceMaterialKind;
}

/** Structural vertical masonry fascia closing open undersides beneath exterior terraces and slabs. */
export function addFoundationSkirtSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: FoundationSkirtSpec,
): THREE.Mesh {
  const w = Math.max(0.05, spec.maxX - spec.minX);
  const d = Math.max(0.05, spec.maxZ - spec.minZ);
  const h = Math.max(0.08, spec.topY - spec.bottomY);
  const cx = (spec.minX + spec.maxX) * 0.5;
  const cy = spec.bottomY + h * 0.5;
  const cz = (spec.minZ + spec.maxZ) * 0.5;

  const geo = new THREE.BoxGeometry(w, h, d);
  applySealWorldPlanarUVs(geo, cx, cy, cz, 0.35);
  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'sandstone']);
  mesh.position.set(cx, cy, cz);
  tagSealMesh(mesh, `FoundationEdge_${spec.id}`, true, true);
  parent.add(mesh);
  return mesh;
}

export interface PolygonFloorSlabSealSpec {
  id: string;
  floorY: number;
  pointsXZ: Array<[number, number]>;
  yTopRel?: number;
  thickness?: number;
  material?: SealSurfaceMaterialKind;
  uvScale?: number;
}

/** Solid flush polygonal floor slab extruded strictly inside diagonal/chamfered wing footprints. */
export function addPolygonFloorSlabSeal(
  parent: THREE.Object3D,
  mats: ArchitecturalSealMaterials,
  spec: PolygonFloorSlabSealSpec,
): THREE.Mesh {
  const pts = spec.pointsXZ;
  const h = Math.max(0.06, spec.thickness ?? 0.38);
  const yBottom = spec.floorY + (spec.yTopRel ?? -0.022) - h;
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], -pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], -pts[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const uvScale = spec.uvScale ?? (spec.material === 'stone_tile' ? 0.55 : 0.35);
  applySealWorldPlanarUVs(geo, 0, yBottom, 0, uvScale);

  const mesh = new THREE.Mesh(geo, mats[spec.material ?? 'oak']);
  mesh.position.set(0, yBottom, 0);
  tagSealMesh(mesh, `FloorSlabSeal_${spec.id}`, false, true);
  parent.add(mesh);
  return mesh;
}
