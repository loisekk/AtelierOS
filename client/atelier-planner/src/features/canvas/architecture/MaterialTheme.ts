import * as THREE from 'three';
import { BRAIN_ANCHOR, ROOM_ZONES } from './SpatialConfig';
import { getPBRTextures } from './PBRTextures';

const M = (color: number, rough = 0.85, metal = 0.0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, envMapIntensity: 0.35, ...extra });

function texturedStd(
  tex: { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture },
  color: number,
  rough = 1.0,
  metal = 0.0,
  normalScale = 0.65,
  extra: THREE.MeshStandardMaterialParameters = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: tex.roughnessMap,
    roughness: rough,
    metalness: metal,
    envMapIntensity: 0.32,
    ...extra,
  });
}

function createMaterialRegistry() {
  const pbr = getPBRTextures();
  return {
    wall:      texturedStd(pbr.sandstone, 0xFFF3E4, 0.92, 0.0, 0.55, { envMapIntensity: 0.25 }),
    wallDark:  texturedStd(pbr.stoneDark, 0xFFFFFF, 0.88, 0.0, 0.60, { envMapIntensity: 0.25 }),
    coping:    texturedStd(pbr.coping, 0xFFF7EA, 0.86, 0.0, 0.50, { envMapIntensity: 0.28 }),
    floor:     texturedStd(pbr.oak, 0xFFFFFF, 0.78, 0.02, 0.55, { envMapIntensity: 0.30 }),
    floorDark: texturedStd(pbr.walnut, 0xFFFFFF, 0.72, 0.03, 0.55, { envMapIntensity: 0.30 }),
    wood:      texturedStd(pbr.oak, 0xE8C8A5, 0.68, 0.02, 0.45),
    woodDark:  texturedStd(pbr.walnut, 0xDFC4AE, 0.64, 0.04, 0.45),
    desk:      texturedStd(pbr.walnut, 0xE2C4AE, 0.62, 0.05, 0.40),
    deskTop:   texturedStd(pbr.oak, 0xF5DFC4, 0.58, 0.04, 0.35),
    table:     texturedStd(pbr.oak, 0xE8C5A0, 0.64, 0.02, 0.40),
    chair:     texturedStd(pbr.fabric, 0xD2C7C0, 0.92, 0.03, 0.45),
    fabric:    texturedStd(pbr.fabric, 0xE5D8CE, 0.95, 0.0, 0.50),
    metal:     M(0x3D3632, 0.36, 0.82, { envMapIntensity: 0.65 }),
    brass:     M(0xB88A4C, 0.32, 0.85, { envMapIntensity: 0.70 }),
    boardSurface: M(0xEAE3D7, 0.88, 0.0, { envMapIntensity: 0.20 }),
    glass:     new THREE.MeshPhysicalMaterial({ color: 0xBDD0DC, transparent: true, opacity: 0.36, roughness: 0.10, metalness: 0.08, clearcoat: 0.6, envMapIntensity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
    screen:    M(0x07131A, 0.25, 0.35, { emissive: 0x5FE7F2, emissiveIntensity: 0.9, envMapIntensity: 0.5 }),
    brain:     M(0x7F5BB2, 0.26, 0.35, { emissive: 0xA75FFF, emissiveIntensity: 1.25, envMapIntensity: 0.65 }),
    brainStone: texturedStd(pbr.brainStone, 0xFFFFFF, 0.72, 0.08, 0.65),
    plant:     texturedStd(pbr.foliage, 0xDCECC8, 0.88, 0.0, 0.45),
    pot:       texturedStd(pbr.stoneDark, 0xD48358, 0.82, 0.0, 0.35),
    stone:     texturedStd(pbr.stonePath, 0xF0E6D8, 0.88, 0.0, 0.60, { envMapIntensity: 0.28 }),
    default:   texturedStd(pbr.sandstone, 0xE6D1B8, 0.85, 0.0, 0.40),
    painted:   new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.84, metalness: 0.02, envMapIntensity: 0.28 }),
  };
}

let cachedMaterials: ReturnType<typeof createMaterialRegistry> | null = null;

/** Lazily instantiate shared PBR material presets on first 3D scene usage. */
export function getAtelierWarmMaterials() {
  if (!cachedMaterials) {
    cachedMaterials = createMaterialRegistry();
  }
  return cachedMaterials;
}

