# ADR-0004: Coding CLI Adapters, Structured Protocols & Windows ConPTY Supervision

- **Status:** Accepted (Phase 0 Architecture Lock)
- **Date:** 2026-12-13
- **Depends On:** [ADR-0001](ADR-0001-runtime-boundaries.md), [ADR-0003](ADR-0003-provider-gateway-vs-cli-auth.md)

---

## Context

Local environment verification on 2026-12-13 confirmed:
- `opencode 1.19.6` (`C:\Users\yashb\.opencode\bin\opencode.exe`): exposes `opencode run --format json` (with `-s/--session`, `-c/--continue`, `-m provider/model`, `--variant`, `--dir`) AND `opencode acp` (ACP server).
- `agy 1.5.30` (`C:\Users\yashb\AppData\Local\agy\bin\agy.EXE`): exposes `agy acp` (ACP JSON-RPC 2.0 over `--stdio`, `--process-per-session`, `--sandbox`) AND `agy -p/--print` with `--input-format stream-json --output-format stream-json`, `--model`, `--effort (none|low|medium|high|xhigh|max)`, `--mode (accept-edits|auto|plan)`, `--print-timeout`.
- `gemini` (Gemini CLI): **not installed** on this host (`NOT FOUND` in PATH, npm, or bun). Architecture design must still include a `GeminiCliAdapter` (`gemini --acp`) with clean `not_installed` detection and install guidance.
- `claude 2.1.220` (`C:\Users\yashb\.local\bin\claude.exe`): present locally (can be added cleanly later using the same `RuntimeAdapter` contract without altering Phase 2 milestone order).

Crucially, `client/atelier-planner/src-tauri/` currently has **zero** process-spawning, PTY, or ConPTY code (`Cargo.toml` has no `portable-pty` or `windows-sys` dependencies). Meanwhile, `client/atelier-planner/server/src/mockAgent.ts` uses unsafe `cmd /c echo ...` strings via Bun.

---

## Decision

1. **Structured Event Protocol First; Never Scrape Full-Screen TUIs for State**
   - Every runtime adapter uses structured machine protocols as the **authoritative state source**:
     - **Phase 2A (Proof of Concept) — `OpenCodeAdapter`:** Start with `opencode run --format json` + session ID capture (`-s`/`-c`) and evaluate `opencode acp` (`stdio` JSON-RPC 2.0) before considering any `@opencode/sdk` Node/Bun sidecar. Only introduce a Node/Bun SDK bridge if `opencode run --format json` and `opencode acp` fail measurable event-fidelity or interactive cancellation criteria.
     - **Phase 2B — `GeminiCliAdapter`:** Target `gemini --acp` (JSON-RPC 2.0 over stdio: `initialize`, `authenticate`, `session/new`, `session/load`, `session/prompt`, `session/cancel`, `session/request_permission`). Report `installed: false` cleanly with official install link when binary is absent.
     - **Phase 2C — `AntigravityCliAdapter` (`agy`):** Prefer `agy acp --stdio --process-per-session` for interactive/long-lived supervised sessions, and `agy -p --output-format stream-json` for bounded one-shot turns. Explicitly pass `--model` and `--effort` (never `--dangerously-skip-permissions` by default).
   - Expose honest per-adapter `RuntimeCapabilities` flags (`supportsAcp`, `supportsPty`, `supportsCancelTurn`, `supportsPauseTools`, `supportsStopAfterStep`, `supportsSessionResume`, `supportsModelSelection`, `supportsEffortSelection`, `supportsUsageTelemetry`). Unsupported capabilities must be omitted or disabled with explanation in UI — never faked.

2. **Native Windows Process & ConPTY Supervision in Rust (`src-tauri`)**
   - Rust owns all process execution via a dedicated supervisor module (`src-tauri/src/runtime_supervisor/`):
     - **Structured stdio pipe mode** for ACP / `stream-json` adapters (`stdin`/`stdout`/`stderr` framed lines).
     - **Windows ConPTY (`CreatePseudoConsole` / `portable-pty`) mode** for interactive terminal attachment and interactive login/PTY views, with explicit PTY resize (`cols`, `rows`), UTF-8/ANSI preservation, bounded ring buffer (`<= 2 MiB` live scrollback in RAM + rotated session transcript on disk), and coalesced UI delivery (`<= 15 Hz` / `66ms` batching matching `GatewayStreamBatcher` design).
     - **Argument arrays only** (`std::process::Command::new(&resolved_exe).args(&argv)`): zero `cmd.exe /c` or shell string concatenation. Handle Windows spaces and non-ASCII user paths via `OsStr` / `PathBuf`.
     - **Windows Job Object binding (`CreateJobObjectW` + `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`):** Every spawned runtime process tree belongs to an assigned Job Object so graceful stop, forced kill, or desktop app crash terminates the entire descendant tree with zero orphaned processes.
     - **Graceful shutdown ladder:** (1) protocol cancel/interrupt (`session/cancel` or `CTRL_C_EVENT`/stdin close) -> wait bounded grace (`3s`–`5s`) -> (2) `TerminateJobObject` + PTY handle close.

3. **Distinguish Host Execution vs. Genuine Sandbox in Contracts & UI**
   - ConPTY and Windows Job Objects supervise process I/O and lifetimes; they are **NOT** filesystem or network sandboxes.
   - Every `ProcessRun` and UI badge must explicitly display execution isolation class: `host_supervised` vs `cli_sandbox` (e.g., `agy --sandbox`) vs `container_sandbox` (Docker read-only/network-disabled when explicitly selected and daemon is running).

---

## Consequences

- **Positive:** Eliminates brittle screen-scraping of ANSI TUI frames; guarantees clean child-tree termination on Windows; avoids bundling Node/Bun into the Tauri installer for Phase 2 unless benchmarks prove `opencode` CLI/ACP insufficient.
- **Negative / Trade-off:** Requires Rust ConPTY + Job Object unit/integration tests on Windows (and fixing the local `link.exe` MSVC/SDK build environment or running Rust builds via CI / restored Build Tools).
- **Reversibility:** `RuntimeAdapter` in Python and `SupervisorTransport` in Rust decouple protocol parsing from process transport, so adding `ClaudeCodeAdapter` or `@opencode/sdk` later requires zero schema or UI rewrites.
