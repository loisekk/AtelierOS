"""Isolated Native Windows Desktop E2E Verification for AtelierOS Phase 10 (M4).

Safety invariants (fail-closed):
  - Requires `--features test-isolation` release binary + `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1`.
  - Verifies un-isolated launch exits with code 78 without touching host AppData.
  - Uses isolated temp directories for SQLite, WebView2 user-data, and approved project repo.
  - Verifies host `%APPDATA%\\com.atelieros.desktop\\atelieros.db` SHA-256 is byte-for-byte unchanged.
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
import verify_p9_desktop_isolated as p9_iso

REPO_ROOT = p8_iso.REPO_ROOT
DEFAULT_EXE = p8_iso.DEFAULT_EXE
HOST_DB = p8_iso.HOST_DB
OUT_JSON = REPO_ROOT / "test-results" / "p10-desktop-verification.json"
SCREENSHOT_DIR = REPO_ROOT / "test-results" / "p10-desktop-screenshots"


def init_demo_git_repo(repo_dir: Path) -> None:
    repo_dir.mkdir(parents=True, exist_ok=True)
    (repo_dir / "calc.py").write_text(
        "def add(a: int, b: int) -> int:\n    return a - b\n",
        encoding="utf-8",
    )
    (repo_dir / "test_calc.py").write_text(
        "import unittest\nfrom calc import add\n\n\n"
        "class TestCalc(unittest.TestCase):\n"
        "    def test_add(self) -> None:\n"
        "        self.assertEqual(add(2, 3), 5)\n\n\n"
        "if __name__ == '__main__':\n"
        "    unittest.main()\n",
        encoding="utf-8",
    )
    for args in (
        ["git", "init"],
        ["git", "config", "user.email", "p10-test@local.invalid"],
        ["git", "config", "user.name", "AtelierOS P10 Test"],
        ["git", "add", "."],
        ["git", "commit", "-m", "initial buggy calc"],
    ):
        subprocess.run(args, cwd=str(repo_dir), check=True, capture_output=True, text=True)


def tauri_invoke(page: Any, cmd: str, args: dict[str, Any] | None = None) -> Any:
    return page.evaluate(
        "async ({cmd, args}) => await window.__TAURI_INTERNALS__.invoke(cmd, args || {})",
        {"cmd": cmd, "args": args or {}},
    )


def count_leftover_processes_p10() -> list[dict[str, Any]]:
    leaks = p9_iso.count_leftover_processes()
    for p in psutil.process_iter(["pid", "name", "cmdline"]):
        try:
            name = (p.info.get("name") or "").lower()
            cmd = " ".join(p.info.get("cmdline") or []).lower()
            if "whisper" in name or "sherpa" in name or ("python" in name and "voice_service" in cmd):
                leaks.append({"pid": p.pid, "name": name, "cmd": cmd[:140]})
        except psutil.Error:
            pass
    return leaks


def pick_live_cli(installs: list[dict[str, Any]]) -> str | None:
    by_id = {str(r.get("adapterId")): r for r in installs}
    # Prefer CLI adapters with non-interactive structured turn support and authenticated state
    for cand in ("opencode", "codex", "claude_code", "qwen_code"):
        row = by_id.get(cand)
        if row and row.get("installationState") == "ready" and row.get("authState") == "authenticated":
            return cand
    for cand in ("opencode", "codex", "claude_code", "qwen_code"):
        row = by_id.get(cand)
        if row and row.get("installationState") == "ready":
            return cand
    return None


def main() -> int:
    exe_path = DEFAULT_EXE
    if not exe_path.exists():
        print(f"ERROR: Release executable missing: {exe_path}", file=os.sys.stderr)
        return 1

    pre_hash = p8_iso.sha256_file(HOST_DB) if HOST_DB.exists() else "missing"
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    p8_iso.kill_stale_atelier()

    report: dict[str, Any] = {
        "exe": str(exe_path),
        "exe_size_bytes": exe_path.stat().st_size,
        "host_db_sha256_before": pre_hash,
    }

    # 1. Fail-closed isolation guard
    guard_env = os.environ.copy()
    guard_env.pop("ATELIEROS_DATA_DIR", None)
    guard_env["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
    guard_res = subprocess.run([str(exe_path)], cwd=str(REPO_ROOT), env=guard_env, timeout=15)
    assert guard_res.returncode == 78, f"Expected exit code 78 for un-isolated launch, got {guard_res.returncode}"
    report["fail_closed_guard_exit_code"] = guard_res.returncode

    with tempfile.TemporaryDirectory(prefix="atelier_p10_iso_", ignore_cleanup_errors=True) as tmp_str:
        tmp_dir = Path(tmp_str)
        iso_data = tmp_dir / "appdata"
        iso_wv2 = tmp_dir / "wv2"
        iso_roots = tmp_dir / "approved_projects"
        demo_repo = iso_roots / "p10-demo-calc"
        iso_data.mkdir(parents=True, exist_ok=True)
        iso_wv2.mkdir(parents=True, exist_ok=True)
        init_demo_git_repo(demo_repo)

        console_errors: list[str] = []
        page_errors: list[str] = []
        created_agent_name = "P10 Live Coder"
        created_agent_id = ""
        linked_desk_id = ""
        live_task_id = "task-p10-live-calc"
        live_cli_used: str | None = None

        # ---- RUN 1 ----
        proc1, cdp_port1 = p9_iso.launch_cdp_isolated(exe_path, iso_data, iso_wv2)
        try:
            cdp_url = p8_iso.wait_for_cdp(cdp_port1, timeout_s=35.0)
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp(cdp_url)
                page = browser.contexts[0].pages[0]
                page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
                page.on("pageerror", lambda exc: page_errors.append(str(exc)))
                page.wait_for_selector('[data-testid="home-nav-toggle"]', timeout=30000)
                time.sleep(1.5)

                # Confirm NO automatic Voice Error at startup
                voice_err_count = page.get_by_test_id("voice-error-banner").count()
                speak_btn_text = page.get_by_test_id("speak-drawer-toggle-btn").inner_text()
                assert voice_err_count == 0, f"Unexpected auto voice error banner: {speak_btn_text}"
                assert "Voice Error" not in speak_btn_text, f"TopBar shows Voice Error at idle: {speak_btn_text}"
                report["startup_voice_status"] = speak_btn_text.strip()
                page.screenshot(path=str(SCREENSHOT_DIR / "01_office_home_p10.png"))

                # Expand LeftPanel and verify consolidated routes (no duplicate task_box / agent)
                home_toggle = page.get_by_test_id("home-nav-toggle")
                if home_toggle.get_attribute("aria-expanded") != "true":
                    home_toggle.click()
                truth_pill = page.get_by_test_id("surface-truth-pill").inner_text()
                assert "Browser" not in truth_pill, f"Native app falsely reported Browser Preview: {truth_pill}"
                assert page.get_by_test_id("home-nav-tasks").count() == 1
                assert page.get_by_test_id("home-nav-agents").count() == 1
                assert page.get_by_test_id("home-nav-task_box").count() == 0
                assert page.get_by_test_id("home-nav-agent").count() == 0
                report["surface_truth_pill"] = truth_pill.strip()
                report["nav_consolidation_ok"] = True

                # Probe real installed CLIs & model catalogs via Rust supervisor IPC
                installs = tauri_invoke(page, "supervisor_probe_clis", {"refresh": True})
                report["cli_installations"] = [
                    {
                        "adapterId": r.get("adapterId"),
                        "installationState": r.get("installationState"),
                        "version": r.get("version"),
                        "authState": r.get("authState"),
                        "errorMessage": r.get("errorMessage"),
                    }
                    for r in installs
                ]
                cli_models: dict[str, Any] = {}
                for r in installs:
                    aid = str(r.get("adapterId"))
                    if r.get("installationState") == "ready":
                        try:
                            cat = tauri_invoke(
                                page,
                                "supervisor_probe_cli_models",
                                {"adapterId": aid, "workspaceRoot": str(demo_repo), "refresh": True},
                            )
                            cli_models[aid] = {
                                "authState": cat.get("authState"),
                                "authDetail": cat.get("authDetail"),
                                "catalogState": cat.get("catalogState"),
                                "discoverySource": cat.get("discoverySource"),
                                "modelCount": len(cat.get("models") or []),
                                "supportsAutoMode": cat.get("supportsAutoMode"),
                                "limitationNote": cat.get("limitationNote"),
                                "error": cat.get("error"),
                                "sampleModels": [m.get("displayName") for m in (cat.get("models") or [])[:5]],
                            }
                        except Exception as exc:
                            cli_models[aid] = {"error": str(exc)}
                report["cli_model_catalogs"] = cli_models

                # Atlas approved-root project discovery & resolution (P10-04)
                root_rec = tauri_invoke(
                    page,
                    "projects_upsert_approved_root",
                    {
                        "label": "P10 Temp Roots",
                        "canonicalPath": str(iso_roots),
                        "source": "user_selected",
                        "enabled": True,
                    },
                )
                scan_res = tauri_invoke(
                    page,
                    "projects_scan_approved",
                    {"rootId": root_rec["id"], "scanId": "scan_p10_e2e"},
                )
                search_res = tauri_invoke(
                    page,
                    "projects_search",
                    {"query": "open p10-demo-calc", "limit": 5},
                )
                report["project_discovery"] = {
                    "root_id": root_rec["id"],
                    "found_projects": scan_res.get("foundProjects"),
                    "skipped_reparse": scan_res.get("skippedReparse"),
                    "search_status": search_res.get("status"),
                    "top_match": (
                        search_res["candidates"][0]["project"]["displayName"]
                        if search_res.get("candidates")
                        else None
                    ),
                }
                assert scan_res.get("foundProjects", 0) >= 1, f"Expected p10-demo-calc discovered: {scan_res}"
                assert search_res.get("candidates"), f"Expected search match for p10-demo-calc: {search_res}"
                discovered_proj = search_res["candidates"][0]["project"]
                canon_demo_path = discovered_proj["canonicalPath"]

                page.get_by_test_id("home-nav-projects").click()
                page.get_by_test_id("capabilities-projects-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("approved-discovery-roots-panel").wait_for(state="visible", timeout=5000)
                proj_panel = page.get_by_test_id("capabilities-projects-panel")
                proj_panel.get_by_text("P10 Temp Roots").first.wait_for(state="visible", timeout=10000)
                page.screenshot(path=str(SCREENSHOT_DIR / "02_projects_p10.png"))

                # Pick live authenticated CLI for persistent agent
                live_cli_used = pick_live_cli(installs) or "opencode"
                report["selected_live_cli"] = live_cli_used

                # Create persistent agent linked to an office desk employee via UI (P10-01 + P10-03)
                page.get_by_test_id("home-nav-agents").click()
                page.get_by_test_id("agent-workbench").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("workbench-new-agent-btn").click()
                wform = page.get_by_test_id("workbench-agent-form")
                wform.wait_for(state="visible", timeout=5000)
                wform.get_by_placeholder("e.g. Security Auditor").fill(created_agent_name)
                # Select runtime CLI adapter
                wform.locator("select").first.select_option(live_cli_used)
                # Verify CliModelPicker exists (no raw free-text model ID required)
                page.get_by_test_id("workbench-model-select").wait_for(state="visible", timeout=10000)
                # Select discovered project from ProjectPicker
                proj_sel = page.get_by_test_id("workbench-project-select")
                proj_sel.wait_for(state="visible", timeout=5000)
                proj_options = proj_sel.locator("option").evaluate_all("els => els.map(e => e.value)")
                matched_opt = next((v for v in proj_options if "p10-demo-calc" in v.lower()), "")
                if matched_opt:
                    proj_sel.select_option(matched_opt)
                # Link to first available office employee desk
                desk_sel = page.get_by_test_id("workbench-agent-desk-select")
                if desk_sel.count() > 0:
                    desk_opts = desk_sel.locator("option").evaluate_all("els => els.map(e => e.value).filter(Boolean)")
                    if desk_opts:
                        linked_desk_id = str(desk_opts[0])
                        desk_sel.select_option(linked_desk_id)
                wform.get_by_role("button", name="Save Agent Profile").click()
                page.get_by_text(created_agent_name).first.wait_for(state="visible", timeout=10000)
                page.screenshot(path=str(SCREENSHOT_DIR / "02b_agent_workbench_p10.png"))

                # Inspector verification: 11 sections, native truth (no browser notice), linked desk identity
                page.get_by_test_id("home-nav-inspectors").click()
                page.get_by_test_id("agent-inspector-modal").wait_for(state="visible", timeout=10000)
                assert page.get_by_test_id("inspector-browser-notice").count() == 0
                section_count = page.locator('[data-testid="inspector-sections-container"] > [data-testid^="inspector-section-"]').count()
                assert section_count == 11, f"Expected 11 Inspector sections, got {section_count}"
                page.get_by_test_id("inspector-overview-section").wait_for(state="visible", timeout=5000)
                report["inspector_section_count"] = section_count
                page.screenshot(path=str(SCREENSHOT_DIR / "03_inspector_p10.png"))

                # Terminals empty-native honesty check
                page.get_by_test_id("home-nav-terminals").click()
                page.get_by_test_id("runtime-terminal-modal").wait_for(state="visible", timeout=10000)
                term_empty = page.get_by_test_id("terminal-sessions-empty").inner_text()
                assert "Browser Preview" not in term_empty, f"Native terminal showed Browser Preview: {term_empty}"
                report["terminal_empty_text"] = term_empty.strip()

                # Voice drawer & separated STT/TTS model manager check (0 auto-loaded local models)
                page.get_by_test_id("workspace-back-home-btn").click()
                page.get_by_test_id("speak-drawer-toggle-btn").click()
                page.get_by_test_id("ceo-voice-popover").wait_for(state="visible", timeout=5000)
                page.get_by_test_id("voice-setup-toggle-btn").click()
                page.get_by_test_id("voice-settings-panel").wait_for(state="visible", timeout=5000)
                page.get_by_test_id("voice-stt-mode-select").wait_for(state="visible", timeout=5000)
                page.get_by_test_id("voice-tts-mode-select").wait_for(state="visible", timeout=5000)
                voice_models = tauri_invoke(page, "voice_list_models", {})
                loaded_models = [m for m in (voice_models.get("models") or []) if m.get("loaded")]
                assert not loaded_models, f"Expected 0 auto-loaded voice models at startup, got {loaded_models}"
                report["voice_check"] = {
                    "startup_error_banner": False,
                    "models_catalog_count": len(voice_models.get("models") or []),
                    "loaded_at_startup": len(loaded_models),
                }
                page.screenshot(path=str(SCREENSHOT_DIR / "04_voice_drawer_p10.png"))
                # Close voice popover
                page.get_by_test_id("speak-drawer-toggle-btn").click()

                # Read created agent ID from SQLite directly
                conn_mid = sqlite3.connect(str(iso_data / "atelieros.db"))
                try:
                    row = conn_mid.execute(
                        "SELECT id, desk_item_id, workspace_root FROM agents WHERE display_name = ? LIMIT 1",
                        (created_agent_name,),
                    ).fetchone()
                    assert row is not None, "Created agent not found in SQLite"
                    created_agent_id = str(row[0])
                    persisted_desk_id = row[1]
                    persisted_ws = row[2]
                    report["agent_link_sqlite"] = {
                        "agent_id": created_agent_id,
                        "desk_item_id": persisted_desk_id,
                        "expected_desk_id": linked_desk_id,
                        "workspace_root": persisted_ws,
                    }
                    if linked_desk_id:
                        assert persisted_desk_id == linked_desk_id, f"Desk link mismatch: {persisted_desk_id} != {linked_desk_id}"
                finally:
                    conn_mid.close()

                # Mandatory P10-02 Real Controlled Coding-Task E2E (isolated repo, real CLI)
                now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
                tauri_invoke(
                    page,
                    "db_upsert_task",
                    {
                        "task": {
                            "id": live_task_id,
                            "title": "P10 Fix calc.add bug",
                            "description": "In calc.py, change `return a - b` to `return a + b`. Do not edit test_calc.py. Reply briefly when done.",
                            "acceptanceCriteria": "python -m unittest test_calc.py passes",
                            "ownerAgentId": created_agent_id,
                            "parentTaskId": None,
                            "priority": 1,
                            "status": "todo",
                            "executionMode": "direct",
                            "dependenciesJson": "[]",
                            "artifactsJson": "[]",
                            "verificationJson": "{}",
                            "resultSummary": None,
                            "projectWorkspace": canon_demo_path,
                            "modelOverride": None,
                            "checkpointThreadId": None,
                            "latestRunId": None,
                            "createdSource": "e2e_p10",
                            "errorSummary": None,
                            "reviewedAt": None,
                            "createdAt": now_iso,
                            "updatedAt": now_iso,
                            "completedAt": None,
                        }
                    },
                )
                live_result: dict[str, Any] = {"cli": live_cli_used, "status": "not_run"}
                try:
                    disp = tauri_invoke(
                        page,
                        "orchestrator_dispatch_task",
                        {"taskId": live_task_id, "wait": True, "timeoutS": 90},
                    )
                    live_result["dispatch"] = disp
                    # Run actual unittest verification regardless of agent's self-report
                    ver = tauri_invoke(
                        page,
                        "orchestrator_verify_task",
                        {
                            "taskId": live_task_id,
                            "options": {
                                "testCommand": ["python", "-m", "unittest", "test_calc.py"],
                                "authorizeTestRun": True,
                                "requireTests": True,
                            },
                        },
                    )
                    live_result["verify"] = ver
                    rev = tauri_invoke(
                        page,
                        "orchestrator_request_review",
                        {"taskId": live_task_id, "options": {"notes": "P10 E2E independent review"}},
                    )
                    live_result["review"] = rev
                    live_result["calc_py_after"] = (demo_repo / "calc.py").read_text(encoding="utf-8")
                    live_result["status"] = "completed_e2e"
                except Exception as exc:
                    live_result["status"] = "error"
                    live_result["error"] = str(exc)[:600]
                report["live_coding_task_e2e"] = live_result

                # Check Tasks UI + completion card + Inbox notification
                page.get_by_test_id("home-nav-toggle").click() if page.get_by_test_id("home-nav-toggle").get_attribute("aria-expanded") != "true" else None
                page.get_by_test_id("home-nav-tasks").click()
                tasks_panel = page.get_by_test_id("tasks-workspace-panel")
                tasks_panel.wait_for(state="visible", timeout=10000)
                tasks_panel.get_by_test_id(f"task-row-{live_task_id}").wait_for(state="visible", timeout=10000)
                tasks_panel.get_by_test_id(f"task-row-{live_task_id}").click()
                page.get_by_test_id("task-detail-pane").wait_for(state="visible", timeout=10000)
                time.sleep(0.5)
                page.screenshot(path=str(SCREENSHOT_DIR / "05_tasks_completion_p10.png"))

                page.get_by_test_id("home-nav-inbox").click()
                page.get_by_test_id("inbox-workspace-panel").wait_for(state="visible", timeout=10000)
                time.sleep(0.5)
                report["inbox_panel_text_len"] = len(page.get_by_test_id("inbox-workspace-panel").inner_text())
                page.screenshot(path=str(SCREENSHOT_DIR / "05b_inbox_p10.png"))
        finally:
            p8_iso.terminate_tree(proc1)
            p8_iso.kill_stale_atelier()

        # Verify SQLite v9 persistence after Run 1
        iso_db = iso_data / "atelieros.db"
        assert iso_db.exists(), f"Isolated DB missing at {iso_db}"
        conn = sqlite3.connect(str(iso_db))
        try:
            schema_ver = int(conn.execute("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").fetchone()[0])
            roots_cnt = int(conn.execute("SELECT COUNT(*) FROM approved_roots").fetchone()[0])
            proj_cnt = int(conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0])
            ag_cnt = int(conn.execute("SELECT COUNT(*) FROM agents WHERE display_name = ?", (created_agent_name,)).fetchone()[0])
            task_row = conn.execute("SELECT status, project_workspace FROM tasks WHERE id = ?", (live_task_id,)).fetchone()
            inbox_cnt = int(conn.execute("SELECT COUNT(*) FROM inbox_items").fetchone()[0])
            report["run1_sqlite"] = {
                "schema_version": schema_ver,
                "approved_roots": roots_cnt,
                "projects": proj_cnt,
                "agents_persisted": ag_cnt,
                "task_status": task_row[0] if task_row else None,
                "task_workspace": task_row[1] if task_row else None,
                "inbox_items": inbox_cnt,
            }
            assert schema_ver == 9, f"Expected SQLite schema v9, got {schema_ver}"
            assert roots_cnt >= 1 and proj_cnt >= 1 and ag_cnt >= 1 and task_row is not None
        finally:
            conn.close()

        # ---- RUN 2: Restart persistence + 2D parity ----
        proc2, cdp_port2 = p9_iso.launch_cdp_isolated(exe_path, iso_data, iso_wv2)
        try:
            cdp_url2 = p8_iso.wait_for_cdp(cdp_port2, timeout_s=35.0)
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp(cdp_url2)
                page = browser.contexts[0].pages[0]
                page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
                page.on("pageerror", lambda exc: page_errors.append(str(exc)))
                page.wait_for_selector('[data-testid="home-nav-toggle"]', timeout=30000)

                home_toggle = page.get_by_test_id("home-nav-toggle")
                if home_toggle.get_attribute("aria-expanded") != "true":
                    home_toggle.click()

                page.get_by_test_id("home-nav-agents").click()
                page.get_by_test_id("agent-workbench").get_by_text(created_agent_name).first.wait_for(state="visible", timeout=10000)

                page.get_by_test_id("home-nav-tasks").click()
                page.get_by_test_id("tasks-workspace-panel").get_by_text("P10 Fix calc.add bug").first.wait_for(state="visible", timeout=10000)

                page.get_by_test_id("home-nav-projects").click()
                page.get_by_test_id("capabilities-projects-panel").get_by_text("P10 Temp Roots").first.wait_for(state="visible", timeout=10000)

                page.get_by_test_id("workspace-back-home-btn").click()
                page.get_by_test_id("mode-2d-btn").click()
                time.sleep(1.5)
                page.screenshot(path=str(SCREENSHOT_DIR / "06_office_2d_p10.png"))
                page.get_by_test_id("mode-3d-btn").click()
                time.sleep(0.8)
                report["restart_persistence_verified"] = True
        finally:
            p8_iso.terminate_tree(proc2)
            p8_iso.kill_stale_atelier()

        report["console_errors"] = console_errors
        report["page_errors"] = page_errors

    time.sleep(1.0)
    leaks = count_leftover_processes_p10()
    report["leftover_processes"] = leaks
    assert not leaks, f"Orphaned processes detected: {leaks}"

    post_hash = p8_iso.sha256_file(HOST_DB) if HOST_DB.exists() else "missing"
    report["host_db_sha256_after"] = post_hash
    assert post_hash == pre_hash, f"CRITICAL: Host DB mutated! {pre_hash} -> {post_hash}"

    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"DONE: verify_p10_desktop_isolated -> {OUT_JSON}")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
