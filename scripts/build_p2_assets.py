"""
AtelierOS Phase D / Problem 02 — Pixel-Art Asset Pipeline Builder

Generates:
  1) Pixel-quantized, trunk/canopy-split tree & shrub variants from audited
     selected green Fab designs (#09, #12, #15, #18, #52, #57, #62, #67, #36, #38)
  2) Upgraded AtelierOS signature hero sprites (`p2_*`, `ceo_brain_large.png`,
     `ceo_brain_pulse_sheet.png`, `ai_club_neon.png`) composited cleanly with
     verified LimeZu monitors, lamps, books, mugs, and laptops
  3) Crisp, unclipped 10 Room Architectural Nameplate plaques (`ui/*_plaque.png`)
  4) Grouped visual contact sheets under `research/atelieros-2d/contact-sheets/`
"""
from __future__ import annotations

import glob
import io
import math
import os
import zipfile
import numpy as np
from PIL import Image, ImageDraw, ImageFont

PUB = "client/atelier-planner/public/assets/pixel-world"
FURN_DIR = os.path.join(PUB, "furniture")
EXT_DIR = os.path.join(FURN_DIR, "extracted")
CAMPUS_DIR = os.path.join(PUB, "campus")
EFFECTS_DIR = os.path.join(PUB, "effects")
UI_DIR = os.path.join(PUB, "ui")
SHEETS_DIR = "research/atelieros-2d/contact-sheets"

for d in (FURN_DIR, CAMPUS_DIR, EFFECTS_DIR, UI_DIR, SHEETS_DIR):
    os.makedirs(d, exist_ok=True)

# ── Shared Reference Palette ─────────────────────────────────────────────
INK = (26, 20, 22, 255)
INK_FOLIAGE = (20, 38, 22, 255)
SHADOW_SOFT = (18, 14, 22, 92)
SHADOW_DEEP = (14, 10, 18, 130)

OAK_DARK = (86, 48, 24, 255)
OAK_MID = (146, 84, 38, 255)
OAK_BASE = (186, 114, 54, 255)
OAK_LITE = (214, 143, 74, 255)
OAK_HIGH = (234, 173, 104, 255)

WALNUT_DARK = (54, 29, 18, 255)
WALNUT_MID = (92, 50, 30, 255)
WALNUT_BASE = (128, 72, 42, 255)
WALNUT_LITE = (160, 98, 60, 255)

CREAM_DARK = (116, 94, 76, 255)
CREAM_MID = (176, 148, 120, 255)
CREAM_BASE = (216, 190, 158, 255)
CREAM_HIGH = (242, 224, 198, 255)

SLATE_DARK = (32, 34, 44, 255)
SLATE_MID = (58, 62, 76, 255)
SLATE_LITE = (92, 98, 116, 255)

MON_BG = (14, 28, 52, 255)
MON_DARK = (22, 64, 118, 255)
MON_CYAN = (46, 142, 228, 255)
MON_GLOW = (112, 212, 255, 255)
MON_WHITE = (208, 246, 255, 255)


