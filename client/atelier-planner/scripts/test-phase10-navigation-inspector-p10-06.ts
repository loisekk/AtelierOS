import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME_NAV_GROUPS, normalizeHomeNavId } from '../src/features/workspace/phase4Contracts';
import { resolveRuntimeTruthDimensions } from '../src/features/workspace/runtimeTruthModel';

const here = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel: string) => readFileSync(resolve(here, rel), 'utf8');

// 1. Consolidated LeftPanel nav routes: unique IDs, no duplicate Task Box / Agent entries, clean alias normalization
const allIds = HOME_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));
assert.equal(new Set(allIds).size, allIds.length, 'HOME_NAV_GROUPS must contain strictly unique route IDs');
assert.equal(allIds.includes('task_box' as never), false, 'Duplicate task_box route removed from sidebar menu');
assert.equal(allIds.includes('agent' as never), false, 'Duplicate agent stub route removed from sidebar menu');
assert.equal(normalizeHomeNavId('task_box'), 'tasks');
assert.equal(normalizeHomeNavId('agent'), 'agents');
assert.equal(normalizeHomeNavId('tasks'), 'tasks');

// 2. AgentInspectorView section numbering reconciliation (11 matching DOM sections, no stale 12 count)
const inspectorSrc = readSrc('../src/features/workspace/components/AgentInspectorView.tsx');
const sectionCount = (inspectorSrc.match(/<CollapsibleInspectorSection\b/g) ?? []).length;
assert.equal(sectionCount, 11, `Expected 11 Inspector sections, found ${sectionCount}`);
for (let i = 1; i <= 11; i++) {
  assert.ok(inspectorSrc.includes(`title={\`${i}. `) || inspectorSrc.includes(`title="${i}. `), `Missing Inspector section heading ${i}.`);
}
assert.ok(inspectorSrc.includes('data-testid="inspector-priority-alerts"'), 'Inspector must surface priority alert/approval banner');

// 3. Truthful multi-dimension runtime status model distinguishes Browser Preview vs Native Host vs Sidecar vs Gateway vs CLIs
const previewDims = resolveRuntimeTruthDimensions({
  desktopRuntime: false,
  sidecarState: 'stopped',
  gatewayConnected: false,
  gatewayEnabled: true,
  providers: [{ id: 'p1', providerType: 'openai', displayName: 'OpenAI', baseUrl: '', enabled: true, hasSecret: true } as never],
  runtimeInstallations: [],
  runtimeAgents: [],
  orchestratorTasks: [],
  liveSessionsCount: 0,
});
assert.equal(previewDims.find((d) => d.id === 'surface')?.valueText, 'Browser Preview');
assert.equal(previewDims.find((d) => d.id === 'sidecar')?.valueText, 'Unavailable (Browser)');
assert.equal(previewDims.find((d) => d.id === 'cli')?.valueText, 'Native Required');

const nativeNoAuthDims = resolveRuntimeTruthDimensions({
  desktopRuntime: true,
  sidecarState: 'stopped',
  gatewayConnected: false,
  gatewayEnabled: false,
  providers: [],
  runtimeInstallations: [
    {
      adapterId: 'codex',
      displayName: 'OpenAI Codex CLI',
      installationState: 'ready',
      authState: 'unknown',
    } as never,
  ],
  runtimeAgents: [],
  orchestratorTasks: [],
  liveSessionsCount: 0,
});
assert.equal(nativeNoAuthDims.find((d) => d.id === 'surface')?.valueText, 'Native Windows');
assert.equal(nativeNoAuthDims.find((d) => d.id === 'gateway')?.valueText, 'Disabled');
assert.equal(nativeNoAuthDims.find((d) => d.id === 'cli')?.valueText, '1 Installed (Auth Unconfirmed)');

// 4. Processes & RightPanel contextual UI
const processesSrc = readSrc('../src/features/workspace/components/ProcessesWorkspace.tsx');
const rightPanelSrc = readSrc('../src/features/workspace/components/RightPanel.tsx');
const cssSrc = readSrc('../src/styles/index.css');
assert.ok(processesSrc.includes('Browser Preview Mode — Native Processes Unavailable'));
assert.ok(rightPanelSrc.includes('right-dispatch-advanced-toggle'));
assert.ok(rightPanelSrc.includes('right-activity-drawer'));
assert.ok(cssSrc.includes(':focus-visible'));

console.log('PHASE10_NAVIGATION_INSPECTOR_P10_06_OK');
