# AtelierOS Phase 10.1 (M4.1) — Known Limitations & Pending Checks

1. **Final post-tweak live desktop verification & 3-run benchmark blocked by active user `tauri dev` window:**
   - At `2026-12-20 15:25:15`, a user-launched `cargo run --no-default-features` process (`target\debug\atelier-os.exe`, PID `19440`) started independently. Because `src-tauri/src/lib.rs:4495` registers `tauri_plugin_single_instance`, any second `atelier-os.exe` exits `0` immediately after focusing the existing window.
   - To respect host safety, PID `19440` was **not** terminated. Once closed, run:
     - `python scripts/verify_p10_1_desktop_isolated.py test-results/bin/atelier-os-p10_1-iso.exe`
     - `python scripts/benchmark_desktop.py --exe test-results/bin/atelier-os-p10_1-iso.exe --runs 3 --out-json test-results/p10_1-verified-benchmark.json --out-screenshots test-results/p10_1-verified-screenshots`
     - Rebuild clean production binary without `--features test-isolation`: `bun run tauri build --no-bundle` (note: `client/atelier-planner/src-tauri/target/release/atelier-os.exe` currently holds the `test-isolation` binary; the pre-10.1 production binary remains backed up at `C:\Users\yashb\AppData\Local\AtelierOSBackups\phase10-baseline-20261220T082947Z\atelier-os-phase10-prod.exe`).
2. **Pre-existing first-standup shadow-map refresh stall (`~3.4–3.5 s`):**
   - `ForensicProfiler` measured `pass_render_shadow_cpu` max `3,406.0 ms` (`P10_BASE`) and `3,498.6 ms` (`P10_1_FINAL`) on the first directional shadow refresh during Standup on the RTX 3050 laptop. Pre-existing from Phase 10; not changed in Phase 10.1 to stay scoped.
3. **Host RAM contention during measurements:**
   - System memory stayed at `81–87%` (`12.8–14.4 GiB / 15.71 GiB`) during testing, causing absolute `t_window_visible_ms` drift across runs taken minutes apart. Back-to-back A/B testing (`task-376`) confirmed actual cold (`-8.9%`) and warm (`-27.4%`) speedups.
4. **Live third-party credentials & local speech runtimes:**
   - Live OpenCode API billing, OpenAI/ElevenLabs/Cartesia cloud TTS keys, local Kokoro/Piper/Whisper weights, and Hindi/Hinglish human speech corpus evaluation remain pending user-provided credentials and weights. `UsagePopover` reports `Not available` truthfully whenever no documented CLI/API quota source exists.
5. **Integrations `Apps & Services` initial state:**
   - Displays an honest empty-state hint until the Python sidecar is started and returns the integration catalog; live OAuth requires user-supplied app credentials.
6. **Git state & host DB note:**
   - All Phase 10 and Phase 10.1 work sits uncommitted in the working tree on `feat/core-engine-phase-10`.
   - Host `%APPDATA%\com.atelieros.desktop\atelieros.db` SHA-256 stayed identical (`63D551CE...`) throughout all isolated Phase 10.1 runs; it subsequently changed to `17A2B90B617E9A26D351E0D24CCD3D222EABA88DA52A3905CABCA529F3691FE1` when the user's debug instance (`PID 19440`) opened.
