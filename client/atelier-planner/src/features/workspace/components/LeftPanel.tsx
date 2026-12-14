import type { FC } from 'react';
import { ITEM_CATALOG } from '../../furniture/catalog';

interface LeftPanelProps {
  mode: 'main' | 'settings';
  viewMode?: '3d' | '2d';
  selectedType: string | null;
  onSelectType: (type: string | null) => void;
  onUndo: () => void;
  onClear: () => void;
  onExitCustomize: () => void;
  placedCount: number;
  employeesCount?: number;
  onHireClick: (type: string) => void;
  onOpenHireModal?: () => void;
  setView: (v: 'office' | 'ceo' | 'command' | 'knowledge' | 'top') => void;
  onSelectRoom2D?: (roomId: string | 'overview') => void;
  onFocusRoom3D?: (roomId: string) => void;
  activeNavRoom?: string;
  gatewayEnabled?: boolean;
  gatewayConnected?: boolean;
  sidecarState?: 'stopped' | 'starting' | 'ready' | 'degraded' | 'error';
  onOpenOrchestration?: () => void;
}

const NAV_ITEMS = [
  { icon: 'fa-house', label: 'Home Workspace', zone: 'ceo', room2d: 'home_workspace' },
  { icon: 'fa-building', label: 'Office', zone: 'office', room2d: 'overview' },
  { icon: 'fa-users', label: 'Agent Space', zone: 'office', room2d: 'agent_space' },
  { icon: 'fa-bullseye', label: 'Command Hub', zone: 'command', room2d: 'command_hub' },
  { icon: 'fa-brain', label: 'CEO Brain', zone: 'ceo', room2d: 'brain_chamber' },
  { icon: 'fa-folder-tree', label: 'Workspace Showcase', zone: 'office', room2d: 'showcase' },
  { icon: 'fa-book', label: 'Knowledge Hub', zone: 'knowledge', room2d: 'knowledge_hub' },
  { icon: 'fa-chart-line', label: 'Meeting Room', zone: 'office', room2d: 'meeting_room' },
  { icon: 'fa-mug-hot', label: 'AI Club Lounge', zone: 'office', room2d: 'ai_club' },
  { icon: 'fa-concierge-bell', label: 'Reception', zone: 'office', room2d: 'reception' },
];

const DEPARTMENTS = [
  { icon: 'fa-bolt', name: 'Engineering', count: '4 agents', color: '#f59e0b', room2d: 'agent_space' },
  { icon: 'fa-flask', name: 'Research', count: '2 agents', color: '#38bdf8', room2d: 'knowledge_hub' },
  { icon: 'fa-palette', name: 'Design', count: '2 agents', color: '#c084fc', room2d: 'agent_space' },
  { icon: 'fa-shield-halved', name: 'QA / Security', count: '1 agent', color: '#a855f7', room2d: 'agent_space' },
  { icon: 'fa-sliders', name: 'Operations', count: '1 agent', color: '#2dd4bf', room2d: 'command_hub' },
  { icon: 'fa-bullhorn', name: 'Marketing', count: '1 agent', color: '#fb923c', room2d: 'office_floor' },
];

