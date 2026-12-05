import * as THREE from 'three';

export interface ForensicStatsBucket {
  count: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  totalMs: number;
}

export interface ForensicOverrides {
  maxInFlightFences: number | null;
  fpsCap: number;
  disableBloom: boolean;
  disableShadows: boolean;
  disableOutputPass: boolean;
  forceDirectRender: boolean;
  pixelRatioOverride: number | null;
  disableYieldThrottle: boolean;
  emitPerfMarks: boolean;
}

interface PendingGpuQuery {
  query: WebGLQuery;
  bucket: string;
}

interface DisjointTimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

const MAX_SAMPLES = 2048;

class RingStats {
  private readonly buf = new Float64Array(MAX_SAMPLES);
  private writeIdx = 0;
  public count = 0;
  public total = 0;

  push(v: number): void {
    this.buf[this.writeIdx] = v;
    this.writeIdx = (this.writeIdx + 1) % MAX_SAMPLES;
    this.count++;
    this.total += v;
  }

  reset(): void {
    this.writeIdx = 0;
    this.count = 0;
    this.total = 0;
  }

  summarize(): ForensicStatsBucket {
    const n = Math.min(this.count, MAX_SAMPLES);
    if (n === 0) {
      return { count: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, totalMs: 0 };
    }
    const sorted = Array.from(this.buf.subarray(0, n)).sort((a, b) => a - b);
    const p50 = sorted[Math.floor(n * 0.5)];
    const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
    const p99 = sorted[Math.min(n - 1, Math.floor(n * 0.99))];
    const max = sorted[n - 1];
    return {
      count: this.count,
      meanMs: Number((this.total / this.count).toFixed(4)),
      p50Ms: Number(p50.toFixed(4)),
      p95Ms: Number(p95.toFixed(4)),
      p99Ms: Number(p99.toFixed(4)),
      maxMs: Number(max.toFixed(4)),
      totalMs: Number(this.total.toFixed(2)),
    };
  }
}

export interface TextureAuditRow {
  label: string;
  source: string;
  width: number;
  height: number;
  mipmaps: boolean;
  isRenderTarget: boolean;
  type: string;
  estimatedCpuBytes: number;
  estimatedGpuBytes: number;
  shared: boolean;
}

export interface ThreeMemoryInventory {
  rendererInfoMemory: { geometries: number; textures: number };
  programCount: number;
  uniqueGeometriesVisited: number;
  totalGeometryBytes: number;
  buildingGeometryBytes: number;
  mergedBatchGeometryBytes: number;
  uniqueTexturesVisited: number;
  totalEstimatedCpuTextureBytes: number;
  totalEstimatedGpuTextureBytes: number;
  renderTargetGpuBytes: number;
  shadowMapGpuBytes: number;
  pmremEnvGpuBytes: number;
  pbrTextureGpuBytes: number;
  smartDisplayTextureGpuBytes: number;
  glbEmbeddedTextureGpuBytes: number;
  otherTextureGpuBytes: number;
  textures: TextureAuditRow[];
  reactCommits?: { count: number; totalActualMs: number; maxActualMs: number };
}

export interface ForensicCounters {
  rafCallbacks: number;
  fpsCapSkipped: number;
  fenceCreates: number;
  fencePollChecks: number;
  fenceWaitBlockedFrames: number;
  fenceDeletes: number;
  maxInFlightObserved: number;
  yieldTimeoutScheduled: number;
  shadowRefreshTriggers: number;
  smartDisplayUpdates: number;
  webglRendersSubmitted: number;
  contextLost: number;
  contextRestored: number;
  gpuQueriesSupported: boolean;
  gpuQueriesStarted: number;
  gpuQueriesCompleted: number;
  gpuQueriesDisjointed: number;
  gpuQueriesDropped: number;
}

export class ForensicProfiler {
  public enabled = false;
  public overrides: ForensicOverrides = {
    maxInFlightFences: null,
    fpsCap: 0,
    disableBloom: false,
    disableShadows: false,
    disableOutputPass: false,
    forceDirectRender: false,
    pixelRatioOverride: null,
    disableYieldThrottle: false,
    emitPerfMarks: false,
  };

  private buckets = new Map<string, RingStats>();
  private gl: WebGL2RenderingContext | null = null;
  private timerExt: DisjointTimerExt | null = null;
  private pendingQueries: PendingGpuQuery[] = [];
  private activeQuery: { query: WebGLQuery; bucket: string } | null = null;
  private lastCapFrameAt = 0;

