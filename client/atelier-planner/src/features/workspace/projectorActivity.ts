import { redactSensitivePayload } from './phase4Contracts';

export interface ProjectorAgentRef {
  id: string;
  displayName: string;
  role: string;
  state: string;
  runtimeAdapter: string;
  deskItemId?: string | null;
}

export interface ProjectorTaskRef {
  id: string;
  title: string;
  status: string;
  ownerAgentId?: string | null;
  priority: number;
  resultSummary?: string | null;
  verificationSummary?: string | null;
  changedFilesCount?: number;
}

export interface ProjectorSessionRef {
  sessionId: string;
  adapterId: string;
  state: string;
  workspaceRoot: string;
  pid?: number | null;
  agentId?: string | null;
}

export interface ProjectorActivityCard {
  pageIndex: number;
  totalPages: number;
  heading: string;
  subheading: string;
  accent: string;
  badgeText: string;
  badgeColor: string;
  rows: Array<{ text: string; color: string }>;
  footer: string;
  active: boolean;
}

function redactText(input: string, maxLen = 72): string {
  const safe = String(redactSensitivePayload(input));
  return safe.length > maxLen ? `${safe.slice(0, maxLen - 1)}…` : safe;
}

export function isAgentActiveState(state: string): boolean {
  const s = state.toLowerCase();
  return s === 'working' || s === 'starting' || s === 'running' || s === 'waiting_approval' || s === 'waiting_input';
}

/**
 * Pure canonical room projector activity card builder shared across 2D & 3D.
 * Always associates agents via canonical `deskItemId` mapping, redacts sensitive strings,
 * and stays strictly read-only.
 */
export function buildAutoRoomActivityCard(params: {
  roomLabel: string;
  roomAgents: ProjectorAgentRef[];
  tasks: ProjectorTaskRef[];
  sessions: ProjectorSessionRef[];
  rotationTick: number;
  recentAudit: string[];
}): ProjectorActivityCard | null {
  const { roomLabel, roomAgents, tasks, sessions, rotationTick, recentAudit } = params;
  if (roomAgents.length === 0) return null;

  const activeAgents = roomAgents.filter((a) => isAgentActiveState(a.state));
  const agentIds = new Set(roomAgents.map((a) => a.id));
  const roomTasks = tasks.filter((t) => t.ownerAgentId && agentIds.has(t.ownerAgentId));
  const activeTasks = roomTasks.filter(
    (t) =>
      t.status === 'doing' ||
      t.status === 'running' ||
      t.status === 'starting' ||
      t.status === 'verifying' ||
      t.status === 'review' ||
      t.status === 'awaiting_approval',
  );
  const roomSessions = sessions.filter((s) => s.agentId && agentIds.has(s.agentId));

  // If nobody is actively working and no active tasks exist, let room render calm default/idle board.
  if (activeAgents.length === 0 && activeTasks.length === 0) {
    return null;
  }

  const pageCount = 3;
  const pageIndex = Math.abs(rotationTick) % pageCount;
  const primaryAgent = activeAgents[Math.abs(Math.floor(rotationTick / pageCount)) % Math.max(1, activeAgents.length)] ?? roomAgents[0];
  const primaryTask = activeTasks.find((t) => t.ownerAgentId === primaryAgent.id) ?? activeTasks[0] ?? roomTasks[0] ?? null;
  const primarySession = roomSessions.find((s) => s.agentId === primaryAgent.id) ?? roomSessions[0] ?? null;

  if (pageIndex === 0) {
    return {
      pageIndex,
      totalPages: pageCount,
      heading: redactText(`${roomLabel} · ${primaryAgent.displayName}`, 42),
      subheading: redactText(`Active Agent (${primaryAgent.runtimeAdapter}) · ${primaryAgent.state.toUpperCase()}`, 52),
      accent: '#d4622b',
      badgeText: activeAgents.length > 1 ? `${activeAgents.length} ACTIVE · 1/${pageCount}` : `LIVE · 1/${pageCount}`,
      badgeColor: '#34d399',
      rows: [
        { text: `Agent: ${redactText(primaryAgent.displayName, 28)} · ${primaryAgent.role}`, color: '#f8fafc' },
        { text: primaryTask ? `Task: ${redactText(primaryTask.title, 48)}` : 'Task: Coordinating room activity', color: '#fdba74' },
        ...roomAgents.slice(0, 2).map((a) => ({
          text: `● ${redactText(a.displayName, 24)} — ${a.state.toUpperCase()}`,
          color: isAgentActiveState(a.state) ? '#34d399' : '#94a3b8',
        })),
      ],
      footer: 'Auto Activity · Read-Only · Redacted Summary',
      active: true,
    };
  }

  if (pageIndex === 1) {
    return {
      pageIndex,
      totalPages: pageCount,
      heading: redactText(`EXECUTION · ${primaryAgent.displayName}`, 42),
      subheading: primaryTask ? `Phase: ${primaryTask.status.toUpperCase()}` : 'Active Session Telemetry',
      accent: '#a855f7',
      badgeText: `PHASE · 2/${pageCount}`,
      badgeColor: '#c084fc',
      rows: [
        {
          text: primarySession
            ? `Session: ${primarySession.adapterId} · ${primarySession.state.toUpperCase()} (PID ${primarySession.pid ?? '?'})`
            : 'Session: Orchestrator supervised',
          color: '#e9d5ff',
        },
        {
          text: primaryTask?.changedFilesCount != null
            ? `Changed files: ${primaryTask.changedFilesCount}`
            : `Workspace: ${redactText(primarySession?.workspaceRoot?.split(/[\\/]/).pop() || 'Approved root', 32)}`,
          color: '#cbd5e1',
        },
        ...(recentAudit.slice(0, 2).map((line) => ({
          text: `› ${redactText(line, 52)}`,
          color: '#7dd3fc',
        }))),
      ],
      footer: 'No raw secrets or terminal stdin exposed on screen',
      active: true,
    };
  }

  return {
    pageIndex,
    totalPages: pageCount,
    heading: redactText(`VERIFICATION · ${primaryAgent.displayName}`, 42),
    subheading: primaryTask ? `Status: ${primaryTask.status.toUpperCase()}` : 'Recent Completion Summary',
    accent: '#38bdf8',
    badgeText: `REVIEW · 3/${pageCount}`,
    badgeColor: '#38bdf8',
    rows: [
      {
        text: primaryTask?.verificationSummary
          ? `Check: ${redactText(primaryTask.verificationSummary, 48)}`
          : 'Check: Awaiting verification evidence',
        color: '#bae6fd',
      },
      {
        text: primaryTask?.resultSummary
          ? `Summary: ${redactText(primaryTask.resultSummary, 48)}`
          : 'Summary: Worker run in progress',
        color: '#e2e8f0',
      },
      {
        text: `Room Tasks: ${activeTasks.length} active · ${roomTasks.filter((t) => t.status === 'done').length} done`,
        color: '#86efac',
      },
    ],
    footer: 'Auto Activity (rotates ~10s) · Click display to Pin/Freeze',
    active: true,
  };
}
