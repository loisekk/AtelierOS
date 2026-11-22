import { useEffect, useRef } from 'react';
import type { FC } from 'react';
import type { PlacedItemMeta, AgentStatus , Task } from '../../ai-agents/types';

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
  onWalkTo: (id: string, destination: string) => void;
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
    let frame = 0;

    const draw = () => {
      frame++;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const data = isListening ? getAudioData() : null;
      const bars = 28;
      const bw = canvas.width / bars;

      for (let i = 0; i < bars; i++) {
        // Ambient sine wave oscillation when idle; live frequency when listening
        const wave = Math.sin(frame * 0.08 + i * 0.35) * 0.5 + 0.5;
        const ambient = 0.08 + wave * 0.22;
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
        ctx.globalAlpha = isListening ? 0.95 : 0.75;
        ctx.fillRect(i * bw + 1.5, (canvas.height - h) / 2, bw - 3, h);
      }
      ctx.globalAlpha = 1;
      rafRef.current = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(rafRef.current);
  }, [isListening, getAudioData, color]);

  return (
    <div className="rounded-lg p-1.5" style={{ background: '#0e0b0a' }}>
      <canvas ref={canvasRef} width={268} height={42} style={{ width: '100%', display: 'block' }} />
    </div>
  );
};

export const RightPanel: FC<RightPanelProps> = ({ mode, viewMode = '3d', placedItems, selectedId, maxCapacity, roomArea, openCost, onStatusChange, onConfigure, onWalkTo, brainResponses, isListening, toggleListening, getAudioData, voiceProcessing, agentSpeaking, speechMuted, toggleSpeechMuted, tasks, isConnected = false }) => {
  const seats = placedItems.reduce((s, i) => s + i.seats, 0);
  const total = placedItems.reduce((s, i) => s + i.price, 0);
  const pct = maxCapacity > 0 ? Math.min(100, Math.round((seats / maxCapacity) * 100)) : 0;
  const overCapacity = seats > maxCapacity;
  
  const employees = placedItems.filter(i => i.role);
  const selectedEmployee = placedItems.find(i => i.id === selectedId && i.role);

  const workingCount = employees.filter(e => e.status === 'working').length;
  const idleCount = employees.filter(e => e.status === 'idle').length;
  const activeTasksCount = tasks.filter(t => t.status === 'running' || t.status === 'queued').length;
  const errorCount = employees.filter(e => e.status === 'error').length;
  const systemHealth = isConnected ? Math.max(10, 100 - errorCount * 20) : null;

  if (mode === 'main') {
    if (viewMode === '2d') {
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
              <div className="status-stat-row">
                <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--charcoal-3)' }}>
                  <span className="w-2 h-2 rounded-full" style={{ background: '#38bdf8' }}></span> Active Tasks
                </span>
                <span className="font-mono font-bold text-[12px]" style={{ color: 'var(--charcoal)' }}>{activeTasksCount}</span>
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

          {/* 2. Voice Command Card */}
          <div className="glass-card">
            <div className="panel-section-title">Voice Command</div>
            <div className="voice-wave-box mb-2">
              <VoiceWave isListening={isListening} getAudioData={getAudioData} color="#c084fc" />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--charcoal)' }}>
                  {isListening ? 'Listening...' : 'Listening...'}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--charcoal-3)' }}>
                  Say something to your AI team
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

          {/* 3. Live Activity Card */}
          <div className="glass-card">
            <div className="panel-section-title">Live Activity</div>
            <div className="space-y-1.5">
              <div className="activity-item-pixel">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: '#34d399' }}></span>
                  <span className="text-[11px] truncate"><strong style={{ color: 'var(--charcoal)' }}>Alice</strong> <span style={{ color: 'var(--charcoal-3)' }}>| Backend | started working</span></span>
                </div>
                <span className="text-[9.5px] font-mono flex-shrink-0" style={{ color: 'var(--charcoal-3)' }}>2m ago</span>
              </div>
              <div className="activity-item-pixel">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: '#38bdf8' }}></span>
                  <span className="text-[11px] truncate"><strong style={{ color: 'var(--charcoal)' }}>Navi</strong> <span style={{ color: 'var(--charcoal-3)' }}>| Frontend | waiting for input</span></span>
                </div>
                <span className="text-[9.5px] font-mono flex-shrink-0" style={{ color: 'var(--charcoal-3)' }}>5m ago</span>
              </div>
              <div className="activity-item-pixel">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: '#a855f7' }}></span>
                  <span className="text-[11px] truncate"><strong style={{ color: 'var(--charcoal)' }}>Echo (QA)</strong> <span style={{ color: 'var(--charcoal-3)' }}>| running tests</span></span>
                </div>
                <span className="text-[9.5px] font-mono flex-shrink-0" style={{ color: 'var(--charcoal-3)' }}>7m ago</span>
              </div>
              <div className="activity-item-pixel">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: '#fb923c' }}></span>
                  <span className="text-[11px] truncate"><strong style={{ color: 'var(--charcoal)' }}>Researcher</strong> <span style={{ color: 'var(--charcoal-3)' }}>| analyzing data</span></span>
                </div>
                <span className="text-[9.5px] font-mono flex-shrink-0" style={{ color: 'var(--charcoal-3)' }}>10m ago</span>
              </div>
            </div>
            <div className="mt-2 text-right">
              <button className="text-[10px] font-medium transition-colors hover:underline" style={{ color: '#c084fc', background: 'none', border: 'none', cursor: 'pointer' }}>
                View all activity &rarr;
              </button>
            </div>
          </div>

          {/* 4. AI Brain Response Card */}
          <div className="glass-card">
            <div className="panel-section-title">AI Brain Response</div>
            <div className="space-y-2 max-h-48 overflow-y-auto scroll-thin pr-1">
              <div className="chat-bubble-user">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-bold" style={{ color: 'var(--charcoal)' }}>You</span>
                  <span className="text-[9px] font-mono" style={{ color: 'var(--charcoal-3)' }}>Just now</span>
                </div>
                <div>Build authentication system.</div>
              </div>
              <div className="chat-bubble-brain">
                <div className="flex items-center gap-1.5 mb-1">
                  <i className="fa-solid fa-brain text-[10px]" style={{ color: '#c084fc' }}></i>
                  <span className="text-[10px] font-bold" style={{ color: '#c084fc' }}>CEO Brain</span>
                </div>
                <div>I'll dispatch this task to the Backend and Frontend teams. Would you like me to create a project plan?</div>
              </div>
              {brainResponses.map((line, i) => (
                <div key={i} className="text-[10px] font-mono p-1.5 rounded bg-black/40 border border-purple-900/40" style={{ color: '#e9d5ff' }}>
                  {line}
                </div>
              ))}
            </div>
            <form className="chat-input-pixel" onSubmit={(e) => { e.preventDefault(); }}>
              <input type="text" placeholder="Type your comment..." />
              <button type="submit" style={{ background: 'none', border: 'none', color: '#c084fc', cursor: 'pointer', padding: '0 4px' }}>
                <i className="fa-solid fa-paper-plane text-[10px]"></i>
              </button>
            </form>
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
              <div>
                <div className="text-[10px] uppercase" style={{ color: 'var(--charcoal-3)' }}>Status</div>
                <div className="text-[13px] font-mono" style={{ color: selectedEmployee.status === 'working' ? 'var(--success)' : selectedEmployee.status === 'error' ? 'var(--danger)' : 'var(--charcoal)' }}>
                  {selectedEmployee.status?.toUpperCase()}
                </div>
              </div>
              
              <button className="btn btn-primary w-full justify-center" onClick={() => onConfigure(selectedEmployee.id)}>
                <i className="fa-solid fa-sliders text-[11px]"></i>Configure Agent
              </button>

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

        <div className="glass-card">
          <div className="panel-section-title">Live Activity</div>
          {tasks.length === 0 ? (
            <div className="text-[11px] text-center py-4" style={{ color: 'var(--charcoal-3)' }}>No active tasks. Dispatch work to your team!</div>
          ) : (
            <div className="space-y-2">
              {tasks.map((task) => (
                <div key={task.id} className="p-2 rounded-md border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.5)' }}>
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
              <div key={item.id} className="flex items-center gap-2.5 p-2 rounded-md border" style={{ borderColor: 'var(--line-soft)', background: 'rgba(255,255,255,0.5)' }}>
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