import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  cancelProjectScan,
  listApprovedProjectRoots,
  listDiscoveredProjects,
  listSuggestedProjectRoots,
  pickProjectFolder,
  registerOrMarkProjectUsed,
  removeApprovedProjectRoot,
  scanApprovedProjects,
  upsertApprovedProjectRoot,
  type ApprovedRootRecord,
  type DiscoveredProjectRecord,
  type ProjectScanProgress,
  type SuggestedUserRoot,
} from '../../../platform/desktopBridge';
import { setCachedDiscoveredProjects } from '../projectRoutingModel';
import {
  formatIpcError,
  getWorkspaceGitStatus,
  listWorkspaceLeases,
  searchMemories,
  type RankedMemoryResult,
  type RuntimeAgentRecord,
  type TaskRecord,
  type WorkspaceGitStatusResponse,
  type WorkspaceLeaseRecord,
} from '../../../platform/orchestration';
import type { AgentSessionRecord } from '../../../platform/runtimeSupervisor';
import { formatShortTimestamp, parseJsonStringList } from './inspectorHelpers';
import {
  EmptyOperationalState,
  StatusPill,
} from './OperationalInspectorSections';
import type { InspectorTargetContext } from './RightPanel';

export interface ProjectsWorkspaceProps {
  desktop: boolean;
  agents: RuntimeAgentRecord[];
  tasks: TaskRecord[];
  sessions: AgentSessionRecord[];
  initialWorkspaceRoot?: string;
  activeProjectRoot?: string;
  onSelectProjectRoot?: (canonicalPath: string) => void;
  onInspectSkills?: (workspaceRoot: string) => void;
  onOpenInspector?: (ctx: InspectorTargetContext) => void;
  onNotify?: (msg: string) => void;
}

