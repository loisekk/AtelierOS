# AtelierOS Phase 10.2 (M4.2) — Known Limitations & Deferred Items

> **Historical Snapshot:** Records Phase 10.2 `1.2.2` limitations prior to `v2.0.0` bump & repaired 3-run benchmarks. Current authoritative `v2.0.0` limitations and release blockers live in [`docs/release/V2_0_0_FINAL_PRELAUNCH_ACCEPTANCE.md`](../release/V2_0_0_FINAL_PRELAUNCH_ACCEPTANCE.md).

Updated: 2026-12-21

## Pending External / Manual Release Checks
1. **Disposable Windows Profile Production Smoke Test:** Clean production `atelier-os.exe` (`target/release/atelier-os.exe`, built without `--features test-isolation`) has **not** yet been launched in a disposable Windows user profile or VM. Never test the production binary against the primary `%APPDATA%` DB.
2. **Human Beginner Usability Walkthrough:** Scripted/visual inspection passed across all captured screenshots (`01b`, `04`, `05b`–`05f`, `06`, `07`), and a 5-minute manual user walkthrough (including session rename/delete/archive, maximize `Ctrl+Shift+M`, and multi-turn CLI prompts) is recommended before publishing.
3. **Interactive Auth / Live Paid Turns for External Providers:** OpenCode `1.19.6` local transcript (`term-5f4e1aba8ae7.log`) showed an expired OpenCode Console API key plus external MCP auth/connection errors (`magic -32001`, `obsidian ECONNREFUSED`). Paid API turns and interactive CLI login flows must be authenticated directly by the user.
4. **Benchmark Script Label Drift (`benchmark_desktop.py`):** Pass 1B (`3D↔2D` + meeting walk) and `fps_3d_active_agents` were skipped in `task-503` because `benchmark_desktop.py` still scans for the old TopBar label `"Meeting"` (renamed to `"Start Standup"` in `FU-02`). Also, `fps_2d_idle` in Pass 2 sampled during cold Phaser 2D scene creation (`4,235.6 ms` spike); update script calibration before final steady-state 2D/active comparison if required.

## Protocol & Adapter Limitations (Honest by Design)
1. **OpenCode `1.19.6` Remote ACP Session Deletion Unsupported:** Live probe (`opencode acp --pure`) returned JSON-RPC `-32601 "Method not found": session/delete`. AtelierOS gates remote deletion on negotiated `sessionCapabilities.delete` and offers **local archive / record removal only** for OpenCode.
2. **ACP Compatibility Scope:** On this host, only **OpenCode** (`opencode`), **Antigravity CLI** (`agy`), and **Gemini CLI** (`gemini_cli`, not installed) declare ACP support. **Codex CLI**, **Claude Code**, **Qwen Code**, and **Aider** (not installed) do not declare native ACP here and run in **Mode B · CLI TUI**.
3. **Audit History Preservation on Local Session Deletion:** Deleting a historical session referenced by `process_runs`, `approval_requests`, `inbox_items`, or `execution_events` performs a **soft archive** (`archived_at`) and returns `mode: "archived_audit_preserved"` instead of destroying audit records.
4. **Uninstalled CLIs:** `gemini_cli` and `aider` are not installed on this machine and remain truthfully marked `NOT_INSTALLED` / disabled.
5. **Cold-Start Paint Window for OpenCode TUI:** OpenCode `1.19.6` takes ~4–5 s on cold start before painting its alternate-screen banner; `05c`/`05d` verified full rendering once painted.

## Deferred Rendering & Release Items
1. **First-Standup Shadow-Map Refresh (~3.4–3.5 s):** Pre-existing Phase 10 finding in directional shadow-map refresh; not altered in Phase 10.2 to avoid visual regressions in the release candidate.
2. **Single `264 ms` GPU Spike During `fps_3d_drag`:** Median frame time stayed `7.0 ms` (~143 Hz); mean dropped to `80.98 FPS` due to one `264 ms` frame spike during the 4 s orbit window.
3. **Brand Icon Trademark Check:** `src/assets/logos/codex-icon.svg` originates from `@lobehub/icons-static-svg`; verify trademark guidance before commercial Microsoft Store marketing screenshots.
4. **Signing / Store Submission Credentials:** Version remains `1.2.2` (recommended next bump: **`1.2.3`** — stabilization/bug-fix release). Signed NSIS/Authenticode, Minisign signature, MSIX packaging, and Partner Center certification/upload remain pending release approval after local user testing (WACK is optional local pre-submission check per Microsoft guidance).
