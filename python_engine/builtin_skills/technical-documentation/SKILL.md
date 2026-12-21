---
name: technical-documentation
description: Author clear, accurate engineering specifications, ADRs, threat models, and runbooks grounded strictly in verified system behavior. Pairs with workspace read/write tools; preserves existing comments and historical docs.
---

# Technical Documentation & ADR Authoring

Use this skill when writing architecture docs, API contracts, runbooks, threat models, or release/change manifests.

## Documentation Standards

1. **Fact-checked accuracy only.** Every documented endpoint, table column, config key, flag, and test result must be directly verified against current source files or command outputs.
2. **Lead with architecture & rationale.** Explain *why* a boundary, protocol, or schema constraint exists before listing field tables.
3. **Explicit gaps & operational limits.** Clearly document unsupported capabilities, OAuth/tenant prerequisites, and manual verification steps.
4. **Concise structure.** Prefer scannable tables and sequence flows over repetitive prose (`templates/adr-template.md`).
