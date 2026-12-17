# Pre-Completion Engineering Review Checklist

- **Correctness & Edge Cases:** Empty inputs, nulls, timeouts, cancellation, concurrent updates, and failure cleanup handled cleanly.
- **Security:** No hardcoded secrets, no plaintext tokens persisted or logged, parameterized SQL only, canonicalized paths within allowed roots, explicit permission checks.
- **Verification:** Relevant unit, integration, lint, and build checks ran after the final edit without skipped assertions or hidden regressions.
