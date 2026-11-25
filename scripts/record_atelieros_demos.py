"""
AtelierOS Demo Recorder — Records 6 verified Playwright MP4 feature demonstrations
using Chromium's record_video_dir + ffmpeg conversion (trimmed cleanly after cold load),
plus representative keyframe stills for direct visual review.

Outputs under research/atelieros-2d/recordings/:
  1. demo_01_employee_control.mp4
  2. demo_02_robot_assistance.mp4
  3. demo_03_assets_and_wildlife.mp4
  4. demo_04_employee_lifecycle.mp4
  5. demo_05_pixel_transition.mp4
  6. demo_06_living_world_animations.mp4
"""
from __future__ import annotations

import os
import shutil
import socket
import subprocess
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CLIENT_DIR = os.path.join(ROOT, "client", "atelier-planner")
REC_DIR = os.path.join(ROOT, "research", "atelieros-2d", "recordings")
TMP_VID_DIR = os.path.join(REC_DIR, "_raw_webm")
FFMPEG = shutil.which("ffmpeg") or r"C:\Users\yashb\AppData\Local\Programs\ffmpeg\ffmpeg.exe"
FFPROBE = shutil.which("ffprobe") or r"C:\Users\yashb\AppData\Local\Programs\ffmpeg\ffprobe.exe"


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def wait_for_server(url: str, timeout: float = 30.0) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.35)
    return False


def click_el(page, selector: str) -> None:
    box = page.evaluate("""(sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }""", selector)
    assert box is not None, f"Selector not found: {selector}"
    page.mouse.click(box["x"], box["y"])


