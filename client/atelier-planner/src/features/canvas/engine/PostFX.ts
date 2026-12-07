import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { ForensicProfiler } from './ForensicProfiler';

interface WrappablePass {
  enabled: boolean;
  renderToScreen: boolean;
  render: (
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ) => void;
}

/**
 * PostFX — Phase 13 "Cinematic Upgrade" (H1).
 *
 * One EffectComposer pipeline replaces the raw renderer.render() call:
 *   RenderPass → UnrealBloomPass (subtle warm glow) → OutputPass
 * (OutputPass = the modern r150+ pattern: it applies the renderer's
 * tone mapping + sRGB color space at the END of the chain, so the
 * intermediate render targets stay linear-HDR and the bloom math is
 * physically correct.)
 *
 * Only true emissives bloom (threshold 1.0): agent screens, the CEO
 * brain core, pendant bulbs, DAG projectors, new accent lighting.
 * Scene-energy contract: sunlit diffuse surfaces are kept BELOW 1.0 linear
 * (sun 1.7 + hemisphere 0.45 + exposure 1.25) so threshold 1.0 can never
 * catch a wall — the walls are matte because the ENERGY is matte, not the
 * bloom config. Strength 0.22 = subtle glow, not sci-fi bloom.
 * Half-resolution bloom mips internally = negligible GPU cost.
 */
export class PostFX {
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private bloomEnabled = false;
  private bloomStrength = 0.16;
  private bloomThreshold = 1.06;
  private outputEnabled = true;
  private disabled = false;
  private profiler: ForensicProfiler | null = null;
  private passWrapped = false;
  private lastFrameShadowDirty = false;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.Camera;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    options?: { disabled?: boolean },
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.disabled = Boolean(options?.disabled);
  }

  private ensureComposer(): void {
    if (this.disabled || this.composer) return;
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, Math.floor(this.renderer.domElement.width / 2)),
        Math.max(1, Math.floor(this.renderer.domElement.height / 2)),
      ),
      this.bloomStrength,
      0.45,
      this.bloomThreshold,
    );
    this.bloom.enabled = this.bloomEnabled;
    this.composer.addPass(this.bloom);

    this.outputPass = new OutputPass(); // tone mapping + color space (r150+ pattern)
    this.outputPass.enabled = this.outputEnabled;
    this.composer.addPass(this.outputPass);
    this.passWrapped = false;
  }

  private releaseComposer(): void {
    this.bloom?.dispose();
    this.bloom = null;
    this.composer?.dispose();
    this.composer = null;
    this.renderPass = null;
    this.outputPass = null;
    this.passWrapped = false;
  }

  public setProfiler(profiler: ForensicProfiler | null): void {
    this.profiler = profiler;
  }

  public setOutputPassEnabled(enabled: boolean): void {
    this.outputEnabled = enabled;
    if (this.outputPass) this.outputPass.enabled = enabled;
  }

  private ensurePassesWrapped(): void {
    if (this.passWrapped || !this.renderPass || !this.bloom || !this.outputPass) return;
    const wrap = (pass: WrappablePass, cpuKey: string, gpuKeyFn: () => string) => {
      const orig = pass.render.bind(pass);
      pass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
        const prof = this.profiler;
        if (!prof || !prof.enabled) {
          orig(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
          return;
        }
        const t0 = performance.now();
        const gpuBucket = gpuKeyFn();
        prof.beginGpuPass(gpuBucket);
        orig(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
        prof.endGpuPass();
        const dtMs = performance.now() - t0;
        prof.record(cpuKey, dtMs);
        if (cpuKey === 'pass_render_cpu') {
          prof.record(this.lastFrameShadowDirty ? 'pass_render_shadow_cpu' : 'pass_render_clean_cpu', dtMs);
        }
      };
    };
    wrap(this.renderPass as unknown as WrappablePass, 'pass_render_cpu', () =>
      this.lastFrameShadowDirty ? 'gpu_render_shadow' : 'gpu_render_clean',
    );
    wrap(this.bloom as unknown as WrappablePass, 'pass_bloom_cpu', () => 'gpu_bloom');
    wrap(this.outputPass as unknown as WrappablePass, 'pass_output_cpu', () => 'gpu_output');
    this.passWrapped = true;
  }

  public setBloomEnabled(enabled: boolean): void {
    if (this.disabled || !enabled) {
      this.bloomEnabled = false;
      this.releaseComposer();
      return;
    }
    this.bloomEnabled = true;
    this.ensureComposer();
    if (this.bloom) this.bloom.enabled = true;
  }

  /** Adjust subtle bloom strength / threshold across day, dusk and night phases. */
  public setBloomParams(strength: number, threshold = 1.06): void {
    this.bloomStrength = strength;
    this.bloomThreshold = threshold;
    if (!this.bloom) return;
    this.bloom.strength = strength;
    this.bloom.threshold = threshold;
  }

  /** Replace in animate(): composer.render() uses the internally bound camera. */
  public render(shadowWasDirty = false): void {
    const prof = this.profiler?.enabled ? this.profiler : null;
    if (prof) {
      this.lastFrameShadowDirty = shadowWasDirty;
      if (prof.overrides.forceDirectRender || !this.composer || !this.bloomEnabled) {
        const directBucket = shadowWasDirty ? 'gpu_direct_shadow' : 'gpu_direct_clean';
        const t0 = performance.now();
        prof.beginGpuPass(directBucket);
        this.renderer.render(this.scene, this.camera);
        prof.endGpuPass();
        prof.record('pass_direct_cpu', performance.now() - t0);
        return;
      }
      this.ensurePassesWrapped();
      this.composer.render();
      return;
    }

    if (this.composer && this.bloomEnabled) {
      this.composer.render();
    } else if (this.composer && !this.outputEnabled) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public getRenderTargetEntries(): Array<{ label: string; source: string; target: THREE.WebGLRenderTarget }> {
    const out: Array<{ label: string; source: string; target: THREE.WebGLRenderTarget }> = [];
    if (this.composer) {
      out.push({ label: 'EffectComposer.rt1', source: 'render_target', target: this.composer.renderTarget1 });
      out.push({ label: 'EffectComposer.rt2', source: 'render_target', target: this.composer.renderTarget2 });
    }
    const bloomT = this.bloom;
    if (bloomT?.renderTargetBright) {
      out.push({ label: 'UnrealBloom.bright', source: 'render_target', target: bloomT.renderTargetBright });
    }
    bloomT?.renderTargetsHorizontal?.forEach((rt, idx) => {
      out.push({ label: `UnrealBloom.h${idx}`, source: 'render_target', target: rt });
    });
    bloomT?.renderTargetsVertical?.forEach((rt, idx) => {
      out.push({ label: `UnrealBloom.v${idx}`, source: 'render_target', target: rt });
    });
    return out;
  }

  /** View-switch hook — keep RenderPass in sync with the active camera. */
  public setCamera(camera: THREE.Camera): void {
    this.camera = camera;
    if (this.composer) {
      (this.composer.passes[0] as RenderPass).camera = camera;
    }
  }

  public resize(w: number, h: number): void {
    this.composer?.setSize(w, h);
    this.bloom?.setSize(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
  }

  public dispose(): void {
    this.bloom?.dispose();
    this.composer?.dispose();
  }
}