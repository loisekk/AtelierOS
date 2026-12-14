"""Playwright E2E UI verification for AtelierOS Phase 4 workspace navigation, Dispatch, Inspector, Terminal, and Capabilities."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CLIENT_DIR = ROOT / "client" / "atelier-planner"
SCREENSHOT_DIR = Path(os.environ.get("ATELIEROS_P4_SCREENSHOT_DIR", str(ROOT / "test-results" / "p4-screenshots")))


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def wait_for_http(url: str, timeout_s: float = 45.0) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status < 500:
                    return
        except Exception:
            time.sleep(0.4)
    raise TimeoutError(f"Timed out waiting for dev server at {url}")


def main() -> int:
    proc: subprocess.Popen[bytes] | None = None
    if len(sys.argv) > 1:
        url = sys.argv[1]
    else:
        port = pick_free_port()
        url = f"http://127.0.0.1:{port}"
        proc = subprocess.Popen(
            ["bun", "run", "dev", "--host", "127.0.0.1", "--port", str(port)],
            cwd=str(CLIENT_DIR),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        wait_for_http(url)

    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    console_errors: list[str] = []
    page_errors: list[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            page = context.new_page()
            page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            page.on("pageerror", lambda exc: page_errors.append(str(exc)))

            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            page.wait_for_selector('[data-testid="home-nav-toggle"]', timeout=20000)

            # 1. Verify TopBar preserves Speak and removes TopBar Dispatch Task; RightPanel has Dispatch without OODA Test / duplicate Voice Command
            topbar_text = page.locator(".topbar-glass").inner_text()
            assert "Speak" in topbar_text, f"Expected Speak in TopBar, got: {topbar_text}"
            assert "Dispatch Task" not in topbar_text, "TopBar must not contain Dispatch Task"

            right_text = page.locator(".floating-right").inner_text()
            assert "OODA Test" not in right_text, "RightPanel must not contain OODA Test"
            assert "VOICE COMMAND" not in right_text, "RightPanel must not duplicate VOICE COMMAND"

            # Ensure Home is expanded and check all 16 entries + keyboard nav
            home_toggle = page.get_by_test_id("home-nav-toggle")
            if home_toggle.get_attribute("aria-expanded") != "true":
                home_toggle.click()

            expected_ids = [
                "agents", "tasks", "approvals", "terminals", "inspectors",
                "providers", "mcp", "skills", "tools", "integrations",
                "task_box", "automations", "memory", "stepper", "projects", "agent",
            ]
            for nav_id in expected_ids:
                page.get_by_test_id(f"home-nav-{nav_id}").wait_for(state="visible", timeout=5000)

            page.get_by_test_id("home-nav-agents").focus()
            page.keyboard.press("ArrowDown")
            focused_id = page.evaluate("document.activeElement?.getAttribute('data-testid')")
            assert focused_id == "home-nav-tasks", f"Expected keyboard ArrowDown focus on home-nav-tasks, got {focused_id}"
            page.keyboard.press("End")
            focused_end = page.evaluate("document.activeElement?.getAttribute('data-testid')")
            assert focused_end == "home-nav-agent", f"Expected End key focus on home-nav-agent, got {focused_end}"

            # Select Staff view if needed to inspect Right Panel Dispatch Task
            page.get_by_test_id("right-dispatch-card").wait_for(state="visible", timeout=5000)
            dispatch_text = page.get_by_test_id("right-dispatch-card").inner_text()
            assert "Dispatch Task" in dispatch_text
            page.screenshot(path=str(SCREENSHOT_DIR / "01_home_nav_right_dispatch.png"))

            # Collapse and expand Home cleanly
            home_toggle.click()
            assert home_toggle.get_attribute("aria-expanded") == "false"
            home_toggle.click()
            assert home_toggle.get_attribute("aria-expanded") == "true"

            # 2. Orchestration views via Home nav
            page.get_by_test_id("home-nav-agents").scroll_into_view_if_needed()
            page.get_by_test_id("home-nav-agents").click()
            page.get_by_test_id("agent-orchestration-workspace").wait_for(state="visible", timeout=10000)
            page.screenshot(path=str(SCREENSHOT_DIR / "05_orchestration_agents.png"))
            page.locator('button[aria-label="Close orchestration workspace"]').click()
            page.get_by_test_id("agent-orchestration-workspace").wait_for(state="hidden", timeout=5000)

            # 3. Inspector via Home nav
            page.get_by_test_id("home-nav-inspectors").scroll_into_view_if_needed()
            page.get_by_test_id("home-nav-inspectors").click()
            page.get_by_test_id("agent-inspector-modal").wait_for(state="visible", timeout=10000)
            for section_tid in [
                "inspector-overview-section",
                "inspector-task-section",
                "inspector-session-section",
                "inspector-telemetry-section",
                "inspector-timeline-section",
                "inspector-tools-section",
                "inspector-approvals-section",
                "inspector-workspace-section",
                "inspector-verification-section",
                "inspector-errors-section",
            ]:
                page.get_by_test_id(section_tid).wait_for(state="attached", timeout=5000)
            assert page.get_by_test_id("telemetry-cli-tokens").inner_text().strip() == "Unknown"
            assert page.get_by_test_id("telemetry-gateway-tokens").inner_text().strip() == "Unknown"
            page.screenshot(path=str(SCREENSHOT_DIR / "02_inspector.png"))
            page.get_by_test_id("inspector-close-btn").click()
            page.get_by_test_id("agent-inspector-modal").wait_for(state="hidden", timeout=5000)

            # 4. Terminals & Sessions via Home nav
            page.get_by_test_id("home-nav-terminals").scroll_into_view_if_needed()
            page.get_by_test_id("home-nav-terminals").click()
            page.get_by_test_id("runtime-terminal-modal").wait_for(state="visible", timeout=10000)
            assert "Host Supervised" in page.get_by_test_id("isolation-truth-badge").inner_text()
            page.locator('[data-testid="xterm-conpty-container"] .xterm').wait_for(state="visible", timeout=10000)
            page.get_by_test_id("terminal-search-toggle-btn").click()
            page.get_by_test_id("terminal-search-bar").wait_for(state="visible", timeout=5000)
            page.get_by_test_id("terminal-copy-btn").wait_for(state="visible", timeout=5000)
            page.get_by_test_id("terminal-clear-view-btn").wait_for(state="visible", timeout=5000)
            page.screenshot(path=str(SCREENSHOT_DIR / "03_terminal_sessions.png"))
            page.get_by_test_id("tab-acp-mode").click()
            page.get_by_test_id("acp-prompt-input").wait_for(state="visible", timeout=5000)
            page.get_by_test_id("tab-conpty-mode").click()
            page.locator('button[title="Close Runtime Workspace"]').click()
            page.get_by_test_id("runtime-terminal-modal").wait_for(state="hidden", timeout=5000)

            # 5. Capabilities Center + Group C views
            cap_checks = [
                ("providers", "capabilities-providers-panel"),
                ("mcp", "capabilities-mcp-panel"),
                ("skills", "capabilities-skills-panel"),
                ("tools", "capabilities-tools-panel"),
                ("integrations", "capabilities-integrations-panel"),
                ("task_box", "capabilities-task-box-panel"),
                ("automations", "capabilities-automations-panel"),
                ("memory", "capabilities-memory-panel"),
                ("stepper", "capabilities-stepper-panel"),
                ("projects", "capabilities-projects-panel"),
                ("agent", "capabilities-agent-panel"),
            ]
            for idx, (nav_id, panel_tid) in enumerate(cap_checks):
                if idx == 0:
                    page.get_by_test_id(f"home-nav-{nav_id}").click()
                    page.get_by_test_id("capabilities-center-modal").wait_for(state="visible", timeout=10000)
                else:
                    page.get_by_test_id(f"cap-tab-{nav_id}").click()
                page.get_by_test_id(panel_tid).wait_for(state="visible", timeout=5000)
                if nav_id == "tools":
                    page.screenshot(path=str(SCREENSHOT_DIR / "04_capabilities_center.png"))
                if nav_id == "automations":
                    assert "Not Implemented (Phase 8)" in page.get_by_test_id(panel_tid).inner_text()
                if nav_id == "integrations":
                    assert "Not Configured / Not Implemented (Phase 8)" in page.get_by_test_id(panel_tid).inner_text()

            page.get_by_test_id("capabilities-close-btn").click()
            page.get_by_test_id("capabilities-center-modal").wait_for(state="hidden", timeout=5000)

            assert len(console_errors) == 0, f"Console errors observed: {console_errors}"
            assert len(page_errors) == 0, f"Uncaught page errors observed: {page_errors}"
            print(f"PASS: verify_p4_desktop_ui (screenshots saved to {SCREENSHOT_DIR})")
            browser.close()
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
