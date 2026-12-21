"""Isolated Native Windows Desktop E2E Verification for AtelierOS Phase 10.2 (M4.2).

Safety invariants (fail-closed):
  - Uses ONLY `--features test-isolation` binary with `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`.
  - Refuses to proceed if another `atelier-os.exe` holds the single-instance lock (never kills user PIDs).
  - Never mutates `%APPDATA%\\com.atelieros.desktop\\atelieros.db`.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

import psutil
from playwright.sync_api import sync_playwright

import verify_p8_desktop_isolated as p8_iso

REPO_ROOT = p8_iso.REPO_ROOT
DEFAULT_EXE = REPO_ROOT / "test-results" / "bin" / "atelier-os-p10_2-iso.exe"
HOST_DB = p8_iso.HOST_DB
OUT_JSON = REPO_ROOT / "test-results" / "p10_2-desktop-verification.json"
SHOT_DIR = REPO_ROOT / "test-results" / "p10_2-desktop-screenshots"


def list_existing_atelier_pids() -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for proc in psutil.process_iter(["pid", "name", "exe", "create_time"]):
        try:
            name = (proc.info.get("name") or "").lower()
            if name == "atelier-os.exe":
                found.append(proc.info)
        except psutil.Error:
            pass
    return found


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

    active = list_existing_atelier_pids()
    if active:
        print(
            json.dumps(
                {
                    "status": "BLOCKED_SINGLE_INSTANCE",
                    "message": "Existing user-launched atelier-os.exe holds the single-instance lock. Close it before running isolated E2E.",
                    "existing_processes": active,
                },
                indent=2,
            ),
            file=sys.stderr,
        )
        return 2

    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    host_sha_before = p8_iso.sha256_file(HOST_DB) if HOST_DB.exists() else "missing"
    expected_home = os.path.normcase(os.path.abspath(os.environ.get("USERPROFILE", "")))

    report: dict[str, Any] = {
        "exe": str(exe_path),
        "exe_size_bytes": exe_path.stat().st_size,
        "host_db_sha256_before": host_sha_before,
        "expected_user_home": expected_home,
        "console_errors": [],
        "page_errors": [],
    }

    # 1. Fail-closed isolation guard (must return 78 even before single-instance lock)
    guard_env = os.environ.copy()
    guard_env.pop("ATELIEROS_DATA_DIR", None)
    guard_env["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
    guard_res = subprocess.run([str(exe_path)], cwd=str(REPO_ROOT), env=guard_env, timeout=15)
    assert guard_res.returncode == 78, f"Expected exit 78 for un-isolated launch, got {guard_res.returncode}"
    report["fail_closed_guard_exit_code"] = guard_res.returncode

    cdp_port = 9352
    proc: subprocess.Popen[bytes] | None = None

    with tempfile.TemporaryDirectory(prefix="atelier_p10_2_iso_", ignore_cleanup_errors=True) as tmp_str:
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
            deadline = time.time() + 30
            while time.time() < deadline:
                try:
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

                # A. Default Typography: JetBrains Mono + HUD relocation (FU-02/03) + Unified Attach Context (FU-04) + Immersive 3D (FU-05)
                body_font = page.evaluate("() => getComputedStyle(document.body).fontFamily")
                assert "JetBrains Mono" in body_font, f"Expected JetBrains Mono default body font, got: {body_font}"
                report["default_body_font"] = body_font
                assert page.locator('[data-testid="office-bottom-hud"]').count() == 0, "Redundant office-bottom-hud still present"
                standup_box = page.locator('[data-testid="topbar-standup-btn"]').bounding_box()
                office_box = page.locator('header button', has_text="Office").first.bounding_box()
                assert standup_box and office_box and standup_box["x"] < office_box["x"], f"Start Standup must be left of Office: {standup_box} vs {office_box}"
                assert page.locator('[data-testid="status-seat-count"]').is_visible(), "Seat count missing from System & Studio Status"
                assert page.locator('[data-testid="status-cognitive-engine"]').is_visible(), "Cognitive Engine status missing from System & Studio Status"
                page.locator('[data-testid="status-transcripts-toggle"]').click()
                page.wait_for_timeout(250)
                assert page.locator('[data-testid="status-transcripts-panel"]').is_visible(), "Transcripts panel failed to expand"
                page.locator('[data-testid="status-transcripts-toggle"]').click()
                assert page.locator('[data-testid="composer-attach-file-btn"]').count() == 0, "Duplicate Attach File button still present"
                assert page.locator('[data-testid="composer-attach-folder-btn"]').count() == 0, "Duplicate Attach Folder button still present"
                page.locator('[data-testid="composer-attach-context-btn"]').click()
                page.wait_for_timeout(200)
                assert page.locator('[data-testid="composer-attach-context-menu"]').is_visible(), "Attach Context menu did not open"
                page.keyboard.press("Escape")
                report["hud_and_composer_ok"] = True
                page.screenshot(path=str(SHOT_DIR / "01_office_3d_jetbrains.png"))

                # Immersive 3D Focus Mode (F enters, hides chrome, Esc exits)
                page.locator('body').click(position={"x": 640, "y": 360})
                page.keyboard.press("f")
                page.wait_for_timeout(350)
                is_imm = page.evaluate("() => document.querySelector('.workspace-full')?.classList.contains('immersive-3d-active') === true")
                assert is_imm, "Immersive 3D class not applied on F"
                assert not page.locator('[data-testid="office-command-composer"]').is_visible(), "Composer must hide in immersive 3D"
                page.screenshot(path=str(SHOT_DIR / "01b_immersive_3d_focus.png"))
                page.keyboard.press("Escape")
                page.wait_for_timeout(300)
                assert page.locator('[data-testid="office-command-composer"]').is_visible(), "Composer did not restore on Escape"
                report["immersive_3d_focus_ok"] = True

                # B. Usage Limits portal popover (click, visible bounds, refresh, Escape)
                page.locator('[data-testid="topbar-usage-btn"]').click()
                page.wait_for_timeout(350)
                usage_pop = page.locator('[data-testid="topbar-usage-popover"]')
                assert usage_pop.is_visible(), "Usage popover did not open"
                ubox = usage_pop.bounding_box()
                assert ubox and ubox["height"] > 100 and ubox["width"] > 200, f"Usage popover clipped: {ubox}"
                page.locator('[data-testid="usage-refresh-btn"]').click()
                page.wait_for_timeout(400)
                assert usage_pop.is_visible(), "Usage popover closed unexpectedly during refresh"
                page.screenshot(path=str(SHOT_DIR / "02_usage_popover_portal.png"))
                page.keyboard.press("Escape")
                page.wait_for_timeout(200)
                report["usage_popover_box"] = ubox

                # C. Active Sessions portal popover (click, visible bounds, open terminals)
                page.locator('[data-testid="topbar-sessions-btn"]').click()
                page.wait_for_timeout(300)
                sess_pop = page.locator('[data-testid="topbar-sessions-popover"]')
                assert sess_pop.is_visible(), "Active Sessions popover did not open"
                sbox = sess_pop.bounding_box()
                assert sbox and sbox["height"] > 80 and sbox["width"] > 200, f"Active Sessions popover clipped: {sbox}"
                page.screenshot(path=str(SHOT_DIR / "03_active_sessions_popover.png"))
                report["active_sessions_popover_box"] = sbox

                # D. Open Terminals & verify PerformanceGovernor suspension + %USERPROFILE% default + CMD/PowerShell typing
                page.locator('[data-testid="sessions-popover-open-terminals-btn"]').click()
                page.wait_for_timeout(800)
                state_term_0 = page.evaluate("() => window.__atelierPerfState()")
                assert state_term_0["governorMode"] == "workspace_foreground"
                page.wait_for_timeout(1500)
                state_term_1 = page.evaluate("() => window.__atelierPerfState()")
                delta_renders = state_term_1["engine3d"]["webglRenderCount"] - state_term_0["engine3d"]["webglRenderCount"]
                assert delta_renders == 0, f"Expected 0 WebGL renders in Terminal foreground, got {delta_renders}"
                report["terminal_webgl_delta_1_5s"] = delta_renders

                ws_val = page.locator('[data-testid="runtime-workspace-input"]').input_value()
                assert os.path.normcase(os.path.abspath(ws_val)) == expected_home, f"Expected cwd {expected_home}, got {ws_val}"
                report["terminal_default_cwd"] = ws_val

                # Launch CMD and type interactively including former redactor-swallowed chars
                page.locator('[data-testid="shell-profile-select"]').select_option("cmd")
                page.locator('[data-testid="launch-conpty-btn"]').click()
                page.wait_for_timeout(1200)
                term_box = page.locator('[data-testid="xterm-conpty-container"]')
                term_box.click()
                page.keyboard.type("echo sgxAB_ATELIER_OK", delay=30)
                page.keyboard.press("Enter")
                page.wait_for_timeout(800)
                term_text = term_box.inner_text()
                assert "sgxAB_ATELIER_OK" in term_text, f"CMD interactive echo missing: {term_text[:400]}"
                report["cmd_interactive_e2e_ok"] = True
                page.screenshot(path=str(SHOT_DIR / "04_terminal_cmd_interactive.png"))

                # Mode B truthful CLI TUI launcher catalogue check (full viewport, Shell hidden!)
                page.locator('[data-testid="tab-cli-tui-mode"]').click()
                page.wait_for_timeout(800)
                assert page.locator('[data-testid="cli-tui-launcher-grid"]').is_visible(), "Mode B CLI TUI launcher grid missing"
                assert not term_box.is_visible(), "Shell xterm viewport MUST be hidden when Mode B launcher is shown"
                page.screenshot(path=str(SHOT_DIR / "05b_terminal_cli_tui_launcher.png"))
                tui_cards = {}
                for cid in ["opencode", "claude_code", "agy", "codex", "qwen_code", "gemini_cli", "aider"]:
                    btn = page.locator(f'[data-testid="launch-cli-tui-{cid}"]')
                    tui_cards[cid] = {"visible": btn.is_visible(), "enabled": btn.is_enabled() if btn.is_visible() else False}
                report["cli_tui_launcher_cards"] = tui_cards

                # Launch real OpenCode TUI inside Mode B, verify launcher collapses & maximize expands viewport
                if tui_cards["opencode"]["enabled"]:
                    page.locator('[data-testid="launch-cli-tui-opencode"]').click()
                    page.wait_for_function(
                        """() => {
                          const el = document.querySelector('[data-testid="xterm-conpty-container"]');
                          if (!el) return false;
                          const txt = el.innerText || '';
                          return txt.includes('Ask anything') || txt.includes('1.19.6');
                        }""",
                        timeout=15000,
                    )
                    page.wait_for_timeout(400)
                    assert not page.locator('[data-testid="cli-tui-launcher-grid"]').is_visible(), "Launcher grid must collapse when Mode B TUI runs"
                    assert term_box.is_visible(), "Mode B OpenCode xterm viewport must be visible"
                    tbox_normal = term_box.bounding_box()
                    visible_hosts = page.evaluate("() => Array.from(document.querySelectorAll('[data-session-host]')).filter(el => getComputedStyle(el).display !== 'none').length")
                    assert visible_hosts == 1, f"Expected strictly 1 visible terminal host, got {visible_hosts}"
                    page.screenshot(path=str(SHOT_DIR / "05c_terminal_opencode_tui_full.png"))

                    # Maximize terminal (Ctrl+Shift+M / button) and verify viewport grows
                    page.locator('[data-testid="terminal-maximize-btn"]').click()
                    page.wait_for_timeout(500)
                    tbox_max = term_box.bounding_box()
                    assert tbox_normal and tbox_max and tbox_max["height"] > tbox_normal["height"] + 20, f"Maximize did not expand viewport: {tbox_normal} -> {tbox_max}"
                    page.screenshot(path=str(SHOT_DIR / "05d_terminal_maximized.png"))
                    report["terminal_maximize_ok"] = True
                    report["terminal_box_normal"] = tbox_normal
                    report["terminal_box_max"] = tbox_max
                    page.locator('[data-testid="terminal-maximize-btn"]').click()
                    page.wait_for_timeout(400)

                # Mode C ACP beginner empty state (ConPTY hidden, zero overlap)
                page.locator('[data-testid="tab-acp-mode"]').click()
                page.wait_for_timeout(600)
                assert page.locator('[data-testid="acp-empty-setup"]').is_visible(), "ACP empty setup missing"
                assert not term_box.is_visible(), "ConPTY viewport must be hidden in Mode C ACP"
                page.screenshot(path=str(SHOT_DIR / "05e_terminal_acp_empty.png"))
                report["acp_empty_state_ok"] = True

                # Switch back to Mode A Shell and verify preserved CMD buffer & single visible host
                page.locator('[data-testid="tab-conpty-mode"]').click()
                page.wait_for_timeout(600)
                assert term_box.is_visible(), "Mode A Shell viewport did not restore"
                visible_hosts_back = page.evaluate("() => Array.from(document.querySelectorAll('[data-session-host]')).filter(el => getComputedStyle(el).display !== 'none').length")
                assert visible_hosts_back == 1, f"Expected strictly 1 visible terminal host after switching back, got {visible_hosts_back}"
                restored_text = term_box.inner_text()
                assert "sgxAB_ATELIER_OK" in restored_text, f"Shell buffer was wiped on mode switch: {restored_text[:300]}"
                report["mode_switch_preserves_shell_buffer"] = True
                page.screenshot(path=str(SHOT_DIR / "05f_terminal_shell_restored.png"))

                # Operational Inspector check (6 canonical state dimensions, clears Syncing, shows live session)
                page.locator('button[data-home-nav-item="true"]', has_text="Inspectors").click()
                page.wait_for_function(
                    """() => {
                      const bar = document.querySelector('[data-testid="inspector-state-dimensions"]');
                      if (!bar) return false;
                      const txt = document.body.innerText || '';
                      return !txt.includes('Syncing…');
                    }""",
                    timeout=10000,
                )
                page.wait_for_timeout(300)
                assert page.locator('[data-testid="inspector-state-dimensions"]').is_visible(), "Inspector 6-dimension bar missing"
                insp_text = page.evaluate("() => document.body.innerText || ''")
                assert "Syncing…" not in insp_text, "Inspector stayed stuck in Syncing…"
                assert "No persisted sessions" not in insp_text, "Inspector failed to load active session"
                page.screenshot(path=str(SHOT_DIR / "07_operational_inspector.png"))
                report["inspector_state_dimensions_ok"] = True
                report["inspector_sync_cleared_ok"] = True

                # E. Integrations -> AI Tools renders real Antigravity & Codex SVG logos
                page.locator('button[data-home-nav-item="true"]', has_text="Integrations").click()
                page.wait_for_timeout(500)
                page.locator('[data-testid="integrations-tab-ai_tools"]').click()
                page.wait_for_timeout(800)
                report["antigravity_logo_count"] = page.locator('[data-testid="provider-logo-antigravity"]').count()
                report["codex_logo_count"] = page.locator('[data-testid="provider-logo-codex"]').count()
                page.screenshot(path=str(SHOT_DIR / "06_integrations_ai_tools_logos.png"))

                # F. Return to Office cleanly
                page.locator('[data-testid="workspace-back-home-btn"]').click()
                page.wait_for_timeout(600)
                assert page.evaluate("() => window.__atelierPerfState().governorMode") == "office_interactive"
                report["office_resumed_cleanly"] = True

                browser.close()
        finally:
            if proc is not None:
                terminate_tree(proc.pid)

    host_sha_after = p8_iso.sha256_file(HOST_DB) if HOST_DB.exists() else "missing"
    report["host_db_sha256_after"] = host_sha_after
    report["host_db_unchanged"] = host_sha_before == host_sha_after
    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
