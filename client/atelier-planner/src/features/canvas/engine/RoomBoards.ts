import * as THREE from 'three';
import { ROOM_ZONES } from '../architecture/SpatialConfig';
import { roomBannerFor } from '../architecture/roomLabels';
import { isStaffEmployee, type PlacedItemMeta } from '../../ai-agents/types';
import type { ProjectorSourceBinding } from '../../../platform/orchestration';
import { buildAutoRoomActivityCard } from '../../workspace/projectorActivity';
import type { ScreenManager } from './ScreenManager';

export interface RoomLiveContext {
  isConnected: boolean;
  tasks: Array<{ id: string; prompt: string; status: string; priority?: string; assigneeIds?: string[] }>;
  auditLog: Array<{ text: string; time: string }>;
  brainResponses: string[];
  dagNodes: Array<{ role: string; status: string }>;
  projectorBindings?: Record<string, ProjectorSourceBinding>;
  projectorRotationTick?: number;
  runtimeAgents?: Array<{ id: string; displayName: string; role: string; state: string; runtimeAdapter: string; deskItemId?: string | null }>;
  orchestratorTasks?: Array<{
    id: string;
    title: string;
    status: string;
    ownerAgentId?: string | null;
    priority: number;
    resultSummary?: string | null;
    verificationSummary?: string | null;
    changedFilesCount?: number;
  }>;
  liveSessions?: Array<{ sessionId: string; adapterId: string; state: string; workspaceRoot: string; pid?: number | null; agentId?: string | null }>;
  subagentActivations?: Array<{ activationId: string; childAgentId: string; parentAgentId: string; roleProfileId?: string | null; status: string; taskId?: string | null; sessionId?: string | null }>;
}

interface RoomDisplayModel {
  title: string;
  subtitle: string;
  accent: string;
  statusBadge: { text: string; color: string };
  kpis: Array<{ label: string; value: string; color?: string }>;
  rows: Array<{ text: string; color: string }>;
  footerLines: string[];
  dagSteps?: Array<{ role: string; status: string }>;
}

const DEFAULT_CONTEXT: RoomLiveContext = {
  isConnected: false,
  tasks: [],
  auditLog: [],
  brainResponses: [],
  dagNodes: [],
};

function countTypes(items: PlacedItemMeta[], types: string[]): number {
  let n = 0;
  for (const i of items) {
    if (types.includes(i.type)) n++;
  }
  return n;
}

function statusColor(status?: string): string {
  switch (status) {
    case 'working': return '#34d399';
    case 'error': return '#f87171';
    case 'waiting': return '#fbbf24';
    case 'walking': return '#38bdf8';
    case 'celebrate': return '#c084fc';
    case 'on_leave': return '#6b7280';
    default: return '#cbd5e1';
  }
}

export class RoomBoards {
  private screenManager: ScreenManager;
  private roomLogs = new Map<string, string[]>();
  private liveContext: RoomLiveContext = { ...DEFAULT_CONTEXT };

  constructor(screenManager: ScreenManager) {
    this.screenManager = screenManager;
  }

  public setLiveContext(ctx: RoomLiveContext): void {
    this.liveContext = ctx;
  }

  static zoneIdAt(x: number, z: number): string | null {
    const zn = ROOM_ZONES.find(q => x >= q.minX && x <= q.maxX && z >= q.minZ && z <= q.maxZ);
    if (zn) return zn.id;
    let best: string | null = null;
    let bestD = Infinity;
    for (const q of ROOM_ZONES) {
      const nx = Math.max(q.minX, Math.min(q.maxX, x));
      const nz = Math.max(q.minZ, Math.min(q.maxZ, z));
      const d = Math.hypot(x - nx, z - nz);
      if (d < bestD) { bestD = d; best = q.id; }
    }
    return best && bestD <= 10 ? best : null;
  }

  static zoneIdForScreen(x: number, z: number, rot = 0): string | null {
    const fx = Math.sin(rot), fz = Math.cos(rot);
    const probed = RoomBoards.zoneIdAt(x + fx * 2.2, z + fz * 2.2);
    const own = RoomBoards.zoneIdAt(x, z);
    if (probed && probed !== 'reception') return probed;
    if (own && own !== 'reception') return own;
    return probed ?? own;
  }

  public routeLog(agentPos: { x: number; z: number }, log: string): void {
    const rid = RoomBoards.zoneIdAt(agentPos.x, agentPos.z);
    if (!rid) return;
    const arr = this.roomLogs.get(rid) ?? [];
    arr.push(log);
    if (arr.length > 6) arr.shift();
    this.roomLogs.set(rid, arr);
  }

