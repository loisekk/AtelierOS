# Phase 7 — General-Purpose Terminal & Provider-Neutral Usage Telemetry (`P7-06`)

- **Modules:** `client/atelier-planner/src-tauri/src/runtime_supervisor/{discovery,process,mod,rpc}.rs`, `python_engine/usage_telemetry.py`, `client/atelier-planner/src/features/workspace/components/{RuntimeTerminalWorkspace,TopBar}.tsx`, `client/atelier-planner/src/platform/runtimeSupervisor.ts`.

---

## 1. General-Purpose Terminal (Mode A Preservation)

AtelierOS treats interactive coding terminals strictly as **user-operated host shells** (Mode A), never as a coding-agent downloader, installer, auth manager, or locked catalog launcher:

- **Trusted Shell Adapter (`"shell"`):** Rust resolves `pwsh.exe` -> `powershell.exe` -> `cmd.exe` from OS paths, launches inside ConPTY + Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) rooted at the user's canonicalized `workspaceRoot`, and preserves sanitized `PATH` while stripping internal `ATELIER_*` tokens.
- **Any Available Executable:** The user types any command (`opencode`, `claude`, `agy`, `gemini`, `codex`, `git`, custom tools). Switching terminal tabs preserves active processes without spawning duplicates.
- **Honest Process Detection (`list_session_process_trees`):** Inspects Win32 process snapshots via `CreateToolhelp32Snapshot` + `GetProcessMemoryInfo` to report running child command names, PIDs, RSS memory, and explicit label **`User Shell (Unmanaged CLI)`** (`user_shell_unmanaged_cli`) — never falsely claiming ownership over internal CLI tool calls.

---

## 2. Four Separate Telemetry Dimensions

`usage_telemetry.py` enforces strict semantic separation across all providers:

1. **Session Consumption:** `inputTokens`, `outputTokens`, `reasoningTokens`, `cachedTokens`, `cacheWriteTokens`, `totalTokens`, `costUsd`, `costSource`, `model`, `sessionId`, `durationSec`.
2. **Context Window:** `usedTokens`, `maxTokens`, `remainingTokens`, `compacted`, `status` (distinct from plan quota).
3. **Provider Plan Quota:** `available`, `remainingLabel` (`Unknown` unless verified), `remainingFraction`, `resetAt`, `limitWindow`, `modelGroup`, `planType`, `buckets[]`, `limitation`.
4. **Monetary / Account Usage:** `spendUsd`, `balanceUsd`, `balanceLabel`, `billingSource`, `localBudgetLimitUsd`, `localBudgetRemainingUsd`.

---

## 3. Registered Telemetry Adapters & Honesty Rules

| Adapter | Data Source (Read-Only) | Honest Scope & Limitations |
|---|---|---|
| **`GatewayUsageProvider`** | Canonical SQLite `usage_ledger` via Rust RPC | Accurately sums measured Gateway input/output/cached/reasoning tokens and recorded costs; account balance = **`Unknown`**; shows optional user-configured local AtelierOS budget separately. |
| **`AntigravityUsageProvider`** | `agy --version` + read-only `agy usage --json` | Exposes structured 5h/weekly quota buckets & reset timestamps; documents that quota metrics do not apply when signed in with raw Gemini API keys. |
| **`OpenCodeUsageProvider`** | `opencode --version` + `opencode session list --format json` / `export` / `stats` (no `--json` assumption on `1.19.6`) | Reports session consumption when exposed; account subscription quota explicitly **`Unknown`**. |
| **`ClaudeCodeUsageProvider`** | Version probe (`claude --version`) | Separates API-key vs seat billing; reports **`Unknown`** with interactive `/cost` limitation rather than scraping auth databases or injecting keys into live PTYs. |
| **`CodexUsageProvider`** | Version probe (`codex --version`) + documented `codex app-server` protocol availability check | Reports **`Unknown`** until an active app-server session supplies documented rate-limit events; zero credential scraping. |
| **`GeminiCliUsageProvider`** | Version probe (`gemini --version`) | Reports `not_installed` when absent; documents `/stats model` interactive-only limitation (`Unknown`). |
| **`GenericProcessUsageProvider`** | Rust `list_session_process_trees` | Tracks PID tree, command name, runtime duration, RSS; token usage and quota strictly **`Unknown`**. |

Refresh is lazy, cached (`DEFAULT_REFRESH_COOLDOWN_S = 30.0`), manual-triggerable, and cancellable — never injected into terminal stdin and never polled on animation/render frames.
