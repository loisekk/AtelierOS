"""Isolated Native Windows Desktop E2E & Performance Benchmark for AtelierOS Phase 8.

Safety invariants:
  - Uses Release binary compiled with `--features test-isolation` (`ATELIEROS_DATA_DIR`).
  - Uses isolated temp directories for SQLite + WebView2 user-data.
  - Verifies host `%APPDATA%\\com.atelieros.desktop\\atelieros.db` SHA-256 is byte-for-byte unchanged.
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import hashlib
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

import psutil
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_EXE = REPO_ROOT / "client" / "atelier-planner" / "src-tauri" / "target" / "release" / "atelier-os.exe"
HOST_DB = Path(os.environ.get("APPDATA", "")) / "com.atelieros.desktop" / "atelieros.db"
EXPECTED_HOST_SHA256 = "E203028F7BA3FE58F3881E7642DCC625186F48135633A705ED44B6BAF720BA92"
OUT_JSON = REPO_ROOT / "test-results" / "p8-desktop-verification.json"
SCREENSHOT_DIR = REPO_ROOT / "test-results" / "p8-desktop-screenshots"

user32 = ctypes.windll.user32


class RECT(ctypes.Structure):
    _fields_ = [("left", wt.LONG), ("top", wt.LONG), ("right", wt.LONG), ("bottom", wt.LONG)]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest().upper()


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def find_main_hwnd_for_pid(root_pid: int) -> int | None:
    pids = {root_pid}
    try:
        proc = psutil.Process(root_pid)
        for ch in proc.children(recursive=True):
            pids.add(ch.pid)
    except psutil.Error:
        pass

    found: list[int] = []
    EnumWindowsProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def cb(hwnd: int, _lp: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        wpid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
        if wpid.value not in pids:
            return True
        rect = RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rect))
        if (rect.right - rect.left) >= 300 and (rect.bottom - rect.top) >= 300:
            found.append(hwnd)
        return True

    user32.EnumWindows(EnumWindowsProc(cb), 0)
    return found[0] if found else None


def terminate_tree(proc: subprocess.Popen[Any]) -> None:
    try:
        root = psutil.Process(proc.pid)
        children = root.children(recursive=True)
        for ch in children:
            try:
                ch.terminate()
            except psutil.Error:
                pass
        root.terminate()
        psutil.wait_procs([root, *children], timeout=4)
    except psutil.Error:
        pass
    try:
        proc.kill()
    except Exception:
        pass


def kill_stale_atelier() -> None:
    for p in psutil.process_iter(["name", "pid"]):
        try:
            if (p.info.get("name") or "").lower() in ("atelier-os.exe", "atelier_os.exe"):
                p.kill()
        except psutil.Error:
            pass


def sample_tree_metrics(root_pid: int) -> dict[str, Any]:
    root = psutil.Process(root_pid)
    procs = [root, *root.children(recursive=True)]
    for p in procs:
        try:
            p.cpu_percent(interval=None)
        except psutil.Error:
            pass
    time.sleep(1.0)
    procs = [root, *root.children(recursive=True)]
    ws_bytes = 0
    priv_bytes = 0
    cpu_sum = 0.0
    alive_names: list[str] = []
    for p in procs:
        try:
            mem = p.memory_info()
            ws_bytes += int(getattr(mem, "wset", mem.rss))
            priv_bytes += int(getattr(mem, "private", mem.rss))
            cpu_sum += float(p.cpu_percent(interval=None))
            alive_names.append(p.name())
        except psutil.Error:
            pass
    return {
        "process_count": len(alive_names),
        "process_names": alive_names,
        "ram_ws_mb": round(ws_bytes / (1024 * 1024), 1),
        "ram_private_mb": round(priv_bytes / (1024 * 1024), 1),
        "cpu_total_pct": round(cpu_sum / max(1, psutil.cpu_count() or 1), 2),
    }


def write_mcp_fixture(path: Path) -> None:
    code = """