  // Counters
  public counters: ForensicCounters = {
    rafCallbacks: 0,
    fpsCapSkipped: 0,
    fenceCreates: 0,
    fencePollChecks: 0,
    fenceWaitBlockedFrames: 0,
    fenceDeletes: 0,
    maxInFlightObserved: 0,
    yieldTimeoutScheduled: 0,
    shadowRefreshTriggers: 0,
    smartDisplayUpdates: 0,
    webglRendersSubmitted: 0,
    contextLost: 0,
    contextRestored: 0,
    gpuQueriesSupported: false,
    gpuQueriesStarted: 0,
    gpuQueriesCompleted: 0,
    gpuQueriesDisjointed: 0,
    gpuQueriesDropped: 0,
  };

  public setEnabled(enabled: boolean, partial?: Partial<ForensicOverrides>): void {
    this.enabled = enabled;
    if (partial) {
      Object.assign(this.overrides, partial);
    }
    if (!enabled) {
      this.discardPendingQueries();
      this.lastCapFrameAt = 0;
    }
  }

  public attachWebGLContext(glRaw: WebGLRenderingContext | WebGL2RenderingContext | null): void {
    if (!glRaw || typeof (glRaw as Partial<WebGL2RenderingContext>).createQuery !== 'function') {
      this.gl = null;
      this.timerExt = null;
      this.counters.gpuQueriesSupported = false;
      return;
    }
    const gl2 = glRaw as WebGL2RenderingContext;
    this.gl = gl2;
    const ext = gl2.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerExt | null;
    this.timerExt = ext;
    this.counters.gpuQueriesSupported = Boolean(ext && ext.TIME_ELAPSED_EXT && ext.GPU_DISJOINT_EXT);
  }

  public shouldSkipForFpsCap(now: number): boolean {
    if (!this.enabled || this.overrides.fpsCap <= 0) return false;
    const minIntervalMs = 1000 / this.overrides.fpsCap;
    if (this.lastCapFrameAt > 0 && now - this.lastCapFrameAt < minIntervalMs * 0.94) {
      this.counters.fpsCapSkipped++;
      return true;
    }
    this.lastCapFrameAt = now;
    return false;
  }

  public record(bucket: string, ms: number): void {
    if (!this.enabled || !Number.isFinite(ms)) return;
    let ring = this.buckets.get(bucket);
    if (!ring) {
      ring = new RingStats();
      this.buckets.set(bucket, ring);
    }
    ring.push(ms);
  }

  public markAndMeasure(name: string, startMs: number, endMs: number): void {
    this.record(name, endMs - startMs);
    if (this.enabled && this.overrides.emitPerfMarks && typeof performance !== 'undefined') {
      try {
        performance.measure(`atelier:${name}`, { start: startMs, end: endMs });
      } catch {
        // Ignore high-volume mark pruning in Chromium
      }
    }
  }

  public pollCompletedGpuQueries(): void {
    const gl = this.gl;
    const ext = this.timerExt;
    if (!this.enabled || !gl || !ext || this.pendingQueries.length === 0) return;

    const disjoint = Boolean(gl.getParameter(ext.GPU_DISJOINT_EXT));
    if (disjoint) {
      this.counters.gpuQueriesDisjointed += this.pendingQueries.length;
      this.discardPendingQueries();
      return;
    }

    while (this.pendingQueries.length > 0) {
      const head = this.pendingQueries[0];
      const available = Boolean(gl.getQueryParameter(head.query, gl.QUERY_RESULT_AVAILABLE));
      if (!available) break;
      const elapsedNs = Number(gl.getQueryParameter(head.query, gl.QUERY_RESULT) || 0);
      gl.deleteQuery(head.query);
      this.pendingQueries.shift();
      this.counters.gpuQueriesCompleted++;
      this.record(head.bucket, elapsedNs / 1_000_000);
    }
  }

  public beginGpuPass(bucket: string): void {
    const gl = this.gl;
    const ext = this.timerExt;
    if (!this.enabled || !gl || !ext || this.activeQuery) return;
    if (this.pendingQueries.length >= 96) {
      this.counters.gpuQueriesDropped++;
      return;
    }
    const q = gl.createQuery();
    if (!q) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    this.activeQuery = { query: q, bucket };
    this.counters.gpuQueriesStarted++;
  }

  public endGpuPass(): void {
    const gl = this.gl;
    const ext = this.timerExt;
    if (!gl || !ext || !this.activeQuery) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    this.pendingQueries.push(this.activeQuery);
    this.activeQuery = null;
  }

