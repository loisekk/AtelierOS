export interface SmartScreenRenderParams {
  mode: 'standby' | 'working';
  slot: number;
  role: string;
  agentName: string;
  simTimeHHMM: string;
  isConnected: boolean;
  logs: string[];
  animTick: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function getRoleAccent(role: string): { hex: string; soft: string; tag: string } {
  const r = role.toLowerCase();
  if (r.includes('frontend')) return { hex: '#38bdf8', soft: 'rgba(56,189,248,0.16)', tag: 'UI / REACT' };
  if (r.includes('backend')) return { hex: '#a78bfa', soft: 'rgba(167,139,250,0.16)', tag: 'API / CORE' };
  if (r.includes('qa')) return { hex: '#34d399', soft: 'rgba(52,211,153,0.16)', tag: 'QA / SUITE' };
  if (r.includes('research')) return { hex: '#2dd4bf', soft: 'rgba(45,212,191,0.16)', tag: 'RESEARCH' };
  if (r.includes('design')) return { hex: '#f472b6', soft: 'rgba(244,114,182,0.16)', tag: 'DESIGN' };
  if (r.includes('operation')) return { hex: '#fb923c', soft: 'rgba(251,146,60,0.16)', tag: 'OPS / DAG' };
  if (r.includes('chief') || r.includes('ceo')) return { hex: '#facc15', soft: 'rgba(250,204,21,0.16)', tag: 'EXEC HUB' };
  if (r.includes('reception')) return { hex: '#f59e0b', soft: 'rgba(245,158,11,0.16)', tag: 'FRONT DESK' };
  return { hex: '#818cf8', soft: 'rgba(129,140,248,0.16)', tag: 'ATELIER OS' };
}

/**
 * Draws a dim, moody AtelierOS desktop standby screen onto a 512x256 monitor canvas.
 * Never pitch-black: clearly distinguishes idle/vacant desks from active working UIs.
 */
export function renderStandbyMonitor(ctx: CanvasRenderingContext2D, p: SmartScreenRenderParams): void {
  const w = 512;
  const h = 256;

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0b101b');
  grad.addColorStop(0.55, '#111827');
  grad.addColorStop(1, '#161f30');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural radial contour
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.54, 72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.54, 112, -0.7, Math.PI + 0.7);
  ctx.stroke();

  // Top studio menu bar
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(0, 0, w, 28);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 12px Archivo, sans-serif';
  ctx.fillText('AtelierOS', 16, 18);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 12px "JetBrains Mono", monospace';
  const rightClock = p.simTimeHHMM || '09:00';
  ctx.fillText(rightClock, w - 54, 18);

  // Dim standby status pill
  drawRoundedRect(ctx, w * 0.5 - 52, 58, 104, 24, 12);
  ctx.fillStyle = 'rgba(100, 116, 139, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('STANDBY', w * 0.5, 74);

  // Center digital clock
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 44px Archivo, sans-serif';
  ctx.fillText(rightClock, w * 0.5, 134);

  // Occupant / desk identity footer
  const owner = p.agentName ? `${p.agentName} · ${p.role || 'Staff'}` : 'Open Workstation';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 15px Manrope, sans-serif';
  ctx.fillText(owner, w * 0.5, 168);

  // Subtle dock pills at bottom
  drawRoundedRect(ctx, w * 0.5 - 66, h - 34, 132, 18, 9);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fill();
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i === p.slot % 4 ? 'rgba(56, 189, 248, 0.45)' : 'rgba(148, 163, 184, 0.30)';
    ctx.beginPath();
    ctx.arc(w * 0.5 - 30 + i * 20, h - 25, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textAlign = 'left';
}

/**
 * Draws a crisp role-appropriate active dark-mode studio workspace on 512x256 canvas.
 * Includes an explicit `LOCAL PREVIEW` badge when offline so state remains transparent.
 */
export function renderWorkingMonitor(ctx: CanvasRenderingContext2D, p: SmartScreenRenderParams): void {
  const w = 512;
  const h = 256;
  const accent = getRoleAccent(p.role);
  const roleLower = p.role.toLowerCase();

  // Deep obsidian IDE gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#070b14');
  bg.addColorStop(1, '#0f1628');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Top chrome bar
  ctx.fillStyle = '#11192c';
  ctx.fillRect(0, 0, w, 30);
  const dotColors = ['#f87171', '#fbbf24', '#34d399'];
  dotColors.forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(16 + idx * 12, 15, 3.8, 0, Math.PI * 2);
    ctx.fill();
  });

  // Title + Role badge
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 12px Archivo, sans-serif';
  ctx.fillText(`${p.agentName || 'Agent'} — ${accent.tag}`, 62, 19);

  // Honest connection mode pill on right
  const badgeLabel = p.isConnected ? 'LIVE STREAM' : 'LOCAL PREVIEW';
  const badgeW = p.isConnected ? 88 : 102;
  drawRoundedRect(ctx, w - badgeW - 12, 6, badgeW, 18, 9);
  ctx.fillStyle = p.isConnected ? 'rgba(16, 185, 129, 0.22)' : 'rgba(245, 158, 11, 0.16)';
  ctx.fill();
  ctx.strokeStyle = p.isConnected ? '#10b981' : '#f59e0b';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = p.isConnected ? '#34d399' : '#fbbf24';
  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(badgeLabel, w - badgeW * 0.5 - 12, 18.5);
  ctx.textAlign = 'left';

  // Left sidebar explorer / navigation rail
  ctx.fillStyle = '#0b101d';
  ctx.fillRect(0, 30, 108, h - 50);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.beginPath();
  ctx.moveTo(108, 30);
  ctx.lineTo(108, h - 20);
  ctx.stroke();

  const sideItems = roleLower.includes('qa')
    ? ['specs/', 'e2e.py', 'unit.ts', 'trace.log']
    : roleLower.includes('research')
      ? ['corpus/', 'notes.md', 'graph.json', 'refs.bib']
      : roleLower.includes('design')
        ? ['frames/', 'tokens.css', 'type.otf', 'icons.svg']
        : roleLower.includes('reception')
          ? ['visitors', 'roster', 'rooms', 'alerts']
          : roleLower.includes('operation') || roleLower.includes('chief')
            ? ['cluster', 'dag-run', 'shifts', 'metrics']
            : ['src/', 'App.tsx', 'engine/', 'shader.ts'];

  sideItems.forEach((lbl, idx) => {
    const yy = 48 + idx * 24;
    if (idx === (p.animTick % sideItems.length)) {
      ctx.fillStyle = accent.soft;
      ctx.fillRect(6, yy - 13, 96, 18);
    }
    ctx.fillStyle = idx === 0 ? '#e2e8f0' : '#94a3b8';
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillText(lbl, 14, yy);
  });

  // Main editor / specialized pane (slot 0 primary vs slot 1 secondary inspector/terminal)
  const mainX = 120;
  const mainW = w - mainX - 14;
  if (p.slot === 1) {
    // Secondary Monitor: Live log stream / telemetry panel
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText('TERMINAL // OUTPUT STREAM', mainX, 48);

    const lines =
      p.logs.length > 0
        ? p.logs.slice(-6)
        : [
            `[preview] workspace session ready (${p.simTimeHHMM})`,
            `role=${p.role || 'Engineer'} status=active`,
            `renderer=camera-aware-throttled`,
            `telemetry: waiting for live task stream...`,
          ];

    lines.forEach((line, idx) => {
      ctx.fillStyle = idx === lines.length - 1 ? accent.hex : '#cbd5e1';
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText(`> ${line.slice(0, 44)}`, mainX, 74 + idx * 24);
    });

    // Activity sparkline bar graph
    for (let b = 0; b < 18; b++) {
      const barH = 8 + ((b * 13 + p.animTick * 7) % 24);
      ctx.fillStyle = b % 3 === 0 ? accent.hex : 'rgba(148, 163, 184, 0.35)';
      ctx.fillRect(mainX + b * 19, h - 34 - barH, 12, barH);
    }
  } else if (roleLower.includes('qa')) {
    // QA Suite Matrix UI
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 12px Archivo, sans-serif';
    ctx.fillText('Verification Matrix (Preview)', mainX, 48);

    const suites = ['Door Navigation', 'Glass Shaders', 'Autonomous Idle', 'Day/Night Pool'];
    suites.forEach((name, idx) => {
      const y = 66 + idx * 34;
      drawRoundedRect(ctx, mainX, y, mainW, 26, 6);
      ctx.fillStyle = '#131d33';
      ctx.fill();
      ctx.fillStyle = '#10b981';
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText('OK', mainX + 10, y + 17);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '500 12px Manrope, sans-serif';
      ctx.fillText(name, mainX + 42, y + 17);
    });
  } else if (roleLower.includes('research')) {
    // Research Citation Graph + Metrics
    const nodes = [
      { x: 170, y: 92 },
      { x: 255, y: 68 },
      { x: 350, y: 95 },
      { x: 230, y: 158 },
      { x: 335, y: 162 },
      { x: 430, y: 120 },
    ];
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)';
    ctx.lineWidth = 1.6;
    [
      [0, 1],
      [1, 2],
      [0, 3],
      [3, 4],
      [2, 4],
      [2, 5],
      [4, 5],
    ].forEach(([a, b]) => {
      ctx.beginPath();
      ctx.moveTo(nodes[a].x, nodes[a].y);
      ctx.lineTo(nodes[b].x, nodes[b].y);
      ctx.stroke();
    });
    nodes.forEach((n, idx) => {
      ctx.fillStyle = idx === (p.animTick % nodes.length) ? '#facc15' : '#2dd4bf';
      ctx.beginPath();
      ctx.arc(n.x, n.y, 7, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillText('Knowledge Embeddings · Sync Ready', mainX, h - 34);
  } else if (roleLower.includes('design')) {
    // Design System Artboards + Color Swatches
    const swatches = ['#38bdf8', '#a78bfa', '#f472b6', '#fb923c', '#34d399'];
    swatches.forEach((c, idx) => {
      drawRoundedRect(ctx, mainX + idx * 70, 50, 56, 36, 6);
      ctx.fillStyle = c;
      ctx.fill();
    });
    drawRoundedRect(ctx, mainX, 102, 175, 110, 8);
    ctx.fillStyle = '#141e33';
    ctx.fill();
    ctx.strokeStyle = accent.hex;
    ctx.stroke();
    drawRoundedRect(ctx, mainX + 190, 102, 175, 110, 8);
    ctx.fillStyle = '#141e33';
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 12px Archivo, sans-serif';
    ctx.fillText('HUD Layout v5', mainX + 18, 128);
    ctx.fillText('Token Scale', mainX + 208, 128);
  } else if (roleLower.includes('operation') || roleLower.includes('chief') || roleLower.includes('reception')) {
    // Operations / CEO / Reception Dashboard Grid
    const cards = [
      { k: 'AGENTS', v: '7 READY' },
      { k: 'SHIFT', v: p.simTimeHHMM },
      { k: 'ROOMS', v: '9 ACTIVE' },
      { k: 'BRAIN', v: 'ONLINE' },
    ];
    cards.forEach((c, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = mainX + col * 188;
      const cy = 50 + row * 78;
      drawRoundedRect(ctx, cx, cy, 174, 66, 8);
      ctx.fillStyle = '#121b2f';
      ctx.fill();
      ctx.strokeStyle = accent.soft;
      ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText(c.k, cx + 12, cy + 22);
      ctx.fillStyle = accent.hex;
      ctx.font = '700 18px Archivo, sans-serif';
      ctx.fillText(c.v, cx + 12, cy + 48);
    });
  } else {
    // Frontend / Backend Syntax-Highlighted Code Editor (Turion studio feel)
    const activeLine = p.animTick % 7;
    const codeRows: Array<Array<{ t: string; c: string }>> = [
      [{ t: 'export ', c: '#c084fc' }, { t: 'async function ', c: '#38bdf8' }, { t: 'syncPipeline() {', c: '#e2e8f0' }],
      [{ t: '  const ', c: '#c084fc' }, { t: 'state ', c: '#93c5fd' }, { t: '= await engine.read();', c: '#cbd5e1' }],
      [{ t: '  if ', c: '#c084fc' }, { t: '(!state.visible) ', c: '#fbbf24' }, { t: 'return suspend();', c: '#34d399' }],
      [{ t: '  return ', c: '#c084fc' }, { t: 'renderFrame(', c: '#38bdf8' }, { t: 'state.payload', c: '#a78bfa' }, { t: ');', c: '#e2e8f0' }],
      [{ t: '}', c: '#e2e8f0' }],
      [{ t: '// Camera-aware texture cache active', c: '#64748b' }],
      [{ t: 'status: ', c: '#94a3b8' }, { t: '"READY"', c: '#34d399' }],
    ];

    codeRows.forEach((tokens, idx) => {
      const yy = 54 + idx * 24;
      if (idx === activeLine) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
        ctx.fillRect(mainX - 4, yy - 14, mainW + 4, 20);
      }
      ctx.fillStyle = '#475569';
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.fillText(String(idx + 1).padStart(2, '0'), mainX, yy);

      let curX = mainX + 24;
      for (const tok of tokens) {
        ctx.fillStyle = tok.c;
        ctx.fillText(tok.t, curX, yy);
        curX += ctx.measureText(tok.t).width;
      }
    });
  }

  // Bottom status bar
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, h - 20, w, 20);
  ctx.fillStyle = accent.hex;
  ctx.fillRect(0, h - 20, 68, 20);
  ctx.fillStyle = '#050810';
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('ACTIVE', 13, h - 6);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`UTF-8 · ${p.role || 'Workstation'} · ${p.simTimeHHMM}`, 82, h - 6);
}
