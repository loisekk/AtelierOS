import React, { useEffect, useState } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  probeCliModels,
  probeCliRuntimes,
  setCliExecutableOverride,
  type CliModelCatalogResponse,
  type RuntimeInstallation,
} from '../../../platform/runtimeSupervisor';

interface RuntimeSettingsSectionProps {
  onNotify: (msg: string) => void;
  onOpenRuntimeWorkspace?: () => void;
}

export const RuntimeSettingsSection: React.FC<RuntimeSettingsSectionProps> = ({
  onNotify,
  onOpenRuntimeWorkspace,
}) => {
  const desktopRuntime = isTauriDesktop();
  const [runtimes, setRuntimes] = useState<RuntimeInstallation[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [overrideInput, setOverrideInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [catalogByAdapter, setCatalogByAdapter] = useState<Record<string, CliModelCatalogResponse>>({});
  const [probingModelId, setProbingModelId] = useState<string | null>(null);

  const handleProbeModels = async (adapterId: string) => {
    if (!desktopRuntime || probingModelId) return;
    setProbingModelId(adapterId);
    try {
      const res = await probeCliModels(adapterId, null, true);
      if (res) {
        setCatalogByAdapter((prev) => ({ ...prev, [adapterId]: res }));
        setRuntimes((prev) =>
          prev.map((r) =>
            r.adapterId === adapterId
              ? {
                  ...r,
                  authState: res.authState,
                  authDetail: res.authDetail,
                  catalogState: res.catalogState,
                }
              : r,
          ),
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed probing CLI models.');
    } finally {
      setProbingModelId(null);
    }
  };

  const loadProbe = async (refresh: boolean) => {
    if (!desktopRuntime) return;
    setLoading(true);
    try {
      const items = await probeCliRuntimes(refresh);
      setRuntimes(items);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to probe CLI runtimes.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!desktopRuntime) return;
    let cancelled = false;
    void probeCliRuntimes(false)
      .then((items) => {
        if (!cancelled) setRuntimes(items);
      })
      .catch((err) => {
        if (!cancelled) {
          onNotify(err instanceof Error ? err.message : 'Failed to probe CLI runtimes.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktopRuntime, onNotify]);

  const handleSaveOverride = async (adapterId: string) => {
    setBusyId(adapterId);
    try {
      const updated = await setCliExecutableOverride(
        adapterId,
        overrideInput.trim() ? overrideInput.trim() : null,
      );
      setRuntimes((prev) => prev.map((r) => (r.adapterId === adapterId ? updated : r)));
      setEditingId(null);
      setOverrideInput('');
      onNotify(`${updated.displayName} executable ${updated.overrideConfigured ? 'override saved' : 'reset to PATH probe'}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rejected executable path override.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-testid="runtime-settings-section">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
          Coding Agent CLIs (Native Process Supervision)
        </h4>
        <div className="flex items-center gap-1.5">
          {onOpenRuntimeWorkspace && (
            <button
              type="button"
              data-testid="open-runtime-workspace-settings-btn"
              className="btn btn-primary text-[10px]"
              onClick={onOpenRuntimeWorkspace}
            >
              <i className="fa-solid fa-terminal text-[10px]" /> Runtime Terminal
            </button>
          )}
          {desktopRuntime && (
            <button
              type="button"
              data-testid="refresh-cli-probe-btn"
              className="btn text-[10px]"
              disabled={loading}
              onClick={() => void loadProbe(true)}
            >
              <i className={`fa-solid ${loading ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'} text-[10px]`} />
              {loading ? 'Probing...' : 'Re-probe CLIs'}
            </button>
          )}
        </div>
      </div>

      {!desktopRuntime ? (
        <div
          className="p-3 rounded-lg border text-[11px] font-mono"
          style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)', color: 'var(--charcoal-3)' }}
        >
          CLI binary discovery, Win32 Job Objects, and ConPTY terminals are available only in the native AtelierOS Windows desktop build.
        </div>
      ) : (
        <div className="space-y-2">
          {runtimes.map((rt) => {
            const isReady = rt.installationState === 'ready';
            const isEditing = editingId === rt.adapterId;
            return (
              <div
                key={rt.adapterId}
                data-testid={`cli-runtime-row-${rt.adapterId}`}
                className="p-2.5 rounded-lg border space-y-1.5"
                style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                        {rt.displayName}
                      </span>
                      <span
                        className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
                        style={
                          isReady
                            ? {
                                background: 'rgba(34, 197, 94, 0.14)',
                                borderColor: 'rgba(34, 197, 94, 0.38)',
                                color: '#86efac',
                              }
                            : {
                                background: 'rgba(245, 158, 11, 0.14)',
                                borderColor: 'rgba(245, 158, 11, 0.35)',
                                color: '#fde68a',
                              }
                        }
                      >
                        {isReady ? `Installed${rt.version ? ` v${rt.version}` : ''}` : rt.installationState.replace('_', ' ')}
                      </span>
                      {isReady && (
                        <span
                          className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
                          style={
                            rt.authState === 'authenticated'
                              ? {
                                  background: 'rgba(34, 197, 94, 0.12)',
                                  borderColor: 'rgba(34, 197, 94, 0.35)',
                                  color: '#86efac',
                                }
                              : rt.authState === 'unauthenticated'
                                ? {
                                    background: 'rgba(245, 158, 11, 0.14)',
                                    borderColor: 'rgba(245, 158, 11, 0.35)',
                                    color: '#fde68a',
                                  }
                                : {
                                    background: 'rgba(148, 163, 184, 0.12)',
                                    borderColor: 'rgba(148, 163, 184, 0.3)',
                                    color: 'var(--charcoal-2)',
                                  }
                          }
                        >
                          {rt.authState === 'authenticated'
                            ? 'Authenticated'
                            : rt.authState === 'unauthenticated'
                              ? 'Sign in needed'
                              : 'Auth unverified'}
                        </span>
                      )}
                      {rt.overrideConfigured && (
                        <span
                          className="text-[9px] font-mono px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: 'rgba(212, 98, 43, 0.45)',
                            color: '#fed7aa',
                            background: 'rgba(212, 98, 43, 0.14)',
                          }}
                        >
                          Custom Override
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono break-all mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      {rt.executablePath ?? rt.installHint ?? 'Executable not detected in trusted system/user paths.'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isReady && (
                      <button
                        type="button"
                        data-testid={`probe-cli-models-${rt.adapterId}`}
                        disabled={probingModelId === rt.adapterId}
                        className="btn text-[10px]"
                        onClick={() => void handleProbeModels(rt.adapterId)}
                      >
                        <i className={`fa-solid ${probingModelId === rt.adapterId ? 'fa-circle-notch fa-spin' : 'fa-microchip'} text-[10px]`} />
                        Models
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn text-[10px]"
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null);
                        } else {
                          setEditingId(rt.adapterId);
                          setOverrideInput(rt.executablePath ?? '');
                        }
                      }}
                    >
                      <i className="fa-solid fa-folder-open text-[10px]" />
                      {isEditing ? 'Cancel' : 'Set Binary Path'}
                    </button>
                  </div>
                </div>
                {catalogByAdapter[rt.adapterId] && (
                  <div
                    className="text-[10px] px-2 py-1 rounded border"
                    style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.22)', color: 'var(--charcoal-2)' }}
                  >
                    <div>
                      <strong>Catalog ({catalogByAdapter[rt.adapterId].catalogState}):</strong>{' '}
                      {Math.max(0, catalogByAdapter[rt.adapterId].models.length - 1)} model(s) + Auto
                      {catalogByAdapter[rt.adapterId].authDetail ? ` · ${catalogByAdapter[rt.adapterId].authDetail}` : ''}
                    </div>
                    {catalogByAdapter[rt.adapterId].limitationNote && (
                      <div className="text-[9.5px] opacity-80 mt-0.5">{catalogByAdapter[rt.adapterId].limitationNote}</div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1.5 flex-wrap">
                  {rt.supportedProtocols.map((p) => (
                    <span
                      key={p}
                      className="text-[9px] font-mono px-1.5 py-0.5 rounded border uppercase"
                      style={{ borderColor: 'var(--line)', color: 'var(--charcoal-2)' }}
                    >
                      {p}
                    </span>
                  ))}
                  {rt.supportedModes.map((m) => (
                    <span
                      key={m}
                      className="text-[9px] font-mono px-1.5 py-0.5 rounded"
                      style={{ background: 'rgba(0,0,0,0.28)', color: 'var(--charcoal-3)' }}
                    >
                      {m}
                    </span>
                  ))}
                </div>

                {isEditing && (
                  <div className="pt-1.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={overrideInput}
                      onChange={(e) => setOverrideInput(e.target.value)}
                      placeholder={`Absolute path to ${rt.executableName ?? rt.adapterId}`}
                      className="flex-1 px-2 py-1 rounded border bg-transparent text-[10.5px] font-mono"
                      style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
                    />
                    <button
                      type="button"
                      disabled={busyId === rt.adapterId}
                      className="btn btn-primary text-[10px]"
                      onClick={() => void handleSaveOverride(rt.adapterId)}
                    >
                      Save
                    </button>
                    {rt.overrideConfigured && (
                      <button
                        type="button"
                        disabled={busyId === rt.adapterId}
                        className="btn text-[10px]"
                        onClick={() => {
                          setOverrideInput('');
                          void handleSaveOverride(rt.adapterId);
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {runtimes.length === 0 && !loading && (
            <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
              No CLI metadata loaded yet.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
