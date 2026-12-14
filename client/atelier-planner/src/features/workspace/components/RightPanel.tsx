import { useEffect, useRef } from 'react';
import type { FC } from 'react';
import { isStaffEmployee, type PlacedItemMeta, type AgentStatus, type Task } from '../../ai-agents/types';
import { getAgentShift, isAgentOnDuty, SHIFT_DEFINITIONS } from '../../simulation/shiftSchedule';
import { simulationTime } from '../../simulation/SimulationTimeService';
import type {
  AgentRuntimeState2D,
  HelperBotCapability,
  HelperBotSnapshot,
} from '../../office2d/types';

interface RightPanelProps {
  mode: 'main' | 'settings';
  viewMode?: '3d' | '2d';
  placedItems: PlacedItemMeta[];
  selectedId: string | null;
  maxCapacity: number;
  roomArea: number;
  openCost: () => void;
  onStatusChange: (id: string, status: AgentStatus) => void;
  onConfigure: (id: string) => void;
  onOpenTerminal?: (id: string) => void;
  onWalkTo: (id: string, destination: string) => void;
  onDeactivate?: (id: string) => void;
  onReactivate?: (id: string) => void;
  onOffboardRequest?: (employee: PlacedItemMeta) => void;
  auditLog?: Array<{ id: string; text: string; time: string }>;
  agentRuntimeMap?: Record<string, AgentRuntimeState2D>;
  helperBots?: HelperBotSnapshot[];
  selectedBotId?: string | null;
  onSelectBot?: (botId: string | null) => void;
  onBotCapability?: (botId: string, capability: HelperBotCapability) => void;
  onReturnBotDock?: (botId: string) => void;
  onSummonHelperBot?: (empId: string, capability: HelperBotCapability) => void;
  onOpenBlockingDoor?: (doorId: string) => void;
  brainResponses: string[];
  isListening: boolean;
  toggleListening: () => void;
  getAudioData: () => Uint8Array | null;
  /** Phase 15 — VOICE COMMAND card mic state machine. */
  voiceProcessing: boolean;
  agentSpeaking: boolean;
  speechMuted: boolean;
  toggleSpeechMuted: () => void;
  tasks: Task[];
  isConnected?: boolean;
}

/** Voice Command waveform — bar visualizer fed by useVoice's getAudioData().
 *  Render vibrant purple/violet audio bars matching Image 1 in 2D mode. */
const VoiceWave: FC<{ isListening: boolean; getAudioData: () => Uint8Array | null; color?: string }> = ({ isListening, getAudioData, color = '#49D8EC' }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const drawWave = (animatedFrame: number | null) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const data = isListening ? getAudioData() : null;
      const bars = 28;
      const bw = canvas.width / bars;

      for (let i = 0; i < bars; i++) {
        const wave = animatedFrame !== null
          ? Math.sin(animatedFrame * 0.08 + i * 0.35) * 0.5 + 0.5
          : Math.sin(i * 0.35) * 0.5 + 0.5;
        const ambient = 0.10 + wave * 0.18;
        const level = data ? Math.max((data[i * 2] ?? 0) / 255, 0.08) : ambient;
        const h = Math.max(3, level * (canvas.height - 4));

        const grad = ctx.createLinearGradient(0, (canvas.height - h) / 2, 0, (canvas.height + h) / 2);
        if (color === '#c084fc') {
          grad.addColorStop(0, '#c084fc');
          grad.addColorStop(0.5, '#a855f7');
          grad.addColorStop(1, '#ec4899');
        } else {
          grad.addColorStop(0, color);
          grad.addColorStop(1, '#0284c7');
        }

        ctx.fillStyle = grad;
        ctx.globalAlpha = isListening ? 0.95 : 0.7;
        ctx.fillRect(i * bw + 1.5, (canvas.height - h) / 2, bw - 3, h);
      }
      ctx.globalAlpha = 1;
    };

    if (!isListening) {
      drawWave(null);
      return;
    }

    let frame = 0;
    const draw = () => {
      if (document.hidden) return;
      frame++;
      drawWave(frame);
      rafRef.current = requestAnimationFrame(draw);
    };
    const onVisibility = () => {
      cancelAnimationFrame(rafRef.current);
      if (!document.hidden) rafRef.current = requestAnimationFrame(draw);
    };
    document.addEventListener('visibilitychange', onVisibility);
    draw();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(rafRef.current);
    };
  }, [isListening, getAudioData, color]);

  return (
    <div className="rounded-lg p-1.5" style={{ background: '#0e0b0a' }}>
      <canvas ref={canvasRef} width={268} height={42} style={{ width: '100%', display: 'block' }} />
    </div>
  );
};

