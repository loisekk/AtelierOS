import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  listPersistedRuntimeSessions,
  type AgentSessionRecord,
  type SupervisedSessionInfo,
} from '../../../platform/runtimeSupervisor';
import { classifySessionLifecycleState } from '../phase4Contracts';
import { ProviderLogo } from './ProviderLogo';

interface ActiveSessionsPopoverProps {
  desktopMode: boolean;
  liveSessions: SupervisedSessionInfo[];
  persistedSessions?: AgentSessionRecord[];
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onSelectSession: (session: {
    sessionId: string;
    agentId?: string;
    adapter: string;
    transportMode: string;
  }) => void;
  onOpenTerminals: () => void;
}

interface SessionItemView {
  sessionId: string;
  agentId: string;
  adapter: string;
  transportMode: string;
  workspaceRoot: string;
  statusLabel: string;
  kind: ReturnType<typeof classifySessionLifecycleState>['kind'];
  isLive: boolean;
  pid: number | null;
  startedAt: string;
}

function toneForKind(kind: SessionItemView['kind']): { bg: string; color: string; border: string } {
  if (kind === 'live') {
    return { bg: 'rgba(52, 211, 153, 0.14)', color: '#86efac', border: 'rgba(52, 211, 153, 0.35)' };
  }
  if (kind === 'exited') {
    return { bg: 'rgba(148, 163, 184, 0.12)', color: '#cbd5e1', border: 'rgba(148, 163, 184, 0.3)' };
  }
  if (kind === 'failed' || kind === 'disconnected') {
    return { bg: 'rgba(239, 68, 68, 0.14)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.4)' };
  }
  return { bg: 'rgba(255, 255, 255, 0.06)', color: 'var(--charcoal-3)', border: 'var(--line-soft)' };
}

