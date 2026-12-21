import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAgentBadgeViewModels } from '../src/features/workspace/agentBadgeModel';
import { hitTestWorldPoint } from '../src/features/office2d/renderer/hitTest';
import {
  classifyInboxChannel,
  parseCheckerReviewFromTask,
  parseProjectorBindings,
  PROJECTOR_BINDINGS_SETTING_KEY,
  serializeProjectorBindings,
  type InboxItemRecord,
  type SubagentActivationRecord,
  type TaskRecord,
} from '../src/platform/orchestration';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRel = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8');

// 1. Projector binding serialization & read-only default
const serialized = serializeProjectorBindings({
  screen_hub_1: {
    displayId: 'screen_hub_1',
    roomId: 'command_hub',
    label: 'Command Display 1',
    sourceKind: 'agent_terminal',
    agentId: 'agent-ceo-root',
    sessionId: 'sess-1234',
    allowInput: false,
  },
});
const parsedBindings = parseProjectorBindings(serialized);
assert.equal(parsedBindings.screen_hub_1?.sourceKind, 'agent_terminal');
assert.equal(parsedBindings.screen_hub_1?.agentId, 'agent-ceo-root');
assert.equal(parsedBindings.screen_hub_1?.sessionId, 'sess-1234');
assert.equal(parsedBindings.screen_hub_1?.allowInput, false);
assert.deepEqual(parseProjectorBindings('not-json'), {});

// 2. Inbox audience classification (Ask Me / Your Team / Everyone / Outside / Alerts)
const makeInbox = (overrides: Partial<InboxItemRecord>): InboxItemRecord => ({
  id: 'inb-1',
  itemType: 'system_notification',
  sourceKind: 'system',
  sourceId: 'src-1',
  dedupKey: 'k1',
  severity: 'normal',
  status: 'unread',
  title: 'Test',
  summary: 'Summary',
  payloadRef: '{}',
  createdAt: '2026-12-17T09:00:00Z',
  ...overrides,
});
assert.equal(classifyInboxChannel(makeInbox({ itemType: 'approval_required', approvalId: 'apr-1' })), 'ask_me');
assert.equal(classifyInboxChannel(makeInbox({ itemType: 'agent_message' })), 'your_team');
assert.equal(classifyInboxChannel(makeInbox({ sourceKind: 'github_webhook' })), 'outside');
assert.equal(classifyInboxChannel(makeInbox({ itemType: 'process_failure', severity: 'critical' })), 'alerts');
assert.equal(classifyInboxChannel(makeInbox({ itemType: 'completion_report' })), 'everyone');

// 3. Independent Checker review parsing without overwriting worker output
const sampleTask: Pick<TaskRecord, 'evidenceJson' | 'verificationJson'> = {
  verificationJson: '{}',
  evidenceJson: JSON.stringify({
    checkerReview: {
      reviewTaskId: 'task-chk-1',
      reviewerAgentId: 'worker-chk-1',
      roleProfileId: 'reviewer',
      readOnly: true,
      verdict: 'PASS',
      hasStructuredEvidence: true,
      summary: 'All acceptance assertions verified.',
      findings: ['Checked auth boundary'],
      evidence: ['auth.py:L10'],
      awaitsHumanApproval: true,
      checkedAt: '2026-12-17T09:10:00Z',
    },
  }),
};
const parsedReview = parseCheckerReviewFromTask(sampleTask);
assert.ok(parsedReview, 'Expected structured checker review to parse cleanly');
assert.equal(parsedReview?.verdict, 'PASS');
assert.equal(parsedReview?.readOnly, true);
assert.equal(parsedReview?.awaitsHumanApproval, true);
assert.equal(parsedReview?.findings[0], 'Checked auth boundary');

// 4. Child subagent overlay badges anchored from real activations only
const baseItems = [
  {
    id: 'swv1_role_00',
    type: 'frontend_desk',
    name: 'Elena Vance',
    role: 'CEO',
    price: 0,
    seats: 1,
    position: { x: 0, z: 0 },
    rotation: 0,
    config: { name: 'Elena Vance', harness: 'opencode', model: 'gpt-4o', provider: 'openai' },
    status: 'working' as const,
  },
];
const anchors = [{ id: 'swv1_role_00', screenX: 400, screenY: 300, distance: 12, visible: true }];
const noChildren = buildAgentBadgeViewModels({
  items: baseItems,
  anchors,
  runtimeAgents: [],
  tasks: [],
  activations: [],
  pinnedId: null,
  hoveredId: null,
});
assert.equal(noChildren.some((b) => b.isChildSubagent), false, 'Must not fabricate child workers when activations are empty');

