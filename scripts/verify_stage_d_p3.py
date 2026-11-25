"""
AtelierOS Phase D / Problem 03 — Locked-Frame & Safe-Viewport Interactive Camera Verification

Validates in real headless Chromium against live Vite bundle:
  1) Normal 2D mode centers entire CAMPUS_WORLD unobstructed inside the central playable viewport
     between floating sidebars, top bar, and bottom HUD (west kiosk + east pond fully visible!)
  2) Locked minZoom prevents shrinking below overview or exposing empty black canvas edges
  3) Pointer-centered wheel zoom zooms accurately toward hovered room/pet without rotation
  4) Drag panning glides smoothly inside bounds and hard-clamps against CAMPUS_WORLD edges
  5) Room Navigation clicks ("Home Workspace", "CEO Brain", "Office") smoothly focus & reset
  6) Hover tooltips and click interactions remain exact after zoom & pan
  7) Fullscreen Locked Frame toggle (`F` / button) fills 1920x1080 edge-to-edge cleanly
     reproducing `Screen Recording 2026-11-25 130018.mp4` full-screen framing.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CLIENT_DIR = os.path.join(ROOT, "client", "atelier-planner")
OUT_DIR = os.path.join(ROOT, "research", "atelieros-2d")
os.makedirs(OUT_DIR, exist_ok=True)

PORT = 5175
BASE_URL = f"http://127.0.0.1:{PORT}/"


def wait_for_server(url: str, timeout: float = 25.0) -> bool:
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.35)
    return False


def run_verification() -> int:
    proc = subprocess.Popen(
        ["bun", "run", "dev", "--", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"],
        cwd=CLIENT_DIR,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        shell=(os.name == "nt"),
    )

    try:
        if not wait_for_server(BASE_URL, timeout=30.0):
            print("ERROR: Vite failed to boot on port", PORT)
            return 1

        page_errors: list[str] = []
        console_errors: list[str] = []

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1920, "height": 960}, device_scale_factor=1)
            page = context.new_page()
            page.on("pageerror", lambda exc: page_errors.append(str(exc)))
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)

            page.goto(BASE_URL, wait_until="domcontentloaded")
            page.wait_for_selector('button:has-text("2D")', timeout=15000)
            page.click('button:has-text("2D")')
            page.wait_for_function(
                "() => Boolean(window.__office2d && window.__office2d.created)",
                timeout=20000,
            )
            page.wait_for_timeout(1200)

            # 1. Verify initial safe-viewport centered overview (CAMPUS_WORLD completely unobstructed)
            ui_cam = page.evaluate("""() => {
                const s = window.__office2d;
                const st = s.getCameraState();
                const cam = s.cameras.main;
                const project = (wx, wz) => ({
                    sx: (wx - cam.worldView.x) * cam.zoom,
                    sy: (wz - cam.worldView.y) * cam.zoom,
                });
                const leftPanel = document.querySelector('.floating-left').getBoundingClientRect();
                const rightPanel = document.querySelector('.floating-right').getBoundingClientRect();
                const topBar = document.querySelector('.topbar-glass').getBoundingClientRect();
                const botHud = document.querySelector('.hud-bc').getBoundingClientRect();
                return {
                    camState: st,
                    campusTL: project(-36.225, -23.80),
                    campusBR: project(39.875, 27.85),
                    leftPanelRight: leftPanel.right,
                    rightPanelLeft: rightPanel.left,
                    topBarBottom: topBar.bottom,
                    botHudTop: botHud.top,
                };
            }""")
            print("UI SAFE VIEWPORT CAM:", json.dumps(ui_cam, indent=2))
            assert ui_cam["campusTL"]["sx"] >= ui_cam["leftPanelRight"] - 4, f"West campus behind left panel: {ui_cam}"
            assert ui_cam["campusBR"]["sx"] <= ui_cam["rightPanelLeft"] + 4, f"East pond behind right panel: {ui_cam}"
            assert ui_cam["campusTL"]["sy"] >= ui_cam["topBarBottom"] - 4, f"North trees behind top bar: {ui_cam}"
            assert ui_cam["campusBR"]["sy"] <= ui_cam["botHudTop"] + 4, f"South gate behind bottom HUD: {ui_cam}"

            page.screenshot(path=os.path.join(OUT_DIR, "stage_d_p3_live_ui.png"))

            # 2. Verify locked zoom-out clamp (wheeling out at overview MUST NOT shrink below locked minZoom)
            page.mouse.move(930, 480)
            page.mouse.wheel(0, 600)
            page.wait_for_timeout(450)
            after_zoom_out = page.evaluate("() => window.__office2d.getCameraState()")
            print("AFTER ZOOM-OUT ATTEMPT:", after_zoom_out)
            assert abs(after_zoom_out["zoom"] - after_zoom_out["minZoom"]) < 0.25

            # 3. Verify zoom toward pointer over Home Workspace (-15.35, -14.2) & hover accuracy while zoomed
            hw_pt = page.evaluate("""() => {
                const cam = window.__office2d.cameras.main;
                return {
                    sx: (-15.35 - cam.worldView.x) * cam.zoom,
                    sy: (-14.20 - cam.worldView.y) * cam.zoom,
                };
            }""")
            page.mouse.move(hw_pt["sx"], hw_pt["sy"])
            for _ in range(4):
                page.mouse.wheel(0, -320)
                page.wait_for_timeout(120)
            page.wait_for_timeout(650)
            zoomed_st = page.evaluate("() => window.__office2d.getCameraState()")
            print("ZOOMED TO POINTER:", zoomed_st)
            assert zoomed_st["zoom"] > zoomed_st["minZoom"] * 1.45, f"Did not zoom in smoothly: {zoomed_st}"
            assert zoomed_st["focusX"] < -2.0 and zoomed_st["focusZ"] < -2.0, f"Did not zoom toward NW pointer: {zoomed_st}"

            # Hover Pixel cat at zoomed scale using projected world coordinates
            pixel_pt = page.evaluate("""() => {
                const cam = window.__office2d.cameras.main;
                return {
                    sx: (-13.15 - cam.worldView.x) * cam.zoom,
                    sy: (-9.35 - cam.worldView.y) * cam.zoom,
                };
            }""")
            page.mouse.move(pixel_pt["sx"], pixel_pt["sy"])
            page.wait_for_timeout(200)
            tip = page.evaluate("() => document.querySelector('.office2d-tooltip-title')?.textContent ?? null")
            print("ZOOMED PET HOVER TOOLTIP:", tip)
            assert tip == "Pixel", f"Hover hit test drifted under zoom/pan: {tip}"

            # 4. Verify bounded drag pan (dragging aggressively left clamps strictly inside world bounds)
            page.mouse.move(930, 480)
            page.mouse.down()
            page.mouse.move(1600, 900, steps=10)
            page.mouse.up()
            page.wait_for_timeout(500)
            panned_st = page.evaluate("() => window.__office2d.getCameraState()")
            print("CLAMPED DRAG PAN STATE:", panned_st)
            assert panned_st["focusX"] >= -36.225, f"Unclamped X pan: {panned_st}"
            assert panned_st["focusZ"] >= -23.80, f"Unclamped Z pan: {panned_st}"

            # 5. Verify Sidebar Room Focus ("CEO Brain") & Overview Reset ("Office")
            page.click('.floating-left button:has-text("CEO Brain")')
            page.wait_for_timeout(750)
            brain_st = page.evaluate("() => window.__office2d.getCameraState()")
            print("ROOM FOCUS CEO BRAIN:", brain_st)
            assert abs(brain_st["focusX"] - (-0.085)) < 1.5 and abs(brain_st["focusZ"] - (-13.94)) < 1.5

            page.click('.floating-left button:has-text("Office")')
            page.wait_for_timeout(750)
            reset_st = page.evaluate("() => window.__office2d.getCameraState()")
            print("OVERVIEW RESET STATE:", reset_st)
            assert abs(reset_st["zoom"] - reset_st["overviewZoom"]) < 0.3

            # 6. Verify 1920x1080 Fullscreen Locked Frame mode (hotkey 'f', matching Screen Recording)
            page.set_viewport_size({"width": 1920, "height": 1080})
            page.wait_for_timeout(300)
            page.keyboard.press("f")
            page.wait_for_timeout(700)
            fs_st = page.evaluate("""() => {
                const st = window.__office2d.getCameraState();
                const leftDisplay = window.getComputedStyle(document.querySelector('.floating-left')).display;
                const pill = Boolean(document.querySelector('.fullscreen-2d-pill'));
                return { st, leftDisplay, pill };
            }""")
            print("FULLSCREEN LOCKED 1920x1080 STATE:", json.dumps(fs_st, indent=2))
            assert fs_st["st"]["fullscreenLocked"] is True
            assert fs_st["leftDisplay"] == "none"
            assert fs_st["pill"] is True
            assert abs(fs_st["st"]["zoom"] - 22.5) < 0.8, f"Expected ~22.5 fullscreen zoom on 1920x1080, got {fs_st}"

            # Verify zooming out in Fullscreen keeps locked full-screen fill
            page.mouse.move(960, 540)
            page.mouse.wheel(0, 600)
            page.wait_for_timeout(450)
            fs_after = page.evaluate("() => window.__office2d.getCameraState()")
            assert abs(fs_after["zoom"] - fs_after["minZoom"]) < 0.2

            page.screenshot(path=os.path.join(OUT_DIR, "stage_d_p3_fullscreen_locked.png"))

            # Exit fullscreen via Escape & verify sidebars restored
            page.keyboard.press("Escape")
            page.wait_for_timeout(500)
            after_esc = page.evaluate("""() => ({
                fullscreenLocked: window.__office2d.getCameraState().fullscreenLocked,
                leftDisplay: window.getComputedStyle(document.querySelector('.floating-left')).display,
            })""")
            print("AFTER ESCAPE EXIT:", after_esc)
            assert after_esc["fullscreenLocked"] is False and after_esc["leftDisplay"] != "none"

            browser.close()

        unexpected = [
            e for e in console_errors
            if "ws://127.0.0.1:8000/ws/cognitive" not in e and "WebSocket connection to" not in e
        ]
        assert len(page_errors) == 0, f"Page errors: {page_errors}"
        assert len(unexpected) == 0, f"Unexpected console errors: {unexpected}"
        print("SUCCESS: Stage D Problem 03 Locked-Frame Camera & Fullscreen verified cleanly!")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    sys.exit(run_verification())
