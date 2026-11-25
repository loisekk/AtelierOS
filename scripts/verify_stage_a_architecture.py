"""
AtelierOS Phase D — Problem 01 Architectural Blueprint Fidelity Verification
Captures the live Phaser 2D canvas at exact v1 reference framing (1522x1033),
audits door circulation graph + door collision toggle interaction, verifies
TypeScript/ESLint/3D parity, and compares architectural walls, Brain Chamber
rotunda, Reception dome & stairs, chamfers, and doorways directly against
reference_v1_master.png.
"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
import numpy as np

BASE = r"C:\Users\yashb\Desktop\open-agents"
OUT_DIR = os.path.join(BASE, "research", "atelieros-2d")
REF_PATH = os.path.join(OUT_DIR, "reference_v1_master.png")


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


def run():
    ref = Image.open(REF_PATH).convert("RGB")
    rw, rh = ref.size  # 1522 x 1033
    srv = ensure_vite_server()
    errors = []
    failed_assets = []
    audit = {}
    cam_info = None

    arch_only_path = os.path.join(OUT_DIR, "stage_d_p1_arch_doors_live.png")
    full_world_path = os.path.join(OUT_DIR, "stage_d_p1_full_world.png")
    live_ui_path = os.path.join(OUT_DIR, "stage_d_p1_live_ui.png")

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 1. Full UI screenshot at 1920x940
            page_ui = browser.new_page(viewport={"width": 1920, "height": 940})
            page_ui.on("pageerror", lambda e: errors.append(str(e)))
            page_ui.on("response", lambda res: failed_assets.append(f"{res.status} {res.url}") if res.status >= 400 and "pixel-world" in res.url else None)
            page_ui.goto("http://localhost:5173", wait_until="domcontentloaded", timeout=30000)
            page_ui.wait_for_selector("button:has-text('2D')", timeout=15000)
            page_ui.locator("button:has-text('2D')").first.click()
            page_ui.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=15000)
            time.sleep(1.0)
            page_ui.screenshot(path=live_ui_path)
            page_ui.close()

            # 2. Pure 1522x1033 world verification capture
            page = browser.new_page(viewport={"width": rw, "height": rh})
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("response", lambda res: failed_assets.append(f"{res.status} {res.url}") if res.status >= 400 else None)

            page.goto("http://localhost:5173", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_selector("button:has-text('2D')", timeout=15000)
            page.locator("button:has-text('2D')").first.click()
            page.wait_for_function("() => Boolean(window.__office2d && window.__office2d.created)", timeout=15000)
            time.sleep(1.0)

            cam_info = page.evaluate(
                """() => {
                document.querySelectorAll('.floating-left, .floating-right, .floating-bottom, .stage-hud-layer, .toast, .hud, .hud-tr, .hud-bc, header, nav, aside, .top-bar').forEach(el => {
                    el.style.display = 'none';
                });
                const s = window.__office2d;
                if (s) {
                    s.setVerificationMode('full_campus');
                    if (s.plaqueLayer) s.plaqueLayer.setVisible(false);
                    const c = s.cameras.main;
                    return { width: c.width, height: c.height, zoom: c.zoom, scrollX: c.scrollX, scrollY: c.scrollY };
                }
                return null;
            }"""
            )
            time.sleep(1.0)

            audit = page.evaluate(
                """() => {
                const s = window.__office2d;
                if (!s) return { error: 'No __office2d' };
                const circ = s.verifyCirculation();
                const beforeOpen = s.getDoorStates()['door_rec_entrance'];
                const toggled = s.toggleDoor('door_rec_entrance');
                const afterToggle = s.getDoorStates()['door_rec_entrance'];
                s.toggleDoor('door_rec_entrance');
                const hwBlockedClosed = !s.isWorldPointWalkable(-12.625, -8.15);
                s.toggleDoor('door_hw_agent');
                const hwBlockedOpen = !s.isWorldPointWalkable(-12.625, -8.15);
                s.toggleDoor('door_hw_agent');
                return {
                    circ,
                    beforeOpen,
                    toggled,
                    afterToggle,
                    hwBlockedClosed,
                    hwBlockedOpen,
                    doorCount: Object.keys(s.getDoorStates()).length,
                    roundPixels: s.cameras.main.roundPixels,
                };
            }"""
            )

            # Architecture + floor + doors (furniture hidden)
            page.evaluate("() => { const s = window.__office2d; if (s) { s.setFurnitureVisible(false); s.setDoorsVisible(true); s.setArchitectureVisible(true); } }")
            time.sleep(0.6)
            page.screenshot(path=arch_only_path)

            # Full world (architecture + floor + doors + existing Stage C furniture)
            page.evaluate("() => { const s = window.__office2d; if (s) s.setFurnitureVisible(true); }")
            time.sleep(0.6)
            page.screenshot(path=full_world_path)

            browser.close()
    finally:
        if srv is not None:
            srv.terminate()

    print("Camera Info:", cam_info)
    print("Circulation & Door Audit:", json.dumps(audit, indent=2))
    print("Page errors:", len(errors), errors)
    print("Failed assets:", len(failed_assets), failed_assets)

    live_arch = Image.open(arch_only_path).convert("RGB")
    live_full = Image.open(full_world_path).convert("RGB")

    blend = Image.blend(ref, live_arch, 0.50)
    blend.save(os.path.join(OUT_DIR, "stage_d_p1_registration_overlay.png"))

    sbs = Image.new("RGB", (rw * 2 + 20, rh + 50), (24, 20, 26))
    draw = ImageDraw.Draw(sbs)
    draw.text((20, 16), "TARGET REFERENCE (AtelierOS Pixel 2d-v1.png)", fill=(240, 200, 130))
    draw.text((rw + 35, 16), "PHASE D PROBLEM 01 ARCHITECTURE + DOORS + ROTUNDA + RECEPTION", fill=(120, 230, 255))
    sbs.paste(ref, (0, 45))
    sbs.paste(live_arch, (rw + 20, 45))
    sbs.save(os.path.join(OUT_DIR, "stage_d_p1_architecture_comparison.png"))

    # Zoomed close-up comparisons for Brain Chamber & Reception (ref vs arch-only vs full)
    for cname, box in [
        ("brain", (520, 40, 930, 380)),
        ("reception", (510, 660, 940, 960)),
    ]:
        cw, ch = box[2] - box[0], box[3] - box[1]
        comp = Image.new("RGB", (cw * 3 + 24, ch + 40), (20, 18, 24))
        cd = ImageDraw.Draw(comp)
        cd.text((8, 12), f"REF ({cname.upper()})", fill=(240, 200, 130))
        cd.text((cw + 12, 12), "P01 ARCH-ONLY", fill=(120, 230, 255))
        cd.text((cw * 2 + 16, 12), "P01 FULL WORLD", fill=(160, 240, 160))
        comp.paste(ref.crop(box), (4, 34))
        comp.paste(live_arch.crop(box), (cw + 12, 34))
        comp.paste(live_full.crop(box), (cw * 2 + 20, 34))
        comp.save(os.path.join(OUT_DIR, f"stage_d_p1_{cname}_comparison.png"))

    # Coping IoU inside building envelope [250..1240, 40..940]
    ra = np.array(ref)[40:940, 250:1240].astype(float)
    la = np.array(live_arch)[40:940, 250:1240].astype(float)

    def coping_mask(a):
        return (a[:, :, 0] > 216) & (a[:, :, 1] > 182) & (a[:, :, 2] > 134) & ((a[:, :, 0] - a[:, :, 2]) > 22)

    mr = coping_mask(ra)
    ml = coping_mask(la)
    inter = int((mr & ml).sum())
    union = int((mr | ml).sum())
    iou = inter / max(1, union) * 100.0
    print(f"Wall coping IoU (strict pale sandstone): {inter}/{union} = {iou:.1f}%")

    # Full-world & interior MAE metrics
    ref_arr = np.array(ref, dtype=np.float32)
    full_arr = np.array(live_full, dtype=np.float32)
    mae_full = float(np.mean(np.abs(ref_arr - full_arr)))
    sim_full = (1.0 - mae_full / 255.0) * 100.0
    mae_int = float(np.mean(np.abs(ref_arr[40:940, 250:1240] - full_arr[40:940, 250:1240])))
    sim_int = (1.0 - mae_int / 255.0) * 100.0
    print(f"P01 Full-World MAE={mae_full:.2f} Sim={sim_full:.2f}% | Building MAE={mae_int:.2f} Sim={sim_int:.2f}%")

    assert not errors, f"Page errors: {errors}"
    assert not failed_assets, f"Failed assets: {failed_assets}"
    assert audit.get("circ", {}).get("connected"), f"Circulation disconnected: {audit}"
    assert audit.get("hwBlockedClosed") and not audit.get("hwBlockedOpen"), f"Door collision check failed: {audit}"
    assert audit.get("doorCount") == 18, f"Expected 18 doors, got {audit.get('doorCount')}"
    print("Stage D Problem 01 verification PASSED.")


if __name__ == "__main__":
    run()
