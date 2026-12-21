import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  sanitizeAppearancePreferences,
} from '../src/features/workspace/appearanceSettings';
import { resolveProviderLogoKind } from '../src/features/workspace/providerLogoModel';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(rootDir, 'src');

// 1. Default Typography: JetBrains Mono (fresh install + missing field + preserve explicit user choice)
assert.equal(DEFAULT_APPEARANCE_PREFERENCES.interfaceFont, 'jetbrains_mono');
assert.equal(DEFAULT_APPEARANCE_PREFERENCES.monoFont, 'jetbrains_mono');
assert.equal(sanitizeAppearancePreferences(null).interfaceFont, 'jetbrains_mono');
assert.equal(sanitizeAppearancePreferences({}).interfaceFont, 'jetbrains_mono');
assert.equal(sanitizeAppearancePreferences({ density: 'compact' }).interfaceFont, 'jetbrains_mono');
assert.equal(sanitizeAppearancePreferences({ interfaceFont: 'invalid_font' }).interfaceFont, 'jetbrains_mono');
assert.equal(sanitizeAppearancePreferences({ interfaceFont: 'manrope' }).interfaceFont, 'manrope');
assert.equal(sanitizeAppearancePreferences({ interfaceFont: 'archivo' }).interfaceFont, 'archivo');
assert.equal(sanitizeAppearancePreferences({ interfaceFont: 'system' }).interfaceFont, 'system');

const cssSrc = fs.readFileSync(path.join(srcRoot, 'styles/index.css'), 'utf8');
assert.ok(cssSrc.includes("--font-ui: 'JetBrains Mono'"), '--font-ui must default to JetBrains Mono');
assert.ok(cssSrc.includes("--font-mono: 'JetBrains Mono'"), '--font-mono must default to JetBrains Mono');

const fontsCss = fs.readFileSync(path.join(srcRoot, 'styles/fonts.css'), 'utf8');
assert.ok(fontsCss.includes('jetbrains-mono-latin-400-normal.woff2'), 'JetBrains Mono 400 must be locally bundled');
assert.ok(fontsCss.includes('jetbrains-mono-latin-700-normal.woff2'), 'JetBrains Mono 700 must be locally bundled');

// 2. Official local provider logos (Antigravity & Codex)
assert.equal(resolveProviderLogoKind('agy'), 'antigravity');
assert.equal(resolveProviderLogoKind('antigravity_cli'), 'antigravity');
assert.equal(resolveProviderLogoKind('codex'), 'codex');
assert.equal(resolveProviderLogoKind('openai_codex'), 'codex');
assert.equal(resolveProviderLogoKind('opencode'), null);
assert.ok(fs.existsSync(path.join(srcRoot, 'assets/logos/antigravity-icon.svg')));
assert.ok(fs.existsSync(path.join(srcRoot, 'assets/logos/codex-icon.svg')));
for (const rel of [
  'features/workspace/components/UsagePopover.tsx',
  'features/workspace/components/ActiveSessionsPopover.tsx',
  'features/workspace/components/CliModelPicker.tsx',
  'features/workspace/components/IntegrationsCenterPanel.tsx',
  'features/workspace/components/AgentModal.tsx',
  'features/workspace/components/AgentInspectorView.tsx',
  'features/workspace/components/RuntimeTerminalWorkspace.tsx',
]) {
  assert.ok(fs.readFileSync(path.join(srcRoot, rel), 'utf8').includes('ProviderLogo'), `ProviderLogo missing in ${rel}`);
}

// 3. Portal-mounted TopBar popovers (never clipped by .topbar-scroll overflow-x: auto)
const usageSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/UsagePopover.tsx'), 'utf8');
assert.ok(usageSrc.includes('createPortal('), 'UsagePopover must portal to document.body');
const sessionsSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/ActiveSessionsPopover.tsx'), 'utf8');
assert.ok(sessionsSrc.includes('createPortal('), 'ActiveSessionsPopover must portal to document.body');
const topBarSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/TopBar.tsx'), 'utf8');
assert.ok(topBarSrc.includes('ActiveSessionsPopover'), 'TopBar must render ActiveSessionsPopover');
assert.ok(topBarSrc.includes('createPortal('), 'TopBar voice & time popovers must portal to document.body');

// 4. Valid agent_messages.message_type & no invalid 'instruction'/'note'/'operator_message'
const composerSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/OfficeCommandComposer.tsx'), 'utf8');
assert.ok(!composerSrc.includes("messageType: 'instruction'"), 'OfficeCommandComposer must not emit invalid messageType instruction');
assert.ok(composerSrc.includes("messageType: 'direct_message'"), 'OfficeCommandComposer must emit direct_message');
const workbenchSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/AgentWorkbench.tsx'), 'utf8');
assert.ok(!workbenchSrc.includes("messageType: 'note'"), 'AgentWorkbench must not emit invalid messageType note');
const inboxSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/InboxWorkspace.tsx'), 'utf8');
assert.ok(!inboxSrc.includes("messageType: 'operator_message'"), 'InboxWorkspace must not emit invalid messageType operator_message');

