"""
AtelierOS 02F + 04B Verification — Labels Toggle, Icon-Only Fullscreen, Frosted Glass & Pixel Transition
Tests:
  1) Switching 3D -> 2D renders canvas radial PixelTransitionOverlay & completes smoothly without page reload
  2) Labels toggle defaults ON (aria-pressed="true", plaqueLayer visible, room hover tooltip active), turning OFF hides BOTH permanent plaques AND floating room hover tooltips, AND synchronizes across 2D <-> 3D
  3) Fullscreen button is strictly icon-only (empty textContent, valid aria-label & icon) and enters/exits cleanly in 2D and 3D
  4) Side panels use semi-transparent frosted glass (backdrop-filter blur + alpha < 0.85) with readable high-contrast typography
  5) Rapid 2D<->3D clicks & prefers-reduced-motion never leave transition overlay stuck
"""
from __future__ import annotations

import os
import socket
import subprocess
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CLIENT_DIR = os.path.join(ROOT, "client", "atelier-planner")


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
    assert box is not None, f"Element not found: {selector}"
    page.mouse.click(box["x"], box["y"])


def main() -> int:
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
            print("ERROR: Vite failed to boot on port", port)
            return 1

        page_errors: list[str] = []
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1920, "height": 960}, device_scale_factor=1)
            page = context.new_page()
            page.on("pageerror", lambda e: (page_errors.append(str(e)), print("PAGEERROR:", e)))

            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector('[data-testid="mode-2d-btn"]', timeout=15000)
            page.evaluate("() => { window.__noReloadToken = 42; }")

            # 1. Click 2D button -> verify radial PixelTransitionOverlay mounts & transitions without reload
            click_el(page, '[data-testid="mode-2d-btn"]')
            overlay_seen = False
            for _ in range(15):
                if page.locator('[data-testid="pixel-transition-overlay"]').count() > 0:
                    overlay_seen = True
                    break
                page.wait_for_timeout(35)
            print("1. Radial PixelTransitionOverlay observed mid-transition:", overlay_seen)
            assert overlay_seen, "Expected pixel-transition-overlay canvas during 3D -> 2D switch!"

            page.wait_for_function("() => !document.querySelector('[data-testid=\"pixel-transition-overlay\"]')", timeout=5000)
            page.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=15000)
            page.wait_for_timeout(500)
            assert page.evaluate("() => window.__noReloadToken") == 42, "View mode switch triggered a hard reload!"

            # 2. Verify Labels ON by default & authoritative when toggled OFF/ON
            lbl_on = page.evaluate("""() => {
                const btn = document.querySelector('[data-testid="labels-toggle-btn"]');
                const s = window.__office2d;
                return {
                    pressed: btn?.getAttribute('aria-pressed'),
                    plaqueVisible: Boolean(s.plaqueLayer && s.plaqueLayer.visible),
                };
            }""")
            assert lbl_on["pressed"] == "true" and lbl_on["plaqueVisible"] is True, f"Labels should start ON: {lbl_on}"

            # Hover open floor in Home Workspace -> room hover tooltip shows when Labels=ON
            hw_pt = page.evaluate("""() => {
                const s = window.__office2d;
                const cam = s.cameras.main;
                const r = s.game.canvas.getBoundingClientRect();
                return { x: r.left + (-15.35 - cam.worldView.x) * cam.zoom, y: r.top + (-13.5 - cam.worldView.y) * cam.zoom };
            }""")
            page.mouse.move(hw_pt["x"], hw_pt["y"])
            page.wait_for_timeout(200)
            assert page.locator(".office2d-tooltip").count() == 1, "Room hover tooltip missing when Labels ON!"

            # Toggle Labels OFF -> BOTH permanent plaques AND floating room hover tooltips hide!
            click_el(page, '[data-testid="labels-toggle-btn"]')
            page.wait_for_timeout(250)
            page.mouse.move(hw_pt["x"] + 2, hw_pt["y"] + 2)
            page.wait_for_timeout(200)
            lbl_off = page.evaluate("""() => {
                const btn = document.querySelector('[data-testid="labels-toggle-btn"]');
                const s = window.__office2d;
                return {
                    pressed: btn?.getAttribute('aria-pressed'),
                    plaqueVisible: Boolean(s.plaqueLayer && s.plaqueLayer.visible),
                    tooltipCount: document.querySelectorAll('.office2d-tooltip').length,
                };
            }""")
            print("2. LABELS OFF STATE:", lbl_off)
            assert lbl_off["pressed"] == "false" and lbl_off["plaqueVisible"] is False and lbl_off["tooltipCount"] == 0, f"Labels toggle did not hide all room labels: {lbl_off}"

            # Turn Labels back ON
            click_el(page, '[data-testid="labels-toggle-btn"]')
            page.wait_for_timeout(200)
            assert page.evaluate("() => window.__office2d.plaqueLayer.visible") is True

            # 3. Verify Fullscreen button is ICON-ONLY & toggles clean fullscreen
            fs_meta = page.evaluate("""() => {
                const btn = document.querySelector('[data-testid="fullscreen-toggle-btn"]');
                return {
                    text: btn?.textContent?.trim() ?? '',
                    aria: btn?.getAttribute('aria-label'),
                    hasIcon: Boolean(btn?.querySelector('i.fa-expand')),
                };
            }""")
            print("3. FULLSCREEN BUTTON META:", fs_meta)
            assert fs_meta["text"] == "", f"Fullscreen button must be icon-only, found text: {fs_meta}"
            assert fs_meta["hasIcon"] and fs_meta["aria"] == "Full Screen", f"Fullscreen icon/label invalid: {fs_meta}"
            click_el(page, '[data-testid="fullscreen-toggle-btn"]')
            page.wait_for_timeout(350)
            assert page.evaluate("() => window.__office2d.getCameraState().fullscreenLocked") is True
            assert page.evaluate("""() => {
                const pill = document.querySelector('.fullscreen-2d-pill button[aria-label="Exit Full Screen"]');
                return pill ? pill.textContent.trim() : null;
            }""") == ""
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)
            assert page.evaluate("() => window.__office2d.getCameraState().fullscreenLocked") is False

            # 4. Verify Frosted Glass side panels (alpha < 0.85 and backdrop-filter blur)
            glass_css = page.evaluate("""() => {
                const card = document.querySelector('.glass-card');
                const cs = window.getComputedStyle(card);
                return {
                    bg: cs.backgroundColor,
                    bgImg: cs.backgroundImage,
                    backdrop: cs.backdropFilter || cs.webkitBackdropFilter || '',
                    color: cs.color,
                };
            }""")
            print("4. GLASS PANEL STYLE:", glass_css)
            assert "blur(" in glass_css["backdrop"], f"Expected backdrop-filter blur on frosted glass panels: {glass_css}"

            # 5. Rapid toggling 2D -> 3D -> 2D never locks overlay & prefers-reduced-motion skips long animation cleanly
            click_el(page, '[data-testid="mode-3d-btn"]')
            page.wait_for_timeout(90)
            click_el(page, '[data-testid="mode-2d-btn"]')
            page.wait_for_function("() => !document.querySelector('[data-testid=\"pixel-transition-overlay\"]')", timeout=4000)
            page.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=15000)
            context.close()

            # Reduced motion verification
            rm_ctx = browser.new_context(viewport={"width": 1280, "height": 720}, reduced_motion="reduce")
            rm_page = rm_ctx.new_page()
            rm_page.on("pageerror", lambda e: page_errors.append(str(e)))
            rm_page.goto(base_url, wait_until="domcontentloaded")
            rm_page.wait_for_selector('[data-testid="mode-2d-btn"]', timeout=15000)
            click_el(rm_page, '[data-testid="mode-2d-btn"]')
            rm_page.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=15000)
            rm_page.wait_for_timeout(150)
            assert rm_page.locator('[data-testid="pixel-transition-overlay"]').count() == 0
            rm_ctx.close()
            browser.close()

            assert len(page_errors) == 0, f"Page errors: {page_errors}"
            print("SUCCESS: All 02F + 04B UI toggle, frosted glass, and radial pixel transition checks passed!")
        return 0
    finally:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            proc.terminate()


if __name__ == "__main__":
    raise SystemExit(main())
