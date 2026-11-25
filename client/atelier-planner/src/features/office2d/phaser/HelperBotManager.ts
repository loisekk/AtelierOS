import Phaser from 'phaser';
import type {
  HelperBotCapability,
  HelperBotSnapshot,
  HelperBotState,
} from '../types';
import { DOOR_DEFS_2D } from './premium/planGeometry';
import { isPointBlockedByClosedDoor } from './premium/doorSystem';
import {
  findGridPath2D,
  resolveRoomOrAreaLabel,
  type ObstacleBox2D,
  type PathResult2D,
  type WorldPoint2D,
} from './navigation2d';
import { DEPTH_BAND, groundContactDepth } from './premium/campusExterior';

const BOT_WORLD_SIZE = 1.64;
const BOT_WALK_SPEED = 3.6;
const TAU = Math.PI * 2;

export const DEFAULT_HELPER_BOT_CAPABILITIES: HelperBotCapability[] = [
  'carry_documents',
  'deliver_object',
  'move_between_workstations',
  'fetch_equipment',
  'assist_research',
  'return_to_dock',
];

export interface HelperBotDef {
  id: string;
  name: string;
  modelLabel?: string;
  x: number;
  z: number;
  homeRoom: string;
  defaultPodId?: string | null;
  capabilities?: HelperBotCapability[];
  assignedEmployeeId?: string | null;
}

interface BotVisual {
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Ellipse;
  pill: Phaser.GameObjects.Text;
}

interface BotRuntime {
  id: string;
  name: string;
  modelLabel: string;
  x: number;
  z: number;
  dockX: number;
  dockZ: number;
  homeRoom: string;
  defaultPodId: string | null;
  facing: 'down' | 'up' | 'left' | 'right';
  state: HelperBotState;
  capabilities: HelperBotCapability[];
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  activeTaskLabel: string | null;
  targetLabel: string | null;
  targetPoint: WorldPoint2D | null;
  targetStateOnArrival: HelperBotState;
  blockedReason: string | null;
  blockingDoorId: string | null;
  pendingGoal: {
    x: number;
    z: number;
    label?: string;
    stateOnArrival: HelperBotState;
    activeTaskLabel?: string | null;
    assignedEmployeeId?: string | null;
    assignedEmployeeName?: string | null;
  } | null;
  path: WorldPoint2D[];
  lastProgressAt: number;
  lastProgressX: number;
  lastProgressZ: number;
  rerouteCount: number;
  taskCompleteAt: number | null;
  currentAnim: string;
}

function capabilityTaskLabel(cap: HelperBotCapability, targetName?: string | null): string {
  switch (cap) {
    case 'carry_documents':
      return targetName ? `Carrying docs to ${targetName}` : 'Carrying documents';
    case 'deliver_object':
      return targetName ? `Delivering item to ${targetName}` : 'Delivering object';
    case 'move_between_workstations':
      return targetName ? `Moving to ${targetName}` : 'Moving between pods';
    case 'fetch_equipment':
      return targetName ? `Fetching equipment for ${targetName}` : 'Fetching equipment';
    case 'assist_research':
      return targetName ? `Assisting ${targetName}` : 'Assisting research';
    case 'return_to_dock':
      return 'Returning to dock';
  }
}

function capabilityArrivalState(cap: HelperBotCapability): HelperBotState {
  if (cap === 'carry_documents' || cap === 'deliver_object') return 'delivering';
  if (cap === 'assist_research' || cap === 'fetch_equipment') return 'assisting';
  if (cap === 'return_to_dock') return 'idle';
  return 'idle';
}

function stateDotColor(state: HelperBotState): string {
  switch (state) {
    case 'navigating': return '#38bdf8';
    case 'assisting': return '#4ade80';
    case 'delivering': return '#f59e0b';
    case 'returning_to_dock': return '#a78bfa';
    case 'blocked': return '#f87171';
    default: return '#94a3b8';
  }
}

export class HelperBotManager {
  private readonly scene: Phaser.Scene;
  private readonly bots = new Map<string, BotRuntime>();
  private readonly visuals = new Map<string, BotVisual>();

