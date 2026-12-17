# Triage & Isolation Protocol

1. **Repro Harness:** Isolate the minimal test case (`cargo test <name>`, `pytest -k <name>`, `bun test`) so iteration stays fast.
2. **State Diffing:** Compare expected vs actual DB rows, HTTP payloads, process exit codes, and timestamps at the boundary where behavior first diverges.
3. **Side-Effect Audit:** Verify temporary directories, sockets, child processes, and vault test keys are cleaned up even when assertions fail.
