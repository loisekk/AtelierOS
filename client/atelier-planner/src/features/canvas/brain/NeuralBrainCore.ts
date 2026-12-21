import * as THREE from 'three';
import { BRAIN_COLOR_PRESETS, type BrainColorPreset, type BrainColorPresetId } from '../../simulation/brainPresets';

export interface BrainAudioEnvelope {
  amplitude: number;
  low: number;
  mid: number;
  high: number;
  isActive: boolean;
}

/** Deterministic seeded PRNG for consistent organic neural architecture. */
function mulberry32(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Evaluate continuous unified two-hemisphere anatomical brain envelope + sulcus relief.
 * Produces one cohesive cerebral organ connected solidly across the central corpus callosum
 * and basal core — never two detached spheres.
 */
function sampleBrainSurfacePoint(
  u: number,
  v: number,
  radialJitter: number,
  outPos: THREE.Vector3,
): { region: number; depth: number; sulcus: number } {
  // Parametric unit direction
  const phi = v * Math.PI; // 0 (top) .. PI (bottom)
  const theta = u * Math.PI * 2;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const cosTheta = Math.cos(theta);
  const sinTheta = Math.sin(theta);

  // Start from sphere direction
  const nx = sinPhi * cosTheta;
  const ny = cosPhi;
  const nz = sinPhi * sinTheta;

  // Longitudinal fissure indentation ONLY on superior/anterior/posterior outer margin,
  // while bridging solidly through the center (corpus callosum) so the mesh is one organ.
  const absX = Math.abs(nx);
  const fissureDepth = Math.exp(-(absX * absX) / 0.045) * (0.14 + 0.10 * Math.max(0, ny));
  const callosumBridge = Math.exp(-((absX - 0.0) * (absX - 0.0)) / 0.16) * (ny < 0.25 && ny > -0.35 ? 1.0 : 0.35);

  // Anatomical proportions: elongated AP (Z), sculpted temporal flare (lower sides), flatter ventral base
  const temporalBulge = 1.0 + 0.16 * Math.exp(-Math.pow((ny + 0.22) / 0.28, 2)) * absX;
  const frontalTaper = 1.0 - 0.12 * Math.max(0, nz); // slight anterior frontal taper
  const ventralFlatten = ny < -0.25 ? 0.82 : 1.0;

  // Procedural multi-harmonic gyri/sulci folding across the cortex
  const foldA = Math.sin(nx * 11.5 + nz * 6.5) * Math.cos(ny * 9.0 - nz * 4.5);
  const foldB = Math.sin(nz * 14.0 - nx * 8.0 + 1.1) * Math.cos(ny * 12.5 + nx * 5.0);
  const foldC = Math.cos((nx * nx + nz * nz) * 16.0 + ny * 8.0);
  const sulci = (foldA * 0.52 + foldB * 0.34 + foldC * 0.14) * 0.075;

  const baseScaleX = 1.06 * temporalBulge * frontalTaper;
  const baseScaleY = 0.84 * ventralFlatten;
  const baseScaleZ = 1.32;

  const shellScale = (1.0 - fissureDepth + sulci) * radialJitter;
  outPos.set(
    nx * baseScaleX * shellScale,
    (ny * baseScaleY * shellScale) + callosumBridge * 0.04,
    nz * baseScaleZ * shellScale,
  );

  // Subtle inferior brainstem taper anchored near basal core
  if (ny < -0.78 && Math.hypot(nx, nz) < 0.38) {
    outPos.y -= 0.18 * (Math.abs(ny) - 0.78);
  }

  const region = nx < -0.06 ? 0.0 : nx > 0.06 ? 1.0 : 0.5;
  const depth = THREE.MathUtils.clamp(1.0 - radialJitter * 0.65, 0, 1);
  return { region, depth, sulcus: THREE.MathUtils.clamp((sulci + 0.075) / 0.15, 0, 1) };
}

const NODE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uLow;
  uniform float uMid;
  uniform float uHigh;
  uniform float uActivity;
  uniform float uPointScale;

  attribute float aPhase;
  attribute float aRegion;
  attribute float aBand;
  attribute float aSulcus;

  varying float vPulse;
  varying float vRegion;
  varying float vSulcus;
  varying float vDepthGlow;

  void main() {
    vec3 p = position;
    // Traveling cortical wave along AP (Z) & hemispheric phase
    float wave = sin(p.z * 3.1 - uTime * 2.4 + aPhase) * 0.5 + 0.5;
    float radialPulse = sin(uTime * 1.9 + aPhase * 1.3);

    float bandEnergy = aBand < 0.5 ? uLow : (aBand < 1.5 ? uMid : uHigh);
    float disp = (0.012 + uActivity * 0.018 + bandEnergy * 0.045) * radialPulse;
    p += normalize(p + vec3(0.0001)) * disp;

    // Gentle organic floating breath across whole neural cortex
    p.y += sin(uTime * 1.35 + p.x * 1.8) * (0.014 + uAmplitude * 0.025);

    vPulse = clamp(wave * 0.65 + bandEnergy * 0.85 + uActivity * 0.3, 0.0, 1.35);
    vRegion = aRegion;
    vSulcus = aSulcus;
    vDepthGlow = clamp(0.45 + 0.55 * abs(sin(aPhase + uTime * 0.8)), 0.0, 1.0);

    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    float sz = mix(13.0, 25.0, aSulcus) * (1.0 + bandEnergy * 0.55 + uActivity * 0.25) * uPointScale;
    gl_PointSize = clamp(sz / max(1.2, -mvPos.z), 1.8, 16.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const NODE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uHighlight;
  uniform float uAmplitude;

  varying float vPulse;
  varying float vRegion;
  varying float vSulcus;
  varying float vDepthGlow;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv);
    if (dist > 0.5) discard;

    float core = exp(-dist * dist * 34.0);
    float halo = smoothstep(0.5, 0.08, dist) * 0.26;

    // Rich saturated hemisphere + bridge gradient without white-out blowout
    vec3 hemiCol = mix(uPrimary, uSecondary, smoothstep(0.15, 0.85, vRegion));
    vec3 col = mix(hemiCol, uHighlight, clamp(vPulse * 0.24 + core * 0.22 + uAmplitude * 0.48, 0.0, 0.82));
    float alpha = (core * 0.78 + halo * (0.42 + 0.30 * vDepthGlow)) * (0.68 + 0.32 * vSulcus);

    gl_FragColor = vec4(col * (0.95 + core * 0.18 + uAmplitude * 0.32), clamp(alpha, 0.0, 0.88));
  }
`;

const LINE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uLow;
  uniform float uMid;
  uniform float uHigh;
  uniform float uActivity;

  attribute float aPhase;
  attribute float aCrossBridge;
  attribute float aBand;

  varying float vSignal;
  varying float vCross;

  void main() {
    vec3 p = position;
    float bandEnergy = aBand < 0.5 ? uLow : (aBand < 1.5 ? uMid : uHigh);
    float radialPulse = sin(uTime * 1.9 + aPhase * 1.3);
    p += normalize(p + vec3(0.0001)) * ((0.012 + uActivity * 0.018 + bandEnergy * 0.045) * radialPulse);
    p.y += sin(uTime * 1.35 + p.x * 1.8) * (0.014 + uAmplitude * 0.025);

    float travel = 0.5 + 0.5 * sin(uTime * (2.6 + uActivity * 1.6) - p.z * 3.4 + aPhase * 2.0);
    vSignal = clamp(travel * 0.65 + bandEnergy * 0.8 + aCrossBridge * (0.25 + uMid * 0.5), 0.0, 1.2);
    vCross = aCrossBridge;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const LINE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uHighlight;
  uniform float uAmplitude;

  varying float vSignal;
  varying float vCross;

  void main() {
    vec3 baseCol = mix(uPrimary, uSecondary, vCross * 0.55 + 0.2);
    vec3 col = mix(baseCol, uHighlight, clamp(vSignal * 0.32 + uAmplitude * 0.42, 0.0, 0.72));
    float alpha = mix(0.06, 0.26, clamp(vSignal, 0.0, 1.0)) + vCross * 0.07 + uAmplitude * 0.14;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.56));
  }
`;

/**
 * Unified anatomical two-hemisphere neural Brain Core with corpus callosum bridge,
 * dense cortical point-and-axon mesh, ShaderMaterial wave pulses, transient audio reactivity,
 * and persistent multi-theme color preset support.
 */
export class NeuralBrainCore {
  /** Controlled visual scale adjustment (+15%) without altering building geometry or camera physics. */
  public static readonly BASE_SCALE = 1.15;
  public readonly group = new THREE.Group();
  private paused = false;
  private nodeMat: THREE.ShaderMaterial;
  private lineMat: THREE.ShaderMaterial;
  private veilMat: THREE.MeshStandardMaterial;
  private bridgeCoreMat: THREE.MeshStandardMaterial;
  private haloMat: THREE.PointsMaterial;
  private haloPoints: THREE.Points;
  private orbitalRings: THREE.Mesh[] = [];
  private preset: BrainColorPreset;

  private audioState = { amplitude: 0, low: 0, mid: 0, high: 0 };

  constructor(presetId: BrainColorPresetId = 'neural_violet') {
    this.preset = BRAIN_COLOR_PRESETS[presetId];
    this.group.name = 'UnifiedNeuralBrainCore';

    const rng = mulberry32(133742);
    const nodeCount = 1520;
    const positions = new Float32Array(nodeCount * 3);
    const phases = new Float32Array(nodeCount);
    const regions = new Float32Array(nodeCount);
    const bands = new Float32Array(nodeCount);
    const sulci = new Float32Array(nodeCount);

    const ptVec = new THREE.Vector3();
    const rawPoints: THREE.Vector3[] = [];
    const pointBands: number[] = [];

    // 1. Sample 1,300 cortical surface/sub-cortex points across unified hemispheres + fissure
    //    and 220 explicit Corpus Callosum & central basal bridge neurons binding both lobes cleanly.
    for (let i = 0; i < nodeCount; i++) {
      let info: { region: number; depth: number; sulcus: number };
      if (i < 1300) {
        // Golden-spiral stratified spherical parameter for crisp even anatomical coverage
        const frac = (i + 0.5) / 1300;
        const v = Math.acos(1 - 2 * frac) / Math.PI;
        const u = ((i * 0.618033988749895) % 1 + 1) % 1;
        const layerRoll = rng();
        const radialJitter = layerRoll < 0.78 ? (0.97 + rng() * 0.06) : (0.68 + rng() * 0.24);
        info = sampleBrainSurfacePoint(u, v, radialJitter, ptVec);
      } else {
        // Explicit dense central Corpus Callosum & diencephalic bridge crossing X=0
        const bz = (rng() - 0.5) * 1.45;
        const bx = (rng() - 0.5) * 0.52;
        const archY = 0.14 * Math.cos((bz / 0.85) * 1.2) + (rng() - 0.5) * 0.28 - 0.06;
        ptVec.set(bx, archY, bz);
        info = { region: 0.5, depth: 0.9, sulcus: 0.88 };
      }

      positions[i * 3] = ptVec.x;
      positions[i * 3 + 1] = ptVec.y;
      positions[i * 3 + 2] = ptVec.z;
      phases[i] = rng() * Math.PI * 2;
      regions[i] = info.region;
      const band = rng() < 0.28 ? 0 : rng() < 0.72 ? 1 : 2;
      bands[i] = band;
      sulci[i] = info.sulcus;
      rawPoints.push(ptVec.clone());
      pointBands.push(band);
    }

    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    nodeGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    nodeGeo.setAttribute('aRegion', new THREE.BufferAttribute(regions, 1));
    nodeGeo.setAttribute('aBand', new THREE.BufferAttribute(bands, 1));
    nodeGeo.setAttribute('aSulcus', new THREE.BufferAttribute(sulci, 1));

    const pCol = new THREE.Color(this.preset.primaryHex);
    const sCol = new THREE.Color(this.preset.secondaryHex);
    const hCol = new THREE.Color(this.preset.highlightHex);

    this.nodeMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAmplitude: { value: 0 },
        uLow: { value: 0 },
        uMid: { value: 0 },
        uHigh: { value: 0 },
        uActivity: { value: 0 },
        uPointScale: { value: 1.0 },
        uPrimary: { value: pCol.clone() },
        uSecondary: { value: sCol.clone() },
        uHighlight: { value: hCol.clone() },
      },
      vertexShader: NODE_VERTEX_SHADER,
      fragmentShader: NODE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const nodeCloud = new THREE.Points(nodeGeo, this.nodeMat);
    nodeCloud.name = 'NeuralBrainNodes';
    this.group.add(nodeCloud);

    // 2. Build connected neural axon network (local spatial k-NN + cross-hemispheric commissural fibers)
    const linePos: number[] = [];
    const linePhase: number[] = [];
    const lineCross: number[] = [];
    const lineBand: number[] = [];
    const seenEdge = new Set<number>();

    const addEdge = (aIdx: number, bIdx: number, isCross: number) => {
      const lo = Math.min(aIdx, bIdx);
      const hi = Math.max(aIdx, bIdx);
      const key = lo * 2048 + hi;
      if (seenEdge.has(key)) return;
      seenEdge.add(key);
      const a = rawPoints[aIdx];
      const b = rawPoints[bIdx];
      const ph = phases[aIdx] * 0.5 + phases[bIdx] * 0.5;
      linePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      linePhase.push(ph, ph);
      lineCross.push(isCross, isCross);
      lineBand.push(pointBands[aIdx], pointBands[bIdx]);
    };

    // Connect nearby cortical & bridge neurons cleanly into a continuous delicate lattice
    const maxEdgeDistSq = 0.34 * 0.34;
    for (let i = 0; i < rawPoints.length; i++) {
      const a = rawPoints[i];
      let added = 0;
      const step = i < 1300 ? 1 : 1;
      for (let j = i + step; j < rawPoints.length; j++) {
        const b = rawPoints[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dz = a.z - b.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 0.004 && d2 < maxEdgeDistSq) {
          const cross = a.x * b.x <= 0.01 ? 1.0 : 0.0;
          addEdge(i, j, cross);
          added++;
          if (added >= 3) break;
        }
      }
    }

    // Explicit bilateral commissural axons linking left <-> right cortex through the Corpus Callosum bridge
    for (let k = 0; k < 95; k++) {
      const leftIdx = Math.floor(rng() * 1300);
      if (rawPoints[leftIdx].x >= -0.18) continue;
      let bestRight = -1;
      let bestDist = Infinity;
      for (let m = 0; m < 1300; m += 3) {
        if (rawPoints[m].x <= 0.18) continue;
        const d =
          Math.abs(rawPoints[m].x + rawPoints[leftIdx].x) +
          Math.abs(rawPoints[m].y - rawPoints[leftIdx].y) * 1.4 +
          Math.abs(rawPoints[m].z - rawPoints[leftIdx].z) * 1.2;
        if (d < bestDist) {
          bestDist = d;
          bestRight = m;
        }
      }
      if (bestRight >= 0) {
        const bridgeIdx = 1300 + (k % 220);
        addEdge(leftIdx, bridgeIdx, 1.0);
        addEdge(bridgeIdx, bestRight, 1.0);
      }
    }

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
    lineGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(linePhase, 1));
    lineGeo.setAttribute('aCrossBridge', new THREE.Float32BufferAttribute(lineCross, 1));
    lineGeo.setAttribute('aBand', new THREE.Float32BufferAttribute(lineBand, 1));

    this.lineMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAmplitude: { value: 0 },
        uLow: { value: 0 },
        uMid: { value: 0 },
        uHigh: { value: 0 },
        uActivity: { value: 0 },
        uPrimary: { value: pCol.clone() },
        uSecondary: { value: sCol.clone() },
        uHighlight: { value: hCol.clone() },
      },
      vertexShader: LINE_VERTEX_SHADER,
      fragmentShader: LINE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const lineMesh = new THREE.LineSegments(lineGeo, this.lineMat);
    lineMesh.name = 'NeuralBrainConnections';
    this.group.add(lineMesh);

    // 3. Sculpted inner dark translucent cortical shell & subtle corpus callosum core (zero white blowout)
    const shellGeo = new THREE.IcosahedronGeometry(0.98, 4);
    const sPos = shellGeo.attributes.position;
    const tmp = new THREE.Vector3();
    for (let i = 0; i < sPos.count; i++) {
      tmp.fromBufferAttribute(sPos, i).normalize();
      const v = Math.acos(THREE.MathUtils.clamp(tmp.y, -1, 1)) / Math.PI;
      const u = (Math.atan2(tmp.z, tmp.x) / (Math.PI * 2) + 1) % 1;
      sampleBrainSurfacePoint(u, v, 0.94, ptVec);
      sPos.setXYZ(i, ptVec.x, ptVec.y, ptVec.z);
    }
    shellGeo.computeVertexNormals();
    this.veilMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.preset.coreHex),
      emissive: new THREE.Color(this.preset.coreHex),
      emissiveIntensity: 0.16,
      roughness: 0.42,
      metalness: 0.1,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const veilMesh = new THREE.Mesh(shellGeo, this.veilMat);
    veilMesh.name = 'NeuralBrainVolume';
    this.group.add(veilMesh);

    // Subtle deep-toned Corpus Callosum arch linking both lobes without white wash
    const bridgeGeo = new THREE.CapsuleGeometry(0.14, 0.44, 6, 12);
    bridgeGeo.rotateZ(Math.PI / 2);
    this.bridgeCoreMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.preset.coreHex),
      emissive: new THREE.Color(this.preset.primaryHex),
      emissiveIntensity: 0.24,
      roughness: 0.38,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const bridgeMesh = new THREE.Mesh(bridgeGeo, this.bridgeCoreMat);
    bridgeMesh.position.set(0, -0.02, 0.04);
    this.group.add(bridgeMesh);

    // Soft circular dot texture for orbital motes (prevents crisp pixel-square sprites)
    const dotCanvas = document.createElement('canvas');
    dotCanvas.width = 32;
    dotCanvas.height = 32;
    const dotCtx = dotCanvas.getContext('2d');
    if (dotCtx) {
      const grad = dotCtx.createRadialGradient(16, 16, 1, 16, 16, 16);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      dotCtx.fillStyle = grad;
      dotCtx.fillRect(0, 0, 32, 32);
    }
    const dotTex = new THREE.CanvasTexture(dotCanvas);

    // 4. Subtle ambient orbital synaptic motes tightly around the Brain Dais (no room-wide glitter)
    const haloCount = 180;
    const haloPos = new Float32Array(haloCount * 3);
    for (let i = 0; i < haloCount; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 1.42 + rng() * 0.68;
      haloPos[i * 3] = Math.cos(ang) * rad;
      haloPos[i * 3 + 1] = (rng() - 0.48) * 1.15;
      haloPos[i * 3 + 2] = Math.sin(ang) * rad;
    }
    const haloGeo = new THREE.BufferGeometry();
    haloGeo.setAttribute('position', new THREE.BufferAttribute(haloPos, 3));
    this.haloMat = new THREE.PointsMaterial({
      color: new THREE.Color(this.preset.secondaryHex),
      map: dotTex,
      size: 0.045,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.haloPoints = new THREE.Points(haloGeo, this.haloMat);
    this.group.add(this.haloPoints);
    this.group.scale.setScalar(NeuralBrainCore.BASE_SCALE);
  }

  public setPaused(paused: boolean): void {
    this.paused = Boolean(paused);
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public registerExternalRings(rings: THREE.Mesh[]): void {
    this.orbitalRings = rings;
    this.applyPreset(this.preset.id);
  }

  public getPreset(): BrainColorPreset {
    return this.preset;
  }

  public applyPreset(presetId: BrainColorPresetId): void {
    const p = BRAIN_COLOR_PRESETS[presetId] ?? BRAIN_COLOR_PRESETS.neural_violet;
    this.preset = p;
    this.nodeMat.uniforms.uPrimary.value.set(p.primaryHex);
    this.nodeMat.uniforms.uSecondary.value.set(p.secondaryHex);
    this.nodeMat.uniforms.uHighlight.value.set(p.highlightHex);
    this.lineMat.uniforms.uPrimary.value.set(p.primaryHex);
    this.lineMat.uniforms.uSecondary.value.set(p.secondaryHex);
    this.lineMat.uniforms.uHighlight.value.set(p.highlightHex);
    this.veilMat.color.set(p.coreHex);
    this.veilMat.emissive.set(p.coreHex);
    this.bridgeCoreMat.color.set(p.coreHex);
    this.bridgeCoreMat.emissive.set(p.primaryHex);
    this.haloMat.color.set(p.secondaryHex);

    this.orbitalRings.forEach((ring, idx) => {
      const m = ring.material as THREE.MeshStandardMaterial;
      m.color.set(idx === 0 ? p.ringHex : p.primaryHex);
      m.emissive.set(idx === 0 ? p.coreHex : p.ringHex);
      m.emissiveIntensity = idx === 0 ? 0.55 : 0.72;
    });
  }

  public update(
    t: number,
    dt: number,
    audioBytes: Uint8Array | null,
    activityLevel: number,
  ): BrainAudioEnvelope {
    if (this.paused) {
      return {
        amplitude: 0,
        low: 0,
        mid: 0,
        high: 0,
        isActive: false,
      };
    }

    let targetLow = 0;
    let targetMid = 0;
    let targetHigh = 0;
    let targetAmp = 0;
    let isActive = false;

    if (audioBytes && audioBytes.length > 0) {
      const n = audioBytes.length;
      const lowEnd = Math.max(4, Math.floor(n * 0.16));
      const midEnd = Math.max(lowEnd + 4, Math.floor(n * 0.55));
      let sLow = 0;
      let sMid = 0;
      let sHigh = 0;
      for (let i = 0; i < lowEnd; i++) sLow += audioBytes[i];
      for (let i = lowEnd; i < midEnd; i++) sMid += audioBytes[i];
      for (let i = midEnd; i < n; i++) sHigh += audioBytes[i];
      targetLow = Math.min(1, (sLow / (lowEnd * 255)) * 1.45);
      targetMid = Math.min(1, (sMid / (Math.max(1, midEnd - lowEnd) * 255)) * 1.55);
      targetHigh = Math.min(1, (sHigh / (Math.max(1, n - midEnd) * 255)) * 1.75);
      targetAmp = Math.min(1, targetLow * 0.45 + targetMid * 0.4 + targetHigh * 0.3);
      isActive = targetAmp > 0.04;
    }

    const attack = 1 - Math.exp(-dt * 16.0);
    const decay = 1 - Math.exp(-dt * 4.5);
    const lerpBand = (cur: number, tgt: number) => cur + (tgt - cur) * (tgt > cur ? attack : decay);
    this.audioState.low = lerpBand(this.audioState.low, targetLow);
    this.audioState.mid = lerpBand(this.audioState.mid, targetMid);
    this.audioState.high = lerpBand(this.audioState.high, targetHigh);
    this.audioState.amplitude = lerpBand(this.audioState.amplitude, targetAmp);

    const uniformsToUpdate = [this.nodeMat.uniforms, this.lineMat.uniforms];
    for (const u of uniformsToUpdate) {
      u.uTime.value = t;
      u.uLow.value = this.audioState.low;
      u.uMid.value = this.audioState.mid;
      u.uHigh.value = this.audioState.high;
      u.uAmplitude.value = this.audioState.amplitude;
      u.uActivity.value = activityLevel;
    }

    this.veilMat.emissiveIntensity = 0.14 + activityLevel * 0.14 + this.audioState.amplitude * 0.25;
    this.bridgeCoreMat.emissiveIntensity = 0.22 + Math.sin(t * 2.2) * 0.08 + this.audioState.mid * 0.45;
    this.haloPoints.rotation.y -= dt * (0.14 + this.audioState.amplitude * 0.35);
    this.group.rotation.y += dt * (0.22 + activityLevel * 0.18 + this.audioState.mid * 0.25);
    const breath = 1.0 + Math.sin(t * 1.45) * 0.025 + this.audioState.low * 0.08;
    this.group.scale.setScalar(NeuralBrainCore.BASE_SCALE * breath);

    return {
      amplitude: this.audioState.amplitude,
      low: this.audioState.low,
      mid: this.audioState.mid,
      high: this.audioState.high,
      isActive,
    };
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.LineSegments) {
        obj.geometry?.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
  }
}