  constructor(scene: Phaser.Scene, defs: HelperBotDef[]) {
    this.scene = scene;
    const hasSheet = scene.textures.exists('p2_ai_bot_sheet');

    for (const def of defs) {
      const runtime: BotRuntime = {
        id: def.id,
        name: def.name,
        modelLabel: def.modelLabel ?? 'Helper Bot',
        x: def.x,
        z: def.z,
        dockX: def.x,
        dockZ: def.z,
        homeRoom: def.homeRoom,
        defaultPodId: def.defaultPodId ?? null,
        facing: 'down',
        state: 'idle',
        capabilities: def.capabilities?.length
          ? [...def.capabilities]
          : [...DEFAULT_HELPER_BOT_CAPABILITIES],
        assignedEmployeeId: def.assignedEmployeeId ?? null,
        assignedEmployeeName: null,
        activeTaskLabel: null,
        targetLabel: null,
        targetPoint: null,
        targetStateOnArrival: 'idle',
        blockedReason: null,
        blockingDoorId: null,
        pendingGoal: null,
        path: [],
        lastProgressAt: scene.time.now,
        lastProgressX: def.x,
        lastProgressZ: def.z,
        rerouteCount: 0,
        taskCompleteAt: null,
        currentAnim: '',
      };
      this.bots.set(def.id, runtime);

      const shadow = scene.add
        .ellipse(def.x, def.z + 0.24, 1.02, 0.44, 0x0b1020, 0.26)
        .setDepth(groundContactDepth(def.z) - 0.04);

      const texKey = hasSheet ? 'p2_ai_bot_sheet' : '__DEFAULT';
      const sprite = scene.add
        .sprite(def.x, def.z, texKey, 0)
        .setDisplaySize(BOT_WORLD_SIZE, BOT_WORLD_SIZE)
        .setOrigin(0.5, 0.78)
        .setDepth(groundContactDepth(def.z + 0.14));

      sprite.setInteractive({
        hitArea: new Phaser.Geom.Rectangle(0, 2, 32, 34),
        hitAreaCallback: Phaser.Geom.Rectangle.Contains,
        useHandCursor: true,
        draggable: true,
      });
      sprite.setData('botId', def.id);
      scene.input.setDraggable(sprite);

      if (hasSheet && scene.anims.exists('bot_idle')) {
        sprite.play('bot_idle');
        runtime.currentAnim = 'bot_idle';
      }

      const pill = scene.add
        .text(def.x, def.z - 1.18, def.name, {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#e0f2fe',
          backgroundColor: 'rgba(11, 20, 36, 0.88)',
          padding: { x: 5, y: 2 },
        })
        .setOrigin(0.5, 1)
        .setDepth(DEPTH_BAND.UI_LABELS)
        .setResolution(2);

      this.visuals.set(def.id, { sprite, shadow, pill });
    }
  }

  getBotIds(): string[] {
    return Array.from(this.bots.keys());
  }

  hasBot(botId: string): boolean {
    return this.bots.has(botId);
  }

  getSnapshots(): HelperBotSnapshot[] {
    return Array.from(this.bots.values()).map(b => ({
      id: b.id,
      name: b.name,
      modelLabel: b.modelLabel,
      x: b.x,
      z: b.z,
      dockX: b.dockX,
      dockZ: b.dockZ,
      homeRoom: b.homeRoom,
      defaultPodId: b.defaultPodId,
      roomId: b.homeRoom,
      locationLabel: resolveRoomOrAreaLabel(b.x, b.z),
      facing: b.facing,
      state: b.state,
      capabilities: [...b.capabilities],
      assignedEmployeeId: b.assignedEmployeeId,
      assignedEmployeeName: b.assignedEmployeeName,
      activeTaskLabel: b.activeTaskLabel,
      targetLabel: b.targetLabel,
      blockedReason: b.blockedReason,
      blockingDoorId: b.blockingDoorId,
      pathLength: b.path.length,
    }));
  }

  getSnapshotById(botId: string): HelperBotSnapshot | null {
    return this.getSnapshots().find(b => b.id === botId) ?? null;
  }