export const ProjectsWorkspace: FC<ProjectsWorkspaceProps> = ({
  desktop,
  agents,
  tasks,
  sessions,
  initialWorkspaceRoot = '',
  activeProjectRoot = '',
  onSelectProjectRoot,
  onInspectSkills,
  onOpenInspector,
  onNotify,
}) => {
  const [leases, setLeases] = useState<WorkspaceLeaseRecord[]>([]);
  const [selectedRoot, setSelectedRoot] = useState<string>(activeProjectRoot || initialWorkspaceRoot);
  const [gitStatus, setGitStatus] = useState<WorkspaceGitStatusResponse | null>(null);
  const [projectMemories, setProjectMemories] = useState<RankedMemoryResult[]>([]);
  const [loadingGit, setLoadingGit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvedRoots, setApprovedRoots] = useState<ApprovedRootRecord[]>([]);
  const [suggestedRoots, setSuggestedRoots] = useState<SuggestedUserRoot[]>([]);
  const [discoveredProjects, setDiscoveredProjects] = useState<DiscoveredProjectRecord[]>([]);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<ProjectScanProgress | null>(null);
  const [pickingFolder, setPickingFolder] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    void listWorkspaceLeases({})
      .then(setLeases)
      .catch(() => setLeases([]));
  }, [desktop]);

  const refreshProjectDiscoveryState = useCallback(async () => {
    if (!desktop) return;
    try {
      const [roots, suggested, projs] = await Promise.all([
        listApprovedProjectRoots(),
        listSuggestedProjectRoots(),
        listDiscoveredProjects(),
      ]);
      setApprovedRoots(roots);
      setSuggestedRoots(suggested);
      setDiscoveredProjects(projs);
      setCachedDiscoveredProjects(projs);
    } catch {
      // Leave panel responsive if discovery store has not been scanned yet
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void Promise.all([
      listApprovedProjectRoots(),
      listSuggestedProjectRoots(),
      listDiscoveredProjects(),
    ])
      .then(([roots, suggested, projs]) => {
        if (cancelled) return;
        setApprovedRoots(roots);
        setSuggestedRoots(suggested);
        setDiscoveredProjects(projs);
        setCachedDiscoveredProjects(projs);
      })
      .catch(() => {});
    void listen<ProjectScanProgress>('atelier://project-scan-progress', (ev) => {
      setScanProgress(ev.payload);
      if (ev.payload.done) {
        setActiveScanId(null);
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [desktop]);

  const discoveredByPath = useMemo(() => {
    const m = new Map<string, DiscoveredProjectRecord>();
    for (const p of discoveredProjects) {
      m.set(p.canonicalPath.toLowerCase(), p);
    }
    return m;
  }, [discoveredProjects]);

  const handleRunScan = async (rootId?: string) => {
    if (!desktop || activeScanId) return;
    const scanId = `scan_${Date.now()}`;
    setActiveScanId(scanId);
    setScanProgress(null);
    setError(null);
    try {
      const summary = await scanApprovedProjects(rootId ?? null, scanId);
      await refreshProjectDiscoveryState();
      onNotify?.(
        summary.cancelled
          ? `Scan cancelled after inspecting ${summary.scannedDirs} directories.`
          : `Found ${summary.foundProjects} projects across approved folders (${summary.durationMs}ms).`,
      );
    } catch (err) {
      setError(formatIpcError(err, 'Project scan failed.'));
    } finally {
      setActiveScanId(null);
    }
  };

  const handlePickProjectFolder = async () => {
    if (!desktop || pickingFolder) return;
    setPickingFolder(true);
    try {
      const rec = await pickProjectFolder('Choose a project folder for AtelierOS');
      if (rec) {
        await refreshProjectDiscoveryState();
        setSelectedRoot(rec.canonicalPath);
        onSelectProjectRoot?.(rec.canonicalPath);
        onNotify?.(`Added & selected ${rec.displayName} (${rec.locationLabel}).`);
      }
    } catch (err) {
      setError(formatIpcError(err, 'Folder picker failed.'));
    } finally {
      setPickingFolder(false);
    }
  };

  const projectSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        root: string;
        agents: RuntimeAgentRecord[];
        tasks: TaskRecord[];
        sessions: AgentSessionRecord[];
        leases: WorkspaceLeaseRecord[];
      }
    >();
    const ensure = (raw?: string | null) => {
      const root = (raw ?? '').trim();
      if (!root || root === '.') return null;
      let entry = map.get(root);
      if (!entry) {
        entry = { root, agents: [], tasks: [], sessions: [], leases: [] };
        map.set(root, entry);
      }
      return entry;
    };

    if (initialWorkspaceRoot && initialWorkspaceRoot.trim() && initialWorkspaceRoot !== '.') {
      ensure(initialWorkspaceRoot);
    }
    for (const p of discoveredProjects) ensure(p.canonicalPath);
    for (const a of agents) ensure(a.workspaceRoot)?.agents.push(a);
    for (const t of tasks) ensure(t.projectWorkspace)?.tasks.push(t);
    for (const s of sessions) ensure(s.workingDirectory)?.sessions.push(s);
    for (const l of leases) ensure(l.workspaceRoot)?.leases.push(l);

    return Array.from(map.values()).sort((a, b) => b.agents.length - a.agents.length);
  }, [agents, discoveredProjects, initialWorkspaceRoot, leases, sessions, tasks]);

  const activeProject =
    projectSummaries.find((p) => p.root === selectedRoot) ?? projectSummaries[0] ?? null;
  const activeRoot = activeProject?.root ?? '';

  const loadWorkspaceDetails = useCallback(async (root: string) => {
    if (!desktop || !root || root === '.') {
      setGitStatus(null);
      setProjectMemories([]);
      return;
    }
    setLoadingGit(true);
    setError(null);
    try {
      const [gitRes, memRes] = await Promise.all([
        getWorkspaceGitStatus(root),
        searchMemories({
          scopeTypes: ['project', 'shared'],
          limit: 15,
          caller: { projectWorkspace: root },
        }).catch(() => []),
      ]);
      setGitStatus(gitRes);
      setProjectMemories(memRes);
    } catch (err) {
      setError(formatIpcError(err, 'Failed inspecting workspace repository state.'));
    } finally {
      setLoadingGit(false);
    }
  }, [desktop]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadWorkspaceDetails(activeRoot);
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadWorkspaceDetails, activeRoot]);

  return (
    <div className="glass-card p-3 space-y-3 text-xs" data-testid="capabilities-projects-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold text-[13px]">Canonical Projects &amp; Worktree Operations</div>
          <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
            Read-only Git branch, worktree lease inspection, and bound agents/tasks/memories (no auto-commits or destructive git ops).
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {desktop && (
            <>
              <button
                type="button"
                data-testid="projects-browse-folder-btn"
                disabled={pickingFolder}
                onClick={() => void handlePickProjectFolder()}
                className="btn text-[11px] py-1 px-2.5"
              >
                <i className={`fa-solid ${pickingFolder ? 'fa-circle-notch fa-spin' : 'fa-folder-open'} text-[10px]`} aria-hidden="true" />
                Browse Folder…
              </button>
              {activeScanId ? (
                <button
                  type="button"
                  data-testid="projects-cancel-scan-btn"
                  onClick={() => void cancelProjectScan(activeScanId)}
                  className="btn text-[11px] py-1 px-2.5"
                >
                  Cancel Scan
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="projects-scan-roots-btn"
                  onClick={() => void handleRunScan()}
                  className="btn btn-primary text-[11px] py-1 px-2.5"
                >
                  <i className="fa-solid fa-magnifying-glass text-[10px]" aria-hidden="true" /> Scan Approved Folders
                </button>
              )}
            </>
          )}
          {activeRoot && desktop && (
            <button
              type="button"
              disabled={loadingGit}
              onClick={() => void loadWorkspaceDetails(activeRoot)}
              className="btn text-[11px] py-1 px-2.5"
            >
              <i className={`fa-solid fa-rotate ${loadingGit ? 'fa-spin' : ''} text-[10px]`} aria-hidden="true" /> Refresh Git Status
            </button>
          )}
        </div>
      </div>

      {desktop && (
        <div
          data-testid="approved-discovery-roots-panel"
          className="rounded border p-2.5 space-y-2"
          style={{ borderColor: 'var(--line-soft)', background: 'rgba(20, 17, 16, 0.72)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[11px]" style={{ color: 'var(--charcoal)' }}>
              User-Approved Project Locations ({approvedRoots.filter((r) => r.enabled).length} enabled)
            </span>
            {scanProgress && activeScanId && (
              <span className="text-[10px] font-mono" style={{ color: '#c4b5fd' }}>
                Scanning: {scanProgress.scannedDirs} dirs · {scanProgress.foundProjects} projects
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {approvedRoots.map((root) => (
              <div
                key={root.id}
                className="flex items-center gap-1.5 px-2 py-1 rounded border text-[10px]"
                style={{
                  borderColor: root.enabled ? 'rgba(34, 197, 94, 0.35)' : 'var(--line-soft)',
                  background: root.enabled ? 'rgba(34, 197, 94, 0.08)' : 'rgba(255,255,255,0.02)',
                }}
              >
                <button
                  type="button"
                  onClick={() =>
                    void upsertApprovedProjectRoot({
                      label: root.label,
                      canonicalPath: root.canonicalPath,
                      source: root.source,
                      enabled: !root.enabled,
                    }).then(refreshProjectDiscoveryState)
                  }
                  className="bg-transparent border-0 p-0 cursor-pointer font-medium"
                  style={{ color: root.enabled ? '#86efac' : 'var(--charcoal-3)' }}
                  title={root.canonicalPath}
                >
                  {root.enabled ? '✓' : '○'} {root.label}
                </button>
                <button
                  type="button"
                  onClick={() => void removeApprovedProjectRoot(root.id).then(refreshProjectDiscoveryState)}
                  className="bg-transparent border-0 p-0 cursor-pointer opacity-70 hover:opacity-100"
                  aria-label={`Remove ${root.label}`}
                  title="Remove approved root"
                  style={{ color: 'var(--charcoal-3)' }}
                >
                  ×
                </button>
              </div>
            ))}
            {suggestedRoots
              .filter((s) => !approvedRoots.some((r) => r.canonicalPath.toLowerCase() === s.canonicalPath.toLowerCase()))
              .slice(0, 4)
              .map((sug) => (
                <button
                  key={sug.canonicalPath}
                  type="button"
                  onClick={() =>
                    void upsertApprovedProjectRoot({
                      label: sug.label,
                      canonicalPath: sug.canonicalPath,
                      source: sug.source,
                      enabled: true,
                    }).then(() => handleRunScan())
                  }
                  className="btn text-[10px] py-0.5 px-2"
                  title={`Approve ${sug.canonicalPath}`}
                >
                  + Approve {sug.label}
                </button>
              ))}
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded border px-3 py-1.5 text-[11px]"
          style={{ borderColor: 'rgba(239,68,68,0.4)', color: '#fca5a5' }}
        >
          {error}
        </div>
      )}

      {projectSummaries.length === 0 ? (
        <EmptyOperationalState
          icon="fa-folder-open"
          title="No Canonical Project Workspaces Bound Yet"
          detail="Assign a canonical folder root to an agent or task to inspect Git branch status, worktree leases, and artifacts."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Left project list */}
          <div className="lg:col-span-4 space-y-1.5 max-h-[460px] overflow-y-auto scroll-thin">
            {projectSummaries.map((proj) => {
              const active = proj.root === activeProject?.root;
              const isAppActive = Boolean(activeProjectRoot && proj.root.toLowerCase() === activeProjectRoot.toLowerCase());
              const disc = discoveredByPath.get(proj.root.toLowerCase());
              const activeLeases = proj.leases.filter((l) => l.status === 'active').length;
              return (
                <div
                  key={proj.root}
                  className="rounded border p-2.5 space-y-1 transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--line-soft)',
                    background: active ? 'rgba(212,98,43,0.1)' : 'rgba(255,255,255,0.02)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedRoot(proj.root)}
                    data-testid={`project-item-${proj.root}`}
                    className="w-full text-left bg-transparent border-0 p-0 cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold truncate" title={proj.root} style={{ color: 'var(--charcoal)' }}>
                        {disc ? disc.displayName : proj.root}
                      </span>
                      {isAppActive && (
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded" style={{ background: 'rgba(34, 197, 94, 0.16)', color: '#86efac' }}>
                          Active
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] truncate" style={{ color: 'var(--charcoal-3)' }}>
                      {disc ? `${disc.locationLabel}${disc.gitBranch ? ` · ${disc.gitBranch}` : ''}` : proj.root}
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      {proj.agents.length} agents · {proj.tasks.length} tasks · {proj.sessions.length} sessions · {activeLeases} leases
                    </div>
                  </button>
                  {onSelectProjectRoot && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProjectRoot(proj.root);
                          if (desktop) {
                            void registerOrMarkProjectUsed(proj.root, true).catch(() => {});
                          }
                          onNotify?.(`Active project set to ${disc?.displayName ?? proj.root}`);
                        }}
                        className="btn text-[9.5px] py-0.5 px-2"
                      >
                        {isAppActive ? 'Active Target' : 'Use Project'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Right selected workspace inspection */}
          {activeProject && (
            <div className="lg:col-span-8 space-y-3 min-w-0">
              <div className="rounded border p-3 space-y-2" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.015)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-[11px] font-bold truncate" title={activeProject.root}>
                    {activeProject.root}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {gitStatus?.isGitRepo ? (
                      <>
                        <StatusPill value={`branch: ${gitStatus.branch ?? 'HEAD'}`} tone="ai" />
                        <StatusPill value={gitStatus.dirty ? `${gitStatus.files.length} changed` : 'clean'} tone={gitStatus.dirty ? 'warn' : 'ok'} />
                      </>
                    ) : (
                      <StatusPill value={desktop ? 'Non-Git Folder' : 'Desktop Required'} />
                    )}
                    {onInspectSkills && (
                      <button
                        type="button"
                        className="btn text-[10.5px] py-0.5 px-2"
                        onClick={() => onInspectSkills(activeProject.root)}
                      >
                        Inspect Skills
                      </button>
                    )}
                  </div>
                </div>

                {gitStatus?.headSha && (
                  <div className="font-mono text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                    HEAD: {gitStatus.headSha} {gitStatus.truncated ? '(diff truncated cleanly at 24 KiB)' : ''}
                  </div>
                )}

                {gitStatus?.isGitRepo && gitStatus.files.length > 0 && (
                  <div className="space-y-1 max-h-28 overflow-y-auto scroll-thin font-mono text-[10px]">
                    {gitStatus.files.map((f) => (
                      <div key={f.path} className="truncate">
                        <span style={{ color: f.untracked ? '#7dd3fc' : '#fdba74' }}>
                          [{f.indexStatus}{f.worktreeStatus}]
                        </span>{' '}
                        {f.path}
                      </div>
                    ))}
                  </div>
                )}

                {gitStatus?.diffPreview && (
                  <pre
                    className="p-2 rounded border font-mono text-[10px] max-h-40 overflow-auto scroll-thin"
                    style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.4)', color: 'var(--charcoal-2)' }}
                  >
                    {gitStatus.diffPreview}
                  </pre>
                )}
              </div>

              {/* Phase 7 Worktree Leases */}
              <div className="rounded border p-2.5 space-y-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="font-semibold text-[11px]">Workspace &amp; Worktree Leases ({activeProject.leases.length})</div>
                {activeProject.leases.length === 0 ? (
                  <div style={{ color: 'var(--charcoal-3)' }}>No active or historical Phase 7 workspace leases recorded.</div>
                ) : (
                  <div className="space-y-1 max-h-28 overflow-y-auto scroll-thin font-mono text-[10px]">
                    {activeProject.leases.map((lease) => (
                      <div key={lease.id} className="flex items-center justify-between gap-2 py-0.5">
                        <span className="truncate">
                          {lease.agentId} · {lease.leaseMode} {lease.branchName ? `(${lease.branchName})` : ''}
                        </span>
                        <StatusPill value={lease.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Agents, Tasks & Artifacts + Project Memory */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="rounded border p-2.5 space-y-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                  <div className="font-semibold text-[11px]">
                    Assigned Agents ({activeProject.agents.length}) &amp; Tasks ({activeProject.tasks.length})
                  </div>
                  {activeProject.agents.map((ag) => (
                    <div key={ag.id} className="flex items-center justify-between gap-1.5 text-[10.5px]">
                      <span className="truncate">{ag.displayName} ({ag.runtimeAdapter})</span>
                      {onOpenInspector && (
                        <button
                          type="button"
                          className="btn text-[9.5px] py-0.5 px-1.5"
                          onClick={() => onOpenInspector({ agentId: ag.id })}
                        >
                          Inspect
                        </button>
                      )}
                    </div>
                  ))}
                  {activeProject.tasks.slice(0, 6).map((t) => {
                    const arts = parseJsonStringList(t.artifactsJson);
                    return (
                      <div key={t.id} className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
                        • {t.title} [{t.status}] {arts.length > 0 ? `(${arts.length} artifacts)` : ''} · {formatShortTimestamp(t.updatedAt)}
                      </div>
                    );
                  })}
                </div>

                <div className="rounded border p-2.5 space-y-1.5" style={{ borderColor: 'var(--line-soft)' }}>
                  <div className="font-semibold text-[11px]">Project &amp; Shared Memories ({projectMemories.length})</div>
                  {projectMemories.length === 0 ? (
                    <div style={{ color: 'var(--charcoal-3)' }}>No curated project memories indexed for this workspace yet.</div>
                  ) : (
                    <div className="space-y-1 max-h-28 overflow-y-auto scroll-thin text-[10.5px]">
                      {projectMemories.map((hit) => (
                        <div key={hit.memory.id} className="truncate" style={{ color: 'var(--charcoal-2)' }}>
                          • <strong>{hit.memory.title}</strong> ({hit.memory.scopeType})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
