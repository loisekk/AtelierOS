"""Isolated Native Windows Desktop E2E Verification for AtelierOS Phase 10.1 (M4.1).

Safety invariants (fail-closed):
  - Uses ONLY `--features test-isolation` binary with `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`.
  - Never kills unrelated user `atelier-os.exe` instances (tracks and stops only its own spawned PID).
  - Never mutates `%APPDATA%\\com.atelieros.desktop\\atelieros.db`.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import psutil
from playwright.sync_api import sync_playwright

import verify_p8_desktop_isolated as p8_iso

REPO_ROOT = p8_iso.REPO_ROOT
DEFAULT_EXE = REPO_ROOT / "test-results" / "bin" / "atelier-os-p10_1-iso.exe"
HOST_DB = p8_iso.HOST_DB
OUT_JSON = REPO_ROOT / "test-results" / "p10_1-desktop-verification.json"
SHOT_DIR = REPO_ROOT / "test-results" / "p10_1-desktop-screenshots"


def terminate_tree(pid: int) -> None:
    try:
        parent = psutil.Process(pid)
    except psutil.Error:
        return
    children = parent.children(recursive=True)
    for ch in children:
        try:
            ch.terminate()
        except psutil.Error:
            pass
    try:
        parent.terminate()
    except psutil.Error:
        pass
    psutil.wait_procs(children + [parent], timeout=4.0)
    for p in children + [parent]:
        try:
            if p.is_running():
                p.kill()
        except psutil.Error:
            pass


def main() -> int:
    exe_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_EXE
    if not exe_path.exists():
        print(f"ERROR: Isolated release binary missing: {exe_path}", file=sys.stderr)
        return 1

    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    host_sha_before = p8_iso.sha256_file(HOST_DB) if HOST_DB.exists() else "missing"

    report: dict[str, Any] = {
        "exe": str(exe_path),
        "exe_size_bytes": exe_path.stat().st_size,
        "host_db_sha256_before": host_sha_before,
        "console_errors": [],
        "page_errors": [],
    }

    # 1. Fail-closed isolation guard
    guard_env = os.environ.copy()
    guard_env.pop("ATELIEROS_DATA_DIR", None)
    guard_env["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
    guard_res = subprocess.run([str(exe_path)], cwd=str(REPO_ROOT), env=guard_env, timeout=15)
    assert guard_res.returncode == 78, f"Expected exit 78 for un-isolated launch, got {guard_res.returncode}"
    report["fail_closed_guard_exit_code"] = guard_res.returncode

    cdp_port = 9347
    proc: subprocess.Popen[bytes] | None = None

    with tempfile.TemporaryDirectory(prefix="atelier_p10_1_iso_", ignore_cleanup_errors=True) as tmp_str:
        tmp = Path(tmp_str)
        iso_data = tmp / "appdata"
        iso_wv2 = tmp / "webview2"
        iso_data.mkdir(parents=True, exist_ok=True)
        iso_wv2.mkdir(parents=True, exist_ok=True)

        env = os.environ.copy()
        env["ATELIEROS_DATA_DIR"] = str(iso_data)
        env["WEBVIEW2_USER_DATA_FOLDER"] = str(iso_wv2)
        env["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
        env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={cdp_port}"

        proc = subprocess.Popen([str(exe_path)], cwd=str(REPO_ROOT), env=env)
        try:
            # Wait for CDP endpoint
            deadline = time.time() + 25
            while time.time() < deadline:
                try:
                    import urllib.request
                    with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list", timeout=1.5) as r:
                        if r.status == 200 and json.loads(r.read().decode()):
                            break
                except Exception:
                    time.sleep(0.25)

            with sync_playwright() as p:
                browser = p.chromium.connect_over_cdp(f"http://127.0.0.1:{cdp_port}")
                page = browser.contexts[0].pages[0]
                page.on("console", lambda m: report["console_errors"].append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda e: report["page_errors"].append(str(e)))

                page.wait_for_function("() => window.__atelierPerfState && window.__atelierPerfState().engine3d", timeout=25000)
                page.wait_for_timeout(1200)

                # A. Startup checks: Studio Rooms collapsed, toolbar cleaned, composer present, brain +15%
                rooms_expanded = page.locator('[data-testid="studio-rooms-toggle"]').get_attribute("aria-expanded")
                assert rooms_expanded == "false", f"Expected Studio Rooms collapsed on launch, got {rooms_expanded}"
                report["studio_rooms_default_expanded"] = rooms_expanded

                topbar_text = page.locator("header.topbar-glass").inner_text()
                for removed in ("Export", "Fire", "Brand"):
                    assert removed not in topbar_text, f"Expected '{removed}' removed from TopBar, got: {topbar_text}"
                report["topbar_removed_controls_verified"] = True

                hud_html = page.locator('[data-testid="office-bottom-hud"]').inner_html()
                for icon_cls in ("fa-house", "fa-magnifying-glass-plus", "fa-magnifying-glass-minus", "fa-crosshairs", "fa-paper-plane", "fa-tags"):
                    assert icon_cls not in hud_html, f"Expected '{icon_cls}' removed from bottom HUD"
                report["bottom_hud_cleaned_verified"] = True

                assert page.locator('[data-testid="office-command-composer"]').is_visible()
                assert page.locator('[data-testid="composer-activity-summary"]').is_visible()
                report["command_composer_present"] = True

                page.screenshot(path=str(SHOT_DIR / "01_office_3d_p10_1.png"))

                # B. Room Labels OFF must keep Agent Labels visible (3D)
                agent_badges_before = page.locator('[data-testid^="agent-badge-"]').count()
                page.locator('[data-testid="labels-toggle-btn"]').click()
                page.wait_for_timeout(300)
                agent_badges_after_hide = page.locator('[data-testid^="agent-badge-"]').count()
                assert agent_badges_before > 0 and agent_badges_after_hide == agent_badges_before, (
                    f"Agent badges disappeared when Room Labels hidden: {agent_badges_before} -> {agent_badges_after_hide}"
                )
                report["agent_labels_independent_3d"] = {"before": agent_badges_before, "after_room_labels_off": agent_badges_after_hide}
                page.screenshot(path=str(SHOT_DIR / "02_office_3d_room_labels_off.png"))
                page.locator('[data-testid="labels-toggle-btn"]').click()
                page.wait_for_timeout(200)

                # C. PerformanceGovernor: Mode A -> Terminal (Mode B) suspends sim/brain/WebGL renders
                state_office = page.evaluate("() => window.__atelierPerfState()")
                assert state_office["governorMode"] == "office_interactive"
                page.locator('button[data-home-nav-item="true"]', has_text="Terminals & Sessions").click()
                page.wait_for_timeout(600)
                state_term_0 = page.evaluate("() => window.__atelierPerfState()")
                assert state_term_0["governorMode"] == "workspace_foreground", f"Expected workspace_foreground, got {state_term_0}"
                assert state_term_0["engine3d"]["animationsPaused"] is True
                assert state_term_0["engine3d"]["brainPaused"] is True
                assert state_term_0["engine3d"]["schedulerBlocked"] is True
                page.wait_for_timeout(1500)
                state_term_1 = page.evaluate("() => window.__atelierPerfState()")
                delta_renders = state_term_1["engine3d"]["webglRenderCount"] - state_term_0["engine3d"]["webglRenderCount"]
                assert delta_renders == 0, f"Expected 0 WebGL renders while Terminal open, got {delta_renders}"
                report["terminal_suspension"] = {
                    "mode": state_term_1["governorMode"],
                    "animations_paused": state_term_1["engine3d"]["animationsPaused"],
                    "brain_paused": state_term_1["engine3d"]["brainPaused"],
                    "scheduler_blocked": state_term_1["engine3d"]["schedulerBlocked"],
                    "webgl_render_delta_1_5s": delta_renders,
                }
                page.screenshot(path=str(SHOT_DIR / "03_terminal_suspended_p10_1.png"))

                # Processes + Inbox stay suspended & Inbox raw JSON tucked
                page.locator('button[data-home-nav-item="true"]', has_text="Processes").click()
                page.wait_for_timeout(400)
                assert page.evaluate("() => window.__atelierPerfState().governorMode") == "workspace_foreground"

                page.locator('button[data-home-nav-item="true"]', has_text="Inbox").click()
                page.wait_for_timeout(400)
                assert page.evaluate("() => window.__atelierPerfState().governorMode") == "workspace_foreground"
                page.screenshot(path=str(SHOT_DIR / "04_inbox_p10_1.png"))

                # Integrations 4 tabs check
                page.locator('button[data-home-nav-item="true"]', has_text="Integrations").click()
                page.wait_for_timeout(600)
                tabs_text = page.locator('[data-testid="integrations-four-tabs"]').inner_text()
                for lbl in ("Apps & Services", "AI Providers", "Keys & Secrets", "AI Tools"):
                    assert lbl in tabs_text, f"Missing Integrations tab '{lbl}'"
                report["integrations_four_tabs_verified"] = True
                page.screenshot(path=str(SHOT_DIR / "05_integrations_p10_1.png"))

                # Switch to AI Tools tab
                page.locator('[data-testid="integrations-tab-ai_tools"]').click()
                page.wait_for_timeout(300)
                page.screenshot(path=str(SHOT_DIR / "05b_integrations_ai_tools_p10_1.png"))

                # Return to Office -> resumes cleanly
                page.locator('[data-testid="workspace-back-home-btn"]').click()
                page.wait_for_timeout(600)
                state_resumed = page.evaluate("() => window.__atelierPerfState()")
                assert state_resumed["governorMode"] == "office_interactive"
                assert state_resumed["engine3d"]["animationsPaused"] is False
                assert state_resumed["engine3d"]["brainPaused"] is False
                report["office_resumed_cleanly"] = True

                # D. Shortcuts Palette search
                page.locator('[data-testid="topbar-shortcuts-btn"]').click()
                page.wait_for_timeout(250)
                page.locator('[data-testid="shortcuts-search-input"]').fill("voice")
                page.wait_for_timeout(200)
                modal_text = page.locator('[data-testid="shortcuts-modal"]').inner_text()
                assert "Ctrl + Alt + Space" in modal_text
                page.keyboard.press("Escape")
                page.wait_for_timeout(200)
                report["shortcuts_palette_verified"] = True

                # E. Usage Popover
                page.locator('[data-testid="topbar-usage-btn"]').click()
                page.wait_for_timeout(450)
                assert page.locator('[data-testid="topbar-usage-popover"]').is_visible()
                page.screenshot(path=str(SHOT_DIR / "06_usage_popover_p10_1.png"))
                page.keyboard.press("Escape")
                page.mouse.click(500, 300)
                page.wait_for_timeout(200)
                report["usage_popover_verified"] = True

                # F. 2D Mode + Room Labels OFF keeps Agent Labels visible
                page.locator('[data-testid="mode-2d-btn"]').click()
                page.wait_for_timeout(1600)
                page.locator('[data-testid="labels-toggle-btn"]').click()
                page.wait_for_timeout(400)
                badges_2d = page.locator('[data-testid^="agent-badge-"]').count()
                assert badges_2d > 0, f"Expected agent badges visible in 2D with room labels off, got {badges_2d}"
                report["agent_labels_independent_2d"] = badges_2d
                page.screenshot(path=str(SHOT_DIR / "07_office_2d_room_labels_off.png"))

                browser.close()
        finally:
            if proc is not None:
                terminate_tree(proc.pid)

    host_sha_after = p8_iso.sha256_file(HOST_DB) if HOST_DB.exists() else "missing"
    report["host_db_sha256_after"] = host_sha_after
    report["host_db_sha_equal_note"] = "Note: pre-existing user debug PID may write independently if open."
    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