  public clear(): void {
    this.roomLogs.clear();
  }

  public redraw(placedItems: PlacedItemMeta[], meshes: Map<string, THREE.Group>): void {
    const displaysByRoom = new Map<string, Array<{ id: string; mesh: THREE.Group; isProjector: boolean }>>();

    for (const item of placedItems) {
      if (item.type !== 'wall_screen' && item.type !== 'projector_screen') continue;
      const mesh = meshes.get(item.id);
      const rid = RoomBoards.zoneIdForScreen(item.position.x, item.position.z, item.rotation);
      if (!mesh || !rid) continue;
      const list = displaysByRoom.get(rid) ?? [];
      list.push({ id: item.id, mesh, isProjector: item.type === 'projector_screen' });
      displaysByRoom.set(rid, list);
    }
    if (displaysByRoom.size === 0) return;

    const bindings = this.liveContext.projectorBindings ?? {};
    const itemById = new Map(placedItems.map((it) => [it.id, it]));
    const rtAgents = this.liveContext.runtimeAgents ?? [];
    for (const [rid, boards] of displaysByRoom) {
      // Canonical deskItemId -> room association (never infer from visual coordinates when linked).
      const roomRtAgents = rtAgents.filter((ag) => {
        if (!ag.deskItemId) return false;
        const desk = itemById.get(ag.deskItemId);
        if (!desk) return false;
        return RoomBoards.zoneIdAt(desk.position.x, desk.position.z) === rid;
      });
      boards.forEach((entry, idx) => {
        const binding = bindings[entry.id];
        let model: RoomDisplayModel;
        if (binding && binding.sourceKind !== 'room_default') {
          model = this.buildBoundDisplayModel(rid, entry.id, binding);
        } else {
          const autoCard = buildAutoRoomActivityCard({
            roomLabel: roomBannerFor(rid)?.text || rid.replace('_', ' ').toUpperCase(),
            roomAgents: roomRtAgents,
            tasks: this.liveContext.orchestratorTasks ?? [],
            sessions: this.liveContext.liveSessions ?? [],
            rotationTick: this.liveContext.projectorRotationTick ?? 0,
            recentAudit: this.liveContext.auditLog.map((a) => `[${a.time}] ${a.text}`),
          });
          model = autoCard
            ? {
                title: autoCard.heading,
                subtitle: autoCard.subheading,
                accent: autoCard.accent,
                statusBadge: { text: autoCard.badgeText, color: autoCard.badgeColor },
                kpis: [
                  { label: 'ROOM AGENTS', value: `${roomRtAgents.length}`, color: '#f8fafc' },
                  { label: 'CARD', value: `${autoCard.pageIndex + 1}/${autoCard.totalPages}`, color: autoCard.accent },
                  { label: 'MODE', value: 'AUTO', color: '#34d399' },
                ],
                rows: autoCard.rows,
                footerLines: [autoCard.footer],
              }
            : this.buildRoomDisplayModel(rid, idx, placedItems);
        }
        this.drawBoard(entry.mesh, entry.isProjector ? 'dag' : 'room_board', model);
      });
    }
  }

