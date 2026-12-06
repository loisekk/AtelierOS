import * as THREE from 'three';
import type { QualityTier } from '../../simulation/qualitySettings';

export type GlassPresetKind = 'clear' | 'tinted' | 'frosted' | 'brain';

export interface GlassMetrics {
  qualityTier: QualityTier;
  usingPhysicalMaterial: boolean;
  usingPhysicalTransmission: boolean;
  isSoftwareRenderer: boolean;
  registeredGlassMeshes: number;
  windowAssemblies: number;
  brainGlassArcs: number;
  glassDoorsCount: number;
  glassMaterialInstances: number;
}

interface PresetPair {
  ultra: THREE.Material;
  standard: THREE.Material;
}

/**
 * Shared architectural glass and anodized bronze-metal material library.
 * Keeps `MeshPhysicalMaterial` strictly limited to Ultra tier without multi-pass
 * transmission FBO overhead, with crisp shared `MeshStandardMaterial` presets for Eco & Balanced.
 */
class SharedGlassLibrary {
  readonly bronzeFrameMat = new THREE.MeshStandardMaterial({
    color: 0x26211d,
    roughness: 0.36,
    metalness: 0.82,
    envMapIntensity: 0.65,
  });

  readonly bronzeMullionMat = new THREE.MeshStandardMaterial({
    color: 0x38302a,
    roughness: 0.42,
    metalness: 0.72,
    envMapIntensity: 0.55,
  });

  readonly brushedBrassPullMat = new THREE.MeshStandardMaterial({
    color: 0xd6ad60,
    roughness: 0.24,
    metalness: 0.88,
    envMapIntensity: 0.85,
  });

  private readonly presets: Record<GlassPresetKind, PresetPair> = {
    clear: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0xdff2ff,
        transparent: true,
        opacity: 0.24,
        roughness: 0.08,
        metalness: 0.04,
        transmission: 0,
        ior: 1.5,
        reflectivity: 0.88,
        clearcoat: 0.92,
        clearcoatRoughness: 0.08,
        envMapIntensity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0xbfe2f7,
        transparent: true,
        opacity: 0.30,
        roughness: 0.14,
        metalness: 0.28,
        envMapIntensity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
    tinted: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0x7db3cf,
        transparent: true,
        opacity: 0.42,
        roughness: 0.08,
        metalness: 0.12,
        ior: 1.52,
        reflectivity: 0.94,
        specularIntensity: 1.0,
        clearcoat: 0.90,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.15,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0x6b9ebb,
        transparent: true,
        opacity: 0.44,
        roughness: 0.18,
        metalness: 0.34,
        envMapIntensity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
    frosted: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0xe9eff5,
        transparent: true,
        opacity: 0.50,
        roughness: 0.34,
        metalness: 0.06,
        ior: 1.48,
        clearcoat: 0.40,
        envMapIntensity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0xdde5ed,
        transparent: true,
        opacity: 0.52,
        roughness: 0.42,
        metalness: 0.12,
        envMapIntensity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
    brain: {
      ultra: new THREE.MeshPhysicalMaterial({
        color: 0xa6cff2,
        transparent: true,
        opacity: 0.30,
        roughness: 0.07,
        metalness: 0.10,
        ior: 1.50,
        reflectivity: 0.94,
        specularIntensity: 1.0,
        clearcoat: 0.94,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.05,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      standard: new THREE.MeshStandardMaterial({
        color: 0x8bb6df,
        transparent: true,
        opacity: 0.32,
        roughness: 0.16,
        metalness: 0.30,
        envMapIntensity: 0.70,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    },
  };

  private meshes = new Set<THREE.Mesh>();
  private tier: QualityTier = 'balanced';
  private softwareRenderer = false;
  private counts = { windows: 0, brainArcs: 0, doors: 0 };

  setSoftwareRenderer(isSoftware: boolean): void {
    this.softwareRenderer = isSoftware;
    if (isSoftware) this.applyQualityTier('eco');
  }

  getMaterial(preset: GlassPresetKind): THREE.Material {
    return this.tier === 'ultra' && !this.softwareRenderer
      ? this.presets[preset].ultra
      : this.presets[preset].standard;
  }

  registerGlassMesh(mesh: THREE.Mesh, preset: GlassPresetKind): void {
    mesh.userData.glassPreset = preset;
    mesh.material = this.getMaterial(preset);
    mesh.renderOrder = 4;
    this.meshes.add(mesh);
  }

  replaceGlassMeshes(removed: readonly THREE.Mesh[], added: THREE.Mesh, preset: GlassPresetKind): void {
    for (const r of removed) this.meshes.delete(r);
    this.registerGlassMesh(added, preset);
  }

  setCounts(partial: Partial<{ windows: number; brainArcs: number; doors: number }>): void {
    if (partial.windows !== undefined) this.counts.windows = partial.windows;
    if (partial.brainArcs !== undefined) this.counts.brainArcs = partial.brainArcs;
    if (partial.doors !== undefined) this.counts.doors = partial.doors;
  }

  applyQualityTier(tier: QualityTier): void {
    this.tier = tier;
    for (const mesh of this.meshes) {
      const preset = mesh.userData.glassPreset as GlassPresetKind | undefined;
      if (!preset || !(preset in this.presets)) continue;
      mesh.material = this.getMaterial(preset);
    }
  }

  resetMeshes(): void {
    this.meshes.clear();
    this.counts = { windows: 0, brainArcs: 0, doors: 0 };
  }

  getMetrics(): GlassMetrics {
    const physical = this.tier === 'ultra' && !this.softwareRenderer;
    return {
      qualityTier: this.tier,
      usingPhysicalMaterial: physical,
      usingPhysicalTransmission: false,
      isSoftwareRenderer: this.softwareRenderer,
      registeredGlassMeshes: this.meshes.size,
      windowAssemblies: this.counts.windows,
      brainGlassArcs: this.counts.brainArcs,
      glassDoorsCount: this.counts.doors,
      glassMaterialInstances: 4,
    };
  }
}

export const glassLibrary = new SharedGlassLibrary();
