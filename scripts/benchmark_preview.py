#!/usr/bin/env python3
"""
AtelierOS Localhost Production Preview (`vite preview`) Benchmark.

Strictly separated from the packaged Windows Tauri desktop harness (`benchmark_desktop.py`).
Launches `vite preview` on `http://127.0.0.1:4173/` and uses Playwright Chrome with hardware
GPU (`--channel=chrome`) to measure:
  - Cold & warm load timing + scene ready latency + bundle transfer bytes
  - Active GPU WebGL UNMASKED_RENDERER_WEBGL
  - Three.js renderer.info (draw calls, triangles, geometries, textures, programs)
  - 3D idle, 3D camera drag, active agents (`Start Standup`), 2D idle FPS + p95 + 1% low
  - 10 consecutive 2D <-> 3D mode switches (heap, DOM nodes, JS event listeners, post-GC)
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
APP_DIR = REPO_ROOT / "client" / "atelier-planner"


def wait_http_ready(url: str, timeout_s: float = 20.0) -> None:
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < timeout_s:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"Preview server did not become ready at {url}")


def measure_raf(page: Any, seconds: float) -> dict[str, Any]:
    return page.evaluate(
        f"""() => new Promise(resolve => {{
          const times = [];
          const t0 = performance.now();
          const eng = window.atelierEngine;
          const startGl = eng && eng.renderer && eng.renderer.info ? eng.renderer.info.render.frame : null;
          function tick(now) {{
            times.push(now);
            if (now - t0 >= {int(seconds * 1000)}) {{
              const endGl = eng && eng.renderer && eng.renderer.info ? eng.renderer.info.render.frame : null;
              const deltas = [];
              for (let i = 1; i < times.length; i++) deltas.push(times[i] - times[i - 1]);
              deltas.sort((a, b) => a - b);
              const p50 = deltas.length ? deltas[Math.floor(deltas.length * 0.5)] : 0;
              const p95 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))] : 0;
              const p99 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.99))] : 0;
              const mx = deltas.length ? deltas[deltas.length - 1] : 0;
              const slowCount = Math.max(1, Math.ceil(deltas.length * 0.01));
              const slowSlice = deltas.slice(Math.max(0, deltas.length - slowCount));
              const slowMean = slowSlice.length ? slowSlice.reduce((a, b) => a + b, 0) / slowSlice.length : 0;
              const fps1Low = slowMean > 0 ? 1000.0 / slowMean : 0;
              const totalS = (times[times.length - 1] - times[0]) / 1000;
              const fps = totalS > 0 ? (times.length - 1) / totalS : 0;
              resolve({{
                frames: times.length - 1,
                elapsed_s: Number(totalS.toFixed(2)),
                fps: Number(fps.toFixed(2)),
                fps_1pct_low: Number(fps1Low.toFixed(2)),
                frame_p50_ms: Number(p50.toFixed(2)),
                frame_p95_ms: Number(p95.toFixed(2)),
                frame_p99_ms: Number(p99.toFixed(2)),
                frame_max_ms: Number(mx.toFixed(2)),
                jank_gt_16ms: deltas.filter(d => d > 16.7).length,
                jank_gt_33ms: deltas.filter(d => d > 33.4).length,
                webgl_frames_rendered: (startGl !== null && endGl !== null) ? (endGl - startGl) : null
              }});
              return;
            }}
            requestAnimationFrame(tick);
          }}
          requestAnimationFrame(tick);
        }})"""
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark AtelierOS localhost vite preview")
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--out-json", type=Path, required=True)
    parser.add_argument("--out-screenshots", type=Path, required=True)
    args = parser.parse_args()

    url = f"http://127.0.0.1:{args.port}/"
    proc = subprocess.Popen(
        ["cmd", "/c", "bun", "run", "preview", "--", "--host", "127.0.0.1", "--port", str(args.port), "--strictPort"],
        cwd=str(APP_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        print(f"[preview] waiting for {url}...", flush=True)
        wait_http_ready(url)
        args.out_screenshots.mkdir(parents=True, exist_ok=True)
        report: dict[str, Any] = {"url": url}

        with sync_playwright() as p:
            print("[preview] launching chrome...", flush=True)
            browser = p.chromium.launch(
                channel="chrome",
                headless=False,
                args=["--window-size=1600,960"],
            )
            try:
                ctx = browser.new_context(viewport={"width": 1600, "height": 960})
                page = ctx.new_page()
                page.set_default_timeout(20000)
                page.on("crash", lambda: print("[preview] EVENT: PAGE CRASHED", flush=True))
                page.on("pageerror", lambda err: print(f"[preview] EVENT: PAGEERROR {err}", flush=True))
                cdp = ctx.new_cdp_session(page)
                cdp.send("Performance.enable")

                print("[preview] loading page...", flush=True)
                t0 = time.perf_counter()
                page.goto(url, wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => window.atelierEngine && window.atelierEngine.isSceneReady()",
                    timeout=60000,
                )
                cold_ready_ms = round((time.perf_counter() - t0) * 1000.0, 1)
                page.wait_for_timeout(1200)
                print(f"[preview] scene ready in {cold_ready_ms} ms", flush=True)

                page.bring_to_front()
                print("[preview] taking preview_3d screenshot & telemetry...", flush=True)
                page.screenshot(path=str(args.out_screenshots / "preview_3d.png"))
                telemetry_3d = page.evaluate("""() => {
                  const eng = window.atelierEngine;
                  const gl = eng && eng.renderer ? eng.renderer.getContext() : null;
                  const dbg = gl ? gl.getExtension('WEBGL_debug_renderer_info') : null;
                  const unmaskedRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : null);
                  const unmaskedVendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : (gl ? gl.getParameter(gl.VENDOR) : null);
                  let mainPass = null;
                  if (eng && eng.renderer && eng.scene && eng.activeCamera) {
                    const prev = eng.renderer.info.autoReset;
                    eng.renderer.info.autoReset = false;
                    eng.renderer.info.reset();
                    eng.renderer.render(eng.scene, eng.activeCamera);
                    mainPass = { ...eng.renderer.info.render };
                    eng.renderer.info.autoReset = prev;
                  }
                  const resources = performance.getEntriesByType('resource');
                  const totalTransfer = resources.reduce((s, r) => s + (r.transferSize || 0), 0);
                  const totalEncoded = resources.reduce((s, r) => s + (r.encodedBodySize || 0), 0);
                  const jsEncoded = resources.filter(r => r.name.endsWith('.js')).reduce((s, r) => s + (r.encodedBodySize || 0), 0);
                  return {
                    isSoftwareRenderer: eng ? !!eng.isSoftwareRenderer : null,
                    qualityTier: eng ? eng.qualityTier : null,
                    unmaskedVendor,
                    unmaskedRenderer,
                    mainSceneRenderPass: mainPass,
                    memory: eng && eng.renderer ? eng.renderer.info.memory : null,
                    programs: eng && eng.renderer && eng.renderer.info.programs ? eng.renderer.info.programs.length : null,
                    resourceCount: resources.length,
                    totalTransferBytes: totalTransfer,
                    totalEncodedBytes: totalEncoded,
                    jsEncodedBytes: jsEncoded,
                    atelierPerf: window.__atelierPerf || null,
                    marks: performance.getEntriesByType('mark').map(m => ({ name: m.name, startTime: Number(m.startTime.toFixed(1)) })),
                    measures: performance.getEntriesByType('measure').map(m => ({ name: m.name, duration: Number(m.duration.toFixed(1)) })),
                  };
                }""")

                print(f"[preview] GPU: {telemetry_3d.get('unmaskedRenderer')} | calls={telemetry_3d.get('mainSceneRenderPass', {}).get('calls')} | tris={telemetry_3d.get('mainSceneRenderPass', {}).get('triangles')}", flush=True)
                print("[preview] measuring 3D idle rAF...", flush=True)
                fps_3d_idle = measure_raf(page, 3.0)
                print(f"[preview] idle ok: fps={fps_3d_idle.get('fps')}", flush=True)

                print("[preview] measuring 3D camera drag (page.mouse + Timeout)...", flush=True)
                page.evaluate("""() => {
                  window.__dragRafDone = null;
                  const times = [];
                  const t0 = performance.now();
                  const eng = window.atelierEngine;
                  const startGl = eng && eng.renderer ? eng.renderer.info.render.frame : null;
                  function tick(now) {
                    times.push(now);
                    if (now - t0 >= 3000) {
                      const endGl = eng && eng.renderer ? eng.renderer.info.render.frame : null;
                      const deltas = [];
                      for (let i = 1; i < times.length; i++) deltas.push(times[i] - times[i - 1]);
                      deltas.sort((a, b) => a - b);
                      const p50 = deltas.length ? deltas[Math.floor(deltas.length * 0.5)] : 0;
                      const p95 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))] : 0;
                      const p99 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.99))] : 0;
                      const mx = deltas.length ? deltas[deltas.length - 1] : 0;
                      const slowCount = Math.max(1, Math.ceil(deltas.length * 0.01));
                      const slowSlice = deltas.slice(Math.max(0, deltas.length - slowCount));
                      const slowMean = slowSlice.length ? slowSlice.reduce((a, b) => a + b, 0) / slowSlice.length : 0;
                      const totalS = (times[times.length - 1] - times[0]) / 1000;
                      window.__dragRafDone = {
                        frames: times.length - 1,
                        elapsed_s: Number(totalS.toFixed(2)),
                        fps: Number((totalS > 0 ? (times.length - 1) / totalS : 0).toFixed(2)),
                        fps_1pct_low: Number((slowMean > 0 ? 1000.0 / slowMean : 0).toFixed(2)),
                        frame_p50_ms: Number(p50.toFixed(2)),
                        frame_p95_ms: Number(p95.toFixed(2)),
                        frame_p99_ms: Number(p99.toFixed(2)),
                        frame_max_ms: Number(mx.toFixed(2)),
                        jank_gt_16ms: deltas.filter(d => d > 16.7).length,
                        jank_gt_33ms: deltas.filter(d => d > 33.4).length,
                        webgl_frames_rendered: (startGl !== null && endGl !== null) ? (endGl - startGl) : null
                      };
                      return;
                    }
                    requestAnimationFrame(tick);
                  }
                  requestAnimationFrame(tick);
                }""")
                t_drag_start = time.perf_counter()
                page.mouse.move(800, 480)
                page.mouse.down()
                drag_step_ms = []
                for i in range(6):
                    ts = time.perf_counter()
                    dx = 120 * (1 if i % 2 == 0 else -1)
                    dy = 24 * (1 if (i // 2) % 2 == 0 else -1)
                    page.mouse.move(800 + dx, 480 + dy)
                    drag_step_ms.append(round((time.perf_counter() - ts) * 1000.0, 1))
                    page.wait_for_timeout(120)
                page.mouse.up()
                drag_wall_ms = round((time.perf_counter() - t_drag_start) * 1000.0, 1)
                print(f"[preview] mouse released ({drag_wall_ms}ms, steps={drag_step_ms}), waiting __dragRafDone...", flush=True)
                page.wait_for_function("() => !!window.__dragRafDone", timeout=30000)
                fps_3d_drag = page.evaluate("() => window.__dragRafDone")
                fps_3d_drag["input_dispatch_wall_ms"] = drag_wall_ms
                fps_3d_drag["input_step_ms"] = drag_step_ms
                print(f"[preview] drag ok: {fps_3d_drag}", flush=True)

                print("[preview] measuring active agents (Standup)...", flush=True)
                page.click('button[title="Gather Team for Meeting"]')
                page.wait_for_timeout(200)
                fps_3d_active_agents = measure_raf(page, 3.0)

                print("[preview] switching to 2D & measuring...", flush=True)
                page.click('[data-testid="mode-2d-btn"]')
                page.wait_for_selector(".office2d-root canvas", timeout=20000)
                page.wait_for_timeout(1200)
                page.screenshot(path=str(args.out_screenshots / "preview_2d.png"))
                fps_2d_idle = measure_raf(page, 3.0)
                print(f"[preview] 2d ok: fps={fps_2d_idle.get('fps')}", flush=True)

                print("[preview] running 10 consecutive 2D<->3D switches...", flush=True)
                page.click('[data-testid="mode-3d-btn"]')
                page.wait_for_timeout(1200)
                switches: list[dict[str, Any]] = []
                for idx in range(1, 11):
                    target = "2d" if idx % 2 == 1 else "3d"
                    sel = '[data-testid="mode-2d-btn"]' if target == "2d" else '[data-testid="mode-3d-btn"]'
                    tsw = time.perf_counter()
                    page.click(sel)
                    page.wait_for_function("() => !document.querySelector('[data-testid=\"pixel-transition-overlay\"]')", timeout=15000)
                    if target == "2d":
                        page.wait_for_selector(".office2d-root canvas", timeout=15000)
                    page.wait_for_timeout(350)
                    sw_ms = round((time.perf_counter() - tsw) * 1000.0, 1)
                    m_map = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics").get("metrics", [])}
                    canvases = page.evaluate("() => document.querySelectorAll('canvas').length")
                    switches.append({
                        "switch_index": idx,
                        "target_mode": target,
                        "transition_ms": sw_ms,
                        "nodes": int(m_map.get("Nodes", 0)),
                        "js_event_listeners": int(m_map.get("JSEventListeners", 0)),
                        "js_heap_used_mb": round(m_map.get("JSHeapUsedSize", 0) / (1024 * 1024), 2),
                        "canvases": canvases,
                    })

                cdp.send("HeapProfiler.enable")
                cdp.send("HeapProfiler.collectGarbage")
                page.wait_for_timeout(400)
                gc_map = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics").get("metrics", [])}
                post_gc = {
                    "nodes": int(gc_map.get("Nodes", 0)),
                    "js_event_listeners": int(gc_map.get("JSEventListeners", 0)),
                    "js_heap_used_mb": round(gc_map.get("JSHeapUsedSize", 0) / (1024 * 1024), 2),
                }

                # Warm reload timing (reusing same browser context cache)
                tw0 = time.perf_counter()
                page.reload(wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => window.atelierEngine && window.atelierEngine.isSceneReady()",
                    timeout=60000,
                )
                warm_ready_ms = round((time.perf_counter() - tw0) * 1000.0, 1)

                report.update({
                    "cold_scene_ready_ms": cold_ready_ms,
                    "warm_scene_ready_ms": warm_ready_ms,
                    "telemetry_3d": telemetry_3d,
                    "fps_3d_idle": fps_3d_idle,
                    "fps_3d_drag": fps_3d_drag,
                    "fps_3d_active_agents": fps_3d_active_agents,
                    "fps_2d_idle": fps_2d_idle,
                    "switch_stress_10x": switches,
                    "switch_stress_post_gc": post_gc,
                })
            finally:
                browser.close()

        args.out_json.parent.mkdir(parents=True, exist_ok=True)
        args.out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"Preview benchmark saved to {args.out_json}")
        return 0
    finally:
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    raise SystemExit(main())