export function hasAtelierWarmMaterials(): boolean {
  return cachedMaterials !== null;
}

export function disposeAtelierWarmMaterials(): void {
  if (!cachedMaterials) return;
  for (const mat of Object.values(cachedMaterials)) {
    mat.dispose();
  }
  cachedMaterials = null;
}

export type AtelierMaterialRegistry = ReturnType<typeof createMaterialRegistry>;

const BOOK_MATS = [0x824334, 0x5D3E2D, 0x4E6851, 0x3D5573, 0xA67546, 0x6F4660].map(c => M(c, 0.82));

// [castShadow, receiveShadow] per role — glass/screens/floors/tiny props never cast solid shadows
const SHADOW_POLICY: Record<string, [boolean, boolean]> = {
  glass: [false, false],
  screen: [false, true],
  floor: [false, true],
  floorDark: [false, true],
  book: [false, true],
  pot: [false, true],
  plant: [false, true],
};

const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

function classify(name: string): string | null {
  if (/brain|neuron|neural|core_/.test(name)) return 'brain';
  if (/monitor|screen|display|tv|panel_led|led/.test(name)) return 'screen';
  if (/glass|window/.test(name)) return 'glass';
  if (/plant|leaf|foliage/.test(name)) return 'plant';
  if (/pot|planter/.test(name)) return 'pot';
  if (/book/.test(name)) return 'book';
  if (/sofa|couch|lounge|cushion/.test(name)) return 'fabric';
  if (/chair|seat|stool/.test(name)) return 'chair';
  if (/desk|counter|reception/.test(name)) return 'desk';
  if (/table/.test(name)) return 'table';
  if (/shelf|cabinet|wardrobe|locker/.test(name)) return 'woodDark';
  if (/door/.test(name)) return 'woodDark';
  if (/metal|frame|leg|handle|trim|rail/.test(name)) return 'metal';
  if (/floor|ground|carpet|rug/.test(name)) return 'floor';
  if (/wall|ceiling|column|beam|partition|roof|facade/.test(name)) return 'wall';
  if (/wood|oak|walnut/.test(name)) return 'wood';
  return null;
}

/**
 * World-space triplanar + room-aware PBR shader for the merged Tripo GLB building.
 * Why triplanar instead of raw TEXCOORD_0:
 *   Tripo auto-generated 1000+ micro UV islands with random orientations, so direct
 *   UV tiling twists wood/stone grains across every triangle. World-space triplanar
 *   projection yields uniform texel density, crisp oak/walnut planks, sandstone
 *   masonry courses, coping caps, wainscot trim, dark stone foundation, Brain Core
 *   violet stonework, AND uses the baked Tripo luminance to preserve window frames
 *   and crevice AO.
 */
