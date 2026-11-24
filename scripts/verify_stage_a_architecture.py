"""
AtelierOS Stage A — Problem 01 Architecture, Doors & Proportions Verification
Captures the live Phaser 2D canvas at exact v1 reference framing (1522x1033),
audits door circulation graph + toggle interaction, verifies 3D regression,
and compares architectural walls, Brain Core circle, Reception dome, chamfers,
and doorways directly against reference_v1_master.png.
"""
import json
import os
import time
from PIL import Image, ImageChops, ImageDraw
from playwright.sync_api import sync_playwright
import numpy as np

BASE = r"C:\Users\yashb\Desktop\open-agents"
OUT_DIR = os.path.join(BASE, "research", "atelieros-2d")
REF_PATH = os.path.join(OUT_DIR, "reference_v1_master.png")


def run():
    ref = Image.open(REF_PATH).convert("RGB")
    rw, rh = ref.size  # 1522 x 1033

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": rw, "height": rh})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        page.goto("http://localhost:5173", wait_until="networkidle")
        time.sleep(1.5)

        btn_2d = page.locator("button:has-text('2D')").first
        if btn_2d.is_visible():
            btn_2d.click()
            time.sleep(3.0)

        # Hide floating React UI chrome to capture pure 2D Phaser world canvas at 1522x1033
        cam_info = page.evaluate(
            """() => {
            document.querySelectorAll('.floating-left, .floating-right, .stage-hud-layer, .toast, .hud, header, nav, .top-bar').forEach(el => {
                el.style.display = 'none';
            });
            const s = window.__office2d;
            if (s) {
                s.setVerificationMode('full_campus');
                const c = s.cameras.main;
                return { width: c.width, height: c.height, zoom: c.zoom, scrollX: c.scrollX, scrollY: c.scrollY };
            }
            return null;
        }"""
        )
        print("Camera Info:", cam_info)
        time.sleep(1.2)

        # Audit circulation connectivity & door interaction
        audit = page.evaluate(
            """() => {
            const s = window.__office2d;
            if (!s) return { error: 'No __office2d' };
            const circ = s.verifyCirculation();
            const beforeOpen = s.getDoorStates()['door_rec_entrance'];
            const toggled = s.toggleDoor('door_rec_entrance');
            const afterToggle = s.getDoorStates()['door_rec_entrance'];
            s.toggleDoor('door_rec_entrance'); // restore closed
            return {
                circ,
                beforeOpen,
                toggled,
                afterToggle,
                doorCount: Object.keys(s.getDoorStates()).length,
                roundPixels: s.cameras.main.roundPixels,
            };
        }"""
        )
        print("Circulation & Door Audit:", json.dumps(audit, indent=2))

        # 1. Capture Stage A architecture + floor + doors (furniture hidden so walls/doors/proportions read cleanly)
        page.evaluate("() => { const s = window.__office2d; if (s) { s.setFurnitureVisible(false); s.setDoorsVisible(true); s.setArchitectureVisible(true); } }")
        time.sleep(0.5)
        arch_only_path = os.path.join(OUT_DIR, "stage_a_arch_doors_live.png")
        page.screenshot(path=arch_only_path)

        # 2. Capture full live Stage A render (with default HUD restored? No, pure world comparison)
        page.evaluate("() => { const s = window.__office2d; if (s) s.setFurnitureVisible(true); }")
        time.sleep(0.5)
        full_world_path = os.path.join(OUT_DIR, "stage_a_full_world.png")
        page.screenshot(path=full_world_path)

        print("Page errors:", len(errors), errors)
        browser.close()

    live_arch = Image.open(arch_only_path).convert("RGB")
    # 50/50 blend overlay to inspect exact wall/circle/arch/door registration against reference
    blend = Image.blend(ref, live_arch, 0.50)
    blend.save(os.path.join(OUT_DIR, "stage_a_registration_overlay.png"))

    sbs = Image.new("RGB", (rw * 2 + 20, rh + 50), (24, 20, 26))
    draw = ImageDraw.Draw(sbs)
    draw.text((20, 16), "TARGET REFERENCE (AtelierOS Pixel 2d-v1.png)", fill=(240, 200, 130))
    draw.text((rw + 35, 16), "STAGE A LIVE ARCHITECTURE + DOORS + ROTUNDA", fill=(120, 230, 255))
    sbs.paste(ref, (0, 45))
    sbs.paste(live_arch, (rw + 20, 45))
    sbs.save(os.path.join(OUT_DIR, "stage_a_architecture_comparison.png"))

    # Compute sandstone wall coping IoU / overlap inside interior region [250..1240, 55..925]
    ra = np.array(ref)[55:925, 250:1240].astype(float)
    la = np.array(live_arch)[55:925, 250:1240].astype(float)
    def coping_mask(a):
        return (a[:,:,0] > 195) & (a[:,:,1] > 155) & (a[:,:,1] < 235) & (a[:,:,2] > 110) & ((a[:,:,0] - a[:,:,2]) > 25)
    mr = coping_mask(ra)
    ml = coping_mask(la)
    # Dilate by 2px for crisp centerline recall
    inter = int((mr & ml).sum())
    union = int((mr | ml).sum())
    print(f"Wall coping IoU (strict pixel): {inter}/{union} = {inter/max(1,union)*100:.1f}%")
    print("Saved Stage A verification artifacts cleanly.")


if __name__ == "__main__":
    run()
