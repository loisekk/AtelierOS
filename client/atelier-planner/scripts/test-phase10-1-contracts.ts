import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  derivePerformanceMode,
  getPerformancePolicy,
  PerformanceGovernor,
} from '../src/features/simulation/PerformanceGovernor';
import {
  formatTruncationBanner,
  TerminalFlowController,
} from '../src/features/workspace/terminalFlowControl';
import {
  filterShortcuts,
  SHORTCUT_CATALOG,
} from '../src/features/workspace/shortcutCatalog';
import { buildAutoRoomActivityCard } from '../src/features/workspace/projectorActivity';
import { parseOfficeNlIntent } from '../src/features/workspace/voice/voiceCommands';

// 1. PerformanceGovernor priority & transition rules
assert.equal(
  derivePerformanceMode({ activeWorkspace: 'office_home', modalOpen: false, documentHidden: false, windowMinimized: false }),
  'office_interactive',
);
assert.equal(
  derivePerformanceMode({ activeWorkspace: 'terminals', modalOpen: false, documentHidden: false, windowMinimized: false }),
  'workspace_foreground',
);
assert.equal(
  derivePerformanceMode({ activeWorkspace: 'processes', modalOpen: true, documentHidden: false, windowMinimized: false }),
  'workspace_foreground',
);
assert.equal(
  derivePerformanceMode({ activeWorkspace: 'office_home', modalOpen: true, documentHidden: false, windowMinimized: false }),
  'modal_interaction',
);
assert.equal(
  derivePerformanceMode({ activeWorkspace: 'office_home', modalOpen: false, documentHidden: true, windowMinimized: false }),
  'background_hidden',
);
assert.equal(
  derivePerformanceMode({ activeWorkspace: 'terminals', modalOpen: false, documentHidden: false, windowMinimized: true }),
  'background_hidden',
);

const fgPolicy = getPerformancePolicy('workspace_foreground');
assert.equal(fgPolicy.allowOfficeSimulation, false);
assert.equal(fgPolicy.allowOfficeRendering, false);
assert.equal(fgPolicy.allowBrainAnimation, false);
assert.equal(fgPolicy.allowAmbientAnimations, false);

const gov = new PerformanceGovernor();
const seen: string[] = [];
const unsub = gov.subscribe((p, prev) => seen.push(`${prev}->${p.mode}`));
gov.updateInputs({ activeWorkspace: 'terminals' });
gov.updateInputs({ activeWorkspace: 'terminals' }); // duplicate ignored
gov.updateInputs({ windowMinimized: true });
gov.updateInputs({ windowMinimized: false, activeWorkspace: 'office_home' });
unsub();
assert.deepEqual(seen, [
  'office_interactive->workspace_foreground',
  'workspace_foreground->background_hidden',
  'background_hidden->office_interactive',
]);

// 2. TerminalFlowController watermark hysteresis & batched acks
const pauseEvents: boolean[] = [];
const fc = new TerminalFlowController(
  { highWatermarkBytes: 100, lowWatermarkBytes: 30, ackIntervalBytes: 40 },
  (p) => pauseEvents.push(p),
);
const cb1 = fc.enqueueWrite(20);
assert.equal(cb1, undefined, 'small write should not allocate ack callback');
const cb2 = fc.enqueueWrite(30); // total 50 -> crosses ackInterval 40
assert.equal(typeof cb2, 'function');
assert.equal(fc.isPaused(), false);
const cb3 = fc.enqueueWrite(60); // total 110 -> crosses highWatermark 100
assert.equal(fc.isPaused(), true);
assert.equal(typeof cb3, 'function');
cb2?.(); // drains 50 -> pending 60 (still above low 30)
assert.equal(fc.isPaused(), true);
cb3?.(); // drains 60 -> pending 0 (below low 30)
cb3?.(); // idempotent double-call
assert.equal(fc.isPaused(), false);
assert.equal(fc.getPendingBytes(), 0);
assert.deepEqual(pauseEvents, [true, false]);
assert.ok(formatTruncationBanner(2048).includes('2.0 KiB'));

// 3. Shortcuts catalog integrity & search
const shortcutIds = new Set(SHORTCUT_CATALOG.map((s) => s.id));
assert.equal(shortcutIds.size, SHORTCUT_CATALOG.length, 'shortcut IDs must be unique');
assert.ok(filterShortcuts(SHORTCUT_CATALOG, 'voice').some((s) => s.keys.includes('Ctrl + Alt + Space')));
assert.ok(filterShortcuts(SHORTCUT_CATALOG, 'labels').some((s) => s.keys === 'L'));