function createBuildingPBRMaterial(
  origMap: THREE.Texture | null,
  floorY: number,
  brainCenter: THREE.Vector3,
  brainRadius: number,
  options?: MaterialThemeOptions,
): THREE.MeshStandardMaterial {
  const pbr = getPBRTextures();
  const aiClub = ROOM_ZONES.find(z => z.id === 'ai_club');
  const reception = ROOM_ZONES.find(z => z.id === 'reception');

  if (origMap) {
    origMap.colorSpace = THREE.SRGBColorSpace;
    origMap.needsUpdate = true;
  }

  const mat = new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    map: origMap,
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.26,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorY = { value: floorY };
    shader.uniforms.uBrainCenter = { value: new THREE.Vector2(brainCenter.x, brainCenter.z) };
    shader.uniforms.uBrainRadius = { value: brainRadius };
    shader.uniforms.uAiClubBounds = {
      value: new THREE.Vector4(aiClub?.minX ?? 1, aiClub?.maxX ?? 22.5, aiClub?.minZ ?? -16.5, aiClub?.maxZ ?? -8),
    };
    shader.uniforms.uRecBounds = {
      value: new THREE.Vector4(reception?.minX ?? 15, reception?.maxX ?? 22.5, reception?.minZ ?? -7.5, reception?.maxZ ?? 7.5),
    };
    shader.uniforms.uHasTripoMap = { value: origMap ? 1.0 : 0.0 };
    shader.uniforms.uEnableNormalDetail = mat.userData.uEnableNormalDetail as THREE.IUniform<number>;
    shader.uniforms.uSandMap = { value: pbr.sandstone.map };
    shader.uniforms.uSandNorm = { value: pbr.sandstone.normalMap };
    shader.uniforms.uCopingMap = { value: pbr.coping.map };
    shader.uniforms.uOakMap = { value: pbr.oak.map };
    shader.uniforms.uOakNorm = { value: pbr.oak.normalMap };
    shader.uniforms.uWalnutMap = { value: pbr.walnut.map };
    shader.uniforms.uStoneDarkMap = { value: pbr.stoneDark.map };
    shader.uniforms.uBrainMap = { value: pbr.brainStone.map };
    shader.uniforms.uStonePathMap = { value: pbr.stonePath.map };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAtelierWorldPos;
varying vec3 vAtelierWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 atelierWp = modelMatrix * vec4( transformed, 1.0 );
vAtelierWorldPos = atelierWp.xyz;
vAtelierWorldNorm = normalize( mat3( modelMatrix ) * objectNormal );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAtelierWorldPos;
varying vec3 vAtelierWorldNorm;
uniform float uFloorY;
uniform vec2 uBrainCenter;
uniform float uBrainRadius;
uniform vec4 uAiClubBounds;
uniform vec4 uRecBounds;
uniform float uHasTripoMap;
uniform float uEnableNormalDetail;
uniform sampler2D uSandMap;
uniform sampler2D uSandNorm;
uniform sampler2D uCopingMap;
uniform sampler2D uOakMap;
uniform sampler2D uOakNorm;
uniform sampler2D uWalnutMap;
uniform sampler2D uStoneDarkMap;
uniform sampler2D uBrainMap;
uniform sampler2D uStonePathMap;

vec2 pickPlanarUV(vec3 wp, vec3 n, float scale) {
  vec3 an = abs(n);
  if (an.y >= an.x && an.y >= an.z) return wp.xz * scale;
  if (an.x >= an.z) return wp.zy * scale;
  return wp.xy * scale;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 aPos = vAtelierWorldPos;
vec3 aNorm = normalize(vAtelierWorldNorm);
float yRel = aPos.y - uFloorY;
float tripoLum = uHasTripoMap > 0.5 ? dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)) : 0.65;

float distBrain = length(aPos.xz - uBrainCenter);
float inBrain = 1.0 - smoothstep(uBrainRadius - 0.6, uBrainRadius + 0.4, distBrain);
float inAiClub = step(uAiClubBounds.x, aPos.x) * step(aPos.x, uAiClubBounds.y)
               * step(uAiClubBounds.z, aPos.z) * step(aPos.z, uAiClubBounds.w);
float inRec = step(uRecBounds.x, aPos.x) * step(aPos.x, uRecBounds.y)
            * step(uRecBounds.z, aPos.z) * step(aPos.z, uRecBounds.w);

vec2 wallUv = pickPlanarUV(aPos, aNorm, 0.17);
vec2 normUv = wallUv;
bool sampleOakNorm = false;

vec3 matCol;
float zoneRough = 0.85;
float isWindowRecess = 0.0;

