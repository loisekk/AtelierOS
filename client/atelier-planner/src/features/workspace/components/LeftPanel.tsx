import { useRef, useState, type FC, type KeyboardEvent } from 'react';
import { ITEM_CATALOG } from '../../furniture/catalog';
import {
  HOME_NAV_GROUPS,
  type HomeNavEntry,
  type HomeNavGroup,
  type HomeNavId,
} from '../phase4Contracts';

export type { HomeNavEntry, HomeNavGroup, HomeNavId };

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
  activeHomeNav?: HomeNavId | null;
  onSelectHomeNav?: (id: HomeNavId) => void;
  pendingApprovalsCount?: number;
  liveSessionsCount?: number;
  homeLoading?: boolean;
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
  activeHomeNav = null,
  onSelectHomeNav,
  pendingApprovalsCount = 0,
  liveSessionsCount = 0,
  homeLoading = false,
}) => {
  const [homeExpanded, setHomeExpanded] = useState(false);
  const homeNavListRef = useRef<HTMLDivElement | null>(null);

  const handleHomeListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const container = homeNavListRef.current;
    if (!container) return;
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[data-home-nav-item="true"]:not(:disabled)'),
    );
    if (buttons.length === 0) return;
    const idx = buttons.findIndex((btn) => btn === document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      buttons[(idx + 1) % buttons.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      buttons[(idx - 1 + buttons.length) % buttons.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      buttons[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      buttons[buttons.length - 1].focus();
    }
  };

  const activeHomeLabel = activeHomeNav
    ? HOME_NAV_GROUPS.flatMap((g) => g.items).find((item) => item.id === activeHomeNav)?.label ?? null
    : null;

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

          <div className="glass-card" data-testid="left-home-card">
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                data-testid="home-nav-toggle"
                aria-expanded={homeExpanded}
                aria-controls="atelier-home-nav-groups"
                onClick={() => setHomeExpanded((v) => !v)}
                className={`nav-item-pixel flex-1 min-w-0 ${homeExpanded || activeHomeNav ? 'active' : ''}`}
                style={{ padding: '6px 8px' }}
              >
                <i
                  className={`fa-solid ${homeLoading ? 'fa-circle-notch fa-spin' : 'fa-compass'} text-[11px] w-4 text-center`}
                  style={{ color: activeHomeNav ? 'var(--accent)' : 'var(--charcoal-2)' }}
                ></i>
                <span className="text-[11.5px] font-semibold truncate">Home</span>
                {!homeExpanded && activeHomeLabel && (
                  <span
                    className="text-[9px] font-mono px-1.5 py-0.5 rounded truncate max-w-[78px]"
                    style={{ background: 'rgba(212, 98, 43, 0.2)', color: '#fed7aa' }}
                  >
                    {activeHomeLabel}
                  </span>
                )}
                <i
                  className={`fa-solid ${homeExpanded ? 'fa-chevron-down' : 'fa-chevron-right'} text-[9px] ml-auto`}
                  style={{ color: 'var(--charcoal-3)' }}
                ></i>
              </button>

              {onOpenOrchestration && (
                <button
                  type="button"
                  data-testid="open-orchestration-left-btn"
                  onClick={onOpenOrchestration}
                  title="Open Orchestrator & Approvals Gate"
                  className="btn text-[10px] px-2 py-1 shrink-0"
                  style={{
                    borderColor: pendingApprovalsCount > 0 ? 'rgba(168, 85, 247, 0.55)' : 'var(--line-soft)',
                    color: pendingApprovalsCount > 0 ? '#e9d5ff' : '#c084fc',
                    background: pendingApprovalsCount > 0 ? 'rgba(168, 85, 247, 0.18)' : 'rgba(34, 27, 24, 0.72)',
                  }}
                >
                  <i className="fa-solid fa-diagram-project text-[10px]"></i>
                  <span>{pendingApprovalsCount > 0 ? pendingApprovalsCount : 'Gate'}</span>
                </button>
              )}
            </div>

            {homeExpanded && (
              <div
                id="atelier-home-nav-groups"
                ref={homeNavListRef}
                onKeyDown={handleHomeListKeyDown}
                role="navigation"
                aria-label="Home workspace navigation"
                className="mt-2 pt-2 border-t space-y-2.5 max-h-[380px] overflow-y-auto scroll-thin pr-0.5"
                style={{ borderColor: 'var(--line-soft)' }}
              >
                {HOME_NAV_GROUPS.map((group) => (
                  <div key={group.id} className="space-y-0.5">
                    <div
                      className="px-2 pb-0.5 text-[9px] font-semibold tracking-[0.14em] uppercase"
                      style={{ color: 'var(--charcoal-3)', opacity: 0.85 }}
                    >
                      {group.title}
                    </div>
                    {group.items.map((item) => {
                      const isActive = activeHomeNav === item.id;
                      const badgeText =
                        item.id === 'approvals' && pendingApprovalsCount > 0
                          ? String(pendingApprovalsCount)
                          : item.id === 'terminals' && liveSessionsCount > 0
                            ? `${liveSessionsCount} live`
                            : item.badgeHint;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-home-nav-item="true"
                          data-testid={`home-nav-${item.id}`}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => onSelectHomeNav?.(item.id)}
                          className={`nav-item-pixel ${isActive ? 'active' : ''}`}
                          style={{
                            padding: '5px 8px',
                            opacity: item.availability === 'unimplemented' && !isActive ? 0.76 : 1,
                          }}
                        >
                          <i
                            className={`fa-solid ${item.icon} text-[10.5px] w-4 text-center`}
                            style={{
                              color: isActive
                                ? 'var(--accent)'
                                : item.id === 'agents' || item.id === 'inspectors'
                                  ? '#c084fc'
                                  : 'var(--charcoal-3)',
                            }}
                          ></i>
                          <span className="text-[11px] truncate flex-1">{item.label}</span>
                          {badgeText && (
                            <span
                              className="text-[8.5px] font-mono px-1.5 py-0.5 rounded shrink-0"
                              style={{
                                background:
                                  item.id === 'approvals' && pendingApprovalsCount > 0
                                    ? 'rgba(168, 85, 247, 0.22)'
                                    : item.id === 'terminals' && liveSessionsCount > 0
                                      ? 'rgba(52, 211, 153, 0.16)'
                                      : 'rgba(255, 255, 255, 0.05)',
                                color:
                                  item.id === 'approvals' && pendingApprovalsCount > 0
                                    ? '#e9d5ff'
                                    : item.id === 'terminals' && liveSessionsCount > 0
                                      ? '#86efac'
                                      : 'var(--charcoal-3)',
                              }}
                            >
                              {badgeText}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-card">
            <div className="panel-section-title">Office Navigation</div>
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