  getOccupantPositions(excludeBotId?: string): Array<{ id: string; x: number; z: number }> {
    const out: Array<{ id: string; x: number; z: number }> = [];
    for (const [id, b] of this.bots) {
      if (id !== excludeBotId) out.push({ id, x: b.x, z: b.z });
    }
    return out;
  }

  previewPath(
    botId: string,
    tx: number,
    tz: number,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    const occ = [...employees, ...this.getOccupantPositions(botId)];
    return findGridPath2D({ x: bot.x, z: bot.z }, { x: tx, z: tz }, openDoors, furnBoxes, occ);
  }

  moveTo(
    botId: string,
    tx: number,
    tz: number,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
    opts?: {
      label?: string;
      stateOnArrival?: HelperBotState;
      navState?: HelperBotState;
      activeTaskLabel?: string | null;
      assignedEmployeeId?: string | null;
      assignedEmployeeName?: string | null;
    },
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    const occ = [...employees, ...this.getOccupantPositions(botId)];
    const res = findGridPath2D({ x: bot.x, z: bot.z }, { x: tx, z: tz }, openDoors, furnBoxes, occ);

    if (!res.reachable) {
      bot.path = [];
      bot.state = 'blocked';
      bot.blockedReason = res.blockedReason ?? 'Destination unreachable due to closed door or obstacle';
      bot.blockingDoorId = res.blockingDoorId;
      bot.targetLabel = opts?.label ?? resolveRoomOrAreaLabel(tx, tz);
      bot.targetPoint = null;
      bot.taskCompleteAt = null;
      bot.pendingGoal = res.blockingDoorId
        ? {
            x: tx,
            z: tz,
            label: opts?.label,
            stateOnArrival: opts?.stateOnArrival ?? 'idle',
            activeTaskLabel: opts?.activeTaskLabel,
            assignedEmployeeId: opts?.assignedEmployeeId,
            assignedEmployeeName: opts?.assignedEmployeeName,
          }
        : null;
      return res;
    }

    bot.path = res.waypoints;
    bot.targetPoint = { x: res.goal.x, z: res.goal.z };
    bot.targetLabel = opts?.label ?? resolveRoomOrAreaLabel(res.goal.x, res.goal.z);
    bot.targetStateOnArrival = opts?.stateOnArrival ?? 'idle';
    bot.state = opts?.navState ?? 'navigating';
    if (opts?.assignedEmployeeId !== undefined) bot.assignedEmployeeId = opts.assignedEmployeeId;
    if (opts?.assignedEmployeeName !== undefined) bot.assignedEmployeeName = opts.assignedEmployeeName;
    bot.activeTaskLabel = opts?.activeTaskLabel ?? `Navigating to ${bot.targetLabel}`;
    bot.blockedReason = null;
    bot.blockingDoorId = null;
    bot.pendingGoal = null;
    bot.taskCompleteAt = null;
    bot.lastProgressAt = this.scene.time.now;
    bot.lastProgressX = bot.x;
    bot.lastProgressZ = bot.z;
    bot.rerouteCount = 0;

    // Immediately satisfy zero-length already-at-goal commands
    if (bot.path.length <= 1 && Math.hypot(res.goal.x - bot.x, res.goal.z - bot.z) < 0.25) {
      bot.x = res.goal.x;
      bot.z = res.goal.z;
      bot.path = [];
      this.finishArrival(bot);
    }
    return res;
  }

  returnToDock(
    botId: string,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    return this.moveTo(botId, bot.dockX, bot.dockZ, openDoors, furnBoxes, employees, {
      label: `${resolveRoomOrAreaLabel(bot.dockX, bot.dockZ)} Dock`,
      stateOnArrival: 'idle',
      navState: 'returning_to_dock',
      activeTaskLabel: 'Returning to dock',
      assignedEmployeeId: null,
      assignedEmployeeName: null,
    });
  }

