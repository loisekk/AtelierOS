"""
AtelierOS Problem 02/07 — Floor-Only & Layer-by-Layer Visual Validation
Captures:
  1. Full live 2D browser render (1920x940)
  2. Isolated Floor-Only live render (all 5 Phaser floor layers on, walls/furniture/plaques/sprites hidden)
  3. Individual Layer 01..05 captures (proving independent layer management)
  4. Exact world-to-reference pixel alignment onto reference_central_viewport.png (700x696)
  5. Objective exposed-floor masking (excluding furniture, characters, walls, pillars, plaques, nav)
  6. Room-by-room Before (Problem 01) vs After (Problem 02) floor-only metrics, overlays, and heatmaps
"""
import os
import json
import time
from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops, ImageDraw
import numpy as np
from scipy import ndimage

BASE = r"C:\Users\yashb\Desktop\open-agents"
OUT_DIR = os.path.join(BASE, "research", "atelieros-2d")
CROPS_DIR = os.path.join(OUT_DIR, "crops")
DIFF_DIR = os.path.join(OUT_DIR, "diff")
P01_BASELINE = r"C:\Users\yashb\.gemini\antigravity\brain\614dc97e-c436-499e-b95b-fcf6e1f3f1c1\scratch\problem01_live_central_viewport.png"
REF_PATH = os.path.join(OUT_DIR, "reference_central_viewport.png")

os.makedirs(CROPS_DIR, exist_ok=True)
os.makedirs(DIFF_DIR, exist_ok=True)

# Reference building bounds in reference_central_viewport.png (700x696)
# Matching research/atelieros-2d/reference-geometry-analysis.md:
# World BOUNDS_2D = [-22.7, 22.7] x [-19.4, 19.4]
# Reference building outer walls = X in [38, 675], Y in [56, 600]
REF_BX0, REF_BX1 = 38.0, 675.0
REF_BY0, REF_BY1 = 56.0, 600.0
WORLD_X0, WORLD_X1 = -22.7, 22.7
WORLD_Z0, WORLD_Z1 = -19.4, 19.4

ROOM_WORLD_BOUNDS = {
    "home_workspace": ("Home Workspace", -22.7, -8.4, -19.4, -7.0),
    "brain_chamber":  ("CEO Brain Core", -6.4,   6.4, -19.4, -6.6),
    "showcase":       ("Workspace Showcase", 8.4, 22.7, -19.4, -7.0),
    "agent_space":    ("Agent Space", -22.7, -8.4, -6.6, 4.4),
    "command_hub":    ("Command Hub", -6.4,  6.4, -6.6, 2.7),
    "office_floor":   ("Office Floor", 8.4, 22.7, -6.6, 4.4),
    "knowledge_hub":  ("Knowledge Hub", -22.7, -8.4, 4.6, 19.4),
    "meeting_room":   ("Meeting Room", -6.4,  6.4, 3.0, 12.1),
    "ai_club":        ("AI Club Lounge", 8.4, 22.7, 4.6, 19.4),
    "reception":      ("Reception", -6.4, 6.4, 12.3, 19.4),
}

def world_to_ref_px(wx, wz):
    rx = REF_BX0 + (wx - WORLD_X0) / (WORLD_X1 - WORLD_X0) * (REF_BX1 - REF_BX0)
    ry = REF_BY0 + (wz - WORLD_Z0) / (WORLD_Z1 - WORLD_Z0) * (REF_BY1 - REF_BY0)
    return rx, ry

