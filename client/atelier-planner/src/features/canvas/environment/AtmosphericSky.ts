import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { DynamicEnvironmentState } from '../architecture/EnvironmentConfig';

/**
 * Physical atmospheric scattering sky (`THREE.Sky`), animated FBM clouds,
 * night star dome, and moon orb driven continuously by `DynamicEnvironmentState`.
 */
export class AtmosphericSky {
  private readonly scene: THREE.Scene;
  private readonly sky: Sky;
  private readonly nightFloorUniform = { value: 0 };
  private readonly stars: THREE.Points;
  private readonly starMat: THREE.PointsMaterial;
  private readonly moon: THREE.Mesh;
  private readonly moonMat: THREE.MeshBasicMaterial;
  private readonly sunVec = new THREE.Vector3();
  private readonly moonVec = new THREE.Vector3();
  private cloudsEnabled = true;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Physical Three.js Sky with clamped sky radiance (strictly < PostFX bloom threshold 1.06)
    // and deep midnight-indigo base floor so daytime never blooms white and nights never crush black.
    this.sky = new Sky();
    this.sky.name = 'DynamicAtmosphericSky';
    this.sky.scale.setScalar(1200);
    const mat = this.sky.material;
    mat.uniforms.uNightFloor = this.nightFloorUniform;
    mat.fragmentShader = `uniform float uNightFloor;\n` + mat.fragmentShader.replace(
      'gl_FragColor = vec4( texColor, 1.0 );',
      `
      vec3 skyOut = (texColor * 0.34) / (vec3(1.0) + texColor * 0.46);
      vec3 nightZenith = mix(vec3(0.055, 0.088, 0.175), vec3(0.025, 0.042, 0.095), max(0.0, direction.y));
      skyOut = max(skyOut, nightZenith * uNightFloor);
      skyOut = min(skyOut, vec3(0.86));
      gl_FragColor = vec4( skyOut, 1.0 );
      `,
    );
    mat.needsUpdate = true;

    const uniforms = mat.uniforms;
    uniforms.turbidity.value = 2.4;
    uniforms.rayleigh.value = 1.15;
    uniforms.mieCoefficient.value = 0.0022;
    uniforms.mieDirectionalG.value = 0.76;
    uniforms.showSunDisc.value = 0; // avoid intense HDR solar disc point spike into PostFX bloom
    uniforms.cloudScale.value = 0.00024;
    uniforms.cloudSpeed.value = 0.00022;
    uniforms.cloudCoverage.value = 0.42;
    uniforms.cloudDensity.value = 0.56;
    uniforms.cloudElevation.value = 0.46;
    uniforms.sunPosition.value.set(180, 260, 140);
    this.scene.background = null;
    this.scene.add(this.sky);

    // 2. Soft starfield hemisphere rendered cleanly above the horizon at night
    const starCount = 520;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const r = 740;
    for (let i = 0; i < starCount; i++) {
      const u = rand() * Math.PI * 2;
      const v = 0.02 + Math.pow(rand(), 0.78) * (Math.PI * 0.46);
      const cosV = Math.cos(v);
      starPos[i * 3] = Math.cos(u) * cosV * r;
      starPos[i * 3 + 1] = Math.sin(v) * r;
      starPos[i * 3 + 2] = Math.sin(u) * cosV * r;
      const warm = rand();
      starCol[i * 3] = warm > 0.7 ? 1.0 : 0.84 + warm * 0.16;
      starCol[i * 3 + 1] = 0.88 + rand() * 0.12;
      starCol[i * 3 + 2] = warm < 0.3 ? 1.0 : 0.88 + rand() * 0.12;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));

    const dotCanvas = document.createElement('canvas');
    dotCanvas.width = 32;
    dotCanvas.height = 32;
    const ctx = dotCanvas.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.4, 'rgba(226,238,255,0.72)');
      g.addColorStop(1, 'rgba(226,238,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 32, 32);
    }
    const starTex = new THREE.CanvasTexture(dotCanvas);

    this.starMat = new THREE.PointsMaterial({
      size: 3.2,
      sizeAttenuation: false,
      map: starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.name = 'NightStarDome';
    this.stars.renderOrder = 2;
    this.stars.visible = false;
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);

    // 3. Soft silver Moon orb anchored visibly in the upper sky dome at night
    this.moonMat = new THREE.MeshBasicMaterial({
      color: 0xD8E6FF,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(14, 20, 20), this.moonMat);
    this.moon.name = 'NightMoonOrb';
    this.moon.renderOrder = 2;
    this.moon.visible = false;
    this.moon.frustumCulled = false;
    this.scene.add(this.moon);
  }

  public setCloudsEnabled(enabled: boolean): void {
    this.cloudsEnabled = enabled;
  }

  public update(env: DynamicEnvironmentState, elapsedSeconds: number): void {
    const uniforms = this.sky.material.uniforms;
    this.sunVec.set(env.skySunPosition[0], env.skySunPosition[1], env.skySunPosition[2]);
    uniforms.sunPosition.value.copy(this.sunVec);
    uniforms.turbidity.value = env.skyTurbidity;
    uniforms.rayleigh.value = env.skyRayleigh;
    uniforms.mieCoefficient.value = env.skyMieCoefficient;
    uniforms.mieDirectionalG.value = env.skyMieDirectionalG;
    uniforms.time.value = elapsedSeconds;
    uniforms.cloudCoverage.value = this.cloudsEnabled
      ? (0.42 * (1 - env.nightFactor * 0.72) + env.duskFactor * 0.10)
      : 0.0;
    uniforms.cloudDensity.value = this.cloudsEnabled
      ? (0.58 * (1 - env.nightFactor * 0.75))
      : 0.0;
    this.nightFloorUniform.value = env.nightFactor;

    const starOp = env.starOpacity;
    this.stars.visible = starOp > 0.02;
    if (this.stars.visible) {
      this.starMat.opacity = starOp;
      this.stars.rotation.y = elapsedSeconds * 0.004;
    }

    const moonOp = Math.max(0, (env.nightFactor - 0.25) / 0.75);
    this.moon.visible = moonOp > 0.02;
    if (this.moon.visible) {
      this.moonVec.set(-220, 128, -380).normalize().multiplyScalar(680);
      this.moon.position.copy(this.moonVec);
      this.moonMat.opacity = moonOp * 0.92;
    }
  }

  public dispose(): void {
    this.scene.remove(this.sky);
    this.scene.remove(this.stars);
    this.scene.remove(this.moon);
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.stars.geometry.dispose();
    this.starMat.map?.dispose();
    this.starMat.dispose();
    this.moon.geometry.dispose();
    this.moonMat.dispose();
  }
}
