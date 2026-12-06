# AtelierOS Phase 3 — Multi-Agent Capacity & WebSocket Streaming Results

> Measured against `atelier-os.exe` (`test-isolation` release build) and `vite preview` + Microsoft Edge (`docs/performance/phase3_data/final/multi_agent_capacity.json`, plus 3D walker scaling in `docs/performance/phase3_data/final/active_render.json`).
> Comparator: Phase 2 baseline (`docs/performance/phase2_data/multi_agent_capacity.json` and `phase2_data/active_render.json`).

---

## 1. Executive Summary

| Requirement | Result | Evidence |
|---|---|---|
| **Packaged Tauri desktop WebSocket unblocked cleanly** | **Passed (`blocked: false`)** | `tauri_ws_csp_probe`: `{'blocked': True, 'reason': 'onerror_or_csp'}` -> **`{'blocked': False, 'opened': True}`** under tightened loopback CSP (`ws://127.0.0.1:*`, `ws://localhost:*`, HTTP equivalents). |
| **Packaged Tauri end-to-end 24-agent WS stream** | **Passed (`81.76 FPS`)** | `A3-TauriRealWS` (`atelier-os.exe` connected via `useGateway` to real WS server, `24` concurrent agents, `936` events / `246.3 events/s`): **`81.76 FPS`**, `frame_total mean = 11.60 ms`, `smart_displays mean = 6.76 ms`. |
| **24 concurrent streaming agents without React stalls** | **Solved (`120 ms` ring-buffer batching)** | Edge `A2-RealWS` at `24` agents (`246.3 events/s`): **`62.15 -> 75.01 FPS`**, `p95`: **`105.1 -> 62.5 ms`**, `js_heap`: `63.4 -> 42.72 MB`, DOM nodes constant at `1,158`; `A1-Tauri` engine direct: **`111.08 FPS`** (`p95 = 7.2 ms`). |
| **Independent 3D walking agent scaling (`6/12/24/48`)** | **Verified (`45–50` iGPU / `124–140` dGPU FPS)** | `48` simultaneous walking agents: Intel UHD **`1.24 -> 45.47 FPS`** (`p95 = 48.7 ms`); RTX 3050 **`0.57 -> 124.05 FPS`** (`p95 = 13.9 ms`). |
| **6 external Python compute workers competing on CPU** | **Verified (`2.6×` standup gain)** | Idle under load: `144.03 FPS` (`0` WebGL draws). 6-agent standup under 6 external Python workers: `21.46 ->` **`55.97 FPS`** (`p50 = 7.0 ms`, `p95 = 41.7 ms`). |

---

## 2. Streaming Concurrency Benchmark (`1 -> 24` Concurrent Agents)

| Agents | `A1-Tauri` FPS (`P2 -> P3`) | `A1` `p95` ms | `A2-RealWS` Edge FPS (`P2 -> P3`) | `A2` `p95` ms (`P2 -> P3`) | `A2` `smartDisp` Mean | `A2` JS Heap (`P2 -> P3`) |
|---:|---:|---:|---:|---:|---:|---:|
| **1** (`10.3/s`) | `107.32 ->` **130.29** | **7.1** | `93.73 ->` **123.55** | `7.4 ->` **7.3** | 7.47 ms | `51.04 -> 62.87 MB` |
| **3** (`30.8/s`) | `101.32 ->` **127.29** | **7.2** | `81.26 ->` **87.61** | `21.1 -> 41.8` | 8.73 ms | `67.13 -> 62.44 MB` |
| **6** (`61.6/s`) | `100.09 ->` **103.40** | **7.5** | `63.93 ->` **79.87** | `97.2 ->` **55.5** | 8.93 ms | `51.22 -> 50.63 MB` |
| **12** (`123.2/s`) | `99.08 ->` **100.16** | **7.3** | `56.26 ->` **81.12** | `90.3 ->` **55.5** | 6.93 ms | `68.67 ->` **51.62 MB** |
| **24** (`246.3/s`) | `106.07 ->` **111.08** | **7.2** | `62.15 ->` **75.01** | `105.1 ->` **62.5** | 7.75 ms | `63.40 ->` **42.72 MB** |

### Packaged Tauri End-to-End Real WebSocket (`Scenario A3`, `24` Agents)
- Transport: `atelier-os.exe` `useGateway()` connected directly via `?gateway=ws://127.0.0.1:18765/ws/cognitive` (`ws_connected: true`).
- Throughput: `936` events in `3.8s` (**`246.3 events/s`**).
- Render timing: **`81.76 FPS`**, `p50 = 7.0 ms`, `p95 = 55.5 ms`, `webgl_frames = 24`, `frame_total mean = 11.60 ms` (`max = 29.10 ms`), `smart_displays mean = 6.76 ms` (`max = 9.40 ms`), working set `1,183.86 MB`, private `884.67 MB`.
- Chromium Long Animation Frame (`long-animation-frame`) profiling on `atelier-os.exe` at `24` agents recorded only `1` JS scheduler commit `>50 ms` (`67 ms`) across the steady-state 4s burst; remaining compositor waits showed `blockingDuration = 0 ms`.

*(Note: `react_commits` reads `0` in both Phase 2 and Phase 3 Edge runs because React's `<Profiler>` callback is a production-build no-op; frame pacing, `js_heap_mb`, `dom.nodes`, and Chromium `long-animation-frame` were measured directly against the production bundle instead.)*

---

## 3. Root-Cause Fixes Implemented (Stage 5 + Stage 6 Transport Alignment)

1. **Coalesced Gateway Ring-Buffer Batcher (`gatewayStreamBuffer.ts`, `App.tsx`)**
   - Added `GatewayStreamBatcher` flushing at `STREAM_FLUSH_INTERVAL_MS = 120 ms` (`<= 8.3 Hz`) across `pushLog()`, `pushBrainResponse()`, `setDagSteps()`, and `setToast()`.
   - Eliminated per-chunk `[...(prev[id] || []), msg]` array reallocations (`appendCappedLogs` bounds history at `MAX_AGENT_LOG_LINES = 200` per agent) and eliminated synchronous `24×` `engineRef.current.updateDAG()` -> `roomBoards.redraw()` bursts inside WebSocket `onmessage`.
   - Capped inspected agent log viewer DOM to the most recent `60` lines (`.slice(-60)`), holding DOM nodes flat at `1,158` across `1..24` agents, and stabilized `handleGatewayMessage` callback dependencies using `placedItemsRef`.
2. **Loopback WebSocket CSP & Token Auth Support (`tauri.conf.json`, `useGateway.ts`)**
   - Updated `connect-src` in `tauri.conf.json:39` to permit loopback WebSocket/HTTP connections (`ws://127.0.0.1:* http://127.0.0.1:* ws://localhost:* http://localhost:*`) while continuing to block arbitrary remote hosts.
   - Added `buildAuthenticatedGatewayUrl()` and `atelier.gatewayToken.v1` / `?token=` support in `useGateway.ts` aligned with Stage 6 `python_engine` token enforcement.

---

## 4. Verification Status

- `bun run test:gateway`: verifies `600`-log / `24`-agent burst collapses to `1` batch commit, per-agent log ring-buffer bounds strictly at `200`, `dagSteps` coalescing, and token URL sanitization.
- Real `%APPDATA%\com.atelieros.desktop\atelieros.db` SHA-256 unchanged before and after `multiagent` suite: `21719de314a20937a950136e7da560167192d4055c0f88946896c333b2f1d1a9`.
