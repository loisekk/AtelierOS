import * as THREE from '../client/atelier-planner/node_modules/three/build/three.module.js';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const TEX_SIZE = 512;

function hash2d(x: number, y: number, seed = 17): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function makeTexture(
  drawColor: (ctx: CanvasRenderingContext2D, size: number) => void,
  drawHeight: (height: Float32Array, rough: Float32Array, size: number) => void,
  repeat = 1,
  normalStrength = 2.2,
): PBRTextureSet {
  const size = TEX_SIZE;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  drawColor(cCtx, size);

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  rough.fill(0.75);
  drawHeight(height, rough, size);

  // Convert height field into tangent-space Normal map (NoColorSpace) + Roughness map (NoColorSpace)
  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const idx = y * size + x;
      const dx = (height[y * size + xp] - height[y * size + xm]) * normalStrength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * normalStrength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);
      const p = idx * 4;
      nImg.data[p] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      nImg.data[p + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      nImg.data[p + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      nImg.data[p + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(rough[idx] * 255)));
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  map.anisotropy = 4;
  map.userData.sharedPBR = true;

  const normalMap = new THREE.CanvasTexture(normCanvas);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(repeat, repeat);
  normalMap.anisotropy = 4;
  normalMap.userData.sharedPBR = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeat, repeat);
  roughnessMap.anisotropy = 4;
  roughnessMap.userData.sharedPBR = true;

  return { map, normalMap, roughnessMap };
}

function createWoodTextureSet(
  palette: { base: [number, number, number]; alt: [number, number, number]; groove: [number, number, number]; roughBase: number },
  plankCount = 8,
  seed = 101,
): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      const plankW = size / plankCount;
      for (let col = 0; col < plankCount; col++) {
        const rows = 2;
        const offset = (col % 2) * (size / (rows * 2));
        for (let seg = -1; seg <= rows; seg++) {
          const y0 = Math.floor(seg * (size / rows) + offset);
          const y1 = Math.floor((seg + 1) * (size / rows) + offset);
          const tone = hash2d(col, seg + 5, seed);
          const mix = tone * 0.45;
          const r = Math.round(palette.base[0] * (1 - mix) + palette.alt[0] * mix);
          const g = Math.round(palette.base[1] * (1 - mix) + palette.alt[1] * mix);
          const b = Math.round(palette.base[2] * (1 - mix) + palette.alt[2] * mix);
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(col * plankW, y0, plankW, y1 - y0);

          // Wood grain fibers along plank length
          for (let f = 0; f < 18; f++) {
            const gx = col * plankW + hash2d(col * 31 + f, seg, seed + 3) * plankW;
            const alpha = 0.04 + hash2d(f, col, seed + 9) * 0.07;
            ctx.fillStyle = f % 2 === 0 ? `rgba(40,22,10,${alpha})` : `rgba(255,230,195,${alpha * 0.7})`;
            ctx.fillRect(gx, y0, 1 + (f % 3), y1 - y0);
          }

          // Cross-seam joint
          ctx.fillStyle = `rgb(${palette.groove[0]},${palette.groove[1]},${palette.groove[2]})`;
          ctx.fillRect(col * plankW, y0, plankW, 3);
        }
        // Vertical seam groove
        ctx.fillStyle = `rgb(${palette.groove[0]},${palette.groove[1]},${palette.groove[2]})`;
        ctx.fillRect(col * plankW, 0, 3, size);
      }
    },
    (height, rough, size) => {
      const plankW = size / plankCount;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const col = Math.floor(x / plankW);
          const lx = x % plankW;
          const offset = (col % 2) * (size / 4);
          const ly = (y - offset + size) % (size / 2);
          const isSeam = lx < 3 || ly < 3;
          const grain = Math.sin(x * 0.35 + Math.sin(y * 0.04 + col) * 2.5) * 0.12;
          const micro = (hash2d(x >> 1, y >> 2, seed) - 0.5) * 0.08;
          const idx = y * size + x;
          height[idx] = isSeam ? 0.15 : 0.75 + grain + micro;
          rough[idx] = isSeam ? 0.92 : Math.max(0.35, Math.min(0.95, palette.roughBase + grain * 0.15 + micro));
        }
      }
    },
    1,
    2.6,
  );
}