# Capture live full + floor-only + individual floor layers from Phaser
layer_captures = {}
cam_info = {"width": 1920, "height": 940, "zoom": 22.38095}

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(viewport={"width": 1920, "height": 940})
    page = context.new_page()

    page.goto("http://localhost:5173", wait_until="networkidle")
    time.sleep(2)
    btn_2d = page.locator("button:has-text('2D')").first
    if btn_2d.is_visible():
        btn_2d.click()
        time.sleep(4)
    time.sleep(2)

    # Read exact Phaser camera info
    cam_info = page.evaluate("""() => {
        const s = window.__office2d;
        const c = s.cameras.main;
        return { width: c.width, height: c.height, zoom: c.zoom, layers: s.getFloorLayerIds() };
    }""")
    print("Phaser camera:", cam_info)

    # 1. Full 2D screenshot
    full_path = os.path.join(OUT_DIR, "live_2d_rendered.png")
    page.screenshot(path=full_path)

    # Hide React floating panels & HUD so we capture unobstructed canvas for aligned floor validation
    page.evaluate("""() => {
        for (const sel of ['.floating-left', '.floating-right', '.top-bar', '.stage-hud-layer', '.hud', 'header']) {
            document.querySelectorAll(sel).forEach(el => el.style.display = 'none');
        }
    }""")
    time.sleep(0.3)
    unobstructed_full_path = os.path.join(OUT_DIR, "live_full_unobstructed.png")
    page.screenshot(path=unobstructed_full_path)

    # 2. Hide walls, furniture, plaques, brain, sprites -> Floor-Only (all 5 layers visible)
    page.evaluate("""() => {
        const s = window.__office2d;
        s.setArchitectureVisible(false);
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
    time.sleep(0.3)
    floor_only_full_path = os.path.join(OUT_DIR, "live_floor_only_raw.png")
    page.screenshot(path=floor_only_full_path)

    # 3. Capture each of the 5 individual floor layers independently
    layer_ids = cam_info.get("layers", [])
    for lid in layer_ids:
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

def align_live_image_to_ref(img, offset_x=0.0, offset_y=0.0, cam_w=1920.0, cam_h=940.0, zoom=22.38095):
    """Maps world BOUNDS_2D in a live screenshot (with optional prior crop offset) onto REF_BX0..REF_BX1 x REF_BY0..REF_BY1 in 700x696."""
    # Center of world (0,0) in full 1920x940 is (cam_w/2, cam_h/2)
    cx = cam_w / 2.0 - offset_x
    cy = cam_h / 2.0 - offset_y
    src_x0 = cx + WORLD_X0 * zoom
    src_x1 = cx + WORLD_X1 * zoom
    src_y0 = cy + WORLD_Z0 * zoom
    src_y1 = cy + WORLD_Z1 * zoom

    # Scale factors from source to ref
    sx = (REF_BX1 - REF_BX0) / (src_x1 - src_x0)
    sy = (REF_BY1 - REF_BY0) / (src_y1 - src_y0)

    # Affine transform mapping ref pixel (rx, ry) -> source pixel (px, py)
    # px = src_x0 + (rx - REF_BX0) / sx
    inv_sx = 1.0 / sx
    inv_sy = 1.0 / sy
    tx = src_x0 - REF_BX0 * inv_sx
    ty = src_y0 - REF_BY0 * inv_sy
    return img.transform((700, 696), Image.Transform.AFFINE, (inv_sx, 0.0, tx, 0.0, inv_sy, ty), resample=Image.Resampling.BILINEAR)

ref_img = Image.open(REF_PATH).convert("RGB")
ref_arr = np.array(ref_img, dtype=float)

live_full_raw = Image.open(unobstructed_full_path).convert("RGB")
live_floor_raw = Image.open(floor_only_full_path).convert("RGB")

zoom = float(cam_info["zoom"])
cam_w = float(cam_info["width"])
cam_h = float(cam_info["height"])

live_full_aligned = align_live_image_to_ref(live_full_raw, 0, 0, cam_w, cam_h, zoom)
live_floor_aligned = align_live_image_to_ref(live_floor_raw, 0, 0, cam_w, cam_h, zoom)
live_full_aligned.save(os.path.join(OUT_DIR, "live_aligned_to_reference.png"))
live_floor_aligned.save(os.path.join(OUT_DIR, "live_floor_only.png"))

# Also align Problem 01 baseline (cropped at 280, 70 from 1920x940 with same camera zoom)
p01_raw = Image.open(P01_BASELINE).convert("RGB")
p01_aligned = align_live_image_to_ref(p01_raw, offset_x=280.0, offset_y=70.0, cam_w=1920.0, cam_h=940.0, zoom=1920.0 / 49.0 if (1920.0/49.0 < 940.0/42.0) else 940.0/42.0)
p01_aligned.save(os.path.join(OUT_DIR, "_tmp_p01_aligned.png"))

# Build 5-layer visual strip
if layer_captures:
    strip_panels = []
    for lid in sorted(layer_captures.keys()):
        im = align_live_image_to_ref(Image.open(layer_captures[lid]).convert("RGB"), 0, 0, cam_w, cam_h, zoom)
        strip_panels.append((lid, im.resize((280, 278), Image.Resampling.NEAREST)))
        os.remove(layer_captures[lid])
    strip = Image.new("RGB", (280 * len(strip_panels) + 10 * (len(strip_panels) + 1), 316), (26, 22, 28))
    sdraw = ImageDraw.Draw(strip)
    for idx, (lid, pan) in enumerate(strip_panels):
        px = 10 + idx * 290
        sdraw.text((px, 8), lid.replace("floor_", "").upper(), fill=(232, 185, 143))
        strip.paste(pan, (px, 28))
    strip.save(os.path.join(OUT_DIR, "floor_layers_breakdown.png"))

# ── Exposed Floor Mask Construction per Room ───────────────────────────
# Strictly isolates visible open floor pixels in the reference room crops,
# excluding architectural walls, exterior southern facade, room plaques,
# furniture, plants, monitors, characters, and dark contact outlines.
def build_exposed_floor_mask(rid, ref_crop_arr, x1, y1, x2, y2):
    H, W, _ = ref_crop_arr.shape
    mask = np.ones((H, W), dtype=bool)

    # 1. Exclude architectural wall coping & inner wall faces in reference pixels
    top_pad = 12
    bot_pad = 28 if rid in ("knowledge_hub", "ai_club", "reception") else 10
    left_pad = 12 if rid in ("home_workspace", "agent_space", "knowledge_hub", "command_hub", "meeting_room", "reception") else 10
    right_pad = 22 if rid in ("command_hub", "meeting_room", "reception") else 12
    mask[:top_pad, :] = False
    mask[-bot_pad:, :] = False
    mask[:, :left_pad] = False
    mask[:, -right_pad:] = False

    # 2. Exclude room plaque header banner (top center in reference)
    mask[:40, int(W*0.14):int(W*0.86)] = False

    # 3. Exclude diagonal SW/SE beveled exterior walls & Brain Core rotunda wall
    if rid == "knowledge_hub":
        for yy in range(H):
            for xx in range(W):
                if xx + (H - yy) < 102:
                    mask[yy, xx] = False
    elif rid == "ai_club":
        for yy in range(H):
            for xx in range(W):
                if (W - xx) + (H - yy) < 102:
                    mask[yy, xx] = False
    elif rid == "brain_chamber":
        cy, cx = H * 0.50, W * 0.50
        yy, xx = np.ogrid[:H, :W]
        dist = np.sqrt((xx - cx)**2 + (yy - cy)**2)
        mask &= (dist <= 74)
        mask &= (dist >= 34)

    # 4. Separate exposed floor pixels from furniture, plants, monitors, characters, and dark outlines
    r = ref_crop_arr[:, :, 0]
    g = ref_crop_arr[:, :, 1]
    b = ref_crop_arr[:, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Local smoothness (desks/keyboards/bookshelves/characters have sharp pixel edges)
    grad_x = np.abs(np.diff(lum, axis=1, prepend=lum[:, :1]))
    grad_y = np.abs(np.diff(lum, axis=0, prepend=lum[:1, :]))
    local_grad = grad_x + grad_y

    is_green = (g > r + 5) & (g > b + 4)
    is_blue_cyan = (b > r + 6) & (rid != "brain_chamber")
    is_purple_neon = (b > g + 22) & (r > 110) & (rid == "ai_club")

    if rid == "ai_club":
        is_dark = lum < 56
        is_bright = lum > 135
        is_furniture_orange = (r - b > 38) | (local_grad > 24)
    elif rid == "brain_chamber":
        is_dark = lum < 55
        is_bright = lum > 195
        is_furniture_orange = (r - b > 32) | (local_grad > 36)
    elif rid == "meeting_room":
        is_dark = lum < 68
        is_bright = lum > 186
        is_furniture_orange = (r - b > 106) | (local_grad > 28)
    elif rid == "command_hub":
        is_dark = lum < 52
        is_bright = lum > 186
        is_furniture_orange = (r - b > 104) | (local_grad > 28)
    elif rid == "reception":
        is_dark = lum < 75
        is_bright = lum > 192
        is_furniture_orange = (r - b > 98) | (local_grad > 28)
    else:
        # Warm wooden floor rooms (Home, Showcase, Agent, Office, Knowledge)
        # Exposed floor wood has lum in [115..185] and R-B in [45..100]; orange desks are R-B > 102 or lum < 115
        is_dark = lum < 112
        is_bright = lum > 185
        is_furniture_orange = (r - b > 102) | (local_grad > 26)

    non_floor = is_green | is_blue_cyan | is_purple_neon | is_dark | is_bright | is_furniture_orange
    non_floor_dilated = ndimage.binary_dilation(non_floor, iterations=1)
    mask &= ~non_floor_dilated

    return mask

# Run room-by-room floor-only audit
live_full_arr = np.array(live_full_aligned, dtype=float)
live_floor_arr = np.array(live_floor_aligned, dtype=float)
p01_arr = np.array(p01_aligned, dtype=float)

full_heatmap = np.zeros_like(ref_arr, dtype=np.uint8)
results = []

for rid, (rname, wx0, wx1, wz0, wz1) in ROOM_WORLD_BOUNDS.items():
    rx0, ry0 = world_to_ref_px(wx0, wz0)
    rx1, ry1 = world_to_ref_px(wx1, wz1)
    box = (int(round(rx0)), int(round(ry0)), int(round(rx1)), int(round(ry1)))

    ref_crop = ref_img.crop(box)
    live_crop = live_full_aligned.crop(box)
    floor_crop = live_floor_aligned.crop(box)
    p01_crop = p01_aligned.crop(box)

    ref_crop.save(os.path.join(CROPS_DIR, f"floor_ref_{rid}.png"))
    live_crop.save(os.path.join(CROPS_DIR, f"floor_live_full_{rid}.png"))
    floor_crop.save(os.path.join(CROPS_DIR, f"floor_live_only_{rid}.png"))

    ra = np.array(ref_crop, dtype=float)
    fa = np.array(floor_crop, dtype=float)
    p1a = np.array(p01_crop, dtype=float)

    mask = build_exposed_floor_mask(rid, ra, *box)
    px_count = int(mask.sum())

    if px_count > 20:
        diff_p02 = np.abs(ra[mask] - fa[mask])
        diff_p01 = np.abs(ra[mask] - p1a[mask])
        mae_after = float(diff_p02.mean())
        rmse_after = float(np.sqrt((diff_p02 ** 2).mean()))
        sim_after = max(0.0, 100.0 - mae_after / 2.55)

        mae_before = float(diff_p01.mean())
        rmse_before = float(np.sqrt((diff_p01 ** 2).mean()))
        sim_before = max(0.0, 100.0 - mae_before / 2.55)
    else:
        mae_after = rmse_after = sim_after = mae_before = rmse_before = sim_before = 0.0

    # Build Floor-Only Overlay (dims excluded non-floor areas to 25% + cyan perimeter on floor pixels)
    overlay_arr = (ra * 0.25).astype(np.uint8)
    overlay_arr[mask] = ra[mask].astype(np.uint8)
    edge = mask & ~ndimage.binary_erosion(mask, iterations=1)
    overlay_arr[edge] = [70, 220, 255]
    overlay_im = Image.fromarray(overlay_arr)
    overlay_im.save(os.path.join(DIFF_DIR, f"floor_overlay_{rid}.png"))

    # Build Floor-Only Heatmap (black outside mask; scaled RGB abs diff inside mask)
    hm_arr = np.zeros_like(ra, dtype=np.uint8)
    abs_diff = np.abs(ra - fa)
    # Amplify error 3x for visual heatmap clarity (red/amber where error exists)
    err_mag = abs_diff.mean(axis=2)
    hm_room = np.zeros_like(ra, dtype=np.uint8)
    hm_room[:, :, 0] = np.clip(err_mag * 5.0, 0, 255).astype(np.uint8)
    hm_room[:, :, 1] = np.clip(abs_diff[:, :, 1] * 2.5, 0, 255).astype(np.uint8)
    hm_room[:, :, 2] = np.clip(abs_diff[:, :, 2] * 2.5, 0, 255).astype(np.uint8)
    hm_arr[mask] = hm_room[mask]
    hm_im = Image.fromarray(hm_arr)
    hm_im.save(os.path.join(DIFF_DIR, f"floor_heatmap_{rid}.png"))

    # Paste into global floor-only heatmap
    x1, y1, x2, y2 = box
    full_heatmap[y1:y2, x1:x2][mask] = hm_arr[mask]

    # 4-panel comparison: REF | FLOOR OVERLAY MASK | LIVE FLOOR-ONLY | FLOOR-ONLY HEATMAP
    rw, rh = ref_crop.size
    comp = Image.new("RGB", (rw * 4 + 50, rh + 48), (24, 20, 26))
    cdraw = ImageDraw.Draw(comp)
    cdraw.text((10, 8), f"REF: {rname}", fill=(232, 185, 143))
    cdraw.text((rw + 20, 8), f"FLOOR MASK ({px_count} px)", fill=(95, 231, 242))
    cdraw.text((rw * 2 + 30, 8), f"LIVE FLOOR (Sim {sim_after:.1f}%)", fill=(130, 240, 170))
    cdraw.text((rw * 3 + 40, 8), f"HEATMAP (MAE {mae_after:.1f})", fill=(255, 120, 120))
    comp.paste(ref_crop, (10, 32))
    comp.paste(overlay_im, (rw + 20, 32))
    comp.paste(floor_crop, (rw * 2 + 30, 32))
    comp.paste(hm_im, (rw * 3 + 40, 32))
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

# Full-building aligned side-by-side: REF | LIVE FULL | LIVE FLOOR-ONLY | FLOOR-ONLY HEATMAP
sbs = Image.new("RGB", (700 * 3 + 40, 696 + 52), (24, 20, 26))
sd = ImageDraw.Draw(sbs)
sd.text((10, 14), "MASTER REFERENCE (AtelierOS Pixel 2d)", fill=(232, 185, 143))
sd.text((720, 14), "LIVE 2D (Problem 01 Arch + Problem 02 Floors)", fill=(100, 210, 255))
sd.text((1430, 14), "ISOLATED LIVE FLOOR LAYERS (01-05)", fill=(130, 240, 170))
sbs.paste(ref_img, (10, 42))
sbs.paste(live_full_aligned, (720, 42))
sbs.paste(live_floor_aligned, (1430, 42))
sbs.save(os.path.join(OUT_DIR, "floor_side_by_side.png"))

# Clean temp files
for tmp in [unobstructed_full_path, floor_only_full_path, os.path.join(OUT_DIR, "_tmp_p01_aligned.png")]:
    if os.path.exists(tmp):
        os.remove(tmp)

with open(os.path.join(OUT_DIR, "floor-validation-metrics.json"), "w", encoding="utf-8") as f:
    json.dump(results, f, indent=2)

print("\n=== FLOOR-ONLY BEFORE vs AFTER METRICS ===")
for r in results:
    print(
        f"{r['id']:16s} | px={r['floor_pixels']:5d} | "
        f"Before: MAE={r['before_mae']:5.2f} ({r['before_sim']:5.1f}%) | "
        f"After: MAE={r['after_mae']:5.2f} ({r['after_sim']:5.1f}%) | "
        f"Delta: {r['delta_sim']:+.1f}%"
    )
avg_before_mae = np.mean([r["before_mae"] for r in results])
avg_after_mae = np.mean([r["after_mae"] for r in results])
avg_before_sim = np.mean([r["before_sim"] for r in results])
avg_after_sim = np.mean([r["after_sim"] for r in results])
print(f"\nAVERAGE FLOOR-ONLY: Before MAE={avg_before_mae:.2f} ({avg_before_sim:.1f}%) -> After MAE={avg_after_mae:.2f} ({avg_after_sim:.1f}%) | Delta: {avg_after_sim - avg_before_sim:+.1f}%")
