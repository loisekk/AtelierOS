import * as THREE from 'three';
import type { PlacedItemMeta } from '../../ai-agents/types';
import type { SitAnimationState, WorkstationSpec } from '../../simulation/types';
import { DAG_SCREEN_MOUNT } from '../architecture/SpatialConfig';
import type { WallSurfaceIndex } from '../architecture/WallSurfaceIndex';
import { renderStandbyMonitor, renderWorkingMonitor } from './SmartScreenRenderer';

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

export interface DisplayVisibilityMetrics {
  totalScreens: number;
  visibleScreens: number;
  suspendedScreens: number;
  occludedScreens: number;
  activeWorkingScreens: number;
  standbyScreens: number;
  canvasRedraws: number;
  textureUploads: number;
  roomScreensTracked: number;
}

interface SmartTerminalRecord {
  placedId: string;
  deskGroup: THREE.Group;
  mesh: THREE.Mesh;
  slot: number;
  bundle: CanvasTextureBundle;
  visible: boolean;
  occluded: boolean;
  suspended: boolean;
  mode: 'standby' | 'working';
  lastSignature: string;
  animTick: number;
  lastDrawMs: number;
  dirty: boolean;
}

export interface SmartDisplayUpdateParams {
  camera: THREE.Camera;
  placedItems: PlacedItemMeta[];
  workstations: WorkstationSpec[];
  sitStates: ReadonlyMap<string, SitAnimationState>;
  wallSurfaceIndex: WallSurfaceIndex | null;
  floorY: number;
  simTimeHHMM: string;
  isConnected: boolean;
  nowMs?: number;
  force?: boolean;
  sweepIntervalMs?: number;
  redrawBudget?: number;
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
  private dagDrawnOnce = false;
  private dagDirty = false;
  private dagAnyVisible = true;

