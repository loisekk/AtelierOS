import React from 'react';

export type ViewKey = 'office' | 'ceo' | 'command' | 'knowledge' | 'top' | '2d';
export type ViewMode = '3d' | '2d';

export const TopBar: React.FC<{ 
  view: ViewKey; viewMode: ViewMode; setView: (v: ViewKey, origin?: { x: number; y: number }) => void;
  brandColor: string; setBrandColor: (c: string) => void;
  toggleFire: () => void; fireActive: boolean;
  openExport: () => void; openHelp: () => void;
  openSettings: () => void;
  openDispatch: () => void;
  isListening: boolean;
  toggleListening: () => void;
  labelsVisible: boolean;
  toggleLabels: () => void;
  fullscreen2d?: boolean;
  toggleFullscreen2d?: () => void;
}> = ({ view, viewMode, setView, brandColor, setBrandColor, toggleFire, fireActive, openExport, openHelp, openSettings, openDispatch, isListening, toggleListening, labelsVisible, toggleLabels, fullscreen2d = false, toggleFullscreen2d }) => {
  // Phase 14 — 2D is a PRESENTATION mode, not a camera rig: the button swaps
  // renderers; Office/CEO/Cmd are 3D rigs (clicking any of them from 2D
  // returns to 3D at that rig). 'top' (ortho dollhouse) remains a valid rig —
  // reachable via the HUD Fly button / LeftPanel — but the chip now means 2D.
  return (
    // Phase 13 G — fully transparent top bar: floating glass chips, no bar background.
    // The 3D office canvas runs behind it (full-bleed stage).
    <header className="topbar-glass">
      <div className="glass-chip">
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center"
          style={{
            background: 'linear-gradient(135deg, var(--accent), #7c3aed)',
            boxShadow: '0 4px 12px rgba(212, 98, 43, 0.35)',
          }}
        >
          <i className="fa-solid fa-brain text-white text-lg"></i>
        </div>
        <div>
          <div className="font-display font-bold text-[15px] leading-none" style={{ color: 'var(--charcoal)' }}>AtelierOS</div>
          <div className="text-[9px] tracking-[0.18em] uppercase mt-0.5" style={{ color: 'var(--charcoal-3)' }}>AI Company OS</div>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <button className="btn btn-accent" onClick={openDispatch}>
          <i className="fa-solid fa-paper-plane text-[11px]"></i>
          <span>Dispatch Task</span>
        </button>

        <div className="glass-chip">
          <button
            className={`btn ${isListening ? 'active' : ''}`}
            style={{ border: 'none', background: isListening ? 'var(--danger)' : 'transparent', color: isListening ? 'white' : 'var(--charcoal)', boxShadow: isListening ? '0 4px 12px rgba(220, 38, 38, 0.3)' : 'none' }}
            onClick={toggleListening}
          >
            <i className={`fa-solid ${isListening ? 'fa-wave-square' : 'fa-microphone'} text-[11px]`}></i>
            <span>{isListening ? 'Listening...' : 'Speak'}</span>
          </button>
        </div>

        <div className="glass-chip">
          {([
            ['office', 'fa-building', 'Office'],
            ['ceo', 'fa-brain', 'CEO Brain'],
            ['2d', 'fa-vector-square', '2D'],
            ['top', 'fa-cube', '3D'],
          ] as const).map(([v, icon, label]) => {
            const is2D = v === '2d';
            const is3D = v === 'top';
            const isAct = is2D ? viewMode === '2d' : is3D ? viewMode === '3d' : view === v && viewMode === '3d';
            const clickTarget = is2D ? '2d' : is3D ? 'office' : v;
            
            return (
              <button
                key={v}
                data-testid={is2D ? 'mode-2d-btn' : is3D ? 'mode-3d-btn' : undefined}
                className={is2D && isAct ? 'btn-mode-2d-active' : ''}
                style={{
                  padding: '5px 11px',
                  border: 'none',
                  background: is2D && isAct ? '#7c3aed' : isAct ? (v === 'ceo' ? '#7c3aed' : 'var(--accent)') : 'transparent',
                  color: isAct ? '#ffffff' : v === 'ceo' ? '#c084fc' : 'var(--charcoal-2)',
                  fontSize: '11px',
                  borderRadius: '7px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  transition: 'all 0.2s',
                  boxShadow: is2D && isAct
                    ? '0 2px 10px rgba(124, 58, 237, 0.5)'
                    : isAct
                      ? '0 2px 10px rgba(212, 98, 43, 0.42)'
                      : 'none',
                }}
                onClick={(e) => setView(clickTarget, { x: e.clientX, y: e.clientY })}
              >
                <i className={`fa-solid ${icon} text-[10px]`}></i> {label}
              </button>
            );
          })}
        </div>

        <div className="glass-chip">
          <span className="text-[11px] font-medium" style={{ color: 'var(--charcoal-3)' }}>Brand</span>
          <div className="w-6 h-6 rounded-md border-2 cursor-pointer transition-transform hover:scale-110" style={{ background: brandColor, borderColor: 'var(--charcoal-3)' }} onClick={() => {
            const c = prompt("Enter color hex:", brandColor);
            if (c) setBrandColor(c);
          }}></div>
        </div>

        <div className="glass-chip">
          <button
            data-testid="labels-toggle-btn"
            aria-pressed={labelsVisible}
            className={`btn ${labelsVisible ? 'active' : ''}`}
            onClick={toggleLabels}
            style={{
              border: 'none',
              background: labelsVisible ? 'rgba(124, 58, 237, 0.86)' : 'transparent',
              color: labelsVisible ? '#ffffff' : 'var(--charcoal-3)',
              boxShadow: 'none',
            }}
            title={labelsVisible ? 'Hide room labels' : 'Show room labels'}
          >
            <i className={`fa-solid ${labelsVisible ? 'fa-tags' : 'fa-eye-slash'} text-[11px]`}></i>
            <span>Labels</span>
          </button>
          {toggleFullscreen2d && (
            <button
              data-testid="fullscreen-toggle-btn"
              aria-label={fullscreen2d ? 'Exit Full Screen' : 'Full Screen'}
              aria-pressed={fullscreen2d}
              className={`btn btn-icon ${fullscreen2d ? 'active' : ''}`}
              onClick={toggleFullscreen2d}
              style={{
                border: 'none',
                background: fullscreen2d ? '#7c3aed' : 'transparent',
                color: fullscreen2d ? '#fff' : undefined,
                boxShadow: 'none',
              }}
              title={fullscreen2d ? 'Exit Full Screen (F)' : 'Lock Full Screen Frame (F)'}
            >
              <i className={`fa-solid ${fullscreen2d ? 'fa-compress' : 'fa-expand'} text-[11px]`}></i>
            </button>
          )}
          <button className={`btn ${fireActive ? 'active' : ''}`} onClick={toggleFire} style={{ border: 'none', background: 'transparent', boxShadow: 'none' }}>
            <i className="fa-solid fa-route text-[11px]"></i><span>Fire</span>
          </button>
          <button className="btn btn-primary" onClick={openExport}><i className="fa-solid fa-file-arrow-down text-[11px]"></i><span>Export</span></button>
          <button className="btn btn-icon" onClick={openHelp}><i className="fa-solid fa-keyboard text-[11px]"></i></button>
          <button className="btn btn-icon" onClick={openSettings} title="Settings"><i className="fa-solid fa-gear text-[11px]"></i></button>
        </div>
      </div>
    </header>
  );
};