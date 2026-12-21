import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  classifyInboxChannel,
  getInboxUnreadCount,
  listAgentHierarchies,
  markAllInboxRead,
  searchInboxItems,
  sendCeoTurn,
  sendSubagentMessage,
  sortInboxItems,
  transitionInboxItem,
  type InboxAudienceChannel,
  type InboxItemRecord,
  type InboxItemStatus,
  type RuntimeAgentRecord,
  type TaskRecord,
} from '../../../platform/orchestration';
import { redactSensitivePayload, type HomeNavId } from '../phase4Contracts';
import type { InspectorTargetContext } from './RightPanel';

interface InboxWorkspaceProps {
  agents?: RuntimeAgentRecord[];
  tasks?: TaskRecord[];
  onSelectRoute?: (route: HomeNavId) => void;
  onInspect?: (ctx: InspectorTargetContext) => void;
  onOpenTerminal?: (agent: { id: string; name: string; harness?: string; model?: string; sessionId?: string }) => void;
  onRefreshWorkspace?: () => Promise<void> | void;
  onNotify?: (msg: string) => void;
}

const ITEM_TYPE_LABELS: Record<string, { label: string; icon: string }> = {
  approval_required: { label: 'Approval Required', icon: 'fa-shield-halved' },
  execution_blocked: { label: 'Execution Blocked', icon: 'fa-ban' },
  process_failure: { label: 'Process Failure', icon: 'fa-triangle-exclamation' },
  verification_required: { label: 'Verification Review', icon: 'fa-clipboard-check' },
  completion_report: { label: 'Completion Report', icon: 'fa-circle-check' },
  agent_escalation: { label: 'Agent Escalation', icon: 'fa-bolt' },
  clarification_request: { label: 'Clarification', icon: 'fa-circle-question' },
  agent_handoff: { label: 'Agent Handoff', icon: 'fa-right-left' },
  agent_message: { label: 'Agent Message', icon: 'fa-message' },
  system_notification: { label: 'System Alert', icon: 'fa-bell' },
};

const SEVERITY_STYLE: Record<string, { label: string; bg: string; color: string }> = {
  critical: { label: 'Critical', bg: 'rgba(239, 68, 68, 0.22)', color: '#fecaca' },
  high: { label: 'High', bg: 'rgba(245, 158, 11, 0.2)', color: '#fde68a' },
  normal: { label: 'Normal', bg: 'rgba(168, 85, 247, 0.18)', color: '#e9d5ff' },
  info: { label: 'Info', bg: 'rgba(56, 189, 248, 0.16)', color: '#bae6fd' },
};

const INBOX_STATUS_BADGE: Record<string, { label: string; bg: string; color: string }> = {
  unread: { label: 'Unread', bg: 'rgba(212, 98, 43, 0.24)', color: '#fed7aa' },
  read: { label: 'Read', bg: 'rgba(148, 163, 184, 0.16)', color: '#cbd5e1' },
  acknowledged: { label: 'Acknowledged', bg: 'rgba(56, 189, 248, 0.18)', color: '#7dd3fc' },
  action_required: { label: 'Action Required', bg: 'rgba(245, 158, 11, 0.22)', color: '#fcd34d' },
  resolved: { label: 'Resolved', bg: 'rgba(52, 211, 153, 0.18)', color: '#86efac' },
  archived: { label: 'Archived', bg: 'rgba(100, 116, 139, 0.18)', color: '#94a3b8' },
};

type InboxStatusTab = 'active' | 'unread' | 'action_required' | 'acknowledged' | 'resolved' | 'archived' | 'all';

function parsePayloadPreview(raw: string): unknown {
  try {
    return redactSensitivePayload(JSON.parse(raw));
  } catch {
    return redactSensitivePayload(raw);
  }
}

