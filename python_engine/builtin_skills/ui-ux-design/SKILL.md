---
name: ui-ux-design
description: Design accessible, responsive user interfaces and component hierarchies following layout clarity, state handling, and design token discipline. Pairs with workspace read/write tools; never fabricates browser renders without visual inspection.
---

# UI/UX Design Workflow

Use this skill when designing or auditing application interfaces, component systems, forms, dashboards, or interactive states.

## Core Principles

1. **Preserve existing design tokens first.** Inspect the project's existing CSS variables, typography scale, spacing rhythm, and surface palette before introducing any new visual style.
2. **Design every state, not only the happy path.** Define loading, empty, error, disabled, read-only, dirty/unsaved, and offline states upfront.
3. **Hierarchy and density.** Keep primary actions unmistakable, secondary controls quiet, and metadata scannable without cluttering card grids.
4. **Honest capability signaling.** Never render simulated live telemetry, fake connected badges, or placeholder success alerts. Surface real status (`available`, `not_configured`, `requires_auth`, `connected`, `error`).

## Interactive Workflow

1. Inspect existing UI tokens and sibling screens (`references/accessibility-checklist.md` has the contrast and keyboard gates).
2. Map the user journey: entry trigger -> intermediate feedback -> confirmation/approval -> error recovery.
3. Check keyboard focus order, ARIA labels on icon-only controls, explicit `<label>` bindings, and sufficient color contrast.
4. Verify responsive behavior across narrow split panes and desktop viewports before marking complete.
