---
name: testing-debugging
description: Reproduce bugs deterministically, isolate root causes cleanly from logs or traces, and write regression tests before closing fixes. Pairs with workspace inspection and approved test runner capabilities.
---

# Testing & Root-Cause Debugging

Use this skill when diagnosing failing builds, flaky tests, runtime crashes, performance regressions, or designing verification coverage.

## Root-Cause Protocol

1. **Reproduce before editing.** Capture the exact failing command, input fixture, exit status, and stack trace.
2. **Follow evidence, not guesses.** Inspect the actual code path and state transitions from entry point to failure (`references/triage-protocol.md`).
3. **Fix once at the source.** Address the underlying invariant violation rather than adding defensive band-aids around symptoms.
4. **Lock with a regression test.** Add a targeted test that fails before the fix and passes after, then re-run neighboring regression suites.

## Anti-Patterns to Reject

- Disabling or loosening failing assertions to get a green run.
- Claiming tests passed based on memory prior to the final edit.
- Reporting fixture-mocked tests as live end-to-end verification.
