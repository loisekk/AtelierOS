import { useCallback, useEffect, useRef, useState } from 'react';
import type { FC } from 'react';
import {
  completeIntegrationOAuth,
  configureIntegration,
  disconnectIntegration,
  formatIpcError,
  listIntegrationsCatalog,
  openExternalHttpsUrl,
  pollIntegrationOAuth,
  setIntegrationVaultSecret,
  startIntegrationOAuth,
  testIntegrationConnection,
  type IntegrationRecord,
  type IntegrationStatusKind,
} from '../../../platform/orchestration';

interface IntegrationsCenterPanelProps {
  desktop: boolean;
  sidecarReady: boolean;
  providerVaultCount: number;
  scanRoot?: string | null;
  onNotify?: (msg: string) => void;
}

function parseJsonArray(raw: string): string[] {
  try {
    const val: unknown = JSON.parse(raw || '[]');
    return Array.isArray(val) ? val.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw: string): Record<string, string> {
  try {
    const val: unknown = JSON.parse(raw || '{}');
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (v !== null && v !== undefined) out[k] = String(v);
      }
      return out;
    }
    return {};
  } catch {
    return {};
  }
}

function statusColor(status: IntegrationStatusKind): string {
  switch (status) {
    case 'connected':
      return '#86efac';
    case 'available':
      return '#93c5fd';
    case 'requires_auth':
    case 'not_configured':
      return '#fdba74';
    case 'unsupported':
      return '#cbd5e1';
    case 'error':
      return '#fca5a5';
    default:
      return 'var(--charcoal-2)';
  }
}

