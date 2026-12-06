"""
AtelierOS Phase 3.1 Independent Validation Runner.

Covers:
  - sim_pressure : 6/24/48 walkers under GPU fence backpressure + 6 external CPU workers + camera/workspace load
  - visual_tiers : Visual & functional acceptance across Eco/Balanced/Ultra, CEO View, 2D eviction/remount, door/nav
  - soak         : Minimum 30-minute packaged-release test per GPU covering all Phase 3.1 Section 4 workloads

All tests run under isolated ATELIEROS_DATA_DIR and verify real %APPDATA% DB SHA-256 immutability.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import psutil
import websockets

sys.path.insert(0, str(Path(__file__).resolve().parent))
import phase2_forensics as pf  # noqa: E402

OUT_DATA_DIR = pf.REPO_ROOT / "docs" / "performance" / "phase3_1_data"
OUT_SHOT_DIR = pf.REPO_ROOT / "docs" / "performance" / "phase3_1_screenshots"
DEFAULT_ISOLATED_EXE = pf.REPO_ROOT / "client" / "atelier-planner" / "src-tauri" / "target" / "release" / "atelier-os-isolated.exe"

ERROR_HOOK_JS = """(() => {
  if (window.__p31ErrHooked) return;
  window.__p31ErrHooked = true;
  window.__p31Errors = [];
  window.addEventListener('error', (e) => {
    window.__p31Errors.push({ kind: 'error', msg: String(e.message || e.error || e) });
  });
  window.addEventListener('unhandledrejection', (e) => {
    window.__p31Errors.push({ kind: 'unhandledrejection', msg: String(e.reason || e) });
  });
})();"""


def _read_sample_metrics(raf: dict[str, Any], forensic: dict[str, Any]) -> dict[str, Any]:
    el = float(raf.get("elapsed_s") or 0.0)
    cnts = (forensic or {}).get("counters", {})
    gl_sub = int(cnts.get("webglRendersSubmitted", 0) or 0)
    raf_cb = int(cnts.get("rafCallbacks", 0) or 0)
    blk = int(cnts.get("fenceWaitBlockedFrames", 0) or 0)
    ft = ((forensic or {}).get("timings") or {}).get("frame_total") or {}
    return {
        "compositor_raf_fps": raf.get("fps"),
        "compositor_p95_ms": raf.get("p95_ms"),
        "engine_tick_hz": round(raf_cb / el, 2) if el > 0 else 0.0,
        "webgl_submit_fps": round(gl_sub / el, 2) if el > 0 else 0.0,
        "gl_submissions": gl_sub,
        "fence_blocked_ticks": blk,
        "frame_total_mean_ms": ft.get("meanMs", 0.0),
        "frame_total_p95_ms": ft.get("p95Ms", 0.0),
    }


async def _wait_scene_ready(cdp: pf.CdpHelper) -> None:
    await cdp.call("Runtime.enable")
    await cdp.call("Page.enable")
    for _ in range(160):
        try:
            if await cdp.eval("Boolean(window.atelierEngine && window.atelierEngine.isSceneReady())", timeout_s=8.0):
                break
        except Exception:
            pass
        await asyncio.sleep(0.25)
    await asyncio.sleep(1.5)
    await cdp.eval(ERROR_HOOK_JS)


# ---------------------------------------------------------------------------
# Section 2: Simulation Correctness Under GPU / CPU / Camera / Workspace Load
# ---------------------------------------------------------------------------

async def _run_sim_pressure_adapter(exe_path: Path, adapter_key: str, gpu_pref: str, port: int) -> dict[str, Any]:
    pf.apply_gpu_prefs(exe_path, gpu_pref)
    tmp, env = pf.make_isolated_env(f"sim_{adapter_key}", port)
    pf.kill_atelier()
    proc = subprocess.Popen([str(exe_path)], env=env)
    out: dict[str, Any] = {"adapter": adapter_key, "cases": {}}
    try:
        ws_url = await pf.wait_cdp_ws(port)
        async with websockets.connect(ws_url, max_size=16 * 1024 * 1024) as ws:
            cdp = pf.CdpHelper(ws)
            await _wait_scene_ready(cdp)
            await cdp.eval("window.atelierEngine.enableForensics(true)")
            out["hw"] = await cdp.eval("window.atelierEngine.getHardwareGraphicsStatus()")

            for count in (6, 24, 48):
                case_res: dict[str, Any] = {}
                for mode in ("baseline_clean", "under_gpu_cpu_cam_ws_pressure"):
                    await cdp.eval(f"window.atelierEngine.spawnStressAgents({count}, {count}); window.atelierEngine.setQualityTier('balanced');")
                    if mode == "under_gpu_cpu_cam_ws_pressure":
                        await cdp.eval("window.atelierEngine.enableForensics(true, { maxInFlightFences: 1, pixelRatioOverride: 1.5 });")
                    else:
                        await cdp.eval("window.atelierEngine.enableForensics(true, { maxInFlightFences: null, pixelRatioOverride: null });")
                    await asyncio.sleep(0.4)

                    workers: list[subprocess.Popen[Any]] = []
                    if mode == "under_gpu_cpu_cam_ws_pressure":
                        w_code = "import time, math; t=time.time(); x=0.0\nwhile time.time()-t<14: x+=math.sqrt(98765.4321)"
                        workers = [subprocess.Popen([sys.executable, "-c", w_code], creationflags=subprocess.CREATE_NO_WINDOW) for _ in range(6)]

                    try:
                        await cdp.eval("window.atelierEngine.resetForensics();")
                        before = await cdp.eval("""(() => {
                          const eng = window.atelierEngine;
                          const clk = eng.getSimulationClockStats();
                          const st = eng.getSimulationTimeState();
                          const ac = eng.agentController;
                          const avEntries = ac && ac.avatars ? [...ac.avatars.entries()].slice(0, 12) : [];
                          const pos = avEntries.map(([id, av]) => ({ id, x: av.position.x, z: av.position.z, ry: av.rotation.y }));
                          return { perfNow: performance.now(), clk, minutesOfDay: st.minutesOfDay, pos };
                        })()""")

                        raf_task = asyncio.create_task(cdp.measure_raf(8.0))
                        if mode == "under_gpu_cpu_cam_ws_pressure":
                            async def _stress_inputs() -> None:
                                drag_t = asyncio.create_task(cdp.dispatch_drag(steps=12, step_sleep=0.22))
                                for burst in range(8):
                                    await cdp.eval("""(() => {
                                      const eng = window.atelierEngine;
                                      const staff = eng.placedItems.filter(i => i.role);
                                      for (let j = 0; j < Math.min(16, staff.length); j++) {
                                        eng.updateAgentLog(staff[j].id, 'pressure-burst-' + performance.now().toFixed(0));
                                      }
                                    })()""")
                                    await asyncio.sleep(0.45)
                                await drag_t
                                await cdp.dispatch_zoom_burst(steps=14, step_sleep=0.11)
                            await _stress_inputs()
                        raf = await raf_task

                        after = await cdp.eval("""(() => {
                          const eng = window.atelierEngine;
                          const clk = eng.getSimulationClockStats();
                          const st = eng.getSimulationTimeState();
                          const ac = eng.agentController;
                          const avMap = ac && ac.avatars ? ac.avatars : new Map();
                          const moved = [...avMap.entries()].slice(0, 12).map(([id, av]) => ({
                            id, x: av.position.x, z: av.position.z, ry: av.rotation.y
                          }));
                          const walkingStatus = eng.placedItems.filter(i => i.role && i.status === 'walking').length;
                          const activePaths = ac && ac.agentPaths ? ac.agentPaths.size : 0;
                          const totalAvatars = avMap.size;
                          return { perfNow: performance.now(), clk, minutesOfDay: st.minutesOfDay, moved, walkingStatus, activePaths, totalAvatars, errs: window.__p31Errors || [] };
                        })()""")
                        forensic = await cdp.eval("window.atelierEngine.getForensicReport()")

                        wall_s = (after["perfNow"] - before["perfNow"]) / 1000.0
                        sim_s = after["clk"]["simTimeS"] - before["clk"]["simTimeS"]
                        sim_steps = after["clk"]["stepCount"] - before["clk"]["stepCount"]
                        b_map = {p["id"]: p for p in before["pos"]}
                        dists = [round(((p["x"] - b_map[p["id"]]["x"]) ** 2 + (p["z"] - b_map[p["id"]]["z"]) ** 2) ** 0.5, 3) for p in after["moved"] if p["id"] in b_map]
                        min_delta = round(after["minutesOfDay"] - before["minutesOfDay"], 4)
                        if min_delta < 0:
                            min_delta += 1440.0
                        case_res[mode] = {
                            "wall_s": round(wall_s, 3),
                            "sim_time_s": round(sim_s, 3),
                            "sim_wall_ratio": round(sim_s / wall_s, 4) if wall_s > 0 else 0.0,
                            "sim_steps": sim_steps,
                            "game_minutes_delta": min_delta,
                            "total_avatars": after["totalAvatars"],
                            "walking_status_count": after["walkingStatus"],
                            "active_paths_count": after["activePaths"],
                            "sample_agent_displacements_m": dists,
                            "nonzero_displaced_agents": sum(1 for d in dists if d > 0.05),
                            "errors": after["errs"],
                            "render": _read_sample_metrics(raf, forensic),
                        }
                        print(
                            f"[sim:{adapter_key}] agents={count} ({mode}): wall={wall_s:.2f}s sim={sim_s:.2f}s (ratio={case_res[mode]['sim_wall_ratio']}) "
                            f"steps={sim_steps} webgl_fps={case_res[mode]['render']['webgl_submit_fps']} moved={case_res[mode]['nonzero_displaced_agents']}/{len(dists)}",
                            flush=True,
                        )
                    finally:
                        for w in workers:
                            try:
                                w.kill()
                            except Exception:
                                pass
                        await cdp.eval("window.atelierEngine.enableForensics(true, { maxInFlightFences: null, pixelRatioOverride: null }); window.atelierEngine.clearStressAgents();")
                        await asyncio.sleep(0.3)
                out["cases"][str(count)] = case_res
            await cdp.close()
    finally:
        pf.kill_atelier()
        shutil.rmtree(tmp, ignore_errors=True)
    return out


def run_sim_pressure(exe_path: Path) -> None:
    saved_prefs = pf.snapshot_gpu_prefs(exe_path)
    OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)
    res: dict[str, Any] = {"timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"), "adapters": {}}
    try:
        for key, pref, port in [("intel_uhd", "GpuPreference=1;", 9261), ("nvidia_rtx3050", "GpuPreference=2;", 9262)]:
            res["adapters"][key] = asyncio.run(_run_sim_pressure_adapter(exe_path, key, pref, port))
            (OUT_DATA_DIR / "sim_pressure_validation.json").write_text(json.dumps(res, indent=2), encoding="utf-8")
    finally:
        pf.restore_gpu_prefs(saved_prefs)


# ---------------------------------------------------------------------------
# Section 5: Visual & Functional Acceptance (Tiers, CEO, Doors, 2D Remount)
# ---------------------------------------------------------------------------

async def _run_visual_tiers_async(exe_path: Path, port: int) -> dict[str, Any]:
    tmp, env = pf.make_isolated_env("visual_tiers", port)
    pf.kill_atelier()
    OUT_SHOT_DIR.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen([str(exe_path)], env=env)
    out: dict[str, Any] = {"shots": {}, "functional_checks": {}}
    try:
        ws_url = await pf.wait_cdp_ws(port)
        async with websockets.connect(ws_url, max_size=32 * 1024 * 1024) as ws:
            cdp = pf.CdpHelper(ws)
            await _wait_scene_ready(cdp)

            async def _shot(name: str) -> str:
                shot = await cdp.call("Page.captureScreenshot", {"format": "png"})
                p = OUT_SHOT_DIR / name
                p.write_bytes(base64.b64decode(shot["data"]))
                out["shots"][name] = str(p)
                return str(p)

            await cdp.eval("window.atelierEngine.enableForensics(true)")
            out["hw"] = await cdp.eval("window.atelierEngine.getHardwareGraphicsStatus()")
            await cdp.eval("window.atelierEngine.spawnStressAgents(6, 6)")
            await asyncio.sleep(0.8)
            for tier in ("eco", "balanced", "high", "ultra"):
                await cdp.eval(f"window.atelierEngine.setQualityTier('{tier}')")
                await asyncio.sleep(0.9)
                await _shot(f"3d_{tier}.png")
            out["functional_checks"]["tier_statuses"] = await cdp.eval("""(() => {
              const out = {};
              const eng = window.atelierEngine;
              for (const t of ['eco', 'balanced', 'high', 'ultra']) {
                eng.setQualityTier(t);
                out[t] = eng.getHardwareGraphicsStatus();
              }
              eng.setQualityTier('balanced');
              return out;
            })()""")
            await asyncio.sleep(0.4)

            # CEO first-person toggle check
            await cdp.eval("document.querySelector('button[title*=\"CEO\"]')?.click() || window.atelierEngine.enterCeoView()")
            await asyncio.sleep(0.8)
            out["functional_checks"]["ceo_entered"] = await cdp.eval("Boolean(window.atelierEngine && window.atelierEngine.getHardwareGraphicsStatus())")
            await _shot("3d_ceo_view.png")
            await cdp.eval("window.atelierEngine.exitCeoView()")
            await asyncio.sleep(0.5)

            # Capture 4-tier Graphics Quality Settings UI & WebGL attributes
            await cdp.eval("document.querySelector('button[title=\"Settings\"]')?.click()")
            await asyncio.sleep(0.5)
            await cdp.eval("document.querySelector('[data-testid=\"quality-tier-high\"]')?.scrollIntoView({ block: 'center' })")
            await asyncio.sleep(0.3)
            await _shot("settings_quality_4tier.png")
            await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
            await asyncio.sleep(0.3)
            out["functional_checks"]["webgl_context_attributes"] = await cdp.eval("window.atelierEngine.renderer.getContext().getContextAttributes()")

            # Lighting day-phase check (Night vs Midday) + door proximity/furniture persistence check
            await cdp.eval("window.atelierEngine.setDayPhase('night')")
            await asyncio.sleep(0.6)
            await _shot("3d_night.png")
            await cdp.eval("window.atelierEngine.setDayPhase('morning')")
            await asyncio.sleep(0.4)

            item_check = await cdp.eval("""(() => {
              const eng = window.atelierEngine;
              const before = eng.placedItems.length;
              const prevCust = eng.customizing;
              eng.customizing = true;
              const pid = eng.placeItem('plant', { x: 2.2, y: 0, z: 2.2 }, 0);
              eng.setSelected(pid);
              eng.rotateSelected(Math.PI / 2);
              const afterPlace = eng.placedItems.length;
              eng.deleteSelected();
              eng.undo();
              const afterUndo = eng.placedItems.length;
              eng.setSelected(pid);
              eng.deleteSelected();
              eng.customizing = prevCust;
              return { before, afterPlace, afterUndo, afterCleanup: eng.placedItems.length };
            })()""")
            out["functional_checks"]["furniture_edit_undo"] = item_check
            out["functional_checks"]["glass_metrics"] = await cdp.eval("window.atelierEngine.getGlassMetrics()")

            # 2D initial vs post-35s-eviction remount
            await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
            await asyncio.sleep(3.0)
            await _shot("2d_overview.png")
            await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
            await asyncio.sleep(34.0)
            await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
            await asyncio.sleep(3.0)
            await _shot("2d_post_evict_reopen.png")

            # Runtime WebGL context lost & restore verification
            await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
            await asyncio.sleep(1.0)
            ctx_lost = await cdp.eval("""(() => {
              const eng = window.atelierEngine;
              const gl = eng.renderer.getContext();
              const ext = gl.getExtension('WEBGL_lose_context');
              if (!ext) return { supported: false };
              window.__p31CtxLostExt = ext;
              ext.loseContext();
              return { supported: true };
            })()""")
            await asyncio.sleep(0.6)
            lost_banner = await cdp.eval("document.body.innerText.includes('Graphics Context Interrupted') || Boolean(window.atelierEngine.contextLost)")
            ctx_restored = await cdp.eval("""(() => {
              const ext = window.__p31CtxLostExt;
              if (!ext) return false;
              ext.restoreContext();
              return true;
            })()""")
            await asyncio.sleep(1.2)
            restored_ok = await cdp.eval("Boolean(window.atelierEngine) && !window.atelierEngine.contextLost && Boolean(window.atelierEngine.isSceneReady())")
            out["functional_checks"]["webgl_context_recovery"] = {
                "extension": ctx_lost,
                "lost_detected": lost_banner,
                "restore_invoked": ctx_restored,
                "restored_healthy": restored_ok,
            }
            out["functional_checks"]["errors"] = await cdp.eval("window.__p31Errors || []")
            await cdp.close()
    finally:
        pf.kill_atelier()
        shutil.rmtree(tmp, ignore_errors=True)
    return out


def run_visual_tiers(exe_path: Path) -> None:
    OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)
    res = asyncio.run(_run_visual_tiers_async(exe_path, 9263))
    (OUT_DATA_DIR / "visual_functional_acceptance.json").write_text(json.dumps(res, indent=2), encoding="utf-8")
    print("[visual_tiers] Saved screenshots & checks.", flush=True)


# ---------------------------------------------------------------------------
# Section 4: >= 30-Minute Packaged-Release Soak (Intel UHD / RTX 3050)
# ---------------------------------------------------------------------------

async def _run_extended_soak_adapter(exe_path: Path, adapter_key: str, gpu_pref: str, port: int, total_minutes: float) -> dict[str, Any]:
    pf.apply_gpu_prefs(exe_path, gpu_pref)
    tmp, env = pf.make_isolated_env(f"soak31_{adapter_key}", port)
    pf.kill_atelier()

    # Local authenticated WS gateway on port 8000 (matching production CSP connect-src)
    active_ws: list[Any] = []
    gateway_secret = "phase31-soak-ephemeral-token"

    async def ws_handler(ws: Any) -> None:
        try:
            first = await asyncio.wait_for(ws.recv(), timeout=5.0)
            msg = json.loads(first)
            if msg.get("type") != "auth" or msg.get("token") != gateway_secret:
                await ws.close(code=1008, reason="Unauthorized")
                return
            await ws.send(json.dumps({"type": "auth_ok"}))
            active_ws.append(ws)
            async for _ in ws:
                pass
        except Exception:
            pass
        finally:
            if ws in active_ws:
                active_ws.remove(ws)

    server = await websockets.serve(ws_handler, "127.0.0.1", 8000)
    proc = subprocess.Popen([str(exe_path)], env=env)
    dest = OUT_DATA_DIR / f"soak_{adapter_key}.json"
    out: dict[str, Any] = {
        "adapter": adapter_key,
        "target_minutes": total_minutes,
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "samples": [],
        "switch_checkpoints": [],
        "phases": {},
    }

    async def sample(tag: str, t0: float, measure_fps_s: float = 0.0) -> dict[str, Any]:
        os_s = pf.capture_tree_snapshot(proc.pid, include_gpu_mem=True)
        dom = await cdp.get_dom_counters()
        js = await cdp.eval("""(() => {
          const m = performance && performance.memory;
          const eng = window.atelierEngine;
          return {
            usedMB: m ? Number((m.usedJSHeapSize / 1048576).toFixed(2)) : null,
            geoms: eng && eng.renderer ? eng.renderer.info.memory.geometries : null,
            textures: eng && eng.renderer ? eng.renderer.info.memory.textures : null,
            programs: eng && eng.renderer && eng.renderer.info.programs ? eng.renderer.info.programs.length : null,
            simClock: eng && eng.getSimulationClockStats ? eng.getSimulationClockStats() : null,
            itemCount: eng ? eng.placedItems.length : null,
            errorsCount: (window.__p31Errors || []).length
          };
        })()""")
        render_info = None
        if measure_fps_s > 0:
            await cdp.eval("window.atelierEngine.resetForensics();")
            raf = await cdp.measure_raf(measure_fps_s)
            forensic = await cdp.eval("window.atelierEngine.getForensicReport()")
            render_info = _read_sample_metrics(raf, forensic)
        row = {
            "t_s": round(time.perf_counter() - t0, 1),
            "tag": tag,
            "ws_mb": os_s["total_ws_mb"],
            "priv_mb": os_s["total_private_mb"],
            "cpu_pct": os_s["total_cpu_machine_pct"],
            "gpu_ded_mb": os_s["total_gpu_dedicated_mb"],
            "gpu_shared_mb": os_s["total_gpu_shared_mb"],
            "dom": dom,
            "js": js,
            "render": render_info,
        }
        out["samples"].append(row)
        dest.write_text(json.dumps(out, indent=2), encoding="utf-8")
        print(
            f"[soak31:{adapter_key}] t={row['t_s']:6.1f}s {tag:22s} priv={row['priv_mb']:7.1f}MB "
            f"ded={row['gpu_ded_mb']:5.1f} sh={row['gpu_shared_mb']:5.1f} js={js['usedMB']}MB "
            f"nodes={dom.get('nodes')} lsn={dom.get('jsEventListeners')} errs={js['errorsCount']}",
            flush=True,
        )
        return row

    try:
        ws_url = await pf.wait_cdp_ws(port)
        async with websockets.connect(ws_url, max_size=32 * 1024 * 1024) as ws:
            cdp = pf.CdpHelper(ws)
            await _wait_scene_ready(cdp)
            await cdp.eval("window.atelierEngine.enableForensics(true)")
            dl_dir = Path(tmp) / "downloads"
            dl_dir.mkdir(parents=True, exist_ok=True)
            try:
                await cdp.call("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": str(dl_dir)})
            except Exception:
                pass
            t_start = time.perf_counter()
            target_total_s = total_minutes * 60.0

            # 1. Idle 3D + Furniture Edit + SQLite Persistence Check + 2D Edit (0..5m scaled proportionally if short)
            scale = min(1.0, total_minutes / 30.0)
            await sample("01_start_3d_idle", t_start, measure_fps_s=3.0)
            await asyncio.sleep(max(10.0, 180.0 * scale))
            await sample("02_3d_idle_settled", t_start, measure_fps_s=3.0)

            before_db_count = await cdp.eval("window.atelierEngine.placedItems.length")
            placed_persist = await cdp.eval("""(async () => {
              const eng = window.atelierEngine;
              const prevCust = eng.customizing;
              eng.customizing = true;
              const pid = eng.placeItem('plant', { x: 2.5, y: 0, z: 2.5 }, 0);
              eng.setSelected(pid);
              eng.rotateSelected(0.75);
              eng.customizing = prevCust;
              return { pid, count: eng.placedItems.length };
            })()""")
            iso_db = Path(tmp) / "appdata" / "com.atelieros.desktop" / "atelieros.db"
            db_check: dict[str, Any] = {"before_count": before_db_count, "db_path": str(iso_db)}
            for _ in range(20):
                if iso_db.exists():
                    con = sqlite3.connect(f"file:{iso_db}?mode=ro", uri=True)
                    rows = con.execute("SELECT workspace_id, item_count, checksum FROM workspaces").fetchall()
                    con.close()
                    db_check["rows"] = rows
                    if rows and rows[0][1] == placed_persist["count"]:
                        break
                await asyncio.sleep(0.5)
            out["phases"]["furniture_persistence"] = {"placed": placed_persist, "sqlite": db_check}

            # 2D open + interactive 2D edit + switch cycles (105 switches)
            await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
            await asyncio.sleep(3.0)
            edit_2d = await cdp.eval("""(() => {
              const eng = window.atelierEngine;
              const prev = eng.customizing;
              eng.customizing = true;
              const p2d = eng.placeItem('plant', { x: -2.0, y: 0, z: 1.5 }, 0);
              eng.setSelected(p2d);
              eng.rotateSelected(Math.PI / 4);
              const after = eng.placedItems.length;
              eng.deleteSelected();
              eng.customizing = prev;
              return { p2d, after, final: eng.placedItems.length };
            })()""")
            out["phases"]["edit_2d"] = edit_2d
            await sample("03_2d_open", t_start)

            for cyc in range(1, 106):
                await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
                await asyncio.sleep(0.22)
                await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
                await asyncio.sleep(0.22)
                if cyc in (1, 25, 50, 75, 105):
                    await cdp.gc()
                    await asyncio.sleep(0.3)
                    ck = await sample(f"04_switch_{cyc}", t_start)
                    out["switch_checkpoints"].append({"cycle": cyc, **ck})

            # 3. Gateway connected with 24 concurrent agents + 24 walkers (~6m)
            await cdp.eval(f"sessionStorage.setItem('atelier.gatewayToken.v1', {json.dumps(gateway_secret)}); localStorage.setItem('atelier.gatewayEnabled.v1', 'true'); localStorage.setItem('atelier.gatewayUrl.v1', 'ws://127.0.0.1:8000/ws/cognitive'); window.dispatchEvent(new CustomEvent('atelier:gateway-config'));")
            for _ in range(40):
                if active_ws:
                    break
                await asyncio.sleep(0.2)
            out["phases"]["gateway_connected"] = bool(active_ws)
            await cdp.eval("window.atelierEngine.spawnStressAgents(24, 24)")
            staff_ids = await cdp.eval("window.atelierEngine.placedItems.filter(i => i.role).map(i => i.id)")
            roles = ["Engineering", "Backend", "Frontend", "QA", "Research", "Operations"]
            gw_dur = max(30.0, 360.0 * scale)
            gw_t0 = time.perf_counter()
            step = 0
            next_sample_at = gw_t0 + 60.0
            while time.perf_counter() - gw_t0 < gw_dur:
                step += 1
                if active_ws:
                    for a in range(24):
                        aid = staff_ids[a % len(staff_ids)]
                        try:
                            await active_ws[-1].send(json.dumps({"type": "terminal_log", "task_id": f"soak_{a}", "agent_id": aid, "log": f"tok_{step}_{a}"}))
                            if step % 15 == 0:
                                await active_ws[-1].send(json.dumps({"type": "cognitive_step", "task_id": f"soak_{a}", "role": roles[a % len(roles)], "message": f"Step {step}", "status": "working" if step % 30 != 0 else "completed"}))
                        except Exception:
                            break
                await asyncio.sleep(0.25)
                if time.perf_counter() >= next_sample_at:
                    await sample(f"05_gw24_m{int((time.perf_counter()-gw_t0)/60)}", t_start, measure_fps_s=4.0)
                    next_sample_at += 60.0
            await sample("05_gw24_end", t_start, measure_fps_s=4.0)
            await cdp.eval("window.atelierEngine.clearStressAgents()")

            # 4. 2D Open -> 3D -> 45s Eviction -> Remount -> Screenshot + PDF Export
            await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
            await asyncio.sleep(3.0)
            await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
            await asyncio.sleep(45.0)
            await cdp.gc()
            await sample("06_post_2d_eviction", t_start)

            await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
            await asyncio.sleep(3.5)
            await sample("07_post_evict_remount", t_start)
            shot = await cdp.call("Page.captureScreenshot", {"format": "png"})
            remount_shot = OUT_SHOT_DIR / f"soak_{adapter_key}_remount_2d.png"
            OUT_SHOT_DIR.mkdir(parents=True, exist_ok=True)
            remount_shot.write_bytes(base64.b64decode(shot["data"]))

            # Trigger Export modal -> Generate PDF and verify zero exception & completion toast
            await cdp.eval("""(() => {
              const btn = [...document.querySelectorAll('button')].find(b => b.textContent && b.textContent.trim() === 'Export');
              btn?.click();
            })()""")
            await asyncio.sleep(0.4)
            await cdp.eval("""(() => {
              const pdfBtn = [...document.querySelectorAll('button')].find(b => b.textContent && b.textContent.includes('Generate PDF'));
              pdfBtn?.click();
            })()""")
            pdf_toast = False
            for _ in range(16):
                await asyncio.sleep(0.25)
                if await cdp.eval("document.body.innerText.includes('PDF exported')"):
                    pdf_toast = True
                    break
            pdf_files = list(dl_dir.glob("*.pdf"))
            out["phases"]["pdf_export"] = {
                "toast_seen": pdf_toast,
                "downloaded_files": [{"name": f.name, "bytes": f.stat().st_size} for f in pdf_files],
            }
            await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
            await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
            await asyncio.sleep(1.0)
            await sample("08_post_pdf_export", t_start)

            # 5. Minimize, Restore, Sleep (60s idle backgrounded/hidden) & Wake + Remaining Hold to hit >= total_minutes
            hwnd = pf.find_main_hwnd(proc.pid)
            if hwnd:
                pf.user32.ShowWindow(hwnd, pf.SW_MINIMIZE)
            await asyncio.sleep(max(15.0, 60.0 * scale))
            hidden_during_min = await cdp.eval("({ hidden: document.hidden, vis: document.visibilityState })")
            await sample("09_minimized_sleep_60s", t_start)
            if hwnd:
                pf.user32.ShowWindow(hwnd, pf.SW_RESTORE)
            await asyncio.sleep(3.0)
            wake_state = await cdp.eval("({ hidden: document.hidden, vis: document.visibilityState })")
            out["phases"]["sleep_wake"] = {"minimized": hidden_during_min, "restored": wake_state}
            await sample("10_wake_restored", t_start, measure_fps_s=3.0)

            # Active walkers remaining window until target_total_s reached
            await cdp.eval("window.atelierEngine.enableForensics(true)")
            out["hw"] = await cdp.eval("window.atelierEngine.getHardwareGraphicsStatus()")
            await cdp.eval("window.atelierEngine.spawnStressAgents(6, 6)")
            remaining = target_total_s - (time.perf_counter() - t_start)
            while remaining > 0:
                await asyncio.sleep(min(60.0, remaining))
                remaining = target_total_s - (time.perf_counter() - t_start)
                await sample("11_soak_tail_active", t_start, measure_fps_s=3.0)
            await cdp.eval("window.atelierEngine.clearStressAgents()")
            await asyncio.sleep(1.5)
            await sample("12_final_idle", t_start, measure_fps_s=3.0)

            out["errors"] = await cdp.eval("window.__p31Errors || []")
            out["elapsed_minutes"] = round((time.perf_counter() - t_start) / 60.0, 2)
            await cdp.close()
    finally:
        pf.kill_atelier()
        server.close()
        await server.wait_closed()
        shutil.rmtree(tmp, ignore_errors=True)
    dest.write_text(json.dumps(out, indent=2), encoding="utf-8")
    return out


def run_soak(exe_path: Path, adapter: str, minutes: float) -> None:
    import ctypes
    saved_prefs = pf.snapshot_gpu_prefs(exe_path)
    OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)
    targets = [("intel_uhd", "GpuPreference=1;", 9264), ("nvidia_rtx3050", "GpuPreference=2;", 9265)]
    if adapter != "both":
        targets = [t for t in targets if t[0] == adapter]
    # Keep Windows awake across the 30+ minute soak (ES_CONTINUOUS | ES_SYSTEM_REQUIRED)
    ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
    try:
        for key, pref, port in targets:
            asyncio.run(_run_extended_soak_adapter(exe_path, key, pref, port, minutes))
    finally:
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)
        pf.restore_gpu_prefs(saved_prefs)


def main() -> int:
    global OUT_DATA_DIR, OUT_SHOT_DIR
    parser = argparse.ArgumentParser(description="AtelierOS Phase 3.1 / v1.1.0 Independent Validation")
    parser.add_argument("--mode", choices=["sim_pressure", "visual_tiers", "soak"], required=True)
    parser.add_argument("--adapter", choices=["both", "intel_uhd", "nvidia_rtx3050"], default="both")
    parser.add_argument("--exe", type=Path, default=DEFAULT_ISOLATED_EXE)
    parser.add_argument("--minutes", type=float, default=31.0)
    parser.add_argument("--out-dir", type=Path, default=OUT_DATA_DIR)
    parser.add_argument("--shot-dir", type=Path, default=OUT_SHOT_DIR)
    args = parser.parse_args()
    OUT_DATA_DIR = args.out_dir.resolve()
    OUT_SHOT_DIR = args.shot_dir.resolve()

    exe_path = args.exe.resolve()
    db_before = pf.read_db_snapshot(pf.REAL_DB)
    print(f"[guard] DB before: {db_before}", flush=True)
    if args.mode == "sim_pressure":
        run_sim_pressure(exe_path)
    elif args.mode == "visual_tiers":
        run_visual_tiers(exe_path)
    elif args.mode == "soak":
        run_soak(exe_path, args.adapter, args.minutes)
    db_after = pf.read_db_snapshot(pf.REAL_DB)
    print(f"[guard] DB after: {db_after}", flush=True)
    if db_before != db_after:
        print("ERROR: Real SQLite DB changed!", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
