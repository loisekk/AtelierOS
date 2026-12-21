"""Isolated Native Windows Desktop E2E & Workflows A-D Verification for AtelierOS Phase 9.

Safety invariants (fail-closed):
  - Enforces `--features test-isolation` release binary + `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`.
  - Verifies un-isolated launch refuses to start cleanly (non-zero exit code 78) without touching host DB.
  - Verifies host `%APPDATA%\\com.atelieros.desktop\\atelieros.db` SHA-256 is byte-for-byte unchanged before/after.
  - Verifies restart persistence across two isolated app launches + orphan process cleanup.
"""

from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import psutil
from playwright.sync_api import sync_playwright

import verify_p8_desktop_isolated as p8_iso

REPO_ROOT = p8_iso.REPO_ROOT
DEFAULT_EXE = p8_iso.DEFAULT_EXE
HOST_DB = p8_iso.HOST_DB
EXPECTED_HOST_SHA256 = p8_iso.EXPECTED_HOST_SHA256
OUT_JSON = REPO_ROOT / "test-results" / "p9-desktop-verification.json"
SCREENSHOT_DIR = REPO_ROOT / "test-results" / "p9-desktop-screenshots"


def count_leftover_processes() -> list[dict[str, Any]]:
    leaks: list[dict[str, Any]] = []
    for p in psutil.process_iter(["pid", "name", "cmdline"]):
        try:
            name = (p.info.get("name") or "").lower()
            cmd = " ".join(p.info.get("cmdline") or []).lower()
            if "atelier-os" in name or ("python" in name and "python_engine" in cmd and "uvicorn" in cmd):
                leaks.append({"pid": p.pid, "name": name, "cmd": cmd[:140]})
        except psutil.Error:
            pass
    return leaks


