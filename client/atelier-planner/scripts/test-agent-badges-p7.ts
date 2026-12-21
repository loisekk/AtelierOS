import assert from 'node:assert/strict';
import {
  buildAgentBadgeViewModels,
  deriveAgentInitials,
  isRegisteredAgentEntity,
  resolveInspectedAgentId,
  resolveUniqueInitialsMap,
} from '../src/features/workspace/agentBadgeModel';
import type { PlacedItemMeta } from '../src/features/ai-agents/types';

// 1. Initials derivation: multi-word, single-word, whitespace
assert.equal(deriveAgentInitials('Clara Diana'), 'CD');
assert.equal(deriveAgentInitials('Clara'), 'CL');
assert.equal(deriveAgentInitials('X'), 'X');
assert.equal(deriveAgentInitials('  Marcus   Vance  '), 'MV');

// 2. Duplicate disambiguation sorted by stable agent ID
const dedup = resolveUniqueInitialsMap([
  { id: 'ag-2', displayName: 'Carlos Diaz' },
  { id: 'ag-1', displayName: 'Clara Diana' },
]);
assert.equal(dedup['ag-1'], 'CD');
assert.equal(dedup['ag-2'], 'CD2');

// 3. Ordinary employees / props / decorative avatars never misidentified as registered agents
const decorative = { id: 'ceo_desk_resident', type: 'ceo_desk', role: 'CEO', name: 'Marcus Vance' };
assert.equal(isRegisteredAgentEntity(decorative, []), false);
const bareDesk = { id: 'desk-1', type: 'frontend_desk', name: 'Empty Desk' };
assert.equal(isRegisteredAgentEntity(bareDesk, []), false);
const hiredAgent: PlacedItemMeta = {
  id: 'ag-clara',
  type: 'frontend_desk',
  name: 'Clara Diana',
  position: { x: 0, z: 0 },
  rotation: 0,
  price: 0,
  seats: 0,
  role: 'Engineer',
  status: 'working',
  config: { name: 'Clara Diana', model: 'claude-sonnet-4', harness: 'opencode', provider: 'Anthropic' },
};
assert.equal(isRegisteredAgentEntity(hiredAgent, []), true);

// 4. Overlap avoidance + hover/pin restoration
const secondAgent: PlacedItemMeta = {
  ...hiredAgent,
  id: 'ag-carlos',
  name: 'Carlos Diaz',
  config: { name: 'Carlos Diaz', model: 'gpt-4o', harness: 'opencode', provider: 'OpenAI' },
};
const vms = buildAgentBadgeViewModels({
  items: [hiredAgent, secondAgent, decorative as unknown as PlacedItemMeta],
  anchors: [
    { id: 'ag-clara', screenX: 200, screenY: 160, distance: 12, visible: true },
    { id: 'ag-carlos', screenX: 205, screenY: 162, distance: 12, visible: true },
    { id: 'ceo_desk_resident', screenX: 100, screenY: 100, distance: 12, visible: true },
  ],
  pinnedId: 'ag-clara',
  hoveredId: 'ag-carlos',
});
assert.equal(vms.length, 2);
const bClara = vms.find((v) => v.agentId === 'ag-clara')!;
const bCarlos = vms.find((v) => v.agentId === 'ag-carlos')!;
assert.equal(bClara.pinned, true);
assert.equal(bClara.hovered, false);
assert.equal(bCarlos.hovered, true);
assert.ok(
  Math.abs(bClara.screenX - bCarlos.screenX) >= 34 || Math.abs(bClara.screenY - bCarlos.screenY) >= 22,
  'Nearby agent badges must de-overlap cleanly',
);

// 5. Hover preview restoration on leave
assert.equal(resolveInspectedAgentId('ag-clara', 'ag-carlos'), 'ag-carlos');
assert.equal(resolveInspectedAgentId('ag-clara', null), 'ag-clara');

console.log('P7-08 AgentBadgeModel checks PASSED (all 5 invariant suites)');
