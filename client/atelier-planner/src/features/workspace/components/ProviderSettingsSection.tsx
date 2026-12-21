import React, { useMemo, useState } from 'react';
import {
  type ConnectionTestResult,
  type ModelCapabilities,
  type ModelEntry,
  PROVIDER_CATALOG,
  PROVIDER_ORDER,
  type ProviderType,
  type ProviderWithVaultView,
  type SidecarStatus,
  deleteProviderConfig,
  deleteProviderSecret,
  deriveProviderUiStatus,
  discoverProviderModels,
  ensureSidecarRunning,
  getProviderDescriptor,
  getProviderSecretStatus,
  mergeManualModelEntry,
  parseBudgetPolicyJson,
  parseModelCatalogueJson,
  parseRoutingPolicyJson,
  removeManualModelEntry,
  setProviderSecret,
  stopSidecar,
  testProviderConnection,
  upsertProviderConfig,
  validateEndpointPolicyPreview,
} from '../../../platform/providerGateway';
import { isTauriDesktop } from '../../../platform/desktopBridge';

interface ProviderSettingsSectionProps {
  providers: ProviderWithVaultView[];
  loading: boolean;
  loadError: string | null;
  sidecarStatus: SidecarStatus;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

interface EditorDraft {
  isNew: boolean;
  id: string;
  providerType: ProviderType;
  displayName: string;
  endpointUrl: string;
  allowPrivateLan: boolean;
  enabled: boolean;
  defaultModel: string;
  models: ModelEntry[];
  fallbackProviderIds: string[];
  maxRetries: number;
  maxTokensPerRequest: string;
  hasSecret: boolean;
  maskedHint: string | null;
  secretRef: string | null;
  healthState: string;
  lastCheckedAt: string | null;
}

function makeNewProviderId(providerType: ProviderType): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${providerType}-${Date.now().toString(36)}-${rand}`;
}

function createEmptyDraft(providerType: ProviderType = 'openai'): EditorDraft {
  const desc = PROVIDER_CATALOG[providerType];
  return {
    isNew: true,
    id: makeNewProviderId(providerType),
    providerType,
    displayName: desc.displayName,
    endpointUrl: desc.defaultEndpoint,
    allowPrivateLan: false,
    enabled: true,
    defaultModel: '',
    models: [],
    fallbackProviderIds: [],
    maxRetries: 2,
    maxTokensPerRequest: '',
    hasSecret: false,
    maskedHint: null,
    secretRef: null,
    healthState: 'untested',
    lastCheckedAt: null,
  };
}

function draftFromProvider(p: ProviderWithVaultView): EditorDraft {
  const pType = (p.providerType in PROVIDER_CATALOG ? p.providerType : 'openai_compat') as ProviderType;
  const desc = PROVIDER_CATALOG[pType];
  const routing = parseRoutingPolicyJson(p.routingPolicy);
  const budget = parseBudgetPolicyJson(p.budgetPolicy);
  return {
    isNew: false,
    id: p.id,
    providerType: pType,
    displayName: p.displayName,
    endpointUrl: p.endpointUrl ?? desc.defaultEndpoint,
    allowPrivateLan: routing.allow_private_lan,
    enabled: p.enabled,
    defaultModel: p.defaultModel ?? '',
    models: parseModelCatalogueJson(p.modelCatalogue),
    fallbackProviderIds: routing.fallback_provider_ids,
    maxRetries: routing.max_retries,
    maxTokensPerRequest:
      budget.max_tokens_per_request !== null ? String(budget.max_tokens_per_request) : '',
    hasSecret: p.hasSecret,
    maskedHint: p.maskedHint,
    secretRef: p.secretRef,
    healthState: p.healthState,
    lastCheckedAt: p.lastCheckedAt,
  };
}

function toneBadgeStyle(tone: 'muted' | 'warn' | 'accent' | 'success' | 'danger'): React.CSSProperties {
  if (tone === 'success') {
    return {
      background: 'rgba(34, 197, 94, 0.14)',
      borderColor: 'rgba(34, 197, 94, 0.38)',
      color: '#86efac',
    };
  }
  if (tone === 'danger') {
    return {
      background: 'rgba(220, 38, 38, 0.14)',
      borderColor: 'rgba(220, 38, 38, 0.42)',
      color: '#fca5a5',
    };
  }
  if (tone === 'warn') {
    return {
      background: 'rgba(245, 158, 11, 0.14)',
      borderColor: 'rgba(245, 158, 11, 0.4)',
      color: '#fed7aa',
    };
  }
  if (tone === 'accent') {
    return {
      background: 'rgba(168, 85, 247, 0.16)',
      borderColor: 'rgba(168, 85, 247, 0.42)',
      color: '#e9d5ff',
    };
  }
  return {
    background: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'var(--line)',
    color: 'var(--charcoal-3)',
  };
}

function renderCapabilityChips(caps: ModelCapabilities) {
  const entries: Array<{ label: string; value: boolean | null }> = [
    { label: 'Stream', value: caps.streaming },
    { label: 'Tools', value: caps.tool_calling },
    { label: 'Vision', value: caps.vision },
    { label: 'JSON', value: caps.structured_output },
  ];
  const visible = entries.filter((e) => e.value !== null);
  return (
    <div className="flex flex-wrap items-center gap-1 mt-1">
      {visible.map((e) => (
        <span
          key={e.label}
          className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
          style={
            e.value
              ? {
                  background: 'rgba(34, 197, 94, 0.1)',
                  borderColor: 'rgba(34, 197, 94, 0.3)',
                  color: '#86efac',
                }
              : {
                  background: 'rgba(220, 38, 38, 0.1)',
                  borderColor: 'rgba(220, 38, 38, 0.3)',
                  color: '#fca5a5',
                }
          }
        >
          {e.label}: {e.value ? 'Yes' : 'Unsupported'}
        </span>
      ))}
      {caps.context_window !== null && (
        <span
          className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
          style={{
            background: 'rgba(255, 255, 255, 0.05)',
            borderColor: 'var(--line)',
            color: 'var(--charcoal-2)',
          }}
        >
          ctx {caps.context_window.toLocaleString()}
        </span>
      )}
      {visible.length === 0 && caps.context_window === null && (
        <span className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
          Capabilities not reported yet
        </span>
      )}
    </div>
  );
}

export const ProviderSettingsSection: React.FC<ProviderSettingsSectionProps> = ({
  providers,
  loading,
  loadError,
  sidecarStatus,
  onRefresh,
  onNotify,
}) => {
  const desktopRuntime = isTauriDesktop();
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [secretInput, setSecretInput] = useState('');
  const [manualModelInput, setManualModelInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [sidecarBusy, setSidecarBusy] = useState(false);
  const [connectingIds, setConnectingIds] = useState<Record<string, boolean>>({});
  const [discoveringIds, setDiscoveringIds] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({});
  const [discoveryErrors, setDiscoveryErrors] = useState<Record<string, string | null>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const selectedProviderModelCaps = useMemo(() => {
    if (!draft) return null;
    const match = draft.models.find((m) => m.id === draft.defaultModel) ?? draft.models[0];
    return match?.capabilities ?? null;
  }, [draft]);

  const sidecarTone: 'muted' | 'warn' | 'accent' | 'success' | 'danger' =
    sidecarStatus.state === 'ready'
      ? 'success'
      : sidecarStatus.state === 'starting'
        ? 'accent'
        : sidecarStatus.state === 'degraded'
          ? 'warn'
          : sidecarStatus.state === 'error'
            ? 'danger'
            : 'muted';

  const openNewDraft = () => {
    setSecretInput('');
    setManualModelInput('');
    setFormError(null);
    setDraft(createEmptyDraft('openai'));
  };

  const openEditDraft = (p: ProviderWithVaultView) => {
    setSecretInput('');
    setManualModelInput('');
    setFormError(null);
    setDraft(draftFromProvider(p));
  };

  const handleToggleSidecar = async () => {
    if (!desktopRuntime) return;
    setSidecarBusy(true);
    try {
      if (sidecarStatus.state === 'ready' || sidecarStatus.state === 'starting') {
        await stopSidecar();
        onNotify('Python Core Engine sidecar stopped');
      } else {
        await ensureSidecarRunning();
        onNotify('Python Core Engine sidecar started & authenticated');
      }
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err));
    } finally {
      setSidecarBusy(false);
    }
  };

  const persistDraftConfig = async (d: EditorDraft): Promise<ProviderWithVaultView | null> => {
    const endpointCheck = validateEndpointPolicyPreview(d.endpointUrl, d.allowPrivateLan);
    if (!endpointCheck.ok) {
      setFormError(endpointCheck.reason);
      return null;
    }

    const trimmedName = d.displayName.trim() || PROVIDER_CATALOG[d.providerType].displayName;
    const maxTokNum = Number.parseInt(d.maxTokensPerRequest.trim(), 10);
    const budgetPolicy = JSON.stringify({
      max_tokens_per_request: Number.isFinite(maxTokNum) && maxTokNum >= 1 ? maxTokNum : null,
      max_monthly_usd: null,
    });
    const routingPolicy = JSON.stringify({
      fallback_provider_ids: d.fallbackProviderIds.filter((id) => id !== d.id),
      fallback_models: [],
      max_retries: d.maxRetries,
      allow_private_lan: d.allowPrivateLan,
    });

    await upsertProviderConfig({
      id: d.id,
      providerType: d.providerType,
      displayName: trimmedName,
      endpointUrl: d.endpointUrl.trim(),
      secretRef: d.secretRef,
      modelCatalogue: JSON.stringify(d.models),
      defaultModel: d.defaultModel.trim() || null,
      routingPolicy,
      budgetPolicy,
      healthState: d.healthState || 'untested',
      lastCheckedAt: d.lastCheckedAt,
      enabled: d.enabled,
    });

    const trimmedSecret = secretInput.trim();
    let finalHasSecret = d.hasSecret;
    let finalHint = d.maskedHint;
    let finalSecretRef = d.secretRef;
    if (trimmedSecret) {
      const vaultStatus = await setProviderSecret(d.id, trimmedSecret);
      // Clear raw key from React component state immediately after write-only Vault IPC.
      setSecretInput('');
      finalHasSecret = vaultStatus.hasSecret;
      finalHint = vaultStatus.maskedHint;
      finalSecretRef = vaultStatus.secretRef;
    }

    await onRefresh();
    const updatedView: ProviderWithVaultView = {
      id: d.id,
      providerType: d.providerType,
      displayName: trimmedName,
      endpointUrl: d.endpointUrl.trim(),
      secretRef: finalSecretRef,
      modelCatalogue: JSON.stringify(d.models),
      defaultModel: d.defaultModel.trim() || null,
      routingPolicy,
      budgetPolicy,
      healthState: d.healthState || 'untested',
      lastCheckedAt: d.lastCheckedAt,
      enabled: d.enabled,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      hasSecret: finalHasSecret,
      maskedHint: finalHint,
    };
    setDraft(draftFromProvider(updatedView));
    return updatedView;
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    setFormError(null);
    setSaving(true);
    try {
      const saved = await persistDraftConfig(draft);
      if (saved) {
        onNotify(`Saved provider "${saved.displayName}"`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSecretOnly = async () => {
    if (!draft) return;
    const trimmedSecret = secretInput.trim();
    if (!trimmedSecret) {
      setFormError('Enter an API key first to store in OS Credential Vault.');
      return;
    }
    setFormError(null);
    setVaultBusy(true);
    try {
      if (draft.isNew) {
        const saved = await persistDraftConfig(draft);
        if (saved) {
          onNotify(`Provider & credential stored in OS Vault (${saved.maskedHint ?? 'masked'})`);
        }
        return;
      }
      const res = await setProviderSecret(draft.id, trimmedSecret);
      setSecretInput('');
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              hasSecret: res.hasSecret,
              maskedHint: res.maskedHint,
              secretRef: res.secretRef,
            }
          : null,
      );
      await onRefresh();
      onNotify(`Credential stored in OS Vault (${res.maskedHint ?? 'secured'})`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setVaultBusy(false);
    }
  };

  const handleDeleteVaultSecret = async () => {
    if (!draft) return;
    setFormError(null);
    setVaultBusy(true);
    try {
      await deleteProviderSecret(draft.id);
      setSecretInput('');
      setDraft((prev) =>
        prev ? { ...prev, hasSecret: false, maskedHint: null, secretRef: null } : null,
      );
      await onRefresh();
      onNotify('Credential removed from OS Vault');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setVaultBusy(false);
    }
  };

  const handleCheckVaultStatus = async () => {
    if (!draft) return;
    setFormError(null);
    setVaultBusy(true);
    try {
      const res = await getProviderSecretStatus(draft.id);
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              hasSecret: res.hasSecret,
              maskedHint: res.maskedHint,
              secretRef: res.secretRef,
            }
          : null,
      );
      onNotify(
        res.hasSecret
          ? `Vault active (${res.maskedHint ?? 'masked'})`
          : 'No credential present in OS Vault',
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setVaultBusy(false);
    }
  };

  const handleTestProvider = async (providerId: string) => {
    setConnectingIds((prev) => ({ ...prev, [providerId]: true }));
    setDiscoveryErrors((prev) => ({ ...prev, [providerId]: null }));
    try {
      const result = await testProviderConnection(providerId);
      setTestResults((prev) => ({ ...prev, [providerId]: result }));
      await onRefresh();
      if (draft && draft.id === providerId) {
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                healthState: result.status,
                lastCheckedAt: result.checked_at,
                models:
                  result.discovered_models.length > 0 ? result.discovered_models : prev.models,
                defaultModel:
                  prev.defaultModel || result.discovered_models[0]?.id || '',
              }
            : null,
        );
      }
      onNotify(`${result.status}: ${result.message}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDiscoveryErrors((prev) => ({ ...prev, [providerId]: msg }));
      onNotify(`Connection test failed: ${msg}`);
    } finally {
      setConnectingIds((prev) => ({ ...prev, [providerId]: false }));
    }
  };

  const handleDiscoverModels = async (providerId: string) => {
    setDiscoveringIds((prev) => ({ ...prev, [providerId]: true }));
    setDiscoveryErrors((prev) => ({ ...prev, [providerId]: null }));
    try {
      const res = await discoverProviderModels(providerId);
      await onRefresh();
      if (draft && draft.id === providerId) {
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                models: res.models,
                defaultModel: prev.defaultModel || res.models[0]?.id || '',
              }
            : null,
        );
      }
      onNotify(`Discovered ${res.models.length} model(s)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDiscoveryErrors((prev) => ({ ...prev, [providerId]: msg }));
      onNotify(`Model discovery failed: ${msg}`);
    } finally {
      setDiscoveringIds((prev) => ({ ...prev, [providerId]: false }));
    }
  };

  const handleDeleteProvider = async (provider: ProviderWithVaultView) => {
    setFormError(null);
    try {
      await deleteProviderSecret(provider.id).catch(() => undefined);
      await deleteProviderConfig(provider.id);
      if (draft?.id === provider.id) {
        setDraft(null);
        setSecretInput('');
      }
      await onRefresh();
      onNotify(`Removed provider "${provider.displayName}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div data-testid="provider-settings-section" className="space-y-3.5">
      {/* Sidecar Runtime Header & Auth Boundary Note */}
      <div
        className="p-3 rounded-lg border space-y-2"
        style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                Python Core Engine Gateway
              </span>
              <span
                data-testid="sidecar-lifecycle-badge"
                className="text-[9.5px] font-mono uppercase px-2 py-0.5 rounded border"
                style={toneBadgeStyle(sidecarTone)}
              >
                {sidecarStatus.state}
              </span>
            </div>
            <div className="text-[10px] font-mono mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
              {sidecarStatus.state === 'ready' && sidecarStatus.port
                ? `Authenticated loopback ${sidecarStatus.host}:${sidecarStatus.port} (PID ${sidecarStatus.pid ?? 'active'})`
                : sidecarStatus.diagnostic || 'Stopped — starts lazily when gateway actions run'}
            </div>
          </div>

          {desktopRuntime && (
            <button
              type="button"
              data-testid="sidecar-toggle-btn"
              className="btn shrink-0"
              disabled={sidecarBusy}
              onClick={() => void handleToggleSidecar()}
            >
              <i
                className={`fa-solid ${
                  sidecarBusy
                    ? 'fa-circle-notch fa-spin'
                    : sidecarStatus.state === 'ready'
                      ? 'fa-power-off'
                      : 'fa-play'
                } text-[10px]`}
              />
              {sidecarStatus.state === 'ready' ? 'Stop Engine' : 'Start Engine'}
            </button>
          )}
        </div>

        <div
          className="text-[10px] leading-relaxed pt-2 border-t"
          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}
        >
          API Gateway credentials stored in OS Credential Vault apply to AtelierOS-originated gateway
          calls only. Coding CLIs (OpenCode, Gemini CLI, agy) use their own native subscriptions/auth
          unless bridged explicitly.
        </div>
      </div>

      {!desktopRuntime && (
        <div
          data-testid="provider-browser-warning"
          className="p-3 rounded-lg border text-[11px]"
          style={toneBadgeStyle('warn')}
        >
          OS Credential Vault and authenticated Python sidecar actions require the AtelierOS Tauri
          desktop app. Browser preview renders read-only UI structure cleanly without fake keys.
        </div>
      )}

      {loadError && (
        <div
          className="p-2.5 rounded-lg border text-[11px] font-mono"
          style={toneBadgeStyle('danger')}
        >
          {loadError}
        </div>
      )}

      {/* Provider Inventory Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--charcoal-2)' }}>
          Configured Providers ({providers.length})
        </div>
        <div className="flex items-center gap-1.5">
          {desktopRuntime && (
            <button
              type="button"
              className="btn text-[10.5px]"
              disabled={loading}
              onClick={() => void onRefresh()}
            >
              <i className={`fa-solid ${loading ? 'fa-circle-notch fa-spin' : 'fa-rotate'} text-[10px]`} />
              Refresh
            </button>
          )}
          <button
            type="button"
            data-testid="add-provider-btn"
            className="btn btn-accent text-[10.5px] disabled:opacity-45 disabled:cursor-not-allowed"
            disabled={!desktopRuntime}
            onClick={openNewDraft}
          >
            <i className="fa-solid fa-plus text-[10px]" /> Add Provider
          </button>
        </div>
      </div>

      {/* Empty State vs List */}
      {loading && providers.length === 0 ? (
        <div
          className="p-4 rounded-lg border text-center text-[11px]"
          style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)', background: 'var(--surface-2)' }}
        >
          Loading provider registry and vault status…
        </div>
      ) : providers.length === 0 && !draft ? (
        <div
          data-testid="provider-empty-state"
          className="p-4 rounded-lg border text-center space-y-2"
          style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
        >
          <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
            No Model Providers Configured
          </div>
          <div className="text-[10.5px] leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
            Add an OpenAI, Anthropic, Gemini, DeepSeek, Groq, OpenRouter, Ollama, LM Studio, vLLM, or
            custom OpenAI-compatible provider. Keys stay inside Windows Credential Manager.
          </div>
          {desktopRuntime && (
            <button type="button" className="btn btn-primary mt-1" onClick={openNewDraft}>
              <i className="fa-solid fa-key text-[10px]" /> Configure First Provider
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {providers.map((provider) => {
            const desc = getProviderDescriptor(provider.providerType);
            const models = parseModelCatalogueJson(provider.modelCatalogue);
            const status = deriveProviderUiStatus(provider, {
              loading,
              connecting: Boolean(connectingIds[provider.id]),
              lastTest: testResults[provider.id] ?? null,
              discoveryError: discoveryErrors[provider.id] ?? null,
            });
            const isTesting = Boolean(connectingIds[provider.id]);
            const isDiscovering = Boolean(discoveringIds[provider.id]);
            const lastTest = testResults[provider.id];

            return (
              <div
                key={provider.id}
                data-testid={`provider-card-${provider.id}`}
                className="p-3 rounded-lg border space-y-2"
                style={{
                  borderColor: draft?.id === provider.id ? 'var(--accent)' : 'var(--line-soft)',
                  background: 'var(--surface-2)',
                  opacity: provider.enabled ? 1 : 0.72,
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                        {provider.displayName}
                      </span>
                      <span
                        className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
                        style={toneBadgeStyle('muted')}
                      >
                        {desc.displayName}
                      </span>
                      <span
                        className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
                        style={toneBadgeStyle(status.tone)}
                      >
                        {status.label}
                      </span>
                      {!provider.enabled && (
                        <span
                          className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
                          style={toneBadgeStyle('muted')}
                        >
                          Disabled
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono break-all mt-0.5" style={{ color: 'var(--charcoal-3)' }}>
                      {provider.endpointUrl || desc.defaultEndpoint}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      className="btn text-[10px]"
                      onClick={() => openEditDraft(provider)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn text-[10px]"
                      style={{ color: '#fca5a5', borderColor: 'rgba(220,38,38,0.35)' }}
                      onClick={() => void handleDeleteProvider(provider)}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono">
                  <div className="flex items-center gap-2 flex-wrap" style={{ color: 'var(--charcoal-2)' }}>
                    <span>
                      Vault:{' '}
                      {provider.hasSecret
                        ? `Stored (${provider.maskedHint ?? '••••'})`
                        : desc.requiresApiKey
                          ? 'Missing'
                          : 'Optional / None'}
                    </span>
                    <span>·</span>
                    <span>
                      Default: {provider.defaultModel || (models[0]?.id ? `${models[0].id} (auto)` : 'Not selected')}
                    </span>
                    <span>·</span>
                    <span>{models.length} model(s)</span>
                    {lastTest && (
                      <>
                        <span>·</span>
                        <span>{Math.round(lastTest.latency_ms)} ms</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`test-provider-${provider.id}`}
                      className="btn text-[10px]"
                      disabled={!desktopRuntime || isTesting || isDiscovering}
                      onClick={() => void handleTestProvider(provider.id)}
                    >
                      <i className={`fa-solid ${isTesting ? 'fa-circle-notch fa-spin' : 'fa-plug'} text-[9.5px]`} />
                      {isTesting ? 'Testing…' : 'Test Connection'}
                    </button>
                    <button
                      type="button"
                      data-testid={`discover-provider-${provider.id}`}
                      className="btn text-[10px]"
                      disabled={!desktopRuntime || isTesting || isDiscovering}
                      onClick={() => void handleDiscoverModels(provider.id)}
                    >
                      <i className={`fa-solid ${isDiscovering ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'} text-[9.5px]`} />
                      {models.length > 0 ? 'Refresh Catalog' : 'Discover Models'}
                    </button>
                  </div>
                </div>

                <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                  {status.detail}
                  {provider.lastCheckedAt && ` · Last check ${provider.lastCheckedAt}`}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Provider Editor Drawer */}
      {draft && (
        <div
          data-testid="provider-editor-panel"
          className="p-3.5 rounded-lg border space-y-3"
          style={{ borderColor: 'rgba(212, 98, 43, 0.45)', background: 'var(--bg-2)' }}
        >
          <div className="flex items-center justify-between">
            <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>
              {draft.isNew ? 'Add Model Provider' : `Edit ${draft.displayName}`}
            </div>
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => {
                setSecretInput('');
                setDraft(null);
              }}
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>

          {formError && (
            <div className="p-2 rounded border text-[10.5px] font-mono" style={toneBadgeStyle('danger')}>
              {formError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
                Provider Type
              </label>
              <select
                data-testid="provider-type-select"
                value={draft.providerType}
                disabled={!draft.isNew}
                onChange={(e) => {
                  const nextType = e.target.value as ProviderType;
                  const nextDesc = PROVIDER_CATALOG[nextType];
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          providerType: nextType,
                          displayName:
                            prev.displayName === PROVIDER_CATALOG[prev.providerType].displayName
                              ? nextDesc.displayName
                              : prev.displayName,
                          endpointUrl: nextDesc.defaultEndpoint,
                        }
                      : null,
                  );
                }}
                className="w-full mt-1 p-2 rounded-md border text-[11.5px]"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface-2)' }}
              >
                {PROVIDER_ORDER.map((key) => {
                  const item = PROVIDER_CATALOG[key];
                  return (
                    <option key={key} value={key}>
                      {item.displayName} ({item.category === 'local' ? 'Local' : 'Cloud'})
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
                Display Name
              </label>
              <input
                type="text"
                value={draft.displayName}
                onChange={(e) =>
                  setDraft((prev) => (prev ? { ...prev, displayName: e.target.value } : null))
                }
                className="w-full mt-1 p-2 rounded-md border bg-transparent text-[11.5px]"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
              />
            </div>
          </div>

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
              Endpoint URL (HTTPS required for remote hosts)
            </label>
            <input
              data-testid="provider-endpoint-input"
              type="text"
              value={draft.endpointUrl}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, endpointUrl: e.target.value } : null))
              }
              placeholder="https://api.openai.com/v1"
              className="w-full mt-1 p-2 rounded-md border bg-transparent text-[11.5px] font-mono"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
            />
            <label className="flex items-center gap-2 mt-1.5 text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
              <input
                type="checkbox"
                checked={draft.allowPrivateLan}
                onChange={(e) =>
                  setDraft((prev) => (prev ? { ...prev, allowPrivateLan: e.target.checked } : null))
                }
              />
              Allow private LAN endpoint (explicit user opt-in; cloud metadata IPs remain blocked)
            </label>
          </div>

          {/* Write-Only Credential Vault Block */}
          <div
            className="p-2.5 rounded-md border space-y-2"
            style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                OS Credential Vault (Write-Only)
              </div>
              <span
                className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
                style={toneBadgeStyle(draft.hasSecret ? 'success' : 'muted')}
              >
                {draft.hasSecret ? `Stored ${draft.maskedHint ?? '••••'}` : 'Not Stored'}
              </span>
            </div>

            <div className="flex gap-1.5">
              <input
                data-testid="provider-secret-input"
                type="password"
                autoComplete="off"
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                placeholder={
                  draft.hasSecret
                    ? 'Enter new API key to replace existing Vault credential'
                    : PROVIDER_CATALOG[draft.providerType].requiresApiKey
                      ? 'sk-... (stored in Windows Credential Manager only)'
                      : 'Optional API key if server requires bearer auth'
                }
                className="flex-1 p-2 rounded-md border bg-transparent text-[11px] font-mono"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
              />
              <button
                type="button"
                data-testid="vault-save-secret-btn"
                className="btn text-[10.5px] shrink-0"
                disabled={vaultBusy || !secretInput.trim()}
                onClick={() => void handleSaveSecretOnly()}
              >
                {vaultBusy ? 'Saving…' : 'Save Key'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[10px]">
              <button
                type="button"
                className="btn text-[9.5px]"
                disabled={vaultBusy}
                onClick={() => void handleCheckVaultStatus()}
              >
                Verify Vault Status
              </button>
              {draft.hasSecret && (
                <button
                  type="button"
                  className="btn text-[9.5px]"
                  style={{ color: '#fca5a5', borderColor: 'rgba(220,38,38,0.35)' }}
                  disabled={vaultBusy}
                  onClick={() => void handleDeleteVaultSecret()}
                >
                  Delete Stored Key
                </button>
              )}
            </div>
          </div>

          {/* Model Selection & Capabilities */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
                Default Model ({draft.models.length} in catalog)
              </label>
              {!draft.isNew && (
                <button
                  type="button"
                  className="btn text-[10px]"
                  disabled={Boolean(discoveringIds[draft.id])}
                  onClick={() => void handleDiscoverModels(draft.id)}
                >
                  <i
                    className={`fa-solid ${
                      discoveringIds[draft.id] ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'
                    } text-[9.5px]`}
                  />
                  Discover / Refresh Models
                </button>
              )}
            </div>

            <select
              value={draft.defaultModel}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, defaultModel: e.target.value } : null))
              }
              className="w-full p-2 rounded-md border text-[11.5px]"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface-2)' }}
            >
              <option value="">No default model selected</option>
              {draft.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name || m.id} ({m.source})
                </option>
              ))}
            </select>

            {selectedProviderModelCaps && renderCapabilityChips(selectedProviderModelCaps)}

            <div className="flex gap-1.5">
              <input
                type="text"
                value={manualModelInput}
                onChange={(e) => setManualModelInput(e.target.value)}
                placeholder="Manual model ID (when discovery is unavailable)"
                className="flex-1 p-1.5 rounded-md border bg-transparent text-[11px] font-mono"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
              />
              <button
                type="button"
                className="btn text-[10px]"
                onClick={() => {
                  const trimmed = manualModelInput.trim();
                  if (!trimmed) return;
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          models: mergeManualModelEntry(prev.models, trimmed),
                          defaultModel: prev.defaultModel || trimmed,
                        }
                      : null,
                  );
                  setManualModelInput('');
                }}
              >
                Add Manual Model
              </button>
              {draft.defaultModel &&
                draft.models.some((m) => m.id === draft.defaultModel && m.source === 'manual') && (
                  <button
                    type="button"
                    className="btn text-[10px]"
                    onClick={() =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              models: removeManualModelEntry(prev.models, prev.defaultModel),
                              defaultModel: '',
                            }
                          : null,
                      )
                    }
                  >
                    Remove Manual
                  </button>
                )}
            </div>
          </div>

          {/* Fallback Routing & Budget */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
                Gateway Retries (Single Owner)
              </label>
              <select
                value={draft.maxRetries}
                onChange={(e) =>
                  setDraft((prev) =>
                    prev ? { ...prev, maxRetries: Number.parseInt(e.target.value, 10) || 0 } : null,
                  )
                }
                className="w-full mt-1 p-2 rounded-md border text-[11px]"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface-2)' }}
              >
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} retries (401/403 always fail fast)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
                Max Tokens / Request
              </label>
              <input
                type="number"
                min={1}
                value={draft.maxTokensPerRequest}
                onChange={(e) =>
                  setDraft((prev) => (prev ? { ...prev, maxTokensPerRequest: e.target.value } : null))
                }
                placeholder="No ceiling"
                className="w-full mt-1 p-2 rounded-md border bg-transparent text-[11px] font-mono"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
              />
            </div>
          </div>

          {providers.filter((other) => other.id !== draft.id && other.enabled).length > 0 && (
            <div>
              <div className="text-[10px] uppercase font-semibold mb-1" style={{ color: 'var(--charcoal-3)' }}>
                Approved Fallback Providers
              </div>
              <div className="flex flex-wrap gap-1.5">
                {providers
                  .filter((other) => other.id !== draft.id && other.enabled)
                  .map((other) => {
                    const checked = draft.fallbackProviderIds.includes(other.id);
                    return (
                      <label
                        key={other.id}
                        className="flex items-center gap-1.5 px-2 py-1 rounded border text-[10.5px] cursor-pointer"
                        style={{
                          borderColor: checked ? 'var(--accent)' : 'var(--line)',
                          background: checked ? 'var(--accent-soft)' : 'var(--surface-2)',
                          color: 'var(--charcoal)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setDraft((prev) => {
                              if (!prev) return null;
                              const nextIds = e.target.checked
                                ? [...prev.fallbackProviderIds, other.id]
                                : prev.fallbackProviderIds.filter((x) => x !== other.id);
                              return { ...prev, fallbackProviderIds: nextIds };
                            })
                          }
                        />
                        {other.displayName}
                      </label>
                    );
                  })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
            <label className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal)' }}>
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) =>
                  setDraft((prev) => (prev ? { ...prev, enabled: e.target.checked } : null))
                }
              />
              Provider Enabled
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                className="btn text-[11px]"
                onClick={() => {
                  setSecretInput('');
                  setDraft(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="save-provider-btn"
                className="btn btn-primary text-[11px]"
                disabled={saving}
                onClick={() => void handleSaveDraft()}
              >
                <i className="fa-solid fa-check text-[10px]" />
                {saving ? 'Saving…' : 'Save Provider'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
