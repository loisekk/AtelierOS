# AtelierOS Phase 2 — Multi-Agent Streaming, Worker Contention & Scaling Capacity

**Raw Datasets:** [`multi_agent_capacity.json`](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/phase2_data/multi_agent_capacity.json), [`active_render.json`](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/phase2_data/active_render.json)

---

## 1. Executive Verdict & Hard Scaling Limits

| Workload Dimension | Current Bottleneck / Cliff | Verified Saturation Point | Root Cause |
|---|---|---|---|
| **Packaged Tauri Gateway Transport** | **Blocked (0 events)** | Immediate (`connect` fail) | [`tauri.conf.json:39`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/tauri.conf.json#L39) `connect-src` forbids `ws://127.0.0.1:*` |
| **3D Smart Display Updating Alone (A1)** | **Scales cleanly past `24` agents (`106 FPS`)** | `>24` streaming streams (`227/s`) | `ScreenManager` throttles redraws at `150ms` (`5.6–9.8ms` mean) |
| **React Gateway UI State (`terminal_log` / `cognitive_step`) (A2)** | **14× `p95` frame spike (`7.4 -> 105.1 ms`)** | **`6` concurrent streaming agents (`~62 events/s`)** | [`App.tsx:378-468`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/app/App.tsx#L378-L468) mutates React state (`[...currentLogs, log]`) per token without batching |
| **Moving 3D Staff Avatars (`agent_scaling`)** | **Collapses to `<5 FPS` (`2.1 -> 1.2 FPS` pre-rAF fix)** | **`6`–`12` walking agents** | Exponential rAF spin + [`unifiedNav.ts:310`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/simulation/unifiedNav.ts#L310) scan + `31` unbatched meshes/rig (`48` agents = `100 ms` CPU render) |
| **External Worker CPU Contention (`Scenario B`)** | **Idle unaffected (`131.7 FPS`), 6-walker degrades gracefully** | Tolerates `6` heavy Python workers (`33.2%` CPU) | WebView2 isolated from Python; visual loop remains GPU/rAF-bound |

---

## 2. Critical Transport Finding: Packaged Binary Blocks Local WebSocket

When attempting to point packaged `atelier-os.exe` at `ws://127.0.0.1:18765/ws/cognitive` (`Scenario A`), Chromium immediately rejected the socket (`tauri_ws_csp_probe = {'blocked': True, 'reason': 'onerror_or_csp'}`).

**Exact Cause ([`tauri.conf.json:39`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/tauri.conf.json#L39)):**
```json
"connect-src": "'self' ipc: http://ipc.localhost blob: data:"
```
Neither `ws://127.0.0.1:*` nor `http://127.0.0.1:*` is permitted in the packaged CSP. Consequently, [`useGateway.ts`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/workspace/hooks/useGateway.ts#L17) (`ws://127.0.0.1:8000/ws/cognitive`) works in Vite browser dev (`vite preview`) but **cannot open a WebSocket to `python_engine/main.py` inside the packaged desktop binary** until either loopback `ws://127.0.0.1:* http://127.0.0.1:*` is explicitly scoped in `connect-src` or the Python gateway bridges over Tauri IPC.

---

## 3. Scenario A1 vs. A2: Streaming Telemetry Load (`1, 3, 6, 12, 24` Agents × 10 Hz)

To isolate Three.js `ScreenManager` cost from React state churn:
- **Scenario A1 (`tauri_engine_direct`):** Drives `eng.updateAgentLog` + `eng.updateAgentStatus` inside packaged `atelier-os.exe` directly (`10..227 events/s`).
- **Scenario A2 (`scenario_a_real_ws_edge`):** Serves the identical production `dist/` bundle via `vite preview` + Edge and streams real `terminal_log` + `cognitive_step` JSON frames over WebSocket through `useGateway -> App.handleGatewayMessage`. *(Note: `react_commits` telemetry reads `0` because production `vite build` strips `<Profiler onRender>` unless `react-dom/profiling` is aliased; frame impact is isolated directly by the A1 vs A2 delta.)*

| Concurrent Agents | A1 Events/s | A1 FPS | A1 p95 (ms) | A1 SmartDisp (ms) | A1 WS (MB) | A2 Real-WS Events/s | A2 FPS | A2 p95 (ms) | A2 DOM Listeners | A2 JS Heap (MB) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **1** | 10.0/s | 107.32 | 7.60 | 9.82 | 1,258.4 | 10.0/s | **93.73** | **7.40** | 3,156 | 51.04 |
| **3** | 30.0/s | 101.32 | 8.00 | 8.43 | 1,256.6 | 30.0/s | **81.26** | **21.10** | 2,466 | 67.13 |
| **6** | 58.4/s | 100.09 | 7.50 | 8.70 | 1,253.4 | 61.6/s | **63.93** | **97.20** | **8,193** | 51.22 |
| **12** | 116.8/s | 99.08 | 8.00 | 5.89 | 1,254.5 | 123.2/s | **56.26** | **90.30** | **14,403** | 68.67 |
| **24** | 227.4/s | **106.07** | **7.70** | **5.60** | 1,266.1 | 240.0/s | **62.15** | **105.10** | 3,363 *(post-GC)* | 63.40 |

### Why A2 Degrades at `6+` Agents While A1 Stays Flat at `106 FPS`
Look at [`App.tsx:377-432`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/app/App.tsx#L377-L432) and [`L460-L468`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/app/App.tsx#L460-L468):
1. Every single `terminal_log` executes `setLogs(prev => ({ ...prev, [agentId]: [...(prev[agentId] || []), logMessage] }))` — allocating an unbounded `O(N)` copied log array (`O(N^2)` over a session) and forcing full `App` tree reconciliation on every streamed token chunk!
2. Every `cognitive_step` triggers **three** separate React setters (`setBrainResponses`, `setLogs`, `showToast`), plus `useEffect(..., [isConnected, tasks, auditLog, brainResponses, placedItems])` calls `engineRef.current?.setLiveDisplayContext(...)` even when the CEO HUD or log drawer is closed.

---

## 4. Scenario B: 6 Concurrent External Compute Workers (`33.24%` Machine CPU Contention)

Running `6` real external Python processes executing continuous math loops (`33.24%` host CPU on i5-12450HX) alongside packaged `atelier-os.exe`:

| Condition | Host Worker CPU (%) | AtelierOS CPU (%) | rAF FPS | 1% Low FPS | p95 (ms) | `webgl_frames` | WS / Private (MB) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Idle 3D under external load | 33.24% | 0.0% | **131.72** | 14.03 | **7.1** | 15 | 1,266.0 / 1,003.9 |
| 6-walker Standup under load | 33.24% | 8.11% | **21.46** | 3.79 | **90.1** | 660 | 1,283.4 / 1,022.1 |

`atelier-os.exe` maintains responsive idle compositing (`131.7 FPS`) and linear scheduling tolerance (`21.5 FPS` with 6 walkers) under heavy external worker CPU load.

---

## 5. Ranked Capacity Recommendations (Target: Smooth `24+` Concurrent Agents)

1. **Coalesce WebSocket UI state updates in a `100ms`–`150ms` ring buffer (`useGateway` / `App.tsx:378-431`):** Accumulate incoming `terminal_log` / `cognitive_step` batches in a ref with a max per-agent line cap (`<= 200` lines) and flush to React at `<= 10 Hz` instead of once per token (`14×` lower `p95` jitter at 24 agents).
2. **Scope `connect-src` in [`tauri.conf.json:39`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src-tauri/tauri.conf.json#L39) or route via Tauri command/event bridge** if `python_engine` connects from the packaged desktop binary (`ws://127.0.0.1:8000` + `http://127.0.0.1:8000`, keeping all non-loopback domains blocked).
3. **Fix `scheduleAnimateFrame` single-rAF invariant + share character rig geometries/materials** (per Active Render Rank 1 & Rank 3) so moving `24+` 3D agents simultaneously stays `>30 FPS` instead of stalling at `1.2–2.1 FPS`.
