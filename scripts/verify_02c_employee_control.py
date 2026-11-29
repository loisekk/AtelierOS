"""
AtelierOS 02C Verification — Employee Selection, Native Drag-to-Move, A* Pathfinding & Honest Inspection
Tests in headless Chromium with backend disconnected:
  1) Zero fabricated offline Live Activity / Voice / Brain chat strings
  2) Click employee on canvas -> opens real Employee Inspection in RightPanel
  3) Drag employee using native Phaser pointer drag -> route preview shown, camera NEVER pans
  4) Employee physically walks along collision-aware A* path around desks/walls/pond/bridge and DOES NOT snap back
  5) Closed door blocks route cleanly & exposes [Open Blocking Door] recovery -> auto-resumes walk
  6) Return Desk approaches workstation & seats cleanly (`seated: true`).
"""
from __future__ import annotations

import json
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


def wait_for_server(url: str, timeout: float = 25.0) -> bool:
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
        console_errors: list[str] = []
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1920, "height": 960}, device_scale_factor=1)
            page = context.new_page()
            page.on("pageerror", lambda e: (page_errors.append(str(e)), print("PAGEERROR:", e)))
            page.on("console", lambda m: (console_errors.append(m.text), print("CONSOLE ERR:", m.text)) if m.type == "error" else None)

            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector('button:has-text("2D")', timeout=15000)
            page.click('button:has-text("2D")')
            page.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=20000)
            page.wait_for_timeout(1200)

            # 1. Verify NO fabricated offline activity / chat strings
            body_text = page.inner_text('[data-testid="live-activity-card"]') + "\n" + page.inner_text('[data-testid="brain-response-card"]')
            for fake in ("started working", "waiting for input", "Build authentication system", "analyzing data"):
                assert fake not in body_text, f"Fabricated offline UI text leaked: {fake}\n{body_text}"
            print("1. Honest offline telemetry verified.")

            # 2. Find an employee screen position (engineering / alice or any non-ceo inside Agent Space)
            init = page.evaluate("""() => {
                const s = window.__office2d;
                const agents = s.getAgentStatesSnapshot();
                const target = agents.find(a => a.name.includes('Alice')) || agents.find(a => a.locationLabel === 'Agent Space') || agents[0];
                const bob = agents.find(a => a.id !== target.id && a.locationLabel === 'Agent Space') || agents.find(a => a.id !== target.id) || agents[0];
                const cam = s.cameras.main;
                const toScreen = (wx, wz) => ({
                    x: (wx - cam.worldView.x) * cam.zoom,
                    y: (wz - cam.worldView.y) * cam.zoom,
                });
                const rect = s.game.canvas.getBoundingClientRect();
                const pt = toScreen(target.x, target.z);
                const dest = toScreen(target.x + 3.2, target.z + 2.4);
                return {
                    agentCount: agents.length,
                    target,
                    bob,
                    camBefore: s.getCameraState(),
                    screenStart: { x: rect.left + pt.x, y: rect.top + pt.y },
                    screenDragEnd: { x: rect.left + rect.width * 0.44, y: rect.top + rect.height * 0.68 },
                    worldTargetOpen: { x: -16.5, z: 11.4 }, // Knowledge Hub (open via West Corridor or door)
                };
            }""")
            print("INIT AGENTS:", init["agentCount"], "target=", init["target"]["name"], "bob=", init["bob"]["name"])
            sx, sy = init["screenStart"]["x"], init["screenStart"]["y"]

            # Click employee to select & inspect
            page.mouse.click(sx, sy)
            page.wait_for_timeout(350)
            insp_text = page.inner_text('[data-testid="employee-inspection-card"]')
            assert init["target"]["name"] in insp_text, f"Inspection panel did not select {init['target']['name']}: {insp_text}"
            print("2. Click-to-inspect verified:", init["target"]["name"])

            # 3. Native Drag employee across campus -> verify camera stays STILL & employee walks smoothly!
            proj_dest = page.evaluate("""() => {
                const s = window.__office2d;
                const cam = s.cameras.main;
                const rect = s.game.canvas.getBoundingClientRect();
                const wx = -14.2, wz = 9.2; // Inside Knowledge Hub via open West corridor!
                return {
                    x: rect.left + (wx - cam.worldView.x) * cam.zoom,
                    y: rect.top + (wz - cam.worldView.y) * cam.zoom,
                };
            }""")
            page.mouse.move(sx, sy)
            page.mouse.down()
            page.wait_for_timeout(120)
            page.mouse.move(proj_dest["x"], proj_dest["y"], steps=12)
            page.wait_for_timeout(180)
            mid_drag = page.evaluate("""(id) => {
                const s = window.__office2d;
                return {
                    draggingId: s.draggingAgentId,
                    hasPreview: Boolean(s.dragPreviewPath && s.dragPreviewPath.reachable),
                    cam: s.getCameraState(),
                    cur: s.getAgentStatesSnapshot().find(a => a.id === id),
                };
            }""", init["target"]["id"])
            print("DURING DRAG:", json.dumps(mid_drag))
            assert mid_drag["draggingId"] == init["target"]["id"], "Phaser dragstart did not capture agent!"
            assert mid_drag["hasPreview"] is True, "Expected reachable route preview during drag!"
            assert abs(mid_drag["cam"]["focusX"] - init["camBefore"]["focusX"]) < 0.05, "Camera panned during character drag!"
            assert abs(mid_drag["cur"]["x"] - init["target"]["x"]) < 0.25, "Sprite teleported during drag instead of waiting for drop!"

            page.mouse.up()
            page.wait_for_timeout(350)
            after_drop = page.evaluate("""(id) => window.__office2d.getAgentStatesSnapshot().find(a => a.id === id)""", init["target"]["id"])
            print("RIGHT AFTER DROP (WALKING):", after_drop)
            assert after_drop["motionState"] in ("walking", "approaching_workstation", "idle"), f"Unexpected post-drop state: {after_drop}"

            # Wait up to 26s (headless rAF safe) for A* arrival in Knowledge Hub
            arrived = None
            last_st = None
            for _ in range(65):
                page.wait_for_timeout(400)
                st = page.evaluate("""(id) => window.__office2d.getAgentStatesSnapshot().find(a => a.id === id)""", init["target"]["id"])
                last_st = st
                if st["pathLength"] == 0 and st["motionState"] != "walking":
                    arrived = st
                    break
            print("ARRIVED AT DESTINATION:", arrived or last_st)
            assert arrived is not None and arrived["locationLabel"] == "Knowledge Hub", f"Failed to walk around walls/corridor to Knowledge Hub: {last_st}"

            # Wait 1.5s to ensure employee STAYS at destination (no rubber-band snapback!)
            page.wait_for_timeout(1500)
            stayed = page.evaluate("""(id) => window.__office2d.getAgentStatesSnapshot().find(a => a.id === id)""", init["target"]["id"])
            assert stayed["locationLabel"] == "Knowledge Hub", f"Agent snapped back to desk! {stayed}"
            print("3 & 4. Native drag, camera isolation, A* walk & persistence verified.")

            # 5. Test Closed Door blocking + [Open Blocking Door] automatic recovery (Bob in Agent Space -> sealed Home Workspace while door_hw_agent is closed)
            walker_id = init["bob"]["id"]
            page.evaluate("""(wid) => window.__office2d.commandMoveAgent(wid, -15.35, -14.2, { label: 'Home Workspace' })""", walker_id)
            page.wait_for_timeout(200)
            walker_blocked = page.evaluate("""(wid) => window.__office2d.getAgentStatesSnapshot().find(a => a.id === wid)""", walker_id)
            print("DOOR BLOCKED TEST:", walker_blocked)
            assert walker_blocked["motionState"] == "blocked" and walker_blocked["blockingDoorId"], f"Expected closed door block: {walker_blocked}"

            # Select blocked employee and click [Open Blocking Door] button in RightPanel
            page.evaluate("""(wid) => window.atelierEngine.setSelected(wid)""", walker_id)
            page.wait_for_timeout(200)
            open_btn = page.locator('button:has-text("Open Blocking Door")')
            assert open_btn.count() == 1, "Expected Open Blocking Door button in RightPanel!"
            open_btn.click()
            page.wait_for_timeout(300)
            walker_resumed = page.evaluate("""(wid) => window.__office2d.getAgentStatesSnapshot().find(a => a.id === wid)""", walker_id)
            print("RESUMED AFTER OPENING DOOR:", walker_resumed)
            assert walker_resumed["motionState"] == "walking" and walker_resumed["pathLength"] > 0, f"Employee did not resume walking after opening door: {walker_resumed}"

            # 6. Command Return Desk for target employee -> must arrive seated back at workstation
            page.evaluate("""(id) => window.atelierEngine.setSelected(id)""", init["target"]["id"])
            page.wait_for_timeout(150)
            page.click('button:has-text("Return Desk")')
            returned = None
            last_ret = None
            for _ in range(65):
                page.wait_for_timeout(400)
                st = page.evaluate("""(id) => window.__office2d.getAgentStatesSnapshot().find(a => a.id === id)""", init["target"]["id"])
                last_ret = st
                if st["seated"] and st["pathLength"] == 0:
                    returned = st
                    break
            print("RETURNED & SEATED AT DESK:", returned or last_ret)
            assert returned is not None and returned["seated"] is True, f"Agent failed to return and sit at desk: {last_ret}"

            # 7. Command Receptionist out to Pond Bridge (must cross walkway & wooden bridge over pond water!)
            rec_walk = page.evaluate("""() => {
                const s = window.__office2d;
                const rec = s.getAgentStatesSnapshot().find(a => a.role.toLowerCase().includes('recept'));
                if (!rec) return null;
                s.toggleDoor('door_rec_entrance'); // open entrance door so receptionist can exit plaza -> bridge
                const res = s.commandAgentToPreset(rec.id, 'pond_bridge');
                return { rec, res, cur: s.getAgentStatesSnapshot().find(a => a.id === rec.id) };
            }""")
            print("POND BRIDGE COMMAND:", rec_walk)
            assert rec_walk and rec_walk["res"]["ok"] and rec_walk["cur"]["pathLength"] > 0, f"Bridge route failed: {rec_walk}"

            assert len(page_errors) == 0, f"Page errors: {page_errors}"
            print("SUCCESS: All 02C employee control, drag, A*, obstacle, door recovery, and inspection tests passed!")
            browser.close()
        return 0
    finally:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