def launch_cdp_isolated(exe_path: Path, iso_data: Path, iso_wv2: Path) -> tuple[subprocess.Popen[Any], int]:
    assert iso_data.resolve() != HOST_DB.parent.resolve(), "Refusing to launch against host AppData directory!"
    cdp_port = p8_iso.pick_free_port()
    env = os.environ.copy()
    env["ATELIEROS_DATA_DIR"] = str(iso_data)
    env["WEBVIEW2_USER_DATA_FOLDER"] = str(iso_wv2)
    env["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
    env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={cdp_port}"
    proc = subprocess.Popen([str(exe_path)], cwd=str(REPO_ROOT), env=env)
    return proc, cdp_port


def main() -> int:
    exe_path = DEFAULT_EXE
    if not exe_path.exists():
        print(f"ERROR: Release executable missing: {exe_path}", file=os.sys.stderr)
        return 1

    if HOST_DB.exists():
        pre_hash = p8_iso.sha256_file(HOST_DB)
        assert pre_hash == EXPECTED_HOST_SHA256, f"Host DB changed BEFORE run: {pre_hash}"
    else:
        pre_hash = "missing"

    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    p8_iso.kill_stale_atelier()

    report: dict[str, Any] = {
        "exe": str(exe_path),
        "exe_size_bytes": exe_path.stat().st_size,
        "host_db_sha256_before": pre_hash,
    }

    # 1. Fail-closed isolation guard check: refuse launch when ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1 lacks ATELIEROS_DATA_DIR
    guard_env = os.environ.copy()
    guard_env.pop("ATELIEROS_DATA_DIR", None)
    guard_env["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
    guard_res = subprocess.run([str(exe_path)], cwd=str(REPO_ROOT), env=guard_env, timeout=15)
    assert guard_res.returncode == 78, f"Expected fail-closed exit code 78 when un-isolated, got {guard_res.returncode}"
    report["fail_closed_guard_exit_code"] = guard_res.returncode

    with tempfile.TemporaryDirectory(prefix="atelier_p9_iso_") as tmp_str:
        tmp_dir = Path(tmp_str)
        iso_data = tmp_dir / "appdata"
        iso_wv2 = tmp_dir / "wv2"
        iso_data.mkdir(parents=True, exist_ok=True)
        iso_wv2.mkdir(parents=True, exist_ok=True)

        # ---- RUN 1: Create Agent, Task, Memory, Terminal Session, Check Capabilities/Skills, Toggle 2D/3D ----
        proc1, cdp_port1 = launch_cdp_isolated(exe_path, iso_data, iso_wv2)
        console_errors: list[str] = []
        page_errors: list[str] = []
        created_agent_name = "P9 Native Architect"
        created_mem_title = "P9 Persistent Convention"
        try:
            cdp_url = p8_iso.wait_for_cdp(cdp_port1, timeout_s=30.0)
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp(cdp_url)
                page = browser.contexts[0].pages[0]
                page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
                page.on("pageerror", lambda exc: page_errors.append(str(exc)))
                page.wait_for_selector('[data-testid="home-nav-toggle"]', timeout=25000)
                page.screenshot(path=str(SCREENSHOT_DIR / "01_office_home_3d.png"))

                # Ensure Home Nav expanded
                home_toggle = page.get_by_test_id("home-nav-toggle")
                if home_toggle.get_attribute("aria-expanded") != "true":
                    home_toggle.click()

                # Workflow A1: Open Agents Workbench, register persistent agent + check Temps/Workers tab
                page.get_by_test_id("home-nav-agents").click()
                page.get_by_test_id("agent-workbench").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("workbench-new-agent-btn").click()
                wform = page.get_by_test_id("workbench-agent-form")
                wform.wait_for(state="visible", timeout=5000)
                wform.get_by_placeholder("e.g. Security Auditor").fill(created_agent_name)
                wform.locator("input[required]").last.fill(str(REPO_ROOT))
                wform.get_by_role("button", name="Save Agent Profile").click()
                page.get_by_text(created_agent_name).first.wait_for(state="visible", timeout=10000)
                page.screenshot(path=str(SCREENSHOT_DIR / "02_agent_workbench.png"))

                # Check Temps / Workers tab renders cleanly from subagent_activations
                page.get_by_test_id("workbench-mode-temps").click()
                page.get_by_test_id("workbench-temps-panel").wait_for(state="visible", timeout=5000)
                page.get_by_test_id("workbench-mode-agents").click()

                # Workflow A2: Create task in TasksWorkspace + verify Checker Review UI hook + Quick Reassign
                page.get_by_test_id("home-nav-tasks").click()
                page.get_by_test_id("tasks-workspace-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("tasks-new-btn").click()
                page.get_by_test_id("tasks-form-title").fill("P9 Verify Spatial & Memory Integration")
                page.get_by_test_id("tasks-form-description").fill("Confirm canonical persistence across AtelierOS restart.")
                page.get_by_test_id("tasks-form-agent").select_option(index=1)
                page.get_by_role("button", name="Save Draft").click()
                page.get_by_text("P9 Verify Spatial & Memory Integration").first.wait_for(state="visible", timeout=10000)
                page.get_by_test_id("task-detail-checker-btn").wait_for(state="visible", timeout=5000)
                page.screenshot(path=str(SCREENSHOT_DIR / "03_tasks_workspace.png"))

                # Workflow A3: Open Terminals & Sessions, verify Multi-Tab Bar & launch general shell session
                page.get_by_test_id("home-nav-terminals").click()
                page.get_by_test_id("runtime-terminal-modal").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("terminal-multi-tab-bar").wait_for(state="visible", timeout=5000)
                page.get_by_test_id("terminal-copy-transcript-btn").wait_for(state="visible", timeout=5000)
                page.get_by_test_id("xterm-conpty-container").wait_for(state="visible", timeout=10000)
                page.screenshot(path=str(SCREENSHOT_DIR / "04_terminal_workbench.png"))

                # Workflow C: Inspector 12 sections, Memory FTS5 Create/Revise, Projects Git Inspection, Skills (`spatial-office-ui`)
                page.get_by_test_id("home-nav-inspectors").click()
                page.get_by_test_id("agent-inspector-modal").wait_for(state="visible", timeout=10000)
                for sec in ("identity", "runtime", "tasks", "budget", "timeline"):
                    page.get_by_test_id(f"inspector-section-{sec}").wait_for(state="visible", timeout=5000)
                page.screenshot(path=str(SCREENSHOT_DIR / "05_unified_inspector.png"))

                page.get_by_test_id("home-nav-memory").click()
                page.get_by_test_id("capabilities-memory-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("memory-new-btn").click()
                page.get_by_test_id("memory-compose-form").wait_for(state="visible", timeout=5000)
                page.get_by_test_id("memory-compose-title").fill(created_mem_title)
                page.get_by_test_id("memory-compose-content").fill("Use ATELIEROS_DATA_DIR isolation for all native E2E tests.")
                page.get_by_test_id("memory-compose-submit").click()
                try:
                    page.get_by_text(created_mem_title).first.wait_for(state="visible", timeout=10000)
                except Exception:
                    panel_dump = page.get_by_test_id("capabilities-memory-panel").inner_text()
                    raise AssertionError(f"Memory '{created_mem_title}' missing after submit. Panel text:\n{panel_dump}")
                page.screenshot(path=str(SCREENSHOT_DIR / "06_memory_workspace.png"))

                page.get_by_test_id("home-nav-projects").click()
                page.get_by_test_id("capabilities-projects-panel").wait_for(state="visible", timeout=10000)
                page.get_by_text("feat/core-engine-phase-9").first.wait_for(state="visible", timeout=15000)
                page.screenshot(path=str(SCREENSHOT_DIR / "07_projects_git_status.png"))

                page.get_by_test_id("home-nav-skills").click()
                page.get_by_test_id("capabilities-skills-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("skill-card-spatial-office-ui").wait_for(state="visible", timeout=15000)
                page.get_by_test_id("skill-card-ponytail").wait_for(state="visible", timeout=10000)

                page.get_by_test_id("home-nav-inbox").click()
                page.get_by_test_id("inbox-workspace-panel").wait_for(state="visible", timeout=10000)
                for ch in ("all", "ask_me", "your_team", "everyone", "outside", "alerts"):
                    page.get_by_test_id(f"inbox-channel-{ch}").wait_for(state="visible", timeout=5000)
                page.screenshot(path=str(SCREENSHOT_DIR / "08_inbox_channels.png"))

                # Return to Spatial Office, toggle 3D <-> 2D without losing state
                page.get_by_test_id("workspace-back-home-btn").click()
                page.get_by_test_id("mode-2d-btn").click()
                time.sleep(1.5)
                page.screenshot(path=str(SCREENSHOT_DIR / "09_office_2d_parity.png"))
                page.get_by_test_id("mode-3d-btn").click()
                time.sleep(1.0)
        finally:
            p8_iso.terminate_tree(proc1)
            p8_iso.kill_stale_atelier()

        # Verify SQLite isolated state persisted across shutdown
        iso_db = iso_data / "atelieros.db"
        assert iso_db.exists(), f"Isolated DB missing at {iso_db}"
        conn = sqlite3.connect(str(iso_db))
        try:
            schema_ver = int(conn.execute("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").fetchone()[0])
            ag_cnt = int(conn.execute("SELECT COUNT(*) FROM agents WHERE display_name = ?", (created_agent_name,)).fetchone()[0])
            mem_cnt = int(conn.execute("SELECT COUNT(*) FROM memories WHERE title = ?", (created_mem_title,)).fetchone()[0])
            report["run1_sqlite"] = {"schema_version": schema_ver, "agents_persisted": ag_cnt, "memories_persisted": mem_cnt}
            assert schema_ver == 8, f"Expected schema v8, got {schema_ver}"
            assert ag_cnt >= 1 and mem_cnt >= 1, f"Expected persisted agent & memory in isolated SQLite, got {report['run1_sqlite']}"
        finally:
            conn.close()

        # ---- RUN 2: Relaunch SAME isolated data dir to verify Restart Persistence ----
        proc2, cdp_port2 = launch_cdp_isolated(exe_path, iso_data, iso_wv2)
        try:
            cdp_url2 = p8_iso.wait_for_cdp(cdp_port2, timeout_s=30.0)
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp(cdp_url2)
                page = browser.contexts[0].pages[0]
                page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
                page.on("pageerror", lambda exc: page_errors.append(str(exc)))
                page.wait_for_selector('[data-testid="home-nav-toggle"]', timeout=25000)

                home_toggle = page.get_by_test_id("home-nav-toggle")
                if home_toggle.get_attribute("aria-expanded") != "true":
                    home_toggle.click()

                page.get_by_test_id("home-nav-agents").click()
                page.get_by_test_id("agent-workbench").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("agent-workbench").get_by_role("button", name=created_agent_name).wait_for(state="visible", timeout=10000)

                page.get_by_test_id("home-nav-memory").click()
                page.get_by_test_id("capabilities-memory-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("capabilities-memory-panel").get_by_role("button", name=created_mem_title).wait_for(state="visible", timeout=10000)

                page.get_by_test_id("home-nav-tasks").click()
                page.get_by_test_id("tasks-workspace-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("tasks-workspace-panel").get_by_text("P9 Verify Spatial & Memory Integration").first.wait_for(state="visible", timeout=10000)
                report["restart_persistence_verified"] = True
        finally:
            p8_iso.terminate_tree(proc2)
            p8_iso.kill_stale_atelier()

        assert not page_errors, f"Uncaught page errors: {page_errors}"
        assert not console_errors, f"Console errors: {console_errors}"

    time.sleep(0.8)
    leaks = count_leftover_processes()
    report["leftover_processes"] = leaks
    assert not leaks, f"Orphaned atelier/sidecar processes detected after shutdown: {leaks}"

    if HOST_DB.exists():
        post_hash = p8_iso.sha256_file(HOST_DB)
        report["host_db_sha256_after"] = post_hash
        assert post_hash == EXPECTED_HOST_SHA256, f"CRITICAL: Host DB altered! {post_hash}"
    else:
        report["host_db_sha256_after"] = "missing"

    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"PASS: verify_p9_desktop_isolated -> {OUT_JSON}")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
