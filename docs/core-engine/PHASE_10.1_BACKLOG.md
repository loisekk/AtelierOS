# AtelierOS Phase 10.1 — Deferred Ideas & Polish Backlog

Items recorded during Phase 10 execution for future review. **None of these are implemented in Phase 10.**

1. **Duplicate `Back to Office` Header Button on Capabilities Routes**
   - Observed in `test-results/p10-desktop-screenshots/02_projects_p10.png`: `WorkspaceStageHost` renders a top-right `Back to Office` button and the embedded `CapabilitiesCenter` header renders a second `Back to Office` button directly beneath it. Hide the inner button when `embedded && hideTabStrip`.
2. **Startup Probe Deferral for Faster Cold/Warm Window Visible**
   - `cold_startup` median (`2,670.4 ms`) and `warm_startup` median (`1,012.2 ms`) were slower than Phase 9 (`1,963.2 ms` / `842.4 ms`), and transient `agy.exe` + `conhost.exe` appeared in the `warm_startup` process sample. Defer initial CLI discovery and approved-root discovery list refresh until `requestIdleCallback` / post-first-paint so startup matches or beats Phase 9.
3. **2D <-> 3D Toggle Pre-GC Listener Allocation Investigation**
   - In `p10-benchmark.json`, pre-GC `js_event_listeners` grew `+92` per toggle (`2,792 -> 3,816` over 10 switches) before collapsing cleanly back to `1,307` post-GC (`37.99 MB`). Audit Phaser/Three canvas toggle bindings to remove retained-until-GC closures and flatten the pre-GC curve.
4. **Native Hindi / Hinglish Human Speech STT Corpus Evaluation**
   - Replace synthetic Windows SAPI WAV probes with recorded human EN / HI / Hinglish commands containing project names, file paths, and CLI names across `whisper-base`, `whisper-small`, and future `sherpa-onnx` multilingual candidates.
5. **Local TTS Runtime Integration (`Mithi Tiny` / `Mithi v1 Flash` / `IndicF5` / `Kokoro`)**
   - Evaluate ONNX/quantized runtimes, reference-audio UX, license attribution, and voice naturalness before enabling `runtimeSupported=True` in `python_engine/voice_models.py` (currently truthfully flagged `runtimeSupported=False`).
6. **Live Passing Coding-Task E2E with Active Credentials & Cloud TTS Verification**
   - Re-run `verify_p10_desktop_isolated.py` with a renewed OpenCode API key (or `codex` / `claude_code` structured turn) to capture a live green `calc.py` edit + `unittest` pass + independent checker `PASS` + SHA-256 human approval -> `done`, plus user-key live verification for Fish Audio and ElevenLabs.
7. **Unified `process_runs` Row Creation for Orchestrator Direct Dispatches**
   - Create canonical `process_runs` rows when `orchestrator.py` dispatches direct CLI turns so `tasks.latest_run_id` links directly via FK instead of leaving `latest_run_id = null` while preserving run provenance inside `verificationJson`.
8. **Typeperf Collector Timeout Hardening in `benchmark_desktop.py`**
   - Handle `subprocess.TimeoutExpired` gracefully inside `sample_gpu_window` when Windows `typeperf` stalls past `15s` under high RAM/CPU contention.
9. **Browser Preview Headless Playwright Regression Suite**
   - Add a repeatable `vite preview` Playwright check verifying `Browser Preview` copy on LeftPanel, RightPanel, Terminal, Processes, and Capabilities panels without native Tauri globals.