if (aNorm.y > 0.58) {
  normUv = aPos.xz * 0.28;
  if (yRel < 1.05) {
    sampleOakNorm = true;
    vec3 floorMat;
    if (inBrain > 0.99) {
      floorMat = texture2D(uBrainMap, aPos.xz * 0.22).rgb;
    } else if (inAiClub > 0.99) {
      floorMat = texture2D(uWalnutMap, normUv).rgb;
    } else if (inRec > 0.99) {
      floorMat = texture2D(uStonePathMap, aPos.xz * 0.30).rgb;
    } else {
      floorMat = texture2D(uOakMap, normUv).rgb;
      if (inAiClub > 0.01) floorMat = mix(floorMat, texture2D(uWalnutMap, normUv).rgb, inAiClub);
      if (inRec > 0.01) floorMat = mix(floorMat, texture2D(uStonePathMap, aPos.xz * 0.30).rgb, inRec);
      if (inBrain > 0.01) floorMat = mix(floorMat, texture2D(uBrainMap, aPos.xz * 0.22).rgb, inBrain);
    }
    float daisMask = smoothstep(0.45, 0.65, yRel) * (1.0 - smoothstep(0.88, 1.05, yRel));
    floorMat = mix(floorMat, floorMat * vec3(1.12, 1.02, 1.24), daisMask * inBrain);
    matCol = floorMat;
    zoneRough = mix(0.60, 0.72, max(inBrain, inRec));
  } else if (yRel > 2.2) {
    if (inBrain > 0.99) {
      matCol = texture2D(uBrainMap, aPos.xz * 0.22).rgb * 1.15 * 0.7 + texture2D(uCopingMap, aPos.xz * 0.22).rgb * 0.3;
    } else {
      vec3 copingCol = texture2D(uCopingMap, aPos.xz * 0.22).rgb;
      matCol = inBrain > 0.01
        ? mix(copingCol, texture2D(uBrainMap, aPos.xz * 0.22).rgb * 1.15, inBrain * 0.7)
        : copingCol;
    }
    zoneRough = 0.80;
  } else {
    matCol = texture2D(uCopingMap, aPos.xz * 0.22).rgb * 0.94;
    zoneRough = 0.82;
  }
} else if (aNorm.y < -0.58) {
  matCol = texture2D(uStoneDarkMap, aPos.xz * 0.20).rgb * 1.15;
  zoneRough = 0.90;
} else {
  if (yRel < -0.35) {
    float baseBand = 1.0 - smoothstep(1.2, 2.6, aPos.y);
    if (baseBand >= 0.99) {
      matCol = texture2D(uStoneDarkMap, pickPlanarUV(aPos, aNorm, 0.20)).rgb;
    } else {
      vec3 sandCol = texture2D(uSandMap, wallUv).rgb * 0.95;
      matCol = baseBand > 0.01
        ? mix(sandCol, texture2D(uStoneDarkMap, pickPlanarUV(aPos, aNorm, 0.20)).rgb, baseBand)
        : sandCol;
    }
    float corniceBand = 1.0 - smoothstep(0.0, 0.55, abs(yRel + 0.55));
    if (corniceBand > 0.01) {
      matCol = mix(matCol, texture2D(uCopingMap, pickPlanarUV(aPos, aNorm, 0.22)).rgb, corniceBand * 0.75);
    }
    zoneRough = mix(0.84, 0.88, baseBand);
  } else if (yRel < 0.72) {
    if (inBrain > 0.99) {
      matCol = texture2D(uBrainMap, pickPlanarUV(aPos, aNorm, 0.22)).rgb;
    } else {
      vec3 wainscot = texture2D(uWalnutMap, wallUv).rgb * 1.05;
      matCol = inBrain > 0.01
        ? mix(wainscot, texture2D(uBrainMap, pickPlanarUV(aPos, aNorm, 0.22)).rgb, inBrain)
        : wainscot;
    }
    zoneRough = 0.68;
  } else {
    if (inBrain > 0.01) {
      vec3 sandCol = texture2D(uSandMap, wallUv).rgb;
      matCol = mix(sandCol, texture2D(uBrainMap, pickPlanarUV(aPos, aNorm, 0.22)).rgb * 1.25, inBrain * 0.78);
    } else {
      matCol = texture2D(uSandMap, wallUv).rgb;
    }
    zoneRough = mix(0.86, 0.74, inBrain);
  }

  if (uHasTripoMap > 0.5 && yRel < 4.4) {
    isWindowRecess = 1.0 - smoothstep(0.08, 0.28, tripoLum);
    vec3 windowGlaze = vec3(0.09, 0.13, 0.17);
    matCol = mix(matCol, windowGlaze, isWindowRecess * 0.82);
    zoneRough = mix(zoneRough, 0.24, isWindowRecess * 0.80);
  }
}

