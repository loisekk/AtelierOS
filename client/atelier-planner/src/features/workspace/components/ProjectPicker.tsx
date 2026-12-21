import React, { useEffect, useMemo, useState } from 'react';
import {
  isTauriDesktop,
  pickProjectFolder,
  registerOrMarkProjectUsed,
  searchApprovedProjects,
  type DiscoveredProjectRecord,
  type ProjectResolutionResult,
} from '../../../platform/desktopBridge';
import {
  basenameFromWorkspacePath,
  fetchDiscoveredProjectsCached,
  formatProjectShortLabel,
  getCachedDiscoveredProjects,
  resolveProjectRecordForPath,
  setCachedDiscoveredProjects,
  subscribeDiscoveredProjects,
} from '../projectRoutingModel';

export interface ProjectPickerProps {
  value: string;
  onChange: (canonicalPath: string, project?: DiscoveredProjectRecord | null) => void;
  knownPaths?: string[];
  compact?: boolean;
  selectTestId?: string;
  browseTestId?: string;
  allowAdvancedRawInput?: boolean;
  onNotify?: (msg: string) => void;
}

export const ProjectPicker: React.FC<ProjectPickerProps> = ({
  value,
  onChange,
  knownPaths = [],
  compact = false,
  selectTestId = 'project-picker-select',
  browseTestId = 'project-picker-browse',
  allowAdvancedRawInput = true,
  onNotify,
}) => {
  const desktop = isTauriDesktop();
  const [projects, setProjects] = useState<DiscoveredProjectRecord[]>(() =>
    getCachedDiscoveredProjects(),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [searching, setSearching] = useState(false);
  const [picking, setPicking] = useState(false);
  const [resolution, setResolution] = useState<ProjectResolutionResult | null>(null);

  useEffect(() => {
    const unsub = subscribeDiscoveredProjects(setProjects);
    if (desktop && getCachedDiscoveredProjects().length === 0) {
      void fetchDiscoveredProjectsCached(false)
        .then(setProjects)
        .catch(() => {});
    }
    return unsub;
  }, [desktop]);

  const options = useMemo(() => {
    const map = new Map<string, { path: string; label: string; record: DiscoveredProjectRecord | null }>();
    for (const p of projects) {
      const key = p.canonicalPath.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          path: p.canonicalPath,
          label: `${p.displayName} (${p.locationLabel})`,
          record: p,
        });
      }
    }
    for (const raw of [value, ...knownPaths]) {
      const clean = (raw ?? '').trim();
      if (!clean || clean === '.') continue;
      const key = clean.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          path: clean,
          label: formatProjectShortLabel(clean, projects),
          record: resolveProjectRecordForPath(clean, projects),
        });
      }
    }
    return Array.from(map.values());
  }, [projects, value, knownPaths]);

  const selectedRecord = useMemo(
    () => resolveProjectRecordForPath(value, projects),
    [value, projects],
  );

  const handleSelectPath = (nextPath: string) => {
    if (!nextPath) {
      onChange('', null);
      return;
    }
    const matched = resolveProjectRecordForPath(nextPath, projects);
    onChange(nextPath, matched);
    setResolution(null);
    if (desktop) {
      void registerOrMarkProjectUsed(nextPath, true)
        .then((saved) => {
          const updated = [saved, ...projects.filter((p) => p.canonicalPath.toLowerCase() !== saved.canonicalPath.toLowerCase())];
          setCachedDiscoveredProjects(updated);
          onChange(saved.canonicalPath, saved);
        })
        .catch(() => {});
    }
  };

  const handleFindByName = async () => {
    const q = queryText.trim();
    if (!q || searching) return;
    if (!desktop) {
      const qLower = q.toLowerCase();
      const localHit = options.find(
        (o) => o.label.toLowerCase().includes(qLower) || o.path.toLowerCase().includes(qLower),
      );
      if (localHit) {
        handleSelectPath(localHit.path);
        setSearchOpen(false);
        return;
      }
      onNotify?.('Full approved-folder discovery runs in the native AtelierOS Windows desktop app.');
      return;
    }
    setSearching(true);
    try {
      const res = await searchApprovedProjects(q, 8);
      setResolution(res);
      if (res.status === 'matched' && res.selected) {
        const picked = res.selected.project;
        onChange(picked.canonicalPath, picked);
        setSearchOpen(false);
        setQueryText('');
        onNotify?.(`Resolved project: ${picked.displayName} (${picked.locationLabel})`);
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Project search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleBrowse = async () => {
    if (!desktop) {
      onNotify?.('Folder picker requires the native AtelierOS Windows desktop app.');
      return;
    }
    if (picking) return;
    setPicking(true);
    try {
      const rec = await pickProjectFolder('Select a project folder for AtelierOS');
      if (rec) {
        const updated = [rec, ...projects.filter((p) => p.canonicalPath.toLowerCase() !== rec.canonicalPath.toLowerCase())];
        setCachedDiscoveredProjects(updated);
        onChange(rec.canonicalPath, rec);
        setResolution(null);
        onNotify?.(`Selected folder: ${rec.displayName} (${rec.locationLabel})`);
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed opening Windows folder picker.');
    } finally {
      setPicking(false);
    }
  };

  const normalizedValue = value.trim() === '.' ? '' : value;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <select
          data-testid={selectTestId}
          aria-label="Project selection"
          value={normalizedValue}
          onChange={(e) => handleSelectPath(e.target.value)}
          className={`w-full rounded border bg-[#141110] ${compact ? 'px-2 py-1 text-[10.5px]' : 'px-2 py-1.5 text-[11.5px]'}`}
          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
        >
          <option value="">
            {options.length > 0 ? 'Select approved project…' : desktop ? 'No scanned project yet — Browse or Find' : 'Web Preview — Pick or configure in desktop'}
          </option>
          {options.map((o) => (
            <option key={o.path} value={o.path}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn px-2 py-1 text-[10px] shrink-0"
          onClick={() => setSearchOpen((v) => !v)}
          title="Find project by name from approved roots"
          aria-label="Find project by name"
        >
          <i className="fa-solid fa-magnifying-glass text-[10px]" />
        </button>
        <button
          type="button"
          data-testid={browseTestId}
          disabled={picking}
          className="btn px-2 py-1 text-[10px] shrink-0"
          onClick={() => void handleBrowse()}
          title={desktop ? 'Browse folder…' : 'Folder picker requires native Windows desktop runtime'}
        >
          <i className={`fa-solid ${picking ? 'fa-circle-notch fa-spin' : 'fa-folder-open'} text-[10px]`} />
          {!compact && <span>Browse</span>}
        </button>
      </div>

      {searchOpen && (
        <div
          className="p-2 rounded border space-y-1.5"
          style={{ borderColor: 'rgba(168, 85, 247, 0.35)', background: 'rgba(20, 17, 16, 0.92)' }}
        >
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              data-testid="project-picker-query-input"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleFindByName();
                }
              }}
              placeholder="e.g. AtelierOS on Desktop, Layerwise, yesterday..."
              className="flex-1 px-2 py-1 rounded border text-[11px] bg-[#141110]"
              style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
            />
            <button
              type="button"
              disabled={searching || !queryText.trim()}
              onClick={() => void handleFindByName()}
              className="btn btn-primary px-2 py-1 text-[10px]"
            >
              {searching ? 'Finding…' : 'Resolve'}
            </button>
          </div>
          {resolution && resolution.status === 'ambiguous' && (
            <div className="space-y-1 text-[10px]">
              <div style={{ color: '#fde68a' }}>
                Multiple matches found — choose the exact project:
              </div>
              {resolution.candidates.map((c) => (
                <button
                  key={c.project.id}
                  type="button"
                  onClick={() => handleSelectPath(c.project.canonicalPath)}
                  className="w-full text-left px-2 py-1 rounded border hover:bg-white/5 flex items-center justify-between gap-2"
                  style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
                >
                  <span>
                    <strong>{c.project.displayName}</strong> · {c.project.locationLabel}
                  </span>
                  <span className="font-mono text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
                    {Math.round(c.confidence * 100)}%
                  </span>
                </button>
              ))}
            </div>
          )}
          {resolution && resolution.status === 'not_found' && (
            <div className="text-[10px]" style={{ color: '#fde68a' }}>
              {resolution.reason}
            </div>
          )}
        </div>
      )}

      {!compact && normalizedValue && (
        <div
          className="text-[10px] px-2 py-1 rounded border flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.22)', color: 'var(--charcoal-2)' }}
        >
          <span className="truncate">
            <strong>{selectedRecord?.displayName ?? basenameFromWorkspacePath(normalizedValue)}</strong>
            {' · '}
            {selectedRecord?.locationLabel ?? 'Selected workspace'}
            {selectedRecord?.gitBranch ? ` · branch ${selectedRecord.gitBranch}` : ''}
          </span>
          <span
            className="text-[9px] font-mono px-1.5 py-0.5 rounded shrink-0"
            style={{
              background: selectedRecord ? 'rgba(34, 197, 94, 0.14)' : 'rgba(148, 163, 184, 0.14)',
              color: selectedRecord ? '#86efac' : 'var(--charcoal-3)',
            }}
          >
            {selectedRecord ? 'Validated project' : 'Path set'}
          </span>
        </div>
      )}

      {allowAdvancedRawInput && (
        <details className="text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
          <summary className="cursor-pointer select-none hover:underline">
            Advanced: canonical path
          </summary>
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value, null)}
            placeholder="Canonical folder path"
            className="w-full mt-1 px-2 py-1 rounded border font-mono text-[10px] bg-[#141110]"
            style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal)' }}
          />
        </details>
      )}
    </div>
  );
};

