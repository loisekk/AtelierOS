import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface PBRRegistry {
  sandstone: PBRTextureSet;
  coping: PBRTextureSet;
  stoneDark: PBRTextureSet;
  brainStone: PBRTextureSet;
  oak: PBRTextureSet;
  walnut: PBRTextureSet;
  fabric: PBRTextureSet;
  grass: PBRTextureSet;
  stonePath: PBRTextureSet;
  foliage: PBRTextureSet;
  soil: PBRTextureSet;
  granite: PBRTextureSet;
}

type TextureKind = keyof PBRRegistry;

interface TextureSpec {
  repeat: number;
  fallbackColor: string;
  fallbackRoughness: number;
}

const TEXTURE_SPECS: Record<TextureKind, TextureSpec> = {
  sandstone: { repeat: 1, fallbackColor: '#CEAE8A', fallbackRoughness: 0.84 },
  coping: { repeat: 1, fallbackColor: '#DCC09C', fallbackRoughness: 0.78 },
  stoneDark: { repeat: 1, fallbackColor: '#58483E', fallbackRoughness: 0.86 },
  brainStone: { repeat: 1, fallbackColor: '#38274E', fallbackRoughness: 0.66 },
  oak: { repeat: 1, fallbackColor: '#C08654', fallbackRoughness: 0.62 },
  walnut: { repeat: 1, fallbackColor: '#5C3C2C', fallbackRoughness: 0.56 },
  fabric: { repeat: 2, fallbackColor: '#473D39', fallbackRoughness: 0.90 },
  grass: { repeat: 10, fallbackColor: '#4E743D', fallbackRoughness: 0.88 },
  stonePath: { repeat: 1, fallbackColor: '#A89A86', fallbackRoughness: 0.88 },
  foliage: { repeat: 1, fallbackColor: '#4B7B42', fallbackRoughness: 0.86 },
  soil: { repeat: 4, fallbackColor: '#3F2D21', fallbackRoughness: 0.90 },
  granite: { repeat: 2, fallbackColor: '#757068', fallbackRoughness: 0.84 },
};

let cachedRegistry: PBRRegistry | null = null;
let readyPromise: Promise<void> | null = null;
const readyCallbacks = new Set<() => void>();

function createSolidPlaceholder(fillStyle: string): HTMLCanvasElement | undefined {
  if (typeof document === 'undefined') return undefined;
  const c = document.createElement('canvas');
  c.width = 2;
  c.height = 2;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = fillStyle;
    ctx.fillRect(0, 0, 2, 2);
  }
  return c;
}

function createStreamingTexture(
  url: string,
  repeat: number,
  fallbackColor: string,
  isColorMap: boolean,
  pendingLoads: Array<Promise<void>>,
): THREE.Texture {
  const placeholder = createSolidPlaceholder(fallbackColor);
  const tex = new THREE.Texture<HTMLCanvasElement | HTMLImageElement | undefined>(placeholder);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 2;
  tex.colorSpace = isColorMap ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.userData.sharedPBR = true;
  tex.needsUpdate = true;

  if (typeof Image !== 'undefined') {
    const p = new Promise<void>((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        // Update image only if registry has not been disposed while fetching
        if (cachedRegistry) {
          tex.image = img;
          tex.needsUpdate = true;
        }
        resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
    });
    pendingLoads.push(p);
  }
  return tex;
}

function buildRegistry(): PBRRegistry {
  const pendingLoads: Array<Promise<void>> = [];
  const entries = (Object.keys(TEXTURE_SPECS) as TextureKind[]).map((kind) => {
    const spec = TEXTURE_SPECS[kind];
    const roughHex = Math.max(0, Math.min(255, Math.round(spec.fallbackRoughness * 255)))
      .toString(16)
      .padStart(2, '0');
    const base = `/assets/textures/pbr/${kind}`;
    const set: PBRTextureSet = {
      map: createStreamingTexture(`${base}_map.webp`, spec.repeat, spec.fallbackColor, true, pendingLoads),
      normalMap: createStreamingTexture(`${base}_normal.webp`, spec.repeat, '#8080ff', false, pendingLoads),
      roughnessMap: createStreamingTexture(
        `${base}_rough.webp`,
        spec.repeat,
        `#${roughHex}${roughHex}${roughHex}`,
        false,
        pendingLoads,
      ),
    };
    return [kind, set] as const;
  });

  const reg = Object.fromEntries(entries) as unknown as PBRRegistry;
  readyPromise = Promise.all(pendingLoads).then(() => {
    for (const cb of readyCallbacks) cb();
  });
  return reg;
}

/**
 * Returns lazy singleton PBR texture sets backed by pre-baked WebP maps loaded
 * asynchronously off the startup hot path (zero runtime pixel synthesis).
 */
export function getPBRTextures(): PBRRegistry {
  if (!cachedRegistry) {
    cachedRegistry = buildRegistry();
  }
  return cachedRegistry;
}

/** Kick off asynchronous WebP decoding in parallel with GLB download. */
export function preloadPBRTextures(): Promise<void> {
  getPBRTextures();
  return readyPromise ?? Promise.resolve();
}

export function whenPBRTexturesReady(): Promise<void> {
  return readyPromise ?? Promise.resolve();
}

export function onPBRTexturesLoaded(cb: () => void): () => void {
  readyCallbacks.add(cb);
  return () => {
    readyCallbacks.delete(cb);
  };
}

export function disposePBRTextures(): void {
  if (!cachedRegistry) return;
  Object.values(cachedRegistry).forEach((set: PBRTextureSet) => {
    set.map.dispose();
    set.normalMap.dispose();
    set.roughnessMap.dispose();
  });
  cachedRegistry = null;
  readyPromise = null;
  readyCallbacks.clear();
}
