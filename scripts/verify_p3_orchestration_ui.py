"""Playwright Phase 3 UI verification for AgentOrchestrationWorkspace & navigation integration."""

from __future__ import annotations

import json
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CLIENT_DIR = ROOT / "client" / "atelier-planner"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_http(url: str, timeout_s: float = 20.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.15)
    raise RuntimeError(f"Preview server did not answer {url} within {timeout_s}s")


def main() -> int:
    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen(
        ["bun", "run", "preview", "--", "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
        cwd=str(CLIENT_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    console_errors: list[str] = []
    page_errors: list[str] = []

    try:
        _wait_http(base_url)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.on(
                "console",
                lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))

            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector('[data-testid="open-orchestration-left-btn"]', timeout=15000)

            # 1. Open from LeftPanel operational navigation
            page.click('[data-testid="open-orchestration-left-btn"]')
            ws = page.wait_for_selector('[data-testid="agent-orchestration-workspace"]', timeout=10000)
            assert ws is not None
            body_text = ws.inner_text()
            assert "Truthful Supervision" in body_text
            assert "host_supervised" in body_text
            assert "Web Preview Mode" in body_text

            # 2. Exercise tabs cleanly
            page.click('[data-testid="orch-tab-agents"]')
            assert "Register Persistent Agent" in ws.inner_text()

            page.click('[data-testid="orch-tab-approvals"]')
            apr_panel = page.wait_for_selector('[data-testid="orchestrator-approvals-panel"]', timeout=5000)
            assert apr_panel is not None
            assert "Pending Exact-Action Approvals" in apr_panel.inner_text()

            page.click('[data-testid="orch-tab-tasks"]')
            assert "Create & Assign Task" in ws.inner_text()

            # 3. Close workspace cleanly
            page.click('button[aria-label="Close orchestration workspace"]')
            page.wait_for_selector('[data-testid="agent-orchestration-workspace"]', state="detached", timeout=5000)

            # 4. Verify TopBar untouched + Settings entry opens Orchestrator
            settings_btn = page.locator('header button[title*="Settings"], .topbar button[title*="Settings"], button[aria-label*="Settings"]').first
            if settings_btn.count() == 0:
                settings_btn = page.locator('button:has(i.fa-gear)').first
            settings_btn.click()
            page.wait_for_selector('[data-testid="open-orchestration-settings-btn"]', timeout=8000)
            page.click('[data-testid="open-orchestration-settings-btn"]')
            page.wait_for_selector('[data-testid="agent-orchestration-workspace"]', timeout=8000)

            assert not page_errors, f"Page errors encountered: {page_errors}"
            unexpected = [e for e in console_errors if "favicon" not in e.lower()]
            assert not unexpected, f"Console errors encountered: {unexpected}"

            summary = {
                "ok": True,
                "consoleErrors": len(unexpected),
                "pageErrors": len(page_errors),
                "verifiedTabs": ["tasks", "agents", "approvals"],
                "entryPoints": ["left_panel", "settings_modal"],
            }
            print("[P3-UI] PASS:", json.dumps(summary))
            browser.close()
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    sys.exit(main())