function createStoneTextureSet(
  palette: { base: [number, number, number]; alt: [number, number, number]; mortar: [number, number, number]; roughBase: number },
  rows = 6,
  cols = 4,
  seed = 202,
): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      const rowH = size / rows;
      const colW = size / cols;
      ctx.fillStyle = `rgb(${palette.mortar[0]},${palette.mortar[1]},${palette.mortar[2]})`;
      ctx.fillRect(0, 0, size, size);

      for (let r = 0; r < rows; r++) {
        const stagger = (r % 2) * (colW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = Math.round(c * colW + stagger);
          const y = Math.round(r * rowH);
          const w = Math.round(colW);
          const h = Math.round(rowH);
          const t = hash2d(c + 10, r + 10, seed);
          const cr = Math.round(palette.base[0] * (1 - t * 0.35) + palette.alt[0] * (t * 0.35));
          const cg = Math.round(palette.base[1] * (1 - t * 0.35) + palette.alt[1] * (t * 0.35));
          const cb = Math.round(palette.base[2] * (1 - t * 0.35) + palette.alt[2] * (t * 0.35));
          ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
          ctx.fillRect(x + 2, y + 2, w - 4, h - 4);

          // Top subtle stone bevel highlight
          ctx.fillStyle = 'rgba(255,244,225,0.08)';
          ctx.fillRect(x + 2, y + 2, w - 4, 2);

          // Mineral speckles inside block
          for (let s = 0; s < 14; s++) {
            const sx = x + 4 + hash2d(c * 17 + s, r, seed + 5) * (w - 8);
            const sy = y + 4 + hash2d(r * 19 + s, c, seed + 7) * (h - 8);
            ctx.fillStyle = s % 2 === 0 ? 'rgba(30,20,12,0.06)' : 'rgba(255,245,230,0.06)';
            ctx.fillRect(sx, sy, 3, 2);
          }
        }
      }
    },
    (height, rough, size) => {
      const rowH = size / rows;
      const colW = size / cols;
      for (let y = 0; y < size; y++) {
        const r = Math.floor(y / rowH);
        const ly = y - r * rowH;
        const stagger = (r % 2) * (colW * 0.5);
        for (let x = 0; x < size; x++) {
          const sx = (x - stagger + size) % colW;
          const isMortar = ly < 3 || ly > rowH - 2 || sx < 3 || sx > colW - 2;
          const grain = (hash2d(x >> 1, y >> 1, seed + 13) - 0.5) * 0.14;
          const idx = y * size + x;
          height[idx] = isMortar ? 0.18 : 0.78 + grain;
          rough[idx] = isMortar ? 0.96 : Math.max(0.55, Math.min(0.98, palette.roughBase + grain * 0.2));
        }
      }
    },
    1,
    2.4,
  );
}

function createFabricTextureSet(): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      ctx.fillStyle = '#473D39';
      ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 4) {
        for (let x = 0; x < size; x += 4) {
          const checker = ((x >> 2) + (y >> 2)) & 1;
          const jitter = hash2d(x >> 2, y >> 2, 77) * 0.08;
          ctx.fillStyle = checker
            ? `rgba(255,238,220,${0.05 + jitter})`
            : `rgba(18,12,10,${0.08 + jitter})`;
          ctx.fillRect(x, y, 3, 3);
        }
      }
    },
    (height, rough, size) => {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const weave = Math.sin(x * 0.78) * Math.sin(y * 0.78) * 0.18;
          const idx = y * size + x;
          height[idx] = 0.6 + weave;
          rough[idx] = Math.min(0.98, 0.88 + weave * 0.15);
        }
      }
    },
    2,
    1.5,
  );
}

function createGrassTextureSet(): PBRTextureSet {
  return makeTexture(
    (ctx, size) => {
      ctx.fillStyle = '#4E743D';
      ctx.fillRect(0, 0, size, size);
      // Natural organic meadow patches
      for (let i = 0; i < 650; i++) {
        const px = hash2d(i, 1, 303) * size;
        const py = hash2d(i, 2, 303) * size;
        const rad = 6 + hash2d(i, 3, 303) * 18;
        const variant = hash2d(i, 4, 303);
        ctx.fillStyle = variant > 0.66
          ? 'rgba(116,158,76,0.20)'
          : variant > 0.33
            ? 'rgba(56,92,42,0.22)'
            : 'rgba(142,174,84,0.14)';
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      // Fine grass blades
      for (let i = 0; i < 1600; i++) {
        const bx = hash2d(i, 7, 404) * size;
        const by = hash2d(i, 8, 404) * size;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(164,196,98,0.32)' : 'rgba(38,66,28,0.28)';
        ctx.fillRect(bx, by, 2, 5);
      }
    },
    (height, rough, size) => {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const n = hash2d(x >> 1, y >> 1, 505);
          const idx = y * size + x;
          height[idx] = 0.45 + n * 0.45;
          rough[idx] = 0.86 + n * 0.12;
        }
      }
    },
    10,
    1.8,
  );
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