const realAct: SubagentActivationRecord = {
  activationId: 'act-1',
  childAgentId: 'worker-chk-99',
  parentAgentId: 'swv1_role_00',
  rootAgentId: 'agent-ceo-root',
  teamId: 'team-1',
  depth: 1,
  roleProfileId: 'reviewer',
  providerAdapter: 'gateway_api',
  modelResolved: 'gpt-4o',
  taskId: 'task-99',
  sessionId: 'sess-99',
  workspaceRoot: '.',
  status: 'running',
  createdAt: '2026-12-17T09:15:00Z',
};
const withChildren = buildAgentBadgeViewModels({
  items: baseItems,
  anchors,
  activations: [realAct],
  pinnedId: null,
  hoveredId: null,
});
const childBadge = withChildren.find((b) => b.isChildSubagent);
assert.ok(childBadge, 'Expected child worker badge for real SubagentActivationRecord');
assert.equal(childBadge?.activationId, 'act-1');
assert.equal(childBadge?.parentAgentId, 'swv1_role_00');
assert.equal(childBadge?.parentScreenX, 400);

// 5. 2D hit-test selects room displays & projectors without overriding workstation/agent priority
const dispHit = hitTestWorldPoint(
  {
    agents: [],
    items: [
      {
        id: 'proj_main',
        type: 'projector_screen',
        name: 'Meeting Projector',
        price: 0,
        seats: 0,
        position: { x: 4, z: 5 },
        rotation: 0,
      },
    ],
  },
  4.2,
  5.1,
);
assert.equal(dispHit?.kind, 'display');
assert.equal(dispHit && dispHit.kind === 'display' ? dispHit.id : '', 'proj_main');

// 6. Rust <-> TypeScript Phase 9 IPC command & setting parity
const libRs = readRel('src-tauri/src/lib.rs');
const orchestrationTs = readRel('src/platform/orchestration.ts');
const desktopBridgeTs = readRel('src/platform/desktopBridge.ts');
for (const cmd of ['workspace_git_status', 'orchestrator_request_review', 'db_get_team_task_meta']) {
  assert.ok(libRs.includes(cmd), `Missing Rust command registration for ${cmd}`);
  assert.ok(orchestrationTs.includes(`'${cmd}'`), `Missing TS invoke wrapper for ${cmd}`);
}
assert.ok(libRs.includes(PROJECTOR_BINDINGS_SETTING_KEY), 'Rust ALLOWED_SETTING_KEYS must include projector bindings key');
assert.ok(desktopBridgeTs.includes(PROJECTOR_BINDINGS_SETTING_KEY), 'desktopBridge.ts must sync projector bindings key');

// 7. Duplicate inspector block eliminated & Phase 6 memory stub promoted to active
const rightPanel = readRel('src/features/workspace/components/RightPanel.tsx');
const dupCount = rightPanel.split('data-testid="agent-inspection-runtime-details"').length - 1;
assert.equal(dupCount, 1, `Expected single agent-inspection-runtime-details block in RightPanel, found ${dupCount}`);
assert.ok(rightPanel.includes('data-testid="projector-inspector-card"'), 'RightPanel must expose Projector Inspector card');
assert.ok(rightPanel.includes('data-testid="child-worker-inspector-card"'), 'RightPanel must expose Child Worker Inspector card');

const capCenter = readRel('src/features/workspace/components/CapabilitiesCenter.tsx');
assert.ok(!capCenter.includes('Vector/RAG Store Planned (Phase 6)'), 'CapabilitiesCenter must replace Phase 6 stub with MemoryWorkspace');
const memWs = readRel('src/features/workspace/components/MemoryWorkspace.tsx');
assert.ok(memWs.includes('data-testid="capabilities-memory-panel"'), 'MemoryWorkspace must preserve capabilities-memory-panel testid');
const agentWb = readRel('src/features/workspace/components/AgentWorkbench.tsx');
assert.ok(agentWb.includes('data-testid="agent-workbench"'), 'AgentWorkbench must expose canonical testid');

console.log('PASS: test-phase9-ui-contracts');
