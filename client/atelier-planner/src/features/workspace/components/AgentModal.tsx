import React, { useState } from 'react';
import { MODEL_REGISTRY, HARNESS_OPTIONS } from '../../../data/models';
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
}

export const AgentModal: React.FC<AgentModalProps> = ({
  isOpen,
  onClose,
  onHire,
  onUpdate,
  selectedEmployee,
  hiringType,
  availableWorkstations = [],
}) => {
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
  const [model, setModel] = useState(() => selectedEmployee?.config?.model || 'glm-4');
  const [shift, setShift] = useState<ShiftType>(() =>
    selectedEmployee ? getAgentShift(selectedEmployee) : inferDefaultShift(initialRoleType),
  );
  const [apiKey, setApiKey] = useState('');

  if (!isOpen) return null;

  const handleSave = () => {
    const trimmedName = name.trim() || 'New Team Member';
    const selectedModel = MODEL_REGISTRY.find(m => m.id === model);
    const config: AgentConfig = {
      name: trimmedName,
      harness,
      model,
      provider: selectedModel?.provider || 'Custom',
      shift,
    };

    if (selectedEmployee) {
      onUpdate(selectedEmployee.id, config);
    } else if (hiringType) {
      onHire(roleType, config, seatId || null);
    }
    onClose();
  };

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

        <div className="space-y-3.5">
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
              {HARNESS_OPTIONS.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </div>

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>AI Model (BYOK)</label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full mt-1 p-2 rounded-md border bg-transparent"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)', background: 'var(--surface)' }}
            >
              {MODEL_REGISTRY.map(m => (
                <option key={m.id} value={m.id}>
                  {m.name} {m.isFree ? '(Free)' : ''} - {m.provider}
                </option>
              ))}
            </select>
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

          <div>
            <label className="text-[10px] uppercase font-semibold" style={{ color: 'var(--charcoal-3)' }}>API Key (Stored Locally)</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
              className="w-full mt-1 p-2 rounded-md border bg-transparent"
              style={{ borderColor: 'var(--line)', color: 'var(--charcoal)' }}
            />
          </div>
        </div>

        <div className="flex gap-2 mt-6">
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