let cachedRegistry: PBRRegistry | null = null;

export function getPBRTextures(): PBRRegistry {
  if (cachedRegistry) return cachedRegistry;
  cachedRegistry = {
    sandstone: createStoneTextureSet(
      { base: [206, 174, 138], alt: [188, 152, 114], mortar: [148, 118, 88], roughBase: 0.84 },
      8, 4, 211,
    ),
    coping: createStoneTextureSet(
      { base: [220, 192, 156], alt: [204, 174, 138], mortar: [152, 126, 98], roughBase: 0.78 },
      4, 4, 223,
    ),
    stoneDark: createStoneTextureSet(
      { base: [88, 72, 62], alt: [70, 56, 48], mortar: [44, 34, 29], roughBase: 0.86 },
      6, 4, 239,
    ),
    brainStone: createStoneTextureSet(
      { base: [56, 39, 78], alt: [44, 30, 64], mortar: [84, 56, 118], roughBase: 0.66 },
      6, 4, 251,
    ),
    oak: createWoodTextureSet(
      { base: [192, 134, 84], alt: [172, 114, 68], groove: [116, 74, 42], roughBase: 0.62 },
      8, 107,
    ),
    walnut: createWoodTextureSet(
      { base: [92, 60, 44], alt: [74, 48, 34], groove: [46, 28, 20], roughBase: 0.56 },
      8, 113,
    ),
    fabric: createFabricTextureSet(),
    grass: createGrassTextureSet(),
    stonePath: createStoneTextureSet(
      { base: [168, 154, 134], alt: [142, 128, 110], mortar: [96, 86, 74], roughBase: 0.88 },
      6, 6, 277,
    ),
    foliage: makeTexture(
      (ctx, size) => {
        ctx.fillStyle = '#4B7B42';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 500; i++) {
          const x = hash2d(i, 1, 601) * size;
          const y = hash2d(i, 2, 601) * size;
          const r = 8 + hash2d(i, 3, 601) * 18;
          ctx.fillStyle = i % 2 === 0 ? 'rgba(128,176,84,0.22)' : 'rgba(34,64,28,0.22)';
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      },
      (height, rough, size) => {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const n = hash2d(x >> 2, y >> 2, 607);
            const idx = y * size + x;
            height[idx] = 0.4 + n * 0.5;
            rough[idx] = 0.82 + n * 0.14;
          }
        }
      },
      1,
      1.6,
    ),
    soil: makeTexture(
      (ctx, size) => {
        ctx.fillStyle = '#3F2D21';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 950; i++) {
          const x = hash2d(i, 1, 701) * size;
          const y = hash2d(i, 2, 701) * size;
          const rad = 2 + hash2d(i, 3, 701) * 9;
          ctx.fillStyle = i % 3 === 0 ? 'rgba(88,62,44,0.28)' : i % 3 === 1 ? 'rgba(38,26,18,0.34)' : 'rgba(104,78,54,0.18)';
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      },
      (height, rough, size) => {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const n = hash2d(x >> 1, y >> 1, 709);
            const idx = y * size + x;
            height[idx] = 0.35 + n * 0.55;
            rough[idx] = 0.88 + n * 0.1;
          }
        }
      },
      4,
      2.2,
    ),
    granite: makeTexture(
      (ctx, size) => {
        ctx.fillStyle = '#757068';
        ctx.fillRect(0, 0, size, size);
        for (let i = 0; i < 1200; i++) {
          const x = hash2d(i, 1, 809) * size;
          const y = hash2d(i, 2, 809) * size;
          const rad = 2 + hash2d(i, 3, 809) * 10;
          ctx.fillStyle = i % 4 === 0 ? 'rgba(205,198,186,0.20)' : i % 4 === 1 ? 'rgba(54,52,48,0.25)' : 'rgba(138,132,122,0.22)';
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      },
      (height, rough, size) => {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const n = hash2d(x >> 1, y >> 1, 821);
            const idx = y * size + x;
            height[idx] = 0.35 + n * 0.6;
            rough[idx] = 0.78 + n * 0.18;
          }
        }
      },
      2,
      2.4,
    ),
  };
  return cachedRegistry;
}

export function disposePBRTextures(): void {
  if (!cachedRegistry) return;
  Object.values(cachedRegistry).forEach((set: PBRTextureSet) => {
    set.map.dispose();
    set.normalMap.dispose();
    set.roughnessMap.dispose();
  });
  cachedRegistry = null;
}
