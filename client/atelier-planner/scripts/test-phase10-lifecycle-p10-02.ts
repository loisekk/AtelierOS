import assert from 'node:assert/strict';
import {
  deriveCanonicalTaskLifecycleStage,
  formatTestStatusBadge,
  parseVerificationReport,
} from '../src/features/workspace/phase4Contracts';

// 1. Canonical lifecycle stage progression mapping
assert.equal(deriveCanonicalTaskLifecycleStage({ status: 'queued' }), 'queued');
assert.equal(
  deriveCanonicalTaskLifecycleStage({ status: 'doing', verification: { executionStage: 'resolving_project' } }),
  'resolving_project',
);
assert.equal(
  deriveCanonicalTaskLifecycleStage({ status: 'doing', verification: { executionStage: 'starting' } }),
  'starting',
);
assert.equal(
  deriveCanonicalTaskLifecycleStage({ status: 'doing', verification: { executionStage: 'verifying' } }),
  'verifying',
);
assert.equal(
  deriveCanonicalTaskLifecycleStage({ status: 'review', hasPendingApproval: true }),
  'awaiting_approval',
);
assert.equal(deriveCanonicalTaskLifecycleStage({ status: 'done' }), 'done');
assert.equal(deriveCanonicalTaskLifecycleStage({ status: 'failed' }), 'failed');
assert.equal(deriveCanonicalTaskLifecycleStage({ status: 'blocked' }), 'blocked');

// 2. Honest test verification states (never claim Passed when tests didn't run)
assert.equal(formatTestStatusBadge({ testStatus: 'not_run', testsExecuted: false }).label, 'Tests: Not run');
assert.equal(formatTestStatusBadge({ testStatus: 'unsupported' }).label, 'Tests: Unsupported');
assert.equal(formatTestStatusBadge({ testStatus: 'unknown' }).label, 'Tests: Unknown');
assert.equal(formatTestStatusBadge({ testStatus: 'failed', testsExecuted: true, testsPassed: false }).label, 'Tests: Failed');
assert.equal(formatTestStatusBadge({ testStatus: 'passed', testsExecuted: true, testsPassed: true }).label, 'Tests: Passed');

// 3. Parse rich P10 verification report JSON
const parsed = parseVerificationReport(
  JSON.stringify({
    passed: false,
    recommendedStatus: 'review',
    exitOk: true,
    testsExecuted: false,
    testsPassed: null,
    testStatus: 'not_run',
    changedFiles: ['src/app.tsx'],
    gitBranch: 'feat/core-engine-phase-10',
    agentOutputExcerpt: 'Updated App component',
    executionStage: 'awaiting_approval',
    reasons: ['Requires human approval'],
  }),
);
assert.equal(parsed?.testStatus, 'not_run');
assert.equal(parsed?.gitBranch, 'feat/core-engine-phase-10');
assert.equal(parsed?.executionStage, 'awaiting_approval');

console.log('P10-02 Task Lifecycle & Completion Evidence contracts PASSED');

