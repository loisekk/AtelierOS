# AtelierOS Phase 2 — Long-Duration Memory Soak, Switch Churn & Leak Audit

**Raw Dataset:** [`memory_soak.json`](file:///c:/Users/yashb/Desktop/open-agents/docs/performance/phase2_data/memory_soak.json)  
**Test Profile (Packaged `atelier-os.exe`, Intel UHD UMA):**
- `4m` (`240.6s`) continuous 3D Idle (`13` samples @ ~20s)
- `4m` (`240.6s`) continuous 2D Idle (`13` samples @ ~20s)
- `2m` (`120.6s`) active 6-walker Standup patrol (`9` samples @ ~15s)
- `100` consecutive `2D <-> 3D` view switches (checkpoints at cycles `0, 10, 25, 50, 75, 100` pre- and post-`HeapProfiler.collectGarbage`)
- `20` consecutive furniture `placeItem('plant')` -> `rotateSelected` -> `deleteSelected` -> `undo` -> `deleteSelected` cycles
- `15` Settings/Export panel open/close cycles + `10` Win32 `ShowWindow(MINIMIZE/RESTORE)` cycles

*(Protocol Note: Phase 2 uses scaled `4m`/`4m`/`2m` steady plateaus plus full `100×` switches to extrapolate `30m`/`10m` plateau behavior.)*

---

## 1. Executive Verdict

**No uncollectable memory or GPU resource leak exists across 4m idle 3D, 4m idle 2D, 100× view switches, 20× furniture edits, or 15× panel / 10× minimize cycles.** Retaining the sleeping Phaser instance successfully eliminated the Phase 0 `2D <-> 3D` recreate leak.

However, two distinct soak issues were uncovered:
1. **Periodic Idle `jsEventListeners` Allocation Churn (`+72`/`+74` collectible listeners per ~20s):** Even at 0% user activity, CDP `jsEventListeners` climbed steadily (`331 -> 1,515` over 4m 3D; `943 -> 2,023` over 4m 2D; `1,090 -> 2,940` over 2m active patrol) before snapping back cleanly to `942` on `HeapProfiler.collectGarbage()`.
2. **Windows SQLite `%APPDATA%` Override Bypass (`Tauri` KnownFolder):** On Windows, Tauri `app.path().app_data_dir()` calls Win32 `SHGetKnownFolderPath(FOLDERID_RoamingAppData)` and **ignores `%APPDATA%` environment overrides** (`77,824 B -> 106,496 B` DB size; `payload_json` `30,416 -> 30,837 B`, preserving all `291` `atelier-starter-v1` items intact).

---

## 2. Measured Plateau & Soak Series

### A. 4-Minute 3D Idle, 4-Minute 2D Idle & 2-Minute Active Patrol

| Phase (`Intel UHD`) | Start WS / Priv / JS | End WS / Priv / JS | Geometries (`start->end`) | Textures (`start->end`) | DOM Nodes (`start->end`) | Pre-GC Listeners (`start->end`) | Net JS Slope |
|---|---|---|---|---|---|---|---|
| `soak_3d_idle` (`240.6s`, 13 pts) | `1236.6 / 1007.4 / 43.93 MB` | **`1171.7 / 909.0 / 43.53 MB`** | `697 -> 697` | `127 -> 127` | `1,172 -> 1,160` | `479 -> 1,515` (`+74`/tick) | **-0.10 MB/min (flat)** |
| `soak_2d_idle` (`240.6s`, 13 pts) | `2087.2 / 2198.2 / 167.29 MB` | **`1815.9 / 1821.7 / 164.24 MB`** | `697 -> 697` | `127 -> 127` | `1,531 -> 1,531` | `1,015 -> 2,023` (`+72`/tick) | **-0.76 MB/min (flat)** |
| `soak_active_agents` (`120.6s`, 9 pts) | `1931.1 / 1938.7 / 168.41 MB` | **`1934.5 / 1929.9 / 178.18 MB`** | `697 -> 697` | `127 -> 127` | `1,657 -> 1,546` | `2,396 -> 2,940` | `+4.89 MB/min` collectible churn |

*All Three.js WebGL objects (`697` geometries, `127` textures) stayed bit-identical across the entire 10 minutes.*

### B. 100 Consecutive `2D <-> 3D` View Switches (Post-GC Checkpoints)

| Cycle Checkpoint | Working Set (MB) | Private Commit (MB) | JS Heap Used (MB) | DOM Nodes | JS Event Listeners | Geometries | Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| `0` (post-GC baseline) | 1,905.08 | 1,901.11 | **163.78** | **1,546** | **942** | 697 | 127 |
| `10` (post-GC) | 1,966.86 | 1,958.72 | 164.90 | 1,546 | 942 | 697 | 127 |
| `25` (post-GC) | 1,967.78 | 1,958.84 | 164.92 | 1,546 | 1,016 | 697 | 127 |
| `50` (post-GC) | 1,960.55 | 1,950.80 | 163.61 | 1,546 | 942 | 697 | 127 |
| `75` (post-GC) | 1,960.25 | 1,949.72 | 163.62 | 1,546 | 942 | 697 | 127 |
| `100` (post-GC) | **1,952.99** | **1,941.82** | **164.83** | **1,546** | **1,016** | **697** | **127** |

**Delta across 100 full `2D <-> 3D` switches:** `+1.05 MB` JS heap (`cycle 10 -> 100`: `-0.07 MB`), **`0` DOM node leak**, **`0` Three.js geometry/texture leak**, `-16.9 MB` Private Commit (`cycle 10 -> 100`).

### C. Stress Cycles: 20× Furniture Edits & 15× Panels + 10× Minimize/Restore (Post-GC)

| Test Battery | Before (`WS / Priv / JS / DOM / List / Geom / Tex`) | After (`WS / Priv / JS / DOM / List / Geom / Tex`) | Net Post-GC Delta |
|---|---|---|---|
| `furniture_20_edit_cycles` | `1950.8 / 1939.4 / 163.62 / 1546 / 942 / 697 / 127` | `1965.6 / 1955.3 / 164.01 / 1546 / 942 / 697 / 127` | `+0.39 MB` JS, `0` DOM/Geom/Tex leak |
| `panels_15_min_10_cycles` | `1965.8 / 1955.6 / 164.03 / 1546 / 942 / 697 / 127` | `1955.7 / 1944.9 / 163.93 / 1546 / 942 / 697 / 127` | `-0.10 MB` JS, `-10.7 MB` Priv, `0` leak |

---

## 3. Root Cause & Extrapolation to 30m / 10m Plateaus

- **Extrapolation Validity:** Because `soak_3d_idle` (`4m`) and `soak_2d_idle` (`4m`) both hit **steady negative-to-flat OS Private memory slopes** (`-98.4 MB` and `-376.5 MB` as Chromium trims startup working pages) with `0` uncollectable heap/DOM/Three.js growth (`cycles 10..100` JS heap `164.90 -> 164.83 MB`), extending idle sessions to 30 minutes / 10 minutes will **remain plateaued near ~910 MB Private (3D-only)** or **~1,940 MB Private (3D+2D)**, punctuated only by V8 minor GCs sweeping the `+72/+74` idle `jsEventListeners` allocation churn triggered by simulation-time heartbeat re-renders ([`AtelierEngine.ts:1534-1545`](file:///c:/Users/yashb/Desktop/open-agents/client/atelier-planner/src/features/canvas/engine/AtelierEngine.ts#L1534-L1545)).
- **Persistence Isolation Bug Discovered During Soak (`src-tauri/src/lib.rs:110-124`):** `app.path().app_data_dir()` bypasses `APPDATA` environment overrides on Windows via `SHGetKnownFolderPath`. During `furniture_20_edit_cycles`, `placeItem` / `deleteSelected` persisted live agent patrol positions to the real DB (`size: 77,824 -> 106,496 B` WAL/pages; `payload_json: 30,416 -> 30,837 B`; `workspaces.item_count = 291`, `starter_preset_id = atelier-starter-v1`, `initialized_at = 2026-11-29T12:49:13.817Z` intact).

---

## 4. Ranked Recommendations

1. **Coalesce `idleHeartbeatTimer` -> React HUD clock updates** (only notify React on minute integer transitions and memoize `TopBar` clock sub-component) -> eliminates `+74`/`+72` detached listener churn per 20s (`~3.6` GC closures/s idle).
2. **Add an explicit `--data-dir` / `ATELIEROS_DATA_DIR` override hook in `src-tauri/src/lib.rs` (when compiled or opted in) or snapshot/backup guard in CI harnesses** -> prevents automated tests from touching real user `%APPDATA%\com.atelieros.desktop\atelieros.db`.
3. **See Memory Attribution Rank 1** for releasing or slimming sleeping Phaser 2D (`~1,000 MB` steady Private savings across 30m soaks).
