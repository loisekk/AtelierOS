import React, { useMemo, useState } from 'react';
import { HARNESS_OPTIONS, UNCONFIGURED_MODEL_ID } from '../../../data/models';
import {
  type ProviderWithVaultView,
  buildUnifiedModelOptions,
  getProviderDescriptor,
} from '../../../platform/providerGateway';
import type { AgentConfig, PlacedItemMeta, ShiftType } from '../../ai-agents/types';
import { getAgentShift, inferDefaultShift, SHIFT_LIST } from '../../simulation/shiftSchedule';

export interface WorkstationChoice {
  id: string;
  label: string;
}

const ROLE_CHOICES = [
  { type: 'frontend_desk', label: 'Frontend Engineer' },
  { type: 'backend_desk', label: 'Backend Engineer' },
  { type: 'qa_desk', label: 'QA / Security Engineer' },
  { type: 'research_desk', label: 'Research Scientist' },
  { type: 'design_desk', label: 'Product Designer' },
  { type: 'operations_desk', label: 'Operations Lead' },
  { type: 'marketing_desk', label: 'Marketing Lead' },
  { type: 'receptionist_desk', label: 'Receptionist' },
];

interface AgentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onHire: (type: string, config: AgentConfig, seatId?: string | null) => void;
  onUpdate: (id: string, config: AgentConfig) => void;
  selectedEmployee: PlacedItemMeta | null;
  hiringType: string | null;
  availableWorkstations?: WorkstationChoice[];
  configuredProviders?: ProviderWithVaultView[];
  onOpenProviderSettings?: () => void;
}

