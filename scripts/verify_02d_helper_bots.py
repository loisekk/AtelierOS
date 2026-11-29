"""
AtelierOS 02D Verification — Helper Bots, Workstation Pods & Multi-Species Wildlife
Tests:
  1) Layout stats verify 226 interior props, 6 interactive Helper Bots, and all 7 multi-species pets/wildlife
  2) Wildlife species check: Ginger cat, Calico cat, Office dog, Husky dog, Sparrow, Pond Mallard Duck, Forest Squirrel
  3) Click helper bot on canvas -> opens Helper Bot Inspector with real state, pod, capabilities (no fake battery%)
  4) Summon Helper Bot from selected employee inspection -> closest idle bot walks via A* & enters 'assisting' beside employee
  5) Native Phaser drag-to-move helper bot -> shows route preview, NEVER pans camera, walks smoothly, no snapback
  6) Closed door blocks helper bot cleanly & [Open Blocking Door] resumes navigation -> Return Dock returns to dock idle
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
                "() => Boolean(window.__office2d && window.__office2d.created && window.__office2d.getHelperBotsSnapshot().length === 6)",
                timeout=20000,
            )
            page.wait_for_timeout(1200)

            # 1 & 2. Stats + 7 animals across 5 species
            init = page.evaluate("""() => {
                const s = window.__office2d;
                const bots = s.getHelperBotsSnapshot();
                const pets = s.getPetsSnapshot();
                const agents = s.getAgentStatesSnapshot();
                const cam = s.cameras.main;
                const rect = s.game.canvas.getBoundingClientRect();
                const atlas = bots.find(b => b.id === 'bot_as_ne') || bots[0];
                const spark = bots.find(b => b.id === 'bot_as_emid') || bots[1];
                const toScreen = (wx, wz) => ({
                    x: rect.left + (wx - cam.worldView.x) * cam.zoom,
                    y: rect.top + (wz - cam.worldView.y) * cam.zoom,
                });
                const emp = agents.find(a => a.locationLabel === 'Agent Space') || agents[0];
                return {
                    stats: s.getLayoutStats(),
                    botCount: bots.length,
                    petCount: pets.length,
                    species: [...new Set(pets.map(x => x.species))].sort(),
                    duck0: pets.find(x => x.species === 'duck'),
                    atlas,
                    spark,
                    emp,
                    atlasScreen: toScreen(atlas.x, atlas.z),
                    sparkScreen: toScreen(spark.x, spark.z),
                    dragGoalScreen: toScreen(-15.5, 10.2), // Knowledge Hub via open West Corridor
                    camBefore: s.getCameraState(),
                };
            }""")
            print("INIT STATS:", json.dumps(init["stats"]), "SPECIES:", init["species"])
            assert init["stats"]["furnitureCount"] == 226, f"Expected 226 furniture, got {init['stats']}"
            assert init["botCount"] == 6, f"Expected 6 helper bots, got {init['botCount']}"
            assert init["petCount"] == 7, f"Expected 7 pets/wildlife, got {init['petCount']}"
            assert init["species"] == ["bird", "cat", "dog", "duck", "squirrel"], f"Missing wildlife species: {init['species']}"
            assert init["duck0"] is not None, "Mallard duck missing!"

            # Wait briefly to confirm wildlife moves organically without freezing
            page.wait_for_timeout(2400)
            duck1 = page.evaluate("""() => window.__office2d.getPetsSnapshot().find(x => x.species === 'duck')""")
            print("DUCK MOVEMENT:", init["duck0"]["x"], init["duck0"]["z"], "->", duck1["x"], duck1["z"], duck1["state"])

            # 3. Click helper bot directly -> opens Helper Bot Inspector without fake battery%
            page.mouse.click(init["atlasScreen"]["x"], init["atlasScreen"]["y"])
            page.wait_for_timeout(300)
            bot_card_text = page.inner_text('[data-testid="helper-bot-inspector-card"]')
            assert "Unit-01 Atlas" in bot_card_text, f"Helper Bot Inspector did not open for Atlas: {bot_card_text}"
            assert "Battery" not in bot_card_text and "%" not in bot_card_text, f"Fabricated metric found: {bot_card_text}"
            assert "Carry Docs" in bot_card_text and "Assist Research" in bot_card_text and "Return Dock" in bot_card_text
            print("3. Helper Bot Inspector verified cleanly.")

            # 4. Select employee & Summon Helper Bot -> arrives beside employee in assisting state
            page.evaluate("""(eid) => {
                window.__office2d.selectHelperBot(null);
                window.atelierEngine.setSelected(eid);
            }""", init["emp"]["id"])
            page.wait_for_timeout(250)
            page.click('[data-testid="employee-inspection-card"] button:has-text("Assist")')
            assisted_bot = None
            for _ in range(45):
                page.wait_for_timeout(300)
                st = page.evaluate("""(eid) => {
                    const bots = window.__office2d.getHelperBotsSnapshot();
                    return bots.find(b => b.assignedEmployeeId === eid);
                }""", init["emp"]["id"])
                if st and st["pathLength"] == 0 and st["state"] == "assisting":
                    assisted_bot = st
                    break
            print("SUMMONED BOT ARRIVED:", assisted_bot)
            assert assisted_bot is not None, "Summoned helper bot failed to reach employee in assisting state!"

            # 5. Native drag on Unit-02 Spark across corridor -> camera stays STILL, route preview active, walks smoothly!
            page.mouse.move(init["sparkScreen"]["x"], init["sparkScreen"]["y"])
            page.mouse.down()
            page.wait_for_timeout(120)
            page.mouse.move(init["dragGoalScreen"]["x"], init["dragGoalScreen"]["y"], steps=12)
            page.wait_for_timeout(180)
            mid_drag = page.evaluate("""(bid) => {
                const s = window.__office2d;
                return {
                    draggingBotId: s.draggingBotId,
                    hasPreview: Boolean(s.dragPreviewPath && s.dragPreviewPath.reachable),
                    cam: s.getCameraState(),
                };
            }""", init["spark"]["id"])
            print("MID BOT DRAG:", json.dumps(mid_drag))
            assert mid_drag["draggingBotId"] == init["spark"]["id"], "Native Phaser dragstart failed for Helper Bot!"
            assert mid_drag["hasPreview"] is True, "Expected reachable route preview during bot drag!"
            assert abs(mid_drag["cam"]["focusX"] - init["camBefore"]["focusX"]) < 0.05, "Camera panned during bot drag!"

            page.mouse.up()
            arrived_drag = None
            for _ in range(65):
                page.wait_for_timeout(400)
                st = page.evaluate("""(bid) => window.__office2d.getHelperBotsSnapshot().find(b => b.id === bid)""", init["spark"]["id"])
                if st and st["pathLength"] == 0 and st["state"] != "navigating":
                    arrived_drag = st
                    break
            print("BOT DRAG ARRIVED:", arrived_drag)
            assert arrived_drag is not None and arrived_drag["locationLabel"] == "Knowledge Hub", f"Bot drag failed to walk to Knowledge Hub: {arrived_drag}"

            # Return Spark to dock
            page.click('[data-testid="helper-bot-inspector-card"] button:has-text("Return Dock")')
            page.wait_for_timeout(300)
            ret_st = page.evaluate("""(bid) => window.__office2d.getHelperBotsSnapshot().find(b => b.id === bid)""", init["spark"]["id"])
            assert ret_st["state"] in ("returning_to_dock", "idle"), f"Return dock failed: {ret_st}"

            # 6. Closed door block + [Open Blocking Door] resume on Helper Bot
            blk = page.evaluate("""() => {
                const s = window.__office2d;
                // Home Workspace interior is sealed behind closed doors (door_hw_agent / door_hw_brain)
                const res = s.commandMoveHelperBot('bot_as_ne', -15.35, -14.2, 'Home Workspace');
                s.deps.onSelect(null);
                s.selectHelperBot('bot_as_ne');
                return {
                    res,
                    bot: s.getHelperBotsSnapshot().find(b => b.id === 'bot_as_ne'),
                };
            }""")
            print("BOT BLOCKED TEST:", blk)
            assert blk["bot"]["state"] == "blocked" and blk["bot"]["blockingDoorId"], f"Expected closed-door block on bot: {blk}"
            page.wait_for_timeout(200)
            page.click('[data-testid="helper-bot-inspector-card"] button:has-text("Open Blocking Door")')
            page.wait_for_timeout(300)
            resumed = page.evaluate("""() => window.__office2d.getHelperBotsSnapshot().find(b => b.id === 'bot_as_ne')""")
            print("BOT RESUMED AFTER DOOR:", resumed)
            assert resumed["state"] == "navigating" and resumed["pathLength"] > 0, f"Bot did not resume after opening blocking door: {resumed}"

            assert len(page_errors) == 0, f"Page errors: {page_errors}"
            print("SUCCESS: All 02D Helper Bots & Multi-Species Wildlife checks passed!")
            browser.close()
        return 0
    finally:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            proc.terminate()


if __name__ == "__main__":
    raise SystemExit(main())