  private terminalRecords: SmartTerminalRecord[] = [];
  private roomBoardScreens: THREE.Mesh[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projMatrix = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastVisibilityRunMs = 0;
  private canvasRedrawsCount = 0;
  private textureUploadsCount = 0;
  private workingRedrawCursor = 0;
  private readonly agentByIdScratch = new Map<string, PlacedItemMeta>();
  private readonly wsByDeskIdScratch = new Map<string, WorkstationSpec>();

  initHUD(scene: THREE.Scene) {
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.width = 512;
    this.hudCanvas.height = 256;
    this.hudCtx = this.hudCanvas.getContext('2d')!;
    this.hudTexture = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTexture.colorSpace = THREE.SRGBColorSpace;
    this.hudTexture.generateMipmaps = false;
    this.hudTexture.minFilter = THREE.LinearFilter;
    this.hudTexture.magFilter = THREE.LinearFilter;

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
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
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
    if (!this.dagAnyVisible && this.dagDrawnOnce) {
      this.dagDirty = true;
      return;
    }
    if (this.dagMesh) this.drawDAGScreen(this.dagMesh, steps);
    this.dagDrawnOnce = true;
    this.dagDirty = false;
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
    ctx.font = 'bold 32px JetBrains Mono, monospace';
    ctx.fillStyle = '#d4622b';
    ctx.fillText('DIRECTED ACYCLIC GRAPH', 40, 60);
    ctx.font = '20px JetBrains Mono, monospace';
    ctx.fillStyle = '#9ca3af';
    ctx.fillText('CEO TASK DECOMPOSITION', 40, 90);

    if (steps.length === 0) {
      ctx.fillStyle = '#6b7280';
      ctx.font = '24px JetBrains Mono, monospace';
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
      ctx.font = 'bold 18px JetBrains Mono, monospace';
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

    ctx.font = 'bold 22px JetBrains Mono, monospace';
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
    ctx.font = '13px JetBrains Mono, monospace';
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
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return { canvas, ctx, texture };
  }

  public updateAgentScreenStatus(mesh: THREE.Group, status: string) {
    const update = (c: THREE.Mesh) => {
      const rec = this.terminalRecords.find(r => r.mesh === c);
      if (rec) {
        rec.dirty = true;
        return;
      }
      if (c.userData.isScreen && c.userData.screenType === 'status') {
        if (!c.userData.screenData) return;
        const { ctx, texture } = c.userData.screenData as CanvasTextureBundle;
        ctx.fillStyle = '#141318';
        ctx.fillRect(0, 0, 512, 256);
        ctx.font = 'bold 48px JetBrains Mono, monospace';
        ctx.fillStyle =
          status === 'working' ? '#10b981'
          : status === 'error' ? '#ef4444'
          : status === 'waiting' ? '#f59e0b'
          : status === 'celebrate' ? '#38bdf8'
          : '#9ca3af';
        ctx.fillText(status.toUpperCase(), 20, 140);
        ctx.font = '24px JetBrains Mono, monospace';
        ctx.fillStyle = '#6b7280';
        ctx.fillText('ATELIER OS', 20, 50);
        texture.needsUpdate = true;
        this.canvasRedrawsCount++;
        this.textureUploadsCount++;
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
        const rec = this.terminalRecords.find(r => r.mesh === c);
        if (rec) {
          rec.dirty = true;
          return;
        }
        if (c.userData.screenSuspended) return;
        const { ctx, texture } = c.userData.screenData as CanvasTextureBundle;
        ctx.fillStyle = '#111827';
        ctx.fillRect(0, 0, 512, 256);
        ctx.font = '20px JetBrains Mono, monospace';
        ctx.fillStyle = '#38bdf8';
        c.userData.logs.forEach((line: string, i: number) =>
          ctx.fillText(`> ${line.substring(0, 40)}`, 10, 30 + i * 28),
        );
        texture.needsUpdate = true;
        this.canvasRedrawsCount++;
        this.textureUploadsCount++;
      }
    };
    mesh.traverse(c => { if (c instanceof THREE.Mesh) update(c); });
    if (mesh.userData.linkedScreens) {
      mesh.userData.linkedScreens.forEach((s: THREE.Mesh) => update(s));
    }
  }

  public registerTerminalScreen(
    placedId: string,
    deskGroup: THREE.Group,
    screenMesh: THREE.Mesh,
    slot: number,
    bundle: CanvasTextureBundle,
  ): void {
    if (!screenMesh.geometry.boundingSphere) {
      screenMesh.geometry.computeBoundingSphere();
    }
    const existing = this.terminalRecords.find(r => r.mesh === screenMesh);
    if (existing) {
      existing.placedId = placedId;
      existing.deskGroup = deskGroup;
      existing.slot = slot;
      existing.bundle = bundle;
      existing.dirty = true;
      return;
    }

    // Draw initial dim standby desktop so zero monitors start as featureless blank black
    renderStandbyMonitor(bundle.ctx, {
      mode: 'standby',
      slot,
      role: '',
      agentName: '',
      simTimeHHMM: '09:00',
      isConnected: false,
      logs: [],
      animTick: 0,
    });
    bundle.texture.needsUpdate = true;
    screenMesh.userData.screenSuspended = false;

    this.terminalRecords.push({
      placedId,
      deskGroup,
      mesh: screenMesh,
      slot,
      bundle,
      visible: true,
      occluded: false,
      suspended: false,
      mode: 'standby',
      lastSignature: 'init_standby',
      animTick: 0,
      lastDrawMs: 0,
      dirty: true,
    });
  }

  public registerRoomBoardScreen(screenMesh: THREE.Mesh): void {
    if (!screenMesh.geometry.boundingSphere) {
      screenMesh.geometry.computeBoundingSphere();
    }
    if (!this.roomBoardScreens.includes(screenMesh)) {
      this.roomBoardScreens.push(screenMesh);
    }
  }

  public unregisterScreensInObject(root: THREE.Object3D): void {
    const meshesToRemove = new Set<THREE.Mesh>();
    root.traverse((c) => {
      if (c instanceof THREE.Mesh) meshesToRemove.add(c);
    });
    if (meshesToRemove.size === 0) return;
    this.terminalRecords = this.terminalRecords.filter((r) => !meshesToRemove.has(r.mesh));
    this.roomBoardScreens = this.roomBoardScreens.filter((m) => !meshesToRemove.has(m));
    this.dagScreens = this.dagScreens.filter((m) => !meshesToRemove.has(m));
  }

  public clearSmartScreens(): void {
    this.terminalRecords = [];
    this.roomBoardScreens = [];
    this.dagScreens = [];
    this.lastVisibilityRunMs = 0;
  }

  private testMeshVisibility(
    mesh: THREE.Mesh,
    cam: THREE.Camera,
    wallSurfaceIndex: WallSurfaceIndex | null,
    floorY: number,
  ): { visible: boolean; occluded: boolean } {
    if (mesh.matrixWorldNeedsUpdate) {
      mesh.updateWorldMatrix(true, false);
    }
    if (!mesh.geometry.boundingSphere) {
      mesh.geometry.computeBoundingSphere();
    }
    if (!this.frustum.intersectsObject(mesh)) {
      return { visible: false, occluded: false };
    }

    mesh.getWorldPosition(this.tmpPos);
    const dist = cam.position.distanceTo(this.tmpPos);
    if (dist > 62) {
      return { visible: false, occluded: false };
    }

    if (wallSurfaceIndex && (cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const dx = this.tmpPos.x - cam.position.x;
      const dz = this.tmpPos.z - cam.position.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist > 1.2) {
        const hit = wallSurfaceIndex.raycastHorizontal(
          cam.position.x,
          floorY + 1.45,
          cam.position.z,
          dx,
          dz,
          horizDist - 0.35,
        );
        if (hit && hit.dist < horizDist - 0.55) {
          const t = hit.dist / horizDist;
          const rayYAtWall = cam.position.y + (this.tmpPos.y - cam.position.y) * t;
          // If 3D sightline hits below physical top of cutaway wall (~2.95m), wall occludes monitor
          if (rayYAtWall < floorY + 2.95) {
            return { visible: false, occluded: true };
          }
        }
      }
    }

    return { visible: true, occluded: false };
  }

  public updateSmartDisplays(params: SmartDisplayUpdateParams): DisplayVisibilityMetrics {
    const nowMs = params.nowMs ?? performance.now();
    const camMovedDist = params.camera.position.distanceTo(this.lastCamPos);
    const sweepIntervalMs = params.sweepIntervalMs ?? 280;
    const sinceLastSweep = nowMs - this.lastVisibilityRunMs;
    const needVisibilitySweep =
      Boolean(params.force) ||
      this.lastVisibilityRunMs === 0 ||
      (camMovedDist >= 0.40 && sinceLastSweep >= Math.min(180, sweepIntervalMs)) ||
      sinceLastSweep >= sweepIntervalMs;
    const anyVisibleDirty = this.terminalRecords.some((r) => r.dirty && !r.suspended);
    const anyDagFlush = Boolean(this.dagDirty && this.dagAnyVisible && this.dagMesh);

    // Decouple heavy wall-occlusion raycasts from incoming log bursts; dirty visible monitors still flush promptly.
    if (!needVisibilitySweep && !anyVisibleDirty && !anyDagFlush) {
      return this.getDisplayVisibilityMetrics();
    }

    if (needVisibilitySweep) {
      this.lastVisibilityRunMs = nowMs;
      this.lastCamPos.copy(params.camera.position);
      params.camera.updateMatrixWorld();
      this.projMatrix.multiplyMatrices(params.camera.projectionMatrix, params.camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.projMatrix);
    }

    const agentById = this.agentByIdScratch;
    agentById.clear();
    for (const item of params.placedItems) {
      if (item.role) agentById.set(item.id, item);
    }
    const wsByDeskId = this.wsByDeskIdScratch;
    wsByDeskId.clear();
    for (const ws of params.workstations) {
      if (ws.deskItemId) wsByDeskId.set(ws.deskItemId, ws);
    }

    if (needVisibilitySweep) {
      // Update room boards & DAG screens visibility state
      for (const rb of this.roomBoardScreens) {
        const vis = this.testMeshVisibility(rb, params.camera, params.wallSurfaceIndex, params.floorY);
        rb.userData.screenSuspended = !vis.visible;
      }

      let anyDagVis = false;
      for (const dag of this.dagScreens) {
        const vis = this.testMeshVisibility(dag, params.camera, params.wallSurfaceIndex, params.floorY);
        dag.userData.screenSuspended = !vis.visible;
        if (vis.visible) anyDagVis = true;
      }
      if (this.dagMesh) {
        const vis = this.testMeshVisibility(this.dagMesh, params.camera, params.wallSurfaceIndex, params.floorY);
        this.dagMesh.userData.screenSuspended = !vis.visible;
        if (vis.visible) anyDagVis = true;
      }
      const prevDagVis = this.dagAnyVisible;
      this.dagAnyVisible = this.dagScreens.length === 0 && !this.dagMesh ? true : anyDagVis;
      if (this.dagAnyVisible && (!prevDagVis || this.dagDirty) && this.dagMesh) {
        this.drawDAGScreen(this.dagMesh, this.dagNodes);
        this.dagDirty = false;
        this.canvasRedrawsCount++;
        this.textureUploadsCount++;
      }
    } else if (anyDagFlush && this.dagMesh) {
      this.drawDAGScreen(this.dagMesh, this.dagNodes);
      this.dagDirty = false;
      this.canvasRedrawsCount++;
      this.textureUploadsCount++;
    }

    // Update visible workstation monitors cleanly within tier redraw budget
    let routineRedrawsBudget = params.force ? this.terminalRecords.length : (params.redrawBudget ?? 2);
    const totalRecords = this.terminalRecords.length;
    const startCursor = totalRecords > 0 ? this.workingRedrawCursor % totalRecords : 0;
    for (let offset = 0; offset < totalRecords; offset++) {
      const idx = (startCursor + offset) % totalRecords;
      const rec = this.terminalRecords[idx];
      const wasSuspended = rec.suspended;
      if (needVisibilitySweep) {
        const vis = this.testMeshVisibility(rec.mesh, params.camera, params.wallSurfaceIndex, params.floorY);
        rec.visible = vis.visible;
        rec.occluded = vis.occluded;
        rec.suspended = !vis.visible;
        rec.mesh.userData.screenSuspended = rec.suspended;
      }

      const directAgent = agentById.get(rec.placedId);
      const linkedAgentId = wsByDeskId.get(rec.placedId)?.occupiedByAgentId ?? null;
      const occupant = directAgent ?? (linkedAgentId ? agentById.get(linkedAgentId) : undefined);

      const sitState = occupant ? params.sitStates.get(occupant.id) : undefined;
      const isSeatedAtDesk = sitState !== 'walking_away' && sitState !== 'standing_up';
      const isWorking = Boolean(
        occupant &&
          isSeatedAtDesk &&
          (occupant.status === 'working' || occupant.status === 'celebrate'),
      );
      const mode: 'standby' | 'working' = isWorking ? 'working' : 'standby';
      rec.mode = mode;

      // CRITICAL PERF & BEHAVIOR GUARANTEE: Off-camera / occluded screens NEVER redraw or upload textures
      if (rec.suspended) {
        continue;
      }

      const role = occupant?.role ?? '';
      const agentName = occupant?.name ?? '';
      const logs = Array.isArray(rec.mesh.userData.logs) ? (rec.mesh.userData.logs as string[]) : [];
      const lastLog = logs.length > 0 ? logs[logs.length - 1] : '';
      const stateSig = `${mode}|${role}|${agentName}|${params.simTimeHHMM}|${params.isConnected ? 1 : 0}|${logs.length}:${lastLog}|${rec.slot}`;

      const stateChanged = rec.dirty || wasSuspended || rec.lastSignature !== stateSig;
      const workingTickDue = mode === 'working' && nowMs - rec.lastDrawMs >= 1650 && routineRedrawsBudget > 0;

      if (!stateChanged && !workingTickDue) {
        continue;
      }

      if (workingTickDue && !stateChanged) {
        rec.animTick++;
        routineRedrawsBudget--;
        this.workingRedrawCursor = (idx + 1) % totalRecords;
      }

      const renderArgs = {
        mode,
        slot: rec.slot,
        role,
        agentName,
        simTimeHHMM: params.simTimeHHMM,
        isConnected: params.isConnected,
        logs,
        animTick: rec.animTick,
      };
      if (mode === 'working') {
        renderWorkingMonitor(rec.bundle.ctx, renderArgs);
      } else {
        renderStandbyMonitor(rec.bundle.ctx, renderArgs);
      }

      const mat = rec.mesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = mode === 'working' ? 0.80 : 0.42;
      rec.bundle.texture.needsUpdate = true;
      rec.lastSignature = stateSig;
      rec.lastDrawMs = nowMs;
      rec.dirty = false;
      this.canvasRedrawsCount++;
      this.textureUploadsCount++;
    }

    return this.getDisplayVisibilityMetrics();
  }

  public getDisplayVisibilityMetrics(): DisplayVisibilityMetrics {
    let visible = 0;
    let suspended = 0;
    let occluded = 0;
    let working = 0;
    let standby = 0;

    for (const r of this.terminalRecords) {
      if (r.visible) visible++;
      if (r.suspended) suspended++;
      if (r.occluded) occluded++;
      if (r.mode === 'working') working++;
      else standby++;
    }

    const extraVisibleRoomScreens =
      this.roomBoardScreens.filter((m) => !m.userData.screenSuspended).length +
      this.dagScreens.filter((m) => !m.userData.screenSuspended).length;
    const extraTotalRoomScreens = this.roomBoardScreens.length + this.dagScreens.length;
    const extraSuspendedRoomScreens = extraTotalRoomScreens - extraVisibleRoomScreens;

    return {
      totalScreens: this.terminalRecords.length + extraTotalRoomScreens,
      visibleScreens: visible + extraVisibleRoomScreens,
      suspendedScreens: suspended + extraSuspendedRoomScreens,
      occludedScreens: occluded,
      activeWorkingScreens: working,
      standbyScreens: standby,
      canvasRedraws: this.canvasRedrawsCount,
      textureUploads: this.textureUploadsCount,
      roomScreensTracked: extraTotalRoomScreens,
    };
  }
}
