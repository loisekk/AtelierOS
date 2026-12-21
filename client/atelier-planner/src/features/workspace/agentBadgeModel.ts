import { isStaffEmployee, type PlacedItemMeta } from '../ai-agents/types';
import type { RuntimeAgentRecord, SubagentActivationRecord, TaskRecord } from '../../platform/orchestration';

export interface ProjectedAgentAnchor {
  id: string;
  screenX: number;
  screenY: number;
  distance: number;
  visible: boolean;
}

export interface AgentBadgeViewModel {
  agentId: string;
  deskItemId: string;
  linked: boolean;
  displayName: string;
  initials: string;
  role: string;
  status: string;
  runtimeAdapter?: string | null;
  model?: string | null;
  taskTitle?: string | null;
  taskId?: string | null;
  sessionId?: string | null;
  activationId?: string | null;
  activationStatus?: string | null;
  isChildSubagent?: boolean;
  parentAgentId?: string | null;
  parentScreenX?: number;
  parentScreenY?: number;
  screenX: number;
  screenY: number;
  visible: boolean;
  hovered: boolean;
  pinned: boolean;
}

const EXCLUDED_DECORATIVE_IDS = new Set(['ceo_desk_resident']);

/** True only when a placed office entity represents an actual registered/staff AI agent. */
export function isRegisteredAgentEntity(
  item: Pick<PlacedItemMeta, 'id' | 'type' | 'role' | 'config'>,
  runtimeAgents: readonly RuntimeAgentRecord[] = [],
): boolean {
  if (!item.id || EXCLUDED_DECORATIVE_IDS.has(item.id)) return false;
  if (item.id.startsWith('__forensic') || item.id.startsWith('npc_') || item.id.startsWith('bot_') || item.id.startsWith('pet_')) {
    return false;
  }
  const hasRuntimeRecord = runtimeAgents.some((a) => a.id === item.id || a.deskItemId === item.id);
  if (hasRuntimeRecord) return true;
  if (!isStaffEmployee(item)) return false;
  return Boolean(item.config?.harness || item.config?.model || item.config?.name);
}

/** Derive 1-2 uppercase initials from display name ("Clara Diana" -> "CD", "Clara" -> "CL"). */
export function deriveAgentInitials(displayName: string): string {
  const words = displayName
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9\p{L}]/gu, ''))
    .filter(Boolean);
  if (words.length === 0) return 'AG';
  if (words.length === 1) {
    const first = words[0];
    return first.slice(0, Math.min(2, first.length)).toUpperCase();
  }
  return `${words[0][0] ?? ''}${words[words.length - 1][0] ?? ''}`.toUpperCase();
}

/** Resolve unique short badges per stable agent ID even when multiple agents share initials. */
export function resolveUniqueInitialsMap(
  entries: ReadonlyArray<{ id: string; displayName: string }>,
): Record<string, string> {
  const sorted = [...entries].sort((a, b) => a.id.localeCompare(b.id));
  const counts = new Map<string, number>();
  const out: Record<string, string> = {};
  for (const item of sorted) {
    const base = deriveAgentInitials(item.displayName);
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    out[item.id] = seen === 1 ? base : `${base}${seen}`;
  }
  return out;
}

/** Hover previews temporarily without overwriting click-pinned agent selection. */
export function resolveInspectedAgentId(
  pinnedId: string | null,
  hoveredId: string | null,
): string | null {
  return hoveredId || pinnedId || null;
}