def convert_to_mp4(webm_path: str, mp4_path: str, keyframe_png: str, trim_start_sec: float = 0.0) -> dict:
    cmd = [FFMPEG, "-y"]
    if trim_start_sec > 0.2:
        cmd += ["-ss", f"{trim_start_sec:.2f}"]
    cmd += [
        "-i", webm_path,
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-preset", "fast", "-crf", "22", "-movflags", "+faststart",
        mp4_path,
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert res.returncode == 0, f"ffmpeg failed: {res.stderr.decode(errors='ignore')}"
    subprocess.run(
        [FFMPEG, "-y", "-ss", "00:00:01.5", "-i", mp4_path, "-vframes", "1", keyframe_png],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    dur_res = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration,size", "-of", "default=noprint_wrappers=1", mp4_path],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    return {
        "mp4": os.path.basename(mp4_path),
        "bytes": os.path.getsize(mp4_path),
        "meta": dur_res.stdout.strip().replace("\n", " "),
    }


def open_2d_ready(browser, base_url: str, size=(1280, 720)):
    os.makedirs(TMP_VID_DIR, exist_ok=True)
    ctx = browser.new_context(
        viewport={"width": size[0], "height": size[1]},
        record_video_dir=TMP_VID_DIR,
        record_video_size={"width": size[0], "height": size[1]},
    )
    t_rec0 = time.monotonic()
    page = ctx.new_page()
    page.goto(base_url, wait_until="domcontentloaded")
    page.wait_for_selector('[data-testid="mode-2d-btn"]', timeout=15000)
    click_el(page, '[data-testid="mode-2d-btn"]')
    page.wait_for_function(
        "() => Boolean(window.__office2d && window.__office2d.created && window.__office2d.getHelperBotsSnapshot().length === 6 && window.__office2d.getAgentStatesSnapshot().length >= 7)",
        timeout=25000,
    )
    page.wait_for_timeout(1200)
    trim_sec = max(0.0, time.monotonic() - t_rec0 - 0.3)
    return ctx, page, trim_sec


def finalize_demo(ctx, page, name: str, trim_sec: float = 0.0) -> dict:
    vid = page.video
    page.close()
    ctx.close()
    webm_path = vid.path()
    mp4_path = os.path.join(REC_DIR, f"{name}.mp4")
    key_png = os.path.join(REC_DIR, f"{name}_frame.png")
    return convert_to_mp4(webm_path, mp4_path, key_png, trim_sec)


def main() -> int:
    os.makedirs(REC_DIR, exist_ok=True)
    if os.path.exists(TMP_VID_DIR):
        shutil.rmtree(TMP_VID_DIR, ignore_errors=True)
    for fn in os.listdir(REC_DIR):
        if fn.endswith(".png") or fn.endswith(".mp4"):
            try:
                os.remove(os.path.join(REC_DIR, fn))
            except OSError:
                pass
    os.makedirs(TMP_VID_DIR, exist_ok=True)

    port = pick_free_port()
    base_url = f"http://127.0.0.1:{port}/"
    proc = subprocess.Popen(
        ["bun", "run", "dev", "--", "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
        cwd=CLIENT_DIR,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        shell=(os.name == "nt"),
    )
    try:
        if not wait_for_server(base_url, 30.0):
            print("ERROR: Vite failed to boot")
            return 1

        results = []
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # Warm up Vite bundle compilation & GL assets once before recording clean demos
            warm_ctx = browser.new_context(viewport={"width": 1280, "height": 720})
            warm_pg = warm_ctx.new_page()
            warm_pg.goto(base_url, wait_until="domcontentloaded")
            warm_pg.wait_for_selector('[data-testid="mode-2d-btn"]', timeout=20000)
            click_el(warm_pg, '[data-testid="mode-2d-btn"]')
            warm_pg.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=25000)
            warm_pg.wait_for_timeout(1000)
            warm_ctx.close()

            # Demo 1: Employee Control (Select -> Native Drag w/ preview -> A* walk -> Door recover -> Return Desk)
            ctx, page, trim = open_2d_ready(browser, base_url)
            pt = page.evaluate("""() => {
                const s = window.__office2d;
                const alice = s.getAgentStatesSnapshot().find(a => a.name.includes('Alice')) || s.getAgentStatesSnapshot()[1];
                const ceo = s.getAgentStatesSnapshot().find(a => a.role.toLowerCase().includes('ceo'));
                const cam = s.cameras.main;
                const r = s.game.canvas.getBoundingClientRect();
                return {
                    alice, ceo,
                    sx: r.left + (alice.x - cam.worldView.x) * cam.zoom,
                    sy: r.top + (alice.z - cam.worldView.y) * cam.zoom,
                    gx: r.left + (-15.4 - cam.worldView.x) * cam.zoom,
                    gy: r.top + (10.5 - cam.worldView.y) * cam.zoom,
                };
            }""")
            page.mouse.click(pt["sx"], pt["sy"])
            page.wait_for_timeout(600)
            page.mouse.move(pt["sx"], pt["sy"])
            page.mouse.down()
            page.mouse.move(pt["gx"], pt["gy"], steps=18)
            page.wait_for_timeout(550)
            page.mouse.up()
            page.wait_for_timeout(3200)
            page.evaluate("(cid) => { window.__office2d.commandAgentToPreset(cid, 'meeting_table'); window.atelierEngine.setSelected(cid); }", pt["ceo"]["id"])
            page.wait_for_timeout(900)
            if page.locator('button:has-text("Open Blocking Door")').count() > 0:
                page.click('button:has-text("Open Blocking Door")')
            page.wait_for_timeout(2000)
            results.append(finalize_demo(ctx, page, "demo_01_employee_control", trim))

            # Demo 2: Helper Robot Assistance (Click Inspector -> Summon Bot -> Drag Bot -> Return Dock)
            ctx, page, trim = open_2d_ready(browser, base_url)
            binfo = page.evaluate("""() => {
                const s = window.__office2d;
                const atlas = s.getHelperBotsSnapshot().find(b => b.id === 'bot_as_ne');
                const spark = s.getHelperBotsSnapshot().find(b => b.id === 'bot_as_emid');
                const alice = s.getAgentStatesSnapshot().find(a => a.name.includes('Alice'));
                const cam = s.cameras.main;
                const r = s.game.canvas.getBoundingClientRect();
                return {
                    aliceId: alice.id,
                    ax: r.left + (atlas.x - cam.worldView.x) * cam.zoom,
                    ay: r.top + (atlas.z - cam.worldView.y) * cam.zoom,
                    sx: r.left + (spark.x - cam.worldView.x) * cam.zoom,
                    sy: r.top + (spark.z - cam.worldView.y) * cam.zoom,
                    gx: r.left + (-14.5 - cam.worldView.x) * cam.zoom,
                    gy: r.top + (10.2 - cam.worldView.y) * cam.zoom,
                };
            }""")
            page.mouse.click(binfo["ax"], binfo["ay"])
            page.wait_for_timeout(800)
            page.evaluate("(aid) => { window.__office2d.selectHelperBot(null); window.atelierEngine.setSelected(aid); }", binfo["aliceId"])
            page.wait_for_timeout(500)
            page.click('[data-testid="employee-inspection-card"] button:has-text("Assist")')
            page.wait_for_timeout(2200)
            page.mouse.move(binfo["sx"], binfo["sy"])
            page.mouse.down()
            page.mouse.move(binfo["gx"], binfo["gy"], steps=16)
            page.wait_for_timeout(500)
            page.mouse.up()
            page.wait_for_timeout(2400)
            results.append(finalize_demo(ctx, page, "demo_02_robot_assistance", trim))

            # Demo 3: Assets, Unclipped Furniture & Multi-Species Wildlife Tour
            ctx, page, trim = open_2d_ready(browser, base_url)
            for zx, zz, zm, wait_ms in [
                (34.5, -5.8, 28.0, 1800),   # East Pond, Bridge & Mallard Duck
                (15.2, 11.2, 26.0, 1600),   # AI Club, Coolers & Frost Husky
                (-15.3, 11.4, 26.0, 1600),  # Knowledge Hub Shelving & Mochi Calico Cat
                (-28.8, -5.0, 24.0, 1600),  # Forest Trees, Kiosk, Sparrow & Squirrel
            ]:
                page.evaluate(f"() => {{ const s = window.__office2d; s.camTargetFocusX = {zx}; s.camTargetFocusZ = {zz}; s.camTargetZoom = {zm}; s.clampCameraTargets(); }}")
                page.wait_for_timeout(wait_ms)
            page.evaluate("() => window.__office2d.resetOverview()")
            page.wait_for_timeout(900)
            results.append(finalize_demo(ctx, page, "demo_03_assets_and_wildlife", trim))

            # Demo 4: Unified Employee Lifecycle (Hire -> Deactivate On Leave -> Reactivate -> Offboard)
            ctx, page, trim = open_2d_ready(browser, base_url)
            page.click('[data-testid="hire-employee-2d-btn"]')
            page.wait_for_timeout(600)
            page.select_option('[data-testid="hire-role-select"]', "backend_desk")
            page.fill('[data-testid="hire-name-input"]', "Grace Hopper")
            page.wait_for_timeout(500)
            page.click('[data-testid="hire-confirm-btn"]')
            page.wait_for_timeout(1000)
            page.click('[data-testid="toggle-active-employee-btn"]')
            page.wait_for_timeout(1000)
            page.click('[data-testid="toggle-active-employee-btn"]')
            page.wait_for_timeout(900)
            page.click('[data-testid="offboard-employee-btn"]')
            page.wait_for_timeout(700)
            page.click('[data-testid="confirm-offboard-btn"]')
            page.wait_for_timeout(1200)
            results.append(finalize_demo(ctx, page, "demo_04_employee_lifecycle", trim))

            # Demo 5: Radial Pixel Transition, Labels Toggle & Icon-Only Fullscreen
            ctx = browser.new_context(
                viewport={"width": 1280, "height": 720},
                record_video_dir=TMP_VID_DIR,
                record_video_size={"width": 1280, "height": 720},
            )
            t_rec5 = time.monotonic()
            page = ctx.new_page()
            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector('[data-testid="mode-2d-btn"]', timeout=15000)
            page.wait_for_function("() => Boolean(window.atelierEngine && window.atelierEngine.getAgentSnapshot().length >= 7)", timeout=15000)
            page.wait_for_timeout(1000)
            trim5 = max(0.0, time.monotonic() - t_rec5 - 0.6)
            click_el(page, '[data-testid="mode-2d-btn"]')
            page.wait_for_timeout(1600)
            click_el(page, '[data-testid="labels-toggle-btn"]')
            page.wait_for_timeout(800)
            click_el(page, '[data-testid="labels-toggle-btn"]')
            page.wait_for_timeout(700)
            click_el(page, '[data-testid="fullscreen-toggle-btn"]')
            page.wait_for_timeout(1100)
            page.keyboard.press("Escape")
            page.wait_for_timeout(800)
            click_el(page, '[data-testid="mode-3d-btn"]')
            page.wait_for_timeout(1300)
            click_el(page, '[data-testid="mode-2d-btn"]')
            page.wait_for_timeout(1100)
            results.append(finalize_demo(ctx, page, "demo_05_pixel_transition", trim5))

            # Demo 6: Living World Animations (CEO Brain Pulse, Pond Ripples/Koi, Wind Sway)
            ctx, page, trim = open_2d_ready(browser, base_url)
            page.evaluate("() => { const s = window.__office2d; s.state.brainActive = true; s.focusRoom('brain_chamber'); }")
            page.wait_for_timeout(2000)
            page.evaluate("() => { const s = window.__office2d; s.camTargetFocusX = 34.0; s.camTargetFocusZ = -7.0; s.camTargetZoom = 26.0; s.clampCameraTargets(); }")
            page.wait_for_timeout(2200)
            page.evaluate("() => window.__office2d.resetOverview()")
            page.wait_for_timeout(1400)
            results.append(finalize_demo(ctx, page, "demo_06_living_world_animations", trim))

            browser.close()

        shutil.rmtree(TMP_VID_DIR, ignore_errors=True)
        print("RECORDED 6 CLEAN MP4 DEMOS:")
        for r in results:
            print(" ", r)
        return 0
    finally:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            proc.terminate()


if __name__ == "__main__":
    raise SystemExit(main())