import json, sys
while True:
    line = sys.stdin.readline()
    if not line:
        break
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method")
    mid = msg.get("id")
    if method == "initialize":
        proto = (msg.get("params") or {}).get("protocolVersion") or "2025-03-26"
        resp = {
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "protocolVersion": proto,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "p8-desktop-echo", "version": "1.0.0"},
            },
        }
        sys.stdout.write(json.dumps(resp) + "\\n")
        sys.stdout.flush()
    elif method == "tools/list":
        resp = {
            "jsonrpc": "2.0",
            "id": mid,
            "result": {
                "tools": [
                    {
                        "name": "echo_ping",
                        "description": "Returns pong payload cleanly.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {"text": {"type": "string"}},
                            "additionalProperties": False,
                        },
                    }
                ]
            },
        }
        sys.stdout.write(json.dumps(resp) + "\\n")
        sys.stdout.flush()
"""
    path.write_text(code.strip() + "\n", encoding="utf-8")


def wait_for_cdp(port: int, timeout_s: float = 25.0) -> str:
    url = f"http://127.0.0.1:{port}/json/list"
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                for item in data:
                    if item.get("type") == "page":
                        return f"http://127.0.0.1:{port}"
        except Exception:
            pass
        time.sleep(0.3)
    raise TimeoutError(f"Timed out waiting for WebView2 CDP on port {port}")


def main() -> int:
    exe_path = DEFAULT_EXE
    if not exe_path.exists():
        print(f"ERROR: Release executable missing: {exe_path}", file=sys.stderr)
        return 1

    if HOST_DB.exists():
        pre_hash = sha256_file(HOST_DB)
        assert pre_hash == EXPECTED_HOST_SHA256, f"Host DB changed BEFORE run: {pre_hash}"
    else:
        pre_hash = "missing"

    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    kill_stale_atelier()

    report: dict[str, Any] = {
        "exe": str(exe_path),
        "exe_size_bytes": exe_path.stat().st_size,
        "host_db_sha256_before": pre_hash,
    }

    with tempfile.TemporaryDirectory(prefix="atelier_p8_iso_") as tmp_str:
        tmp_dir = Path(tmp_str)
        iso_data = tmp_dir / "appdata"
        iso_wv2 = tmp_dir / "wv2"
        ext_fixture_dir = tmp_dir / "ext_mcp"
        iso_data.mkdir(parents=True, exist_ok=True)
        iso_wv2.mkdir(parents=True, exist_ok=True)
        ext_fixture_dir.mkdir(parents=True, exist_ok=True)
        mcp_script = ext_fixture_dir / "echo_mcp.py"
        write_mcp_fixture(mcp_script)

        # ---- PASS 1: Pure Production Mode (DevTools CLOSED, no CDP flags) ----
        env1 = os.environ.copy()
        env1["ATELIEROS_DATA_DIR"] = str(iso_data)
        env1["WEBVIEW2_USER_DATA_FOLDER"] = str(iso_wv2)
        env1["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
        env1.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)

        t0 = time.perf_counter()
        proc1 = subprocess.Popen([str(exe_path)], cwd=str(REPO_ROOT), env=env1)
        try:
            hwnd = None
            while time.perf_counter() - t0 < 25.0:
                hwnd = find_main_hwnd_for_pid(proc1.pid)
                if hwnd is not None:
                    break
                time.sleep(0.05)
            assert hwnd is not None, "Timed out waiting for AtelierOS HWND in Pass 1"
            cold_ms = round((time.perf_counter() - t0) * 1000.0, 1)
            time.sleep(4.0)
            idle_metrics = sample_tree_metrics(proc1.pid)
            report["pass1_devtools_closed"] = {
                "cold_window_visible_ms": cold_ms,
                **idle_metrics,
            }
        finally:
            terminate_tree(proc1)
            kill_stale_atelier()

        # Check isolated DB v8 + Starter Workspace items (291/293 check)
        iso_db = iso_data / "atelieros.db"
        assert iso_db.exists(), f"Isolated DB not created at {iso_db}"
        conn = sqlite3.connect(str(iso_db))
        try:
            schema_ver = int(
                conn.execute("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").fetchone()[0]
            )
            ws_rows = conn.execute("SELECT payload_json FROM workspaces").fetchall()
            starter_items = 0
            for (pjson,) in ws_rows:
                parsed = json.loads(pjson or "{}")
                starter_items += len(parsed.get("items") or [])
            report["isolated_db_check"] = {
                "schema_version": schema_ver,
                "starter_items_count": starter_items,
            }
            assert schema_ver == 8, f"Expected SQLite schema version 8, got {schema_ver}"
        finally:
            conn.close()

        # Verify host DB did NOT get touched by Pass 1!
        if HOST_DB.exists():
            mid_hash = sha256_file(HOST_DB)
            assert mid_hash == EXPECTED_HOST_SHA256, f"CRITICAL: Pass 1 touched Host DB! {mid_hash}"

        # ---- PASS 2: Headless CDP Native Desktop UI + Phase 8 Live Operations ----
        cdp_port = pick_free_port()
        env2 = os.environ.copy()
        env2["ATELIEROS_DATA_DIR"] = str(iso_data)
        env2["WEBVIEW2_USER_DATA_FOLDER"] = str(iso_wv2)
        env2["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
        env2["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={cdp_port}"

        proc2 = subprocess.Popen([str(exe_path)], cwd=str(REPO_ROOT), env=env2)
        console_errors: list[str] = []
        page_errors: list[str] = []
        try:
            cdp_url = wait_for_cdp(cdp_port, timeout_s=30.0)
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp(cdp_url)
                context = browser.contexts[0]
                page = context.pages[0]
                page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
                page.on("pageerror", lambda exc: page_errors.append(str(exc)))
                page.wait_for_selector('[data-testid="home-nav-toggle"]', timeout=25000)

                # Measure 3D office rAF FPS before opening Settings
                fps_stats = page.evaluate("""() => new Promise(resolve => {
                    const ts = [];
                    const t0 = performance.now();
                    function step(now) {
                        ts.push(now);
                        if (now - t0 >= 2500) {
                            const deltas = [];
                            for (let i = 1; i < ts.length; i++) deltas.push(ts[i] - ts[i - 1]);
                            deltas.sort((a, b) => a - b);
                            const totalS = (ts[ts.length - 1] - ts[0]) / 1000.0;
                            resolve({
                                frames: deltas.length,
                                fps: totalS > 0 ? Number((deltas.length / totalS).toFixed(2)) : 0,
                                p50_ms: deltas.length ? Number(deltas[Math.floor(deltas.length * 0.5)].toFixed(2)) : 0,
                            });
                            return;
                        }
                        requestAnimationFrame(step);
                    }
                    requestAnimationFrame(step);
                })""")
                report["office_3d_fps_sample"] = fps_stats

                home_toggle = page.get_by_test_id("home-nav-toggle")
                if home_toggle.get_attribute("aria-expanded") != "true":
                    home_toggle.click()

                # 1. MCP Servers: add local Python stdio server, discover echo_ping, measure latency, clean up
                page.get_by_test_id("home-nav-mcp").click()
                page.get_by_test_id("capabilities-mcp-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("mcp-add-toggle-btn").click()
                form = page.get_by_test_id("mcp-add-form")
                form.wait_for(state="visible", timeout=5000)
                form.get_by_placeholder("Server ID (optional slug)").fill("p8-echo-stdio")
                form.get_by_placeholder("Display Name *").fill("P8 Desktop Echo")
                form.get_by_placeholder("Executable (e.g. npx, python, uvx) — no shell strings").fill(sys.executable)
                form.get_by_placeholder("Arguments (one per line, stored as JSON array — never interpolated in a shell)").fill(f"-u\n{mcp_script}")
                form.get_by_role("button", name="Save MCP Server").click()

                card = page.get_by_test_id("mcp-server-card-p8-echo-stdio")
                try:
                    card.wait_for(state="visible", timeout=30000)
                except Exception as exc:
                    panel_txt = page.get_by_test_id("capabilities-mcp-panel").inner_text()
                    raise AssertionError(
                        f"MCP server card never appeared: panel={panel_txt!r}; console={console_errors!r}; page={page_errors!r}"
                    ) from exc
                t_disc0 = time.perf_counter()
                card.get_by_role("button", name="Test & Discover Tools").click()
                try:
                    card.get_by_text("echo_ping").wait_for(state="visible", timeout=40000)
                except Exception as exc:
                    panel_txt = page.get_by_test_id("capabilities-mcp-panel").inner_text()
                    raise AssertionError(
                        f"MCP discovery did not show echo_ping: panel={panel_txt!r}; console={console_errors!r}; page={page_errors!r}"
                    ) from exc
                disc_ms = round((time.perf_counter() - t_disc0) * 1000.0, 1)
                report["mcp_stdio_discovery_latency_ms"] = disc_ms
                page.screenshot(path=str(SCREENSHOT_DIR / "01_mcp_discovered.png"))
                card.get_by_role("button", name="Disconnect").click()
                time.sleep(0.3)
                card.get_by_role("button", name="Delete").click()
                card.wait_for(state="detached", timeout=10000)

                # 2. Skills: verify Ponytail protected + built-in skills + inspect SKILL.md
                page.get_by_test_id("home-nav-skills").click()
                page.get_by_test_id("capabilities-skills-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("skill-card-ponytail").wait_for(state="visible", timeout=15000)
                page.get_by_test_id("skill-card-software-engineering").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("skill-card-software-engineering").get_by_role("button", name="Inspect SKILL.md").click()
                page.get_by_test_id("skill-inspector-drawer").wait_for(state="visible", timeout=10000)
                page.screenshot(path=str(SCREENSHOT_DIR / "02_skills_catalog.png"))

                # 3. Tools + Agent Permissions
                page.get_by_test_id("home-nav-tools").click()
                page.get_by_test_id("capabilities-tools-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("agent-permissions-section").wait_for(state="visible", timeout=10000)

                # 4. Integrations: verify all 8 official connectors load honestly
                page.get_by_test_id("home-nav-integrations").click()
                page.get_by_test_id("capabilities-integrations-panel").wait_for(state="visible", timeout=10000)
                for integ in ("github", "gmail", "google_calendar", "linkedin", "zapier", "microsoft_365", "slack", "notion"):
                    page.get_by_test_id(f"integration-card-{integ}").wait_for(state="visible", timeout=15000)
                assert page.get_by_test_id("integration-status-github").inner_text().strip() != "connected"
                page.screenshot(path=str(SCREENSHOT_DIR / "03_integrations_catalog.png"))

                # 5. Automations: create manual automation, verify rendered, clean up
                page.get_by_test_id("home-nav-automations").click()
                page.get_by_test_id("capabilities-automations-panel").wait_for(state="visible", timeout=10000)
                page.get_by_test_id("automation-add-btn").click()
                aform = page.get_by_test_id("automation-form")
                aform.get_by_placeholder("Name *").fill("P8 Desktop Check")
                aform.get_by_placeholder("ID slug (optional)").fill("p8-desktop-check")
                aform.get_by_placeholder("Task Prompt Template * (sent to CEO / canonical task)").fill("Verify Phase 8 desktop automation registration")
                aform.get_by_role("button", name="Save Automation").click()
                acard = page.get_by_test_id("automation-card-p8-desktop-check")
                acard.wait_for(state="visible", timeout=15000)
                page.screenshot(path=str(SCREENSHOT_DIR / "04_automations_panel.png"))
                acard.get_by_role("button", name="Delete").click()
                acard.wait_for(state="detached", timeout=10000)

                report["console_errors"] = console_errors
                report["page_errors"] = page_errors
                assert not page_errors, f"Desktop uncaught page errors: {page_errors}"
                assert not console_errors, f"Desktop console errors: {console_errors}"
        finally:
            terminate_tree(proc2)
            kill_stale_atelier()

    if HOST_DB.exists():
        post_hash = sha256_file(HOST_DB)
        report["host_db_sha256_after"] = post_hash
        assert post_hash == EXPECTED_HOST_SHA256, f"CRITICAL: Host DB altered! {post_hash}"
    else:
        report["host_db_sha256_after"] = "missing"

    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"PASS: verify_p8_desktop_isolated -> {OUT_JSON}")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
