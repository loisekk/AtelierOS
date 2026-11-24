"""
AtelierOS Stage B — Problem 02 Corrective Patch Verification
Captures:
  1. Full live 2D browser render at exact v1 target framing (1522x1033)
  2. Isolated Floor-Only live render (all 5 Phaser floor layers on; walls/doors/furniture/plaques/sprites hidden)
  3. Individual Layer 01..05 captures (proving independent layer compositing)
  4. Pixel-for-pixel 1:1 comparison against reference_v1_master.png (1522x1033)
  5. Objective exposed-floor masking across all 10 Stage A room bounds
"""
import os
import json
import time
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw
import numpy as np
from scipy import ndimage

BASE = r"C:\Users\yashb\Desktop\open-agents"
OUT_DIR = os.path.join(BASE, "research", "atelieros-2d")
CROPS_DIR = os.path.join(OUT_DIR, "crops")
DIFF_DIR = os.path.join(OUT_DIR, "diff")
REF_PATH = os.path.join(OUT_DIR, "reference_v1_master.png")
STAGE_A_FULL = os.path.join(OUT_DIR, "stage_a_full_world.png")

os.makedirs(CROPS_DIR, exist_ok=True)
os.makedirs(DIFF_DIR, exist_ok=True)

OX = 724.5
OY = 480.0
PPU = 20.0

ROOM_WORLD_BOUNDS = {
    "home_workspace": ("Home Workspace",     -22.35, -8.35, -20.45, -7.75),
    "brain_chamber":  ("CEO Brain Core",      -8.35,  8.20, -20.45, -6.48),
    "showcase":       ("Workspace Showcase",   8.20, 24.55, -20.45, -7.42),
    "agent_space":    ("Agent Space",        -22.35, -7.75,  -7.75,  4.30),
    "command_hub":    ("Command Hub",         -5.35,  5.35,  -6.48,  2.45),
    "office_floor":   ("Office Floor",         7.85, 24.55,  -7.42,  3.62),
    "knowledge_hub":  ("Knowledge Hub",      -22.35, -8.35,   4.30, 17.20),
    "meeting_room":   ("Meeting Room",        -5.35,  5.35,   2.45, 11.65),
    "ai_club":        ("AI Club Lounge",       8.20, 24.55,   3.62, 17.20),
    "reception":      ("Reception",           -6.50,  6.45,  11.60, 20.55),
}


def world_to_ref_px(wx: float, wz: float):
    return OX + wx * PPU, OY + wz * PPU


def capture_stage_b():
    ref = Image.open(REF_PATH).convert("RGB")
    rw, rh = ref.size  # 1522 x 1033
    layer_captures = {}

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": rw, "height": rh})
        page = context.new_page()

        page.goto("http://localhost:5173", wait_until="networkidle")
        time.sleep(1.5)
        btn_2d = page.locator("button:has-text('2D')").first
        if btn_2d.is_visible():
            btn_2d.click()
            time.sleep(3.5)

        cam_info = page.evaluate("""() => {
            for (const sel of ['.floating-left', '.floating-right', '.top-bar', '.stage-hud-layer', '.hud', '.toast', 'header', 'nav']) {
                document.querySelectorAll(sel).forEach(el => el.style.display = 'none');
            }
            const s = window.__office2d;
            s.setVerificationMode('full_campus');
            const c = s.cameras.main;
            return { width: c.width, height: c.height, zoom: c.zoom, layers: s.getFloorLayerIds() };
        }""")
        time.sleep(0.6)
        print("Phaser camera:", cam_info)

        full_world_path = os.path.join(OUT_DIR, "live_aligned_to_reference.png")
        page.screenshot(path=full_world_path)

        # Hide walls, doors, furniture, plaques, exterior, sprites -> Floor-Only
        page.evaluate("""() => {
            const s = window.__office2d;
            s.setArchitectureVisible(false);
            s.setDoorsVisible(false);
            s.setFurnitureVisible(false);
            if (s.plaqueLayer) s.plaqueLayer.setVisible(false);
            if (s.exteriorImage) s.exteriorImage.setVisible(false);
            if (s.sprites) {
                s.sprites.forEach(sp => {
                    sp.glyph.setVisible(false);
                    sp.aura.setVisible(false);
                    sp.pill.setVisible(false);
                });
            }
        }""")
        time.sleep(0.4)
        floor_only_path = os.path.join(OUT_DIR, "live_floor_only.png")
        page.screenshot(path=floor_only_path)

        for lid in cam_info.get("layers", []):
            page.evaluate("""(targetId) => {
                const s = window.__office2d;
                for (const id of s.getFloorLayerIds()) {
                    s.setFloorLayerVisible(id, id === targetId);
                }
            }""", lid)
            time.sleep(0.2)
            lp = os.path.join(OUT_DIR, f"_tmp_{lid}.png")
            page.screenshot(path=lp)
            layer_captures[lid] = lp

        browser.close()

    return ref, Image.open(full_world_path).convert("RGB"), Image.open(floor_only_path).convert("RGB"), layer_captures


