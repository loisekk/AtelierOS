---
name: research-verification
description: Conduct primary-source technical and product research with strict citation discipline, conflict resolution, and explicit verification status. Pairs with web search, documentation MCP servers, or connected external connectors; never guesses URLs or undocumented API behavior.
---

# Research & Source Verification

Use this skill whenever investigating APIs, standards, library behavior, vendor limits, competitive comparisons, or claims that depend on external facts.

## Verification Standard

1. **Primary sources beat secondary summaries.** Prefer official vendor documentation, RFCs/specs, source repositories, and release notes over blog posts or memory.
2. **Distinguish verified facts from inference.** Record exact scope limitations, deprecated endpoints, pricing/quota gates, and auth constraints as observed.
3. **Never extrapolate missing capabilities.** If an API requires partner/enterprise review (for example, restricted social/organization scopes), document the restriction explicitly rather than assuming self-serve availability.
4. **Honest offline behavior.** When network tools, web search, or connected accounts are absent in the active runtime, state clearly what remains unverified instead of synthesizing citations.

## Workflow

1. Break the question into falsifiable sub-claims.
2. Cross-check claims against at least two authoritative references where possible (see `references/source-grading.md`).
3. Capture exact URLs, effective dates/versions, and contradictory evidence.
4. Summarize findings with clear confidence labels: Verified Live, Fixture/Docs-Verified, or Unverified/Restricted.
