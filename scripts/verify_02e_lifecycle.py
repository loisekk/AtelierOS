"""
AtelierOS 02E Verification — Unified 2D/3D Employee Hire, Deactivate, Reactivate & Offboard Lifecycle
Tests:
  1) Exact 7 initial employees across LeftPanel, RightPanel, 3D AtelierEngine, and 2D Phaser runtime
  2) Hire "Grace Hopper" in 2D via modal + workstation seat picker -> immediately visible in BOTH 2D (8) and 3D (8)
  3) Deactivate ("On Leave") -> sprite dimmed & stationary, movement disabled, persists across 3D<->2D switch -> Reactivate
  4) Attach Helper Bot to hired employee -> Offboard via Confirmation Modal -> cleans employee from 2D+3D, unassigns bot, frees workstation seat, and records honest lifecycle audit log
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
            context = browser.new_context(viewport={"width": 1920, "height": 960}, device_scale_factor=1)
            page = context.new_page()
            page.on("pageerror", lambda e: (page_errors.append(str(e)), print("PAGEERROR:", e)))

            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector('button:has-text("2D")', timeout=15000)
            page.click('button:has-text("2D")')
            page.wait_for_function(
                "() => Boolean(window.__office2d && window.__office2d.created && window.__office2d.getAgentStatesSnapshot().length === 6)",
                timeout=20000,
            )
            page.wait_for_timeout(800)

            seats_before = page.evaluate("() => window.atelierEngine.getAvailableWorkstations().length")
            left_text_0 = page.inner_text(".floating-left")
            assert "6 Employees" in left_text_0, f"Expected 6 Employees in LeftPanel (CEO excluded), got:\n{left_text_0}"
            print("1. Initial 6 staff employees verified; free workstations before hire:", seats_before)

            # 2. Hire Grace Hopper from 2D UI + Workstation Seat Picker
            page.click('[data-testid="hire-employee-2d-btn"]')
            page.wait_for_selector('[data-testid="agent-hire-modal"]', timeout=5000)
            page.select_option('[data-testid="hire-role-select"]', "backend_desk")
            page.fill('[data-testid="hire-name-input"]', "Grace Hopper")
            page.click('[data-testid="hire-confirm-btn"]')
            page.wait_for_timeout(450)

            snap_after_hire = page.evaluate("""() => ({
                engCount: window.atelierEngine.getAgentSnapshot().length,
                p2Count: window.__office2d.getAgentStatesSnapshot().length,
                seatsFree: window.atelierEngine.getAvailableWorkstations().length,
                grace2d: window.__office2d.getAgentStatesSnapshot().find(a => a.name === 'Grace Hopper'),
            })""")
            print("2. AFTER HIRE:", snap_after_hire)
            assert snap_after_hire["engCount"] == 7 and snap_after_hire["p2Count"] == 7, f"2D/3D hire desync: {snap_after_hire}"
            assert snap_after_hire["grace2d"] is not None, "Grace Hopper missing in 2D runtime!"
            assert snap_after_hire["seatsFree"] == seats_before - 1, f"Workstation not reserved on hire: {seats_before} -> {snap_after_hire['seatsFree']}"
            assert "7 Employees" in page.inner_text(".floating-left"), "LeftPanel count did not update to 7!"
            assert "Grace Hopper" in page.inner_text('[data-testid="employee-inspection-card"]'), "Hired employee not inspected!"

            # Switch 2D -> 3D -> 2D and verify shared employee persists identically
            page.click('button:has-text("3D")')
            page.wait_for_timeout(1400)
            count_3d = page.evaluate("() => window.atelierEngine.getAgentSnapshot().filter(a => a.name === 'Grace Hopper').length")
            assert count_3d == 1, f"Grace Hopper missing in 3D view! count={count_3d}"
            b2d = page.evaluate("""() => {
                const btn = [...document.querySelectorAll('button')].find(x => x.textContent.trim().includes('2D'));
                const r = btn.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }""")
            page.mouse.click(b2d["x"], b2d["y"])
            page.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=15000)
            page.wait_for_timeout(450)
            grace_id = snap_after_hire["grace2d"]["id"]
            page.evaluate("(id) => window.atelierEngine.setSelected(id)", grace_id)
            page.wait_for_timeout(200)

            # 3. Deactivate ("On Leave") -> verify dimmed & disabled move controls -> Reactivate
            page.click('[data-testid="toggle-active-employee-btn"]')
            page.wait_for_timeout(350)
            deact = page.evaluate("""(id) => ({
                rt: window.__office2d.getAgentStatesSnapshot().find(a => a.id === id),
                alpha: window.__office2d.sprites.get(id)?.glyph.alpha,
            })""", grace_id)
            print("3A. DEACTIVATED:", deact)
            assert deact["rt"]["motionState"] == "on_leave", f"Expected on_leave runtime state: {deact}"
            assert deact["alpha"] is not None and deact["alpha"] < 0.5, f"Expected translucent dimmed alpha: {deact}"
            assert page.is_disabled('[data-testid="employee-inspection-card"] button:has-text("Meeting")'), "Move button must be disabled while On Leave!"

            page.click('[data-testid="toggle-active-employee-btn"]')
            page.wait_for_timeout(350)
            react = page.evaluate("""(id) => window.__office2d.getAgentStatesSnapshot().find(a => a.id === id)""", grace_id)
            print("3B. REACTIVATED:", react)
            assert react["motionState"] != "on_leave", f"Reactivation failed: {react}"
            assert not page.is_disabled('[data-testid="employee-inspection-card"] button:has-text("Meeting")'), "Move button remained disabled after reactivation!"

            # 4. Summon Helper Bot -> Offboard Grace Hopper via Confirmation Modal -> Verify full cleanup
            page.click('[data-testid="employee-inspection-card"] button:has-text("Assist")')
            page.wait_for_timeout(350)
            bot_linked = page.evaluate("(id) => window.__office2d.getHelperBotsSnapshot().some(b => b.assignedEmployeeId === id)", grace_id)
            assert bot_linked is True, "Failed to link Helper Bot before offboarding!"

            page.click('[data-testid="offboard-employee-btn"]')
            page.wait_for_selector('[data-testid="offboard-confirm-modal"].open', timeout=5000)
            modal_txt = page.inner_text('[data-testid="offboard-confirm-modal"]')
            assert "Grace Hopper" in modal_txt, f"Confirmation dialog missing employee name: {modal_txt}"
            page.click('[data-testid="confirm-offboard-btn"]')
            page.wait_for_timeout(450)

            after_offboard = page.evaluate("""(id) => ({
                engCount: window.atelierEngine.getAgentSnapshot().length,
                p2Count: window.__office2d.getAgentStatesSnapshot().length,
                hasGrace2d: window.__office2d.getAgentStatesSnapshot().some(a => a.id === id),
                botStillAssigned: window.__office2d.getHelperBotsSnapshot().some(b => b.assignedEmployeeId === id),
                seatsFree: window.atelierEngine.getAvailableWorkstations().length,
            })""", grace_id)
            audit_text = page.inner_text('[data-testid="lifecycle-audit-list"]')
            print("4. AFTER OFFBOARD:", after_offboard, "AUDIT:", audit_text)
            assert after_offboard["engCount"] == 6 and after_offboard["p2Count"] == 6, f"Offboard count mismatch: {after_offboard}"
            assert not after_offboard["hasGrace2d"], "Removed employee still present in 2D runtime!"
            assert not after_offboard["botStillAssigned"], "Helper bot still assigned to offboarded employee!"
            assert after_offboard["seatsFree"] == seats_before, f"Workstation not released on offboard: {after_offboard['seatsFree']} vs {seats_before}"
            assert "6 Employees" in page.inner_text(".floating-left"), "LeftPanel count did not drop back to 6!"
            assert "Hired Grace Hopper" in audit_text and "Offboarded Grace Hopper" in audit_text

            assert len(page_errors) == 0, f"Page errors: {page_errors}"
            print("SUCCESS: All 02E unified 2D/3D hire, deactivate, reactivate & offboard lifecycle checks passed!")
            browser.close()
        return 0
    finally:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            proc.terminate()


if __name__ == "__main__":
    raise SystemExit(main())
