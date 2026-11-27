import * as THREE from 'three';
import { DAG_SCREEN_MOUNT } from '../architecture/SpatialConfig';

/** Shape of a DAG step streamed from the Cognitive Engine / App.tsx (structural match). */
export interface DagStep {
  role: string;
  status: string;
}

export interface CanvasTextureBundle {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

export class ScreenManager {
  public dagNodes: DagStep[] = [];
  public hudMesh!: THREE.Mesh;
  public hudBaseY = 5;

  private dagMesh: THREE.Mesh | null = null;
  private hudCanvas!: HTMLCanvasElement;
  private hudCtx!: CanvasRenderingContext2D;
  private hudTexture!: THREE.CanvasTexture;
  private hudLight!: THREE.PointLight;
  private lastHudSignature = '';
  private hudPrimaryAccent = '#c084fc';
  private hudSecondaryAccent = '#a78bfa';
  private hudBorderRgba = 'rgba(168, 85, 247, 0.85)';

  private dagScreens: THREE.Mesh[] = [];
  private dagShared: CanvasTextureBundle | null = null;

  initHUD(scene: THREE.Scene) {
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.width = 512;
    this.hudCanvas.height = 256;
    this.hudCtx = this.hudCanvas.getContext('2d')!;
    this.hudTexture = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTexture.colorSpace = THREE.SRGBColorSpace;

    const hudMat = new THREE.MeshBasicMaterial({ map: this.hudTexture, transparent: true, side: THREE.DoubleSide });
    this.hudMesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 2), hudMat);
    this.hudMesh.position.set(0, 5, -8.5);
    scene.add(this.hudMesh);

    this.hudLight = new THREE.PointLight(0x7c3aed, 0.72, 4.8, 2);
    this.hudLight.position.set(0, 5, -8);
    scene.add(this.hudLight);