def hash2(x: int, y: int, seed: int = 0) -> float:
    n = (x * 374761393 + y * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    n = (n ^ (n >> 13)) * 1274126177 & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def px_outline(img: Image.Image, outline_col=INK) -> Image.Image:
    w, h = img.size
    src = img.load()
    out = img.copy()
    dst = out.load()
    for y in range(h):
        for x in range(w):
            if src[x, y][3] == 0:
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and src[nx, ny][3] > 200:
                        dst[x, y] = outline_col
                        break
    return out


def load_prop(name: str) -> Image.Image:
    p = os.path.join(EXT_DIR, f"{name}.png")
    if not os.path.exists(p):
        p = os.path.join(FURN_DIR, f"{name}.png")
    return Image.open(p).convert("RGBA")


def draw_wood_desk(w: int, h: int, top=OAK_BASE, lite=OAK_LITE, mid=OAK_MID, dark=OAK_DARK, high=OAK_HIGH) -> Image.Image:
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([2, h - 5, w - 2, h - 1], fill=SHADOW_SOFT)
    d.rectangle([2, 2, w - 3, h - 6], fill=dark)
    d.rectangle([3, 3, w - 4, h - 11], fill=top)
    d.line([(3, 3), (w - 4, 3)], fill=high)
    d.line([(3, 4), (w - 4, 4)], fill=lite)
    px = im.load()
    for y in range(5, h - 11):
        if y % 3 == 0:
            for x in range(4, w - 4):
                if hash2(x // 4, y, 13) > 0.62:
                    px[x, y] = lite
                elif hash2(x // 3, y, 29) > 0.88:
                    px[x, y] = mid
    # Front bevel apron + drawers
    d.rectangle([3, h - 10, w - 4, h - 6], fill=mid)
    d.line([(3, h - 10), (w - 4, h - 10)], fill=dark)
    for dx in (7, w - 19):
        if w >= 48 and dx > 4 and dx + 10 < w - 4:
            d.rectangle([dx, h - 9, dx + 10, h - 7], fill=dark)
            d.point((dx + 5, h - 8), fill=high)
    d.rectangle([5, h - 6, 9, h - 3], fill=dark)
    d.rectangle([w - 10, h - 6, w - 6, h - 3], fill=dark)
    return px_outline(im, INK)


def draw_monitor(w: int, h: int, bg=MON_DARK, bar=MON_GLOW, facing_south=True, accent=MON_CYAN) -> Image.Image:
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([w // 2 - 4, h - 4, w // 2 + 4, h - 2], fill=SLATE_MID)
    d.rectangle([w // 2 - 2, h - 6, w // 2 + 2, h - 3], fill=SLATE_DARK)
    d.rectangle([1, 1, w - 2, h - 5], fill=SLATE_DARK)
    d.rectangle([2, 2, w - 3, h - 6], fill=SLATE_MID)
    if facing_south:
        d.rectangle([3, 3, w - 4, h - 7], fill=bg)
        for yy in range(4, h - 8, 2):
            lw = max(3, int((w - 8) * (0.4 + 0.48 * hash2(yy, w, 17))))
            d.line([(4, yy), (4 + lw, yy)], fill=MON_WHITE if yy == 4 else (bar if yy % 4 == 0 else accent))
    else:
        d.rectangle([3, 3, w - 4, h - 7], fill=SLATE_LITE)
        d.rectangle([w // 2 - 2, 4, w // 2 + 2, h - 8], fill=SLATE_MID)
    return px_outline(im, INK)


def draw_keyboard_mouse(im: Image.Image, x: int, y: int) -> None:
    d = ImageDraw.Draw(im)
    d.rectangle([x, y, x + 13, y + 4], fill=(42, 46, 58, 255), outline=INK)
    d.line([(x + 2, y + 2), (x + 11, y + 2)], fill=(186, 194, 212, 255))
    d.rectangle([x + 16, y + 1, x + 19, y + 4], fill=(64, 70, 84, 255), outline=INK)


# ═══════════════════════════════════════════════════════════════════════════
# 1. SELECTED FAB 100 FANTASY TREES -> CRISP PIXEL-ART TRUNK + CANOPY SPLIT
# ═══════════════════════════════════════════════════════════════════════════
FOLIAGE_RAMP = [
    (26, 62, 26),    # deep shadow
    (46, 108, 36),   # mid dark
    (76, 152, 44),   # emerald base
    (122, 196, 54),  # sunlit lime
    (168, 226, 78),  # top highlight
]
BLOSSOM_RAMP = [
    (164, 44, 58),
    (228, 72, 86),
    (248, 128, 136),
]
BARK_RAMP = [
    (68, 38, 22),
    (108, 62, 32),
    (148, 88, 46),
    (184, 118, 64),
]


def _nearest_palette(rgb: tuple[int, int, int], pal: list[tuple[int, int, int]]) -> tuple[int, int, int, int]:
    best = pal[0]
    best_d = 1e12
    for p in pal:
        d = (rgb[0] - p[0]) ** 2 + (rgb[1] - p[1]) ** 2 + (rgb[2] - p[2]) ** 2
        if d < best_d:
            best_d = d
            best = p
    return (*best, 255)


def pixelize_fab_tree_or_shrub(raw: Image.Image, target_h: int, is_shrub: bool = False) -> tuple[Image.Image, Image.Image | None]:
    bb = raw.getbbox()
    if bb:
        raw = raw.crop(bb)
    w, h = raw.size
    tw = max(1, round(w * (target_h / h)))
    small = raw.resize((tw, target_h), Image.Resampling.BILINEAR)
    arr = np.array(small)

    # Quantize with pixel clustering (step=2 micro-clusters preserve chunky pixel art feel)
    quant = np.zeros((target_h + 2, tw + 2, 4), dtype=np.uint8)
    for y in range(target_h):
        for x in range(tw):
            r, g, b, a = int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]), int(arr[y, x, 3])
            if a < 115:
                continue
            # Detect blossom reds on #38, bark browns only in trunk column/lower zone, else lush green foliage
            in_trunk_zone = (not is_shrub) and (
                (y >= int(target_h * 0.57) and abs(x - tw // 2) <= max(6, int(tw * 0.16)))
                or (y >= int(target_h * 0.65) and r > g + 8)
            )
            if is_shrub and r > g + 25 and r > 120:
                col = _nearest_palette((r, g, b), BLOSSOM_RAMP)
            elif in_trunk_zone or (is_shrub and y >= int(target_h * 0.78) and r > g + 10):
                lum = 0.299 * r + 0.587 * g + 0.114 * b
                idx = min(3, max(0, int((lum - 48) / 30)))
                col = (*BARK_RAMP[idx], 255)
            else:
                lum = 0.299 * r + 0.587 * g + 0.114 * b
                # Keep upper/outer shaded leaves firmly in forest green shadow (never brown!)
                idx = min(4, max(0, int((lum - 42) / 34)))
                col = (*FOLIAGE_RAMP[idx], 255)
            quant[y + 1, x + 1] = col

    full = px_outline(Image.fromarray(quant), INK_FOLIAGE if is_shrub else INK)
    if is_shrub:
        # Add soft ground contact oval shadow underneath shrub
        sh = Image.new("RGBA", full.size, (0, 0, 0, 0))
        sd = ImageDraw.Draw(sh)
        sd.ellipse([3, full.height - 8, full.width - 4, full.height - 1], fill=SHADOW_SOFT)
        sh.alpha_composite(full)
        return sh, None

    # Split tree into ground-contact Trunk + overhanging Canopy at split line ~62% height
    split_y = int(full.height * 0.63)
    trunk = Image.new("RGBA", (full.width, full.height - split_y + 10), (0, 0, 0, 0))
    td = ImageDraw.Draw(trunk)
    cx = full.width // 2
    rx_s = max(10, int(full.width * 0.34))
    td.ellipse([cx - rx_s, trunk.height - 10, cx + rx_s, trunk.height - 1], fill=SHADOW_DEEP)
    # Copy lower bark pixels into trunk
    trunk_crop = full.crop((0, split_y - 6, full.width, full.height))
    trunk.alpha_composite(trunk_crop, (0, 0))

    canopy = Image.new("RGBA", (full.width, split_y + 6), (0, 0, 0, 0))
    canopy_crop = full.crop((0, 0, full.width, split_y + 6))
    canopy.alpha_composite(canopy_crop, (0, 0))
    return trunk, canopy


def build_selected_fab_trees() -> None:
    zip_path = "atelierOS 2d assets/trees_icons.zip"
    tree_specs = [
        ("oak_fab_09", 9, 92, False),
        ("oak_fab_12", 12, 86, False),
        ("oak_fab_15", 15, 88, False),
        ("oak_fab_57", 57, 88, False),
        ("oak_fab_18", 18, 66, False),
        ("oak_fab_52", 52, 64, False),
        ("oak_fab_62", 62, 66, False),
        ("oak_fab_67", 67, 50, False),
        ("shrub_fab_36", 36, 30, True),
        ("shrub_fab_38", 38, 28, True),
    ]
    with zipfile.ZipFile(zip_path) as zf:
        for out_key, tid, th, is_shrub in tree_specs:
            raw = Image.open(io.BytesIO(zf.read(f"Icons/without_shadow/tree_medium_{tid:02d}.png"))).convert("RGBA")
            part_a, part_b = pixelize_fab_tree_or_shrub(raw, th, is_shrub)
            if is_shrub:
                part_a.save(os.path.join(CAMPUS_DIR, f"{out_key}.png"))
            else:
                part_a.save(os.path.join(CAMPUS_DIR, f"{out_key}_trunk.png"))
                assert part_b is not None
                part_b.save(os.path.join(CAMPUS_DIR, f"{out_key}_canopy.png"))
    print(f"Built {len(tree_specs)} pixel-converted green Fab trees & shrubs.")


# ═══════════════════════════════════════════════════════════════════════════
# 2. UPGRADED ATELIEROS SIGNATURE FURNITURE & EFFECTS (COMPOSITED WITH LIMEZU)
# ═══════════════════════════════════════════════════════════════════════════
def build_upgraded_heroes() -> None:
    def save_f(name: str, im: Image.Image) -> None:
        im.save(os.path.join(FURN_DIR, f"{name}.png"))

    mon_lit = load_prop("prop_monitor_wide_lit")
    mon_dark = load_prop("prop_monitor_wide_dark")
    pc_lit = load_prop("prop_pc_workstation_lit")
    lap_sil = load_prop("prop_laptop_silver")
    lap_drk = load_prop("prop_laptop_dark")
    mon_back = load_prop("prop_monitor_back")
    mug = load_prop("prop_coffee_mug_tray")
    lamp_g = load_prop("prop_desk_lamp_green").resize((12, 16), Image.NEAREST)
    lamp_c = load_prop("limezu_lamp_table_cream").resize((11, 15), Image.NEAREST)
    phone = load_prop("prop_telephone_desk")
    docs = load_prop("prop_documents_stack")
    succ = load_prop("prop_plant_desk_succulent")
    chart_bars = load_prop("prop_chart_screen_bars")
    chart_pie = load_prop("prop_chart_screen_pie")
    chart_multi = load_prop("prop_chart_screen_multi")
    notice = load_prop("prop_painting_notice")
    b_oak_a = load_prop("limezu_bookshelf_oak_tall")
    b_oak_b = load_prop("limezu_bookshelf_oak_b")
    b_scroll = load_prop("limezu_bookshelf_scrolls")

    # ── ROOM 01: HOME WORKSPACE ───────────────────────────────────────────
    # Built-in walnut media/library cabinetry with LimeZu books, screen & trophy
    mw = Image.new("RGBA", (156, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(mw)
    d.rectangle([1, 1, 154, 30], fill=WALNUT_DARK)
    d.rectangle([3, 3, 152, 27], fill=WALNUT_MID)
    mw.alpha_composite(b_oak_a.crop((0, 0, 32, 24)), (5, 4))
    mw.alpha_composite(chart_multi.resize((28, 22), Image.NEAREST), (42, 4))
    mw.alpha_composite(chart_bars.resize((28, 22), Image.NEAREST), (74, 4))
    mw.alpha_composite(b_oak_b.crop((0, 0, 32, 24)), (106, 4))
    # Trophy alcove on right
    d.rectangle([140, 5, 151, 24], fill=(32, 24, 24, 255))
    d.ellipse([142, 7, 149, 14], fill=(246, 198, 64, 255))
    d.rectangle([144, 14, 147, 19], fill=(198, 146, 36, 255))
    d.rectangle([142, 19, 149, 22], fill=OAK_MID)
    save_f("p2_hw_media_wall", px_outline(mw, INK))

    # CEO Executive Oak L-Desk with LimeZu dual monitor, laptop, lamp, mug, phone & docs
    ceo = draw_wood_desk(116, 40)
    # Left return wing extension
    d = ImageDraw.Draw(ceo)
    d.rectangle([4, 6, 32, 24], fill=WALNUT_DARK)
    d.rectangle([5, 7, 31, 23], fill=OAK_LITE)
    ceo.alpha_composite(lap_sil, (12, 8))
    ceo.alpha_composite(pc_lit, (46, 4))
    ceo.alpha_composite(mon_lit, (72, 4))
    draw_keyboard_mouse(ceo, 50, 21)
    ceo.alpha_composite(lamp_g, (98, 5))
    ceo.alpha_composite(docs, (34, 14))
    ceo.alpha_composite(mug, (96, 20))
    ceo.alpha_composite(phone, (8, 17))
    save_f("p2_ceo_exec_desk", ceo)

    # Studio Assistant Desk
    hw_team = draw_wood_desk(74, 32)
    hw_team.alpha_composite(mon_lit, (26, 3))
    hw_team.alpha_composite(lap_drk, (10, 8))
    draw_keyboard_mouse(hw_team, 28, 19)
    hw_team.alpha_composite(lamp_c, (55, 5))
    hw_team.alpha_composite(mug, (50, 17))
    save_f("p2_hw_assistant_desk", hw_team)

    # ── ROOM 02: CEO BRAIN CORE ───────────────────────────────────────────
    # High-detail pink-magenta pixel-art anatomical cerebral brain + 8-frame pulsing sheet
    def make_brain_frame(pulse: float = 0.0) -> Image.Image:
        bw, bh = 112, 104
        br = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
        bp = br.load()
        cx, cy = bw / 2.0, bh / 2.0 - 2.0
        for y in range(bh):
            for x in range(bw):
                dx = (x - cx) / 50.0
                dy = (y - cy) / 44.0
                dist = math.hypot(dx, dy)
                if dist < 1.15:
                    glow_a = int(max(0.0, (1.15 - dist) / 1.15) * (170 + 48 * pulse))
                    bp[x, y] = (182, 72, 248, glow_a)
                # Concentric holographic telemetry ring + tick nodes
                if 0.87 <= dist <= 0.93:
                    ang = math.atan2(dy, dx)
                    if (int((ang + pulse * 0.5) * 16) % 2) == 0:
                        bp[x, y] = (232, 178, 255, 255)
                # Crisp anatomical bilateral brain silhouette + brainstem
                bx = (x - cx) / 32.0
                by = (y - cy) / 26.0
                lobe_l = ((bx + 0.34) / 0.58) ** 2 + ((by + 0.04) / 0.80) ** 2 < 0.92 and bx <= 0.02
                lobe_r = ((bx - 0.34) / 0.58) ** 2 + ((by + 0.04) / 0.80) ** 2 < 0.92 and bx >= -0.02
                cerebellum = (bx / 0.62) ** 2 + ((by - 0.52) / 0.38) ** 2 < 0.85
                stem = abs(bx) < 0.16 and 0.62 <= by <= 1.04
                if lobe_l or lobe_r or cerebellum or stem:
                    # Smooth gyri undulations without white washout
                    sym_x = abs(bx)
                    sulcus = (
                        math.sin(sym_x * 9.0 + math.sin(by * 5.2))
                        + 0.7 * math.sin(by * 8.2 + sym_x * 3.5)
                    )
                    edge_l = ((bx + 0.34) / 0.58) ** 2 + ((by + 0.04) / 0.80) ** 2 > 0.74 and bx <= 0.0
                    edge_r = ((bx - 0.34) / 0.58) ** 2 + ((by + 0.04) / 0.80) ** 2 > 0.74 and bx >= 0.0
                    if abs(bx) < 0.042 and by < 0.55:
                        bp[x, y] = (92, 18, 138, 255)   # deep center fissure
                    elif (edge_l or edge_r) and not cerebellum and not stem:
                        bp[x, y] = (146, 36, 198, 255)  # strong rose-purple contour
                    elif stem or cerebellum:
                        bp[x, y] = (196, 86, 224, 255) if (y + x) % 3 else (154, 48, 188, 255)
                    elif sulcus > 0.95:
                        bp[x, y] = (255, 212, 252, 255) # delicate pink highlight ridge
                    elif sulcus > 0.15:
                        bp[x, y] = (248, 138, 232, 255) # iconic pink brain tone
                    elif sulcus > -0.45:
                        bp[x, y] = (218, 86, 212, 255)  # rich magenta body
                    else:
                        bp[x, y] = (144, 40, 178, 255)  # gyri fold crease
                    if hash2(x, y, 42) > 0.988 and sulcus > 0.4:
                        bp[x, y] = (142, 246, 255, 255)
        return px_outline(br, (64, 18, 102, 255)) if False else br

    brain_hero = make_brain_frame(0.5)
    brain_hero.save(os.path.join(EFFECTS_DIR, "ceo_brain_large.png"))
    save_f("p2_brain_holo", brain_hero)

    pulse_sheet = Image.new("RGBA", (64 * 8, 64), (0, 0, 0, 0))
    for fi in range(8):
        p = 0.5 + 0.5 * math.sin(fi / 8.0 * math.pi * 2)
        fr = make_brain_frame(p).resize((64, 64), Image.NEAREST)
        pulse_sheet.paste(fr, (fi * 64, 0), fr)
    pulse_sheet.save(os.path.join(EFFECTS_DIR, "ceo_brain_pulse_sheet.png"))

    # Curved concave rotunda monitor consoles built cleanly along upper ellipse arc
    arc = Image.new("RGBA", (224, 88), (0, 0, 0, 0))
    ap = arc.load()
    for y in range(6, 84):
        for x in range(8, 216):
            nx = (x - 112) / 102.0
            curve_y = 74 - math.sqrt(max(0.0, 1.0 - nx * nx)) * 60
            # Dark obsidian backing + oak countertop rim
            if curve_y - 18 <= y <= curve_y + 4:
                if y < curve_y - 7:
                    ap[x, y] = (38, 40, 56, 255)
                elif y < curve_y:
                    ap[x, y] = OAK_BASE
                else:
                    ap[x, y] = OAK_DARK
    arc = px_outline(arc, INK)
    # Place 7 angled telemetry monitors along curve
    arc_mons = [
        (22, 46, chart_bars.resize((22, 16), Image.NEAREST)),
        (46, 28, chart_pie.resize((22, 16), Image.NEAREST)),
        (72, 16, mon_lit),
        (98, 10, draw_monitor(28, 20, (34, 16, 68, 255), (228, 148, 255, 255), True, (186, 102, 255, 255))),
        (130, 16, mon_lit),
        (156, 28, chart_multi.resize((22, 16), Image.NEAREST)),
        (180, 46, chart_bars.resize((22, 16), Image.NEAREST)),
    ]
    for mx, my, sprite in arc_mons:
        arc.alpha_composite(sprite, (mx, my))
    save_f("p2_brain_north_arc", arc)

    # Curved Foreground Operator Cockpit
    fc = draw_wood_desk(104, 42, OAK_BASE, OAK_LITE, OAK_MID, OAK_DARK)
    fc.alpha_composite(mon_back, (12, 8))
    fc.alpha_composite(draw_monitor(30, 19, (32, 18, 64, 255), (218, 148, 255, 255), facing_south=False), (37, 5))
    fc.alpha_composite(mon_back, (70, 8))
    fc.alpha_composite(mug, (8, 22))
    fc.alpha_composite(docs, (86, 20))
    save_f("p2_brain_front_console", fc)

    # Peripheral Telemetry Console & Amber Pylon
    sc = Image.new("RGBA", (32, 36), (0, 0, 0, 0))
    d = ImageDraw.Draw(sc)
    d.rectangle([3, 27, 28, 34], fill=SHADOW_SOFT)
    d.rectangle([4, 6, 27, 29], fill=SLATE_DARK)
    d.rectangle([6, 8, 25, 26], fill=SLATE_MID)
    sc = px_outline(sc, INK)
    sc.alpha_composite(mon_lit.resize((18, 16), Image.NEAREST), (7, 4))
    save_f("p2_brain_side_console", sc)

    bc = Image.new("RGBA", (26, 30), (0, 0, 0, 0))
    d = ImageDraw.Draw(bc)
    d.rectangle([3, 22, 22, 28], fill=SHADOW_SOFT)
    d.rectangle([6, 10, 19, 24], fill=OAK_MID)
    d.rectangle([7, 4, 18, 14], fill=(246, 152, 48, 255))
    d.rectangle([9, 6, 16, 12], fill=(255, 236, 148, 255))
    save_f("p2_brain_beacon", px_outline(bc, INK))

    # ── ROOM 03: WORKSPACE SHOWCASE ───────────────────────────────────────
    sc_media = Image.new("RGBA", (164, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(sc_media)
    d.rectangle([1, 1, 162, 26], fill=WALNUT_DARK)
    d.rectangle([3, 3, 160, 23], fill=WALNUT_MID)
    sc_media.alpha_composite(b_oak_a.crop((0, 0, 32, 20)), (4, 4))
    sc_media.alpha_composite(chart_multi.resize((30, 20), Image.NEAREST), (42, 4))
    sc_media.alpha_composite(chart_bars.resize((30, 20), Image.NEAREST), (78, 4))
    sc_media.alpha_composite(b_scroll.crop((0, 0, 32, 20)), (114, 4))
    sc_media.alpha_composite(succ, (148, 6))
    save_f("p2_showcase_media_wall", px_outline(sc_media, INK))

    bp_wall = Image.new("RGBA", (112, 30), (0, 0, 0, 0))
    d = ImageDraw.Draw(bp_wall)
    d.rectangle([1, 1, 110, 28], fill=SLATE_DARK)
    d.rectangle([3, 3, 108, 26], fill=OAK_MID)
    bp_wall.alpha_composite(chart_multi.resize((32, 22), Image.NEAREST), (6, 4))
    bp_wall.alpha_composite(chart_bars.resize((32, 22), Image.NEAREST), (40, 4))
    bp_wall.alpha_composite(chart_pie.resize((32, 22), Image.NEAREST), (74, 4))
    save_f("p2_showcase_blueprint_wall", px_outline(bp_wall, INK))

    sc_main = draw_wood_desk(140, 36)
    sc_main.alpha_composite(succ, (8, 7))
    sc_main.alpha_composite(pc_lit, (24, 3))
    sc_main.alpha_composite(mon_lit, (52, 4))
    sc_main.alpha_composite(pc_lit, (80, 3))
    sc_main.alpha_composite(lap_sil, (112, 8))
    sc_main.alpha_composite(mug, (44, 18))
    sc_main.alpha_composite(docs, (104, 16))
    save_f("p2_showcase_table_long", sc_main)

    sc_sec = draw_wood_desk(92, 30)
    sc_sec.alpha_composite(lap_sil, (12, 6))
    sc_sec.alpha_composite(mon_lit, (36, 3))
    sc_sec.alpha_composite(lap_drk, (64, 6))
    sc_sec.alpha_composite(mug, (30, 17))
    save_f("p2_showcase_table_sec", sc_sec)

    sc_kiosk = draw_wood_desk(62, 30)
    sc_kiosk.alpha_composite(chart_pie.resize((22, 18), Image.NEAREST), (10, 4))
    sc_kiosk.alpha_composite(lamp_c, (42, 4))
    save_f("p2_showcase_kiosk", sc_kiosk)

    # ── ROOM 04: AGENT SPACE ──────────────────────────────────────────────
    pod = Image.new("RGBA", (50, 46), (0, 0, 0, 0))
    d = ImageDraw.Draw(pod)
    d.ellipse([2, 8, 47, 43], fill=SHADOW_SOFT)
    d.ellipse([3, 4, 46, 38], fill=OAK_DARK)
    d.ellipse([4, 5, 45, 34], fill=OAK_BASE)
    d.ellipse([7, 7, 42, 29], fill=OAK_LITE)
    pod = px_outline(pod, INK)
    pod.alpha_composite(mon_lit, (15, 5))
    pod.alpha_composite(mug, (32, 20))
    save_f("p2_agent_round_pod", pod)

    hpod = Image.new("RGBA", (52, 54), (0, 0, 0, 0))
    hpod.alpha_composite(pod, (1, 10))
    hd = ImageDraw.Draw(hpod)
    # Compact holo projector base + light beam + floating cyan '@' badge (matching Reference)
    hd.ellipse([20, 22, 32, 27], fill=(64, 192, 255, 220), outline=INK)
    hd.polygon([(20, 22), (32, 22), (37, 16), (15, 16)], fill=(64, 178, 255, 110))
    hd.rounded_rectangle([14, 2, 38, 18], radius=3, fill=(32, 122, 238, 235), outline=(196, 246, 255, 255))
    hd.ellipse([21, 5, 31, 15], outline=MON_WHITE)
    hd.point((26, 10), fill=MON_GLOW)
    hd.line([(26, 6), (26, 10), (30, 10)], fill=MON_WHITE)
    save_f("p2_agent_holo_pod", hpod)

    # High-detail shaded white AI Bot NPC (26x32)
    bot = Image.new("RGBA", (26, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(bot)
    d.ellipse([5, 25, 20, 30], fill=SHADOW_SOFT)
    # Torso + cyan core
    d.rectangle([7, 16, 18, 26], fill=(214, 226, 240, 255))
    d.rectangle([15, 16, 18, 26], fill=(168, 186, 210, 255))
    d.rectangle([11, 19, 14, 22], fill=(72, 224, 255, 255))
    # Arms
    d.rectangle([4, 17, 7, 23], fill=(182, 200, 220, 255))
    d.rectangle([18, 17, 21, 23], fill=(162, 180, 202, 255))
    # Antenna + glossy round head + visor
    d.line([(12, 2), (12, 5)], fill=SLATE_LITE)
    d.rectangle([11, 1, 13, 2], fill=MON_GLOW)
    d.ellipse([5, 4, 20, 17], fill=(246, 250, 255, 255))
    d.rectangle([7, 8, 18, 14], fill=(20, 44, 82, 255))
    d.rectangle([8, 10, 11, 12], fill=(102, 242, 255, 255))
    d.rectangle([14, 10, 17, 12], fill=(102, 242, 255, 255))
    save_f("p2_ai_bot_npc", px_outline(bot, INK))

    # ── ROOM 05: COMMAND HUB ──────────────────────────────────────────────
    cw = Image.new("RGBA", (160, 64), (0, 0, 0, 0))
    d = ImageDraw.Draw(cw)
    d.arc([6, 14, 153, 64], 180, 360, fill=OAK_DARK, width=18)
    d.arc([8, 16, 151, 62], 180, 360, fill=OAK_BASE, width=14)
    d.arc([10, 18, 149, 60], 180, 360, fill=OAK_LITE, width=6)
    cw = px_outline(cw, INK)
    cw.alpha_composite(chart_bars.resize((24, 18), Image.NEAREST), (20, 10))
    cw.alpha_composite(mon_lit, (48, 3))
    cw.alpha_composite(chart_multi.resize((26, 20), Image.NEAREST), (72, 1))
    cw.alpha_composite(mon_lit, (100, 3))
    cw.alpha_composite(chart_pie.resize((24, 18), Image.NEAREST), (124, 10))
    save_f("p2_command_curved_wall", cw)

    cd = draw_wood_desk(84, 34)
    cd.alpha_composite(mon_lit, (8, 3))
    cd.alpha_composite(lap_sil, (36, 8))
    cd.alpha_composite(mon_lit, (56, 3))
    draw_keyboard_mouse(cd, 14, 21)
    cd.alpha_composite(lamp_c, (72, 6))
    save_f("p2_command_dispatch_desk", cd)

    spk = Image.new("RGBA", (24, 34), (0, 0, 0, 0))
    d = ImageDraw.Draw(spk)
    d.rectangle([2, 26, 21, 32], fill=SHADOW_SOFT)
    d.rectangle([4, 4, 19, 28], fill=SLATE_DARK)
    d.rectangle([6, 6, 17, 25], fill=SLATE_MID)
    d.ellipse([8, 8, 15, 15], fill=(42, 46, 56, 255), outline=SLATE_LITE)
    d.ellipse([9, 17, 14, 22], fill=(42, 46, 56, 255), outline=SLATE_LITE)
    save_f("p2_command_speaker_tower", px_outline(spk, INK))

    # ── ROOM 06: OFFICE FLOOR (4 DISTINCT WORKSTATION RIGS!) ─────────────
    w1 = draw_wood_desk(70, 34)
    w1.alpha_composite(pc_lit, (10, 3))
    w1.alpha_composite(mon_dark, (38, 3))
    draw_keyboard_mouse(w1, 38, 21)
    w1.alpha_composite(mug, (58, 16))
    save_f("p2_office_desk_dual", w1)

    w2 = draw_wood_desk(70, 34, OAK_LITE, OAK_HIGH, OAK_BASE, OAK_DARK)
    w2.alpha_composite(lap_sil, (12, 8))
    w2.alpha_composite(mon_lit, (34, 3))
    w2.alpha_composite(lamp_g, (55, 5))
    w2.alpha_composite(docs, (26, 18))
    save_f("p2_office_desk_laptop", w2)

    w3 = draw_wood_desk(70, 34)
    w3.alpha_composite(phone, (8, 8))
    w3.alpha_composite(pc_lit, (24, 3))
    w3.alpha_composite(succ, (52, 6))
    draw_keyboard_mouse(w3, 24, 21)
    save_f("p2_office_desk_comms", w3)

    w4 = draw_wood_desk(70, 34, WALNUT_BASE, WALNUT_LITE, WALNUT_MID, WALNUT_DARK)
    w4.alpha_composite(mon_lit, (10, 3))
    w4.alpha_composite(lap_drk, (36, 8))
    w4.alpha_composite(mug, (54, 15))
    w4.alpha_composite(lamp_c, (55, 4))
    save_f("p2_office_desk_dev", w4)

    # ── ROOM 07: KNOWLEDGE HUB ────────────────────────────────────────────
    gs = Image.new("RGBA", (42, 74), (0, 0, 0, 0))
    gs.alpha_composite(b_oak_a.resize((36, 48), Image.NEAREST), (3, 22))
    globe = load_prop("library_globe_pedestal").resize((18, 24), Image.NEAREST)
    gs.alpha_composite(globe, (11, 2))
    save_f("p2_knowledge_globe_shelf", gs)

    st = Image.new("RGBA", (46, 46), (0, 0, 0, 0))
    d = ImageDraw.Draw(st)
    d.ellipse([2, 8, 43, 43], fill=SHADOW_SOFT)
    d.ellipse([3, 4, 42, 39], fill=OAK_DARK)
    d.ellipse([4, 5, 41, 35], fill=OAK_BASE)
    d.ellipse([7, 7, 38, 31], fill=OAK_LITE)
    st = px_outline(st, INK)
    d = ImageDraw.Draw(st)
    d.rectangle([10, 14, 19, 22], fill=(246, 238, 218, 255), outline=INK)
    d.line([(14, 14), (14, 22)], fill=WALNUT_MID)
    st.alpha_composite(lap_sil, (22, 10))
    st.alpha_composite(mug, (16, 24))
    save_f("p2_knowledge_study_table", st)

    sc_bar = draw_wood_desk(30, 126, WALNUT_BASE, WALNUT_LITE, WALNUT_MID, WALNUT_DARK)
    sc_bar.alpha_composite(lamp_g, (9, 10))
    sc_bar.alpha_composite(lap_sil, (9, 44))
    sc_bar.alpha_composite(docs, (9, 76))
    sc_bar.alpha_composite(lamp_c, (9, 98))
    save_f("p2_knowledge_study_counter", sc_bar)

    # ── ROOM 08: MEETING ROOM ─────────────────────────────────────────────
    mt = draw_wood_desk(94, 46, WALNUT_BASE, WALNUT_LITE, WALNUT_MID, WALNUT_DARK)
    mt.alpha_composite(lap_sil, (12, 8))
    mt.alpha_composite(phone, (42, 15))
    mt.alpha_composite(lap_drk, (66, 8))
    mt.alpha_composite(docs, (22, 23))
    mt.alpha_composite(mug, (58, 24))
    save_f("p2_meeting_table", mt)

    ms = Image.new("RGBA", (64, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(ms)
    d.rectangle([1, 1, 62, 30], fill=SLATE_DARK)
    d.rectangle([4, 4, 59, 26], fill=(18, 44, 78, 255))
    d.line([(8, 21), (18, 14), (28, 17), (39, 8), (54, 10)], fill=(142, 236, 255, 255), width=2)
    d.rectangle([8, 22, 54, 23], fill=(42, 82, 128, 255))
    save_f("p2_meeting_screen", px_outline(ms, INK))

    # ── ROOM 09: AI CLUB LOUNGE (AUTHENTIC ARCADE + POOL + ESPRESSO BAR!) ──
    # Retro Arcade Cabinet (single, detailed marquee + pixel screen + joystick)
    def make_arcade(marquee_col, screen_col) -> Image.Image:
        ac = Image.new("RGBA", (24, 38), (0, 0, 0, 0))
        d = ImageDraw.Draw(ac)
        d.rectangle([2, 30, 21, 36], fill=SHADOW_SOFT)
        d.rectangle([3, 3, 20, 33], fill=SLATE_DARK)
        d.rectangle([4, 4, 19, 9], fill=marquee_col)  # glowing marquee
        d.rectangle([5, 11, 18, 20], fill=(16, 22, 38, 255))
        d.rectangle([7, 13, 16, 18], fill=screen_col)
        d.rectangle([4, 21, 19, 25], fill=SLATE_MID)   # control deck
        d.point((7, 22), fill=(246, 92, 92, 255))     # joystick
        d.point((14, 23), fill=(92, 226, 255, 255))   # buttons
        d.rectangle([9, 27, 14, 31], fill=(22, 24, 32, 255))  # coin door
        return px_outline(ac, INK)

    save_f("p2_arcade_blue", make_arcade((68, 152, 246, 255), (86, 222, 255, 255)))
    save_f("p2_arcade_pink", make_arcade((232, 76, 156, 255), (252, 184, 102, 255)))
    save_f("p2_arcade_gold", make_arcade((244, 186, 54, 255), (96, 228, 132, 255)))

    # Regulation Pool Table with pockets, racked balls, cue ball & resting cue
    pt = draw_wood_desk(84, 44, WALNUT_BASE, WALNUT_LITE, WALNUT_MID, WALNUT_DARK)
    d = ImageDraw.Draw(pt)
    d.rectangle([6, 6, 77, 31], fill=(28, 112, 66, 255))
    d.rectangle([8, 8, 75, 29], fill=(42, 146, 86, 255))
    for px_c, py_c in ((8, 8), (41, 8), (75, 8), (8, 29), (41, 29), (75, 29)):
        d.ellipse([px_c - 2, py_c - 2, px_c + 2, py_c + 2], fill=INK)
    d.ellipse([21, 16, 25, 20], fill=(252, 248, 236, 255))  # cue ball
    for bx, by, bc in ((52, 18, (244, 198, 64, 255)), (56, 15, (238, 72, 72, 255)), (56, 21, (64, 146, 238, 255)), (60, 18, (22, 22, 28, 255))):
        d.ellipse([bx - 2, by - 2, bx + 2, by + 2], fill=bc)
    d.line([(12, 26), (36, 24)], fill=OAK_HIGH, width=1)  # cue stick
    save_f("p2_pool_table", pt)

    # Espresso Coffee Bar (combining wood counter + LimeZu coffee maker + mugs + snack plates)
    eb = draw_wood_desk(64, 34, WALNUT_BASE, WALNUT_LITE, WALNUT_MID, WALNUT_DARK)
    eb.alpha_composite(load_prop("prop_coffee_maker_station"), (8, 3))
    eb.alpha_composite(load_prop("limezu_snack_plates").resize((20, 18), Image.NEAREST), (26, 8))
    eb.alpha_composite(mug, (48, 14))
    save_f("p2_espresso_bar", eb)

    # Blue DJ / Lounge Bar Counter with golden trophy lamps
    dj = Image.new("RGBA", (62, 42), (0, 0, 0, 0))
    d = ImageDraw.Draw(dj)
    d.rectangle([2, 32, 59, 40], fill=SHADOW_SOFT)
    d.rectangle([3, 10, 58, 35], fill=(34, 58, 114, 255))
    d.rectangle([5, 12, 56, 22], fill=(64, 104, 178, 255))
    for tx in (18, 42):
        d.ellipse([tx - 4, 4, tx + 4, 12], fill=(252, 206, 76, 255))
        d.rectangle([tx - 2, 12, tx + 2, 16], fill=(196, 142, 36, 255))
    dj = px_outline(dj, INK)
    dj.alpha_composite(mug, (27, 13))
    save_f("p2_ai_club_dj_counter", dj)

    # AI Club Illuminated Lounge Poker/Holo Table Centerpiece
    gt = Image.new("RGBA", (58, 46), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gt)
    gd.ellipse([3, 14, 54, 43], fill=SHADOW_SOFT)
    gd.polygon([(29, 3), (53, 17), (53, 31), (29, 41), (5, 31), (5, 17)], fill=(86, 48, 28, 255), outline=INK)
    gd.polygon([(29, 6), (48, 17), (29, 29), (10, 17)], fill=(48, 72, 136, 255), outline=(232, 174, 88, 255))
    gd.polygon([(29, 10), (41, 17), (29, 24), (17, 17)], fill=(128, 76, 232, 255))
    gd.ellipse([24, 14, 34, 21], fill=(144, 226, 255, 240))
    save_f("p2_ai_club_game_table", px_outline(gt, INK))

    # Glowing AI CLUB neon disc (80x80)
    neon = Image.new("RGBA", (80, 80), (0, 0, 0, 0))
    np_px = neon.load()
    for y in range(80):
        for x in range(80):
            dist = math.hypot(x - 40, y - 40) / 37.0
            if dist < 1.0:
                if 0.74 <= dist <= 0.88:
                    np_px[x, y] = (234, 142, 255, 255)
                elif 0.68 <= dist < 0.74 or 0.88 < dist <= 0.95:
                    np_px[x, y] = (176, 62, 244, 215)
                elif dist < 0.68:
                    np_px[x, y] = (64, 20, 112, 228)
                else:
                    np_px[x, y] = (166, 52, 242, int(125 * (1.0 - dist) / 0.05))
    nd = ImageDraw.Draw(neon)
    GLYPHS = {
        "A": ["0110", "1001", "1111", "1001", "1001"],
        "I": ["111", "010", "010", "010", "111"],
        "C": ["0111", "1000", "1000", "1000", "0111"],
        "L": ["1000", "1000", "1000", "1000", "1111"],
        "U": ["1001", "1001", "1001", "1001", "0110"],
        "B": ["1110", "1001", "1110", "1001", "1110"],
    }
    def draw_px_word(word: str, x0: int, y0: int, scale: int = 2) -> None:
        cx_w = x0
        for ch in word:
            g = GLYPHS[ch]
            for ri, row in enumerate(g):
                for ci, bit in enumerate(row):
                    if bit == "1":
                        nd.rectangle([cx_w + ci * scale, y0 + ri * scale, cx_w + (ci + 1) * scale - 1, y0 + (ri + 1) * scale - 1], fill=(255, 242, 255, 255))
            cx_w += (len(g[0]) + 1) * scale
    draw_px_word("AI", 31, 24, 2)
    draw_px_word("CLUB", 22, 41, 2)
    neon.save(os.path.join(EFFECTS_DIR, "ai_club_neon.png"))
    save_f("p2_ai_club_neon", neon)

    # ── ROOM 10: RECEPTION CRESCENT COUNTER & BACK GALLERY ────────────────
    rec = Image.new("RGBA", (116, 56), (0, 0, 0, 0))
    rp = rec.load()
    rcx, rcy = 58.0, 14.0
    for y in range(4, 52):
        for x in range(4, 112):
            nx = (x - rcx) / 51.0
            ny = (y - rcy) / 34.0
            dr = math.hypot(nx, ny)
            if y >= rcy - 2 and 0.48 <= dr <= 1.0:
                if dr > 0.90:
                    rp[x, y] = CREAM_MID
                elif dr > 0.62:
                    rp[x, y] = CREAM_BASE if y < 34 else CREAM_HIGH
                else:
                    rp[x, y] = WALNUT_MID
    rec = px_outline(rec, INK)
    # Glowing cyan front concierge emblem + curved monitors + phone + lamp
    d = ImageDraw.Draw(rec)
    d.rectangle([48, 39, 68, 45], fill=(38, 148, 226, 255), outline=INK)
    d.line([(50, 42), (66, 42)], fill=MON_WHITE)
    rec.alpha_composite(mon_back, (14, 16))
    rec.alpha_composite(mon_back, (36, 25))
    rec.alpha_composite(mon_back, (62, 25))
    rec.alpha_composite(mon_back, (84, 16))
    rec.alpha_composite(phone, (20, 29))
    rec.alpha_composite(lamp_c, (88, 28))
    save_f("p2_reception_crescent", rec)

    rb = Image.new("RGBA", (80, 26), (0, 0, 0, 0))
    rb.alpha_composite(load_prop("prop_painting_landscape").resize((24, 18), Image.NEAREST), (14, 4))
    rb.alpha_composite(load_prop("prop_painting_lighthouse").resize((24, 18), Image.NEAREST), (42, 4))
    rb.alpha_composite(succ.resize((12, 16), Image.NEAREST), (2, 7))
    rb.alpha_composite(succ.resize((12, 16), Image.NEAREST), (66, 7))
    save_f("p2_reception_back_wall", rb)
    print("Built all upgraded P2 AtelierOS hero furniture & effect sprites.")


# ═══════════════════════════════════════════════════════════════════════════
# 3. CRISP, UNCLIPPED 10 ROOM ARCHITECTURAL NAMEPLATES (MATCHING REFERENCE)
# ═══════════════════════════════════════════════════════════════════════════
def build_unclipped_plaques() -> None:
    specs = [
        ("home_workspace", "HOME WORKSPACE", "CEO Personal Overview", (255, 246, 232)),
        ("brain_chamber", "CEO BRAIN CORE", "Your 3D Brain & Command Center", (204, 142, 255)),
        ("showcase", "WORKSPACE SHOWCASE", "Atelier Projects Overview", (255, 246, 232)),
        ("agent_space", "AGENT SPACE", "Your AI Employees", (255, 246, 232)),
        ("command_hub", "COMMAND HUB", "Dispatch, Monitor, Control", (248, 198, 86)),
        ("office_floor", "OFFICE FLOOR", "Co-Workers & Teams", (255, 246, 232)),
        ("knowledge_hub", "KNOWLEDGE HUB", "Company Memory & Docs", (255, 246, 232)),
        ("meeting_room", "MEETING ROOM", "Team Meetings & Strategy", (255, 246, 232)),
        ("ai_club", "AI CLUB LOUNGE", "Break, Chat & Social", (248, 198, 86)),
        ("reception", "RECEPTION", "Welcome to AtelierOS", (255, 246, 232)),
    ]
    try:
        f_title = ImageFont.truetype(r"C:\Windows\Fonts\segoeuib.ttf", 14)
        f_sub = ImageFont.truetype(r"C:\Windows\Fonts\segoeui.ttf", 10)
    except Exception:
        f_title = ImageFont.load_default()
        f_sub = ImageFont.load_default()

    W, H = 200, 38
    for rid, title, sub, title_col in specs:
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        # Chamfered dark plaque with warm gold/bronze double rim
        cham = 5
        poly = [(cham, 0), (W - 1 - cham, 0), (W - 1, cham), (W - 1, H - 1 - cham),
                (W - 1 - cham, H - 1), (cham, H - 1), (0, H - 1 - cham), (0, cham)]
        d.polygon(poly, fill=(24, 19, 17, 238), outline=(144, 112, 74, 255))
        poly_in = [(cham + 2, 2), (W - 3 - cham, 2), (W - 3, cham + 2), (W - 3, H - 3 - cham),
                   (W - 3 - cham, H - 3), (cham + 2, H - 3), (2, H - 3 - cham), (2, cham + 2)]
        d.polygon(poly_in, outline=(96, 74, 50, 220))
        tb = d.textbbox((0, 0), title, font=f_title)
        sb = d.textbbox((0, 0), sub, font=f_sub)
        tw, sw = tb[2] - tb[0], sb[2] - sb[0]
        d.text(((W - tw) // 2, 4), title, font=f_title, fill=(*title_col, 255))
        d.text(((W - sw) // 2, 21), sub, font=f_sub, fill=(196, 182, 164, 255))
        im.save(os.path.join(UI_DIR, f"{rid}_plaque.png"))
    print("Built 10 crisp, unclipped room architectural plaques (200x38).")


# ═══════════════════════════════════════════════════════════════════════════
# 4. GROUPED VISUAL CONTACT SHEETS
# ═══════════════════════════════════════════════════════════════════════════
def render_sheet(title: str, items: list[tuple[str, str]], out_name: str, cols: int = 6) -> None:
    if not items:
        return
    cw, ch = 128, 98
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * cw, rows * ch + 28), (22, 25, 32, 255))
    d = ImageDraw.Draw(sheet)
    d.rectangle([0, 0, sheet.width, 26], fill=(32, 36, 46, 255))
    d.text((8, 6), f"{title} ({len(items)} assets)", fill=(246, 206, 128, 255))
    for i, (label, path) in enumerate(items):
        im = Image.open(path).convert("RGBA")
        c, r = i % cols, i // cols
        x0, y0 = c * cw, 28 + r * ch
        d.rectangle([x0 + 1, y0 + 1, x0 + cw - 2, y0 + ch - 2], outline=(54, 62, 76, 255))
        sc = min((cw - 14) / max(1, im.width), (ch - 26) / max(1, im.height))
        if sc > 1.5:
            sc = 1.5
        nw, nh = max(1, int(im.width * sc)), max(1, int(im.height * sc))
        res = im.resize((nw, nh), Image.NEAREST)
        sheet.paste(res, (x0 + (cw - nw) // 2, y0 + 4 + (ch - 26 - nh) // 2), res)
        d.text((x0 + 4, y0 + ch - 20), label[:18], fill=(224, 232, 242, 255))
        d.text((x0 + 4, y0 + ch - 10), f"{im.width}x{im.height}", fill=(142, 214, 152, 255))
    sheet.save(os.path.join(SHEETS_DIR, out_name))


def build_grouped_contact_sheets() -> None:
    groups = {
        "workstations": ("Workstations & Desks", [p for p in sorted(glob.glob(f"{FURN_DIR}/*.png")) if any(k in os.path.basename(p) for k in ("desk", "table", "pod", "counter")) and "pool" not in p]),
        "seating": ("Seating & Chairs", [p for p in sorted(glob.glob(f"{FURN_DIR}/*.png")) if any(k in os.path.basename(p) for k in ("chair", "stool", "sofa", "armchair"))]),
        "computers_tech": ("Computers & Technology", [p for p in sorted(glob.glob(f"{FURN_DIR}/*.png")) if any(k in os.path.basename(p) for k in ("monitor", "laptop", "pc_", "brain", "command", "printer", "server", "telemetry", "blueprint", "chart", "screen", "speaker", "beacon", "telephone"))]),
        "storage": ("Storage & Bookshelves", [p for p in sorted(glob.glob(f"{FURN_DIR}/*.png")) if any(k in os.path.basename(p) for k in ("bookshelf", "shelf", "cabinet", "credenza", "boxes", "globe_shelf"))]),
        "reception_meeting": ("Reception & Meeting", [p for p in sorted(glob.glob(f"{FURN_DIR}/*.png")) if any(k in os.path.basename(p) for k in ("reception", "meeting", "whiteboard", "corkboard", "chalkboard"))]),
        "lounge": ("AI Club Lounge & Breakroom", [p for p in sorted(glob.glob(f"{FURN_DIR}/*.png")) if any(k in os.path.basename(p) for k in ("pool", "arcade", "espresso", "coffee", "vending", "water_cooler", "dj_", "game_table", "neon", "snack"))]),
        "decorations_plants": ("Decorations, Clocks, Lamps & Indoor Plants", [p for p in sorted(glob.glob(f"{FURN_DIR}/*.png")) if any(k in os.path.basename(p) for k in ("plant", "ficus", "monstera", "palm", "lamp", "clock", "painting", "rug", "globe", "world_map", "urn", "trash", "documents", "binder", "aquarium"))]),
        "outdoor_trees": ("Outdoor Fab Pixel-Converted Trees & Campus", sorted(glob.glob(f"{CAMPUS_DIR}/*.png"))),
    }
    for gid, (title, paths) in groups.items():
        items = [(os.path.basename(p)[:-4], p) for p in paths]
        render_sheet(title, items, f"sheet_{gid}.png")
    print(f"Generated {len(groups)} grouped visual contact sheets in {SHEETS_DIR}/")


if __name__ == "__main__":
    build_selected_fab_trees()
    build_upgraded_heroes()
    build_unclipped_plaques()
    build_grouped_contact_sheets()
