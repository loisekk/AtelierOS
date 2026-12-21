import assert from 'node:assert/strict';
import type { DiscoveredProjectRecord, ProjectResolutionResult } from '../src/platform/desktopBridge';
import {
  buildPreCodingConfirmation,
  formatProjectShortLabel,
  isAmbiguousProjectResolution,
  resolveProjectRecordForPath,
} from '../src/features/workspace/projectRoutingModel';

const sampleProjects: DiscoveredProjectRecord[] = [
  {
    id: 'proj_1',
    displayName: 'AtelierOS',
    canonicalPath: 'C:\\Users\\demo\\Desktop\\open-agents',
    locationLabel: 'Desktop / open-agents',
    approvedRootId: 'root_desktop',
    projectType: 'git_repo',
    markers: ['.git'],
    isGitRepo: true,
    gitBranch: 'feat/core-engine-phase-10',
    lastUsedAt: '2026-12-17T20:00:00Z',
    createdAt: '2026-12-17T10:00:00Z',
    updatedAt: '2026-12-17T20:00:00Z',
  },
];

assert.equal(
  resolveProjectRecordForPath('c:\\Users\\demo\\Desktop\\open-agents', sampleProjects)?.id,
  'proj_1',
);
assert.equal(
  formatProjectShortLabel('C:\\Users\\demo\\Desktop\\open-agents', sampleProjects),
  'AtelierOS · Desktop / open-agents',
);
assert.equal(formatProjectShortLabel('.', sampleProjects), 'Select Project');

const confirm = buildPreCodingConfirmation({
  projectPath: 'C:\\Users\\demo\\Desktop\\open-agents',
  discoveredProjects: sampleProjects,
  agentName: 'Diana Prince',
  adapterLabel: 'opencode',
  modelLabel: '',
});
assert.equal(confirm.projectName, 'AtelierOS');
assert.equal(confirm.locationLabel, 'Desktop / open-agents');
assert.equal(confirm.agentLabel, 'Diana Prince (opencode)');
assert.equal(confirm.modelLabel, 'CLI Default (Auto)');
assert.ok(confirm.validationLabel.includes('Validated project'));

const amb: ProjectResolutionResult = {
  status: 'ambiguous',
  query: 'OpenML',
  selected: null,
  candidates: [
    { project: sampleProjects[0], confidence: 0.7, matchReason: 'name', approvedRootMembership: true },
  ],
  reason: 'Multiple matches',
};
assert.equal(isAmbiguousProjectResolution(amb), true);

console.log('[PASS] P10-04 project routing & confirmation UI contracts verified');