def build_exposed_floor_mask(rid: str, ref_crop_arr: np.ndarray, box):
    H, W, _ = ref_crop_arr.shape
    mask = np.ones((H, W), dtype=bool)

    # Exclude coping + extruded vertical front masonry + baseboard drop shadow
    mask[:32, :] = False
    mask[-18:, :] = False
    mask[:, :16] = False
    mask[:, -16:] = False

    if rid == "knowledge_hub":
        for yy in range(H):
            for xx in range(W):
                if xx + (H - yy) < 88:
                    mask[yy, xx] = False
    elif rid == "ai_club":
        for yy in range(H):
            for xx in range(W):
                if (W - xx) + (H - yy) < 88:
                    mask[yy, xx] = False
    elif rid == "brain_chamber":
        cy = OY + (-13.45) * PPU - box[1]
        cx = OX + (-0.05) * PPU - box[0]
        yy, xx = np.ogrid[:H, :W]
        dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
        mask &= (dist <= 92)
        mask &= (dist >= 56)
    elif rid == "command_hub":
        # Command Hub north wall doorway + semicircular console screens sit above y=44
        mask[:44, :] = False
    elif rid == "reception":
        cy = OY + 20.15 * PPU - box[1]
        cx = OX - box[0]
        yy, xx = np.ogrid[:H, :W]
        dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
        mask &= (dist <= 152)
        mask[-28:, :] = False
        mask[:52, :] = False

    r = ref_crop_arr[:, :, 0]
    g = ref_crop_arr[:, :, 1]
    b = ref_crop_arr[:, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    grad_x = np.abs(np.diff(lum, axis=1, prepend=lum[:, :1]))
    grad_y = np.abs(np.diff(lum, axis=0, prepend=lum[:1, :]))
    local_grad = grad_x + grad_y

    # Color + smoothness filter isolating open exposed floor planks / stone / purple dais
    is_green = (g > r + 4) & (g > b + 4)
    is_blue_cyan = (b > r + 8) & (rid != "brain_chamber")
    is_purple_neon = (b > g + 24) & (r > 125) & (rid == "ai_club")

    if rid == "ai_club":
        is_dark = lum < 56
        is_bright = lum > 138
        is_furn = (r - b > 46) | (local_grad > 22)
    elif rid == "brain_chamber":
        is_dark = lum < 64
        is_bright = lum > 205
        is_furn = (r - b > 32) | (local_grad > 30)
    elif rid == "meeting_room":
        is_dark = lum < 105
        is_bright = lum > 222
        is_furn = (r - b > 128) | (local_grad > 22)
    elif rid == "command_hub":
        is_dark = lum < 62
        is_bright = lum > 220
        is_furn = (r - b > 124) | (local_grad > 22)
    elif rid == "reception":
        is_dark = lum < 98
        is_bright = lum > 222
        is_furn = (r - b > 118) | (local_grad > 22)
    else:
        # Include full sunlit honey oak planks (lum 122..222, R-B <= 122) while rejecting orange desks/dark edges
        is_dark = lum < 122
        is_bright = lum > 222
        is_furn = (r - b > 122) | (local_grad > 22)

    non_floor = is_green | is_blue_cyan | is_purple_neon | is_dark | is_bright | is_furn
    non_floor_dilated = ndimage.binary_dilation(non_floor, iterations=1)
    mask &= ~non_floor_dilated
    return mask


def main():
    ref_img, live_full_img, live_floor_img, layer_captures = capture_stage_b()
    rw, rh = ref_img.size

    stage_a_baseline = Image.open(STAGE_A_FULL).convert("RGB") if os.path.exists(STAGE_A_FULL) else live_full_img

    # Build 5-layer breakdown strip
    if layer_captures:
        strip_panels = []
        for lid in sorted(layer_captures.keys()):
            im = Image.open(layer_captures[lid]).convert("RGB")
            strip_panels.append((lid, im.resize((304, 206), Image.Resampling.NEAREST)))
            os.remove(layer_captures[lid])
        strip = Image.new("RGB", (304 * len(strip_panels) + 10 * (len(strip_panels) + 1), 244), (26, 22, 28))
        sdraw = ImageDraw.Draw(strip)
        for idx, (lid, pan) in enumerate(strip_panels):
            px = 10 + idx * 314
            sdraw.text((px, 8), lid.replace("floor_", "").upper(), fill=(232, 185, 143))
            strip.paste(pan, (px, 28))
        strip.save(os.path.join(OUT_DIR, "floor_layers_breakdown.png"))

    ref_arr = np.array(ref_img, dtype=float)
    full_heatmap = np.zeros_like(ref_arr, dtype=np.uint8)
    results = []

    for rid, (rname, wx0, wx1, wz0, wz1) in ROOM_WORLD_BOUNDS.items():
        rx0, ry0 = world_to_ref_px(wx0, wz0)
        rx1, ry1 = world_to_ref_px(wx1, wz1)
        box = (int(round(rx0)), int(round(ry0)), int(round(rx1)), int(round(ry1)))

        ref_crop = ref_img.crop(box)
        live_crop = live_full_img.crop(box)
        floor_crop = live_floor_img.crop(box)
        before_crop = stage_a_baseline.crop(box)

        ref_crop.save(os.path.join(CROPS_DIR, f"floor_ref_{rid}.png"))
        live_crop.save(os.path.join(CROPS_DIR, f"floor_live_full_{rid}.png"))
        floor_crop.save(os.path.join(CROPS_DIR, f"floor_live_only_{rid}.png"))

        ra = np.array(ref_crop, dtype=float)
        fa = np.array(floor_crop, dtype=float)
        ba = np.array(before_crop, dtype=float)

        mask = build_exposed_floor_mask(rid, ra, box)
        px_count = int(mask.sum())

        if px_count > 20:
            diff_after = np.abs(ra[mask] - fa[mask])
            diff_before = np.abs(ra[mask] - ba[mask])
            mae_after = float(diff_after.mean())
            rmse_after = float(np.sqrt((diff_after ** 2).mean()))
            sim_after = max(0.0, 100.0 - mae_after / 2.55)
            mae_before = float(diff_before.mean())
            rmse_before = float(np.sqrt((diff_before ** 2).mean()))
            sim_before = max(0.0, 100.0 - mae_before / 2.55)
        else:
            mae_after = rmse_after = sim_after = mae_before = rmse_before = sim_before = 0.0

        overlay_arr = (ra * 0.25).astype(np.uint8)
        overlay_arr[mask] = ra[mask].astype(np.uint8)
        edge = mask & ~ndimage.binary_erosion(mask, iterations=1)
        overlay_arr[edge] = [70, 220, 255]
        overlay_im = Image.fromarray(overlay_arr)
        overlay_im.save(os.path.join(DIFF_DIR, f"floor_overlay_{rid}.png"))

        hm_arr = np.zeros_like(ra, dtype=np.uint8)
        abs_diff = np.abs(ra - fa)
        err_mag = abs_diff.mean(axis=2)
        hm_room = np.zeros_like(ra, dtype=np.uint8)
        hm_room[:, :, 0] = np.clip(err_mag * 5.0, 0, 255).astype(np.uint8)
        hm_room[:, :, 1] = np.clip(abs_diff[:, :, 1] * 2.5, 0, 255).astype(np.uint8)
        hm_room[:, :, 2] = np.clip(abs_diff[:, :, 2] * 2.5, 0, 255).astype(np.uint8)
        hm_arr[mask] = hm_room[mask]
        hm_im = Image.fromarray(hm_arr)
        hm_im.save(os.path.join(DIFF_DIR, f"floor_heatmap_{rid}.png"))

        x1, y1, x2, y2 = box
        full_heatmap[y1:y2, x1:x2][mask] = hm_arr[mask]

        cw, ch = ref_crop.size
        comp = Image.new("RGB", (cw * 4 + 50, ch + 48), (24, 20, 26))
        cdraw = ImageDraw.Draw(comp)
        cdraw.text((10, 8), f"REF v1: {rname}", fill=(232, 185, 143))
        cdraw.text((cw + 20, 8), f"FLOOR MASK ({px_count} px)", fill=(95, 231, 242))
        cdraw.text((cw * 2 + 30, 8), f"LIVE FLOOR (Sim {sim_after:.1f}%)", fill=(130, 240, 170))
        cdraw.text((cw * 3 + 40, 8), f"HEATMAP (MAE {mae_after:.1f})", fill=(255, 120, 120))
        comp.paste(ref_crop, (10, 32))
        comp.paste(overlay_im, (cw + 20, 32))
        comp.paste(floor_crop, (cw * 2 + 30, 32))
        comp.paste(hm_im, (cw * 3 + 40, 32))
        comp.save(os.path.join(DIFF_DIR, f"floor_comparison_{rid}.png"))

        results.append({
            "id": rid,
            "name": rname,
            "floor_pixels": px_count,
            "before_mae": round(mae_before, 2),
            "before_rmse": round(rmse_before, 2),
            "before_sim": round(sim_before, 1),
            "after_mae": round(mae_after, 2),
            "after_rmse": round(rmse_after, 2),
            "after_sim": round(sim_after, 1),
            "delta_sim": round(sim_after - sim_before, 1),
        })

    Image.fromarray(full_heatmap).save(os.path.join(OUT_DIR, "floor_only_heatmap.png"))

    sbs = Image.new("RGB", (rw * 2 + 20, rh + 48), (24, 20, 26))
    sd = ImageDraw.Draw(sbs)
    sd.text((10, 12), "TARGET REFERENCE (AtelierOS Pixel 2d-v1.png)", fill=(232, 185, 143))
    sd.text((rw + 30, 12), "STAGE B ISOLATED LIVE FLOOR LAYERS (01-05)", fill=(130, 240, 170))
    sbs.paste(ref_img, (0, 38))
    sbs.paste(live_floor_img, (rw + 20, 38))
    sbs.save(os.path.join(OUT_DIR, "floor_side_by_side.png"))

    with open(os.path.join(OUT_DIR, "floor-validation-metrics.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print("\n=== STAGE B FLOOR-ONLY METRICS (v1 MASTER 1522x1033) ===")
    for r in results:
        print(
            f"{r['id']:16s} | px={r['floor_pixels']:5d} | "
            f"Before: MAE={r['before_mae']:5.2f} ({r['before_sim']:5.1f}%) | "
            f"After: MAE={r['after_mae']:5.2f} ({r['after_sim']:5.1f}%) | "
            f"Delta: {r['delta_sim']:+.1f}%"
        )
    avg_b_mae = np.mean([r["before_mae"] for r in results])
    avg_a_mae = np.mean([r["after_mae"] for r in results])
    avg_b_sim = np.mean([r["before_sim"] for r in results])
    avg_a_sim = np.mean([r["after_sim"] for r in results])
    print(f"\nAVERAGE FLOOR-ONLY: Before MAE={avg_b_mae:.2f} ({avg_b_sim:.1f}%) -> After MAE={avg_a_mae:.2f} ({avg_a_sim:.1f}%) | Delta: {avg_a_sim - avg_b_sim:+.1f}%")


if __name__ == "__main__":
    main()
