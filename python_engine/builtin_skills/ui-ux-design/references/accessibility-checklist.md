# Accessibility & Interaction Checklist

- **Keyboard Navigation:** Every actionable element is reachable via `Tab`, activates via `Enter` or `Space`, and supports `Escape` to dismiss popovers/modals.
- **Focus Visibility:** Never strip focus outlines without providing a visible `:focus-visible` indicator tied to the theme accent token.
- **Semantic Structure:** Use `<button>` for actions, `<a href>` for links, native `<dialog>` or `role="dialog"` with `aria-modal="true"` for overlays, and `<table>` with `<th>` headers for tabular data.
- **Form Errors:** Associate validation errors with inputs via `aria-describedby` and keep submit buttons responsive with inline error summaries.
- **Reduced Motion:** Guard non-essential transitions with `prefers-reduced-motion: reduce`.
