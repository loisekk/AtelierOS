import assert from 'node:assert/strict';
import {
  buildAgentBadgeViewModels,
} from '../src/features/workspace/agentBadgeModel';
import {
  buildRuntimeAgentInputFromEmployee,
  normalizeRuntimeAdapterId,
  resolveLinkedEmployee,
  resolveLinkedRuntimeAgent,
} from '../src/features/workspace/phase4Contracts';
import type { PlacedItemMeta } from '../src/features/ai-agents/types';
import type { RuntimeAgentRecord } from '../src/platform/orchestration';

const unlinkedEmployee: PlacedItemMeta = {
  id: 'swv1_role_01',
  type: 'frontend_desk',
  name: 'Diana Prince',
  price: 0,
  seats: 1,
  position: { x: 2, z: 4 },
  rotation: 0,
  role: 'Frontend Developer',
  status: 'idle',
  config: {
    name: 'Diana Prince',
    harness: 'claude',
    model: 'claude-haiku-4-5',
    provider: 'Anthropic',
  },
};

// 1. Unlinked floor employee must NEVER pretend to have a runtime agent ID
assert.equal(resolveLinkedRuntimeAgent(unlinkedEmployee, []), null);

const linkedBadgesWhenEmpty = buildAgentBadgeViewModels({
  items: [unlinkedEmployee],
  anchors: [{ id: 'swv1_role_01', screenX: 220, screenY: 180, distance: 10, visible: true }],
  runtimeAgents: [],
  pinnedId: null,
  hoveredId: null,
});
assert.equal(linkedBadgesWhenEmpty.length, 1);
assert.equal(linkedBadgesWhenEmpty[0].linked, false);
assert.equal(linkedBadgesWhenEmpty[0].status, 'not_linked');
assert.equal(linkedBadgesWhenEmpty[0].runtimeAdapter, null);
assert.equal(linkedBadgesWhenEmpty[0].model, null);

// 2. Canonical runtime agent linkage via deskItemId binds both directions cleanly
const input = buildRuntimeAgentInputFromEmployee({
  employee: unlinkedEmployee,
  newId: 'agent-diana-canonical',
});
assert.equal(input.id, 'agent-diana-canonical');
assert.equal(input.deskItemId, 'swv1_role_01');
assert.equal(input.runtimeAdapter, 'claude_code');
assert.equal(normalizeRuntimeAdapterId('qwen'), 'qwen_code');
assert.equal(normalizeRuntimeAdapterId('antigravity'), 'agy');

const canonicalAgent: RuntimeAgentRecord = {
  id: input.id,
  displayName: 'Diana Prince',
  role: 'Frontend Developer',
  goal: input.goal,
  department: null,
  runtimeAdapter: 'opencode',
  providerId: null,
  modelPreference: 'opencode/claude-sonnet-4-6',
  effortPreference: null,
  workspaceRoot: 'C:/Projects/atelier',
  isolationMode: 'host_supervised',
  state: 'working',
  deskItemId: 'swv1_role_01',
  policyProfileJson: input.policyProfileJson,
  budgetProfileJson: '{}',
  createdAt: input.createdAt,
  updatedAt: input.updatedAt,
};

const resolvedAgent = resolveLinkedRuntimeAgent(unlinkedEmployee, [canonicalAgent]);
assert.equal(resolvedAgent?.id, 'agent-diana-canonical');
assert.equal(resolveLinkedEmployee(canonicalAgent, [unlinkedEmployee])?.id, 'swv1_role_01');

// 3. Linked badge reflects SQLite runtime truth instead of stale seat config
const linkedBadges = buildAgentBadgeViewModels({
  items: [unlinkedEmployee],
  anchors: [{ id: 'swv1_role_01', screenX: 220, screenY: 180, distance: 10, visible: true }],
  runtimeAgents: [canonicalAgent],
  pinnedId: null,
  hoveredId: null,
});
assert.equal(linkedBadges[0].linked, true);
assert.equal(linkedBadges[0].agentId, 'agent-diana-canonical');
assert.equal(linkedBadges[0].status, 'working');
assert.equal(linkedBadges[0].runtimeAdapter, 'opencode');
assert.equal(linkedBadges[0].model, 'opencode/claude-sonnet-4-6');

console.log('P10-01 Canonical Employee-Agent Identity contracts PASSED');