// 5. ConPTY FIFO input queue, Tauri Channel streaming, shell selector, Shift+Insert, %USERPROFILE% default, ACP missing recovery
const termSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/RuntimeTerminalWorkspace.tsx'), 'utf8');
assert.ok(termSrc.includes('streamConptyTerminalOutput'), 'Terminal must use Tauri Channel streaming');
assert.ok(termSrc.includes('drainInputQueue'), 'Terminal must serialize keyboard input in FIFO order');
assert.ok(termSrc.includes('shell-profile-select'), 'Terminal must offer shell profile selector');
assert.ok(termSrc.includes("ev.key === 'Insert'"), 'Terminal must support Shift+Insert paste');
assert.ok(!termSrc.includes("activeProjectRoot?.trim() || '.'"), 'Terminal must not default cwd to dot');
assert.ok(termSrc.includes('acp-missing-session-recovery'), 'Terminal must expose ACP missing-session recovery panel');
assert.ok(termSrc.includes("'JetBrains Mono'"), 'Terminal font must default to JetBrains Mono');

const libRs = fs.readFileSync(path.join(rootDir, 'src-tauri/src/lib.rs'), 'utf8');
assert.ok(libRs.includes('fn resolve_user_home_workspace'), 'Rust must resolve %USERPROFILE% home workspace');
assert.ok(libRs.includes('runtime_stream_terminal_output'), 'Rust must register Channel streaming command');
assert.ok(libRs.includes('tauri::ipc::Channel'), 'Rust must use tauri::ipc::Channel');

// 6. Phase 10.2 Follow-Up (P10.2-FU-01..07) contracts
assert.ok(termSrc.includes('tab-cli-tui-mode'), 'Terminal must distinguish Mode B CLI TUI tab');
assert.ok(termSrc.includes('cli-tui-launcher-grid'), 'Terminal must expose truthful CLI launcher catalogue');
assert.ok(termSrc.includes('term.onBinary'), 'Terminal must forward binary VT / mouse input');
assert.ok(termSrc.includes('term.onTitleChange'), 'Terminal must handle OSC title updates');

const appSrc = fs.readFileSync(path.join(srcRoot, 'app/App.tsx'), 'utf8');
assert.ok(!appSrc.includes('data-testid="office-bottom-hud"'), 'Redundant bottom HUD bar must be removed');
assert.ok(appSrc.includes('onStartMeeting={handleStartMeeting}'), 'TopBar must receive canonical Start Standup handler');
assert.ok(appSrc.includes('immersive-3d-active'), 'App must support immersive 3D focus mode');
assert.ok(appSrc.includes('immersive-3d-hint'), 'Immersive 3D mode may show transient exit hint');
assert.ok(appSrc.includes('fallbackWorkspaceRoot: activeProjectRoot.trim() || desktopInfoRef.current?.defaultWorkspaceRoot'), 'New employee-linked agents must default to USERPROFILE');

const standupIdx = topBarSrc.indexOf('topbar-standup-btn');
const officeIdx = topBarSrc.indexOf("'office', 'fa-building', 'Office'");
assert.ok(standupIdx > 0 && officeIdx > standupIdx, 'Start Standup must sit immediately LEFT of Office button in TopBar');

const leftPanelSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/LeftPanel.tsx'), 'utf8');
assert.ok(leftPanelSrc.includes('2D Room Zones') && leftPanelSrc.includes("viewMode === '2d' && onToggleZones"), 'Toggle Room Zones relocated into LeftPanel for 2D only');

const rightPanelSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/RightPanel.tsx'), 'utf8');
assert.ok(rightPanelSrc.includes('status-cognitive-engine'), 'System & Studio Status must display truthful Cognitive Engine status');
assert.ok(rightPanelSrc.includes('status-seat-count'), 'System & Studio Status must display canonical Seats Placed count');
assert.ok(rightPanelSrc.includes('status-transcripts-toggle'), 'System & Studio Status must provide lazy-loaded transcripts drawer');
assert.ok(rightPanelSrc.includes("activeAgent.runtimeAdapter.toLowerCase() === 'shell'"), 'DispatchTaskCard must block shell-only agents');

assert.ok(composerSrc.includes('composer-attach-context-btn'), 'Composer must unify attachments into Attach Context');
assert.ok(!composerSrc.includes('composer-attach-folder-btn'), 'Duplicate standalone Attach Folder button must be removed');
assert.ok(!composerSrc.includes('composer-attach-file-btn'), 'Duplicate standalone Attach File button must be removed');

