import json
import os
import subprocess
import sys
import time
import urllib.request
import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

REF_PATH = "research/atelieros-2d/reference_v1_master.png"
OUT_UI = "research/atelieros-2d/live_stage_c_ui.png"
OUT_WORLD = "research/atelieros-2d/stage_c_full_world.png"
OUT_SIDE = "research/atelieros-2d/stage_c_side_by_side.png"
OUT_HEAT = "research/atelieros-2d/stage_c_full_heatmap.png"
OUT_METRICS = "research/atelieros-2d/stage_c_metrics.json"
DIFF_DIR = "research/atelieros-2d/diff"
os.makedirs(DIFF_DIR, exist_ok=True)

OX, OY, PPU = 724.5, 480.0, 20.0

ROOM_RECTS = {
    "home_workspace": (-22.35, -20.45, -8.35, -7.75),
    "brain_chamber": (-8.35, -20.45, 8.20, -6.48),
    "showcase": (8.20, -20.45, 24.55, -7.42),
    "agent_space": (-22.35, -7.75, -7.75, 4.30),
    "command_hub": (-5.35, -6.48, 5.35, 2.45),
    "office_floor": (7.85, -7.42, 24.55, 3.62),
    "knowledge_hub": (-22.35, 4.30, -8.35, 17.20),
    "meeting_room": (-5.35, 2.45, 5.35, 11.65),
    "ai_club": (8.20, 3.62, 24.55, 17.20),
    "reception": (-6.50, 11.60, 6.45, 20.55),
}


def w2px(x: float, z: float) -> tuple[int, int]:
    return int(round(OX + x * PPU)), int(round(OY + z * PPU))