// 4. Auto room projector cards: redaction, rotation, idle returns null
assert.equal(
  buildAutoRoomActivityCard({
    roomLabel: 'Agent Space',
    roomAgents: [{ id: 'a1', displayName: 'Ada', role: 'Engineer', state: 'idle', runtimeAdapter: 'opencode', deskItemId: 'd1' }],
    tasks: [],
    sessions: [],
    rotationTick: 0,
    recentAudit: [],
  }),
  null,
);
const card0 = buildAutoRoomActivityCard({
  roomLabel: 'Agent Space',
  roomAgents: [{ id: 'a1', displayName: 'Ada', role: 'Engineer', state: 'working', runtimeAdapter: 'opencode', deskItemId: 'd1' }],
  tasks: [{ id: 't1', title: 'Fix token sk-1234567890abcdef12345', status: 'doing', ownerAgentId: 'a1', priority: 1, resultSummary: 'Done Bearer abcdefghijklmnop', verificationSummary: 'Tests: passed', changedFilesCount: 3 }],
  sessions: [{ sessionId: 's1', adapterId: 'opencode', state: 'running', workspaceRoot: 'C:/repo/demo', pid: 4242, agentId: 'a1' }],
  rotationTick: 0,
  recentAudit: ['[10:00:00] Started run'],
});
assert.ok(card0 && card0.pageIndex === 0);
assert.ok(!card0.rows.some((r) => r.text.includes('sk-1234567890abcdef12345')), 'projector must redact secrets');
const card1 = buildAutoRoomActivityCard({
  roomLabel: 'Agent Space',
  roomAgents: [{ id: 'a1', displayName: 'Ada', role: 'Engineer', state: 'working', runtimeAdapter: 'opencode', deskItemId: 'd1' }],
  tasks: [{ id: 't1', title: 'Build feature', status: 'doing', ownerAgentId: 'a1', priority: 1, changedFilesCount: 3 }],
  sessions: [{ sessionId: 's1', adapterId: 'opencode', state: 'running', workspaceRoot: 'C:/repo/demo', pid: 4242, agentId: 'a1' }],
  rotationTick: 1,
  recentAudit: ['[10:00:00] Running tests'],
});
assert.ok(card1 && card1.pageIndex === 1 && card1.rows.some((r) => r.text.includes('Changed files: 3')));

// 5. Natural-language office intent parser (no silent permissions/auto-create)
assert.deepEqual(parseOfficeNlIntent('Atlas, create a new research agent'), {
  kind: 'open_create_agent_draft',
  suggestedRoleType: 'research_desk',
  suggestedName: 'Research Agent',
});
assert.deepEqual(parseOfficeNlIntent('switch to 2d'), { kind: 'switch_mode', mode: '2d' });
assert.deepEqual(parseOfficeNlIntent('hide room labels'), { kind: 'toggle_room_labels', visible: false });
assert.deepEqual(parseOfficeNlIntent('open terminal'), { kind: 'open_route', route: 'terminals' });
assert.deepEqual(parseOfficeNlIntent('show active agents'), { kind: 'show_active_agents' });
assert.equal(parseOfficeNlIntent('explain how this parser works'), null);

// 6. Static UI source contract checks
const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const topBarSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/TopBar.tsx'), 'utf8');
assert.ok(!topBarSrc.includes('>Export<'), 'Export button removed from TopBar');
assert.ok(!topBarSrc.includes('>Fire<'), 'Fire button removed from TopBar');
assert.ok(!topBarSrc.includes('>Brand<'), 'Brand swatch moved out of TopBar');
assert.ok(topBarSrc.includes('Room Labels'), 'TopBar label toggle explicitly targets Room Labels');
assert.ok(topBarSrc.includes('onEnsureCliProbe'), 'TopBar triggers on-demand CLI probe when Usage opens');

const leftPanelSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/LeftPanel.tsx'), 'utf8');
assert.ok(leftPanelSrc.includes('office_rooms: false'), 'Studio Rooms must default collapsed');

const appSrc = fs.readFileSync(path.join(srcRoot, 'app/App.tsx'), 'utf8');
assert.ok(appSrc.includes('OfficeCommandComposer'), 'OfficeCommandComposer mounted in App');
assert.ok(!appSrc.includes('}, 12_000);'), 'App must not run a passive startup CLI probe timer');
assert.ok(appSrc.includes("labelsVisible={activeWorkspace === 'office_home' && !ceoViewActive"), 'Agent labels decoupled from Room Labels');
assert.ok(!appSrc.includes('fa-paper-plane text-[10px]"></i></button>'), 'Dollhouse toolbar button removed');
assert.ok(!appSrc.includes('fa-crosshairs'), 'Crosshairs toolbar button removed');

const brainSrc = fs.readFileSync(path.join(srcRoot, 'features/canvas/brain/NeuralBrainCore.ts'), 'utf8');
assert.ok(brainSrc.includes('BASE_SCALE = 1.15'), 'Central brain scaled +15%');

const inboxSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/InboxWorkspace.tsx'), 'utf8');
assert.ok(inboxSrc.includes('<details') && inboxSrc.includes('inbox-raw-details'), 'Inbox raw JSON tucked in collapsible details');

const intSrc = fs.readFileSync(path.join(srcRoot, 'features/workspace/components/IntegrationsCenterPanel.tsx'), 'utf8');
for (const tabLabel of ['Apps & Services', 'AI Providers', 'Keys & Secrets', 'AI Tools']) {
  assert.ok(intSrc.includes(tabLabel), `Integrations tab missing: ${tabLabel}`);
}

console.log('PASS: test-phase10-1-contracts');