const p4Contracts = fs.readFileSync(path.join(srcRoot, 'features/workspace/phase4Contracts.ts'), 'utf8');
assert.ok(p4Contracts.includes("fallbackWorkspaceRoot = ''"), 'buildRuntimeAgentInputFromEmployee must not default to dot');

const cssPixel = fs.readFileSync(path.join(srcRoot, 'styles/pixel-theme.css'), 'utf8');
assert.ok(cssPixel.includes('.workspace-full.immersive-3d-active .topbar-glass'), 'Immersive 3D CSS must hide chrome');

const workbenchCheck = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/AgentWorkbench.tsx'), 'utf8');
assert.ok(workbenchCheck.includes('workbench-failed-reason'), 'AgentWorkbench must surface truthful failed reason');
assert.ok(!workbenchCheck.includes("setFormWorkspace(selectedAgent?.workspaceRoot || '.')"), 'AgentWorkbench must not default workspace to dot');

// 7. P10.2-FINAL-01..06: Single viewport pool, maximize/restore, session deletion/archive, ACP UX, Inspector correlation
import { classifySessionLifecycleState } from '../src/features/workspace/phase4Contracts';
assert.equal(
  classifySessionLifecycleState({ dbStatus: 'closed', processState: 'killed', liveActive: false, exitCode: 1, terminationReason: 'user_terminated' }).kind,
  'closed',
  'Operator-terminated Win32 process with exit 1 must classify as closed/stopped, not failed crash',
);
assert.equal(
  classifySessionLifecycleState({ dbStatus: 'closed', liveActive: false, exitCode: 1, terminationReason: 'operator_terminated' }).kind,
  'closed',
  'Operator-terminated session must classify as closed',
);
assert.equal(
  classifySessionLifecycleState({ dbStatus: 'crashed', liveActive: false, exitCode: 1 }).kind,
  'failed',
  'Crashed session with exit 1 must still classify truthfully as failed',
);

assert.ok(termSrc.includes('termPoolRef'), 'Terminal must pool per-session xterm instances instead of wiping one shared buffer');
assert.ok(termSrc.includes('terminal-maximize-btn'), 'Terminal must expose Maximize/Restore control');
assert.ok(termSrc.includes('clear-finished-sessions-btn'), 'Terminal must expose Clear Finished Sessions overflow action');
assert.ok(termSrc.includes('session-remove-confirm-bar'), 'Terminal must require explicit confirmation for Stop & Remove / Delete');
assert.ok(termSrc.includes('acp-empty-setup'), 'Mode C ACP must provide beginner-friendly empty setup state');
assert.ok(termSrc.includes('AcpEventStreamView'), 'Mode C ACP must render structured events instead of raw JSON dumps');
assert.ok(termSrc.includes('agent-console-'), 'Standalone Mode B/C launches must not overwrite agent-workspace-console');
assert.ok(!termSrc.includes("activeProjectRoot?.trim() || '.'"), 'Terminal must never default cwd to dot');
assert.ok(fs.existsSync(path.join(srcRoot, 'features/workspace/components/AcpEventStreamView.tsx')));

const stageHostSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/WorkspaceStageHost.tsx'), 'utf8');
assert.ok(stageHostSrc.includes('workspace-stage-maximized'), 'WorkspaceStageHost must support terminal maximize layout');
assert.ok(stageHostSrc.includes("if (effectiveRoute === 'terminals') return;"), 'WorkspaceStageHost must not steal Escape inside terminals');

const inspSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/AgentInspectorView.tsx'), 'utf8');
assert.ok(inspSrc.includes('inspector-state-dimensions'), 'Inspector must show separate canonical state dimensions');
assert.ok(inspSrc.includes('Grouped by Incident'), 'Inspector must group related operational alerts');
assert.ok(inspSrc.includes('showAllAgentEvents'), 'Inspector must scope events strictly by canonical IDs with opt-in toggle');
assert.ok(inspSrc.includes("toStatus ?? '').toLowerCase() === 'cancelled'"), 'Inspector must suppress legacy task.failed events for cancelled tasks');
assert.ok(inspSrc.includes('loadSeqRef'), 'Inspector must guard against stale Syncing indicators');

assert.ok(libRs.includes('db_delete_runtime_session'), 'Rust must expose safe local session delete command');
assert.ok(libRs.includes('db_archive_runtime_session'), 'Rust must expose session archive command');
assert.ok(libRs.includes('db_clear_finished_runtime_sessions'), 'Rust must expose clear finished sessions command');
assert.ok(libRs.includes('ensure_runtime_agent_with_identity_conn'), 'Rust terminal launch must not clobber existing agent adapter');

console.log('PASS: test-phase10-2-contracts');
