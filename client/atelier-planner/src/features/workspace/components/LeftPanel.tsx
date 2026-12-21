import { useEffect, useRef, useState } from 'react';
import type { FC, KeyboardEvent } from 'react';
import { ITEM_CATALOG } from '../../furniture/catalog';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  HOME_NAV_GROUPS,
  OFFICE_DEPARTMENT_DESTINATIONS,
  OFFICE_ROOM_DESTINATIONS,
  type HomeNavGroup,
  type HomeNavId,
} from '../phase4Contracts';
import { resolveRuntimeTruthDimensions } from '../runtimeTruthModel';

export type { HomeNavId, HomeNavEntry, HomeNavGroup } from '../phase4Contracts';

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
  onEnterCustomize?: () => void;
  setView: (v: 'office' | 'ceo' | 'command' | 'knowledge' | 'top') => void;
  onSelectRoom2D?: (roomId: string) => void;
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
  unreadInboxCount?: number;
  activeProcessesCount?: number;
  homeLoading?: boolean;
  navHoverRevealEnabled?: boolean;
  zonesVisible?: boolean;
  onToggleZones?: () => void;
}

type HomeSubGroupKey = 'office_rooms' | 'office_depts' | 'office_hire' | HomeNavGroup['id'];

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
  onEnterCustomize,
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
  unreadInboxCount = 0,
  activeProcessesCount = 0,
  homeLoading = false,
  navHoverRevealEnabled = true,
  zonesVisible = false,
  onToggleZones,
}) => {
  // Pinned expanded by default so Office rooms and A-E workspaces remain directly accessible.
  const [homePinned, setHomePinned] = useState(true);
  const [homeHovered, setHomeHovered] = useState(false);
  const [pinnedSections, setPinnedSections] = useState<Record<HomeSubGroupKey, boolean>>({
    office_rooms: false, // Phase 10.1 (P10.1-04): Studio Rooms always starts collapsed on launch.
    office_depts: false,
    office_hire: false,
    workspace_agents: true,
    capabilities: true,
    workspace: true,
    settings: true,
  });
  const [hoveredSection, setHoveredSection] = useState<HomeSubGroupKey | null>(null);
  const [focusedSection, setFocusedSection] = useState<HomeSubGroupKey | null>(null);
  const homeLeaveTimerRef = useRef<number | null>(null);
  const sectionHoverTimerRef = useRef<number | null>(null);
  const homeNavListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (homeLeaveTimerRef.current !== null) window.clearTimeout(homeLeaveTimerRef.current);
      if (sectionHoverTimerRef.current !== null) window.clearTimeout(sectionHoverTimerRef.current);
    };
  }, []);

  const homeExpanded = homePinned || (navHoverRevealEnabled && homeHovered);

  const isSectionOpen = (key: HomeSubGroupKey): boolean =>
    Boolean(
      pinnedSections[key] ||
        focusedSection === key ||
        (navHoverRevealEnabled && hoveredSection === key),
    );

  const toggleSection = (key: HomeSubGroupKey) => {
    setPinnedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleHomePointerEnter = () => {
    if (!navHoverRevealEnabled) return;
    if (homeLeaveTimerRef.current !== null) {
      window.clearTimeout(homeLeaveTimerRef.current);
      homeLeaveTimerRef.current = null;
    }
    setHomeHovered(true);
  };

  const handleHomePointerLeave = () => {
    if (!navHoverRevealEnabled) return;
    if (homeLeaveTimerRef.current !== null) window.clearTimeout(homeLeaveTimerRef.current);
    homeLeaveTimerRef.current = window.setTimeout(() => {
      setHomeHovered(false);
      setHoveredSection(null);
    }, 170);
  };

  const handleSectionEnter = (key: HomeSubGroupKey) => {
    if (!navHoverRevealEnabled) return;
    if (sectionHoverTimerRef.current !== null) window.clearTimeout(sectionHoverTimerRef.current);
    // Cancel pending collapse immediately when pointer returns inside the trigger/panel region (zero flicker).
    if (hoveredSection === key) return;
    sectionHoverTimerRef.current = window.setTimeout(() => {
      setHoveredSection(key);
    }, 65);
  };

  const handleSectionLeave = (key: HomeSubGroupKey) => {
    if (!navHoverRevealEnabled) return;
    if (sectionHoverTimerRef.current !== null) window.clearTimeout(sectionHoverTimerRef.current);
    sectionHoverTimerRef.current = window.setTimeout(() => {
      setHoveredSection((cur) => (cur === key ? null : cur));
    }, 180);
  };

  const handleHomeListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const container = homeNavListRef.current;
    if (!container) return;
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[data-home-nav-item="true"]:not(:disabled)'),
    ).filter((btn) => {
      const groupWrap = btn.closest('.home-collapse-grid');
      return !groupWrap || groupWrap.classList.contains('open');
    });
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
    } else if (e.key === 'Escape') {
      setHomeHovered(false);
      setHoveredSection(null);
      setFocusedSection(null);
      setPinnedSections((prev) => (prev.office_rooms ? { ...prev, office_rooms: false } : prev));
    }
  };

  const activeHomeLabel =
    activeHomeNav && activeHomeNav !== 'office_home'
      ? HOME_NAV_GROUPS.flatMap((g) => g.items).find((item) => item.id === activeHomeNav)?.label ?? null
      : null;

  const desktopRuntime = isTauriDesktop();
  const truthDims = resolveRuntimeTruthDimensions({
    desktopRuntime,
    sidecarState,
    gatewayConnected,
    gatewayEnabled,
    liveSessionsCount,
  });
  const surfaceDim = truthDims.find((d) => d.id === 'surface')!;
  const sidecarDim = truthDims.find((d) => d.id === 'sidecar')!;
  const gatewayDim = truthDims.find((d) => d.id === 'gateway')!;

  const ceoPresence = gatewayConnected
    ? { label: 'Gateway: Connected', color: 'var(--success)', glow: true }
    : gatewayEnabled
      ? sidecarState === 'starting'
        ? { label: 'Sidecar: Starting…', color: 'var(--warn)', glow: false }
        : sidecarState === 'error'
          ? { label: 'Gateway: Error', color: '#fca5a5', glow: false }
          : { label: `Sidecar: ${sidecarDim.valueText}`, color: desktopRuntime ? 'var(--warn)' : 'var(--charcoal-3)', glow: false }
      : { label: 'Mode: Standalone CLI', color: 'var(--charcoal-3)', glow: false };
  const employees = Object.entries(ITEM_CATALOG).filter(([key, item]) => Boolean(item.role) && key !== 'ceo_desk');
  const furniture = Object.entries(ITEM_CATALOG).filter(([, item]) => !item.role);

  return (
    <aside style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent', border: 'none' }}>
      {mode === 'main' ? (
        <>
          <div className="glass-card" style={{ padding: '10px 13px' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold tracking-widest uppercase" style={{ color: 'var(--charcoal-3)' }}>AI Company</span>
              <span className="text-[11px] font-mono" style={{ color: 'var(--charcoal-2)' }}>{employeesCount ?? placedCount} Employees</span>
            </div>
            {activeHomeNav && activeHomeNav !== 'office_home' && (
              <button
                type="button"
                data-testid="return-office-home-btn"
                onClick={() => onSelectHomeNav?.('office_home')}
                className="btn w-full justify-center mt-2 text-[10.5px] py-1"
                style={{ borderColor: 'rgba(212, 98, 43, 0.45)', background: 'rgba(212, 98, 43, 0.14)', color: '#fed7aa' }}
              >
                <i className="fa-solid fa-arrow-left text-[9.5px]" />
                <span>Back to Studio Floor</span>
              </button>
            )}
          </div>

          <div
            className="glass-card"
            data-testid="left-home-card"
            onMouseEnter={handleHomePointerEnter}
            onMouseLeave={handleHomePointerLeave}
          >
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                data-testid="home-nav-toggle"
                aria-expanded={homeExpanded}
                aria-controls="atelier-home-nav-groups"
                onClick={() => {
                  const next = !homeExpanded;
                  setHomePinned(next);
                  if (!next) setHomeHovered(false);
                }}
                className={`nav-item-pixel flex-1 min-w-0 ${homeExpanded || (activeHomeNav && activeHomeNav !== 'office_home') ? 'active' : ''}`}
                style={{ padding: '6px 8px' }}
              >
                <i
                  className={`fa-solid ${homeLoading ? 'fa-circle-notch fa-spin' : 'fa-compass'} text-[11px] w-4 text-center`}
                  style={{ color: activeHomeNav && activeHomeNav !== 'office_home' ? 'var(--accent)' : 'var(--charcoal-2)' }}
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
                  className={`fa-solid fa-chevron-right home-organizer-chevron ${homeExpanded ? 'expanded' : ''} text-[9px] ml-auto`}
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

            <div
              id="atelier-home-nav-groups"
              ref={homeNavListRef}
              onKeyDown={handleHomeListKeyDown}
              role="navigation"
              aria-label="Home workspace navigation"
              className={`home-collapse-grid ${homeExpanded ? 'open' : ''}`}
            >
              <div className="home-collapse-inner">
                <div className="mt-2 pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--line-soft)' }}>
                  {/* A. Home / Office */}
                  <div className="space-y-1">
                    <div
                      className="px-2 pt-0.5 text-[9px] font-semibold tracking-[0.14em] uppercase"
                      style={{ color: 'var(--charcoal-3)', opacity: 0.9 }}
                    >
                      A · Home / Office
                    </div>
                    <div
                      data-testid="studio-rooms-region"
                      onMouseEnter={() => handleSectionEnter('office_rooms')}
                      onMouseLeave={() => handleSectionLeave('office_rooms')}
                      onFocus={() => setFocusedSection('office_rooms')}
                      onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          setFocusedSection((cur) => (cur === 'office_rooms' ? null : cur));
                        }
                      }}
                    >
                      <button
                        type="button"
                        data-testid="studio-rooms-toggle"
                        aria-expanded={isSectionOpen('office_rooms')}
                        aria-controls="home-group-office-rooms"
                        onClick={() => toggleSection('office_rooms')}
                        className="w-full flex items-center justify-between px-2 py-1 rounded text-[10px] font-medium bg-transparent border-0 cursor-pointer hover:bg-white/5"
                        style={{ color: 'var(--charcoal-2)' }}
                      >
                        <span className="flex items-center gap-2">
                          <i className="fa-solid fa-building text-[9.5px] w-4 text-center" style={{ color: 'var(--charcoal-3)' }} />
                          <span>Studio Rooms</span>
                        </span>
                        <span className="flex items-center gap-1.5 text-[9px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                          {OFFICE_ROOM_DESTINATIONS.length}
                          <i className={`fa-solid fa-chevron-right home-organizer-chevron ${isSectionOpen('office_rooms') ? 'expanded' : ''} text-[8px]`} />
                        </span>
                      </button>
                      <div id="home-group-office-rooms" className={`home-collapse-grid ${isSectionOpen('office_rooms') ? 'open' : ''}`}>
                        <div className="home-collapse-inner space-y-0.5 pt-0.5">
                          {OFFICE_ROOM_DESTINATIONS.map((item, idx) => {
                            const onFloor = !activeHomeNav || activeHomeNav === 'office_home';
                            const isActive = onFloor && (activeNavRoom ? activeNavRoom === item.room2d : idx === 1);
                            const isBrain = item.label === 'CEO Brain';
                            return (
                              <button
                                key={item.label}
                                type="button"
                                onClick={() => {
                                  if (viewMode === '2d' && onSelectRoom2D) {
                                    onSelectRoom2D(item.room2d);
                                  } else if (onFocusRoom3D) {
                                    onFocusRoom3D(item.room2d);
                                  } else {
                                    setView(item.zone);
                                  }
                                }}
                                className={`nav-item-pixel ${isActive ? 'active' : ''} ${isBrain ? 'brain' : ''}`}
                                style={{ padding: '5px 8px' }}
                              >
                                <i
                                  className={`fa-solid ${item.icon} text-[10.5px] w-4 text-center`}
                                  style={{ color: isBrain ? '#c084fc' : isActive ? 'var(--accent)' : 'var(--charcoal-3)' }}
                                />
                                <span className="text-[11px] truncate flex-1">{item.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div
                      onMouseEnter={() => handleSectionEnter('office_depts')}
                      onMouseLeave={() => handleSectionLeave('office_depts')}
                      className="pt-0.5"
                    >
                      <button
                        type="button"
                        aria-expanded={isSectionOpen('office_depts')}
                        aria-controls="home-group-departments"
                        onClick={() => toggleSection('office_depts')}
                        className="w-full flex items-center justify-between px-2 py-1 rounded text-[10px] font-medium bg-transparent border-0 cursor-pointer hover:bg-white/5"
                        style={{ color: 'var(--charcoal-2)' }}
                      >
                        <span className="flex items-center gap-2">
                          <i className="fa-solid fa-sitemap text-[9.5px] w-4 text-center" style={{ color: 'var(--charcoal-3)' }} />
                          <span>Departments</span>
                        </span>
                        <span className="flex items-center gap-1.5 text-[9px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
                          {OFFICE_DEPARTMENT_DESTINATIONS.length}
                          <i className={`fa-solid fa-chevron-right home-organizer-chevron ${isSectionOpen('office_depts') ? 'expanded' : ''} text-[8px]`} />
                        </span>
                      </button>
                      <div id="home-group-departments" className={`home-collapse-grid ${isSectionOpen('office_depts') ? 'open' : ''}`}>
                        <div className="home-collapse-inner space-y-0.5 pl-1 pt-0.5">
                          {OFFICE_DEPARTMENT_DESTINATIONS.map((dept) => (
                            <button
                              key={dept.name}
                              type="button"
                              onClick={() => {
                                if (viewMode === '2d' && onSelectRoom2D) onSelectRoom2D(dept.room2d);
                                else onFocusRoom3D?.(dept.room2d);
                              }}
                              className="dept-item-pixel w-full cursor-pointer text-left border-0 bg-transparent"
                            >
                              <div className="flex items-center gap-2">
                                <i className={`fa-solid ${dept.icon} text-[10px] w-4 text-center`} style={{ color: dept.color }} />
                                <span className="font-medium text-[10.5px]" style={{ color: 'var(--charcoal)' }}>{dept.name}</span>
                              </div>
                              <span className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>{dept.count}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="px-1 pt-1 space-y-1">
                      {viewMode === '2d' && onOpenHireModal ? (
                        <button
                          type="button"
                          data-testid="hire-employee-2d-btn"
                          className="btn btn-accent w-full justify-center text-[10.5px] py-1.5"
                          onClick={onOpenHireModal}
                        >
                          <i className="fa-solid fa-user-plus text-[10px]" />
                          Hire Employee
                        </button>
                      ) : (
                        <div
                          onMouseEnter={() => handleSectionEnter('office_hire')}
                          onMouseLeave={() => handleSectionLeave('office_hire')}
                        >
                          <button
                            type="button"
                            aria-expanded={isSectionOpen('office_hire')}
                            aria-controls="home-group-hire-3d"
                            onClick={() => toggleSection('office_hire')}
                            className="nav-item-pixel w-full"
                            style={{ padding: '5px 8px' }}
                          >
                            <i className="fa-solid fa-user-plus text-[10.5px] w-4 text-center" style={{ color: 'var(--accent)' }} />
                            <span className="text-[11px] flex-1">Hire Employee</span>
                            <i className={`fa-solid fa-chevron-right home-organizer-chevron ${isSectionOpen('office_hire') ? 'expanded' : ''} text-[8px]`} style={{ color: 'var(--charcoal-3)' }} />
                          </button>
                          <div id="home-group-hire-3d" className={`home-collapse-grid ${isSectionOpen('office_hire') ? 'open' : ''}`}>
                            <div className="home-collapse-inner space-y-1 pt-1">
                              {employees.map(([key, item]) => (
                                <button
                                  key={key}
                                  type="button"
                                  className={`item-card w-full py-1.5 px-2 ${selectedType === key ? 'active' : ''}`}
                                  onClick={() => (selectedType === key ? onSelectType(null) : onHireClick(key))}
                                >
                                  <div className="item-icon" style={{ width: 26, height: 26 }}>
                                    <i className={`fa-solid ${item.icon} text-[10px]`} />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--charcoal)' }}>{item.name}</div>
                                    <div className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>{item.role}</div>
                                  </div>
                                  <i className={`fa-solid ${selectedType === key ? 'fa-xmark' : 'fa-plus'} text-[9.5px]`} style={{ color: 'var(--charcoal-3)' }} />
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                      {onEnterCustomize && (
                        <button
                          type="button"
                          onClick={onEnterCustomize}
                          className="nav-item-pixel w-full"
                          style={{ padding: '5px 8px' }}
                        >
                          <i className="fa-solid fa-couch text-[10.5px] w-4 text-center" style={{ color: 'var(--charcoal-3)' }} />
                          <span className="text-[11px] truncate flex-1">Customize Layout</span>
                        </button>
                      )}
                      {viewMode === '2d' && onToggleZones && (
                        <button
                          type="button"
                          data-testid="zones-toggle-btn"
                          aria-pressed={zonesVisible}
                          onClick={onToggleZones}
                          className={`nav-item-pixel w-full ${zonesVisible ? 'active' : ''}`}
                          style={{ padding: '5px 8px' }}
                          title="Show or hide architectural room zone overlays (2D floorplan only)"
                        >
                          <i className="fa-solid fa-layer-group text-[10.5px] w-4 text-center" style={{ color: zonesVisible ? 'var(--accent)' : 'var(--charcoal-3)' }} />
                          <span className="text-[11px] truncate flex-1">2D Room Zones</span>
                          <span className="text-[9px] font-mono" style={{ color: zonesVisible ? '#fdba74' : 'var(--charcoal-3)' }}>
                            {zonesVisible ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* B–E: Agent Workspace, Capabilities, Workspace, Settings */}
                  {HOME_NAV_GROUPS.map((group) => {
                    const openSection = isSectionOpen(group.id);
                    const groupPrefix =
                      group.id === 'workspace_agents'
                        ? 'B'
                        : group.id === 'capabilities'
                          ? 'C'
                          : group.id === 'workspace'
                            ? 'D'
                            : 'E';
                    return (
                      <div
                        key={group.id}
                        className="space-y-0.5 pt-1 border-t"
                        style={{ borderColor: 'rgba(118, 88, 72, 0.18)' }}
                        onMouseEnter={() => handleSectionEnter(group.id)}
                        onMouseLeave={() => handleSectionLeave(group.id)}
                      >
                        <button
                          type="button"
                          aria-expanded={openSection}
                          aria-controls={`home-group-${group.id}`}
                          onClick={() => toggleSection(group.id)}
                          className="w-full flex items-center justify-between px-2 pb-0.5 text-[9px] font-semibold tracking-[0.14em] uppercase bg-transparent border-0 cursor-pointer"
                          style={{ color: 'var(--charcoal-3)', opacity: 0.9 }}
                        >
                          <span>{groupPrefix} · {group.title}</span>
                          <i className={`fa-solid fa-chevron-right home-organizer-chevron ${openSection ? 'expanded' : ''} text-[8px]`} />
                        </button>
                        <div id={`home-group-${group.id}`} className={`home-collapse-grid ${openSection ? 'open' : ''}`}>
                          <div className="home-collapse-inner space-y-0.5">
                            {group.items.map((item) => {
                              const isActive = activeHomeNav === item.id;
                              const badgeText =
                                item.id === 'approvals' && pendingApprovalsCount > 0
                                  ? String(pendingApprovalsCount)
                                  : item.id === 'inbox' && unreadInboxCount > 0
                                    ? String(unreadInboxCount)
                                    : item.id === 'processes' && activeProcessesCount > 0
                                      ? `${activeProcessesCount} live`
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
                                            : (item.id === 'terminals' && liveSessionsCount > 0) ||
                                                (item.id === 'processes' && activeProcessesCount > 0)
                                              ? 'rgba(52, 211, 153, 0.16)'
                                              : item.id === 'inbox' && unreadInboxCount > 0
                                                ? 'rgba(212, 98, 43, 0.22)'
                                                : 'rgba(255, 255, 255, 0.05)',
                                        color:
                                          item.id === 'approvals' && pendingApprovalsCount > 0
                                            ? '#e9d5ff'
                                            : (item.id === 'terminals' && liveSessionsCount > 0) ||
                                                (item.id === 'processes' && activeProcessesCount > 0)
                                              ? '#86efac'
                                              : item.id === 'inbox' && unreadInboxCount > 0
                                                ? '#fed7aa'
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
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="ceo-profile-card">
            <div className="ceo-avatar-badge">
              <i className="fa-solid fa-brain"></i>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[12px] font-bold truncate" style={{ color: 'var(--charcoal)' }}>Atlas (CEO)</span>
                <span
                  data-testid="surface-truth-pill"
                  className="text-[8.5px] font-mono px-1.5 py-0.5 rounded shrink-0"
                  title={surfaceDim.detail}
                  style={{
                    background: desktopRuntime ? 'rgba(52, 211, 153, 0.14)' : 'rgba(251, 191, 36, 0.16)',
                    color: desktopRuntime ? '#86efac' : '#fde68a',
                  }}
                >
                  {surfaceDim.valueText}
                </span>
              </div>
              <div
                data-testid="ceo-presence-status"
                className="text-[9.5px] font-mono flex items-center gap-1.5 mt-0.5"
                title={gatewayDim.detail}
                style={{ color: ceoPresence.color }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    background: ceoPresence.color,
                    boxShadow: ceoPresence.glow ? `0 0 6px ${ceoPresence.color}` : 'none',
                  }}
                  aria-hidden="true"
                ></span>
                <span className="truncate">{ceoPresence.label}</span>
              </div>
              <div className="text-[9px] font-mono truncate" style={{ color: 'var(--charcoal-3)' }} title={sidecarDim.detail}>
                Python Sidecar: {sidecarDim.valueText}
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
            <h3 className="panel-section-title">Furniture &amp; Fixtures</h3>
            <div className="text-[10px] font-mono mb-3" style={{ color: 'var(--charcoal-3)' }}>
              Click item → Click floor to place<br />
              Q/E ±15° · R/Shift+R ±45° · Scroll<br />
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
