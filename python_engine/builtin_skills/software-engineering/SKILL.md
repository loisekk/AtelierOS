---
name: software-engineering
description: Plan, implement, and review maintainable multi-file software changes grounded in existing repository conventions, security boundaries, and minimal regressions. Pairs with workspace read/write/search tools and approved build or git capabilities.
---

# Software Engineering Workflow

Use this skill for architecture design, feature implementation, refactoring, and code review across backend, systems, and frontend codebases.

## Engineering Discipline

1. **Read before modifying.** Trace imports, callers, schemas, error handling, and tests across boundaries before writing the first line of code.
2. **Preserve invariants and single writers.** Respect canonical database owners, migration sequences, security trust boundaries, and existing public contracts.
3. **Avoid speculative abstractions.** Match the repository's idioms and extract shared helpers only when duplication actually exists.
4. **Enforce boundary security.** Validate inputs at trust boundaries, keep secrets in OS vaults, reject path traversal/shell interpolation, and enforce least privilege.

## Change Lifecycle

1. Locate all callers, data contracts, and tests touched by the requirement.
2. Make cohesive, scoped edits cleanly without breaking unrelated code.
3. Run static analysis, type checks, linters, and targeted + regression test suites (see `references/pr-review-checklist.md`).
4. Report exact file paths, symbol names, verified commands, and any remaining limitations honestly.
