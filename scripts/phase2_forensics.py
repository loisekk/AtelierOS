#!/usr/bin/env python3
"""
AtelierOS Phase 2 Deep Runtime Performance, Memory Attribution, Soak & Multi-Agent Forensics.

Safely isolates `%APPDATA%`, `%LOCALAPPDATA%`, and `WEBVIEW2_USER_DATA_FOLDER` into temporary
directories populated from a read-only copy of the user's SQLite database so the real database
and v1.0.0 release assets are NEVER modified. Restores Windows `UserGpuPreferences` and display
refresh rate strictly inside `try/finally`.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import ctypes
import ctypes.wintypes as wt
import hashlib
import json
import os
import re
import shutil
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import winreg
from pathlib import Path
from typing import Any

import psutil
import websockets

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_EXE = REPO_ROOT / "client" / "atelier-planner" / "src-tauri" / "target" / "release" / "atelier-os.exe"
REAL_DB = Path(os.environ.get("APPDATA", "")) / "com.atelieros.desktop" / "atelieros.db"
WEBVIEW_EXE = Path(r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\158.0.4370.45\msedgewebview2.exe")
REG_GPU_PREF = r"Software\Microsoft\DirectX\UserGpuPreferences"
OUT_DIR = REPO_ROOT / "docs" / "performance" / "phase2_data"

# Win32 Display Refresh constants
ENUM_CURRENT_SETTINGS = -1
CDS_UPDATEREGISTRY = 0x00000001
DISP_CHANGE_SUCCESSFUL = 0
DM_DISPLAYFREQUENCY = 0x00400000
SW_MINIMIZE = 6
SW_RESTORE = 9

user32 = ctypes.windll.user32


class DEVMODEW(ctypes.Structure):
    _fields_ = [
        ("dmDeviceName", ctypes.c_wchar * 32),
        ("dmSpecVersion", wt.WORD),
        ("dmDriverVersion", wt.WORD),
        ("dmSize", wt.WORD),
        ("dmDriverExtra", wt.WORD),
        ("dmFields", wt.DWORD),
        ("dmPositionX", wt.LONG),
        ("dmPositionY", wt.LONG),
        ("dmDisplayOrientation", wt.DWORD),
        ("dmDisplayFixedOutput", wt.DWORD),
        ("dmColor", wt.SHORT),
        ("dmDuplex", wt.SHORT),
        ("dmYResolution", wt.SHORT),
        ("dmTTOption", wt.SHORT),
        ("dmCollate", wt.SHORT),
        ("dmFormName", ctypes.c_wchar * 32),
        ("dmLogPixels", wt.WORD),
        ("dmBitsPerPel", wt.DWORD),
        ("dmPelsWidth", wt.DWORD),
        ("dmPelsHeight", wt.DWORD),
        ("dmDisplayFlags", wt.DWORD),
        ("dmDisplayFrequency", wt.DWORD),
    ]


def get_display_hz() -> int:
    dm = DEVMODEW()
    dm.dmSize = ctypes.sizeof(DEVMODEW)
    if user32.EnumDisplaySettingsW(None, ENUM_CURRENT_SETTINGS, ctypes.byref(dm)):
        return int(dm.dmDisplayFrequency)
    return 0


def set_display_hz(hz: int) -> bool:
    dm = DEVMODEW()
    dm.dmSize = ctypes.sizeof(DEVMODEW)
    if not user32.EnumDisplaySettingsW(None, ENUM_CURRENT_SETTINGS, ctypes.byref(dm)):
        return False
    if dm.dmDisplayFrequency == hz:
        return True
    dm.dmDisplayFrequency = hz
    dm.dmFields = DM_DISPLAYFREQUENCY
    rc = user32.ChangeDisplaySettingsW(ctypes.byref(dm), 0)
    time.sleep(0.6)
    return rc == DISP_CHANGE_SUCCESSFUL


def _get_gpu_pref(name: str) -> str | None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_GPU_PREF) as k:
            return str(winreg.QueryValueEx(k, name)[0])
    except FileNotFoundError:
        return None


def _set_gpu_pref(name: str, val: str | None) -> None:
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, REG_GPU_PREF) as k:
        if val is None:
            try:
                winreg.DeleteValue(k, name)
            except FileNotFoundError:
                pass
        else:
            winreg.SetValueEx(k, name, 0, winreg.REG_SZ, val)


def _gpu_pref_targets(exe_path: Path) -> list[str]:
    targets = [str(exe_path.resolve())]
    wv_root = Path(r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application")
    if wv_root.is_dir():
        for p in sorted(wv_root.glob("*/msedgewebview2.exe")):
            targets.append(str(p.resolve()))
    elif WEBVIEW_EXE.exists():
        targets.append(str(WEBVIEW_EXE.resolve()))
    return list(dict.fromkeys(targets))


def snapshot_gpu_prefs(exe_path: Path) -> dict[str, str | None]:
    return {t: _get_gpu_pref(t) for t in _gpu_pref_targets(exe_path)}


def apply_gpu_prefs(exe_path: Path, val: str | None) -> None:
    for t in _gpu_pref_targets(exe_path):
        _set_gpu_pref(t, val)


def restore_gpu_prefs(saved: dict[str, str | None]) -> None:
    for name, val in saved.items():
        _set_gpu_pref(name, val)


def read_db_snapshot(db_path: Path) -> dict[str, Any]:
    if not db_path.exists():
        return {"exists": False}
    sha = hashlib.sha256(db_path.read_bytes()).hexdigest()
    conn = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        row = conn.execute(
            "SELECT workspace_id, starter_preset_id, item_count, length(payload_json) FROM workspaces WHERE workspace_id='default'"
        ).fetchone()
        return {
            "exists": True,
            "size_bytes": db_path.stat().st_size,
            "sha256": sha,
            "default_row": list(row) if row else None,
        }
    finally:
        conn.close()


def kill_atelier() -> None:
    for p in psutil.process_iter(["name", "pid"]):
        if "atelier-os" in (p.info["name"] or "").lower():
            for ch in p.children(recursive=True):
                try:
                    ch.kill()
                except psutil.Error:
                    pass
            try:
                p.kill()
            except psutil.Error:
                pass
    time.sleep(0.5)


def make_isolated_env(tag: str, cdp_port: int) -> tuple[Path, dict[str, str]]:
    base = Path(tempfile.mkdtemp(prefix=f"atelier_p2_{tag}_"))
    appdata = base / "appdata"
    local = base / "localappdata"
    wdata = base / "webview2"
    db_dir = appdata / "com.atelieros.desktop"
    db_dir.mkdir(parents=True, exist_ok=True)
    local.mkdir(parents=True, exist_ok=True)
    wdata.mkdir(parents=True, exist_ok=True)
    if REAL_DB.exists():
        shutil.copy2(REAL_DB, db_dir / "atelieros.db")
    env = os.environ.copy()
    env["APPDATA"] = str(appdata)
    env["LOCALAPPDATA"] = str(local)
    env["ATELIEROS_DATA_DIR"] = str(db_dir)
    env["WEBVIEW2_USER_DATA_FOLDER"] = str(wdata)
    env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={cdp_port}"
    return base, env


def find_main_hwnd(pid: int) -> int | None:
    found: list[int] = []

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def cb(hwnd: int, _lp: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        wpid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
        if wpid.value != pid:
            return True
        buf = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, buf, 256)
        if "AtelierOS" in buf.value:
            found.append(hwnd)
            return False
        return True

    user32.EnumWindows(cb, 0)
    return found[0] if found else None


def classify_proc(p: psutil.Process) -> str:
    try:
        nm = (p.name() or "").lower()
        if "atelier-os" in nm:
            return "main_rust"
        cmd = " ".join(p.cmdline()).lower()
        if "--type=gpu-process" in cmd:
            return "webview_gpu"
        if "--type=renderer" in cmd:
            return "webview_renderer"
        if "--type=utility" in cmd:
            m = re.search(r"--utility-sub-type=([a-z0-9_.-]+)", cmd)
            return f"webview_utility:{m.group(1) if m else 'other'}"
        if "--type=crashpad" in cmd:
            return "webview_crashpad"
        if "msedgewebview2" in nm:
            return "webview_browser"
        return nm
    except psutil.Error:
        return "unknown"


def sample_pdh_gpu_mem_and_eng(pids: set[int]) -> dict[int, dict[str, float]]:
    """Collect per-PID GPU Dedicated, Shared (MB) and Engine utilization (%) via Windows typeperf."""
    if not pids:
        return {}
    counters = [
        r"\GPU Process Memory(*)\Dedicated Usage",
        r"\GPU Process Memory(*)\Shared Usage",
        r"\GPU Engine(*)\Utilization Percentage",
    ]
    res = subprocess.run(
        ["typeperf", *counters, "-sc", "1"],
        capture_output=True,
        text=True,
        timeout=20,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    out_map: dict[int, dict[str, float]] = {pid: {"gpu_ded_mb": 0.0, "gpu_shared_mb": 0.0, "gpu_eng_pct": 0.0} for pid in pids}
    lines = [l.strip() for l in res.stdout.splitlines() if l.strip() and l.strip().startswith('"')]
    if len(lines) < 2:
        return out_map
    headers = next(csv.reader([lines[0]]))
    values = next(csv.reader([lines[-1]]))
    pat_mem = re.compile(r"GPU Process Memory\(pid_(\d+)_.*\\(Dedicated Usage|Shared Usage)", re.I)
    pat_eng = re.compile(r"GPU Engine\(pid_(\d+)_.*\\Utilization Percentage", re.I)
    for col, val_s in zip(headers[1:], values[1:]):
        try:
            v = float(val_s)
        except ValueError:
            continue
        m1 = pat_mem.search(col)
        if m1:
            pid = int(m1.group(1))
            if pid in out_map:
                key = "gpu_ded_mb" if "Dedicated" in m1.group(2) else "gpu_shared_mb"
                out_map[pid][key] = round(out_map[pid][key] + v / 1048576.0, 2)
            continue
        m2 = pat_eng.search(col)
        if m2:
            pid = int(m2.group(1))
            if pid in out_map:
                out_map[pid]["gpu_eng_pct"] = round(max(out_map[pid]["gpu_eng_pct"], v), 2)
    return out_map


def capture_tree_snapshot(root_pid: int, include_gpu_mem: bool = True) -> dict[str, Any]:
    root_p = psutil.Process(root_pid)
    procs = [root_p] + root_p.children(recursive=True)
    logical_cores = psutil.cpu_count(logical=True) or 1
    for p in procs:
        try:
            p.cpu_percent(None)
        except psutil.Error:
            pass
    time.sleep(0.45)

    # Keep the SAME Process instances so cpu_percent(None) measures the exact delta over sleep!
    alive_procs: list[psutil.Process] = []
    for p in procs:
        try:
            if p.is_running():
                alive_procs.append(p)
        except psutil.Error:
            pass
    pid_set = {p.pid for p in alive_procs}
    gpu_pdh = sample_pdh_gpu_mem_and_eng(pid_set) if include_gpu_mem else {}

    rows = []
    tot_ws = 0.0
    tot_priv = 0.0
    tot_vms = 0.0
    tot_cpu = 0.0
    tot_ded = 0.0
    tot_shared = 0.0

    for p in alive_procs:
        try:
            mi = p.memory_info()
            ws = mi.rss / 1048576.0
            priv = getattr(mi, "private", mi.rss) / 1048576.0
            vms = mi.vms / 1048576.0
            peak_ws = getattr(mi, "peak_wset", mi.rss) / 1048576.0
            cpu_m = p.cpu_percent(None) / logical_cores
            role = classify_proc(p)
            g = gpu_pdh.get(p.pid, {"gpu_ded_mb": 0.0, "gpu_shared_mb": 0.0, "gpu_eng_pct": 0.0})
            tot_ws += ws
            tot_priv += priv
            tot_vms += vms
            tot_cpu += cpu_m
            tot_ded += g["gpu_ded_mb"]
            tot_shared += g["gpu_shared_mb"]
            rows.append({
                "pid": p.pid,
                "ppid": p.ppid(),
                "exe": p.name(),
                "role": role,
                "ws_mb": round(ws, 2),
                "private_mb": round(priv, 2),
                "commit_vms_mb": round(vms, 2),
                "peak_ws_mb": round(peak_ws, 2),
                "cpu_machine_pct": round(cpu_m, 2),
                "gpu_dedicated_mb": g["gpu_ded_mb"],
                "gpu_shared_mb": g["gpu_shared_mb"],
                "gpu_eng_pct": g["gpu_eng_pct"],
                "uptime_s": round(time.time() - p.create_time(), 1),
            })
        except psutil.Error:
            pass

    return {
        "pid_count": len(rows),
        "total_ws_mb": round(tot_ws, 2),
        "total_private_mb": round(tot_priv, 2),
        "total_commit_vms_mb": round(tot_vms, 2),
        "total_cpu_machine_pct": round(tot_cpu, 2),
        "total_gpu_dedicated_mb": round(tot_ded, 2),
        "total_gpu_shared_mb": round(tot_shared, 2),
        "processes": rows,
    }


async def wait_cdp_ws(port: int, timeout_s: float = 25.0) -> str:
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < timeout_s:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=1.0) as r:
                for t in json.loads(r.read().decode("utf-8")):
                    if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                        return str(t["webSocketDebuggerUrl"])
        except Exception:
            await asyncio.sleep(0.1)
    raise RuntimeError(f"Timed out locating CDP page on port {port}")


class CdpHelper:
    def __init__(self, ws: Any) -> None:
        self.ws = ws
        self.mid = 0
        self._pending: dict[int, asyncio.Future[dict[str, Any]]] = {}
        self._reader = asyncio.create_task(self._read_loop())

    async def _read_loop(self) -> None:
        try:
            async for raw in self.ws:
                d = json.loads(raw)
                msg_id = d.get("id")
                if msg_id is not None and msg_id in self._pending:
                    fut = self._pending.pop(msg_id)
                    if not fut.done():
                        fut.set_result(d)
        except Exception as exc:
            for fut in self._pending.values():
                if not fut.done():
                    fut.set_exception(exc)
            self._pending.clear()

    async def close(self) -> None:
        if not self._reader.done():
            self._reader.cancel()
            try:
                await self._reader
            except asyncio.CancelledError:
                pass

    def next_id(self) -> int:
        self.mid += 1
        return self.mid

    async def call(self, method: str, params: dict[str, Any] | None = None, timeout_s: float = 25.0) -> dict[str, Any]:
        msg_id = self.next_id()
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._pending[msg_id] = fut
        await self.ws.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
        d = await asyncio.wait_for(fut, timeout=timeout_s)
        if "error" in d:
            raise RuntimeError(f"CDP {method} error: {d['error']}")
        return d.get("result", {})

    async def eval(self, expr: str, timeout_s: float = 25.0) -> Any:
        res = await self.call("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True}, timeout_s=timeout_s)
        if "exceptionDetails" in res:
            return {"__eval_error": res["exceptionDetails"]}
        return res.get("result", {}).get("value")

    async def measure_raf(self, seconds: float) -> dict[str, Any]:
        ms = int(seconds * 1000)
        return await self.eval(
            f"""new Promise(resolve => {{
              const times = [];
              const t0 = performance.now();
              const eng = window.atelierEngine;
              const startGl = eng && eng.renderer ? eng.renderer.info.render.frame : 0;
              function tick(now) {{
                times.push(now);
                if (now - t0 >= {ms}) {{
                  const endGl = eng && eng.renderer ? eng.renderer.info.render.frame : 0;
                  const deltas = [];
                  for (let i = 1; i < times.length; i++) deltas.push(times[i] - times[i - 1]);
                  deltas.sort((a, b) => a - b);
                  const n = deltas.length;
                  const p50 = n ? deltas[Math.floor(n * 0.5)] : 0;
                  const p95 = n ? deltas[Math.min(n - 1, Math.floor(n * 0.95))] : 0;
                  const p99 = n ? deltas[Math.min(n - 1, Math.floor(n * 0.99))] : 0;
                  const mx = n ? deltas[n - 1] : 0;
                  const slowN = Math.max(1, Math.ceil(n * 0.01));
                  const slowSlice = deltas.slice(Math.max(0, n - slowN));
                  const slowMean = slowSlice.length ? slowSlice.reduce((a, b) => a + b, 0) / slowSlice.length : 0;
                  const totalS = n ? (times[times.length - 1] - times[0]) / 1000 : 0;
                  resolve({{
                    frames: n,
                    elapsed_s: Number(totalS.toFixed(3)),
                    fps: Number((totalS > 0 ? n / totalS : 0).toFixed(2)),
                    fps_1pct_low: Number((slowMean > 0 ? 1000 / slowMean : 0).toFixed(2)),
                    p50_ms: Number(p50.toFixed(2)),
                    p95_ms: Number(p95.toFixed(2)),
                    p99_ms: Number(p99.toFixed(2)),
                    max_ms: Number(mx.toFixed(2)),
                    webgl_frames: endGl - startGl,
                  }});
                  return;
                }}
                requestAnimationFrame(tick);
              }}
              requestAnimationFrame(tick);
            }})"""
        )

    async def get_dom_counters(self) -> dict[str, Any]:
        return await self.call("Memory.getDOMCounters")

    async def gc(self) -> None:
        await self.call("HeapProfiler.collectGarbage")

    async def dispatch_drag(self, cx: int = 720, cy: int = 450, steps: int = 12, step_sleep: float = 0.25) -> None:
        await self.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": cx, "y": cy})
        await self.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": cx, "y": cy, "button": "left", "clickCount": 1})
        for i in range(steps):
            dx = 140 * (1 if i % 2 == 0 else -1)
            dy = 28 * (1 if (i // 2) % 2 == 0 else -1)
            await self.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": cx + dx, "y": cy + dy, "button": "left", "buttons": 1})
            await asyncio.sleep(step_sleep)
        await self.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": cx, "y": cy, "button": "left", "clickCount": 1})

    async def dispatch_zoom_burst(self, cx: int = 720, cy: int = 450, steps: int = 24, step_sleep: float = 0.11) -> None:
        for i in range(steps):
            delta = -200 if i % 2 == 0 else 200
            await self.call("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": cx, "y": cy, "deltaX": 0, "deltaY": delta})
            await asyncio.sleep(step_sleep)


def summarize_v8_cpu_profile(profile: dict[str, Any], top_n: int = 12) -> list[dict[str, Any]]:
    nodes = {n["id"]: n for n in profile.get("nodes", [])}
    hits: dict[int, int] = {}
    for sid in profile.get("samples", []):
        hits[sid] = hits.get(sid, 0) + 1
    total_samples = max(1, len(profile.get("samples", [])))
    by_fn: dict[tuple[str, str, int], int] = {}
    for nid, cnt in hits.items():
        cf = nodes.get(nid, {}).get("callFrame", {})
        key = (cf.get("functionName") or "(anon)", cf.get("url") or "(native)", int(cf.get("lineNumber", -1)))
        by_fn[key] = by_fn.get(key, 0) + cnt
    ranked = sorted(by_fn.items(), key=lambda kv: -kv[1])[:top_n]
    return [
        {
            "fn": k[0],
            "url": k[1].split("/")[-1],
            "line": k[2] + 1 if k[2] >= 0 else 0,
            "samples": cnt,
            "self_pct": round((cnt / total_samples) * 100.0, 2),
        }
        for k, cnt in ranked
    ]


# ---------------------------------------------------------------------------
# Suite 1: Active Render Profile (Intel UHD vs RTX 3050)
# ---------------------------------------------------------------------------

async def profile_single_adapter(exe_path: Path, adapter_key: str, gpu_pref: str | None, port: int) -> dict[str, Any]:
    if gpu_pref is not None:
        apply_gpu_prefs(exe_path, gpu_pref)
    tmp, env = make_isolated_env(f"act_{adapter_key}", port)
    kill_atelier()
    proc = subprocess.Popen([str(exe_path)], env=env)
    report: dict[str, Any] = {"adapter_key": adapter_key, "gpu_pref": gpu_pref}
    try:
        ws_url = await wait_cdp_ws(port)
        async with websockets.connect(ws_url, max_size=16 * 1024 * 1024) as ws:
            cdp = CdpHelper(ws)
            await cdp.call("Runtime.enable")
            await cdp.call("Performance.enable")
            await cdp.call("Profiler.enable")
            await cdp.call("Profiler.setSamplingInterval", {"interval": 500})

            for attempt in range(120):
                try:
                    ready = await cdp.eval("Boolean(window.atelierEngine && window.atelierEngine.isSceneReady())", timeout_s=8.0)
                    if ready:
                        print(f"  [{adapter_key}] Scene ready after {attempt * 0.25:.2f}s poll", flush=True)
                        break
                except Exception as exc:
                    print(f"  [{adapter_key}] Startup poll attempt {attempt} transient wait: {type(exc).__name__}", flush=True)
                await asyncio.sleep(0.25)
            await asyncio.sleep(1.5)

            report["hw"] = await cdp.eval("window.atelierEngine.getHardwareGraphicsStatus()")
            report["gl_caps"] = await cdp.eval("""(() => {
              const gl = window.atelierEngine.renderer.getContext();
              return {
                disjointTimerExt: Boolean(gl.getExtension('EXT_disjoint_timer_query_webgl2')),
                s3tc: Boolean(gl.getExtension('WEBGL_compressed_texture_s3tc')),
                bptc: Boolean(gl.getExtension('EXT_texture_compression_bptc')),
                etc: Boolean(gl.getExtension('WEBGL_compressed_texture_etc')),
                astc: Boolean(gl.getExtension('WEBGL_compressed_texture_astc')),
                maxSamples: gl.getParameter(gl.MAX_SAMPLES),
                dpr: window.devicePixelRatio,
                innerSize: [window.innerWidth, window.innerHeight],
              };
            })()""")

            async def run_window(label: str, sec: float, action_coro: Any = None, sample_cpu_prof: bool = False, wake_render: bool = True) -> dict[str, Any]:
                print(f"  [{adapter_key}] -> {label} ({sec}s)...", flush=True)
                try:
                    if wake_render:
                        await cdp.eval("window.atelierEngine.resetForensics(); window.atelierEngine.invalidateRender(3);")
                    else:
                        await cdp.eval("window.atelierEngine.resetForensics();")
                    if sample_cpu_prof:
                        await cdp.call("Profiler.start")
                    raf_task = asyncio.create_task(cdp.measure_raf(sec))
                    pdh_holder: list[dict[str, Any]] = []

                    def _samp() -> None:
                        pdh_holder.append(capture_tree_snapshot(proc.pid, include_gpu_mem=False))

                    t_pdh = threading.Thread(target=_samp)
                    t_pdh.start()
                    if action_coro is not None:
                        await asyncio.wait_for(action_coro(), timeout=sec + 25.0)
                    raf = await asyncio.wait_for(raf_task, timeout=sec + 25.0)
                    t_pdh.join(timeout=10.0)
                    forensic = await cdp.eval("window.atelierEngine.getForensicReport()")
                    el = float(raf.get("elapsed_s") or 0.0)
                    cnts = (forensic or {}).get("counters", {})
                    gl_sub = int(cnts.get("webglRendersSubmitted", 0) or 0)
                    raf_cb = int(cnts.get("rafCallbacks", 0) or 0)
                    blocked_ticks = int(cnts.get("fenceWaitBlockedFrames", 0) or 0)
                    entry: dict[str, Any] = {
                        "label": label,
                        "raf": raf,
                        "metrics": {
                            "compositor_raf_fps": raf.get("fps"),
                            "engine_tick_hz": round(raf_cb / el, 2) if el > 0 else 0.0,
                            "webgl_submit_fps": round(gl_sub / el, 2) if el > 0 else 0.0,
                            "fence_blocked_ticks": blocked_ticks,
                            "gl_submissions": gl_sub,
                            "renderer_subpasses": raf.get("webgl_frames"),
                        },
                        "forensic": forensic,
                        "os_sample": pdh_holder[0] if pdh_holder else None,
                    }
                    if sample_cpu_prof:
                        prof_res = await cdp.call("Profiler.stop")
                        entry["v8_top_self_fns"] = summarize_v8_cpu_profile(prof_res.get("profile", {}))
                    print(
                        f"     [{adapter_key}] {label}: comp_raf={raf.get('fps')}Hz eng_tick={entry['metrics']['engine_tick_hz']}Hz "
                        f"webgl_fps={entry['metrics']['webgl_submit_fps']} (glSub={gl_sub}, blk={blocked_ticks}) "
                        f"p95_raf={raf.get('p95_ms')}ms cpu={pdh_holder[0]['total_cpu_machine_pct'] if pdh_holder else '?'}%",
                        flush=True,
                    )
                    return entry
                except Exception as exc:
                    print(f"     [{adapter_key}] {label} ERROR/TIMEOUT: {exc}", flush=True)
                    return {"label": label, "error": str(exc)}

            await cdp.eval("window.atelierEngine.enableForensics(true)")
            scenarios: dict[str, Any] = {}

            # 1. Idle (wait for dirty frames to settle first, without waking loop)
            await asyncio.sleep(1.5)
            scenarios["idle_3d"] = await run_window("idle_3d", 3.0, wake_render=False)

            # 2. A/B/C Camera drag, rotation (turntable), zoom
            scenarios["camera_orbit_drag"] = await run_window(
                "camera_orbit_drag",
                4.0,
                lambda: cdp.dispatch_drag(steps=12, step_sleep=0.25),
                sample_cpu_prof=True,
            )
            await cdp.eval("window.atelierEngine.lastInteraction = performance.now() - 12000; window.atelierEngine.setTurntable(true); window.atelierEngine.invalidateRender(4);")
            await asyncio.sleep(0.15)
            scenarios["camera_turntable_rotation"] = await run_window("camera_turntable_rotation", 3.5)
            await cdp.eval("window.atelierEngine.setTurntable(false)")
            scenarios["camera_zoom"] = await run_window("camera_zoom", 3.0, lambda: cdp.dispatch_zoom_burst(steps=24, step_sleep=0.11))

            # 3. Real Standup (6 staff walking)
            await cdp.eval("document.querySelector('button[title=\"Gather Team for Meeting\"]')?.click()")
            await asyncio.sleep(0.35)
            scenarios["standup_6_real"] = await run_window("standup_6_real", 5.0, sample_cpu_prof=True)
            await cdp.eval("window.atelierEngine.clearStressAgents()")
            await asyncio.sleep(0.8)

            # 4. Agent scaling: 6, 12, 24, 48 walking stress agents
            scaling: dict[str, Any] = {}
            for cnt in (6, 12, 24, 48):
                spawn_info = await cdp.eval(f"window.atelierEngine.spawnStressAgents({cnt}, {cnt})")
                await asyncio.sleep(0.4)
                res_s = await run_window(f"walkers_{cnt}", 4.5, sample_cpu_prof=(cnt == 24))
                res_s["spawn_info"] = spawn_info
                scaling[str(cnt)] = res_s
            scenarios["agent_scaling"] = scaling

            # 5. Simultaneous Brain Core audio + Pets + Doors active (with 6 walkers)
            await cdp.eval("window.atelierEngine.spawnStressAgents(6, 6)")
            await cdp.eval("window.atelierEngine.setSimulatedAudioOverride(new Uint8Array(64).fill(180))")
            scenarios["brain_audio_and_6_walkers"] = await run_window("brain_audio_and_6_walkers", 4.0)
            await cdp.eval("window.atelierEngine.setSimulatedAudioOverride(null)")

            # 6. Quality Tier Comparison (with 6 walkers)
            tier_cmp: dict[str, Any] = {}
            for tier in ("eco", "balanced", "high", "ultra"):
                await cdp.eval(f"window.atelierEngine.setQualityTier('{tier}')")
                await asyncio.sleep(0.5)
                tier_cmp[tier] = await run_window(f"tier_{tier}_6w", 4.0)
            await cdp.eval("window.atelierEngine.setQualityTier('balanced')")
            await asyncio.sleep(0.4)
            scenarios["quality_tiers_6_walkers"] = tier_cmp

            # 7. Pass ablation (with 6 walkers on balanced)
            ablation: dict[str, Any] = {}
            ab_configs = [
                ("baseline_balanced", "{ disableBloom: false, disableShadows: false, forceDirectRender: false, pixelRatioOverride: null, disableYieldThrottle: false }"),
                ("no_bloom", "{ disableBloom: true, disableShadows: false, forceDirectRender: false, pixelRatioOverride: null, disableYieldThrottle: false }"),
                ("no_shadows", "{ disableBloom: false, disableShadows: true, forceDirectRender: false, pixelRatioOverride: null, disableYieldThrottle: false }"),
                ("direct_render_no_composer", "{ disableBloom: false, disableShadows: false, forceDirectRender: true, pixelRatioOverride: null, disableYieldThrottle: false }"),
                ("dpr_1_0", "{ disableBloom: false, disableShadows: false, forceDirectRender: false, pixelRatioOverride: 1.0, disableYieldThrottle: false }"),
                ("no_yield_throttle", "{ disableBloom: false, disableShadows: false, forceDirectRender: false, pixelRatioOverride: null, disableYieldThrottle: true }"),
            ]
            for name, js_cfg in ab_configs:
                await cdp.eval(f"window.atelierEngine.enableForensics(true, {js_cfg})")
                await asyncio.sleep(0.3)
                ablation[name] = await run_window(f"ablation_{name}", 3.5)
            await cdp.eval("window.atelierEngine.enableForensics(true, { disableBloom: false, disableShadows: false, forceDirectRender: false, pixelRatioOverride: null, disableYieldThrottle: false })")
            scenarios["pass_ablation_6_walkers"] = ablation

            # 8. Controlled FPS caps (30, 60, 90, 120, 0) on 6 walkers
            fps_caps: dict[str, Any] = {}
            for cap in (30, 60, 90, 120, 0):
                await cdp.eval(f"window.atelierEngine.enableForensics(true, {{ fpsCap: {cap} }})")
                await asyncio.sleep(0.25)
                fps_caps[str(cap)] = await run_window(f"fps_cap_{cap}", 3.5)
            await cdp.eval("window.atelierEngine.enableForensics(true, { fpsCap: 0 })")
            scenarios["fps_caps_6_walkers"] = fps_caps

            # 9. Multiple simultaneous workspace item updates (moving items + status changes)
            async def _ws_burst() -> None:
                await cdp.eval("""(() => {
                  const eng = window.atelierEngine;
                  const staff = eng.placedItems.filter(i => i.role);
                  for (let k = 0; k < 20; k++) {
                    for (const s of staff) {
                      eng.updateAgentLog(s.id, 'Streaming chunk #' + k);
                    }
                  }
                })()""")
                await asyncio.sleep(2.0)

            scenarios["workspace_updates_burst"] = await run_window("workspace_updates_burst", 3.0, _ws_burst)
            await cdp.eval("window.atelierEngine.clearStressAgents()")

            # 10. Display Refresh 144Hz vs 60Hz (on 6 walkers + drag)
            hz_cmp: dict[str, Any] = {}
            orig_hz = get_display_hz()
            try:
                for target_hz in (144, 60):
                    ok = set_display_hz(target_hz)
                    cur_hz = get_display_hz()
                    await cdp.eval("window.atelierEngine.spawnStressAgents(6, 6)")
                    await asyncio.sleep(0.4)
                    hz_w = await run_window(f"hz_{target_hz}_6w", 3.5)
                    hz_d = await run_window(f"hz_{target_hz}_drag", 3.5, lambda: cdp.dispatch_drag(steps=10, step_sleep=0.25))
                    await cdp.eval("window.atelierEngine.clearStressAgents()")
                    hz_cmp[f"{target_hz}Hz"] = {"switched_ok": ok, "actual_hz": cur_hz, "walkers_6": hz_w, "drag": hz_d}
            finally:
                if orig_hz:
                    set_display_hz(orig_hz)
            scenarios["refresh_rate_comparison"] = hz_cmp

            # 11. Fence policy sweep LAST (1, 2, 3, 4, 999) so unthrottled 999 cannot corrupt earlier passes if TDR triggers
            try:
                await cdp.eval("window.atelierEngine.spawnStressAgents(6, 6)")
                fence_sweep: dict[str, Any] = {}
                for flim in (1, 2, 3, 4, 999):
                    try:
                        await cdp.eval(f"window.atelierEngine.enableForensics(true, {{ maxInFlightFences: {flim} }})")
                        await asyncio.sleep(0.25)
                        f_walk = await run_window(f"fence_{flim}_6w", 3.5)
                        f_drag = await run_window(f"fence_{flim}_drag", 3.5, lambda: cdp.dispatch_drag(steps=10, step_sleep=0.25))
                        fence_sweep[str(flim)] = {"walkers_6": f_walk, "drag": f_drag}
                    except Exception as exc:
                        print(f"     [{adapter_key}] fence_{flim} aborted safely: {exc}", flush=True)
                        fence_sweep[str(flim)] = {"error": str(exc)}
                        break
                scenarios["fence_policy_sweep"] = fence_sweep
                try:
                    await cdp.eval("window.atelierEngine.enableForensics(true, { maxInFlightFences: null }); window.atelierEngine.clearStressAgents()")
                except Exception as exc:
                    print(f"     [{adapter_key}] post-fence cleanup skipped after renderer stall: {exc}", flush=True)
            except Exception as exc:
                scenarios["fence_policy_sweep"] = {"error": str(exc)}

            report["scenarios"] = scenarios
    finally:
        kill_atelier()
        shutil.rmtree(tmp, ignore_errors=True)
    return report


def run_suite_active_render(exe_path: Path, adapters_filter: str = "both") -> None:
    saved_prefs = snapshot_gpu_prefs(exe_path)
    orig_hz = get_display_hz()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dest = OUT_DIR / "active_render.json"
    existing_adapters: dict[str, Any] = {}
    if adapters_filter != "both" and dest.exists():
        try:
            existing_adapters = json.loads(dest.read_text(encoding="utf-8")).get("adapters", {})
        except Exception:
            existing_adapters = {}
    out: dict[str, Any] = {"timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"), "adapters": existing_adapters}
    targets = [
        ("intel_uhd", "GpuPreference=1;", 9241),
        ("nvidia_rtx3050", "GpuPreference=2;", 9242),
    ]
    if adapters_filter != "both":
        targets = [t for t in targets if t[0] == adapters_filter]
    try:
        for key, pref, port in targets:
            print(f"[active_render] Profiling adapter={key} ...", flush=True)
            out["adapters"][key] = asyncio.run(profile_single_adapter(exe_path, key, pref, port))
            dest.write_text(json.dumps(out, indent=2), encoding="utf-8")
            print(f"[active_render] Flushed partial {dest}", flush=True)
    finally:
        restore_gpu_prefs(saved_prefs)
        if orig_hz:
            set_display_hz(orig_hz)

    dest.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"[active_render] Saved {dest}", flush=True)


# ---------------------------------------------------------------------------
# Suite 2: Process & GPU Memory Attribution (Snapshots A..L, Intel vs RTX 3050)
# ---------------------------------------------------------------------------

async def capture_memory_attribution_adapter(exe_path: Path, key: str, pref: str | None, port: int) -> dict[str, Any]:
    if pref is not None:
        apply_gpu_prefs(exe_path, pref)
    kill_atelier()
    tmp, env = make_isolated_env(f"mem_{key}", port)

    # Snapshot A: before launch
    sys_mem_a = psutil.virtual_memory()
    snapshots: dict[str, Any] = {
        "A_before_launch": {
            "system_avail_mb": round(sys_mem_a.available / 1048576.0, 1),
            "system_used_pct": sys_mem_a.percent,
        }
    }

    proc = subprocess.Popen([str(exe_path)], env=env)
    try:
        t_start = time.perf_counter()
        hwnd = None
        while time.perf_counter() - t_start < 25.0:
            hwnd = find_main_hwnd(proc.pid)
            if hwnd:
                break
            await asyncio.sleep(0.05)

        # Snapshot B: Immediately after launch (~2s) — skip GPU PDH query at t=2s so DXGI/GPU probe does not race cold Optimus GPU init
        await asyncio.sleep(2.0)
        snapshots["B_immediately_after_launch"] = {"os": capture_tree_snapshot(proc.pid, include_gpu_mem=False)}

        ws_url = await wait_cdp_ws(port)
        async with websockets.connect(ws_url, max_size=16 * 1024 * 1024) as ws:
            cdp = CdpHelper(ws)
            await cdp.call("Runtime.enable")
            await cdp.call("Performance.enable")
            await cdp.call("HeapProfiler.enable")
            await cdp.call("Memory.prepareForLeakDetection") if False else None

            scene_ready = False
            for attempt in range(120):
                try:
                    if await cdp.eval("Boolean(window.atelierEngine && window.atelierEngine.isSceneReady())", timeout_s=8.0):
                        print(f"  [mem:{key}] Scene ready after {attempt * 0.25:.2f}s poll", flush=True)
                        scene_ready = True
                        break
                except Exception as exc:
                    print(f"  [mem:{key}] Startup poll attempt {attempt} wait: {type(exc).__name__}", flush=True)
                await asyncio.sleep(0.25)
            if not scene_ready:
                diag = await cdp.eval("({ hasEngine: Boolean(window.atelierEngine), ready: Boolean(window.atelierEngine?.isSceneReady()), statusText: document.querySelector('[role=\"status\"]')?.textContent?.trim() || null, glTest: (() => { try { const c = document.createElement('canvas'); return Boolean(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return String(e); } })() })")
                print(f"  [mem:{key}] WARNING scene_ready=False after 30s! diag={diag}", flush=True)

            async def snap_full(label: str) -> None:
                os_s = capture_tree_snapshot(proc.pid, include_gpu_mem=True)
                dom = await cdp.get_dom_counters()
                inv = await cdp.eval("window.atelierEngine ? window.atelierEngine.getForensicMemoryInventory() : null")
                js_heap = await cdp.eval("""(() => {
                  const m = performance && performance.memory;
                  return m ? { usedMB: Number((m.usedJSHeapSize/1048576).toFixed(2)), totalMB: Number((m.totalJSHeapSize/1048576).toFixed(2)), limitMB: Number((m.jsHeapSizeLimit/1048576).toFixed(2)) } : null;
                })()""")
                snapshots[label] = {"os": os_s, "dom": dom, "js_heap": js_heap, "three_inventory": inv}
                print(f"[mem:{key}] {label}: ws={os_s['total_ws_mb']}MB priv={os_s['total_private_mb']}MB gpuDed={os_s['total_gpu_dedicated_mb']}MB gpuSh={os_s['total_gpu_shared_mb']}MB js={(js_heap or {}).get('usedMB')}MB", flush=True)

            # C: After 30s
            elapsed_since_launch = time.perf_counter() - t_start
            if elapsed_since_launch < 30.0:
                await asyncio.sleep(30.0 - elapsed_since_launch)
            await snap_full("C_after_30s")

            # D: Idle plateau (120s more -> total ~2.5m idle in attribution pass; full 4m tested in soak)
            await asyncio.sleep(90.0)
            await snap_full("D_idle_plateau_120s")

            # E: After 3D active camera settle
            await cdp.eval("window.atelierEngine.invalidateRender(10)")
            await asyncio.sleep(1.5)
            await snap_full("E_after_opening_3d")

            # F: After opening 2D
            await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
            await asyncio.sleep(3.0)
            await snap_full("F_after_opening_2d")

            # G: After returning to 3D
            await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
            await asyncio.sleep(2.5)
            await snap_full("G_after_returning_3d")

            # H: During Standup
            await cdp.eval("document.querySelector('button[title=\"Gather Team for Meeting\"]')?.click()")
            await asyncio.sleep(1.2)
            await snap_full("H_during_standup")
            await cdp.eval("window.atelierEngine.clearStressAgents()")
            await asyncio.sleep(2.0)

            # I: During camera interaction
            drag_task = asyncio.create_task(cdp.dispatch_drag(steps=20, step_sleep=0.25))
            await asyncio.sleep(1.5)
            await snap_full("I_during_camera_drag")
            await drag_task

            # J: After minimizing
            if hwnd:
                user32.ShowWindow(hwnd, SW_MINIMIZE)
            await asyncio.sleep(2.5)
            await snap_full("J_after_minimizing")

            # K: After minimized plateau (120s)
            await asyncio.sleep(120.0)
            await snap_full("K_minimized_plateau_120s")

            if hwnd:
                user32.ShowWindow(hwnd, SW_RESTORE)
            await asyncio.sleep(1.5)

            # L: Open & close Settings, Export panels then settle
            await cdp.eval("document.querySelector('button[title=\"Settings\"]')?.click()")
            await asyncio.sleep(0.5)
            await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
            await asyncio.sleep(0.4)
            await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent && b.textContent.trim() === 'Export')?.click()")
            await asyncio.sleep(0.5)
            await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
            await asyncio.sleep(1.5)
            await cdp.gc()
            await snap_full("L_after_closing_panels_gc")

        return {"adapter": key, "snapshots": snapshots}
    finally:
        kill_atelier()
        shutil.rmtree(tmp, ignore_errors=True)


def run_suite_memory_attribution(exe_path: Path, adapters_filter: str = "both") -> None:
    saved_prefs = snapshot_gpu_prefs(exe_path)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dest = OUT_DIR / "memory_attribution.json"
    existing_adapters: dict[str, Any] = {}
    if adapters_filter != "both" and dest.exists():
        try:
            existing_adapters = json.loads(dest.read_text(encoding="utf-8")).get("adapters", {})
        except Exception:
            existing_adapters = {}
    out: dict[str, Any] = {"timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"), "adapters": existing_adapters}
    targets = [
        ("nvidia_rtx3050", "GpuPreference=2;", 9244),
        ("intel_uhd", "GpuPreference=1;", 9243),
    ]
    if adapters_filter != "both":
        targets = [t for t in targets if t[0] == adapters_filter]
    try:
        for key, pref, port in targets:
            print(f"[mem_attr] Running snapshots A..L on {key}...", flush=True)
            out["adapters"][key] = asyncio.run(capture_memory_attribution_adapter(exe_path, key, pref, port))
            dest.write_text(json.dumps(out, indent=2), encoding="utf-8")
            print(f"[mem_attr] Flushed partial {dest}", flush=True)
    finally:
        restore_gpu_prefs(saved_prefs)

    dest.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"[mem_attr] Saved {dest}", flush=True)


# ---------------------------------------------------------------------------
# Suite 3: Long-Duration Memory Soak & Leak Check (100x switches, 20x edits)
# ---------------------------------------------------------------------------

async def run_soak_async(exe_path: Path, idle_3d_sec: int, idle_2d_sec: int, standup_sec: int, port: int) -> dict[str, Any]:
    tmp, env = make_isolated_env("soak", port)
    kill_atelier()
    proc = subprocess.Popen([str(exe_path)], env=env)
    out: dict[str, Any] = {}
    try:
        ws_url = await wait_cdp_ws(port)
        async with websockets.connect(ws_url, max_size=16 * 1024 * 1024) as ws:
            cdp = CdpHelper(ws)
            await cdp.call("Runtime.enable")
            await cdp.call("HeapProfiler.enable")
            for attempt in range(120):
                try:
                    if await cdp.eval("Boolean(window.atelierEngine && window.atelierEngine.isSceneReady())", timeout_s=8.0):
                        print(f"  [soak] Scene ready after {attempt * 0.25:.2f}s poll", flush=True)
                        break
                except Exception:
                    pass
                await asyncio.sleep(0.25)
            await asyncio.sleep(2.0)

            async def sample_point(t_rel: float) -> dict[str, Any]:
                os_s = capture_tree_snapshot(proc.pid, include_gpu_mem=False)
                dom = await cdp.get_dom_counters()
                js = await cdp.eval("""(() => {
                  const m = performance && performance.memory;
                  const eng = window.atelierEngine;
                  const pCanvas = document.querySelector('.office2d-root canvas');
                  return {
                    usedMB: m ? Number((m.usedJSHeapSize/1048576).toFixed(2)) : null,
                    geoms: eng && eng.renderer ? eng.renderer.info.memory.geometries : null,
                    textures: eng && eng.renderer ? eng.renderer.info.memory.textures : null,
                    programs: eng && eng.renderer && eng.renderer.info.programs ? eng.renderer.info.programs.length : null,
                    has2dCanvas: Boolean(pCanvas),
                  };
                })()""")
                return {"t_s": round(t_rel, 1), "ws_mb": os_s["total_ws_mb"], "priv_mb": os_s["total_private_mb"], "dom": dom, "js": js}

            async def soak_interval(name: str, total_s: int, interval_s: int = 20) -> list[dict[str, Any]]:
                series = []
                t0 = time.perf_counter()
                while True:
                    el = time.perf_counter() - t0
                    series.append(await sample_point(el))
                    if el >= total_s:
                        break
                    await asyncio.sleep(min(interval_s, max(1.0, total_s - el)))
                print(f"[soak] {name}: start(priv={series[0]['priv_mb']}MB, js={series[0]['js']['usedMB']}MB) -> end(priv={series[-1]['priv_mb']}MB, js={series[-1]['js']['usedMB']}MB)", flush=True)
                return series

            # 1. Idle 3D soak
            out["soak_3d_idle"] = await soak_interval("3d_idle", idle_3d_sec, 20)

            # 2. Switch to 2D & Idle 2D soak
            await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
            await asyncio.sleep(2.5)
            out["soak_2d_idle"] = await soak_interval("2d_idle", idle_2d_sec, 20)
            await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
            await asyncio.sleep(1.5)

            # 3. Active standup / continuous patrol soak
            await cdp.eval("window.atelierEngine.spawnStressAgents(6, 6)")
            out["soak_active_agents"] = await soak_interval("active_agents_6", standup_sec, 15)
            await cdp.eval("window.atelierEngine.clearStressAgents()")
            await asyncio.sleep(1.5)

            # 4. 100 consecutive 2D <-> 3D switch cycles (checkpoints at 0, 10, 25, 50, 75, 100)
            switch_ckpts: list[dict[str, Any]] = []
            await cdp.gc()
            switch_ckpts.append({"cycle": 0, **(await sample_point(0))})
            t_sw0 = time.perf_counter()
            for cycle in range(1, 101):
                await cdp.eval("document.querySelector('[data-testid=\"mode-2d-btn\"]')?.click()")
                await asyncio.sleep(0.18)
                await cdp.eval("document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
                await asyncio.sleep(0.18)
                if cycle in (10, 25, 50, 75, 100):
                    await asyncio.sleep(0.5)
                    pt_pre_gc = await sample_point(time.perf_counter() - t_sw0)
                    await cdp.gc()
                    await asyncio.sleep(0.25)
                    pt_post_gc = await sample_point(time.perf_counter() - t_sw0)
                    switch_ckpts.append({"cycle": cycle, "pre_gc": pt_pre_gc, "post_gc": pt_post_gc})
                    print(f"[soak] 2D<->3D cycle {cycle}: post_gc js={pt_post_gc['js']['usedMB']}MB nodes={pt_post_gc['dom'].get('nodes')} listeners={pt_post_gc['dom'].get('jsEventListeners')} priv={pt_post_gc['priv_mb']}MB", flush=True)
            out["switch_100_cycles"] = switch_ckpts

            # 5. 20 workspace furniture add/rotate/undo/delete cycles on isolated copy
            await cdp.gc()
            edit_before = await sample_point(0)
            await cdp.eval("""(() => {
              const eng = window.atelierEngine;
              const prevCust = eng.customizing;
              eng.customizing = true;
              for (let i = 0; i < 20; i++) {
                const pid = eng.placeItem('plant', { x: 2.0, y: 0, z: 2.0 }, 0);
                eng.setSelected(pid);
                eng.rotateSelected(0.5);
                eng.deleteSelected();
                eng.undo();
                eng.setSelected(pid);
                eng.deleteSelected();
              }
              eng.customizing = prevCust;
            })()""")
            await asyncio.sleep(0.5)
            await cdp.gc()
            edit_after = await sample_point(1)
            out["furniture_20_edit_cycles"] = {"before": edit_before, "after": edit_after}

            # 6. 15 Settings/Export open-close + 10 Minimize/Restore cycles
            await cdp.gc()
            ui_before = await sample_point(0)
            for _ in range(15):
                await cdp.eval("document.querySelector('button[title=\"Settings\"]')?.click()")
                await asyncio.sleep(0.08)
                await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
                await asyncio.sleep(0.08)
                await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent && b.textContent.trim() === 'Export')?.click()")
                await asyncio.sleep(0.08)
                await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
                await asyncio.sleep(0.08)
            hwnd = find_main_hwnd(proc.pid)
            if hwnd:
                for _ in range(10):
                    user32.ShowWindow(hwnd, SW_MINIMIZE)
                    await asyncio.sleep(0.15)
                    user32.ShowWindow(hwnd, SW_RESTORE)
                    await asyncio.sleep(0.15)
            await asyncio.sleep(0.5)
            await cdp.gc()
            ui_after = await sample_point(1)
            out["panels_15_min_10_cycles"] = {"before": ui_before, "after": ui_after}

        return out
    finally:
        kill_atelier()
        shutil.rmtree(tmp, ignore_errors=True)


def run_suite_soak(exe_path: Path, idle_3d_sec: int, idle_2d_sec: int, standup_sec: int) -> None:
    print(f"[soak] Starting soak (3d_idle={idle_3d_sec}s, 2d_idle={idle_2d_sec}s, standup={standup_sec}s, 100 switches)...", flush=True)
    res = asyncio.run(run_soak_async(exe_path, idle_3d_sec, idle_2d_sec, standup_sec, 9245))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dest = OUT_DIR / "memory_soak.json"
    dest.write_text(json.dumps({"timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"), **res}, indent=2), encoding="utf-8")
    print(f"[soak] Saved {dest}", flush=True)


# ---------------------------------------------------------------------------
# Suite 4: Multi-Agent Capacity (Simulated WS Streams + Real External Workers)
# ---------------------------------------------------------------------------

async def run_multiagent_async(exe_path: Path, port: int, ws_port: int) -> dict[str, Any]:
    tmp, env = make_isolated_env("multiagent", port)
    kill_atelier()

    # In-process WebSocket gateway pushing controlled simulated agent streams
    active_ws: list[Any] = []

    async def ws_handler(websocket: Any) -> None:
        active_ws.append(websocket)
        try:
            async for _ in websocket:
                pass
        except Exception:
            pass
        finally:
            if websocket in active_ws:
                active_ws.remove(websocket)

    server = await websockets.serve(ws_handler, "127.0.0.1", ws_port)
    proc = subprocess.Popen([str(exe_path)], env=env)
    out: dict[str, Any] = {"scenario_a_simulated_streams": {}, "scenario_b_external_workers": {}}
    try:
        ws_url = await wait_cdp_ws(port)
        async with websockets.connect(ws_url, max_size=16 * 1024 * 1024) as cdp_ws:
            cdp = CdpHelper(cdp_ws)
            await cdp.call("Runtime.enable")
            for attempt in range(120):
                try:
                    if await cdp.eval("Boolean(window.atelierEngine && window.atelierEngine.isSceneReady())", timeout_s=8.0):
                        print(f"  [multiagent] Scene ready after {attempt * 0.25:.2f}s poll", flush=True)
                        break
                except Exception:
                    pass
                await asyncio.sleep(0.25)

            # Verify Tauri CSP allows configured gateway port (8000) and blocks wildcard non-8000 ports (18765)
            tauri_ws_csp_probe = await cdp.eval(f"""new Promise(resolve => {{
              try {{
                const s = new WebSocket('ws://127.0.0.1:{ws_port}/ws/cognitive');
                const t = setTimeout(() => {{ try {{ s.close(); }} catch {{}} resolve({{ blocked: false, readyState: s.readyState }}); }}, 1200);
                s.onerror = () => {{ clearTimeout(t); resolve({{ blocked: true, reason: 'onerror_or_csp' }}); }};
                s.onopen = () => {{ clearTimeout(t); s.close(); resolve({{ blocked: false, opened: true }}); }};
              }} catch (e) {{
                resolve({{ blocked: true, threw: String(e) }});
              }}
            }})""")
            blocked_port_probe = await cdp.eval("""new Promise(resolve => {
              try {
                const s = new WebSocket('ws://127.0.0.1:18765/ws/cognitive');
                const t = setTimeout(() => { try { s.close(); } catch {} resolve({ blocked: false, readyState: s.readyState }); }, 1200);
                s.onerror = () => { clearTimeout(t); resolve({ blocked: true, reason: 'onerror_or_csp' }); };
                s.onopen = () => { clearTimeout(t); s.close(); resolve({ blocked: false, opened: true }); };
              } catch (e) {
                resolve({ blocked: true, reason: 'csp_threw', detail: String(e) });
              }
            })""")
            out["tauri_ws_csp_probe"] = tauri_ws_csp_probe
            out["tauri_ws_wildcard_blocked_probe"] = blocked_port_probe
            print(f"[multiagent Tauri] port {ws_port} probe={tauri_ws_csp_probe} | blocked port 18765 probe={blocked_port_probe}", flush=True)

            await cdp.eval("window.atelierEngine.enableForensics(true);")
            staff_ids = await cdp.eval("window.atelierEngine.placedItems.filter(i => i.role).map(i => i.id)")

            # Scenario A1: Direct engine streaming burst inside packaged Tauri binary
            for sim_agents in (1, 3, 6, 12, 24):
                await cdp.eval("window.atelierEngine.resetForensics();")
                raf_task = asyncio.create_task(cdp.measure_raf(4.0))
                sent_events = 0
                t_b0 = time.perf_counter()
                steps = 0
                while time.perf_counter() - t_b0 < 3.8:
                    steps += 1
                    js_batch = []
                    for a in range(sim_agents):
                        aid = staff_ids[a % len(staff_ids)]
                        js_batch.append(f"eng.updateAgentLog({json.dumps(aid)}, {json.dumps(f'[Agent-{a}] step={steps} token_{steps % 17}')});")
                        sent_events += 1
                        if steps % 10 == 0:
                            st = "working" if steps % 20 != 0 else "idle"
                            js_batch.append(f"eng.updateAgentStatus({json.dumps(aid)}, {json.dumps(st)});")
                            sent_events += 1
                    await cdp.eval("(() => { const eng = window.atelierEngine; " + "".join(js_batch) + " })()")
                    await asyncio.sleep(0.1)
                raf = await raf_task
                forensic = await cdp.eval("window.atelierEngine.getForensicReport()")
                disp = await cdp.eval("window.atelierEngine.getDisplayVisibilityMetrics()")
                os_s = capture_tree_snapshot(proc.pid, include_gpu_mem=False)
                out["scenario_a_simulated_streams"][str(sim_agents)] = {
                    "mode": "tauri_engine_direct",
                    "sent_events": sent_events,
                    "events_per_sec": round(sent_events / 3.8, 1),
                    "raf": raf,
                    "display_metrics": disp,
                    "smart_displays_timing": forensic.get("timings", {}).get("smart_displays"),
                    "os": {"ws_mb": os_s["total_ws_mb"], "priv_mb": os_s["total_private_mb"], "cpu_pct": os_s["total_cpu_machine_pct"]},
                }
                print(f"[multiagent A1-Tauri] agents={sim_agents}: events={sent_events} ({round(sent_events/3.8,1)}/s), fps={raf.get('fps')}, smartDispMean={round((forensic.get('timings',{}).get('smart_displays') or {}).get('meanMs', 0), 2)}ms, ws={os_s['total_ws_mb']}MB", flush=True)

            await asyncio.sleep(0.5)

            # Scenario B: Spawn 6 real external Python compute workers at normal priority alongside AtelierOS
            worker_code = "import time, math; t=time.time(); x=0.0\nwhile time.time()-t<30: x+=math.sqrt(12345.6789)"
            workers = [subprocess.Popen([sys.executable, "-c", worker_code], creationflags=subprocess.CREATE_NO_WINDOW) for _ in range(6)]
            try:
                await asyncio.sleep(1.0)
                atelier_idle = capture_tree_snapshot(proc.pid, include_gpu_mem=False)
                idle_raf = await cdp.measure_raf(3.0)

                await cdp.eval("window.atelierEngine.spawnStressAgents(6, 6)")
                await asyncio.sleep(0.5)
                standup_raf = await cdp.measure_raf(4.0)
                atelier_active = capture_tree_snapshot(proc.pid, include_gpu_mem=False)
                worker_cpu = sum(psutil.Process(w.pid).cpu_percent(0.3) for w in workers if w.poll() is None) / (psutil.cpu_count(logical=True) or 1)
                await cdp.eval("window.atelierEngine.clearStressAgents()")
                out["scenario_b_external_workers"] = {
                    "external_workers_count": 6,
                    "external_workers_machine_cpu_pct": round(worker_cpu, 2),
                    "atelier_idle_under_load": {"os": atelier_idle, "raf": idle_raf},
                    "atelier_standup_under_load": {"os": atelier_active, "raf": standup_raf},
                }

                # Scenario A3: End-to-end real WebSocket gateway burst (24 agents) inside packaged Tauri binary
                if not tauri_ws_csp_probe.get("blocked"):
                    active_ws.clear()
                    await cdp.eval(f"""(() => {{
                      localStorage.setItem('atelier.gatewayEnabled.v1', 'true');
                      const target = window.location.pathname + '?gateway=ws://127.0.0.1:{ws_port}/ws/cognitive';
                      window.location.assign(target);
                    }})()""")
                    for _ in range(120):
                        try:
                            if await cdp.eval("Boolean(window.atelierEngine && window.atelierEngine.isSceneReady())", timeout_s=6.0):
                                break
                        except Exception:
                            pass
                        await asyncio.sleep(0.25)
                    for _ in range(40):
                        if active_ws:
                            break
                        await asyncio.sleep(0.15)
                    if active_ws:
                        await cdp.eval("window.atelierEngine.enableForensics(true); window.atelierEngine.resetForensics();")
                        staff_ids_ws = await cdp.eval("window.atelierEngine.placedItems.filter(i => i.role).map(i => i.id)")
                        roles_ws = ["Engineering", "Backend", "Frontend", "QA", "Research", "Operations"]
                        raf_task_ws = asyncio.create_task(cdp.measure_raf(4.0))
                        sent_ws = 0
                        steps_ws = 0
                        t_ws0 = time.perf_counter()
                        while time.perf_counter() - t_ws0 < 3.8:
                            steps_ws += 1
                            for a in range(24):
                                aid = staff_ids_ws[a % len(staff_ids_ws)]
                                if active_ws:
                                    await active_ws[-1].send(json.dumps({
                                        "type": "terminal_log",
                                        "task_id": f"tauri_t_{a}",
                                        "agent_id": aid,
                                        "log": f"[TauriAgent-{a}] step={steps_ws} chunk={steps_ws % 17}",
                                    }))
                                    sent_ws += 1
                                    if steps_ws % 10 == 0:
                                        await active_ws[-1].send(json.dumps({
                                            "type": "cognitive_step",
                                            "task_id": f"tauri_t_{a}",
                                            "role": roles_ws[a % len(roles_ws)],
                                            "message": f"Packaged WS step {steps_ws}",
                                            "status": "working" if steps_ws % 20 != 0 else "completed",
                                        }))
                                        sent_ws += 1
                            await asyncio.sleep(0.1)
                        raf_ws = await raf_task_ws
                        forensic_ws = await cdp.eval("window.atelierEngine.getForensicReport()")
                        os_ws = capture_tree_snapshot(proc.pid, include_gpu_mem=False)
                        out["scenario_a3_tauri_real_ws_24"] = {
                            "ws_connected": True,
                            "sent_events": sent_ws,
                            "events_per_sec": round(sent_ws / 3.8, 1),
                            "raf": raf_ws,
                            "smart_displays_timing": forensic_ws.get("timings", {}).get("smart_displays"),
                            "frame_total_timing": forensic_ws.get("timings", {}).get("frame_total"),
                            "os": {"ws_mb": os_ws["total_ws_mb"], "priv_mb": os_ws["total_private_mb"], "cpu_pct": os_ws["total_cpu_machine_pct"]},
                        }
                        print(f"[multiagent A3-TauriRealWS] agents=24: events={sent_ws} ({round(sent_ws/3.8,1)}/s), fps={raf_ws.get('fps')}, p95={raf_ws.get('p95_ms')}ms, smartDispMean={round((forensic_ws.get('timings',{}).get('smart_displays') or {}).get('meanMs', 0), 2)}ms", flush=True)
            finally:
                for w in workers:
                    try:
                        w.kill()
                    except Exception:
                        pass
    finally:
        kill_atelier()
        shutil.rmtree(tmp, ignore_errors=True)

    # Scenario A2: Real WebSocket Gateway + React Commit Stress via Edge on built dist/ (vite preview)
    edge_exe = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
    vite_cmd = REPO_ROOT / "client" / "atelier-planner" / "node_modules" / ".bin" / "vite.exe"
    if edge_exe.exists() and vite_cmd.exists():
        edge_tmp = Path(tempfile.mkdtemp(prefix="atelier_p2_edge_"))
        preview_proc = subprocess.Popen(
            [str(vite_cmd), "preview", "--host", "127.0.0.1", "--port", "4173", "--strictPort"],
            cwd=str(REPO_ROOT / "client" / "atelier-planner"),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        edge_proc = None
        try:
            await asyncio.sleep(1.5)
            active_ws.clear()
            edge_port = 9247
            edge_proc = subprocess.Popen(
                [
                    str(edge_exe),
                    f"--user-data-dir={edge_tmp}",
                    f"--remote-debugging-port={edge_port}",
                    "--window-size=1920,1080",
                    "--no-first-run",
                    "--no-default-browser-check",
                    f"http://127.0.0.1:4173/?gateway=ws://127.0.0.1:{ws_port}/ws/cognitive",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            ws_url2 = await wait_cdp_ws(edge_port, timeout_s=20.0)
            async with websockets.connect(ws_url2, max_size=16 * 1024 * 1024) as cdp2_ws:
                cdp2 = CdpHelper(cdp2_ws)
                await cdp2.call("Runtime.enable")
                for _ in range(120):
                    try:
                        if await cdp2.eval("Boolean(window.atelierEngine && window.atelierEngine.isSceneReady())", timeout_s=6.0):
                            break
                    except Exception:
                        pass
                    await asyncio.sleep(0.25)
                for _ in range(40):
                    if active_ws:
                        break
                    await asyncio.sleep(0.15)
                out["scenario_a_real_ws_edge"] = {"ws_connected": bool(active_ws), "runs": {}}
                if active_ws:
                    await cdp2.eval("window.atelierEngine.enableForensics(true); window.__atelierReactForensics = true;")
                    staff_ids2 = await cdp2.eval("window.atelierEngine.placedItems.filter(i => i.role).map(i => i.id)")
                    roles = ["Engineering", "Backend", "Frontend", "QA", "Research", "Operations"]
                    for sim_agents in (1, 3, 6, 12, 24):
                        await cdp2.eval("window.atelierEngine.resetForensics(); window.__atelierReactCommits = { count: 0, totalActualMs: 0, maxActualMs: 0 };")
                        raf_task = asyncio.create_task(cdp2.measure_raf(4.0))
                        sent_events = 0
                        t_b0 = time.perf_counter()
                        steps = 0
                        while time.perf_counter() - t_b0 < 3.8:
                            steps += 1
                            for a in range(sim_agents):
                                aid = staff_ids2[a % len(staff_ids2)]
                                if active_ws:
                                    await active_ws[-1].send(json.dumps({
                                        "type": "terminal_log",
                                        "task_id": f"t_{a}",
                                        "agent_id": aid,
                                        "log": f"[Agent-{a}] step={steps} chunk={steps % 17}",
                                    }))
                                    sent_events += 1
                                    if steps % 10 == 0:
                                        await active_ws[-1].send(json.dumps({
                                            "type": "cognitive_step",
                                            "task_id": f"t_{a}",
                                            "role": roles[a % len(roles)],
                                            "message": f"Batch step {steps}",
                                            "status": "working" if steps % 20 != 0 else "completed",
                                        }))
                                        sent_events += 1
                            await asyncio.sleep(0.1)
                        raf2 = await raf_task
                        react_stats = await cdp2.eval("window.__atelierReactCommits")
                        forensic2 = await cdp2.eval("window.atelierEngine.getForensicReport()")
                        disp2 = await cdp2.eval("window.atelierEngine.getDisplayVisibilityMetrics()")
                        dom2 = await cdp2.get_dom_counters()
                        js2 = await cdp2.eval("(() => { const m=performance&&performance.memory; return m?Number((m.usedJSHeapSize/1048576).toFixed(2)):null; })()")
                        out["scenario_a_real_ws_edge"]["runs"][str(sim_agents)] = {
                            "sent_events": sent_events,
                            "events_per_sec": round(sent_events / 3.8, 1),
                            "raf": raf2,
                            "react_commits": react_stats,
                            "dom": dom2,
                            "js_heap_mb": js2,
                            "display_metrics": disp2,
                            "smart_displays_timing": forensic2.get("timings", {}).get("smart_displays"),
                        }
                        print(f"[multiagent A2-RealWS] agents={sim_agents}: events={sent_events} ({round(sent_events/3.8,1)}/s), react_commits={react_stats['count']} (actual={react_stats['totalActualMs']:.1f}ms max={react_stats['maxActualMs']:.1f}ms), fps={raf2.get('fps')}, smartDispMean={round((forensic2.get('timings',{}).get('smart_displays') or {}).get('meanMs', 0), 2)}ms", flush=True)
        finally:
            if edge_proc is not None:
                try:
                    for ch in psutil.Process(edge_proc.pid).children(recursive=True):
                        ch.kill()
                    edge_proc.kill()
                except Exception:
                    pass
            try:
                for ch in psutil.Process(preview_proc.pid).children(recursive=True):
                    ch.kill()
                preview_proc.kill()
            except Exception:
                pass
            time.sleep(0.5)
            shutil.rmtree(edge_tmp, ignore_errors=True)

    server.close()
    await server.wait_closed()
    return out


def run_suite_multiagent(exe_path: Path) -> None:
    print("[multiagent] Running Scenario A (WS streaming on :8000 + CSP negative check) + Scenario B (6 external workers)...", flush=True)
    res = asyncio.run(run_multiagent_async(exe_path, 9246, 8000))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dest = OUT_DIR / "multi_agent_capacity.json"
    dest.write_text(json.dumps({"timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"), **res}, indent=2), encoding="utf-8")
    print(f"[multiagent] Saved {dest}", flush=True)


def main() -> int:
    global OUT_DIR
    parser = argparse.ArgumentParser(description="AtelierOS Phase 2 Forensic Profiling Suite")
    parser.add_argument("--suite", choices=["active_render", "memory_attribution", "soak", "multiagent", "all"], required=True)
    parser.add_argument("--adapter", choices=["both", "intel_uhd", "nvidia_rtx3050"], default="both")
    parser.add_argument("--exe", type=Path, default=DEFAULT_EXE)
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR)
    parser.add_argument("--soak-3d-idle-s", type=int, default=240)
    parser.add_argument("--soak-2d-idle-s", type=int, default=240)
    parser.add_argument("--soak-active-s", type=int, default=120)
    args = parser.parse_args()
    OUT_DIR = args.out_dir.resolve()
    exe_path = args.exe.resolve()

    db_before = read_db_snapshot(REAL_DB)
    print(f"[guard] DB before: {db_before}", flush=True)
    if args.suite in ("active_render", "all"):
        run_suite_active_render(exe_path, args.adapter)
    if args.suite in ("memory_attribution", "all"):
        run_suite_memory_attribution(exe_path, args.adapter)
    if args.suite in ("soak", "all"):
        run_suite_soak(exe_path, args.soak_3d_idle_s, args.soak_2d_idle_s, args.soak_active_s)
    if args.suite in ("multiagent", "all"):
        run_suite_multiagent(exe_path)
    db_after = read_db_snapshot(REAL_DB)
    print(f"[guard] DB after: {db_after}", flush=True)
    if db_before != db_after:
        print("ERROR: Real SQLite DB changed!", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
