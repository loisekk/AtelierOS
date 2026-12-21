import { useCallback, useEffect, useState } from 'react';
import type { FC } from 'react';
import {
  formatIpcError,
  listCapabilityPermissions,
  upsertCapabilityGrant,
  type AgentCapabilityPermissionsSnapshot,
  type RuntimeAgentRecord,
} from '../../../platform/orchestration';

interface AgentPermissionsSectionProps {
  desktop: boolean;
  runtimeAgents: RuntimeAgentRecord[];
  selectedAgentId?: string | null;
  onNotify?: (msg: string) => void;
}

function parseJsonList(raw: string): string[] {
  try {
    const val: unknown = JSON.parse(raw || '[]');
    return Array.isArray(val) ? val.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

export const AgentPermissionsSection: FC<AgentPermissionsSectionProps> = ({
  desktop,
  runtimeAgents,
  selectedAgentId: propSelectedAgentId,
  onNotify,
}) => {
  const [manualAgentId, setManualAgentId] = useState('');
  const selectedAgentId = manualAgentId || propSelectedAgentId || 'agent-ceo-root';
  const setSelectedAgentId = setManualAgentId;
  const [snapshot, setSnapshot] = useState<AgentCapabilityPermissionsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [grantCapId, setGrantCapId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadPermissions = useCallback(async () => {
    if (!desktop) {
      setSnapshot(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await listCapabilityPermissions(selectedAgentId);
      setSnapshot(res);
    } catch (err) {
      setError(formatIpcError(err, 'Failed loading capability permissions.'));
    } finally {
      setLoading(false);
    }
  }, [desktop, selectedAgentId]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void listCapabilityPermissions(selectedAgentId)
      .then((res) => {
        if (!cancelled) setSnapshot(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatIpcError(err, 'Failed loading capability permissions.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, selectedAgentId]);

  const handleCreateGrant = async () => {
    if (!grantCapId.trim()) return;
    setError(null);
    try {
      const id = `grant_${selectedAgentId}_${Date.now()}`;
      await upsertCapabilityGrant({
        id,
        agentId: selectedAgentId,
        capabilityId: grantCapId.trim(),
        scopePattern: '*',
        riskCeiling: 'external_write',
        grantedBy: 'operator_ui',
        reason: 'Operator granted via Capabilities Center',
        expiresAt: null,
        revokedAt: null,
        createdAt: new Date().toISOString(),
      });
      setGrantCapId('');
      await loadPermissions();
      onNotify?.(`Granted ${grantCapId.trim()} to ${selectedAgentId}.`);
    } catch (err) {
      setError(formatIpcError(err, 'Failed creating capability grant.'));
    }
  };

  const allowedCaps = snapshot ? parseJsonList(snapshot.profile.allowedCapabilitiesJson) : [];
  const deniedCaps = snapshot ? parseJsonList(snapshot.profile.deniedCapabilitiesJson) : [];
  const allowedMcp = snapshot ? parseJsonList(snapshot.profile.allowedMcpServersJson) : [];

  return (
    <div className="glass-card p-3 space-y-2.5 text-xs" data-testid="agent-permissions-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
          Default-Deny Agent Capability Permissions &amp; Grants
        </h3>
        <div className="flex items-center gap-2">
          <select
            className="atelier-control font-mono text-[11px]"
            value={selectedAgentId}
            onChange={(e) => setSelectedAgentId(e.target.value)}
          >
            <option value="agent-ceo-root">agent-ceo-root (CEO)</option>
            {runtimeAgents
              .filter((a) => a.id !== 'agent-ceo-root')
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName} ({a.id})
                </option>
              ))}
          </select>
          <button
            type="button"
            className="btn text-[11px] py-0.5 px-2"
            disabled={!desktop || loading}
            onClick={() => void loadPermissions()}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className="text-[11px]" style={{ color: '#fca5a5' }}>
          {error}
        </div>
      )}

      {!desktop ? (
        <div style={{ color: 'var(--charcoal-3)' }}>
          Per-agent capability profiles, grants, and intersection enforcement inspect inside the desktop runtime.
        </div>
      ) : snapshot ? (
        <div className="space-y-2">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
            <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
              <div className="font-semibold">Approval Level</div>
              <div className="font-mono mt-0.5">{snapshot.profile.defaultApprovalLevel}</div>
            </div>
            <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
              <div className="font-semibold">Allowed Capabilities ({allowedCaps.length})</div>
              <div className="font-mono text-[10px] mt-0.5 break-all" style={{ color: 'var(--charcoal-3)' }}>
                {allowedCaps.join(', ') || 'None (default-deny)'}
              </div>
            </div>
            <div className="rounded p-2 border" style={{ borderColor: 'var(--line-soft)' }}>
              <div className="font-semibold">Allowed MCP / Denied</div>
              <div className="font-mono text-[10px] mt-0.5 break-all" style={{ color: 'var(--charcoal-3)' }}>
                MCP: {allowedMcp.join(', ') || 'None'} · Denied: {deniedCaps.join(', ') || 'None'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              className="atelier-control flex-1 min-w-[200px] font-mono text-[11px]"
              value={grantCapId}
              onChange={(e) => setGrantCapId(e.target.value)}
            >
              <option value="">Select registered capability to grant…</option>
              {snapshot.capabilities.map((cap) => (
                <option key={cap.id} value={cap.id}>
                  {cap.id} ({cap.riskClass} · {cap.approvalPolicy})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-primary text-[11px] py-1 px-2.5"
              disabled={!grantCapId}
              onClick={() => void handleCreateGrant()}
            >
              Grant Capability
            </button>
          </div>

          {snapshot.grants.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal-2)' }}>
                Active Grants ({snapshot.grants.length})
              </div>
              {snapshot.grants.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center justify-between gap-2 rounded p-1.5 border text-[10.5px] font-mono"
                  style={{ borderColor: 'var(--line-soft)' }}
                >
                  <span>{g.capabilityId} ({g.scopePattern})</span>
                  <span style={{ color: g.revokedAt ? '#fca5a5' : '#86efac' }}>
                    {g.revokedAt ? 'revoked' : g.riskCeiling}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