export const IntegrationsCenterPanel: FC<IntegrationsCenterPanelProps> = ({
  desktop,
  sidecarReady,
  providerVaultCount,
  scanRoot,
  onNotify,
}) => {
  const [items, setItems] = useState<IntegrationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Per-selected drawer state
  const [clientIdInput, setClientIdInput] = useState('');
  const [officialMcpUrlInput, setOfficialMcpUrlInput] = useState('');
  const [scopesInput, setScopesInput] = useState('');
  const [patInput, setPatInput] = useState('');
  const [clientSecretInput, setClientSecretInput] = useState('');
  const [accountLabelInput, setAccountLabelInput] = useState('');
  const [oauthState, setOauthState] = useState('');
  const [oauthCode, setOauthCode] = useState('');
  const [pollingId, setPollingId] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setPollingId(null);
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const loadCatalog = useCallback(async () => {
    if (!desktop) {
      setItems([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const catalog = await listIntegrationsCatalog();
      setItems(catalog);
    } catch (err) {
      setError(formatIpcError(err, 'Failed loading integrations catalog.'));
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void listIntegrationsCatalog()
      .then((catalog) => {
        if (!cancelled) setItems(catalog);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatIpcError(err, 'Failed loading integrations catalog.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  const openConfigDrawer = (rec: IntegrationRecord) => {
    stopPolling();
    if (selectedId === rec.id) {
      setSelectedId(null);
      return;
    }
    const cfg = parseJsonObject(rec.configJson);
    const scopes = parseJsonArray(rec.scopesJson);
    setSelectedId(rec.id);
    setClientIdInput(cfg.clientId ?? '');
    setOfficialMcpUrlInput(cfg.officialMcpUrl ?? rec.catalogMeta?.officialMcpUrl ?? '');
    setScopesInput(scopes.join(', '));
    setAccountLabelInput(rec.accountLabel ?? '');
    setPatInput('');
    setClientSecretInput('');
    setOauthState('');
    setOauthCode('');
  };

  const handleSaveConfig = async (rec: IntegrationRecord) => {
    setBusyId(`cfg:${rec.id}`);
    setError(null);
    try {
      const configPayload: Record<string, string> = {};
      if (clientIdInput.trim()) configPayload.clientId = clientIdInput.trim();
      if (officialMcpUrlInput.trim()) configPayload.officialMcpUrl = officialMcpUrlInput.trim();
      const scopes = scopesInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      if (patInput.trim()) {
        await setIntegrationVaultSecret(rec.id, patInput.trim());
      }
      await configureIntegration(rec.id, {
        enabled: true,
        config: configPayload,
        scopes: scopes.length > 0 ? scopes : undefined,
        accessToken: patInput.trim() || undefined,
        clientSecret: clientSecretInput.trim() || undefined,
        accountLabel: accountLabelInput.trim() || undefined,
      });
      setPatInput('');
      setClientSecretInput('');
      await loadCatalog();
      onNotify?.(`Updated ${rec.displayName} configuration cleanly.`);
    } catch (err) {
      setError(formatIpcError(err, `Failed configuring ${rec.displayName}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleStartPkce = async (rec: IntegrationRecord) => {
    setBusyId(`oauth:${rec.id}`);
    setError(null);
    stopPolling();
    try {
      const scopes = scopesInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await startIntegrationOAuth(rec.id, {
        clientId: clientIdInput.trim() || undefined,
        scopes: scopes.length > 0 ? scopes : undefined,
      });
      if (res.state) setOauthState(res.state);
      if (res.authorizeUrl) {
        await openExternalHttpsUrl(res.authorizeUrl);
      }
      if (res.loopbackActive) {
        setPollingId(rec.id);
        let ticks = 0;
        pollTimerRef.current = window.setInterval(() => {
          ticks += 1;
          if (ticks > 40) {
            stopPolling();
            return;
          }
          void pollIntegrationOAuth(rec.id)
            .then(async (poll) => {
              if (poll.status === 'received' && poll.code && poll.state) {
                stopPolling();
                await completeIntegrationOAuth(rec.id, poll.code, poll.state);
                await loadCatalog();
                onNotify?.(`${rec.displayName} OAuth PKCE flow completed.`);
              } else if (poll.status === 'error') {
                stopPolling();
                setError(poll.error ?? 'OAuth callback returned an error.');
              }
            })
            .catch(() => {
              // ignore transient polling failure while browser flow completes
            });
        }, 1500);
      }
      onNotify?.(`Opened ${rec.displayName} OAuth authorization prompt.`);
    } catch (err) {
      setError(formatIpcError(err, `Failed starting OAuth for ${rec.displayName}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteManualOAuth = async (rec: IntegrationRecord) => {
    if (!oauthCode.trim() || !oauthState.trim()) return;
    setBusyId(`oauth_done:${rec.id}`);
    setError(null);
    try {
      await completeIntegrationOAuth(rec.id, oauthCode.trim(), oauthState.trim());
      stopPolling();
      setOauthCode('');
      await loadCatalog();
      onNotify?.(`${rec.displayName} connected via OAuth PKCE.`);
    } catch (err) {
      setError(formatIpcError(err, `OAuth exchange failed for ${rec.displayName}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (rec: IntegrationRecord) => {
    setBusyId(`test:${rec.id}`);
    setError(null);
    try {
      const res = await testIntegrationConnection(rec.id);
      await loadCatalog();
      onNotify?.(
        res.ok
          ? `${rec.displayName} connection verified.`
          : `${rec.displayName} check: ${res.integration.status} (${res.integration.lastError ?? 'unverified'})`,
      );
    } catch (err) {
      setError(formatIpcError(err, `Connection test failed for ${rec.displayName}.`));
      await loadCatalog();
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (rec: IntegrationRecord) => {
    setBusyId(`disc:${rec.id}`);
    setError(null);
    try {
      await disconnectIntegration(rec.id);
      await loadCatalog();
      onNotify?.(`Disconnected ${rec.displayName} and cleared Vault credentials.`);
    } catch (err) {
      setError(formatIpcError(err, `Disconnect failed for ${rec.displayName}.`));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3 text-xs" data-testid="capabilities-integrations-panel">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div className="glass-card p-3">
          <div className="flex justify-between mb-1">
            <span className="font-semibold">OS Credential Vault &amp; Sidecar Runtime</span>
            <span style={{ color: sidecarReady ? '#86efac' : 'var(--charcoal-3)' }}>
              {sidecarReady ? 'ready' : 'idle'}
            </span>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
            {providerVaultCount} LLM key(s) in Windows Credential Vault; all integration tokens &amp; PKCE verifiers stay strictly out of SQLite and React.
          </div>
        </div>

        <div className="glass-card p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold">Integration Catalogue (8 Official Connectors)</div>
            <div className="text-[11px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
              Workspace: {scanRoot ?? 'Active root'}
            </div>
          </div>
          <button
            type="button"
            className="btn text-xs py-1 px-2.5 shrink-0"
            disabled={!desktop || loading}
            onClick={() => void loadCatalog()}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div
          className="glass-card p-3"
          data-testid="integrations-error-banner"
          style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }}
        >
          {error}
        </div>
      )}

      {!desktop ? (
        <div className="glass-card p-3" style={{ color: 'var(--charcoal-3)' }}>
          OAuth 2.0 PKCE flows, Windows Credential Vault tokens, and live connector tests require the AtelierOS desktop runtime. Zero fake connected accounts shown.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {items.map((rec) => {
            const caps = parseJsonArray(rec.capabilitiesJson);
            const limits = parseJsonArray(rec.limitationsJson);
            const scopes = parseJsonArray(rec.scopesJson);
            const selected = selectedId === rec.id;
            return (
              <div
                key={rec.id}
                data-testid={`integration-card-${rec.id}`}
                className={`glass-card p-3 space-y-2 ${selected ? 'md:col-span-2' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[13px]">{rec.displayName}</div>
                    <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                      {rec.category} · {rec.authKind}
                      {rec.accountLabel ? ` · ${rec.accountLabel}` : ''}
                    </div>
                  </div>
                  <span
                    data-testid={`integration-status-${rec.id}`}
                    className="px-2 py-0.5 rounded border text-[10px] shrink-0"
                    style={{ borderColor: 'var(--line-soft)', color: statusColor(rec.status) }}
                  >
                    {rec.status}
                  </span>
                </div>

                {caps.length > 0 && (
                  <div className="text-[11px]" style={{ color: 'var(--charcoal-2)' }}>
                    Capabilities: {caps.join(', ')}
                  </div>
                )}

                {limits.length > 0 && (
                  <div className="text-[10.5px] space-y-0.5" style={{ color: 'var(--charcoal-3)' }}>
                    {limits.map((lim, idx) => (
                      <div key={`${rec.id}:lim:${idx}`}>• {lim}</div>
                    ))}
                  </div>
                )}

                {rec.lastError && (
                  <div className="text-[10.5px]" style={{ color: '#fca5a5' }}>
                    {rec.lastError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    className="btn btn-primary text-[11px] py-0.5 px-2.5"
                    onClick={() => openConfigDrawer(rec)}
                  >
                    {selected ? 'Close Configure' : 'Configure / Auth'}
                  </button>
                  <button
                    type="button"
                    className="btn text-[11px] py-0.5 px-2.5"
                    disabled={busyId === `test:${rec.id}`}
                    onClick={() => void handleTest(rec)}
                  >
                    {busyId === `test:${rec.id}` ? 'Testing…' : 'Test Connection'}
                  </button>
                  {rec.status === 'connected' || rec.catalogMeta?.hasVaultSecret ? (
                    <button
                      type="button"
                      className="btn text-[11px] py-0.5 px-2.5"
                      style={{ color: '#fca5a5' }}
                      disabled={busyId === `disc:${rec.id}`}
                      onClick={() => void handleDisconnect(rec)}
                    >
                      Disconnect
                    </button>
                  ) : null}
                </div>

                {selected && (
                  <div
                    className="pt-2.5 mt-2 border-t space-y-2"
                    style={{ borderColor: 'var(--line-soft)' }}
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <input
                        type="text"
                        className="atelier-control font-mono"
                        placeholder="OAuth Client ID (or workspace App ID)"
                        value={clientIdInput}
                        onChange={(e) => setClientIdInput(e.target.value)}
                      />
                      <input
                        type="text"
                        className="atelier-control"
                        placeholder="Account label (optional)"
                        value={accountLabelInput}
                        onChange={(e) => setAccountLabelInput(e.target.value)}
                      />
                    </div>
                    {(rec.id === 'zapier' || officialMcpUrlInput) && (
                      <input
                        type="text"
                        className="atelier-control w-full font-mono"
                        placeholder="Official Hosted MCP URL (HTTPS, user-authorized)"
                        value={officialMcpUrlInput}
                        onChange={(e) => setOfficialMcpUrlInput(e.target.value)}
                      />
                    )}
                    <input
                      type="text"
                      className="atelier-control w-full font-mono"
                      placeholder={`Scopes (current: ${scopes.join(', ') || 'minimal defaults'})`}
                      value={scopesInput}
                      onChange={(e) => setScopesInput(e.target.value)}
                    />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {rec.catalogMeta?.supportsPat !== false && (
                        <input
                          type="password"
                          className="atelier-control"
                          placeholder="Token / PAT (stored directly in OS Vault)"
                          value={patInput}
                          onChange={(e) => setPatInput(e.target.value)}
                        />
                      )}
                      {rec.authKind.startsWith('oauth') && (
                        <input
                          type="password"
                          className="atelier-control"
                          placeholder="Optional OAuth Client Secret (OS Vault)"
                          value={clientSecretInput}
                          onChange={(e) => setClientSecretInput(e.target.value)}
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-primary text-xs py-1 px-3"
                        disabled={busyId === `cfg:${rec.id}`}
                        onClick={() => void handleSaveConfig(rec)}
                      >
                        Save Configuration
                      </button>
                      {rec.authKind === 'oauth2_pkce' && (
                        <button
                          type="button"
                          className="btn btn-accent text-xs py-1 px-3"
                          disabled={busyId === `oauth:${rec.id}`}
                          onClick={() => void handleStartPkce(rec)}
                        >
                          {pollingId === rec.id ? 'Waiting on OAuth Callback…' : 'Start OAuth 2.0 PKCE'}
                        </button>
                      )}
                      {pollingId === rec.id && (
                        <button type="button" className="btn text-xs py-1 px-2" onClick={stopPolling}>
                          Stop Polling
                        </button>
                      )}
                    </div>

                    {rec.authKind === 'oauth2_pkce' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          className="atelier-control flex-1 min-w-[140px] font-mono"
                          placeholder="Manual fallback: paste OAuth code"
                          value={oauthCode}
                          onChange={(e) => setOauthCode(e.target.value)}
                        />
                        <input
                          type="text"
                          className="atelier-control w-40 font-mono"
                          placeholder="State"
                          value={oauthState}
                          onChange={(e) => setOauthState(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn text-xs py-1 px-2.5"
                          disabled={!oauthCode.trim() || !oauthState.trim() || busyId === `oauth_done:${rec.id}`}
                          onClick={() => void handleCompleteManualOAuth(rec)}
                        >
                          Complete OAuth
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