export const ActiveSessionsPopover: React.FC<ActiveSessionsPopoverProps> = ({
  desktopMode,
  liveSessions,
  persistedSessions = [],
  open,
  onToggleOpen,
  onClose,
  onSelectSession,
  onOpenTerminals,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; right: number }>({ top: 58, right: 16 });
  const [loadedPersisted, setLoadedPersisted] = useState<AgentSessionRecord[]>([]);
  const effectivePersisted = persistedSessions.length > 0 ? persistedSessions : loadedPersisted;

  useEffect(() => {
    if (!open || !desktopMode || persistedSessions.length > 0) return;
    let cancelled = false;
    void listPersistedRuntimeSessions(null, 20)
      .then((rows) => {
        if (!cancelled) setLoadedPersisted(rows);
      })
      .catch(() => {
        // Keep honest empty/live-only view if SQLite lookup fails
      });
    return () => {
      cancelled = true;
    };
  }, [open, desktopMode, persistedSessions.length]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const right = Math.max(12, Math.round(window.innerWidth - rect.right));
      const top = Math.min(window.innerHeight - 120, Math.round(rect.bottom + 8));
      setCoords({ top, right });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const rows = useMemo<SessionItemView[]>(() => {
    const byId = new Map<string, SessionItemView>();
    for (const p of effectivePersisted) {
      const cls = classifySessionLifecycleState({
        dbStatus: p.status,
        liveActive: false,
        exitCode: p.exitCode,
      });
      byId.set(p.id, {
        sessionId: p.id,
        agentId: p.agentId,
        adapter: p.adapter,
        transportMode: p.transportMode,
        workspaceRoot: p.workingDirectory,
        statusLabel: cls.label,
        kind: cls.kind,
        isLive: false,
        pid: p.processId,
        startedAt: p.startedAt,
      });
    }
    for (const live of liveSessions) {
      const isLive = live.state === 'running' || live.state === 'starting' || live.state === 'stopping';
      const existing = byId.get(live.sessionId);
      const cls = classifySessionLifecycleState({
        dbStatus: existing?.isLive ? undefined : undefined,
        processState: live.state,
        liveActive: isLive,
        exitCode: live.exitCode,
      });
      byId.set(live.sessionId, {
        sessionId: live.sessionId,
        agentId: existing?.agentId ?? 'agent-workspace-console',
        adapter: live.adapterId,
        transportMode: live.transportMode,
        workspaceRoot: live.workspaceRoot,
        statusLabel: cls.label,
        kind: cls.kind,
        isLive,
        pid: live.pid,
        startedAt: live.startedAt,
      });
    }
    return Array.from(byId.values())
      .sort((a, b) => {
        if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
        return b.startedAt.localeCompare(a.startedAt);
      })
      .slice(0, 12);
  }, [liveSessions, effectivePersisted]);

  const activeCount = useMemo(
    () => liveSessions.filter((s) => s.state === 'running' || s.state === 'starting' || s.state === 'stopping').length,
    [liveSessions],
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="topbar-sessions-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        className="btn whitespace-nowrap flex items-center gap-1.5 px-2.5"
        onClick={onToggleOpen}
        title="Active terminal and coding-agent sessions"
      >
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ background: activeCount > 0 ? '#34d399' : '#64748b' }}
        />
        <span className="font-mono text-[10.5px]">
          {activeCount > 0 ? `${activeCount} Active` : 'Sessions'}
        </span>
        <i className={`fa-solid fa-chevron-${open ? 'up' : 'down'} text-[9px]`} style={{ color: 'var(--charcoal-3)' }} />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            data-testid="topbar-sessions-popover"
            role="dialog"
            aria-label="Active Sessions"
            className="fixed w-[360px] max-w-[92vw] rounded-xl p-3 border text-xs space-y-2.5"
            style={{
              top: `${coords.top}px`,
              right: `${coords.right}px`,
              zIndex: 1200,
              borderColor: 'var(--line)',
              background: 'rgba(18, 15, 14, 0.98)',
              boxShadow: '0 20px 48px rgba(0, 0, 0, 0.78)',
            }}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--line-soft)' }}>
              <div>
                <div className="font-semibold text-[12.5px]" style={{ color: 'var(--charcoal)' }}>
                  Active Sessions
                </div>
                <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                  {activeCount} running · {rows.length} recent shown
                </div>
              </div>
              <button
                type="button"
                data-testid="sessions-popover-open-terminals-btn"
                onClick={() => {
                  onClose();
                  onOpenTerminals();
                }}
                className="btn text-[10.5px] py-1 px-2"
              >
                Open Terminals
              </button>
            </div>

            {!desktopMode ? (
              <div className="text-[11px] py-2" style={{ color: 'var(--charcoal-3)' }}>
                Supervised terminal and ACP sessions run inside the native Windows desktop app.
              </div>
            ) : rows.length === 0 ? (
              <div className="text-[11px] py-3 text-center" style={{ color: 'var(--charcoal-3)' }} data-testid="sessions-popover-empty">
                No active or recent sessions recorded yet.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[300px] overflow-y-auto scroll-thin pr-0.5">
                {rows.map((row) => {
                  const tone = toneForKind(row.kind);
                  return (
                    <button
                      key={row.sessionId}
                      type="button"
                      data-testid={`sessions-popover-item-${row.sessionId}`}
                      onClick={() => {
                        onClose();
                        onSelectSession({
                          sessionId: row.sessionId,
                          agentId: row.agentId,
                          adapter: row.adapter,
                          transportMode: row.transportMode,
                        });
                      }}
                      className="w-full text-left rounded-lg p-2 border transition-colors hover:bg-white/5 cursor-pointer"
                      style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.025)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <ProviderLogo
                            providerKey={row.adapter}
                            size={13}
                            fallbackIconClass={row.adapter === 'shell' ? 'fa-terminal' : 'fa-microchip'}
                          />
                          <span className="font-semibold text-[11px] truncate" style={{ color: 'var(--charcoal)' }}>
                            {row.adapter} · {row.sessionId.slice(0, 12)}
                          </span>
                        </div>
                        <span
                          className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border shrink-0"
                          style={{ background: tone.bg, color: tone.color, borderColor: tone.border }}
                        >
                          {row.statusLabel}
                        </span>
                      </div>
                      <div className="text-[9.5px] font-mono truncate mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                        {row.agentId}{row.pid ? ` · PID ${row.pid}` : ''} · {row.transportMode}
                      </div>
                      <div className="text-[9.5px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }} title={row.workspaceRoot}>
                        {row.workspaceRoot}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
};