  assignCapability(
    botId: string,
    capability: HelperBotCapability,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; name: string; x: number; z: number }>,
    opts?: {
      targetEmployee?: { id: string; name: string; x: number; z: number } | null;
      targetPoint?: { x: number; z: number; label: string } | null;
    },
  ): PathResult2D | null {
    const bot = this.bots.get(botId);
    if (!bot) return null;
    if (capability === 'return_to_dock') {
      return this.returnToDock(botId, openDoors, furnBoxes, employees);
    }

    const emp = opts?.targetEmployee ?? null;
    if (opts?.targetPoint) {
      const tx = opts.targetPoint.x;
      const tz = opts.targetPoint.z;
      return this.moveTo(botId, tx, tz, openDoors, furnBoxes, employees, {
        label: opts.targetPoint.label,
        stateOnArrival: capabilityArrivalState(capability),
        navState: 'navigating',
        activeTaskLabel: capabilityTaskLabel(capability, opts.targetPoint.label),
        assignedEmployeeId: emp?.id ?? bot.assignedEmployeeId,
        assignedEmployeeName: emp?.name ?? bot.assignedEmployeeName,
      });
    }

    if (emp) {
      // Approach cleanly next to the employee without standing on top of them
      const offsets = [
        { dx: 1.05, dz: 0.15 },
        { dx: -1.05, dz: 0.15 },
        { dx: 0.0, dz: 1.05 },
        { dx: 0.0, dz: -1.05 },
      ];
      let best: { x: number; z: number; dist: number } | null = null;
      const occ = [...employees, ...this.getOccupantPositions(botId)];
      for (const off of offsets) {
        const candX = emp.x + off.dx;
        const candZ = emp.z + off.dz;
        const probe = findGridPath2D({ x: bot.x, z: bot.z }, { x: candX, z: candZ }, openDoors, furnBoxes, occ);
        if (probe.reachable) {
          let totalDist = 0;
          let px = bot.x;
          let pz = bot.z;
          for (const wp of probe.waypoints) {
            totalDist += Math.hypot(wp.x - px, wp.z - pz);
            px = wp.x;
            pz = wp.z;
          }
          if (!best || totalDist < best.dist) {
            best = { x: candX, z: candZ, dist: totalDist };
          }
        }
      }
      const targetX = best ? best.x : emp.x + 1.0;
      const targetZ = best ? best.z : emp.z;
      return this.moveTo(botId, targetX, targetZ, openDoors, furnBoxes, employees, {
        label: emp.name,
        stateOnArrival: capabilityArrivalState(capability),
        navState: 'navigating',
        activeTaskLabel: capabilityTaskLabel(capability, emp.name),
        assignedEmployeeId: emp.id,
        assignedEmployeeName: emp.name,
      });
    }

    // Without an external target, cycle to an open pod or stay ready in assisting state
    return this.moveTo(botId, bot.dockX + 0.9, bot.dockZ, openDoors, furnBoxes, employees, {
      label: resolveRoomOrAreaLabel(bot.dockX, bot.dockZ),
      stateOnArrival: capabilityArrivalState(capability),
      navState: 'navigating',
      activeTaskLabel: capabilityTaskLabel(capability),
    });
  }

  summonForEmployee(
    employee: { id: string; name: string; x: number; z: number },
    capability: HelperBotCapability,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; name: string; x: number; z: number }>,
    preferredBotId?: string,
  ): { botId: string; result: PathResult2D } | null {
    const candidates = Array.from(this.bots.values());
    if (candidates.length === 0) return null;

    let chosen: BotRuntime | undefined;
    if (preferredBotId) chosen = this.bots.get(preferredBotId);
    if (!chosen) {
      // Pick closest idle bot first, otherwise closest non-blocked bot
      const sorted = [...candidates].sort((a, b) => {
        const aBusy = a.state === 'idle' ? 0 : a.state === 'blocked' ? 2 : 1;
        const bBusy = b.state === 'idle' ? 0 : b.state === 'blocked' ? 2 : 1;
        if (aBusy !== bBusy) return aBusy - bBusy;
        return Math.hypot(a.x - employee.x, a.z - employee.z) - Math.hypot(b.x - employee.x, b.z - employee.z);
      });
      chosen = sorted[0];
    }
    if (!chosen) return null;

    const result = this.assignCapability(chosen.id, capability, openDoors, furnBoxes, employees, {
      targetEmployee: employee,
    });
    if (!result) return null;
    return { botId: chosen.id, result };
  }

  unassignEmployee(empId: string): boolean {
    let changed = false;
    for (const bot of this.bots.values()) {
      if (bot.assignedEmployeeId === empId) {
        bot.assignedEmployeeId = null;
        bot.assignedEmployeeName = null;
        if (bot.state === 'assisting' || bot.state === 'delivering') {
          bot.state = 'idle';
          bot.activeTaskLabel = null;
          bot.targetLabel = null;
        }
        changed = true;
      }
    }
    return changed;
  }

  resumeDoorBlockedBots(
    doorId: string,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; x: number; z: number }>,
  ): number {
    let resumed = 0;
    for (const bot of this.bots.values()) {
      if (bot.state === 'blocked' && bot.blockingDoorId === doorId && bot.pendingGoal) {
        const pg = bot.pendingGoal;
        const res = this.moveTo(bot.id, pg.x, pg.z, openDoors, furnBoxes, employees, {
          label: pg.label,
          stateOnArrival: pg.stateOnArrival,
          activeTaskLabel: pg.activeTaskLabel ?? null,
          assignedEmployeeId: pg.assignedEmployeeId,
          assignedEmployeeName: pg.assignedEmployeeName,
        });
        if (res?.reachable) resumed += 1;
      }
    }
    return resumed;
  }

  private finishArrival(bot: BotRuntime): void {
    bot.targetPoint = null;
    bot.facing = 'down';
    if (bot.targetStateOnArrival === 'idle') {
      bot.state = 'idle';
      bot.activeTaskLabel = null;
      bot.targetLabel = null;
      bot.taskCompleteAt = null;
    } else if (bot.targetStateOnArrival === 'delivering') {
      bot.state = 'delivering';
      bot.taskCompleteAt = this.scene.time.now + 2400;
    } else {
      bot.state = 'assisting';
      bot.taskCompleteAt = null;
    }
  }

  update(
    deltaMs: number,
    openDoors: Set<string>,
    furnBoxes: ObstacleBox2D[],
    employees: Array<{ id: string; name: string; x: number; z: number }>,
    selectedBotId: string | null,
    fx: Phaser.GameObjects.Graphics,
    zoom: number,
  ): boolean {
    const dtSec = Math.min(deltaMs / 1000, 0.05);
    const now = this.scene.time.now;
    const t = now / 1000;
    let changed = false;

    for (const bot of this.bots.values()) {
      if (bot.taskCompleteAt !== null && now >= bot.taskCompleteAt) {
        bot.taskCompleteAt = null;
        bot.state = 'idle';
        bot.activeTaskLabel = null;
        bot.targetLabel = null;
        changed = true;
      }

      if (bot.path.length > 0) {
        const nextWp = bot.path[0];
        if (isPointBlockedByClosedDoor(nextWp.x, nextWp.z, openDoors, DOOR_DEFS_2D)) {
          const goal = bot.targetPoint ?? bot.path[bot.path.length - 1];
          this.moveTo(bot.id, goal.x, goal.z, openDoors, furnBoxes, employees, {
            label: bot.targetLabel ?? undefined,
            stateOnArrival: bot.targetStateOnArrival,
            activeTaskLabel: bot.activeTaskLabel,
            assignedEmployeeId: bot.assignedEmployeeId,
            assignedEmployeeName: bot.assignedEmployeeName,
          });
          changed = true;
        } else {
          const dx = nextWp.x - bot.x;
          const dz = nextWp.z - bot.z;
          const dist = Math.hypot(dx, dz);
          const step = BOT_WALK_SPEED * dtSec;
          if (dist <= step + 0.04) {
            bot.x = nextWp.x;
            bot.z = nextWp.z;
            bot.path.shift();
            bot.lastProgressAt = now;
            bot.lastProgressX = bot.x;
            bot.lastProgressZ = bot.z;
            if (bot.path.length === 0) {
              this.finishArrival(bot);
              changed = true;
            }
          } else {
            bot.x += (dx / dist) * step;
            bot.z += (dz / dist) * step;
            bot.facing = Math.abs(dx) > Math.abs(dz)
              ? (dx > 0 ? 'right' : 'left')
              : (dz > 0 ? 'down' : 'up');
          }

          if (bot.path.length > 0 && now - bot.lastProgressAt >= 900) {
            const prog = Math.hypot(bot.x - bot.lastProgressX, bot.z - bot.lastProgressZ);
            if (prog < 0.07 && bot.targetPoint) {
              bot.rerouteCount += 1;
              if (bot.rerouteCount <= 2) {
                this.moveTo(bot.id, bot.targetPoint.x, bot.targetPoint.z, openDoors, furnBoxes, employees, {
                  label: bot.targetLabel ?? undefined,
                  stateOnArrival: bot.targetStateOnArrival,
                  activeTaskLabel: bot.activeTaskLabel,
                  assignedEmployeeId: bot.assignedEmployeeId,
                  assignedEmployeeName: bot.assignedEmployeeName,
                });
              } else {
                bot.path = [];
                bot.state = 'blocked';
                bot.blockedReason = 'Helper bot path obstructed; stopped cleanly';
                changed = true;
              }
            }
            bot.lastProgressAt = now;
            bot.lastProgressX = bot.x;
            bot.lastProgressZ = bot.z;
          }
        }
      }

      // Sync sprite, hover bob, animation, depth & breadcrumb path
      const vis = this.visuals.get(bot.id);
      if (vis) {
        const hoverY = bot.path.length === 0 ? Math.sin(t * 2.4 + bot.dockX) * 0.035 : 0;
        vis.sprite.setPosition(bot.x, bot.z + hoverY);
        vis.sprite.setDepth(groundContactDepth(bot.z + 0.14));
        vis.shadow.setPosition(bot.x, bot.z + 0.25);
        vis.shadow.setDepth(groundContactDepth(bot.z) - 0.04);

        const desiredAnim = bot.path.length > 0
          ? `bot_walk_${bot.facing}`
          : bot.state === 'delivering'
            ? 'bot_deliver'
            : bot.state === 'assisting'
              ? 'bot_assist'
              : 'bot_idle';
        if (desiredAnim !== bot.currentAnim && this.scene.anims.exists(desiredAnim)) {
          vis.sprite.play(desiredAnim);
          bot.currentAnim = desiredAnim;
        }

        const dot = bot.state === 'idle' ? '' : ` · ${bot.state === 'returning_to_dock' ? 'dock' : bot.state}`;
        vis.pill.setText(`${bot.name}${dot}`);
        vis.pill.setColor(stateDotColor(bot.state));
        vis.pill.setPosition(bot.x, bot.z - 1.15);
        vis.pill.setScale(0.68 / Math.max(1, zoom));
        vis.pill.setVisible(bot.id === selectedBotId || bot.path.length > 0 || bot.state !== 'idle' || zoom >= 24.0);
      }

      if (bot.path.length > 0 && (bot.id === selectedBotId || bot.state === 'navigating' || bot.state === 'returning_to_dock')) {
        const col = bot.id === selectedBotId ? 0x22d3ee : 0x38bdf8;
        fx.lineStyle(0.05, col, 0.72);
        fx.beginPath();
        fx.moveTo(bot.x, bot.z);
        for (const wp of bot.path) fx.lineTo(wp.x, wp.z);
        fx.strokePath();
        const dst = bot.path[bot.path.length - 1];
        fx.lineStyle(0.05, col, 0.9);
        fx.strokeCircle(dst.x, dst.z, 0.26 + 0.06 * Math.sin(t * 4.5));
      }

      if (bot.id === selectedBotId) {
        fx.lineStyle(0.055, 0x38bdf8, 0.95);
        for (let i = 0; i < 10; i++) {
          const a0 = (i / 10) * TAU;
          const a1 = a0 + (TAU / 10) * 0.6;
          fx.beginPath();
          fx.arc(bot.x, bot.z, 0.48, a0, a1);
          fx.strokePath();
        }
      }
    }

    return changed;
  }

  destroy(): void {
    for (const v of this.visuals.values()) {
      v.sprite.destroy();
      v.shadow.destroy();
      v.pill.destroy();
    }
    this.visuals.clear();
    this.bots.clear();
  }
}