  private buildBoundDisplayModel(
    rid: string,
    displayId: string,
    binding: ProjectorSourceBinding,
  ): RoomDisplayModel {
    const rtAgents = this.liveContext.runtimeAgents ?? [];
    const orchTasks = this.liveContext.orchestratorTasks ?? [];
    const liveSessions = this.liveContext.liveSessions ?? [];
    const activations = this.liveContext.subagentActivations ?? [];
    const ownerAgent = binding.agentId
      ? rtAgents.find((a) => a.id === binding.agentId) ?? null
      : null;
    const ownerSession = binding.sessionId
      ? liveSessions.find((s) => s.sessionId === binding.sessionId) ?? null
      : ownerAgent
        ? liveSessions[0] ?? null
        : null;
    const scopedTasks = binding.taskId
      ? orchTasks.filter((t) => t.id === binding.taskId)
      : binding.agentId
        ? orchTasks.filter((t) => t.ownerAgentId === binding.agentId)
        : orchTasks;

    const readOnlyBadge = {
      text: binding.allowInput ? 'INPUT GRANTED' : 'READ-ONLY SOURCE',
      color: binding.allowInput ? '#fbbf24' : '#34d399',
    };
    const ownerTag = ownerAgent?.displayName || binding.agentId || binding.taskId || rid.toUpperCase();

    switch (binding.sourceKind) {
      case 'agent_terminal':
        return {
          title: `TERMINAL · ${ownerTag}`,
          subtitle: `Display ${displayId.slice(0, 10)} · Session ${(ownerSession?.sessionId ?? binding.sessionId ?? 'idle').slice(0, 12)}`,
          accent: '#fb923c',
          statusBadge: ownerSession
            ? { text: `${ownerSession.state.toUpperCase()} PID ${ownerSession.pid ?? '?'}`, color: '#34d399' }
            : readOnlyBadge,
          kpis: [
            { label: 'AGENT', value: ownerAgent?.runtimeAdapter ?? 'cli', color: '#fb923c' },
            { label: 'SESSION', value: (binding.sessionId ?? ownerSession?.sessionId ?? 'NONE').slice(0, 8), color: '#f8fafc' },
            { label: 'POSTURE', value: binding.allowInput ? 'INTERACTIVE' : 'READ-ONLY', color: readOnlyBadge.color },
          ],
          rows: [
            { text: `Workspace: ${ownerSession?.workspaceRoot ?? 'Awaiting active ConPTY session'}`, color: '#cbd5e1' },
            ...scopedTasks.slice(0, 2).map((t) => ({ text: `Task: [${t.status}] ${t.title}`, color: '#fdba74' })),
          ],
          footerLines: [`Owner: ${ownerTag} · Bound display ${displayId}`],
        };
      case 'task_board':
        return {
          title: `TASK BOARD · ${ownerTag}`,
          subtitle: `Canonical SQLite Tasks (${scopedTasks.length}) · Read-Only`,
          accent: '#38bdf8',
          statusBadge: readOnlyBadge,
          kpis: [
            { label: 'TOTAL', value: `${scopedTasks.length}`, color: '#38bdf8' },
            { label: 'DOING', value: `${scopedTasks.filter((t) => t.status === 'doing').length}`, color: '#34d399' },
            { label: 'REVIEW', value: `${scopedTasks.filter((t) => t.status === 'review').length}`, color: '#c084fc' },
          ],
          rows:
            scopedTasks.length > 0
              ? scopedTasks.slice(0, 4).map((t) => ({
                  text: `[${t.status.toUpperCase()}] ${t.title}`,
                  color: t.status === 'doing' ? '#34d399' : t.status === 'failed' ? '#f87171' : '#e2e8f0',
                }))
              : [{ text: 'No tasks recorded for this filter yet.', color: '#94a3b8' }],
          footerLines: [`Display: ${displayId} · Owner: ${ownerTag}`],
        };
      case 'process_trace':
      case 'execution_logs':
        return {
          title: `${binding.sourceKind === 'process_trace' ? 'PROCESS TRACE' : 'EXECUTION LOGS'} · ${ownerTag}`,
          subtitle: `Supervised Runtimes & Audit Trail (${liveSessions.length} live)`,
          accent: '#c084fc',
          statusBadge: readOnlyBadge,
          kpis: [
            { label: 'LIVE SESSIONS', value: `${liveSessions.length}`, color: '#34d399' },
            { label: 'SUBAGENTS', value: `${activations.length}`, color: '#c084fc' },
          ],
          rows:
            this.liveContext.auditLog.slice(0, 4).map((l) => ({ text: `[${l.time}] ${l.text}`, color: '#e9d5ff' })),
          footerLines: [`Bound display ${displayId} · Read-only telemetry`],
        };
      case 'team_status':
      case 'team_summary':
        return {
          title: `TEAM STATUS · ${rtAgents.length} AGENTS`,
          subtitle: `Hierarchy & Subagent Workers (${activations.length})`,
          accent: '#A8C97F',
          statusBadge: readOnlyBadge,
          kpis: [
            { label: 'AGENTS', value: `${rtAgents.length}`, color: '#A8C97F' },
            { label: 'WORKERS', value: `${activations.length}`, color: '#c084fc' },
            { label: 'ACTIVE', value: `${liveSessions.length}`, color: '#34d399' },
          ],
          rows: [
            ...rtAgents.slice(0, 2).map((a) => ({ text: `● ${a.displayName} (${a.runtimeAdapter} · ${a.state})`, color: '#cbd5e1' })),
            ...activations.slice(0, 2).map((act) => ({ text: `↳ Child ${act.roleProfileId || act.childAgentId}: ${act.status}`, color: '#e9d5ff' })),
          ],
          footerLines: [`Display: ${displayId} · Synced 2D/3D source`],
        };
      case 'memory_search':
      case 'code_diff':
      default:
        return {
          title: `${binding.sourceKind === 'code_diff' ? 'CODE DIFF SUMMARY' : 'MEMORY SEARCH'} · ${ownerTag}`,
          subtitle: binding.query ? `Query: ${binding.query}` : `Display ${displayId} · Read-Only`,
          accent: '#9FBEE8',
          statusBadge: readOnlyBadge,
          kpis: [
            { label: 'SOURCE', value: binding.sourceKind.toUpperCase(), color: '#9FBEE8' },
            { label: 'TASKS', value: `${scopedTasks.length}`, color: '#cbd5e1' },
          ],
          rows: [
            { text: binding.query ? `Filter: ${binding.query}` : `Linked Owner: ${ownerTag}`, color: '#dbeafe' },
            ...scopedTasks.slice(0, 2).map((t) => ({ text: `• ${t.title} [${t.status}]`, color: '#cbd5e1' })),
          ],
          footerLines: [`Display: ${displayId} · Read-only surface`],
        };
    }
  }

