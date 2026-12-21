"""
AtelierOS Phase 2 Runtime & Terminal UI Playwright Verification (2D + 3D + Terminal Modal + Settings)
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
            context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = context.new_page()
            page.on("pageerror", lambda e: (page_errors.append(str(e)), print("PAGEERROR:", e)))

            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector("button:has-text('2D')", timeout=15000)

            # 1. Verify Settings -> RuntimeSettingsSection + open workspace terminal trigger
            page.click('button[title="Settings"]')
            page.wait_for_selector('[data-testid="runtime-settings-section"]', timeout=5000)
            assert "Coding Agent CLIs" in page.inner_text('[data-testid="runtime-settings-section"]')
            page.click('[data-testid="open-runtime-workspace-settings-btn"]')

            # 2. Verify @xterm/xterm ConPTY mount, honest isolation label & ConPTY/ACP separation
            page.wait_for_selector('[data-testid="runtime-terminal-modal"]', timeout=10000)
            page.wait_for_selector('[data-testid="xterm-conpty-container"] .xterm', timeout=10000)
            truth_text = page.inner_text('[data-testid="isolation-truth-badge"]')
            assert "Host Supervised" in truth_text, f"Expected honest host_supervised badge, got: {truth_text}"

            page.click('[data-testid="tab-acp-mode"]')
            page.wait_for_selector('[data-testid="acp-prompt-input"]', timeout=5000)
            page.click('[data-testid="tab-conpty-mode"]')
            page.wait_for_selector('[data-testid="xterm-conpty-container"] .xterm', timeout=5000)
            page.click('[data-testid="runtime-terminal-modal"] button[title="Close Runtime Workspace"]')
            page.wait_for_selector('[data-testid="runtime-terminal-modal"]', state="detached", timeout=5000)

            # 3. Switch to 2D, hire an employee -> verifies 2D Employee Inspection Terminal button
            page.click("button:has-text('2D')")
            page.wait_for_function(
                "() => Boolean(window.__office2d && window.__office2d.created && window.__office2d.getAgentStatesSnapshot().length >= 6)",
                timeout=20000,
            )
            page.click('[data-testid="hire-employee-2d-btn"]')
            page.wait_for_selector('[data-testid="agent-hire-modal"]', timeout=5000)
            page.fill('[data-testid="hire-name-input"]', "Linus Coder")
            page.click('[data-testid="hire-confirm-btn"]')
            page.wait_for_timeout(400)

            page.wait_for_selector('[data-testid="open-agent-terminal-btn"]', timeout=5000)
            page.click('[data-testid="open-agent-terminal-btn"]')
            page.wait_for_selector('[data-testid="runtime-terminal-modal"]', timeout=10000)
            assert "Linus Coder" in page.inner_text('[data-testid="runtime-terminal-modal"]')
            page.click('[data-testid="runtime-terminal-modal"] button[title="Close Runtime Workspace"]')
            page.wait_for_selector('[data-testid="runtime-terminal-modal"]', state="detached", timeout=5000)

            # 4. Switch to 3D with employee selected -> verifies 3D Employee Inspection Terminal button
            page.click("button:has-text('3D')")
            page.wait_for_timeout(900)
            page.wait_for_selector('[data-testid="open-agent-terminal-btn-3d"]', timeout=5000)

            browser.close()

        assert not page_errors, f"Unexpected frontend page errors: {page_errors}"
        print("[PASS] Phase 2 Runtime & Terminal UI Playwright checks passed (Settings + xterm + ACP + 2D + 3D).")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