float aoMod = mix(0.76, 1.04, smoothstep(0.18, 0.62, tripoLum));
float cornerAo = (abs(aNorm.y) < 0.58 && yRel >= 0.0 && yRel < 0.45) ? mix(0.78, 1.0, yRel / 0.45) : 1.0;
diffuseColor.rgb = matCol * mix(aoMod, 1.0, isWindowRecess * 0.7) * cornerAo;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(zoneRough, 0.18, 0.96);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (uEnableNormalDetail > 0.5) {
  vec3 triNormSample = (sampleOakNorm
    ? texture2D(uOakNorm, normUv).rgb
    : texture2D(uSandNorm, wallUv).rgb) * 2.0 - 1.0;
  vec3 worldPerturb = vec3(triNormSample.x * 0.16, 0.0, triNormSample.y * 0.16);
  normal = normalize(normal + (viewMatrix * vec4(worldPerturb, 0.0)).xyz);
}`,
      );
  };

    const enableNorm = { value: options?.fastPBR ? 0.0 : 1.0 };
    mat.userData.uEnableNormalDetail = enableNorm;
    const shaderTimeoutKey = `atelier-building-pbr-v7-${floorY.toFixed(2)}`;
    mat.customProgramCacheKey = () => shaderTimeoutKey;
  return mat;
}

export interface MaterialThemeOptions {
  softwareRenderer?: boolean;
  fastPBR?: boolean;
}

export function setBuildingNormalDetailEnabled(root: THREE.Object3D, enabled: boolean): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const u = m?.userData?.uEnableNormalDetail as { value: number } | undefined;
      if (u) u.value = enabled ? 1.0 : 0.0;
    }
  });
}

export function applyMaterialTheme(
  model: THREE.Object3D,
  floorY = 10.685,
  options?: MaterialThemeOptions,
) {
  model.updateMatrixWorld(true);

  const brainC = new THREE.Vector3(BRAIN_ANCHOR.x, floorY, BRAIN_ANCHOR.z);
  const brainR = 6.45;

  const modelBox = new THREE.Box3().setFromObject(model);
  const modelSize = modelBox.getSize(new THREE.Vector3());

  let unclassified = 0; const samples: string[] = [];
  const _box = new THREE.Box3(); const _size = new THREE.Vector3(); const _wp = new THREE.Vector3();

  model.traverse(node => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const name = (mesh.name || '').toLowerCase();
    let role = classify(name);

    if (!role) {
      _box.setFromObject(mesh); _box.getSize(_size); mesh.getWorldPosition(_wp);
      const isBigMerged = _size.x > modelSize.x * 0.6 && _size.z > modelSize.z * 0.6;
      if (isBigMerged) {
        const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const origMap = origMat && 'map' in origMat ? (origMat as THREE.MeshStandardMaterial).map : null;
        if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
        if (options?.softwareRenderer) {
          if (origMap) {
            origMap.colorSpace = THREE.SRGBColorSpace;
            origMap.needsUpdate = true;
          }
          mesh.material = new THREE.MeshLambertMaterial({
            color: origMap ? 0xFFFFFF : 0xE6D1B8,
            map: origMap,
            side: THREE.DoubleSide,
          });
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          return;
        }
        mesh.material = createBuildingPBRMaterial(origMap, floorY, brainC, brainR, options);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return;
      }
      const flat = _size.y < 0.15 && _size.x * _size.z > 4;
      if (flat && _box.min.y < floorY + 0.35) role = 'floor';
      else if (flat && _box.min.y > floorY + 1.8) role = 'wall';
      else if (Math.min(_size.x, _size.z) < 0.35 && _size.y > 1.5 && Math.max(_size.x, _size.z) > 2) role = 'wall';
      else if (_size.y < 0.9 && _size.x > 1.2 && _size.z > 0.5 && _wp.y > floorY + 0.3 && _wp.y < floorY + 0.9) role = 'desk';
    }

    if (!role) {
      role = 'default'; unclassified++;
      if (samples.length < 12 && name) samples.push(name);
    }

    mesh.material = role === 'book'
      ? BOOK_MATS[hash(mesh.name) % BOOK_MATS.length]
      : (getAtelierWarmMaterials() as Record<string, THREE.Material>)[role];
    const [cast, recv] = options?.softwareRenderer ? [false, false] : (SHADOW_POLICY[role] ?? [true, true]);
    mesh.castShadow = cast; mesh.receiveShadow = recv;
  });

  console.log(`Material Theme v4 applied (PBR triplanar + baked window/AO detail + Brain Core zone @ floorY=${floorY.toFixed(3)}). Unclassified: ${unclassified}`,
    samples.length ? `Rename these meshes for better mapping: ${samples.join(', ')}` : '');
}