  private buildRoomDisplayModel(
    rid: string,
    boardIndex: number,
    placedItems: PlacedItemMeta[],
  ): RoomDisplayModel {
    const banner = roomBannerFor(rid);
    const allAgents = placedItems.filter(isStaffEmployee);
    const roomAgents = allAgents.filter(i => RoomBoards.zoneIdAt(i.position.x, i.position.z) === rid);
    const roomItems = placedItems.filter(i => !i.role && RoomBoards.zoneIdAt(i.position.x, i.position.z) === rid);
    const roomLogs = this.roomLogs.get(rid) ?? [];
    const { isConnected, tasks, auditLog, brainResponses, dagNodes } = this.liveContext;

    const workingCount = allAgents.filter(a => a.status === 'working').length;
    const walkingCount = allAgents.filter(a => a.status === 'walking').length;
    const activeTasks = tasks.filter(t => t.status === 'running');
    const doneTasks = tasks.filter(t => t.status === 'completed');
    const totalCost = placedItems.reduce((sum, i) => sum + i.price, 0);
    const totalSeats = placedItems.reduce((sum, i) => sum + (i.seats || 0), 0);
    const onlineBadge = isConnected
      ? { text: 'LIVE GATEWAY', color: '#34d399' }
      : { text: 'OFFLINE MODE', color: '#f59e0b' };

    const agentRows = (list: PlacedItemMeta[]) =>
      list.slice(0, 4).map(a => ({
        text: `● ${(a.config?.name || a.name)} · ${a.role} (${(a.status || 'idle').toUpperCase()})`,
        color: statusColor(a.status),
      }));

    switch (rid) {
      case 'home_workspace':
        return {
          title: 'HOME WORKSPACE',
          subtitle: 'CEO Executive Overview & Personal Metrics',
          accent: '#E8A15D',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'TEAM', value: `${allAgents.length}`, color: '#f8fafc' },
            { label: 'WORKING', value: `${workingCount}`, color: workingCount > 0 ? '#34d399' : '#94a3b8' },
            { label: 'SEATS', value: `${totalSeats}`, color: '#E8A15D' },
            { label: 'ASSET VAL', value: `$${Math.round(totalCost / 1000)}k`, color: '#cbd5e1' },
          ],
          rows: tasks.length > 0
            ? tasks.slice(0, 4).map(t => ({
              text: `[${t.status.toUpperCase()}] ${t.prompt}`,
              color: t.status === 'running' ? '#34d399' : '#cbd5e1',
            }))
            : [
              { text: 'CEO Residence: Marcus Vance · Ready', color: '#E8A15D' },
              { text: `Workforce: ${allAgents.length - walkingCount} seated · ${walkingCount} en route`, color: '#cbd5e1' },
              { text: isConnected ? 'Gateway link healthy — awaiting task prompt' : 'Gateway disconnected — local simulation mode', color: isConnected ? '#34d399' : '#fbbf24' },
            ],
          footerLines: auditLog.slice(0, 2).map(a => `[${a.time}] ${a.text}`),
        };