export const InboxWorkspace: FC<InboxWorkspaceProps> = ({
  agents = [],
  tasks = [],
  onSelectRoute,
  onInspect,
  onOpenTerminal,
  onRefreshWorkspace,
  onNotify,
}) => {
  const isDesktop = isTauriDesktop();
  const [items, setItems] = useState<InboxItemRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusTab, setStatusTab] = useState<InboxStatusTab>('active');
  const [channelTab, setChannelTab] = useState<InboxAudienceChannel>('all');
  const [showCompose, setShowCompose] = useState(false);
  const [composeRecipient, setComposeRecipient] = useState<string>('');
  const [composeText, setComposeText] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [taskFilter, setTaskFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<'chronological' | 'priority'>('chronological');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 220);
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [searchInput]);

  const loadInbox = useCallback(async () => {
    if (!isDesktop) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [rows, count] = await Promise.all([
        searchInboxItems({
          query: debouncedQuery || null,
          itemType: typeFilter === 'all' ? null : typeFilter,
          statusFilter: statusTab,
          agentId: agentFilter === 'all' ? null : agentFilter,
          taskId: taskFilter === 'all' ? null : taskFilter,
          limit: 150,
        }),
        getInboxUnreadCount(),
      ]);
      setItems(rows);
      setUnreadCount(count);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isDesktop, debouncedQuery, typeFilter, statusTab, agentFilter, taskFilter]);

  useEffect(() => {
    if (!isDesktop) return;
    const t = window.setTimeout(() => {
      void loadInbox();
    }, 0);
    return () => window.clearTimeout(t);
  }, [isDesktop, loadInbox]);

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const sortedItems = useMemo(() => {
    const queryFiltered = !isDesktop && debouncedQuery
      ? items.filter((item) =>
          `${item.title} ${item.summary} ${item.itemType}`.toLowerCase().includes(debouncedQuery.toLowerCase()),
        )
      : items;
    const channelFiltered =
      channelTab === 'all'
        ? queryFiltered
        : queryFiltered.filter((item) => classifyInboxChannel(item) === channelTab);
    return sortInboxItems(channelFiltered, sortMode);
  }, [items, isDesktop, debouncedQuery, channelTab, sortMode]);

  const channelCounts = useMemo(() => {
    const counts: Record<InboxAudienceChannel, number> = {
      all: items.length,
      ask_me: 0,
      your_team: 0,
      everyone: 0,
      outside: 0,
      alerts: 0,
    };
    for (const it of items) {
      counts[classifyInboxChannel(it)] += 1;
    }
    return counts;
  }, [items]);

  const pendingApprovalItems = useMemo(
    () =>
      items.filter(
        (i) =>
          (i.approvalId || i.itemType === 'approval_required') &&
          i.status !== 'resolved' &&
          i.status !== 'archived',
      ),
    [items],
  );

  const handleSendCompose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDesktop || !composeText.trim()) return;
    setBusyId('compose');
    setErrorBanner(null);
    try {
      if (!composeRecipient || composeRecipient === 'agent-ceo-root') {
        const ceoRes = await sendCeoTurn({
          message: composeText.trim(),
          allowDelegation: true,
        });
        onNotify?.(`CEO responded (${ceoRes.delegated ? `delegated: ${ceoRes.batchStatus}` : 'direct'})`);
      } else {
        const hierarchies = await listAgentHierarchies().catch(() => []);
        const recHier = hierarchies.find((h) => h.agentId === composeRecipient);
        const targetRootId = recHier?.rootAgentId || composeRecipient;
        await sendSubagentMessage({
          rootAgentId: targetRootId,
          senderAgentId: targetRootId,
          recipientAgentId: composeRecipient,
          messageType: 'direct_message',
          payload: { text: composeText.trim(), sentBy: 'desktop_operator' },
        });
        onNotify?.(`Sent message to ${composeRecipient}`);
      }
      setComposeText('');
      setShowCompose(false);
      await loadInbox();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const selectedItem = useMemo(
    () => sortedItems.find((i) => i.id === selectedId) ?? sortedItems[0] ?? null,
    [sortedItems, selectedId],
  );

  const handleTransition = async (item: InboxItemRecord, nextStatus: InboxItemStatus) => {
    if (!isDesktop) return;
    setBusyId(item.id);
    setErrorBanner(null);
    try {
      await transitionInboxItem(item.id, nextStatus);
      await loadInbox();
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleSelectItem = (item: InboxItemRecord) => {
    setSelectedId(item.id);
    if (isDesktop && item.status === 'unread') {
      void handleTransition(item, 'read');
    }
  };

  const handleMarkAllRead = async () => {
    if (!isDesktop) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const updated = await markAllInboxRead();
      onNotify?.(`Marked ${updated} inbox notification(s) as read`);
      await loadInbox();
      await onRefreshWorkspace?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const selectedPayload = useMemo(
    () => (selectedItem ? parsePayloadPreview(selectedItem.payloadRef) : null),
    [selectedItem],
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 p-4 overflow-hidden" data-testid="inbox-workspace-panel">
      {/* Header status & filter tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Inbox status filters">
          {(
            [
              ['active', 'Active'],
              ['unread', `Unread (${unreadCount})`],
              ['action_required', 'Action Required'],
              ['acknowledged', 'Acknowledged'],
              ['resolved', 'Resolved'],
              ['archived', 'Archived'],
              ['all', 'All History'],
            ] as Array<[InboxStatusTab, string]>
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              role="tab"
              aria-selected={statusTab === tabKey}
              data-testid={`inbox-tab-${tabKey}`}
              onClick={() => setStatusTab(tabKey)}
              className={`btn text-[10.5px] py-1 px-2.5 ${statusTab === tabKey ? 'btn-primary' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {isDesktop && (
            <button
              type="button"
              data-testid="inbox-compose-btn"
              onClick={() => setShowCompose((v) => !v)}
              className="btn btn-primary text-[10.5px] py-1 px-2.5"
            >
              <i className="fa-solid fa-paper-plane text-[9.5px]" />
              <span>{showCompose ? 'Close Composer' : 'Message Team'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="inbox-mark-all-read-btn"
            disabled={!isDesktop || unreadCount === 0 || loading}
            onClick={() => void handleMarkAllRead()}
            className="btn text-[10.5px] py-1 px-2.5"
          >
            <i className="fa-solid fa-check-double text-[9.5px]" />
            <span>Mark All Read</span>
          </button>
          <button
            type="button"
            data-testid="inbox-refresh-btn"
            disabled={!isDesktop || loading}
            onClick={() => void loadInbox()}
            className="btn text-[10.5px] py-1 px-2.5"
          >
            <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''} text-[9.5px]`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* P9-04 Channel / Audience Tabs + Separated Pending Approvals Callout */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Inbox audience channels">
          {(
            [
              ['all', `All Channels (${channelCounts.all})`],
              ['ask_me', `Ask Me (${channelCounts.ask_me})`],
              ['your_team', `Your Team (${channelCounts.your_team})`],
              ['everyone', `Everyone (${channelCounts.everyone})`],
              ['outside', `Outside (${channelCounts.outside})`],
              ['alerts', `Alerts (${channelCounts.alerts})`],
            ] as Array<[InboxAudienceChannel, string]>
          ).map(([chKey, label]) => (
            <button
              key={chKey}
              type="button"
              role="tab"
              aria-selected={channelTab === chKey}
              data-testid={`inbox-channel-${chKey}`}
              onClick={() => setChannelTab(chKey)}
              className={`btn text-[10px] py-0.5 px-2 ${channelTab === chKey ? 'btn-primary' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>

        {pendingApprovalItems.length > 0 && (
          <button
            type="button"
            data-testid="inbox-pending-approvals-pill"
            onClick={() => {
              setChannelTab('ask_me');
              setStatusTab('active');
            }}
            className="btn text-[10px] py-0.5 px-2.5"
            style={{ borderColor: 'rgba(245, 158, 11, 0.5)', background: 'rgba(245, 158, 11, 0.14)', color: '#fcd34d' }}
          >
            <i className="fa-solid fa-shield-halved text-[9.5px]" />
            <span>{pendingApprovalItems.length} Approval Request(s) Require Attention</span>
          </button>
        )}
      </div>

      {showCompose && isDesktop && (
        <form
          onSubmit={(e) => void handleSendCompose(e)}
          className="glass-card p-2.5 flex flex-wrap items-center gap-2 shrink-0"
          data-testid="inbox-compose-form"
        >
          <select
            aria-label="Message recipient"
            value={composeRecipient}
            onChange={(e) => setComposeRecipient(e.target.value)}
            className="rounded px-2 py-1 text-[11px] bg-[#141110] border text-[#f5ede4]"
            style={{ borderColor: 'var(--line-soft)' }}
          >
            <option value="">CEO Root</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.displayName}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={composeText}
            onChange={(e) => setComposeText(e.target.value)}
            placeholder="Write a message or escalation to route…"
            required
            className="flex-1 min-w-[200px] rounded px-2.5 py-1 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
            style={{ borderColor: 'var(--line-soft)' }}
          />
          <button type="submit" disabled={busyId === 'compose'} className="btn btn-primary text-[11px] py-1 px-2.5">
            {busyId === 'compose' ? 'Routing…' : 'Send'}
          </button>
        </form>
      )}

      {/* Search & attribute filters */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-[220px]">
          <i
            className="fa-solid fa-magnifying-glass text-[10px] absolute left-2.5 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--charcoal-3)' }}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            data-testid="inbox-search-input"
            placeholder="Search inbox items by summary, title, or notification type…"
            className="w-full rounded-md pl-7 pr-2.5 py-1.5 text-[11.5px] bg-[#141110] border text-[#f5ede4]"
            style={{ borderColor: 'var(--line-soft)' }}
          />
        </div>
        <select
          aria-label="Filter by notification type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          data-testid="inbox-type-filter"
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="all">All Types</option>
          {Object.entries(ITEM_TYPE_LABELS).map(([key, meta]) => (
            <option key={key} value={key}>
              {meta.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by agent"
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          data-testid="inbox-agent-filter"
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="all">All Agents</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by task"
          value={taskFilter}
          onChange={(e) => setTaskFilter(e.target.value)}
          data-testid="inbox-task-filter"
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="all">All Tasks</option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title || t.id}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort inbox"
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value === 'priority' ? 'priority' : 'chronological')}
          data-testid="inbox-sort-select"
          className="rounded-md px-2.5 py-1.5 text-[11px] bg-[#141110] border text-[#f5ede4]"
          style={{ borderColor: 'var(--line-soft)' }}
        >
          <option value="chronological">Sort: Newest First</option>
          <option value="priority">Sort: Highest Severity</option>
        </select>
      </div>

      {!isDesktop && (
        <div
          className="rounded-lg px-3 py-2 text-[11px] shrink-0"
          style={{
            background: 'rgba(212, 98, 43, 0.12)',
            border: '1px solid rgba(212, 98, 43, 0.35)',
            color: '#fed7aa',
          }}
        >
          Web Preview Mode — durable SQLite Inbox projections, deduplicated approval notifications, and read/acknowledge/archive state require the AtelierOS Windows desktop runtime.
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="rounded-lg px-3 py-2 text-[11px] flex items-center justify-between gap-2 shrink-0"
          style={{
            background: 'rgba(248, 113, 113, 0.14)',
            border: '1px solid rgba(248, 113, 113, 0.35)',
            color: '#fecaca',
          }}
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-[10px] underline bg-transparent border-0 text-inherit cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Split List + Source-Linked Detail Pane */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 overflow-hidden">
        <div className={`${selectedItem ? 'lg:col-span-7' : 'lg:col-span-12'} min-h-0 overflow-y-auto scroll-thin pr-1 space-y-1.5`}>
          {sortedItems.length === 0 ? (
            <div className="glass-card p-6 text-center space-y-1.5" data-testid="inbox-empty-state">
              <div className="text-[13px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                Inbox clear — no actionable attention items
              </div>
              <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                Approvals, escalations, blockers, failures, handoffs, and completion reviews appear here via idempotent event links without duplicating tasks or approvals.
              </div>
            </div>
          ) : (
            sortedItems.map((item) => {
              const typeMeta = ITEM_TYPE_LABELS[item.itemType] ?? { label: item.itemType, icon: 'fa-bell' };
              const sev = SEVERITY_STYLE[item.severity] ?? SEVERITY_STYLE.normal;
              const st = INBOX_STATUS_BADGE[item.status] ?? INBOX_STATUS_BADGE.unread;
              const isSel = selectedItem?.id === item.id;
              const ag = item.agentId ? agentById.get(item.agentId) : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`inbox-item-${item.id}`}
                  onClick={() => handleSelectItem(item)}
                  className="w-full text-left rounded-lg p-2.5 border cursor-pointer transition-colors"
                  style={{
                    borderColor: isSel ? 'rgba(212, 98, 43, 0.58)' : 'var(--line-soft)',
                    background: isSel ? 'rgba(212, 98, 43, 0.12)' : 'rgba(22, 18, 17, 0.82)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <i className={`fa-solid ${typeMeta.icon} text-[10.5px] shrink-0`} style={{ color: sev.color }} />
                      <span className="text-[12px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>
                        {item.title}
                      </span>
                      <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0" style={{ background: sev.bg, color: sev.color }}>
                        {sev.label}
                      </span>
                    </div>
                    <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0" style={{ background: st.bg, color: st.color }}>
                      {st.label}
                    </span>
                  </div>
                  <div className="text-[11px] truncate mt-1" style={{ color: 'var(--charcoal-2)' }}>
                    {item.summary}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 mt-1 text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    <span>{typeMeta.label}</span>
                    {ag && <span>Agent: {ag.displayName}</span>}
                    {item.taskId && <span>Task: {item.taskId}</span>}
                    {item.approvalId && <span>Approval: {item.approvalId}</span>}
                    <span>{item.createdAt.slice(0, 19).replace('T', ' ')}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {selectedItem && (
          <aside
            className="lg:col-span-5 glass-card p-3.5 min-h-0 overflow-y-auto scroll-thin space-y-3"
            data-testid="inbox-detail-pane"
            aria-label="Inbox item details"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                <span style={{ color: 'var(--charcoal-3)' }}>{selectedItem.id}</span>
                <span
                  className="px-1.5 py-0.5 rounded"
                  style={{
                    background: (INBOX_STATUS_BADGE[selectedItem.status] ?? INBOX_STATUS_BADGE.unread).bg,
                    color: (INBOX_STATUS_BADGE[selectedItem.status] ?? INBOX_STATUS_BADGE.unread).color,
                  }}
                >
                  {(INBOX_STATUS_BADGE[selectedItem.status] ?? INBOX_STATUS_BADGE.unread).label}
                </span>
              </div>
              <h2 className="text-[14px] font-bold m-0" style={{ color: 'var(--charcoal)' }}>
                {selectedItem.title}
              </h2>
            </div>

            <div className="text-[11.5px] whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--charcoal-2)' }}>
              {selectedItem.summary}
            </div>

            {/* Lifecycle controls (never delete history silently) */}
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
              {selectedItem.status === 'unread' ? (
                <button
                  type="button"
                  disabled={!isDesktop || busyId === selectedItem.id}
                  onClick={() => void handleTransition(selectedItem, 'read')}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Mark Read
                </button>
              ) : (
                selectedItem.status !== 'archived' && (
                  <button
                    type="button"
                    disabled={!isDesktop || busyId === selectedItem.id}
                    onClick={() => void handleTransition(selectedItem, 'unread')}
                    className="btn text-[10.5px] py-1 px-2.5"
                  >
                    Mark Unread
                  </button>
                )
              )}
              {selectedItem.status !== 'acknowledged' && selectedItem.status !== 'resolved' && selectedItem.status !== 'archived' && (
                <button
                  type="button"
                  disabled={!isDesktop || busyId === selectedItem.id}
                  onClick={() => void handleTransition(selectedItem, 'acknowledged')}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Acknowledge
                </button>
              )}
              {selectedItem.status !== 'resolved' && selectedItem.status !== 'archived' && (
                <button
                  type="button"
                  disabled={!isDesktop || busyId === selectedItem.id}
                  onClick={() => void handleTransition(selectedItem, 'resolved')}
                  className="btn btn-primary text-[10.5px] py-1 px-2.5"
                >
                  Resolve
                </button>
              )}
              {selectedItem.status !== 'archived' && (
                <button
                  type="button"
                  disabled={!isDesktop || busyId === selectedItem.id}
                  onClick={() => void handleTransition(selectedItem, 'archived')}
                  className="btn text-[10.5px] py-1 px-2.5"
                >
                  Archive
                </button>
              )}
            </div>

            {/* Authoritative Source Navigation Links */}
            <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
              <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--charcoal-3)' }}>
                Linked Source Records
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedItem.approvalId && (
                  <button
                    type="button"
                    data-testid="inbox-open-approvals-btn"
                    onClick={() => onSelectRoute?.('approvals')}
                    className="btn btn-primary text-[10.5px] py-1 px-2.5"
                  >
                    Review in Approvals Gate
                  </button>
                )}
                {selectedItem.taskId && (
                  <button
                    type="button"
                    onClick={() => onSelectRoute?.('tasks')}
                    className="btn text-[10.5px] py-1 px-2.5"
                  >
                    Open Task
                  </button>
                )}
                {selectedItem.runId && (
                  <button
                    type="button"
                    onClick={() => onSelectRoute?.('processes')}
                    className="btn text-[10.5px] py-1 px-2.5"
                  >
                    Open Process
                  </button>
                )}
                {(selectedItem.agentId || selectedItem.taskId || selectedItem.sessionId) && (
                  <button
                    type="button"
                    onClick={() =>
                      onInspect?.({
                        agentId: selectedItem.agentId ?? undefined,
                        taskId: selectedItem.taskId ?? undefined,
                        sessionId: selectedItem.sessionId ?? undefined,
                      })
                    }
                    className="btn text-[10.5px] py-1 px-2.5"
                  >
                    Open Inspector
                  </button>
                )}
                {selectedItem.agentId && onOpenTerminal && (
                  <button
                    type="button"
                    onClick={() => {
                      const ag = agentById.get(selectedItem.agentId ?? '');
                      onOpenTerminal({
                        id: selectedItem.agentId ?? '',
                        name: ag?.displayName ?? selectedItem.agentId ?? 'Agent',
                        harness: ag?.runtimeAdapter,
                        sessionId: selectedItem.sessionId ?? undefined,
                      });
                    }}
                    className="btn text-[10.5px] py-1 px-2.5"
                  >
                    Open Terminal
                  </button>
                )}
              </div>
            </div>

            {/* Technical metadata & raw JSON collapsed by default for clean reading experience */}
            <details className="pt-2 border-t text-[10.5px]" style={{ borderColor: 'var(--line-soft)' }} data-testid="inbox-raw-details">
              <summary className="cursor-pointer select-none font-mono" style={{ color: 'var(--charcoal-3)' }}>
                Advanced Details &amp; Redacted Payload
              </summary>
              <dl className="grid grid-cols-2 gap-1.5 text-[10px] font-mono pt-2">
                <div><dt style={{ color: 'var(--charcoal-3)' }}>Source Kind</dt><dd className="m-0">{selectedItem.sourceKind}</dd></div>
                <div><dt style={{ color: 'var(--charcoal-3)' }}>Source ID</dt><dd className="m-0 truncate">{selectedItem.sourceId}</dd></div>
                {selectedItem.readAt && <div><dt style={{ color: 'var(--charcoal-3)' }}>Read At</dt><dd className="m-0">{selectedItem.readAt.slice(0, 19)}</dd></div>}
                {selectedItem.acknowledgedAt && <div><dt style={{ color: 'var(--charcoal-3)' }}>Acknowledged</dt><dd className="m-0">{selectedItem.acknowledgedAt.slice(0, 19)}</dd></div>}
                {selectedItem.resolvedAt && <div><dt style={{ color: 'var(--charcoal-3)' }}>Resolved At</dt><dd className="m-0">{selectedItem.resolvedAt.slice(0, 19)}</dd></div>}
                {selectedItem.archivedAt && <div><dt style={{ color: 'var(--charcoal-3)' }}>Archived At</dt><dd className="m-0">{selectedItem.archivedAt.slice(0, 19)}</dd></div>}
              </dl>
              <pre
                className="text-[10px] font-mono p-2.5 mt-2 rounded overflow-x-auto max-h-44 bg-[#141110] border"
                style={{ borderColor: 'var(--line-soft)', color: '#cbd5e1' }}
              >
                {JSON.stringify(selectedPayload, null, 2)}
              </pre>
            </details>
          </aside>
        )}
      </div>
    </div>
  );
};
