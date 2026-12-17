import { useCallback, useEffect, useState, type FC } from 'react';
import {
  createMemory,
  decideMemoryCandidate,
  formatIpcError,
  listMemoryCandidates,
  listMemoryRevisions,
  mutateMemory,
  searchEpisodicHistory,
  searchMemories,
  type EpisodicEventHit,
  type MemoryCandidateRecord,
  type MemoryRecord,
  type MemoryRevisionRecord,
  type MemoryScopeType,
  type RankedMemoryResult,
  type RuntimeAgentRecord,
} from '../../../platform/orchestration';
import { redactSensitivePayload, safeParseJsonRecord } from '../phase4Contracts';
import { formatShortTimestamp } from './inspectorHelpers';
import {
  EmptyOperationalState,
  StatusPill,
} from './OperationalInspectorSections';
import type { InspectorTargetContext } from './RightPanel';

export interface MemoryWorkspaceProps {
  desktop: boolean;
  workspaceRoot: string;
  agents: RuntimeAgentRecord[];
  selectedAgentId?: string | null;
  checkpointDbPath?: string | null;
  onSelectAgent?: (agentId: string) => void;
  onOpenInspector?: (ctx: InspectorTargetContext) => void;
  onNotify?: (msg: string) => void;
}

type MemoryViewMode = 'memories' | 'proposals' | 'episodic';

const MEMORY_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'architecture_decision', label: 'Architecture Decision' },
  { value: 'technical_convention', label: 'Technical Convention' },
  { value: 'project_fact', label: 'Project Fact' },
  { value: 'user_preference', label: 'User Preference' },
  { value: 'environment_knowledge', label: 'Environment Knowledge' },
  { value: 'workflow_lesson', label: 'Workflow Lesson' },
  { value: 'troubleshooting_knowledge', label: 'Troubleshooting Knowledge' },
  { value: 'agent_operating_knowledge', label: 'Agent Operating Knowledge' },
  { value: 'explicit_instruction', label: 'Explicit Instruction' },
];