    this.drawSystemHUD(0, 0, 0, false);
  }

  public positionHUD(brain: THREE.Vector3) {
    this.hudBaseY = brain.y + 2.6;
    this.hudMesh.position.set(brain.x, this.hudBaseY, brain.z);
    this.hudLight.position.set(brain.x, this.hudBaseY - 0.2, brain.z + 0.5);
  }

  public createDAGScreen(scene: THREE.Scene, interiorFloorY: number) {
    const bundle = this.createProjectorTexture();
    const y = interiorFloorY + DAG_SCREEN_MOUNT.hubFloorOffset + DAG_SCREEN_MOUNT.eye;
    const zFrame = DAG_SCREEN_MOUNT.zWall + DAG_SCREEN_MOUNT.screenOffset;
    const zScreen = zFrame + 0.035;

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(6.4, 3.4, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x292827, roughness: 0.4, metalness: 0.6 }),
    );
    frame.position.set(DAG_SCREEN_MOUNT.x, y, zFrame);
    scene.add(frame);

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 3),
      new THREE.MeshBasicMaterial({ map: bundle.texture, transparent: true, side: THREE.DoubleSide }),
    );
    mesh.position.set(DAG_SCREEN_MOUNT.x, y, zScreen);
    mesh.userData.dagCtx = bundle.ctx;
    mesh.userData.dagTexture = bundle.texture;
    scene.add(mesh);

    this.dagMesh = mesh;
    this.drawDAGScreen(mesh, this.dagNodes);
  }

  public adoptDAGCanvas(): CanvasTextureBundle {
    if (!this.dagShared) {
      this.dagShared = this.createProjectorTexture();
    }
    return this.dagShared;
  }

  public createProjectorTexture(): CanvasTextureBundle {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0e1118';
    ctx.fillRect(0, 0, 1024, 512);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return { canvas, ctx, texture };
  }

  public registerDAGScreen(mesh: THREE.Mesh) {
    if (!mesh.userData.screenData) {
      const bundle = this.createProjectorTexture();
      mesh.userData.screenData = bundle;
    }
    const bundle = mesh.userData.screenData as CanvasTextureBundle;
    mesh.userData.dagCtx = bundle.ctx;
    mesh.userData.dagTexture = bundle.texture;
    if (!this.dagScreens.includes(mesh)) this.dagScreens.push(mesh);
  }

  public updateDAG(_scene: THREE.Scene, steps: DagStep[]) {
    this.dagNodes = steps;
    if (this.dagMesh) this.drawDAGScreen(this.dagMesh, steps);
  }

  private drawDAGScreen(mesh: THREE.Mesh, steps: DagStep[]) {
    const ctx = mesh.userData.dagCtx as CanvasRenderingContext2D;
    if (!ctx) return;
    ctx.fillStyle = '#0A0A12';
    ctx.fillRect(0, 0, 1024, 512);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < 1024; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 512); ctx.stroke();
    }
    for (let y = 0; y < 512; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1024, y); ctx.stroke();
    }
    ctx.font = 'bold 32px Archivo, sans-serif';
    ctx.fillStyle = '#d4622b';
    ctx.fillText('DIRECTED ACYCLIC GRAPH', 40, 60);
    ctx.font = '20px JetBrains Mono, monospace';
    ctx.fillStyle = '#9ca3af';
    ctx.fillText('CEO TASK DECOMPOSITION', 40, 90);

    if (steps.length === 0) {
      ctx.fillStyle = '#6b7280';
      ctx.font = '24px Manrope, sans-serif';
      ctx.fillText('Awaiting Task Dispatch...', 40, 256);
      (mesh.userData.dagTexture as THREE.CanvasTexture).needsUpdate = true;
      return;
    }

    const stepWidth = 180, stepHeight = 80, gap = 60;
    const startX = 512 - (steps.length * (stepWidth + gap) - gap) / 2;

    steps.forEach((step, i) => {
      const x = startX + i * (stepWidth + gap);
      const y = 180;
      if (i > 0) {
        const prevX = startX + (i - 1) * (stepWidth + gap) + stepWidth;
        ctx.beginPath();
        ctx.moveTo(prevX, y + stepHeight / 2);
        ctx.lineTo(x, y + stepHeight / 2);
        ctx.strokeStyle = '#4A4A52';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.fillStyle =
        step.status === 'completed' ? '#059669'
        : step.status === 'working' ? '#D97706'
        : step.status === 'error' ? '#DC2626'
        : '#1C1C1C';
      ctx.strokeStyle = step.status === 'pending' ? '#4A4A52' : 'transparent';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, stepWidth, stepHeight, 8);
      ctx.fill();
      if (step.status === 'pending') ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 18px Archivo, sans-serif';
      ctx.fillText(step.role || 'Agent', x + 15, y + 30);
      ctx.font = '14px JetBrains Mono, monospace';
      ctx.fillStyle = '#E0E0E0';
      ctx.fillText(step.status?.toUpperCase(), x + 15, y + 55);
    });
    (mesh.userData.dagTexture as THREE.CanvasTexture).needsUpdate = true;
  }

  public setBrainAccentColor(ringHex: string, secondaryHex: string, lightHex: string) {
    this.hudPrimaryAccent = ringHex;
    this.hudSecondaryAccent = secondaryHex;
    const c = new THREE.Color(ringHex);
    this.hudBorderRgba = `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, 0.85)`;
    if (this.hudLight) this.hudLight.color.set(lightHex);
    this.lastHudSignature = '';
  }

  public drawSystemHUD(
    activeTasks: number,
    completedTasks: number,
    totalAgents: number,
    isConnected = false,
  ) {
    const sig = `${activeTasks}:${completedTasks}:${totalAgents}:${isConnected}:${this.hudPrimaryAccent}`;
    if (sig === this.lastHudSignature) return;
    this.lastHudSignature = sig;

    const ctx = this.hudCtx;
    ctx.clearRect(0, 0, 512, 256);
    ctx.fillStyle = 'rgba(18, 14, 28, 0.88)';
    ctx.beginPath();
    ctx.roundRect(10, 10, 492, 236, 16);
    ctx.fill();
    ctx.strokeStyle = this.hudBorderRgba;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(10, 10, 492, 236, 16);
    ctx.stroke();

    ctx.font = 'bold 22px Archivo, sans-serif';
    ctx.fillStyle = this.hudPrimaryAccent;
    ctx.fillText('ATELIER OS // BRAIN CORE', 26, 46);

    ctx.font = '14px JetBrains Mono, monospace';
    ctx.fillStyle = isConnected ? '#34d399' : '#f59e0b';
    ctx.fillText(isConnected ? '● GATEWAY ONLINE' : '○ GATEWAY OFFLINE', 26, 74);

    ctx.font = '17px JetBrains Mono, monospace';
    ctx.fillStyle = '#e5e7eb';
    ctx.fillText(`ACTIVE AGENTS  : ${totalAgents}`, 26, 114);
    ctx.fillText(`ACTIVE NODES   : ${activeTasks}`, 26, 144);
    ctx.fillText(`TASKS FINISHED : ${completedTasks}`, 26, 174);

    ctx.fillStyle = this.hudSecondaryAccent;
    ctx.font = '13px Manrope, sans-serif';
    ctx.fillText('Live brain telemetry & orchestration bus', 26, 214);
    this.hudTexture.needsUpdate = true;
  }

  public createScreenTexture(): CanvasTextureBundle {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#141318';
    ctx.fillRect(0, 0, 512, 256);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return { canvas, ctx, texture };
  }

  public updateAgentScreenStatus(mesh: THREE.Group, status: string) {
    const update = (c: THREE.Mesh) => {
      if (c.userData.isScreen && c.userData.screenType === 'status') {
        if (!c.userData.screenData) return;
        const { ctx, texture } = c.userData.screenData as CanvasTextureBundle;
        ctx.fillStyle = '#141318';
        ctx.fillRect(0, 0, 512, 256);
        ctx.font = 'bold 48px Archivo, sans-serif';
        ctx.fillStyle =
          status === 'working' ? '#10b981'
          : status === 'error' ? '#ef4444'
          : status === 'waiting' ? '#f59e0b'
          : status === 'celebrate' ? '#38bdf8'
          : '#9ca3af';
        ctx.fillText(status.toUpperCase(), 20, 140);
        ctx.font = '24px Manrope, sans-serif';
        ctx.fillStyle = '#6b7280';
        ctx.fillText('ATELIER OS', 20, 50);
        texture.needsUpdate = true;
      }
    };
    mesh.traverse(c => { if (c instanceof THREE.Mesh) update(c); });
    if (mesh.userData.linkedScreens) {
      mesh.userData.linkedScreens.forEach((s: THREE.Mesh) => update(s));
    }
  }

  public updateAgentLog(mesh: THREE.Group, log: string) {
    const update = (c: THREE.Mesh) => {
      if (c.userData.isScreen && c.userData.screenType === 'terminal') {
        if (!c.userData.screenData) return;
        if (!c.userData.logs) c.userData.logs = [];
        c.userData.logs.push(log);
        if (c.userData.logs.length > 8) c.userData.logs.shift();
        const { ctx, texture } = c.userData.screenData as CanvasTextureBundle;
        ctx.fillStyle = '#111827';
        ctx.fillRect(0, 0, 512, 256);
        ctx.font = '20px JetBrains Mono, monospace';
        ctx.fillStyle = '#38bdf8';
        c.userData.logs.forEach((line: string, i: number) =>
          ctx.fillText(`> ${line.substring(0, 40)}`, 10, 30 + i * 28),
        );
        texture.needsUpdate = true;
      }
    };
    mesh.traverse(c => { if (c instanceof THREE.Mesh) update(c); });
    if (mesh.userData.linkedScreens) {
      mesh.userData.linkedScreens.forEach((s: THREE.Mesh) => update(s));
    }
  }
}