      case 'brain_chamber':
        return {
          title: 'CEO BRAIN CORE',
          subtitle: 'Cognitive Engine & Neural Telemetry',
          accent: '#C494FF',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'DAG NODES', value: `${dagNodes.length}`, color: '#C494FF' },
            { label: 'RUNNING', value: `${activeTasks.length}`, color: '#34d399' },
            { label: 'DONE', value: `${doneTasks.length}`, color: '#60a5fa' },
          ],
          rows: brainResponses.length > 0
            ? brainResponses.slice(0, 4).map(r => ({ text: r, color: '#e9d5ff' }))
            : [{ text: isConnected ? 'Neural core ready — no active decomposition' : 'No live neural stream (Gateway Offline)', color: isConnected ? '#cbd5e1' : '#fbbf24' }],
          footerLines: roomLogs.slice(-2),
          dagSteps: dagNodes,
        };

      case 'showcase':
        return {
          title: 'WORKSPACE SHOWCASE',
          subtitle: 'Active Projects & Deployment Previews',
          accent: '#49D8EC',
          statusBadge: tasks.length > 0 ? { text: `${activeTasks.length} ACTIVE`, color: '#38bdf8' } : { text: 'PORTFOLIO READY', color: '#49D8EC' },
          kpis: [
            { label: 'PROJECTS', value: `${tasks.length}`, color: '#49D8EC' },
            { label: 'SHIPPED', value: `${doneTasks.length}`, color: '#34d399' },
            { label: 'ROOMS', value: `${ROOM_ZONES.length}`, color: '#f8fafc' },
          ],
          rows: tasks.length > 0
            ? tasks.slice(0, 4).map(t => ({
              text: `◆ ${t.prompt} [${t.status.toUpperCase()}]`,
              color: t.status === 'completed' ? '#34d399' : '#38bdf8',
            }))
            : [
              { text: '◆ AtelierOS Hybrid 2D / 3D Simulation Engine', color: '#49D8EC' },
              { text: '◆ Multi-Agent Task Orchestration & Live Telemetry', color: '#cbd5e1' },
              { text: `◆ ${allAgents.length} AI Roles Deployed Across ${ROOM_ZONES.length} Rooms`, color: '#94a3b8' },
            ],
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : ['Use Dispatch Task to preview live project builds'],
          dagSteps: dagNodes,
        };

      case 'agent_space':
        return {
          title: 'AGENT SPACE',
          subtitle: 'Engineering Roster & Desk Telemetry',
          accent: '#7FD6A0',
          statusBadge: { text: `${roomAgents.length} ON FLOOR`, color: '#7FD6A0' },
          kpis: [
            { label: 'AGENTS', value: `${roomAgents.length}`, color: '#7FD6A0' },
            { label: 'STATIONS', value: `${countTypes(roomItems, ['workstation_set', 'workstation_l_shape'])}`, color: '#cbd5e1' },
            { label: 'WORKING', value: `${roomAgents.filter(a => a.status === 'working').length}`, color: '#34d399' },
          ],
          rows: roomAgents.length > 0 ? agentRows(roomAgents) : [{ text: 'Stations ready for Engineering / Design hires', color: '#94a3b8' }],
          footerLines: roomLogs.slice(-2),
        };

      case 'command_hub':
        return {
          title: 'COMMAND HUB',
          subtitle: 'Task Dispatch & Operational Control',
          accent: '#49D8EC',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'RUNNING', value: `${activeTasks.length}`, color: '#34d399' },
            { label: 'DONE', value: `${doneTasks.length}`, color: '#60a5fa' },
            { label: 'NODES', value: `${dagNodes.length}`, color: '#f59e0b' },
          ],
          rows: dagNodes.length > 0
            ? dagNodes.slice(0, 4).map(d => ({ text: `▶ ${d.role}: ${d.status.toUpperCase()}`, color: statusColor(d.status) }))
            : tasks.length > 0
              ? tasks.slice(0, 4).map(t => ({ text: `▶ ${t.prompt}`, color: '#cbd5e1' }))
              : [{ text: 'Dispatch queue clear · awaiting CEO command', color: '#94a3b8' }],
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : auditLog.slice(0, 2).map(a => a.text),
          dagSteps: dagNodes,
        };

      case 'office_floor':
        return {
          title: 'OFFICE FLOOR',
          subtitle: 'Team Activity & Operations Watch',
          accent: '#A8C97F',
          statusBadge: { text: `${roomAgents.length} ACTIVE`, color: '#A8C97F' },
          kpis: [
            { label: 'FLOOR TEAM', value: `${roomAgents.length}`, color: '#A8C97F' },
            { label: 'DESKS', value: `${countTypes(roomItems, ['workstation_set', 'workstation_l_shape'])}`, color: '#cbd5e1' },
            { label: 'IN TRANSIT', value: `${walkingCount}`, color: '#38bdf8' },
          ],
          rows: roomAgents.length > 0
            ? agentRows(roomAgents)
            : agentRows(allAgents),
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : auditLog.slice(0, 2).map(a => a.text),
        };

      case 'knowledge_hub': {
        const shelves = countTypes(roomItems, ['bookshelf_large', 'bookshelf_wall']);
        const servers = countTypes(roomItems, ['archive_server']);
        if (boardIndex % 2 === 1) {
          return {
            title: 'MEMORY & RESEARCH FEED',
            subtitle: 'Indexed Documentation & Insights',
            accent: '#9FBEE8',
            statusBadge: { text: `${brainResponses.length} INSIGHTS`, color: '#9FBEE8' },
            kpis: [
              { label: 'SHELVES', value: `${shelves}`, color: '#9FBEE8' },
              { label: 'ARCHIVES', value: `${servers}`, color: '#cbd5e1' },
            ],
            rows: brainResponses.length > 0
              ? brainResponses.slice(0, 4).map(r => ({ text: r, color: '#dbeafe' }))
              : [
                { text: 'DOC: AtelierOS Architecture & Coordinate Map', color: '#9FBEE8' },
                { text: 'DOC: Hybrid 2D/3D Agent Simulation Protocol', color: '#cbd5e1' },
                { text: 'DOC: Safety Gates & Escalation Runbook', color: '#94a3b8' },
              ],
            footerLines: roomLogs.slice(-2),
          };
        }
        return {
          title: 'KNOWLEDGE HUB',
          subtitle: 'Documents, Archives & Research Team',
          accent: '#9FBEE8',
          statusBadge: { text: `${shelves} ARCHIVE UNITS`, color: '#9FBEE8' },
          kpis: [
            { label: 'BOOKS', value: `${shelves}`, color: '#9FBEE8' },
            { label: 'SERVERS', value: `${servers}`, color: '#cbd5e1' },
            { label: 'FELLOWS', value: `${roomAgents.length}`, color: '#7FD6A0' },
          ],
          rows: roomAgents.length > 0
            ? [...agentRows(roomAgents), { text: `Index: ${shelves} shelves · ${servers} memory nodes active`, color: '#9FBEE8' }]
            : [{ text: `Memory library online (${shelves} bookshelves, ${servers} servers)`, color: '#cbd5e1' }],
          footerLines: roomLogs.length > 0 ? roomLogs.slice(-2) : ['Ready for knowledge retrieval & citations'],
        };
      }

      case 'meeting_room': {
        const waitingHere = allAgents.filter(a => a.status === 'waiting');
        const attendees = waitingHere.length > 0 ? waitingHere : roomAgents;
        if (boardIndex % 2 === 1) {
          return {
            title: 'MEETING MINUTES & DECISIONS',
            subtitle: 'Strategy Alignment Log',
            accent: '#E8C36A',
            statusBadge: { text: `${waitingHere.length} IN SESSION`, color: '#E8C36A' },
            kpis: [
              { label: 'ATTENDING', value: `${attendees.length}`, color: '#E8C36A' },
              { label: 'LOGGED', value: `${auditLog.length}`, color: '#cbd5e1' },
            ],
            rows: auditLog.length > 0
              ? auditLog.slice(0, 4).map(e => ({ text: `[${e.time}] ${e.text}`, color: '#fde68a' }))
              : [
                { text: '1. Review 3D restoration & hybrid sync health', color: '#fde68a' },
                { text: '2. Align workstation capacity & role hiring plan', color: '#cbd5e1' },
                { text: '3. Dispatch next engineering sprint objective', color: '#94a3b8' },
              ],
            footerLines: roomLogs.slice(-2),
          };
        }
        return {
          title: 'MEETING ROOM',
          subtitle: 'Strategy, Planning & Agenda',
          accent: '#E8C36A',
          statusBadge: waitingHere.length > 0 ? { text: 'MEETING ACTIVE', color: '#34d399' } : { text: 'STANDBY', color: '#E8C36A' },
          kpis: [
            { label: 'OPEN TASKS', value: `${activeTasks.length}`, color: '#34d399' },
            { label: 'ATTENDING', value: `${attendees.length}`, color: '#E8C36A' },
            { label: 'TABLES', value: `${countTypes(roomItems, ['conference_table'])}`, color: '#cbd5e1' },
          ],
          rows: tasks.length > 0
            ? tasks.slice(0, 4).map((t, i) => ({ text: `AGENDA #${i + 1}: ${t.prompt}`, color: '#fde68a' }))
            : [
              { text: 'AGENDA #1: Sprint Architecture Review', color: '#fde68a' },
              { text: 'AGENDA #2: Agent Utilization & Capacity Check', color: '#cbd5e1' },
              { text: `Use "Call Team Meeting" to convene all ${allAgents.length} agents`, color: '#94a3b8' },
            ],
          footerLines: attendees.length > 0 ? [`Convened: ${attendees.map(a => a.config?.name || a.name).join(', ')}`] : [],
        };
      }

      case 'ai_club': {
        const lounges = countTypes(roomItems, ['lounge_sofa', 'lounge_chair']);
        if (boardIndex % 2 === 1) {
          return {
            title: 'AI CLUB · MEDIA & PROMPTS',
            subtitle: 'Lounge Feed & Team Highlights',
            accent: '#C494FF',
            statusBadge: { text: 'LOUNGE OPEN', color: '#C494FF' },
            kpis: [
              { label: 'SEATING', value: `${lounges}`, color: '#C494FF' },
              { label: 'CELEBRATING', value: `${allAgents.filter(a => a.status === 'celebrate').length}`, color: '#38bdf8' },
            ],
            rows: auditLog.length > 0
              ? auditLog.slice(0, 4).map(a => ({ text: `★ ${a.text}`, color: '#e9d5ff' }))
              : [
                { text: '★ Team milestone celebrations appear here', color: '#e9d5ff' },
                { text: '★ Coffee & brainstorm corner active all day', color: '#cbd5e1' },
                { text: `★ ${allAgents.length} members registered in Atelier HQ`, color: '#94a3b8' },
              ],
            footerLines: roomLogs.slice(-2),
          };
        }
        return {
          title: 'AI CLUB LOUNGE',
          subtitle: 'Social Space, Breaks & Team Pulse',
          accent: '#C494FF',
          statusBadge: { text: `${allAgents.filter(a => a.status === 'idle').length} AT REST`, color: '#C494FF' },
          kpis: [
            { label: 'LOUNGE', value: `${lounges}`, color: '#C494FF' },
            { label: 'VISITORS', value: `${roomAgents.length}`, color: '#7FD6A0' },
            { label: 'IDLE', value: `${allAgents.filter(a => a.status === 'idle').length}`, color: '#cbd5e1' },
          ],
          rows: roomAgents.length > 0
            ? agentRows(roomAgents)
            : [
              { text: 'Lounge Status: Open for team coffee & social breaks', color: '#e9d5ff' },
              { text: `Team Pulse: ${workingCount} focused · ${allAgents.length - workingCount} available`, color: '#cbd5e1' },
            ],
          footerLines: roomLogs.slice(-2),
        };
      }

      case 'reception':
      default: {
        const arrivals = allAgents.filter(a => a.status === 'walking');
        const receptionStaff = roomAgents.length > 0
          ? roomAgents
          : allAgents.filter(a => a.role === 'Receptionist');
        return {
          title: banner?.text || 'ATELIER HQ RECEPTION',
          subtitle: 'Welcome Desk & Visitor Directory',
          accent: '#E8A15D',
          statusBadge: onlineBadge,
          kpis: [
            { label: 'STAFF', value: `${allAgents.length}`, color: '#E8A15D' },
            { label: 'ARRIVING', value: `${arrivals.length}`, color: '#38bdf8' },
            { label: 'ROOMS', value: `${ROOM_ZONES.length}`, color: '#cbd5e1' },
          ],
          rows: [
            ...(receptionStaff.length > 0
              ? receptionStaff.map(a => ({ text: `HOST: ${a.config?.name || a.name} (${(a.status || 'idle').toUpperCase()})`, color: '#34d399' }))
              : [{ text: 'Front Desk Check-In Active', color: '#E8A15D' }]),
            ...(arrivals.length > 0
              ? arrivals.slice(0, 3).map(a => ({ text: `→ Arriving: ${a.config?.name || a.name}`, color: '#38bdf8' }))
              : [{ text: `All ${allAgents.length} company personnel checked in`, color: '#cbd5e1' }]),
          ],
          footerLines: auditLog.slice(0, 2).map(a => `[${a.time}] ${a.text}`),
        };
      }
    }
  }

  private drawBoard(
    group: THREE.Object3D,
    targetScreenType: 'room_board' | 'dag',
    model: RoomDisplayModel,
  ): void {
    const signature = JSON.stringify(model);

    group.traverse(c => {
      if (!(c instanceof THREE.Mesh)) return;
      if (!c.userData.isScreen || c.userData.screenType !== targetScreenType) return;

      if (!c.userData.screenData) {
        const bundle = targetScreenType === 'dag'
          ? this.screenManager.createProjectorTexture()
          : this.screenManager.createScreenTexture();
        if (targetScreenType === 'dag') {
          const mat = c.material as THREE.MeshBasicMaterial;
          mat.map = bundle.texture;
          mat.color.setHex(0xffffff); // ensure neutral white multiplier so canvas colors render cleanly
          mat.transparent = false;
          mat.needsUpdate = true;
        } else {
          const mat = c.material as THREE.MeshStandardMaterial;
          mat.map = bundle.texture;
          mat.emissiveMap = bundle.texture;
          mat.color.setHex(0xffffff);
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity = 0.75;
          mat.roughness = 0.25;
          mat.needsUpdate = true;
        }
        c.userData.screenData = bundle;
      }

      if (c.userData.lastBoardSig === signature) return;
      c.userData.lastBoardSig = signature;

      const { canvas, ctx, texture } = c.userData.screenData as {
        canvas: HTMLCanvasElement;
        ctx: CanvasRenderingContext2D;
        texture: THREE.CanvasTexture;
      };
      const scale = canvas.width / 512;

      ctx.save();
      ctx.scale(scale, scale);

      // Dark glass background matching AtelierOS tokens
      ctx.fillStyle = '#0e1118';
      ctx.fillRect(0, 0, 512, 256);

      ctx.strokeStyle = model.accent;
      ctx.globalAlpha = 0.48;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(7, 7, 498, 242, 10);
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Top accent strip
      ctx.fillStyle = model.accent;
      ctx.fillRect(16, 15, 4, 34);

      // Header + subtitle
      ctx.textAlign = 'left';
      ctx.font = 'bold 19px Archivo, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(model.title, 28, 32);

      ctx.font = '12px Manrope, sans-serif';
      ctx.fillStyle = model.accent;
      ctx.fillText(model.subtitle, 28, 49);

      // Status pill top-right
      ctx.font = 'bold 10px JetBrains Mono, monospace';
      const badgeW = Math.max(92, ctx.measureText(model.statusBadge.text).width + 18);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath();
      ctx.roundRect(494 - badgeW, 16, badgeW, 22, 6);
      ctx.fill();
      ctx.fillStyle = model.statusBadge.color;
      ctx.textAlign = 'center';
      ctx.fillText(model.statusBadge.text, 494 - badgeW / 2, 31);
      ctx.textAlign = 'left';

      // KPI row
      const kpiW = (472 - (model.kpis.length - 1) * 8) / Math.max(1, model.kpis.length);
      model.kpis.forEach((k, i) => {
        const kx = 20 + i * (kpiW + 8);
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.roundRect(kx, 60, kpiW, 34, 6);
        ctx.fill();
        ctx.font = '9px JetBrains Mono, monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(k.label, kx + 8, 72);
        ctx.font = 'bold 13px JetBrains Mono, monospace';
        ctx.fillStyle = k.color || '#f8fafc';
        ctx.fillText(k.value, kx + 8, 88);
      });

      // Content rows
      const maxRows = model.dagSteps && model.dagSteps.length > 0 ? 2 : 4;
      model.rows.slice(0, maxRows).forEach((row, i) => {
        ctx.font = '12px JetBrains Mono, monospace';
        ctx.fillStyle = row.color;
        ctx.fillText(row.text.substring(0, 56), 20, 116 + i * 20);
      });

      // Optional compact DAG progress bar on Command/Brain/Showcase projectors
      if (model.dagSteps && model.dagSteps.length > 0) {
        const yBar = 160;
        const n = Math.min(4, model.dagSteps.length);
        const bw = (472 - (n - 1) * 8) / n;
        model.dagSteps.slice(0, n).forEach((step, idx) => {
          const bx = 20 + idx * (bw + 8);
          ctx.fillStyle = step.status === 'completed' ? 'rgba(16,185,129,0.22)' : step.status === 'working' ? 'rgba(217,119,6,0.25)' : 'rgba(255,255,255,0.06)';
          ctx.beginPath();
          ctx.roundRect(bx, yBar, bw, 32, 6);
          ctx.fill();
          ctx.font = 'bold 10px JetBrains Mono, monospace';
          ctx.fillStyle = '#f8fafc';
          ctx.fillText((step.role || 'Node').substring(0, 12), bx + 8, yBar + 14);
          ctx.font = '9px JetBrains Mono, monospace';
          ctx.fillStyle = statusColor(step.status);
          ctx.fillText(step.status.toUpperCase(), bx + 8, yBar + 26);
        });
      }

      // Footer bar
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(20, 206, 472, 1);
      ctx.font = '11px JetBrains Mono, monospace';
      ctx.fillStyle = '#7dd3fc';
      const foot = model.footerLines.slice(0, 2);
      if (foot.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.fillText(`● AtelierOS ${model.title} Telemetry Active`, 20, 226);
      } else {
        foot.forEach((line, i) => ctx.fillText(`> ${line.substring(0, 54)}`, 20, 224 + i * 16));
      }

      ctx.restore();
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
    });
  }
}