export const MemoryWorkspace: FC<MemoryWorkspaceProps> = ({
  desktop,
  workspaceRoot,
  agents,
  selectedAgentId,
  checkpointDbPath,
  onSelectAgent,
  onOpenInspector,
  onNotify,
}) => {
  const [mode, setMode] = useState<MemoryViewMode>('memories');
  const [scopeFilter, setScopeFilter] = useState<'all' | MemoryScopeType>('all');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<RankedMemoryResult[]>([]);
  const [candidates, setCandidates] = useState<MemoryCandidateRecord[]>([]);
  const [episodicHits, setEpisodicHits] = useState<EpisodicEventHit[]>([]);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<MemoryRevisionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Create form state
  const [showCompose, setShowCompose] = useState(false);
  const [composeScope, setComposeScope] = useState<MemoryScopeType>(
    selectedAgentId ? 'agent_private' : workspaceRoot.trim() ? 'project' : 'shared',
  );
  const [composeCategory, setComposeCategory] = useState('architecture_decision');
  const [composeTitle, setComposeTitle] = useState('');
  const [composeContent, setComposeContent] = useState('');
  const [composeAgentOverride, setComposeAgentOverride] = useState('');
  const composeAgentId = composeAgentOverride || selectedAgentId || agents[0]?.id || '';
  const setComposeAgentId = setComposeAgentOverride;

  // Inline edit state for selected memory
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editReason, setEditReason] = useState('');

  const loadData = useCallback(async () => {
    if (!desktop) {
      setResults([]);
      setCandidates([]);
      setEpisodicHits([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const targetAgent = selectedAgentId || composeAgentId || undefined;
      const [memRows, candRows, epRows] = await Promise.all([
        searchMemories({
          query: query.trim() || undefined,
          scopeTypes: scopeFilter === 'all' ? undefined : [scopeFilter],
          limit: 60,
          includeInactive: false,
          caller: {
            callerAgentId: (scopeFilter === 'agent_private' ? targetAgent : selectedAgentId) || null,
            projectWorkspace: workspaceRoot.trim() || null,
          },
        }),
        listMemoryCandidates('pending_review', undefined, 50),
        query.trim()
          ? searchEpisodicHistory({
              query: query.trim(),
              agentId: selectedAgentId ?? undefined,
              limit: 40,
            })
          : Promise.resolve([]),
      ]);
      setResults(memRows);
      setCandidates(candRows);
      setEpisodicHits(epRows);
    } catch (err) {
      setError(formatIpcError(err, 'Failed loading persistent memory index.'));
    } finally {
      setLoading(false);
    }
  }, [composeAgentId, desktop, query, scopeFilter, selectedAgentId, workspaceRoot]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  useEffect(() => {
    if (!desktop || !selectedMemoryId) {
      return;
    }
    let cancelled = false;
    void listMemoryRevisions(selectedMemoryId)
      .then((rows) => {
        if (!cancelled) setRevisions(rows);
      })
      .catch(() => {
        if (!cancelled) setRevisions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, selectedMemoryId]);

  const displayedRevisions = selectedMemoryId ? revisions : [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!desktop || !composeTitle.trim() || !composeContent.trim()) return;
    setBusyId('create');
    setError(null);
    try {
      const effectiveScope: MemoryScopeType =
        composeScope === 'agent_private' && !composeAgentId
          ? 'shared'
          : composeScope === 'project' && !workspaceRoot.trim()
            ? 'shared'
            : composeScope;
      const resolvedScopeId =
        effectiveScope === 'agent_private'
          ? composeAgentId
          : effectiveScope === 'shared'
            ? 'global'
            : undefined;
      const created = await createMemory({
        scopeType: effectiveScope,
        scopeId: resolvedScopeId,
        projectWorkspace: effectiveScope === 'project' ? workspaceRoot.trim() || undefined : undefined,
        ownerAgentId: effectiveScope === 'agent_private' ? composeAgentId || null : null,
        category: composeCategory.trim() || 'architecture_decision',
        title: composeTitle.trim(),
        content: composeContent.trim(),
        sourceType: 'explicit_user_instruction',
        sourceId: 'memory_workspace',
        createdBy: 'desktop_operator',
        caller: {
          callerAgentId: composeAgentId || null,
          projectWorkspace: workspaceRoot.trim() || null,
        },
      });
      setComposeTitle('');
      setComposeContent('');
      setShowCompose(false);
      setSelectedMemoryId(created.id);
      if (scopeFilter !== 'all' && scopeFilter !== created.scopeType) {
        setScopeFilter('all');
      }
      onNotify?.(`Memory "${created.title}" persisted (${created.scopeType})`);
      await loadData();
    } catch (err) {
      setError(formatIpcError(err, 'Failed creating memory record.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (mem: MemoryRecord) => {
    if (!desktop || !editTitle.trim() || !editContent.trim()) return;
    setBusyId(mem.id);
    setError(null);
    try {
      await mutateMemory({
        memoryId: mem.id,
        operation: 'patch',
        expectedRevision: mem.revision,
        expectedHash: mem.normalizedHash,
        title: editTitle.trim(),
        content: editContent.trim(),
        actorId: 'desktop_operator',
        reason: editReason.trim() || 'Edited via AtelierOS Memory Workspace',
      });
      setEditingId(null);
      setEditReason('');
      onNotify?.(`Updated "${editTitle.trim()}" to revision ${mem.revision + 1}`);
      await loadData();
      const revs = await listMemoryRevisions(mem.id);
      setRevisions(revs);
    } catch (err) {
      setError(formatIpcError(err, 'Failed saving memory revision.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleArchiveOrDelete = async (mem: MemoryRecord, operation: 'archive' | 'delete') => {
    if (!desktop) return;
    setBusyId(mem.id);
    setError(null);
    try {
      await mutateMemory({
        memoryId: mem.id,
        operation,
        expectedRevision: mem.revision,
        actorId: 'desktop_operator',
        reason: `Marked ${operation} via Memory Workspace`,
      });
      if (selectedMemoryId === mem.id) setSelectedMemoryId(null);
      onNotify?.(`Memory "${mem.title}" ${operation}d.`);
      await loadData();
    } catch (err) {
      setError(formatIpcError(err, `Failed to ${operation} memory.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleCandidateDecision = async (
    cand: MemoryCandidateRecord,
    decision: 'approve' | 'reject',
  ) => {
    if (!desktop) return;
    setBusyId(cand.id);
    setError(null);
    try {
      await decideMemoryCandidate({
        candidateId: cand.id,
        decision,
        decidedBy: 'desktop_operator',
        expectedChangeDigest: cand.changeDigest,
      });
      onNotify?.(
        decision === 'approve'
          ? `Approved memory candidate "${cand.title}"`
          : `Rejected memory candidate "${cand.title}"`,
      );
      await loadData();
    } catch (err) {
      setError(formatIpcError(err, 'Failed deciding memory candidate.'));
    } finally {
      setBusyId(null);
    }
  };

  const selectedEntry = results.find((r) => r.memory.id === selectedMemoryId) ?? null;

  return (
    <div className="glass-card p-4 space-y-3 text-xs" data-testid="capabilities-memory-panel">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-bold text-[13px]" style={{ color: 'var(--charcoal)' }}>
              Workspace &amp; Agent Memory
            </span>
            <StatusPill
              value={desktop ? 'SQLite FTS5 Ready' : 'Desktop Required'}
              tone={desktop ? 'ai' : 'neutral'}
            />
            {candidates.length > 0 && (
              <StatusPill value={`${candidates.length} proposals`} tone="warn" />
            )}
          </div>
          <div className="text-[10.5px] font-mono mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
            Agents: {agents.length} · Root: {workspaceRoot || 'Not configured'}
            {checkpointDbPath ? ` · Checkpoint DB: ${checkpointDbPath}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            className={`btn text-[11px] py-1 px-2.5 ${mode === 'memories' ? 'btn-primary' : ''}`}
            onClick={() => setMode('memories')}
            data-testid="memory-mode-entries"
          >
            Curated ({results.length})
          </button>
          <button
            type="button"
            className={`btn text-[11px] py-1 px-2.5 ${mode === 'proposals' ? 'btn-primary' : ''}`}
            onClick={() => setMode('proposals')}
            data-testid="memory-mode-proposals"
          >
            Proposals ({candidates.length})
          </button>
          <button
            type="button"
            className={`btn text-[11px] py-1 px-2.5 ${mode === 'episodic' ? 'btn-primary' : ''}`}
            onClick={() => setMode('episodic')}
            data-testid="memory-mode-episodic"
          >
            Episodic Recall ({episodicHits.length})
          </button>
          {desktop && (
            <button
              type="button"
              className="btn btn-primary text-[11px] py-1 px-2.5"
              onClick={() => setShowCompose((prev) => !prev)}
              data-testid="memory-new-btn"
            >
              <i className="fa-solid fa-plus text-[10px]" aria-hidden="true" />{' '}
              {showCompose ? 'Close Form' : 'New Memory'}
            </button>
          )}
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="Search memories and episodic events"
          data-testid="memory-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search FTS5 memories, lessons, architecture decisions…"
          className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border text-xs bg-transparent"
          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
        />
        <select
          aria-label="Memory scope filter"
          data-testid="memory-scope-filter"
          value={scopeFilter}
          onChange={(e) => setScopeFilter(e.target.value as 'all' | MemoryScopeType)}
          className="px-2 py-1.5 rounded border text-xs bg-[var(--surface-2)]"
          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
        >
          <option value="all">All Scopes</option>
          <option value="agent_private">Agent Private</option>
          <option value="project">Project</option>
          <option value="shared">Shared Team</option>
          <option value="user_global">User Global</option>
        </select>
        {agents.length > 0 && onSelectAgent && (
          <select
            aria-label="Filter memory by agent"
            value={selectedAgentId ?? ''}
            onChange={(e) => onSelectAgent(e.target.value)}
            className="px-2 py-1.5 rounded border text-xs bg-[var(--surface-2)]"
            style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          >
            <option value="">All Agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.displayName} ({a.role})
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="btn text-[11px] py-1.5 px-2.5"
          disabled={loading || !desktop}
          onClick={() => void loadData()}
        >
          <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''} text-[10px]`} aria-hidden="true" />{' '}
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border px-3 py-2 text-[11px]"
          style={{ borderColor: 'rgba(239,68,68,0.45)', background: 'rgba(239,68,68,0.1)', color: '#fca5a5' }}
        >
          {error}
        </div>
      )}

      {/* Compose Form */}
      {showCompose && desktop && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded border p-3 space-y-2"
          style={{ borderColor: 'rgba(168,85,247,0.4)', background: 'rgba(168,85,247,0.06)' }}
          data-testid="memory-compose-form"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <select
              aria-label="New memory scope"
              value={composeScope}
              onChange={(e) => setComposeScope(e.target.value as MemoryScopeType)}
              className="px-2 py-1 rounded border text-xs bg-[var(--surface-2)]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            >
              <option value="project">Project Scope</option>
              <option value="agent_private">Agent Private Scope</option>
              <option value="shared">Shared Team Scope</option>
              <option value="user_global">User Global Scope</option>
            </select>
            {composeScope === 'agent_private' && (
              <select
                aria-label="Owning agent"
                value={composeAgentId}
                onChange={(e) => setComposeAgentId(e.target.value)}
                className="px-2 py-1 rounded border text-xs bg-[var(--surface-2)]"
                style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Memory category"
              value={composeCategory}
              onChange={(e) => setComposeCategory(e.target.value)}
              className="px-2 py-1 rounded border text-xs bg-[var(--surface-2)]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            >
              {MEMORY_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            aria-label="Memory title"
            data-testid="memory-compose-title"
            value={composeTitle}
            onChange={(e) => setComposeTitle(e.target.value)}
            placeholder="Concise memory title"
            required
            className="w-full px-2.5 py-1.5 rounded border text-xs bg-transparent"
            style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          />
          <textarea
            aria-label="Memory content"
            data-testid="memory-compose-content"
            rows={3}
            value={composeContent}
            onChange={(e) => setComposeContent(e.target.value)}
            placeholder="Durable facts, conventions, or proven provenance…"
            required
            className="w-full px-2.5 py-1.5 rounded border text-xs bg-transparent"
            style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn text-[11px]" onClick={() => setShowCompose(false)}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === 'create'}
              className="btn btn-primary text-[11px]"
              data-testid="memory-compose-submit"
            >
              {busyId === 'create' ? 'Saving…' : 'Save Memory'}
            </button>
          </div>
        </form>
      )}

      {!desktop ? (
        <EmptyOperationalState
          icon="fa-database"
          title="Desktop Runtime Required"
          detail="Launch the AtelierOS Windows desktop application to search, author, revise, and approve SQLite FTS5 memories."
        />
      ) : mode === 'memories' ? (
        results.length === 0 ? (
          <EmptyOperationalState
            icon="fa-brain"
            title={loading ? 'Searching FTS5 memory index…' : 'No Matching Curated Memories'}
            detail="Author a project/agent memory or review extracted candidates from completed runs."
            actionLabel="New Memory"
            onAction={() => setShowCompose(true)}
            testId="memory-empty-state"
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="space-y-2 max-h-[420px] overflow-y-auto scroll-thin pr-1">
              {results.map((hit) => {
                const mem = hit.memory;
                const active = mem.id === selectedMemoryId;
                return (
                  <div
                    key={mem.id}
                    className="rounded border p-2.5 space-y-1 transition-colors"
                    style={{
                      borderColor: active ? 'var(--brain-accent)' : 'var(--line-soft)',
                      background: active ? 'rgba(168,85,247,0.08)' : 'rgba(255,255,255,0.02)',
                    }}
                    data-testid={`memory-row-${mem.id}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedMemoryId(mem.id)}
                        className="text-left min-w-0 flex-1 font-semibold hover:underline"
                        style={{ color: 'var(--charcoal)' }}
                      >
                        {mem.title}
                      </button>
                      <StatusPill value={mem.scopeType} tone="ai" />
                    </div>
                    <p className="text-[11px] line-clamp-2" style={{ color: 'var(--charcoal-2)' }}>
                      {mem.content}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      <span>
                        {mem.category} · rev {mem.revision} · {mem.trustClass}
                      </span>
                      <span>{hit.retrievalReason}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Selected detail + revision history */}
            <div
              className="rounded border p-3 space-y-2.5"
              style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.015)' }}
            >
              {!selectedEntry ? (
                <EmptyOperationalState
                  icon="fa-file-lines"
                  title="Select a Memory Entry"
                  detail="Inspect provenance, edit revisions, or check revision hashes."
                />
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold" style={{ color: 'var(--charcoal)' }}>
                        {selectedEntry.memory.title}
                      </div>
                      <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        {selectedEntry.memory.scopeType} · {selectedEntry.memory.sourceType}:
                        {selectedEntry.memory.sourceId} · rev {selectedEntry.memory.revision}
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        className="btn text-[10px] py-0.5 px-2"
                        onClick={() => {
                          setEditingId(selectedEntry.memory.id);
                          setEditTitle(selectedEntry.memory.title);
                          setEditContent(selectedEntry.memory.content);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn text-[10px] py-0.5 px-2"
                        disabled={busyId === selectedEntry.memory.id}
                        onClick={() => void handleArchiveOrDelete(selectedEntry.memory, 'archive')}
                      >
                        Archive
                      </button>
                    </div>
                  </div>

                  {editingId === selectedEntry.memory.id ? (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full px-2 py-1 rounded border text-xs bg-transparent"
                        style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                      />
                      <textarea
                        rows={4}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full px-2 py-1 rounded border text-xs bg-transparent"
                        style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                      />
                      <input
                        type="text"
                        value={editReason}
                        onChange={(e) => setEditReason(e.target.value)}
                        placeholder="Revision reason (optional)"
                        className="w-full px-2 py-1 rounded border text-xs bg-transparent"
                        style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                      />
                      <div className="flex justify-end gap-2">
                        <button type="button" className="btn text-[10px]" onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyId === selectedEntry.memory.id}
                          className="btn btn-primary text-[10px]"
                          onClick={() => void handleSaveEdit(selectedEntry.memory)}
                        >
                          Save Revision
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap text-[11px] leading-relaxed" style={{ color: 'var(--charcoal-2)' }}>
                      {selectedEntry.memory.content}
                    </div>
                  )}

                  <div className="pt-2 border-t space-y-1" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="text-[10.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                      Revision Audit Log ({displayedRevisions.length})
                    </div>
                    {displayedRevisions.length === 0 ? (
                      <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                        Initial revision captured.
                      </div>
                    ) : (
                      <div className="space-y-1 max-h-40 overflow-y-auto scroll-thin font-mono text-[10px]">
                        {displayedRevisions.map((rev) => (
                          <div
                            key={rev.id}
                            className="rounded px-2 py-1 border"
                            style={{ borderColor: 'var(--line-soft)' }}
                          >
                            <div className="flex justify-between gap-2">
                              <span>
                                r{rev.revision} · {rev.operation} by {rev.actorId}
                              </span>
                              <span>{formatShortTimestamp(rev.createdAt)}</span>
                            </div>
                            {rev.reason && (
                              <div className="opacity-75 truncate">{rev.reason}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )
      ) : mode === 'proposals' ? (
        candidates.length === 0 ? (
          <EmptyOperationalState
            icon="fa-code-pull-request"
            title="No Pending Memory Proposals"
            detail="When verified runs extract candidate memories, approve or reject them here before promotion."
          />
        ) : (
          <div className="space-y-2 max-h-[420px] overflow-y-auto scroll-thin">
            {candidates.map((cand) => (
              <div
                key={cand.id}
                className="rounded border p-3 space-y-1.5"
                style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.02)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--charcoal)' }}>
                      {cand.title}
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      {cand.operation} · {cand.scopeType} · proposed by {cand.proposerAgentId} ·
                      scan {cand.securityScanStatus}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === cand.id}
                      className="btn btn-primary text-[10.5px] py-0.5 px-2"
                      onClick={() => void handleCandidateDecision(cand, 'approve')}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === cand.id}
                      className="btn text-[10.5px] py-0.5 px-2"
                      onClick={() => void handleCandidateDecision(cand, 'reject')}
                    >
                      Reject
                    </button>
                  </div>
                </div>
                <div className="text-[11px] whitespace-pre-wrap" style={{ color: 'var(--charcoal-2)' }}>
                  {cand.proposedContent}
                </div>
              </div>
            ))}
          </div>
        )
      ) : episodicHits.length === 0 ? (
        <EmptyOperationalState
          icon="fa-timeline"
          title={query.trim() ? 'No Matching Episodic Events' : 'Enter a Search Query'}
          detail="Episodic recall searches redacted execution events across persisted agent runs."
        />
      ) : (
        <div className="space-y-1.5 max-h-[420px] overflow-y-auto scroll-thin font-mono text-[10.5px]">
          {episodicHits.map((ev) => {
            const payload = redactSensitivePayload(safeParseJsonRecord(ev.payloadJson) ?? ev.payloadJson);
            return (
              <div
                key={ev.eventId}
                className="rounded border p-2 flex items-start justify-between gap-2"
                style={{ borderColor: 'var(--line-soft)' }}
              >
                <div className="min-w-0">
                  <div>
                    <span style={{ color: 'var(--accent)' }}>{ev.eventType}</span>{' '}
                    <span style={{ color: 'var(--charcoal-3)' }}>
                      · {ev.agentId} · {formatShortTimestamp(ev.occurredAt)}
                    </span>
                  </div>
                  <div className="truncate opacity-80">{JSON.stringify(payload)}</div>
                </div>
                {onOpenInspector && (
                  <button
                    type="button"
                    className="btn text-[10px] py-0.5 px-2 shrink-0"
                    onClick={() =>
                      onOpenInspector({
                        agentId: ev.agentId,
                        taskId: ev.taskId ?? undefined,
                        sessionId: ev.sessionId ?? undefined,
                      })
                    }
                  >
                    Inspect
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