def ensure_vite_server():
    try:
        urllib.request.urlopen("http://localhost:5173", timeout=1.5)
        return None
    except Exception:
        proc = subprocess.Popen(
            ["cmd", "/c", "npm", "--prefix", "client/atelier-planner", "run", "dev", "--", "--port", "5173"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(30):
            time.sleep(0.5)
            try:
                urllib.request.urlopen("http://localhost:5173", timeout=1.5)
                return proc
            except Exception:
                pass
        raise RuntimeError("Vite dev server failed to start on port 5173")


def sim_pct(a: np.ndarray, b: np.ndarray) -> tuple[float, float]:
    mae = float(np.mean(np.abs(a.astype(np.float32) - b.astype(np.float32))))
    return round(mae, 2), round((1.0 - mae / 255.0) * 100.0, 2)


def run():
    srv = ensure_vite_server()
    page_errors = []
    failed_assets = []
    checks = {}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # 1. Live full-UI viewport check (1920x940)
            page_ui = browser.new_page(viewport={"width": 1920, "height": 940})
            page_ui.on("pageerror", lambda err: page_errors.append(str(err)))
            page_ui.on("response", lambda res: failed_assets.append(f"{res.status} {res.url}") if res.status >= 400 and "pixel-world" in res.url else None)
            page_ui.goto("http://localhost:5173", wait_until="networkidle", timeout=30000)
            page_ui.wait_for_timeout(1200)
            btn_2d = page_ui.locator("button:has-text('2D')").first
            if btn_2d.count() > 0:
                btn_2d.click()
            page_ui.wait_for_timeout(2000)
            page_ui.screenshot(path=OUT_UI)
            page_ui.close()

            # 2. Pure 1522x1033 world verification capture
            page = browser.new_page(viewport={"width": 1522, "height": 1033})
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on("response", lambda res: failed_assets.append(f"{res.status} {res.url}") if res.status >= 400 else None)
            page.goto("http://localhost:5173", wait_until="networkidle", timeout=30000)
            page.wait_for_timeout(1200)
            btn2 = page.locator("button:has-text('2D')").first
            if btn2.count() > 0:
                btn2.click()
            page.wait_for_timeout(2200)

            checks = page.evaluate("""() => {
                for (const sel of ['.floating-left', '.floating-right', '.floating-bottom', '.top-bar', '.stage-hud-layer', '.hud', '.hud-tr', '.hud-bc', '.toast', 'header', 'nav', 'aside', '[data-testid="hud"]']) {
                    document.querySelectorAll(sel).forEach(el => { el.style.display = 'none'; });
                }
                const s = window.__office2d;
                if (!s) return { ok: false, reason: 'no_scene' };
                s.setVerificationMode('full_campus');
                s.labelsVisible = false;
                if (s.plaqueLayer) s.plaqueLayer.setVisible(false);

                const circ = s.verifyCirculation();
                const tileLayerExists = Boolean(s.outdoorTileLayer);
                const tileNotInContainer = tileLayerExists && !s.outdoorTileLayer.parentContainer;
                const pondWalkable = s.isWorldPointWalkable(35.5, -12.0);
                const bridgeWalkable = s.isWorldPointWalkable(35.8, -7.05);
                const kioskBlocked = !s.isWorldPointWalkable(-31.1, 0.7);
                const doorBefore = s.getDoorStates()['door_hw_agent'];
                const blockedWhileDefault = !s.isWorldPointWalkable(-12.625, -8.15);
                const toggled = s.toggleDoor('door_hw_agent');
                const blockedAfterToggle = !s.isWorldPointWalkable(-12.625, -8.15);
                s.toggleDoor('door_hw_agent'); // restore default open/closed state

                const pixelArt = Boolean(s.game.config.pixelArt);
                const furnCount = Array.isArray(s.furnitureSprites) ? s.furnitureSprites.length : 0;
                const campusCount = Array.isArray(s.campusEntities) ? s.campusEntities.length : 0;
                return {
                    ok: true,
                    connected: circ.connected,
                    doorCount: Object.keys(s.getDoorStates()).length,
                    tileLayerExists,
                    tileNotInContainer,
                    pondWalkable,
                    bridgeWalkable,
                    kioskBlocked,
                    doorBefore,
                    blockedWhileDefault,
                    toggled,
                    blockedAfterToggle,
                    pixelArt,
                    furnitureSprites: furnCount,
                    campusEntities: campusCount,
                };
            }""")
            page.wait_for_timeout(800)
            page.screenshot(path=OUT_WORLD)
            page.close()
            browser.close()
    finally:
        if srv is not None:
            srv.terminate()

    # Quantitative 1:1 visual metrics vs reference_v1_master.png
    ref = np.array(Image.open(REF_PATH).convert("RGB"))
    live = np.array(Image.open(OUT_WORLD).convert("RGB"))

    full_mae, full_sim = sim_pct(ref, live)

    # Interior vs Exterior split mask
    bx0, bz0 = w2px(-22.35, -20.45)
    bx1, bz1 = w2px(24.55, 20.55)
    interior_mask = np.zeros((ref.shape[0], ref.shape[1]), dtype=bool)
    interior_mask[bz0:bz1, bx0:bx1] = True
    ext_mask = ~interior_mask

    int_mae, int_sim = sim_pct(ref[interior_mask], live[interior_mask])
    ext_mae, ext_sim = sim_pct(ref[ext_mask], live[ext_mask])

    room_metrics = {}
    room_strip = Image.new("RGB", (900, 120 * 10), (18, 20, 26))
    draw_strip = ImageDraw.Draw(room_strip)

    for idx, (rid, (rx0, rz0, rx1, rz1)) in enumerate(ROOM_RECTS.items()):
        x0, y0 = w2px(rx0, rz0)
        x1, y1 = w2px(rx1, rz1)
        x0, x1 = max(0, x0), min(1522, x1)
        y0, y1 = max(0, y0), min(1033, y1)
        mae, sim = sim_pct(ref[y0:y1, x0:x1], live[y0:y1, x0:x1])
        room_metrics[rid] = {"mae": mae, "similarity_pct": sim, "rect_px": [x0, y0, x1, y1]}

        # Crop comparison tile for strip
        crop_r = Image.fromarray(ref[y0:y1, x0:x1]).resize((260, 110), Image.NEAREST)
        crop_l = Image.fromarray(live[y0:y1, x0:x1]).resize((260, 110), Image.NEAREST)
        diff_arr = np.abs(ref[y0:y1, x0:x1].astype(np.int16) - live[y0:y1, x0:x1].astype(np.int16)).mean(axis=2)
        heat_rgb = np.zeros((diff_arr.shape[0], diff_arr.shape[1], 3), dtype=np.uint8)
        heat_rgb[:, :, 0] = np.clip(diff_arr * 2.5, 0, 255).astype(np.uint8)
        heat_rgb[:, :, 1] = np.clip((120 - diff_arr) * 1.4, 0, 255).astype(np.uint8)
        crop_h = Image.fromarray(heat_rgb).resize((260, 110), Image.NEAREST)
        yy = idx * 120
        room_strip.paste(crop_r, (4, yy + 4))
        room_strip.paste(crop_l, (274, yy + 4))
        room_strip.paste(crop_h, (544, yy + 4))
        draw_strip.text((812, yy + 20), f"{rid}\nSim: {sim}%\nMAE: {mae}", fill=(240, 240, 240))

    room_strip.save(f"{DIFF_DIR}/stage_c_room_comparison_strip.png")

    # Side-by-side 1:1 full world + heatmap
    side = Image.new("RGB", (1522 * 2 + 12, 1033), (20, 22, 28))
    side.paste(Image.fromarray(ref), (0, 0))
    side.paste(Image.fromarray(live), (1534, 0))
    side.save(OUT_SIDE)

    diff_full = np.abs(ref.astype(np.int16) - live.astype(np.int16)).mean(axis=2)
    heat = np.zeros_like(ref)
    heat[:, :, 0] = np.clip(diff_full * 2.4, 0, 255).astype(np.uint8)
    heat[:, :, 1] = np.clip((100 - diff_full) * 1.6, 0, 255).astype(np.uint8)
    heat[:, :, 2] = 40
    Image.fromarray(heat).save(OUT_HEAT)

    report = {
        "runtime_checks": checks,
        "page_errors": page_errors,
        "failed_assets": failed_assets,
        "full_world": {"mae": full_mae, "similarity_pct": full_sim},
        "interior": {"mae": int_mae, "similarity_pct": int_sim},
        "exterior": {"mae": ext_mae, "similarity_pct": ext_sim},
        "rooms": room_metrics,
    }
    with open(OUT_METRICS, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(json.dumps(report, indent=2))
    assert not page_errors, f"Page errors: {page_errors}"
    assert not failed_assets, f"Missing assets: {failed_assets}"
    assert checks.get("ok") and checks.get("tileLayerExists") and checks.get("tileNotInContainer"), f"Tilemap check failed: {checks}"
    assert checks.get("connected") and not checks.get("pondWalkable") and checks.get("bridgeWalkable") and checks.get("kioskBlocked"), f"Walkability check failed: {checks}"
    assert checks.get("blockedWhileDefault") and checks.get("toggled") and not checks.get("blockedAfterToggle"), f"Door toggle collision check failed: {checks}"


if __name__ == "__main__":
    run()