  public discardPendingQueries(): void {
    const gl = this.gl;
    if (gl && this.activeQuery) {
      try {
        if (this.timerExt) gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
        gl.deleteQuery(this.activeQuery.query);
      } catch {
        // Context might be lost
      }
      this.activeQuery = null;
    }
    if (gl) {
      for (const item of this.pendingQueries) {
        try {
          gl.deleteQuery(item.query);
        } catch {
          // Context might be lost
        }
      }
    }
    this.pendingQueries.length = 0;
  }

  public reset(): void {
    for (const ring of this.buckets.values()) ring.reset();
    this.lastCapFrameAt = 0;
    const supported = this.counters.gpuQueriesSupported;
    for (const k of Object.keys(this.counters) as Array<keyof typeof this.counters>) {
      if (typeof this.counters[k] === 'number') {
        (this.counters[k] as number) = 0;
      }
    }
    this.counters.gpuQueriesSupported = supported;
    this.discardPendingQueries();
  }

  public getReport(): {
    enabled: boolean;
    overrides: ForensicOverrides;
    counters: ForensicCounters;
    timings: Record<string, ForensicStatsBucket>;
  } {
    this.pollCompletedGpuQueries();
    const timings: Record<string, ForensicStatsBucket> = {};
    for (const [k, v] of Array.from(this.buckets.entries()).sort(([a], [b]) => a.localeCompare(b))) {
      timings[k] = v.summarize();
    }
    return {
      enabled: this.enabled,
      overrides: { ...this.overrides },
      counters: { ...this.counters },
      timings,
    };
  }
}

function estimateBufferGeometryBytes(geo: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const attr of Object.values(geo.attributes)) {
    if (attr && 'array' in attr && attr.array && typeof (attr.array as { byteLength?: number }).byteLength === 'number') {
      bytes += (attr.array as { byteLength: number }).byteLength;
    }
  }
  const idx = geo.getIndex();
  if (idx && idx.array && typeof (idx.array as { byteLength?: number }).byteLength === 'number') {
    bytes += (idx.array as { byteLength: number }).byteLength;
  }
  return bytes;
}

function bytesPerPixel(typeNum: number): number {
  if (typeNum === THREE.FloatType) return 16;
  if (typeNum === THREE.HalfFloatType) return 8;
  return 4;
}

function textureDimensions(tex: THREE.Texture): { width: number; height: number } {
  const img = tex.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number } | Array<{ width?: number; height?: number }> | undefined;
  if (Array.isArray(img) && img[0]) {
    return { width: img[0].width || 0, height: img[0].height || 0 };
  }
  const obj = img as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number } | undefined;
  const w = Number(obj?.width || obj?.naturalWidth || 0);
  const h = Number(obj?.height || obj?.naturalHeight || 0);
  return { width: w, height: h };
}