/** Compute de-overlapped floating badge view models anchored to real agents. */
export function buildAgentBadgeViewModels(params: {
  items: readonly PlacedItemMeta[];
  anchors: readonly ProjectedAgentAnchor[];
  runtimeAgents?: readonly RuntimeAgentRecord[];
  tasks?: readonly TaskRecord[];
  activations?: readonly SubagentActivationRecord[];
  pinnedId: string | null;
  hoveredId: string | null;
  maxDistance?: number;
}): AgentBadgeViewModel[] {
  const {
    items,
    anchors,
    runtimeAgents = [],
    tasks = [],
    activations = [],
    pinnedId,
    hoveredId,
    maxDistance = 68,
  } = params;

  const anchorById = new Map(anchors.map((a) => [a.id, a]));
  const registered = items.filter((item) => isRegisteredAgentEntity(item, runtimeAgents));
  const nameEntries = registered.map((item) => {
    const rt = runtimeAgents.find((a) => a.id === item.id || a.deskItemId === item.id);
    return {
      id: rt?.id ?? item.id,
      displayName: rt?.displayName || item.config?.name || item.name,
    };
  });
  const initialsById = resolveUniqueInitialsMap(nameEntries);

  const models: AgentBadgeViewModel[] = [];
  for (const item of registered) {
    const anchor = anchorById.get(item.id);
    if (!anchor || !anchor.visible || anchor.distance > maxDistance) continue;
    const rt = runtimeAgents.find((a) => a.id === item.id || a.deskItemId === item.id);
    const stableId = rt?.id ?? item.id;
    const displayName = rt?.displayName || item.config?.name || item.name;
    const activeTask = tasks.find(
      (t) =>
        (t.ownerAgentId === stableId || t.ownerAgentId === item.id) &&
        (t.status === 'doing' || t.status === 'queued' || t.status === 'review'),
    );
    const activeAct = activations.find(
      (act) =>
        (act.childAgentId === stableId || act.parentAgentId === stableId) &&
        (act.status === 'running' || act.status === 'starting' || act.status === 'queued'),
    );

    const status = rt ? String(rt.state) : 'not_linked';
    models.push({
      agentId: stableId,
      deskItemId: item.id,
      linked: Boolean(rt),
      displayName,
      initials: initialsById[stableId] ?? deriveAgentInitials(displayName),
      role: rt?.role || item.role || 'Agent',
      status,
      runtimeAdapter: rt?.runtimeAdapter ?? null,
      model: rt?.modelPreference ?? null,
      taskTitle: rt ? (activeTask?.title ?? null) : null,
      activationStatus: rt ? (activeAct?.status ?? null) : null,
      screenX: anchor.screenX,
      screenY: anchor.screenY,
      visible: true,
      hovered: hoveredId === item.id || hoveredId === stableId,
      pinned: pinnedId === item.id || pinnedId === stableId,
    });
  }

  // Project real Phase 7 child workers anchored to their parent agent's projected coordinates.
  if (activations.length > 0 && models.length > 0) {
    const parentCounts = new Map<string, number>();
    const activePriority = (s: string) =>
      ['running', 'starting', 'spawning', 'queued', 'waiting'].includes(s.toLowerCase()) ? 0 : 1;
    const sortedActs = [...activations].sort(
      (a, b) => activePriority(a.status) - activePriority(b.status) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
    );
    for (const act of sortedActs) {
      const parentModel = models.find(
        (m) => !m.isChildSubagent && (m.agentId === act.parentAgentId || m.deskItemId === act.parentAgentId),
      );
      if (!parentModel) continue;
      const count = parentCounts.get(parentModel.agentId) ?? 0;
      if (count >= 3) continue;
      parentCounts.set(parentModel.agentId, count + 1);
      const childTask = act.taskId ? tasks.find((t) => t.id === act.taskId) : undefined;
      const label = act.roleProfileId || act.childAgentId;
      const offsetX = (count - 1) * 44;
      const offsetY = -30;
      models.push({
        agentId: act.childAgentId,
        deskItemId: act.activationId,
        linked: true,
        displayName: label,
        initials: deriveAgentInitials(label),
        role: act.roleProfileId || 'worker',
        status: act.status,
        runtimeAdapter: act.providerAdapter,
        model: act.modelResolved ?? null,
        taskTitle: childTask?.title ?? null,
        taskId: act.taskId ?? null,
        sessionId: act.sessionId ?? null,
        activationId: act.activationId,
        activationStatus: act.status,
        isChildSubagent: true,
        parentAgentId: parentModel.agentId,
        parentScreenX: parentModel.screenX,
        parentScreenY: parentModel.screenY,
        screenX: parentModel.screenX + offsetX,
        screenY: parentModel.screenY + offsetY,
        visible: true,
        hovered: hoveredId === act.activationId || hoveredId === act.childAgentId,
        pinned: pinnedId === act.activationId || pinnedId === act.childAgentId,
      });
    }
  }

  // Greedy screen-space overlap avoidance so nearby agent tags do not obscure one another.
  models.sort((a, b) => a.screenY - b.screenY || a.screenX - b.screenX);
  const placed: Array<{ x: number; y: number }> = [];
  for (const m of models) {
    let x = m.screenX;
    let y = m.screenY;
    const maxStep = Math.max(8, models.length * 2);
    for (let step = 0; step < maxStep; step++) {
      const collides = placed.some((p) => Math.abs(p.x - x) < 34 && Math.abs(p.y - y) < 22);
      if (!collides) break;
      y -= 24;
      x += step % 2 === 0 ? 12 : -12;
    }
    m.screenX = Math.round(x);
    m.screenY = Math.round(y);
    placed.push({ x: m.screenX, y: m.screenY });
  }
  return models;
}

const agentAnchorStore: Record<'2d' | '3d', ProjectedAgentAnchor[]> = {
  '2d': [],
  '3d': [],
};
const agentAnchorListeners = new Set<() => void>();

/** Publish projected screen anchors outside root React state to prevent 60-144Hz full-tree re-renders. */
export function publishAgentAnchors(mode: '2d' | '3d', anchors: ProjectedAgentAnchor[]): void {
  agentAnchorStore[mode] = anchors;
  for (const listener of agentAnchorListeners) {
    listener();
  }
}

export function getPublishedAgentAnchors(mode: '2d' | '3d'): ProjectedAgentAnchor[] {
  return agentAnchorStore[mode];
}

export function subscribeAgentAnchors(listener: () => void): () => void {
  agentAnchorListeners.add(listener);
  return () => {
    agentAnchorListeners.delete(listener);
  };
}