export const AgentModal: React.FC<AgentModalProps> = ({
  isOpen,
  onClose,
  onHire,
  onUpdate,
  selectedEmployee,
  hiringType,
  availableWorkstations = [],
  configuredProviders = [],
  onOpenProviderSettings,
}) => {
  const modelOptions = useMemo(
    () => buildUnifiedModelOptions(configuredProviders),
    [configuredProviders],
  );

  const initialRoleType = hiringType && hiringType !== '__pick__' ? hiringType : 'frontend_desk';
  const [roleType, setRoleType] = useState<string>(initialRoleType);
  const [seatId, setSeatId] = useState<string>(() => availableWorkstations[0]?.id ?? '');
  const [name, setName] = useState(() =>
    selectedEmployee
      ? selectedEmployee.config?.name || selectedEmployee.name
      : hiringType && hiringType !== '__pick__'
        ? `New ${hiringType.split('_')[0]} Engineer`
        : 'New Frontend Engineer',
  );
  const [harness, setHarness] = useState(() => selectedEmployee?.config?.harness || 'opencode');
  const [selectedProviderId, setSelectedProviderId] = useState<string>(() => {
    if (selectedEmployee?.config?.providerId) return selectedEmployee.config.providerId;
    const firstEnabled = configuredProviders.find((p) => p.enabled);
    return firstEnabled?.id ?? '';
  });
  const [model, setModel] = useState(() => {
    if (selectedEmployee?.config?.model) return selectedEmployee.config.model;
    const firstEnabled = configuredProviders.find((p) => p.enabled);
    if (firstEnabled?.defaultModel) return firstEnabled.defaultModel;
    return modelOptions[0]?.modelId || UNCONFIGURED_MODEL_ID;
  });
  const [manualModel, setManualModel] = useState('');
  const [shift, setShift] = useState<ShiftType>(() =>
    selectedEmployee ? getAgentShift(selectedEmployee) : inferDefaultShift(initialRoleType),
  );

  const activeProvider = useMemo(
    () => configuredProviders.find((p) => p.id === selectedProviderId) ?? null,
    [configuredProviders, selectedProviderId],
  );

  const providerModels = useMemo(() => {
    if (!selectedProviderId) return modelOptions;
    return modelOptions.filter((m) => m.providerId === selectedProviderId);
  }, [modelOptions, selectedProviderId]);

  if (!isOpen) return null;

  const handleProviderChange = (nextId: string) => {
    setSelectedProviderId(nextId);
    const chosen = configuredProviders.find((p) => p.id === nextId);
    if (chosen) {
      const nextDefault =
        chosen.defaultModel || modelOptions.find((m) => m.providerId === chosen.id)?.modelId;
      if (nextDefault) {
        setModel(nextDefault);
      }
    }
  };

  const handleSave = () => {
    const trimmedName = name.trim() || 'New Team Member';
    const effectiveModel =
      model === '__manual__'
        ? manualModel.trim() || UNCONFIGURED_MODEL_ID
        : model.trim() || UNCONFIGURED_MODEL_ID;
    const chosenProvider =
      activeProvider ??
      configuredProviders.find((p) => p.id === selectedProviderId) ??
      null;
    const providerLabel = chosenProvider
      ? getProviderDescriptor(chosenProvider.providerType).displayName
      : 'Unconfigured / CLI Native';

    const config: AgentConfig = {
      name: trimmedName,
      harness,
      model: effectiveModel,
      provider: providerLabel,
      providerId: chosenProvider?.id,
      shift,
    };

    if (selectedEmployee) {
      onUpdate(selectedEmployee.id, config);
    } else if (hiringType) {
      onHire(roleType, config, seatId || null);
    }
    onClose();
  };

  const legacyHarnessMissing =
    harness && !HARNESS_OPTIONS.some((option) => option.id === harness);

  return (
    <div
      data-testid="agent-hire-modal"
      className="export-modal open"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="export-sheet" style={{ maxWidth: 480, background: 'var(--surface, #1f1916)', color: 'var(--charcoal)' }}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="panel-section-title" style={{ margin: 0 }}>
            {selectedEmployee ? 'Configure Employee' : 'Hire Employee'}
          </h3>
          <button type="button" className="btn btn-icon" onClick={onClose}><i className="fa-solid fa-xmark"></i></button>
        </div>

        <div className="space-y-2.5">
          {!selectedEmployee && (
            <div>
              <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>Role / Department</label>
              <select
                data-testid="hire-role-select"
                value={roleType}
                onChange={(e) => setRoleType(e.target.value)}
                className="w-full mt-1 p-2 rounded-md border bg-transparent"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface)' }}
              >
                {ROLE_CHOICES.map(r => <option key={r.type} value={r.type}>{r.label}</option>)}
              </select>
            </div>
          )}

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>Employee Name</label>
            <input
              data-testid="hire-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full mt-1 p-2 rounded-md border bg-transparent"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
            />
          </div>

          {!selectedEmployee && availableWorkstations.length > 0 && (
            <div>
              <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>Assigned Workstation Seat</label>
              <select
                data-testid="hire-seat-select"
                value={seatId}
                onChange={(e) => setSeatId(e.target.value)}
                className="w-full mt-1 p-2 rounded-md border bg-transparent"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface)' }}
              >
                {availableWorkstations.slice(0, 12).map(ws => (
                  <option key={ws.id} value={ws.id}>{ws.label}</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>Agent Harness (CLI)</label>
            <select
              value={harness}
              onChange={(e) => setHarness(e.target.value)}
              className="w-full mt-1 p-2 rounded-md border bg-transparent"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface)' }}
            >
              {legacyHarnessMissing && <option value={harness}>{harness} (Legacy)</option>}
              {HARNESS_OPTIONS.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </div>

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>
              Gateway Provider (API Orchestration)
            </label>
            <select
              data-testid="hire-provider-select"
              value={selectedProviderId}
              onChange={(e) => handleProviderChange(e.target.value)}
              className="w-full mt-1 p-2 rounded-md border bg-transparent"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface)' }}
            >
              <option value="">CLI Native Auth / Unconfigured Gateway</option>
              {configuredProviders.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName} ({p.hasSecret ? `Vault ${p.maskedHint ?? 'ok'}` : getProviderDescriptor(p.providerType).requiresApiKey ? 'Missing Key' : 'Local'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>AI Model</label>
            <select
              data-testid="hire-model-select"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full mt-1 p-2 rounded-md border bg-transparent"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface)' }}
            >
              <option value={UNCONFIGURED_MODEL_ID}>Unconfigured (assign in Provider Settings)</option>
              {model &&
                model !== UNCONFIGURED_MODEL_ID &&
                model !== '__manual__' &&
                !providerModels.some((m) => m.modelId === model) && (
                  <option value={model}>{model} (Configured)</option>
                )}
              {providerModels.map((m) => (
                <option key={m.value} value={m.modelId}>
                  {m.displayName} · {m.providerName} ({m.source})
                </option>
              ))}
              <option value="__manual__">Enter custom model ID…</option>
            </select>
            {model === '__manual__' && (
              <input
                type="text"
                value={manualModel}
                onChange={(e) => setManualModel(e.target.value)}
                placeholder="e.g. gpt-4o-mini or qwen2.5-coder:7b"
                className="w-full mt-1.5 p-2 rounded-md border bg-transparent font-mono text-[11px]"
                style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
              />
            )}
          </div>

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>Work Shift Schedule</label>
            <select
              data-testid="agent-shift-select"
              value={shift}
              onChange={(e) => setShift(e.target.value as ShiftType)}
              className="mt-1 w-full px-3 py-2 text-[12px] rounded-md border outline-none"
              style={{ borderColor: 'var(--line)', background: 'var(--surface-2)', color: 'var(--charcoal)' }}
            >
              {SHIFT_LIST.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.hoursLabel})
                </option>
              ))}
            </select>
          </div>

          <div
            className="p-2.5 rounded-md border flex items-center justify-between gap-2"
            style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
          >
            <div className="min-w-0">
              <div className="text-[10.5px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                API Credentials (OS Credential Vault)
              </div>
              <div className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
                {activeProvider
                  ? activeProvider.hasSecret
                    ? `Secured in Vault (${activeProvider.maskedHint ?? '••••'})`
                    : getProviderDescriptor(activeProvider.providerType).requiresApiKey
                      ? 'Missing Vault credential for this provider'
                      : 'Local/optional auth endpoint'
                  : 'Managed per provider in Settings → Providers & Vault'}
              </div>
            </div>
            {onOpenProviderSettings && (
              <button
                type="button"
                data-testid="agent-open-providers-btn"
                className="btn text-[10px] shrink-0"
                onClick={() => {
                  onClose();
                  onOpenProviderSettings();
                }}
              >
                <i className="fa-solid fa-key text-[9.5px]" /> Vault Settings
              </button>
            )}
          </div>
        </div>

        <div className="flex gap-2 mt-4">
          <button type="button" className="btn flex-1 justify-center" onClick={onClose}>Cancel</button>
          <button type="button" data-testid="hire-confirm-btn" className="btn btn-primary flex-1 justify-center" onClick={handleSave}>
            <i className="fa-solid fa-check text-[11px]"></i>
            {selectedEmployee ? 'Save Changes' : 'Hire & Seat'}
          </button>
        </div>
      </div>
    </div>
  );
};