/** Render recent lifecycle and workspace audit events shared across 2D and 3D panels. */
function AuditLogSection({ entries }: { entries: Array<{ id: string; text: string; time: string }> }) {
  if (entries.length === 0) return null;
  return (
    <div className="mt-2 pt-2 border-t space-y-1 max-h-24 overflow-y-auto scroll-thin" data-testid="lifecycle-audit-list" style={{ borderColor: 'var(--line-soft)' }}>
      {entries.slice(0, 6).map(ev => (
        <div key={ev.id} className="text-[9.5px] font-mono leading-snug" style={{ color: 'var(--charcoal-2)' }}>
          <span style={{ color: '#fbbf24' }}>[{ev.time}]</span> {ev.text}
        </div>
      ))}
    </div>
  );
}

export const RightPanel: FC<RightPanelProps> = ({
  mode,
  viewMode = '3d',
  placedItems,
  selectedId,
  maxCapacity,
  roomArea,
  openCost,
  onStatusChange,
  onConfigure,
  onOpenTerminal,
  onWalkTo,
  onDeactivate,
  onReactivate,
  onOffboardRequest,
  auditLog = [],
  agentRuntimeMap = {},
  helperBots = [],
  selectedBotId = null,
  onSelectBot,
  onBotCapability,
  onReturnBotDock,
  onSummonHelperBot,
  onOpenBlockingDoor,
  brainResponses,
  isListening,
  toggleListening,
  getAudioData,
  voiceProcessing,
  agentSpeaking,
  speechMuted,
  toggleSpeechMuted,
  tasks,
  isConnected = false,
}) => {
  const seats = placedItems.reduce((s, i) => s + i.seats, 0);
  const total = placedItems.reduce((s, i) => s + i.price, 0);
  const pct = maxCapacity > 0 ? Math.min(100, Math.round((seats / maxCapacity) * 100)) : 0;
  const overCapacity = seats > maxCapacity;

  const employees = placedItems.filter(isStaffEmployee);
  const selectedEmployee = placedItems.find(i => i.id === selectedId && isStaffEmployee(i));
  const selectedRuntime = selectedEmployee ? agentRuntimeMap[selectedEmployee.id] : undefined;
  const selectedBot = helperBots.find(b => b.id === selectedBotId) ?? null;

  const workingCount = employees.filter(e => e.status === 'working').length;
  const idleCount = employees.filter(e => e.status === 'idle').length;
  const onLeaveCount = employees.filter(e => e.status === 'on_leave').length;
  const activeTasksCount = tasks.filter(t => t.status === 'running' || t.status === 'queued').length;
  const activeBotsCount = helperBots.filter(b => b.state !== 'idle').length;
  const errorCount = employees.filter(e => e.status === 'error').length;
  const systemHealth = isConnected ? Math.max(10, 100 - errorCount * 20) : null;

  const isOnLeave = selectedEmployee?.status === 'on_leave';

  if (mode === 'main') {
    if (viewMode === '2d') {
      const displayState = (selectedRuntime?.motionState ?? (isConnected ? selectedEmployee?.status ?? 'idle' : 'offline'))
        .replace('_', ' ')
        .toUpperCase();
      return (
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent', border: 'none' }}>
          {/* 1. Company Status Card */}
          <div className="glass-card">
            <div className="panel-section-title">Company Status</div>
            <div className="space-y-1">
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <i className="fa-solid fa-users text-[10px]"></i> Total Employees
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>{employees.length}</span>
              </div>
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span className="w-2 h-2 rounded-full" style={{ background: 'var(--success)' }}></span> Working
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--success)' }}>{workingCount}</span>
              </div>
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span className="w-2 h-2 rounded-full" style={{ background: 'var(--charcoal-3)' }}></span> Idle
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>{idleCount}</span>
              </div>
              {onLeaveCount > 0 && (
                <div className="status-stat-row">
                  <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                    <span className="w-2 h-2 rounded-full" style={{ background: '#fbbf24' }}></span> On Leave
                  </span>
                  <span className="font-mono font-bold text-[12px]" style={{ color: '#fbbf24' }}>{onLeaveCount}</span>
                </div>
              )}
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span className="w-2 h-2 rounded-full" style={{ background: '#38bdf8' }}></span> Active Tasks
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>{activeTasksCount}</span>
              </div>
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <i className="fa-solid fa-robot text-[10px]" style={{ color: '#38bdf8' }}></i> Helper Bots
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>
                  {helperBots.length} ({activeBotsCount} active)
                </span>
              </div>
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <i className="fa-solid fa-gear text-[10px]" style={{ color: isConnected ? '#fbbf24' : 'var(--danger)' }}></i> System Health
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: isConnected ? 'var(--success)' : 'var(--danger)' }}>
                  {isConnected ? `${systemHealth}%` : 'Offline'}
                </span>
              </div>
            </div>
          </div>

          {/* 2A. Helper Bot Inspector Card (shown when a Helper Bot is selected) */}
          {selectedBot && (
            <div className="glass-card" data-testid="helper-bot-inspector-card">
              <div className="flex items-center justify-between mb-1.5">
                <div className="panel-section-title" style={{ marginBottom: 0 }}>Helper Bot</div>
                <button
                  type="button"
                  className="text-[10px] font-mono opacity-75 hover:opacity-100"
                  style={{ color: 'var(--charcoal-3)' }}
                  onClick={() => onSelectBot?.(null)}
                >
                  Close
                </button>
              </div>
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-bold" style={{ color: 'var(--charcoal)' }}>
                      {selectedBot.name}
                    </div>
                    <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      {selectedBot.modelLabel}
                    </div>
                  </div>
                  <span
                    className="text-[9.5px] font-mono px-1.5 py-0.5 rounded uppercase"
                    style={{
                      background: selectedBot.state === 'blocked'
                        ? 'rgba(239,68,68,0.18)'
                        : selectedBot.state === 'assisting' || selectedBot.state === 'delivering'
                          ? 'rgba(74,222,128,0.18)'
                          : 'rgba(56,189,248,0.18)',
                      color: selectedBot.state === 'blocked'
                        ? '#f87171'
                        : selectedBot.state === 'assisting' || selectedBot.state === 'delivering'
                          ? '#4ade80'
                          : '#7dd3fc',
                    }}
                  >
                    {selectedBot.state.replace(/_/g, ' ')}
                  </span>
                </div>

                <div className="text-[10px] font-mono space-y-0.5 p-2 rounded" style={{ background: 'rgba(0,0,0,0.28)' }}>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--charcoal-3)' }}>Location</span>
                    <span style={{ color: 'var(--charcoal)' }}>{selectedBot.locationLabel}</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--charcoal-3)' }}>Default Pod</span>
                    <span style={{ color: 'var(--charcoal)' }}>{selectedBot.defaultPodId ?? selectedBot.homeRoom}</span>
                  </div>
                  {selectedBot.assignedEmployeeName && (
                    <div className="flex justify-between">
                      <span style={{ color: 'var(--charcoal-3)' }}>Assigned To</span>
                      <span style={{ color: '#4ade80' }}>{selectedBot.assignedEmployeeName}</span>
                    </div>
                  )}
                  {selectedBot.activeTaskLabel && (
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--charcoal-3)' }}>Task</span>
                      <span className="truncate" style={{ color: '#7dd3fc' }}>{selectedBot.activeTaskLabel}</span>
                    </div>
                  )}
                </div>

                {selectedBot.blockedReason && (
                  <div className="p-2 rounded text-[10px]" style={{ background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5' }}>
                    <div className="mb-1">{selectedBot.blockedReason}</div>
                    {selectedBot.blockingDoorId && onOpenBlockingDoor && (
                      <button
                        type="button"
                        className="btn w-full justify-center text-[10px]"
                        onClick={() => onOpenBlockingDoor(selectedBot.blockingDoorId!)}
                      >
                        <i className="fa-solid fa-door-open text-[10px]"></i> Open Blocking Door
                      </button>
                    )}
                  </div>
                )}

                <div className="pt-1.5 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                  <div className="text-[9.5px] uppercase mb-1.5" style={{ color: 'var(--charcoal-3)' }}>
                    Capabilities & Dispatch (or Drag on Map)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'carry_documents')}>Carry Docs</button>
                    <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'deliver_object')}>Deliver Item</button>
                    <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'move_between_workstations')}>Next Pod</button>
                    <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'fetch_equipment')}>Fetch Equip</button>
                    <button type="button" className="btn justify-center text-[10px]" onClick={() => onBotCapability?.(selectedBot.id, 'assist_research')}>Assist Research</button>
                    <button type="button" className="btn justify-center text-[10px]" onClick={() => onReturnBotDock?.(selectedBot.id)}>Return Dock</button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. Employee Workstation Inspection & Movement Control Card */}
          <div className="glass-card" data-testid="employee-inspection-card">
            <div className="panel-section-title">Employee Inspection</div>
            {!selectedEmployee ? (
              <div className="text-[11px] py-2 leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
                Click any employee on the floor to inspect details, or drag them onto any destination to walk there.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-bold" style={{ color: 'var(--charcoal)' }}>
                      {selectedEmployee.config?.name || selectedEmployee.name}
                    </div>
                    <div className="text-[10.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                      {selectedEmployee.role}
                      {selectedEmployee.config?.model ? ` · ${selectedEmployee.config.model}` : ''}
                    </div>
                    {(() => {
                      const shift = getAgentShift(selectedEmployee);
                      const def = SHIFT_DEFINITIONS[shift];
                      const onDuty = isAgentOnDuty(selectedEmployee, simulationTime.getState().minutesOfDay);
                      return (
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] font-mono" data-testid="employee-shift-badge">
                          <span className="px-1.5 py-0.5 rounded border" style={{ borderColor: def.badgeColor, color: def.badgeColor }}>
                            {def.shortLabel}
                          </span>
                          <span style={{ color: onDuty ? 'var(--success)' : 'var(--charcoal-3)' }}>
                            {onDuty ? 'On Duty' : 'Off Shift'}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                  <span
                    className="text-[9.5px] font-mono px-1.5 py-0.5 rounded uppercase"
                    style={{
                      background: selectedRuntime?.motionState === 'blocked'
                        ? 'rgba(239,68,68,0.18)'
                        : selectedRuntime?.motionState === 'walking' || selectedRuntime?.motionState === 'approaching_workstation'
                          ? 'rgba(56,189,248,0.18)'
                          : 'rgba(168,85,247,0.16)',
                      color: selectedRuntime?.motionState === 'blocked'
                        ? '#f87171'
                        : selectedRuntime?.motionState === 'walking' || selectedRuntime?.motionState === 'approaching_workstation'
                          ? '#7dd3fc'
                          : '#e9d5ff',
                    }}
                  >
                    {displayState}
                  </span>
                </div>

                {selectedRuntime && (
                  <div className="text-[10px] font-mono space-y-0.5 p-2 rounded" style={{ background: 'rgba(0,0,0,0.28)' }}>
                    <div className="flex justify-between">
                      <span style={{ color: 'var(--charcoal-3)' }}>Location</span>
                      <span style={{ color: 'var(--charcoal)' }}>{selectedRuntime.locationLabel}</span>
                    </div>
                    {selectedRuntime.targetLabel && (
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--charcoal-3)' }}>Destination</span>
                        <span style={{ color: '#7dd3fc' }}>{selectedRuntime.targetLabel}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span style={{ color: 'var(--charcoal-3)' }}>Backend</span>
                      <span style={{ color: isConnected ? 'var(--success)' : 'var(--charcoal-3)' }}>
                        {isConnected ? 'Connected' : 'Offline (local nav)'}
                      </span>
                    </div>
                  </div>
                )}

                {selectedRuntime?.blockedReason && (
                  <div className="p-2 rounded text-[10px]" style={{ background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5' }}>
                    <div className="mb-1">{selectedRuntime.blockedReason}</div>
                    {selectedRuntime.blockingDoorId && onOpenBlockingDoor && (
                      <button
                        type="button"
                        className="btn w-full justify-center text-[10px]"
                        onClick={() => onOpenBlockingDoor(selectedRuntime.blockingDoorId!)}
                      >
                        <i className="fa-solid fa-door-open text-[10px]"></i> Open Blocking Door
                      </button>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1.5">
                  <button type="button" className="btn btn-primary justify-center text-[10px]" onClick={() => onConfigure(selectedEmployee.id)}>
                    <i className="fa-solid fa-sliders text-[10px]"></i> Config
                  </button>
                  {onOpenTerminal && (
                    <button
                      type="button"
                      data-testid="open-agent-terminal-btn"
                      className="btn justify-center text-[10px]"
                      onClick={() => onOpenTerminal(selectedEmployee.id)}
                    >
                      <i className="fa-solid fa-terminal text-[10px]"></i> Terminal
                    </button>
                  )}
                  {(onDeactivate || onReactivate) && (
                    <button
                      type="button"
                      data-testid="toggle-active-employee-btn"
                      className="btn justify-center text-[10px]"
                      onClick={() => isOnLeave ? onReactivate?.(selectedEmployee.id) : onDeactivate?.(selectedEmployee.id)}
                    >
                      <i className={`fa-solid ${isOnLeave ? 'fa-user-check' : 'fa-user-clock'} text-[10px]`}></i>
                      {isOnLeave ? 'Activate' : 'Deactivate'}
                    </button>
                  )}
                  {onOffboardRequest && (
                    <button
                      type="button"
                      data-testid="offboard-employee-btn"
                      className="btn justify-center text-[10px]"
                      style={{ color: '#f87171', borderColor: 'rgba(248,113,113,0.35)' }}
                      onClick={() => onOffboardRequest(selectedEmployee)}
                    >
                      <i className="fa-solid fa-user-minus text-[10px]"></i> Offboard
                    </button>
                  )}
                </div>

                <div className="pt-1.5 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                  <div className="text-[9.5px] uppercase mb-1.5" style={{ color: 'var(--charcoal-3)' }}>
                    {isOnLeave ? 'Deactivated (On Leave) — Reactivate to assign movement' : 'Move / Navigate (or Drag on Map)'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'meeting_table')}>Meeting</button>
                    <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'knowledge_center')}>Knowledge</button>
                    <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'ceo_center')}>CEO Brain</button>
                    <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'ai_club')}>AI Club</button>
                    <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'pond_bridge')}>Pond Bridge</button>
                    <button type="button" disabled={isOnLeave} className="btn justify-center text-[10px] disabled:opacity-40" onClick={() => onWalkTo(selectedEmployee.id, 'desk')}>Return Desk</button>
                  </div>
                </div>

                {onSummonHelperBot && helperBots.length > 0 && (
                  <div className="pt-1.5 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                    <div className="text-[9.5px] uppercase mb-1.5" style={{ color: 'var(--charcoal-3)' }}>
                      Summon Helper Bot
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      <button type="button" className="btn justify-center text-[9.5px]" onClick={() => onSummonHelperBot(selectedEmployee.id, 'assist_research')}>Assist</button>
                      <button type="button" className="btn justify-center text-[9.5px]" onClick={() => onSummonHelperBot(selectedEmployee.id, 'carry_documents')}>Docs</button>
                      <button type="button" className="btn justify-center text-[9.5px]" onClick={() => onSummonHelperBot(selectedEmployee.id, 'fetch_equipment')}>Equip</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 3. Voice Command Card (Honest mic state) */}
          <div className="glass-card">
            <div className="panel-section-title">Voice Command</div>
            <div className="voice-wave-box mb-2">
              <VoiceWave isListening={isListening} getAudioData={getAudioData} color="#c084fc" />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                  {isListening ? 'Listening...' : voiceProcessing ? 'Processing...' : agentSpeaking ? 'Replying...' : 'Mic Idle'}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                  {isListening ? 'Speak a command for your team' : 'Click microphone to issue voice commands'}
                </div>
              </div>
              <button
                className="voice-mic-circle"
                onClick={toggleListening}
                title={isListening ? 'Stop listening' : 'Start speaking'}
              >
                <i className={`fa-solid ${isListening ? 'fa-wave-square' : 'fa-microphone'} text-[12px]`}></i>
              </button>
            </div>
          </div>

          {/* 4. Live Activity Card (Zero fabricated activity!) */}
          <div className="glass-card" data-testid="live-activity-card">
            <div className="panel-section-title">Live Activity</div>
            {tasks.length === 0 ? (
              <div className="text-[10.5px] py-2 leading-relaxed" style={{ color: 'var(--charcoal-3)' }}>
                {isConnected
                  ? 'No active tasks running. Dispatch work to view real-time team logs.'
                  : 'Engine offline — no simulated live activity. You can drag and command employees locally.'}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto scroll-thin">
                {tasks.map(t => (
                  <div key={t.id} className="activity-item-pixel">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full flex-shrink-0"
                        style={{ background: t.status === 'running' ? '#34d399' : t.status === 'failed' ? '#f87171' : '#38bdf8' }}
                      ></span>
                      <span className="text-[10.5px] truncate" style={{ color: 'var(--charcoal)' }}>{t.prompt}</span>
                    </div>
                    <span className="text-[9px] font-mono uppercase flex-shrink-0" style={{ color: 'var(--charcoal-3)' }}>
                      {t.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <AuditLogSection entries={auditLog} />
          </div>

          {/* 5. AI Brain Response Card (Honest live responses only!) */}
          <div className="glass-card" data-testid="brain-response-card">
            <div className="panel-section-title">AI Brain Response</div>
            {brainResponses.length === 0 ? (
              <div className="text-[10.5px] py-2" style={{ color: 'var(--charcoal-3)' }}>
                {isConnected ? 'CEO Brain idle. Dispatch a task to begin.' : 'Offline — connect backend engine to dispatch AI tasks.'}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto scroll-thin pr-1">
                {brainResponses.map((line, i) => (
                  <div key={i} className="text-[10px] font-mono p-1.5 rounded bg-black/40 border border-purple-900/40" style={{ color: '#e9d5ff' }}>
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      );
    }

    return (
      <aside style={{ display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent', border: 'none' }}>
        <div className="glass-card">
          <div className="panel-section-title">Company Status</div>
          <div className="space-y-0.5">
            <div className="stat-row"><span className="stat-label">Total Employees</span><span className="stat-value font-mono">{employees.length}</span></div>
            <div className="stat-row"><span className="stat-label">Working</span><span className="stat-value font-mono" style={{color: 'var(--success)'}}>{workingCount}</span></div>
            <div className="stat-row"><span className="stat-label">Idle</span><span className="stat-value font-mono">{idleCount}</span></div>
            <div className="stat-row"><span className="stat-label">System Health</span><span className="stat-value font-mono" style={{color: isConnected ? 'var(--success)' : 'var(--danger)'}}>{isConnected ? `${systemHealth}%` : 'Offline'}</span></div>
          </div>
        </div>

        <div className="glass-card">
          <div className="panel-section-title">Employee Workstation</div>
          {!selectedEmployee ? (
            <div className="text-[11px] text-center py-4" style={{ color: 'var(--charcoal-3)' }}>
              Select an employee in the office to view their details.
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="text-[10px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Name</div>
                <div className="text-[14px] font-semibold" style={{ color: 'var(--charcoal)' }}>{selectedEmployee.config?.name || selectedEmployee.name}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Role</div>
                <div className="text-[13px] font-mono" style={{ color: 'var(--charcoal)' }}>{selectedEmployee.role}</div>
              </div>
              {(() => {
                const shift = getAgentShift(selectedEmployee);
                const def = SHIFT_DEFINITIONS[shift];
                const onDuty = isAgentOnDuty(selectedEmployee, simulationTime.getState().minutesOfDay);
                return (
                  <div>
                    <div className="text-[10px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Work Shift</div>
                    <div className="flex items-center justify-between text-[11px] font-mono mt-0.5" data-testid="employee-shift-badge-3d">
                      <span style={{ color: def.badgeColor }}>{def.label} ({def.hoursLabel})</span>
                      <span style={{ color: onDuty ? 'var(--success)' : 'var(--charcoal-3)' }}>{onDuty ? 'On Duty' : 'Off Shift'}</span>
                    </div>
                  </div>
                );
              })()}
              <div>
                <div className="text-[10px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Status</div>
                <div className="text-[13px] font-mono" style={{ color: selectedEmployee.status === 'working' ? 'var(--success)' : selectedEmployee.status === 'error' ? 'var(--danger)' : 'var(--charcoal)' }}>
                  {selectedEmployee.status?.toUpperCase()}
                </div>
              </div>
              
              <button className="btn btn-primary w-full justify-center" onClick={() => onConfigure(selectedEmployee.id)}>
                <i className="fa-solid fa-sliders text-[11px]"></i>Configure Agent
              </button>

              {onOpenTerminal && (
                <button
                  type="button"
                  data-testid="open-agent-terminal-btn-3d"
                  className="btn w-full justify-center"
                  onClick={() => onOpenTerminal(selectedEmployee.id)}
                >
                  <i className="fa-solid fa-terminal text-[11px]"></i>Open Runtime Terminal
                </button>
              )}

              {(onDeactivate || onReactivate || onOffboardRequest) && (
                <div className="grid grid-cols-2 gap-1.5">
                  {(onDeactivate || onReactivate) && (
                    <button
                      type="button"
                      data-testid="toggle-active-employee-btn"
                      className="btn justify-center text-[10px]"
                      onClick={() => isOnLeave ? onReactivate?.(selectedEmployee.id) : onDeactivate?.(selectedEmployee.id)}
                    >
                      <i className={`fa-solid ${isOnLeave ? 'fa-user-check' : 'fa-user-clock'} text-[10px]`}></i>
                      {isOnLeave ? 'Activate' : 'Deactivate'}
                    </button>
                  )}
                  {onOffboardRequest && (
                    <button
                      type="button"
                      data-testid="offboard-employee-btn"
                      className="btn justify-center text-[10px]"
                      style={{ color: 'var(--danger)', borderColor: 'rgba(220,38,38,0.35)' }}
                      onClick={() => onOffboardRequest(selectedEmployee)}
                    >
                      <i className="fa-solid fa-user-minus text-[10px]"></i>
                      Offboard
                    </button>
                  )}
                </div>
              )}

              <div className="pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="text-[10px] uppercase mb-2" style={{ color: 'var(--charcoal-3)' }}>Navigation Controls</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button className="btn justify-center text-[10px]" onClick={() => onWalkTo(selectedEmployee.id, 'meeting_table')}>Walk to Meeting</button>
                  <button className="btn justify-center text-[10px]" onClick={() => onWalkTo(selectedEmployee.id, 'knowledge_center')}>Walk to Knowledge</button>
                  <button className="btn justify-center text-[10px]" onClick={() => onWalkTo(selectedEmployee.id, 'ceo_center')}>Walk to Brain</button>
                  <button className="btn justify-center text-[10px]" onClick={() => onWalkTo(selectedEmployee.id, 'desk')}>Return to Desk</button>
                </div>
              </div>

              <div className="pt-2 border-t" style={{ borderColor: 'var(--line-soft)' }}>
                <div className="text-[10px] uppercase mb-2" style={{ color: 'var(--charcoal-3)' }}>Simulate Status (OODA Test)</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button className="btn justify-center text-[10px]" onClick={() => onStatusChange(selectedEmployee.id, 'idle')}>Idle</button>
                  <button className="btn justify-center text-[10px]" onClick={() => onStatusChange(selectedEmployee.id, 'working')}>Working</button>
                  <button className="btn justify-center text-[10px]" onClick={() => onStatusChange(selectedEmployee.id, 'waiting')}>Waiting</button>
                  <button className="btn justify-center text-[10px]" onClick={() => onStatusChange(selectedEmployee.id, 'error')}>Error</button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="glass-card">
          <div className="panel-section-title">Voice Command</div>
          {/* Phase 15 — mic state machine: idle → listening → processing → speaking */}
          {(() => {
            const micState = agentSpeaking ? 'speaking' : voiceProcessing ? 'processing' : isListening ? 'listening' : 'idle';
            const hint =
              micState === 'listening' ? 'Say something to your AI team' :
              micState === 'processing' ? 'Routing command…' :
              micState === 'speaking' ? 'Agent is replying…' : 'Tap to talk';
            const stateColor =
              micState === 'listening' ? 'var(--danger)' :
              micState === 'processing' ? 'var(--warn)' :
              micState === 'speaking' ? '#49D8EC' : 'var(--charcoal-3)';
            return (
              <>
                <div className="flex items-center gap-2 mb-2">
                  <button
                    className={`btn ${isListening ? 'active' : ''}`}
                    style={isListening ? { background: 'var(--danger)', borderColor: 'var(--danger)', color: '#fff' } : undefined}
                    onClick={toggleListening}
                  >
                    <i className={`fa-solid ${isListening ? 'fa-wave-square' : 'fa-microphone'} text-[11px]`}></i>
                    <span>{isListening ? 'Listening…' : 'Speak'}</span>
                  </button>
                  <button
                    className="btn btn-icon"
                    title={speechMuted ? 'Unmute agent speech' : 'Mute agent speech'}
                    onClick={toggleSpeechMuted}
                    style={speechMuted ? { color: 'var(--danger)' } : undefined}
                  >
                    <i className={`fa-solid ${speechMuted ? 'fa-volume-xmark' : 'fa-volume-high'} text-[11px]`}></i>
                  </button>
                  <span className="text-[10px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }}>
                    {hint}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 mb-2">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: stateColor, opacity: micState === 'idle' ? 0.4 : 1 }}></span>
                  <span className="text-[9px] uppercase font-semibold tracking-wider" style={{ color: stateColor }}>{micState}</span>
                </div>
                <VoiceWave isListening={isListening} getAudioData={getAudioData} />
              </>
            );
          })()}
        </div>

        <div className="glass-card">
          <div className="panel-section-title">AI Brain Response</div>
          {brainResponses.length === 0 ? (
            <div className="text-[11px] text-center py-3" style={{ color: 'var(--charcoal-3)' }}>Brain idle. Dispatch a task.</div>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto scroll-thin">
              {brainResponses.map((line, i) => (
                <div key={i} className="text-[10px] font-mono leading-relaxed" style={{ color: 'var(--charcoal-2)' }}>{line}</div>
              ))}
            </div>
          )}
        </div>

        <div className="glass-card" data-testid="live-activity-card">
          <div className="panel-section-title">Live Activity</div>
          {tasks.length === 0 && auditLog.length === 0 ? (
            <div className="text-[11px] text-center py-4" style={{ color: 'var(--charcoal-3)' }}>No active tasks. Dispatch work to your team!</div>
          ) : (
            <>
              {tasks.length > 0 && (
                <div className="space-y-2">
                  {tasks.map((task) => (
                    <div key={task.id} className="p-2 rounded-md border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(34, 27, 24, 0.72)' }}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] uppercase font-semibold" style={{ color: task.status === 'running' ? 'var(--success)' : 'var(--charcoal-3)' }}>
                          {task.status}
                        </span>
                      </div>
                      <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{task.prompt}</div>
                    </div>
                  ))}
                </div>
              )}
              <AuditLogSection entries={auditLog} />
            </>
          )}
        </div>
      </aside>
    );
  }

  return (
    <aside style={{ display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent', border: 'none' }}>
      <div className="glass-card">
        <div className="panel-section-title">Capacity Planner</div>
        <div className="mb-3">
          <div className="flex justify-between text-[11px] mb-1.5">
            <span style={{ color: 'var(--charcoal-3)' }}>Occupancy</span>
            <span className="font-mono"><span className="font-semibold">{pct}</span>% of max</span>
          </div>
          <div className="meter"><div className="meter-fill" style={{ width: `${pct}%` }}></div></div>
        </div>
        <div className="space-y-0.5">
          <div className="stat-row"><span className="stat-label">Seats placed</span><span className="stat-value font-mono">{seats}</span></div>
          <div className="stat-row"><span className="stat-label">Floor area</span><span className="stat-value font-mono">{roomArea} m²</span></div>
        </div>
      </div>
      <div className="glass-card">
        <div className="stat-row" style={{ paddingBottom: 8 }}>
          <span className="stat-label flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: overCapacity ? 'var(--danger)' : 'var(--success)' }}></span>
            Fire egress
          </span>
          <span className="stat-value text-[12px]" style={{ color: overCapacity ? 'var(--danger)' : 'var(--charcoal)' }}>{overCapacity ? 'Over limit' : 'Compliant'}</span>
        </div>
      </div>
      <div className="glass-card">
        <div className="panel-section-title">Live Costing</div>
        <div className="flex items-baseline justify-between mb-3">
          <span className="text-[11px]" style={{ color: 'var(--charcoal-3)' }}>Estimated total</span>
          <span className="font-display font-black text-2xl" style={{ color: 'var(--accent)' }}>${total.toLocaleString()}</span>
        </div>
        <button className="btn btn-primary w-full justify-center" onClick={openCost}><i className="fa-solid fa-receipt text-[11px]"></i>View breakdown</button>
      </div>
      <div className="glass-card">
        <div className="panel-section-title">Placed Items</div>
        {placedItems.length === 0 ? <div className="text-[11px] text-center py-4" style={{ color: 'var(--charcoal-3)' }}>No items yet.</div> : (
          <div className="space-y-1.5">
            {placedItems.map(item => (
              <div key={item.id} className="flex items-center gap-2.5 p-2 rounded-md border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(34, 27, 24, 0.72)' }}>
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{item.name}</div>
                  <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>${item.price}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};