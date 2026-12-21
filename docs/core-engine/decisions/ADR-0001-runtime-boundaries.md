# ADR-0001: Runtime Boundaries & Language Responsibilities

- **Status:** Accepted (Phase 0 Architecture Lock)
- **Date:** 2026-12-13
- **Branch Context:** Audited against active branch `fix/store-v1.2.2-performance-parity` (`ab9539d` + uncommitted v1.2.2 Store parity patch)

---

## Context

AtelierOS currently consists of:
1. **Tauri 2 Desktop Host (`client/atelier-planner/src-tauri/`):** Owns WebView2 window management, single-instance locking, Minisign updater (`github` channel), GPU adapter selection (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`), navigation guarding, and SQLite persistence (`rusqlite` `0.43` -> `%APPDATA%\com.atelieros.desktop\atelieros.db`).
2. **React 19 + Three.js + Phaser 3 Frontend (`client/atelier-planner/src/`):** Owns the spatial 3D/2D office canvas, `AtelierEngine` (`placedItems`, navigation, room boards, desk monitors), UI panels (`TopBar`, `LeftPanel`, `RightPanel`), and WebSocket client (`useGateway.ts`).
3. **Optional Python Cognitive Engine (`python_engine/`):** FastAPI + LangGraph + LiteLLM sidecar (`ws://127.0.0.1:8000/ws/cognitive`), currently launched manually by developers and disconnected from the desktop lifecycle (`tauri.conf.json` has no `externalBin` or sidecar spawn).

The Core Engine roadmap introduces real coding-agent CLI processes (OpenCode, Gemini CLI, Antigravity CLI), interactive terminal/PTY sessions, managed LLM gateway routing, persistent agent/task/process lifecycles, and human-in-the-loop approvals.

We need clear, enforceable ownership boundaries so no layer duplicates state, spawns unmanaged child processes, or breaks the desktop packaging/security model.

---

## Decision

Adopt a **three-plane local-first architecture** inside the existing Tauri 2 shell:

1. **UI Plane — React 19 + TypeScript (`client/atelier-planner/src/`)**
   - **Owns:** Spatial 2D/3D office rendering (`AtelierEngine`, `OfficeScene`), declarative workspace layout (`placedItems`), UI views (navigation rail, inspector, terminal pop-outs, projector source picker), and user interaction dispatch.
   - **Consumes:** Versioned `RuntimeEvent` streams and typed snapshots via Tauri IPC / authenticated local gateway transport.
   - **Prohibited from:** Direct shell execution, direct filesystem traversal, storing plaintext API keys in `localStorage`/`sessionStorage`, executing raw SQL, or owning canonical process state.

2. **Native Host & Runtime Supervisor Plane — Rust / Tauri (`client/atelier-planner/src-tauri/`)**
   - **Owns:**
     - Native child-process creation (`Command` with explicit binary path + argument arrays, never `cmd /c` string interpolation), executable discovery/probing, and environment variable allowlisting.
     - Windows ConPTY (`portable-pty` or Windows `CreatePseudoConsole`) lifecycle, terminal resize/input/output streaming with backpressure and bounded ring buffers, graceful interrupt, and process-tree cleanup (Windows Job Objects `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`).
     - Workspace root canonicalization and symlink/traversal escape prevention (`dunce` / `std::fs::canonicalize` checked at action time).
     - Authoritative SQLite database access (`rusqlite`), migrations, WAL mode, and atomic `VACUUM INTO` backups.
     - OS credential storage integration (Windows Credential Manager / DPAPI via Rust crate or Windows API, keeping secrets out of WebView2 JS and SQLite).
     - Python Core Engine sidecar lifecycle management (lazy start when Core Engine features are used, private per-launch auth token injection, health monitoring, shutdown cleanup).
   - **Prohibited from:** Planning tasks, calling LLM provider APIs directly, parsing prompt context, or duplicating LangGraph orchestration in Rust.

3. **Agent Orchestration & Gateway Plane — Python (`python_engine/`)**
   - **Owns:**
     - Provider registry, capability validation, LiteLLM API gateway routing, retries/fallbacks, usage/cost metering.
     - Agent registry, lifecycle state machine, LangGraph stateful/resumable task workflows, lightweight direct task dispatcher, circuit breakers, and loop/depth limits.
     - Runtime protocol adapters (`OpenCodeAdapter`, `GeminiCliAdapter`, `AntigravityCliAdapter`) for ACP JSON-RPC and structured NDJSON streams, delegating OS process/PTY spawning to the Native Runtime Supervisor over an authenticated private local IPC channel (or bounded stdio/named-pipe transport when supervised).
     - Context assembly, Markdown + SQLite FTS memory retrieval, tool/MCP policy evaluation, and `RuntimeEvent` normalization.
   - **Prohibited from:** Bypassing the Native Supervisor to spawn arbitrary unmanaged processes in production desktop builds, exposing unauthenticated listeners on non-loopback interfaces, or requiring end users to run Docker (`redis`/`qdrant`/`neo4j`).

4. **Node / Bun Rule**
   - Keep `client/atelier-planner/server/` strictly as a dev-only legacy artifact (candidate for archival/removal once Phase 2 replaces mock dispatch).
   - Do **not** embed a Node/Bun runtime inside the desktop installer unless Phase 2 empirical testing proves `@opencode/sdk` is required over `opencode run --format json` / `opencode acp` and packaging/startup costs pass benchmarks.

---

## Consequences

- **Positive:** Preserves `100%` of the existing 2D/3D office, top bar, `rusqlite` persistence, and Tauri capability isolation; prevents orphaned child processes on Windows crashes via Rust Job Objects; keeps AI ecosystem (`litellm`, `langgraph`, `fastmcp`) in Python where it already lives.
- **Negative / Trade-off:** Requires a clean typed local IPC protocol between Python Core Engine and Rust Native Supervisor (documented in `04_ADAPTER_AND_EVENT_CONTRACTS.md`) and a packaging strategy for `python_engine` (PyInstaller / embedded Python / optional developer sidecar fallback) before v2 desktop release.
- **Reversibility:** Boundaries are defined by protocol contracts (`RuntimeAdapter`, `RuntimeEvent`, narrow IPC commands), allowing individual adapters or sidecar transports to evolve without touching UI or SQLite schemas.