export const LeftPanel: FC<LeftPanelProps> = ({ 
  mode, 
  viewMode = '3d',
  selectedType, 
  onSelectType, 
  onUndo, 
  onClear,
  onExitCustomize,
  placedCount,
  employeesCount,
  onHireClick,
  onOpenHireModal,
  setView,
  onSelectRoom2D,
  onFocusRoom3D,
  activeNavRoom,
  gatewayEnabled = false,
  gatewayConnected = false,
  sidecarState = 'stopped',
  onOpenOrchestration,
}) => {
  const ceoPresence = gatewayConnected
    ? { label: 'Engine Connected', color: 'var(--success)', glow: true }
    : gatewayEnabled
      ? sidecarState === 'starting'
        ? { label: 'Engine Starting…', color: 'var(--warn)', glow: false }
        : sidecarState === 'error'
          ? { label: 'Engine Error', color: '#fca5a5', glow: false }
          : { label: 'Engine Offline', color: 'var(--warn)', glow: false }
      : sidecarState === 'ready'
        ? { label: 'Gateway Standby', color: '#c084fc', glow: false }
        : { label: 'Local Workspace', color: 'var(--charcoal-3)', glow: false };
  const employees = Object.entries(ITEM_CATALOG).filter(([key, item]) => Boolean(item.role) && key !== 'ceo_desk');
  const furniture = Object.entries(ITEM_CATALOG).filter(([_, item]) => !item.role);

  return (
    // Phase 13 G — floating glass column: each section is its own glass block,
    // the full-bleed 3D office glows through the frosted background.
    <aside style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent', border: 'none' }}>
      {mode === 'main' ? (
        <>
          <div className="glass-card">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold tracking-widest uppercase" style={{ color: 'var(--charcoal-3)' }}>AI Company</span>
              <span className="text-[11px] font-mono" style={{ color: 'var(--charcoal-2)' }}>{employeesCount ?? placedCount} Employees</span>
            </div>
          </div>

          <div className="glass-card">
            <div className="panel-section-title">Navigation</div>
            <div className="space-y-0.5">
              {NAV_ITEMS.map((item, idx) => {
                const isActive = activeNavRoom ? activeNavRoom === item.room2d : idx === 1;
                const isBrain = item.label === 'CEO Brain';
                return (
                  <button
                    key={item.label}
                    onClick={() => {
                      if (viewMode === '2d' && onSelectRoom2D) {
                        onSelectRoom2D(item.room2d);
                      } else if (onFocusRoom3D) {
                        onFocusRoom3D(item.room2d);
                      } else {
                        setView(item.zone as 'office' | 'ceo' | 'command' | 'knowledge' | 'top');
                      }
                    }}
                    className={`nav-item-pixel ${isActive ? 'active' : ''} ${isBrain ? 'brain' : ''}`}
                  >
                    <i className={`fa-solid ${item.icon} text-[11px] w-4 text-center`} style={{ color: isBrain ? '#c084fc' : isActive ? 'var(--accent)' : 'var(--charcoal-3)' }}></i>
                    <span className="text-[11.5px] truncate">{item.label}</span>
                  </button>
                );
              })}
              {onOpenOrchestration && (
                <button
                  type="button"
                  data-testid="open-orchestration-left-btn"
                  onClick={onOpenOrchestration}
                  className="nav-item-pixel brain mt-1"
                >
                  <i className="fa-solid fa-diagram-project text-[11px] w-4 text-center" style={{ color: '#c084fc' }}></i>
                  <span className="text-[11.5px] truncate">Orchestrator &amp; Gate</span>
                </button>
              )}
            </div>
          </div>

          {viewMode === '2d' ? (
            <>
              <div className="glass-card">
                <div className="panel-section-title">Departments</div>
                <div className="space-y-1">
                  {DEPARTMENTS.map(dept => (
                    <button
                      key={dept.name}
                      type="button"
                      onClick={() => onSelectRoom2D?.(dept.room2d)}
                      className="dept-item-pixel w-full cursor-pointer text-left border-0 bg-transparent"
                    >
                      <div className="flex items-center gap-2.5">
                        <i className={`fa-solid ${dept.icon} text-[11px] w-4 text-center`} style={{ color: dept.color }}></i>
                        <span className="font-medium text-[11px]" style={{ color: 'var(--charcoal)' }}>{dept.name}</span>
                      </div>
                      <span className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>{dept.count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {onOpenHireModal && (
                <div className="glass-card">
                  <div className="panel-section-title">Team Lifecycle</div>
                  <button
                    type="button"
                    data-testid="hire-employee-2d-btn"
                    className="btn btn-accent w-full justify-center text-[11px]"
                    onClick={onOpenHireModal}
                  >
                    <i className="fa-solid fa-user-plus text-[10px]"></i>
                    Hire Employee
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="glass-card">
              <div className="panel-section-title">Hire Employee</div>
              <div className="space-y-1.5">
                {employees.map(([key, item]) => (
                  <button
                    key={key}
                    type="button"
                    className={`item-card w-full ${selectedType === key ? 'active' : ''}`}
                    onClick={() => selectedType === key ? onSelectType(null) : onHireClick(key)}
                  >
                    <div className="item-icon"><i className={`fa-solid ${item.icon}`}></i></div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[12px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{item.name}</div>
                      <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>{item.role}</div>
                    </div>
                    <i className={`fa-solid ${selectedType === key ? 'fa-xmark' : 'fa-plus'} text-[10px]`} style={{ color: 'var(--charcoal-3)' }}></i>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="ceo-profile-card">
            <div className="ceo-avatar-badge">
              <i className="fa-solid fa-brain"></i>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-bold truncate" style={{ color: 'var(--charcoal)' }}>You (CEO)</div>
              <div className="text-[10px] font-mono leading-tight" style={{ color: 'var(--charcoal-3)' }}>Master Controller</div>
              <div
                data-testid="ceo-presence-status"
                className="text-[10px] flex items-center gap-1.5 mt-0.5"
                style={{ color: ceoPresence.color }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{
                    background: ceoPresence.color,
                    boxShadow: ceoPresence.glow ? `0 0 6px ${ceoPresence.color}` : 'none',
                  }}
                ></span>
                <span>{ceoPresence.label}</span>
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="glass-card">
            <button
              type="button"
              className="btn btn-primary w-full justify-center"
              onClick={onExitCustomize}
            >
              <i className="fa-solid fa-arrow-left text-[11px]"></i>
              Exit Customize Mode
            </button>
          </div>

          <div className="glass-card">
            <h3 className="panel-section-title">Furniture & Fixtures</h3>
            <div className="text-[10px] font-mono mb-3" style={{ color: 'var(--charcoal-3)' }}>
              Click item → Click floor to place<br/>
              Q/E ±15° · R/Shift+R ±45° · Scroll<br/>
              Click a placed item → rotate · Del removes · Ctrl+Z undoes
            </div>
            <div className="space-y-1.5 max-h-[50vh] overflow-y-auto scroll-thin pr-1">
              {furniture.map(([key, item]) => (
                <button
                  key={key}
                  type="button"
                  className={`item-card w-full ${selectedType === key ? 'active' : ''}`}
                  onClick={() => onSelectType(selectedType === key ? null : key)}
                >
                  <div className="item-icon"><i className={`fa-solid ${item.icon}`}></i></div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--charcoal)' }}>{item.name}</div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--charcoal-3)' }}>${item.price}</div>
                  </div>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5 mt-3">
              <button type="button" className="btn justify-center" onClick={onUndo}>
                <i className="fa-solid fa-rotate-left text-[10px]"></i>
                Undo
              </button>
              <button type="button" className="btn justify-center" onClick={onClear}>
                <i className="fa-solid fa-eraser text-[10px]"></i>
                Clear
              </button>
            </div>
          </div>
        </>
      )}
    </aside>
  );
};