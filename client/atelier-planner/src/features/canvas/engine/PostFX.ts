import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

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
  private bloom: UnrealBloomPass | null = null;
  private bloomEnabled = true;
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
    if (options?.disabled) {
      this.bloomEnabled = false;
      return;
    }

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, Math.floor(renderer.domElement.width / 2)),
        Math.max(1, Math.floor(renderer.domElement.height / 2)),
      ),
      0.16,  // subtle glow on true emissive beacons without blooming walls
      0.45,  // crisp falloff
      1.06,  // strictly above diffuse daytime surfaces
    );
    this.composer.addPass(this.bloom);

    this.composer.addPass(new OutputPass()); // tone mapping + color space (r150+ pattern)
  }

  public setBloomEnabled(enabled: boolean): void {
    this.bloomEnabled = enabled && this.composer !== null;
    if (this.bloom) this.bloom.enabled = this.bloomEnabled;
  }

  /** Adjust subtle bloom strength / threshold across day, dusk and night phases. */
  public setBloomParams(strength: number, threshold = 1.06): void {
    if (!this.bloom) return;
    this.bloom.strength = strength;
    this.bloom.threshold = threshold;
  }

  /** Replace in animate(): composer.render() uses the internally bound camera. */
  public render(): void {
    if (this.composer && this.bloomEnabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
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