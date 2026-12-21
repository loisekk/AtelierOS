# AtelierOS Phase 10.1 (M4.1) — Test Matrix

All automated tests executed locally on Windows 11 (`12th Gen Intel i5-12450HX`, `16 GB RAM`, `RTX 3050 6GB Laptop GPU`).

| Layer | Suite / Command | Result | Notes |
|---|---|---|---|
| **TypeScript** | `bunx tsc -b` | **PASS** (`0`) | Strict check clean after final `App.tsx` / `TopBar.tsx` / `OfficeCommandComposer.tsx` edits |
| **ESLint** | `npx eslint src --max-warnings 0` | **PASS** (`0` warnings) | Clean across entire `src/` |
| **Frontend Contracts** | `test-phase10-1-contracts.ts` | **PASS** | Covers `PerformanceGovernor`, `TerminalFlowController`, `SHORTCUT_CATALOG`, `buildAutoRoomActivityCard` redaction, `parseOfficeNlIntent`, UI removals, on-demand CLI probe check (`!appSrc.includes('}, 12_000);')`, `onEnsureCliProbe`) |
| **Frontend Contracts** | `test-phase4-ui-contracts.ts` | **PASS** | Preserved Phase 4 navigation & dispatch contracts |
| **Frontend Contracts** | `test-phase9-ui-contracts.ts` | **PASS** | Preserved Phase 9 workbench/projector/inspector contracts |
| **Frontend Contracts** | `test-phase10-navigation-inspector-p10-06.ts` | **PASS** | `PHASE10_NAVIGATION_INSPECTOR_P10_06_OK` |
| **Frontend Contracts** | `test-single-raf-scheduler.ts` | **PASS** (`5/5`) | Zero duplicate rAF loops |
| **Frontend Contracts** | `test-agent-badges-p7.ts` | **PASS** (`5/5` suites) | Badge invariants preserved |
| **Frontend Contracts** | `test-phase8-ui-contracts.ts` | **PASS** (`33` IPCs) | Phase 8 IPC contracts preserved |
| **Frontend Contracts** | `test-phase10-identity-p10-01.ts` | **PASS** | Canonical employee-agent identity preserved |
| **Frontend Contracts** | `test-phase10-lifecycle-p10-02.ts` | **PASS** | Task lifecycle & completion evidence preserved |
| **Frontend Contracts** | `test-phase10-cli-models-p10-03.ts` | **PASS** | CLI & model picker contracts preserved |
| **Frontend Contracts** | `test-phase10-projects-p10-04.ts` | **PASS** | Project routing & confirmation contracts preserved |
| **Frontend Contracts** | `test-phase10-voice-p10-05.ts` | **PASS** | Voice prefs/consent contracts preserved |
| **Frontend Contracts** | `test-office2d-hit-and-preload.ts` | **PASS** | `92/325` preload, coordinate projection & hit-test |
| **Frontend Contracts** | `test-v12-stabilization.ts` | **PASS** (`7/7`) | v1.2 stabilization preserved |
| **2D Layout Validator** | `python scripts/validate-2d-layout.py` | **PASS** (`9/9`) | `10` rooms, `226` furniture, `8` workstations, `0` errors/warnings |
| **Python Engine** | `python -m unittest discover -s python_engine -p "test_*.py" -v` | **PASS** (`42/42`, `58.837 s`) | Full P1–P10 Python suite (`0` failures) |
| **Rust Clippy** | `cargo clippy --locked --all-targets -- -D warnings` | **PASS** (`0` warnings) | Re-verified after `pty.rs` coalescing fix |
| **Rust Store Check** | `cargo check --locked --features microsoft-store` | **PASS** (`0`) | Re-verified after `pty.rs` coalescing fix |
| **Rust Unit/Integration** | `cargo test --locked` | **PASS** (`53/54` prior + fixed `1/1` = `54/54`) | Initial run caught `conpty_10000_line_stress_coalesces_bounded_ring_and_exits_cleanly` (`641` chunks due to un-gated `12 ms` fast-path); fixed in `pty.rs` (`120 ms` idle gate + `68 ms` burst interval) and re-verified **`PASS` in `4.49 s`** |
| **Release Build (`test-isolation`)** | `bun run tauri build --no-bundle --features test-isolation` | **PASS** (`8m44s`) | `test-results/bin/atelier-os-p10_1-iso.exe` (`16,117,760` bytes, `-207,872` B vs P10; `vendor-pdf` eliminated) |
| **Native Windows E2E (Pre-final-tweak exe)** | `python scripts/verify_p10_1_desktop_isolated.py` (`task-287`) | **PASS** (`0` console/page errors) | Fail-closed `exit(78)`, Studio Rooms `"false"`, TopBar/HUD clean, Composer present, Room Labels off keeps `6 -> 6` (3D) & `6` (2D) agent badges, Terminal suspends (`animations_paused: true`, `brain_paused: true`, `scheduler_blocked: true`, `webgl_render_delta_1_5s: 0`), Integrations 4 tabs, Shortcuts, Usage popover, host DB unchanged (`63D551CE...`) |
| **Native Windows E2E (Post-tweak exe `15:28:08`)** | `python scripts/verify_p10_1_desktop_isolated.py` (`task-452`) | **BLOCKED BY USER `tauri dev`** | User's `cargo run` debug window (PID `19440`, started `15:25:15`) holds `tauri_plugin_single_instance` lock; second instance exits `0` cleanly. Re-run once user closes debug window. |
| **ForensicProfiler A/B** | `compare_forensics.py` (`task-338`) | **PASS** | `P10_1_FINAL` drag `120.41 FPS` (`frame_total mean=8.516 ms`) vs `P10_BASE` `116.41 FPS` (`mean=9.258 ms`) |
| **Startup A/B** | Controlled 3-run A/B (`task-376`) | **PASS** | Cold `-8.9%` (`2,722.7 -> 2,480.4 ms`), warm `-27.4%` (`1,568.5 -> 1,138.1 ms`) |
