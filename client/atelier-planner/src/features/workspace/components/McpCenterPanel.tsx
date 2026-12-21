import { useCallback, useEffect, useState } from 'react';
import type { FC } from 'react';
import {
  deleteMcpEnvSecret,
  deleteMcpServerRuntime,
  discoverMcpServerTools,
  exportMcpConfigJson,
  formatIpcError,
  healthCheckMcpServer,
  disconnectMcpServer,
  importMcpConfigJson,
  listMcpServersRuntime,
  setMcpBearerSecret,
  setMcpEnvSecret,
  setMcpServerEnabledRuntime,
  upsertMcpServerRuntime,
  type McpPublicServerRecord,
  type McpToolRecord,
} from '../../../platform/orchestration';

interface McpCenterPanelProps {
  workspaceRoot: string;
  onWorkspaceRootChange: (next: string) => void;
  desktop: boolean;
  scanLoading: boolean;
  scanError: string | null;
  legacyMcpCount: number;
  onScanWorkspace: () => void;
  onNotify?: (msg: string) => void;
}

export const McpCenterPanel: FC<McpCenterPanelProps> = ({
  workspaceRoot,
  onWorkspaceRootChange,
  desktop,
  scanLoading,
  scanError,
  legacyMcpCount,
  onScanWorkspace,
  onNotify,
}) => {
  const [servers, setServers] = useState<McpPublicServerRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedToolsId, setExpandedToolsId] = useState<string | null>(null);

  // Add/Configure form
  const [showAddForm, setShowAddForm] = useState(false);
  const [serverId, setServerId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [scope, setScope] = useState<'project' | 'personal'>('project');
  const [transport, setTransport] = useState<'stdio_supervised' | 'streamable_http'>('stdio_supervised');
  const [endpointOrTarget, setEndpointOrTarget] = useState('');
  const [argsText, setArgsText] = useState('');
  const [envKeysText, setEnvKeysText] = useState('');
  const [allowedToolsText, setAllowedToolsText] = useState('');
  const [timeoutMs, setTimeoutMs] = useState('15000');
  const [enabled, setEnabled] = useState(true);
  const [trusted, setTrusted] = useState(true);

  // Vault secret binder (value cleared immediately after storing in Rust Vault)
  const [secretServerId, setSecretServerId] = useState<string | null>(null);
  const [secretKind, setSecretKind] = useState<'env' | 'bearer'>('env');
  const [secretEnvKey, setSecretEnvKey] = useState('');
  const [secretValue, setSecretValue] = useState('');

  // Import/Export config modal-less drawer
  const [showConfigIo, setShowConfigIo] = useState(false);
  const [configScope, setConfigScope] = useState<'project' | 'personal'>('project');
  const [configJsonText, setConfigJsonText] = useState('');

  const loadServers = useCallback(async (preserveError = false) => {
    if (!desktop) {
      setServers([]);
      return;
    }
    setLoading(true);
    if (!preserveError) setError(null);
    try {
      const rows = await listMcpServersRuntime(workspaceRoot || '.');
      setServers(rows);
    } catch (err) {
      setError(formatIpcError(err, 'Failed loading MCP runtime servers.'));
    } finally {
      setLoading(false);
    }
  }, [desktop, workspaceRoot]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void listMcpServersRuntime(workspaceRoot || '.')
      .then((rows) => {
        if (!cancelled) setServers(rows);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatIpcError(err, 'Failed loading MCP runtime servers.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, workspaceRoot]);

  const handleSaveServer = async () => {
    if (!endpointOrTarget.trim() || !displayName.trim()) {
      setError('Display name and command/URL target are required.');
      return;
    }
    setBusyId('save_new');
    setError(null);
    try {
      const args = argsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const envRefs: Record<string, string> = {};
      for (const k of envKeysText.split(',').map((v) => v.trim()).filter(Boolean)) {
        envRefs[k] = '';
      }
      const allowedTools = allowedToolsText
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      const parsedTimeout = Math.max(1000, Number.parseInt(timeoutMs, 10) || 15000);
      const srv = await upsertMcpServerRuntime({
        serverId: serverId.trim() || undefined,
        workspaceRoot: workspaceRoot || '.',
        displayName: displayName.trim(),
        scope,
        transport,
        endpointOrTarget: endpointOrTarget.trim(),
        args,
        envRefs,
        allowedTools,
        settings: { timeoutMs: parsedTimeout },
        enabled,
        trusted,
      });
      setShowAddForm(false);
      setServerId('');
      setDisplayName('');
      setEndpointOrTarget('');
      setArgsText('');
      setEnvKeysText('');
      setAllowedToolsText('');
      await loadServers();
      onNotify?.(`Saved MCP server "${srv.displayName}" (${srv.id}).`);
    } catch (err) {
      setError(formatIpcError(err, 'Failed saving MCP server.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscover = async (srvId: string) => {
    setBusyId(`disc:${srvId}`);
    setError(null);
    try {
      const res = await discoverMcpServerTools(srvId, workspaceRoot || '.');
      await loadServers();
      setExpandedToolsId(srvId);
      onNotify?.(`Discovered ${res.tools.length} tool(s) from MCP server ${srvId}.`);
    } catch (err) {
      setError(formatIpcError(err, `Discovery failed for ${srvId}.`));
      await loadServers(true);
    } finally {
      setBusyId(null);
    }
  };

  const handleHealth = async (srvId: string) => {
    setBusyId(`health:${srvId}`);
    setError(null);
    try {
      const res = await healthCheckMcpServer(srvId, workspaceRoot || '.');
      await loadServers();
      onNotify?.(
        res.ok
          ? `MCP server ${srvId} healthy (${res.latencyMs ?? 0}ms).`
          : `MCP server ${srvId} check failed: ${res.error ?? 'error'}`,
      );
    } catch (err) {
      setError(formatIpcError(err, `Health check failed for ${srvId}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (srv: McpPublicServerRecord) => {
    setBusyId(`en:${srv.id}`);
    setError(null);
    try {
      await setMcpServerEnabledRuntime(srv.id, !srv.enabled);
      await loadServers();
      onNotify?.(`${srv.displayName} ${!srv.enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setError(formatIpcError(err, 'Failed updating server state.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (srvId: string) => {
    setBusyId(`dc:${srvId}`);
    setError(null);
    try {
      await disconnectMcpServer(srvId);
      await loadServers();
      onNotify?.(`Disconnected MCP server ${srvId}.`);
    } catch (err) {
      setError(formatIpcError(err, `Disconnect failed for ${srvId}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (srv: McpPublicServerRecord) => {
    setBusyId(`del:${srv.id}`);
    setError(null);
    try {
      await deleteMcpServerRuntime(srv.id);
      await loadServers();
      onNotify?.(`Deleted MCP server ${srv.displayName}.`);
    } catch (err) {
      setError(formatIpcError(err, `Failed deleting ${srv.id}.`));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveVaultSecret = async () => {
    if (!secretServerId || !secretValue.trim()) return;
    setBusyId(`vault:${secretServerId}`);
    setError(null);
    try {
      if (secretKind === 'bearer') {
        await setMcpBearerSecret(secretServerId, secretValue);
      } else {
        const cleanKey = secretEnvKey.trim();
        if (!cleanKey) {
          setError('Environment variable name is required for Vault env secrets.');
          setBusyId(null);
          return;
        }
        await setMcpEnvSecret(secretServerId, cleanKey, secretValue);
      }
      setSecretValue('');
      setSecretServerId(null);
      await loadServers();
      onNotify?.(`Stored MCP credential in OS Credential Vault.`);
    } catch (err) {
      setError(formatIpcError(err, 'Failed saving secret to OS Vault.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteEnvSecret = async (srvId: string, envKey: string) => {
    setBusyId(`vaultdel:${srvId}:${envKey}`);
    setError(null);
    try {
      await deleteMcpEnvSecret(srvId, envKey);
      await loadServers();
      onNotify?.(`Removed ${envKey} secret from OS Vault.`);
    } catch (err) {
      setError(formatIpcError(err, 'Failed removing Vault env secret.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleExportConfig = async () => {
    setBusyId('export');
    setError(null);
    try {
      const res = await exportMcpConfigJson(configScope);
      setConfigJsonText(res.configJson ?? JSON.stringify(res, null, 2));
      onNotify?.('Exported secret-free MCP configuration JSON.');
    } catch (err) {
      setError(formatIpcError(err, 'Failed exporting MCP config.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleImportConfig = async () => {
    if (!configJsonText.trim()) return;
    setBusyId('import');
    setError(null);
    try {
      const res = await importMcpConfigJson({
        configJson: configJsonText,
        scope: configScope,
        workspaceRoot: workspaceRoot || '.',
      });
      await loadServers();
      onNotify?.(`Imported ${res.importedCount ?? res.imported?.length ?? 0} MCP server(s).`);
    } catch (err) {
      setError(formatIpcError(err, 'MCP config import failed.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3" data-testid="capabilities-mcp-panel">
      <div className="glass-card p-3 flex flex-wrap items-center gap-2">
        <input
          type="text"
          className="atelier-control flex-1 min-w-[200px] font-mono text-xs"
          value={workspaceRoot}
          onChange={(e) => onWorkspaceRootChange(e.target.value)}
          placeholder="Workspace root path"
        />
        <button
          type="button"
          className="btn text-xs py-1 px-2.5"
          disabled={!desktop || scanLoading}
          onClick={onScanWorkspace}
        >
          {scanLoading ? 'Scanning…' : 'Scan .mcp.json'}
        </button>
        <button
          type="button"
          data-testid="mcp-refresh-btn"
          className="btn text-xs py-1 px-2.5"
          disabled={!desktop || loading}
          onClick={() => void loadServers()}
        >
          {loading ? 'Loading…' : 'Refresh Runtime'}
        </button>
        <button
          type="button"
          data-testid="mcp-add-toggle-btn"
          className="btn btn-primary text-xs py-1 px-2.5"
          disabled={!desktop}
          onClick={() => setShowAddForm((prev) => !prev)}
        >
          {showAddForm ? 'Close Form' : '+ Add MCP Server'}
        </button>
        <button
          type="button"
          data-testid="mcp-config-io-btn"
          className="btn text-xs py-1 px-2.5"
          disabled={!desktop}
          onClick={() => setShowConfigIo((prev) => !prev)}
        >
          Import / Export JSON
        </button>
      </div>

      {(error || scanError) && (
        <div
          className="glass-card p-3 text-xs"
          data-testid="mcp-error-banner"
          style={{ borderColor: 'rgba(239,68,68,0.45)', color: '#fca5a5' }}
        >
          {error ?? scanError}
        </div>
      )}

      {showAddForm && (
        <div className="glass-card p-3 space-y-2.5 text-xs" data-testid="mcp-add-form">
          <div className="font-bold">Register MCP Server (`stdio_supervised` or `streamable_http`)</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="text"
              className="atelier-control"
              placeholder="Server ID (optional slug)"
              value={serverId}
              onChange={(e) => setServerId(e.target.value)}
            />
            <input
              type="text"
              className="atelier-control"
              placeholder="Display Name *"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <div className="flex gap-2">
              <select
                className="atelier-control flex-1"
                value={transport}
                onChange={(e) =>
                  setTransport(e.target.value as 'stdio_supervised' | 'streamable_http')
                }
              >
                <option value="stdio_supervised">stdio_supervised (Rust bridge)</option>
                <option value="streamable_http">streamable_http (Remote HTTPS)</option>
              </select>
              <select
                className="atelier-control"
                value={scope}
                onChange={(e) => setScope(e.target.value as 'project' | 'personal')}
              >
                <option value="project">project</option>
                <option value="personal">personal</option>
              </select>
            </div>
          </div>
          <input
            type="text"
            className="atelier-control w-full font-mono"
            placeholder={
              transport === 'stdio_supervised'
                ? 'Executable (e.g. npx, python, uvx) — no shell strings'
                : 'HTTPS Endpoint URL (e.g. https://mcp.example.com/mcp)'
            }
            value={endpointOrTarget}
            onChange={(e) => setEndpointOrTarget(e.target.value)}
          />
          {transport === 'stdio_supervised' && (
            <textarea
              className="atelier-control w-full font-mono text-[11px]"
              rows={2}
              placeholder="Arguments (one per line, stored as JSON array — never interpolated in a shell)"
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
            />
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="text"
              className="atelier-control font-mono"
              placeholder="Env Var Refs (comma-separated keys)"
              value={envKeysText}
              onChange={(e) => setEnvKeysText(e.target.value)}
            />
            <input
              type="text"
              className="atelier-control font-mono"
              placeholder="Allowed Tools filter (comma-separated, empty = all)"
              value={allowedToolsText}
              onChange={(e) => setAllowedToolsText(e.target.value)}
            />
            <input
              type="number"
              className="atelier-control"
              placeholder="Timeout ms"
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                Enabled
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={trusted}
                  onChange={(e) => setTrusted(e.target.checked)}
                />
                Mark Trusted for Tool Discovery
              </label>
            </div>
            <button
              type="button"
              className="btn btn-accent text-xs py-1 px-3"
              disabled={busyId === 'save_new'}
              onClick={() => void handleSaveServer()}
            >
              {busyId === 'save_new' ? 'Saving…' : 'Save MCP Server'}
            </button>
          </div>
        </div>
      )}

      {showConfigIo && (
        <div className="glass-card p-3 space-y-2 text-xs" data-testid="mcp-config-io-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">Versioned MCP Config JSON (`configVersion: 1`, secret-free)</span>
            <div className="flex items-center gap-2">
              <select
                className="atelier-control"
                value={configScope}
                onChange={(e) => setConfigScope(e.target.value as 'project' | 'personal')}
              >
                <option value="project">project</option>
                <option value="personal">personal</option>
              </select>
              <button
                type="button"
                className="btn text-xs py-1 px-2.5"
                disabled={busyId === 'export'}
                onClick={() => void handleExportConfig()}
              >
                Export JSON
              </button>
              <button
                type="button"
                className="btn btn-primary text-xs py-1 px-2.5"
                disabled={busyId === 'import' || !configJsonText.trim()}
                onClick={() => void handleImportConfig()}
              >
                Import JSON
              </button>
            </div>
          </div>
          <textarea
            className="atelier-control w-full font-mono text-[11px]"
            rows={5}
            placeholder='{"configVersion": 1, "mcpServers": {...}} — plaintext secrets rejected'
            value={configJsonText}
            onChange={(e) => setConfigJsonText(e.target.value)}
          />
        </div>
      )}

      {secretServerId && (
        <div className="glass-card p-3 space-y-2 text-xs" style={{ borderColor: 'rgba(212,98,43,0.4)' }}>
          <div className="flex items-center justify-between">
            <span className="font-bold">Store Credential in Windows Vault for `{secretServerId}`</span>
            <button type="button" className="btn text-[11px] py-0.5 px-2" onClick={() => setSecretServerId(null)}>
              Cancel
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="atelier-control"
              value={secretKind}
              onChange={(e) => setSecretKind(e.target.value as 'env' | 'bearer')}
            >
              <option value="env">Child Process Env Var</option>
              <option value="bearer">HTTP Bearer Token</option>
            </select>
            {secretKind === 'env' && (
              <input
                type="text"
                className="atelier-control font-mono"
                placeholder="ENV_VAR_NAME"
                value={secretEnvKey}
                onChange={(e) => setSecretEnvKey(e.target.value)}
              />
            )}
            <input
              type="password"
              className="atelier-control flex-1 min-w-[180px]"
              placeholder="Secret value (never returned to UI)"
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary text-xs py-1 px-3"
              disabled={!secretValue.trim() || busyId?.startsWith('vault:')}
              onClick={() => void handleSaveVaultSecret()}
            >
              Save to Vault
            </button>
          </div>
        </div>
      )}

      <div className="glass-card p-3 space-y-2.5 text-xs">
        <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
          Local `stdio_supervised` servers spawn exclusively via Rust OS supervision using JSON argument arrays and Vault-injected environment variables (never shell commands). Legacy `.mcp.json` scan entries found: {legacyMcpCount}.
        </div>
        {!desktop ? (
          <div className="py-2" style={{ color: 'var(--charcoal-3)' }}>
            MCP process supervision and discovery require the native AtelierOS desktop runtime. Zero simulated servers shown.
          </div>
        ) : servers.length === 0 ? (
          <div className="py-2" data-testid="mcp-empty-state" style={{ color: 'var(--charcoal-3)' }}>
            No Phase 8 MCP servers registered yet. Add one above or import a secret-free MCP JSON config.
          </div>
        ) : (
          <div className="space-y-2">
            {servers.map((srv) => {
              const tools: McpToolRecord[] = Array.isArray(srv.tools) ? srv.tools : [];
              const envRefEntries = Object.entries(srv.envRefs ?? {});
              const isExpanded = expandedToolsId === srv.id;
              return (
                <div
                  key={srv.id}
                  data-testid={`mcp-server-card-${srv.id}`}
                  className="rounded p-3 border space-y-2"
                  style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.025)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold">{srv.displayName}</span>{' '}
                      <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                        ({srv.id})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--line-soft)' }}>
                        {srv.scope ?? 'project'} · {srv.transport}
                      </span>
                      <span
                        className="px-2 py-0.5 rounded border"
                        style={{
                          borderColor: 'var(--line-soft)',
                          color: srv.connectionState === 'connected' ? '#86efac' : srv.lastError ? '#fca5a5' : 'var(--charcoal-2)',
                        }}
                      >
                        {srv.connectionState}
                        {srv.activePid ? ` · PID ${srv.activePid}` : ''}
                      </span>
                      <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--line-soft)' }}>
                        {srv.toolCount ?? tools.length} tools
                      </span>
                    </div>
                  </div>

                  <div className="font-mono text-[11px] truncate" style={{ color: 'var(--charcoal-2)' }}>
                    Target: {srv.endpointOrTarget}
                    {Array.isArray(srv.args) && srv.args.length > 0 ? ` ${srv.args.join(' ')}` : ''}
                  </div>

                  {envRefEntries.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span style={{ color: 'var(--charcoal-3)' }}>Vault Env Refs:</span>
                      {envRefEntries.map(([k, ref]) => (
                        <span
                          key={k}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono"
                          style={{ borderColor: 'var(--line-soft)', color: ref ? '#86efac' : 'var(--charcoal-3)' }}
                        >
                          {k}{ref ? ' (set)' : ' (unset)'}
                          {ref && (
                            <button
                              type="button"
                              title={`Remove ${k} from Vault`}
                              onClick={() => void handleDeleteEnvSecret(srv.id, k)}
                              className="text-[10px] hover:text-red-300"
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}

                  {srv.lastError && (
                    <div className="text-[11px]" style={{ color: '#fca5a5' }}>
                      Last error: {srv.lastError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      className="btn text-[11px] py-0.5 px-2"
                      disabled={busyId === `en:${srv.id}`}
                      onClick={() => void handleToggleEnabled(srv)}
                    >
                      {srv.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary text-[11px] py-0.5 px-2"
                      disabled={!srv.enabled || busyId === `disc:${srv.id}`}
                      onClick={() => void handleDiscover(srv.id)}
                    >
                      {busyId === `disc:${srv.id}` ? 'Discovering…' : 'Test & Discover Tools'}
                    </button>
                    <button
                      type="button"
                      className="btn text-[11px] py-0.5 px-2"
                      disabled={!srv.enabled || busyId === `health:${srv.id}`}
                      onClick={() => void handleHealth(srv.id)}
                    >
                      Health
                    </button>
                    <button
                      type="button"
                      className="btn text-[11px] py-0.5 px-2"
                      disabled={busyId === `dc:${srv.id}`}
                      onClick={() => void handleDisconnect(srv.id)}
                    >
                      Disconnect
                    </button>
                    <button
                      type="button"
                      className="btn text-[11px] py-0.5 px-2"
                      onClick={() => {
                        setSecretServerId(srv.id);
                        setSecretKind(srv.transport === 'streamable_http' ? 'bearer' : 'env');
                        setSecretEnvKey(envRefEntries[0]?.[0] ?? '');
                      }}
                    >
                      Set Secret
                    </button>
                    <button
                      type="button"
                      className="btn text-[11px] py-0.5 px-2"
                      onClick={() => setExpandedToolsId(isExpanded ? null : srv.id)}
                    >
                      {isExpanded ? 'Hide Tools' : `Tools (${tools.length})`}
                    </button>
                    <button
                      type="button"
                      className="btn text-[11px] py-0.5 px-2"
                      style={{ color: '#fca5a5' }}
                      disabled={busyId === `del:${srv.id}`}
                      onClick={() => void handleDelete(srv)}
                    >
                      Delete
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="pt-2 border-t space-y-1" style={{ borderColor: 'var(--line-soft)' }}>
                      {tools.length === 0 ? (
                        <div className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                          No discovered tools stored yet. Enable and click &ldquo;Test &amp; Discover Tools&rdquo;.
                        </div>
                      ) : (
                        tools.map((t, idx) => (
                          <div
                            key={`${srv.id}:tool:${String(t.id ?? t.capabilityId ?? idx)}`}
                            className="rounded p-2 border text-[11px]"
                            style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.2)' }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold">{String(t.id ?? t.capabilityId ?? '')}</span>
                              <span style={{ color: 'var(--charcoal-3)' }}>
                                {String(t.riskClass ?? 'external_write')} · {String(t.approvalPolicy ?? 'grant_or_approve')}
                              </span>
                            </div>
                            {Boolean(t.description) && (
                              <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--charcoal-2)' }}>
                                {String(t.description)}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
