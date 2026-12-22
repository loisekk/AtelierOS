import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FC } from 'react';
import {
  formatIpcError,
  inspectSkillCatalog,
  listSkillsCatalog,
  setSkillEnabledRuntime,
  type SkillCatalogEntry,
  type SkillInspectPayload,
} from '../../../platform/orchestration';
import type { WorkspaceSkillEntry } from '../../../platform/orchestration';

interface SkillsCenterPanelProps {
  workspaceRoot: string;
  onWorkspaceRootChange: (next: string) => void;
  desktop: boolean;
  scanLoading: boolean;
  legacySkills: WorkspaceSkillEntry[];
  onRefreshScan: () => void;
  onNotify?: (msg: string) => void;
}

export const SkillsCenterPanel: FC<SkillsCenterPanelProps> = ({
  workspaceRoot,
  onWorkspaceRootChange,
  desktop,
  scanLoading,
  legacySkills,
  onRefreshScan,
  onNotify,
}) => {
  const [skills, setSkills] = useState<SkillCatalogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState<SkillInspectPayload | null>(null);
  const [level2Resource, setLevel2Resource] = useState<{ relPath: string; content: string } | null>(null);

  const loadCatalog = useCallback(async () => {
    if (!desktop) {
      setSkills([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listSkillsCatalog();
      setSkills(list);
    } catch (err) {
      setError(formatIpcError(err, 'Failed loading skill catalog.'));
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void listSkillsCatalog()
      .then((list) => {
        if (!cancelled) setSkills(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatIpcError(err, 'Failed loading skill catalog.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  const filteredSkills = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.origin.toLowerCase().includes(q),
    );
  }, [skills, filterText]);

  const handleToggleEnabled = async (entry: SkillCatalogEntry) => {
    setBusyId(`en:${entry.skillId}`);
    setError(null);
    try {
      await setSkillEnabledRuntime(entry.skillId, !entry.enabled);
      await loadCatalog();
      onNotify?.(`${entry.name} ${!entry.enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setError(formatIpcError(err, `Failed toggling ${entry.name}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleInspect = async (entry: SkillCatalogEntry) => {
    setBusyId(`insp:${entry.slug}`);
    setError(null);
    setLevel2Resource(null);
    try {
      const detail = await inspectSkillCatalog(entry.slug);
      setInspecting(detail);
    } catch (err) {
      setError(formatIpcError(err, `Failed loading SKILL.md for ${entry.slug}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadLevel2 = async (slug: string, relPath: string) => {
    setBusyId(`l2:${relPath}`);
    setError(null);
    try {
      const detail = await inspectSkillCatalog(slug, relPath);
      setLevel2Resource({ relPath, content: detail.content ?? '' });
    } catch (err) {
      setError(formatIpcError(err, `Failed reading ${relPath}.`));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3 text-xs" data-testid="capabilities-skills-panel">
      <div className="glass-card p-3 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="skills-scan-root" className="text-[11px] font-semibold shrink-0" style={{ color: 'var(--charcoal-2)' }}>
            Scan Workspace
          </label>
          <input
            id="skills-scan-root"
            type="text"
            aria-label="Skills scan workspace directory"
            className="atelier-control flex-1 min-w-[180px] font-mono"
            value={workspaceRoot}
            onChange={(e) => onWorkspaceRootChange(e.target.value)}
          />
          <input
            type="text"
            aria-label="Filter skills"
            className="atelier-control w-48"
            placeholder="Filter skills…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <button
            type="button"
            className="btn text-xs py-1 px-2.5"
            disabled={!desktop || scanLoading || loading}
            onClick={() => {
              onRefreshScan();
              void loadCatalog();
            }}
          >
            {loading || scanLoading ? 'Scanning…' : 'Refresh Skills'}
          </button>
        </div>
        <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }} data-testid="skills-scan-scope">
          Scope: Built-in catalog + {workspaceRoot.trim() || '.'} (.agents/skills, .claude/skills)
        </div>
      </div>

      {error && (
        <div
          className="glass-card p-3"
          style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }}
        >
          {error}
        </div>
      )}

      {inspecting && (
        <div className="glass-card p-3 space-y-2" data-testid="skill-inspector-drawer">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="font-bold">Level 1 Instructions: `{inspecting.slug}`</span>
              <span className="text-[10px] ml-2" style={{ color: 'var(--charcoal-3)' }}>
                origin={inspecting.origin} · trust={inspecting.trustState}
              </span>
            </div>
            <button
              type="button"
              className="btn text-[11px] py-0.5 px-2"
              onClick={() => {
                setInspecting(null);
                setLevel2Resource(null);
              }}
            >
              Close
            </button>
          </div>
          <pre
            className="p-2.5 rounded border font-mono text-[10.5px] whitespace-pre-wrap max-h-56 overflow-y-auto"
            style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.28)' }}
          >
            {inspecting.wrappedInstructions ?? ''}
          </pre>

          {[...(inspecting.references ?? []), ...(inspecting.templates ?? [])].length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal-2)' }}>
                Level 2 Packaged Resources (click to lazy-load):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[...(inspecting.references ?? []), ...(inspecting.templates ?? [])].map((relPath) => (
                  <button
                    key={relPath}
                    type="button"
                    className="btn text-[10.5px] font-mono py-0.5 px-2"
                    disabled={busyId === `l2:${relPath}`}
                    onClick={() => void handleLoadLevel2(inspecting.slug, relPath)}
                  >
                    {relPath}
                  </button>
                ))}
              </div>
            </div>
          )}

          {level2Resource && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-mono" style={{ color: '#93c5fd' }}>
                {level2Resource.relPath}
              </div>
              <pre
                className="p-2.5 rounded border font-mono text-[10.5px] whitespace-pre-wrap max-h-48 overflow-y-auto"
                style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.28)' }}
              >
                {level2Resource.content}
              </pre>
            </div>
          )}
        </div>
      )}

      {!desktop ? (
        <div className="glass-card p-3" style={{ color: 'var(--charcoal-3)' }}>
          Skill catalog discovery &amp; progressive loading run inside the Tauri desktop build.
        </div>
      ) : filteredSkills.length === 0 && legacySkills.length === 0 ? (
        <div className="glass-card p-3" data-testid="skills-empty-state" style={{ color: 'var(--charcoal-3)' }}>
          No matching skills discovered in `.agents/skills`, `.claude/skills`, or built-in Phase 8 catalog.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {filteredSkills.map((skill) => (
            <div
              key={`${skill.skillId}:${skill.origin}`}
              data-testid={`skill-card-${skill.slug}`}
              className="glass-card p-3 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-semibold">{skill.name}</span>
                  <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                    {skill.slug} · {skill.origin} · {skill.referenceCount} ref / {skill.templateCount} tpl
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {skill.protected && (
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded border"
                      style={{ borderColor: 'rgba(251,191,36,0.45)', color: '#fcd34d' }}
                    >
                      Protected
                    </span>
                  )}
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded border"
                    style={{
                      borderColor: 'var(--line-soft)',
                      color: skill.enabled ? '#86efac' : '#fca5a5',
                    }}
                  >
                    {skill.enabled ? 'enabled' : 'disabled'}
                  </span>
                </div>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                {skill.description || 'No description in SKILL.md frontmatter.'}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  className="btn btn-primary text-[11px] py-0.5 px-2"
                  disabled={busyId === `insp:${skill.slug}`}
                  onClick={() => void handleInspect(skill)}
                >
                  Inspect SKILL.md
                </button>
                <button
                  type="button"
                  className="btn text-[11px] py-0.5 px-2"
                  disabled={busyId === `en:${skill.skillId}`}
                  onClick={() => void handleToggleEnabled(skill)}
                >
                  {skill.enabled ? 'Disable' : 'Enable'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