export function collectThreeMemoryInventory(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  extraTargets: Array<{ label: string; source: string; target: THREE.RenderTarget | null | undefined }>,
  sunShadowMap: THREE.RenderTarget | null | undefined,
): ThreeMemoryInventory {
  const geos = new Set<THREE.BufferGeometry>();
  const textures = new Map<THREE.Texture, { label: string; source: string; shared: boolean }>();

  let totalGeoBytes = 0;
  let buildingGeoBytes = 0;
  let mergedGeoBytes = 0;

  scene.traverse((obj) => {
    const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    const geo = withGeo.geometry;
    if (geo && !geos.has(geo)) {
      geos.add(geo);
      const sz = estimateBufferGeometryBytes(geo);
      totalGeoBytes += sz;
      if (obj.userData?.staticBatch || geo.userData?.mergedStaticBatch) {
        mergedGeoBytes += sz;
      } else if (sz > 500_000) {
        buildingGeoBytes += sz;
      }
    }
    const mat = withGeo.material;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const m of mats) {
      const mRecord = m as unknown as Record<string, unknown>;
      for (const prop of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'envMap']) {
        const tex = mRecord[prop];
        if (tex instanceof THREE.Texture && !textures.has(tex)) {
          const isPbr = Boolean(tex.userData?.sharedPBR);
          const isDisplay = Boolean(obj.userData?.isScreen || obj.userData?.screenData);
          const source = isPbr ? 'pbr' : isDisplay ? 'smart_display' : obj.name ? `mesh:${obj.name}` : 'scene_material';
          textures.set(tex, {
            label: tex.name || `${m.name || prop}`,
            source,
            shared: isPbr || Boolean(tex.userData?.sharedAsset),
          });
        }
      }
    }
  });

  if (scene.environment instanceof THREE.Texture && !textures.has(scene.environment)) {
    textures.set(scene.environment, {
      label: scene.environment.name || 'scene.environment (PMREM)',
      source: 'pmrem',
      shared: true,
    });
  }
  if (sunShadowMap?.texture && !textures.has(sunShadowMap.texture)) {
    textures.set(sunShadowMap.texture, {
      label: 'sunLight.shadow.map',
      source: 'shadow_map',
      shared: true,
    });
  }
  for (const rt of extraTargets) {
    if (rt.target?.texture && !textures.has(rt.target.texture)) {
      textures.set(rt.target.texture, {
        label: rt.label,
        source: rt.source,
        shared: true,
      });
    }
  }

  const rows: TextureAuditRow[] = [];
  let totalCpu = 0;
  let totalGpu = 0;
  let rtGpu = 0;
  let shadowGpu = 0;
  let pmremGpu = 0;
  let pbrGpu = 0;
  let displayGpu = 0;
  let glbGpu = 0;
  let otherGpu = 0;

  for (const [tex, meta] of textures.entries()) {
    const rtMatch = extraTargets.find((x) => x.target?.texture === tex) ?? (sunShadowMap?.texture === tex ? { target: sunShadowMap } : undefined);
    const dims = rtMatch?.target
      ? { width: rtMatch.target.width, height: rtMatch.target.height }
      : textureDimensions(tex);
    const isRT = Boolean(rtMatch?.target) || Boolean((tex as { isRenderTargetTexture?: boolean }).isRenderTargetTexture);
    const bpp = bytesPerPixel(tex.type);
    const isCube = tex instanceof THREE.CubeTexture;
    const faces = isCube ? 6 : 1;
    const rawBytes = dims.width * dims.height * bpp * faces;
    const hasMips = Boolean(tex.generateMipmaps && !isRT && dims.width > 1 && dims.height > 1);
    const gpuBytes = Math.round(rawBytes * (hasMips ? 4 / 3 : 1));
    const cpuBytes = isRT ? 0 : rawBytes;

    totalCpu += cpuBytes;
    totalGpu += gpuBytes;

    if (meta.source === 'shadow_map') shadowGpu += gpuBytes;
    else if (meta.source === 'pmrem') pmremGpu += gpuBytes;
    else if (meta.source === 'render_target') rtGpu += gpuBytes;
    else if (meta.source === 'pbr') pbrGpu += gpuBytes;
    else if (meta.source === 'smart_display') displayGpu += gpuBytes;
    else if (dims.width === 1024 && dims.height === 1024 && rawBytes >= 4_000_000) glbGpu += gpuBytes;
    else otherGpu += gpuBytes;

    rows.push({
      label: meta.label,
      source: meta.source,
      width: dims.width,
      height: dims.height,
      mipmaps: hasMips,
      isRenderTarget: isRT,
      type: tex.type === THREE.HalfFloatType ? 'HalfFloat' : tex.type === THREE.FloatType ? 'Float' : 'UnsignedByte',
      estimatedCpuBytes: cpuBytes,
      estimatedGpuBytes: gpuBytes,
      shared: meta.shared,
    });
  }

  rows.sort((a, b) => b.estimatedGpuBytes - a.estimatedGpuBytes);

  const wObj = typeof window !== 'undefined' ? (window as unknown as { __atelierReactCommits?: { count: number; totalActualMs: number; maxActualMs: number } }) : undefined;

  return {
    rendererInfoMemory: {
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    },
    programCount: renderer.info.programs?.length ?? 0,
    uniqueGeometriesVisited: geos.size,
    totalGeometryBytes: totalGeoBytes,
    buildingGeometryBytes: buildingGeoBytes,
    mergedBatchGeometryBytes: mergedGeoBytes,
    uniqueTexturesVisited: textures.size,
    totalEstimatedCpuTextureBytes: totalCpu,
    totalEstimatedGpuTextureBytes: totalGpu,
    renderTargetGpuBytes: rtGpu,
    shadowMapGpuBytes: shadowGpu,
    pmremEnvGpuBytes: pmremGpu,
    pbrTextureGpuBytes: pbrGpu,
    smartDisplayTextureGpuBytes: displayGpu,
    glbEmbeddedTextureGpuBytes: glbGpu,
    otherTextureGpuBytes: otherGpu,
    textures: rows,
    reactCommits: wObj?.__atelierReactCommits ? { ...wObj.__atelierReactCommits } : undefined,
  };
}
