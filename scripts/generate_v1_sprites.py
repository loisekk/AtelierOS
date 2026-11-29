"""
Generate authentic multi-cluster pixel-art sprites for AtelierOS Stage C:
  1) Outdoor Campus 16x16 RPG Tilemap Tileset (grass, wildflowers, dirt, stone pavers,
     sandstone plaza, cobblestone stair treads, curbs, boardwalk)
  2) Independent Outdoor Campus Entities (separated tree trunks & canopies, shrubs,
     pond water + lilies/koi + shoreline rocks, curved wooden bridge, west kiosk,
     flowerbeds, south flower hedge, benches, amber & white glowing street lamps)
  3) Hero v1 Interior Furniture & Props matching AtelierOS Pixel 2d-v1.png
"""
from __future__ import annotations

import math
import os
import random
import glob
from PIL import Image, ImageDraw

FURN_DIR = "client/atelier-planner/public/assets/pixel-world/furniture"
CAMPUS_DIR = "client/atelier-planner/public/assets/pixel-world/campus"
EFFECTS_DIR = "client/atelier-planner/public/assets/pixel-world/effects"
SHEET_OUT = "research/atelieros-2d/v1_audit/stage_c_sprite_sheet.png"

os.makedirs(FURN_DIR, exist_ok=True)
os.makedirs(CAMPUS_DIR, exist_ok=True)
os.makedirs(EFFECTS_DIR, exist_ok=True)

# ── Shared Palette Constants ─────────────────────────────────────────────
INK = (26, 20, 22, 255)
INK_FOLIAGE = (20, 38, 22, 255)
INK_STONE = (38, 34, 40, 255)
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

FOL_DARK = (26, 66, 28, 255)
FOL_MID = (52, 118, 36, 255)
FOL_BASE = (86, 166, 44, 255)
FOL_LITE = (138, 212, 54, 255)
FOL_SUN = (182, 236, 84, 255)


def hash2(x: int, y: int, seed: int = 0) -> float:
    n = (x * 374761393 + y * 668265263 + seed * 1442695041) & 0xFFFFFFFF
    n = (n ^ (n >> 13)) * 1274126177 & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def px_outline(img: Image.Image, outline_col=INK) -> Image.Image:
    """Add 1px 4-neighbor pixel outline around opaque pixels."""
    w, h = img.size
    src = img.load()
    out = img.copy()
    dst = out.load()
    for y in range(h):
        for x in range(w):
            if src[x, y][3] == 0:
                has_nbr = False
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and src[nx, ny][3] > 200:
                        has_nbr = True
                        break
                if has_nbr:
                    dst[x, y] = outline_col
    return out


def rrect(draw: ImageDraw.ImageDraw, xy, r: int, fill, outline=None):
    draw.rounded_rectangle(xy, radius=r, fill=fill, outline=outline)


def draw_leaf_cluster(img: Image.Image, cx: float, cy: float, rx: float, ry: float, seed: int, outline=True):
    """Draw a pixel-clustered foliage mound with crisp directional shading."""
    w, h = img.size
    tmp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = tmp.load()
    x0 = max(1, int(cx - rx - 2))
    x1 = min(w - 2, int(cx + rx + 2))
    y0 = max(1, int(cy - ry - 2))
    y1 = min(h - 2, int(cy + ry + 2))
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            nx = (x - cx) / max(1.0, rx)
            ny = (y - cy) / max(1.0, ry)
            n = hash2(x // 2, y // 2, seed) * 0.28 + hash2(x, y, seed + 17) * 0.14
            dist = nx * nx + ny * ny + n * 0.35 - 0.18
            if dist <= 0.92:
                # Light vector from top-left (-0.55, -0.65)
                sun = -nx * 0.48 - ny * 0.62 + (hash2(x // 2, y // 2, seed + 3) - 0.5) * 0.38
                if dist > 0.72 and sun < 0.0:
                    col = FOL_DARK
                elif sun > 0.42:
                    col = FOL_SUN
                elif sun > 0.16:
                    col = FOL_LITE
                elif sun > -0.14:
                    col = FOL_BASE
                elif sun > -0.40:
                    col = FOL_MID
                else:
                    col = FOL_DARK
                px[x, y] = col
    if outline:
        tmp = px_outline(tmp, INK_FOLIAGE)
    img.alpha_composite(tmp)


def draw_beveled_desk(w: int, h: int, top_col=OAK_BASE, lite_col=OAK_LITE, side_col=OAK_MID, dark_col=OAK_DARK) -> Image.Image:
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # Bottom floor shadow
    d.rectangle([2, h - 5, w - 2, h - 1], fill=SHADOW_SOFT)
    # Main wood top & front apron
    d.rectangle([2, 2, w - 3, h - 6], fill=dark_col)
    d.rectangle([3, 3, w - 4, h - 12], fill=top_col)
    # Sunlit top bevel + grain
    d.line([(3, 3), (w - 4, 3)], fill=OAK_HIGH)
    d.line([(3, 4), (w - 4, 4)], fill=lite_col)
    px = im.load()
    for y in range(5, h - 12):
        if y % 4 == 0:
            for x in range(4, w - 4):
                if hash2(x // 4, y, 7) > 0.55:
                    px[x, y] = lite_col
                elif hash2(x // 3, y, 11) > 0.85:
                    px[x, y] = side_col
    # Front bevel apron & sturdy legs
    d.rectangle([3, h - 11, w - 4, h - 7], fill=side_col)
    d.line([(3, h - 11), (w - 4, h - 11)], fill=dark_col)
    d.rectangle([5, h - 7, 10, h - 3], fill=dark_col)
    d.rectangle([w - 11, h - 7, w - 6, h - 3], fill=dark_col)
    return px_outline(im, INK)


def draw_monitor(w: int, h: int, screen_bg=MON_DARK, bar_col=MON_GLOW, facing_south=True) -> Image.Image:
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # Stand base
    d.rectangle([w // 2 - 4, h - 4, w // 2 + 4, h - 2], fill=SLATE_MID)
    d.rectangle([w // 2 - 2, h - 6, w // 2 + 2, h - 3], fill=SLATE_DARK)
    # Bezel
    d.rectangle([1, 1, w - 2, h - 5], fill=SLATE_DARK)
    d.rectangle([2, 2, w - 3, h - 6], fill=SLATE_MID)
    if facing_south:
        d.rectangle([3, 3, w - 4, h - 7], fill=screen_bg)
        # UI lines
        for yy in range(4, h - 8, 2):
            line_w = max(3, int((w - 8) * (0.4 + 0.5 * hash2(yy, w, 9))))
            col = MON_WHITE if yy == 4 else bar_col
            d.line([(4, yy), (4 + line_w, yy)], fill=col)
    else:
        # Back of monitor
        d.rectangle([3, 3, w - 4, h - 7], fill=SLATE_LITE)
        d.rectangle([w // 2 - 2, 4, w // 2 + 2, h - 8], fill=SLATE_MID)
    return px_outline(im, INK)


def draw_potted_ficus(w=26, h=36, seed=10) -> Image.Image:
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx = w // 2
    d.ellipse([cx - 8, h - 7, cx + 8, h - 1], fill=SHADOW_SOFT)
    # Terracotta pot
    d.polygon([(cx - 6, h - 13), (cx + 6, h - 13), (cx + 5, h - 3), (cx - 5, h - 3)], fill=(166, 82, 46, 255))
    d.rectangle([cx - 7, h - 15, cx + 7, h - 12], fill=(198, 106, 62, 255))
    d.line([(cx - 6, h - 15), (cx + 6, h - 15)], fill=(224, 138, 86, 255))
    d.rectangle([cx - 4, h - 12, cx + 4, h - 10], fill=(82, 48, 28, 255))
    im = px_outline(im, INK)
    # Trunk & dense foliage
    draw_leaf_cluster(im, cx, h - 22, 8.0, 6.0, seed)
    draw_leaf_cluster(im, cx - 4, h - 26, 6.0, 5.0, seed + 1)
    draw_leaf_cluster(im, cx + 4, h - 25, 6.0, 5.0, seed + 2)
    draw_leaf_cluster(im, cx, h - 29, 5.5, 4.5, seed + 3)
    return im


# ═══════════════════════════════════════════════════════════════════════════
# 1. OUTDOOR 32x32 TILEMAP TILESET WITH 1px EXTRUSION (margin=1, spacing=2)
#    Canvas: 16 * 34 = 544 x 8 * 34 = 272 px (zero WebGL seam bleeding!)
# ═══════════════════════════════════════════════════════════════════════════
def build_outdoor_tileset() -> None:
    atlas = Image.new("RGBA", (544, 272), (0, 0, 0, 0))
    px = atlas.load()

    def set_tile(idx: int, fn):
        tc = idx % 16
        tr = idx // 16
        ox, oy = 1 + tc * 34, 1 + tr * 34
        for ty in range(32):
            for tx in range(32):
                px[ox + tx, oy + ty] = fn(tx, ty)
        # 1px edge extrusion into margin/spacing gutters
        for tx in range(32):
            px[ox + tx, oy - 1] = px[ox + tx, oy]
            px[ox + tx, oy + 32] = px[ox + tx, oy + 31]
        for ty in range(-1, 33):
            px[ox - 1, oy + ty] = px[ox, oy + ty]
            px[ox + 32, oy + ty] = px[ox + 31, oy + ty]

    grass_pal = [(88, 128, 42, 255), (108, 152, 50, 255), (128, 176, 58, 255), (68, 102, 32, 255)]

    # 0..3: Rich lush meadow grass tiles (32x32 pixel-clustered blades)
    for gi in range(4):
        def gfn(tx, ty, s=gi):
            n = hash2(tx // 2, ty // 2, s + 21)
            f = hash2(tx, ty, s + 99)
            if s == 3:
                return (56, 92, 28, 255) if n > 0.35 else (44, 72, 22, 255)
            if n > 0.72 and s != 0:
                return grass_pal[2]
            if f < 0.14 or n < 0.16:
                return grass_pal[0]
            return grass_pal[1] if n < 0.6 else grass_pal[2]
        set_tile(gi, gfn)

    # 4: Wildflower grass rosettes
    flower_cols = [(242, 108, 162, 255), (252, 218, 86, 255), (186, 142, 246, 255), (252, 244, 226, 255)]
    def flower_grass(tx, ty):
        h = hash2(tx // 2, ty // 2, 505)
        if h > 0.91 and 3 <= tx <= 28 and 3 <= ty <= 28 and (tx % 2 == 0 or ty % 2 == 0):
            return flower_cols[int(h * 100) % len(flower_cols)]
        n = hash2(tx // 2, ty // 2, 12)
        return grass_pal[0] if n < 0.2 else grass_pal[1]
    set_tile(4, flower_grass)

    # 5..6: Dirt/Soil & Deep Oak Mulch
    def dirt_fn(tx, ty, deep=False):
        n = hash2(tx // 2, ty // 2, 88 if deep else 77)
        if deep:
            return (60, 42, 28, 255) if n < 0.6 else (78, 56, 38, 255)
        if n > 0.92:
            return (142, 118, 94, 255)
        return (114, 86, 62, 255) if n > 0.4 else (94, 68, 48, 255)
    set_tile(5, lambda x, y: dirt_fn(x, y, False))
    set_tile(6, lambda x, y: dirt_fn(x, y, True))

    # 7: Sandy warm ochre stones (pond bridge approach)
    def abutment_fn(tx, ty):
        is_seam = (ty % 16 == 0) or ((tx + (ty // 16) * 8) % 16 == 0)
        if is_seam:
            return (110, 82, 52, 255)
        n = hash2(tx // 2, ty // 2, 333)
        if ty % 16 == 1 or (tx + (ty // 16) * 8) % 16 == 1:
            return (202, 162, 116, 255)
        return (176, 134, 88, 255) if n > 0.35 else (154, 116, 76, 255)
    set_tile(7, abutment_fn)

    # 8..11: Large Chunky Ashlar Stone Walkways (matched to v1 ~1.3u-1.5u flagstones!)
    for pi in range(4):
        def stone_fn(tx, ty, s=pi):
            n = hash2(tx // 2, ty // 2, s + 91)
            row = ty // 16
            seam_x = ((tx + (8 if row % 2 else 0) + (s * 4)) % 24 == 0)
            seam_y = (ty % 24 == 0) if s % 2 == 0 else (ty % 20 == 0)
            if seam_x or seam_y:
                return (64, 59, 66, 255)
            bev = ((tx + (8 if row % 2 else 0) + (s * 4)) % 24 == 1) or (ty % (24 if s % 2 == 0 else 20) == 1)
            if bev:
                return (142, 136, 140, 255)
            if s == 3:
                return (132, 120, 114, 255) if n > 0.4 else (116, 106, 102, 255)
            return (120, 114, 120, 255) if n > 0.35 else (106, 100, 106, 255)
        set_tile(8 + pi, stone_fn)

    # 12..15: Sidewalk Edge Curbs (N, S, W, E)
    set_tile(12, lambda x, y: (52, 48, 54, 255) if y <= 2 else ((154, 148, 152, 255) if y <= 7 else (118, 112, 118, 255)))
    set_tile(13, lambda x, y: (52, 48, 54, 255) if y >= 28 else ((84, 78, 86, 255) if y >= 22 else ((146, 140, 144, 255) if y >= 19 else (118, 112, 118, 255))))
    set_tile(14, lambda x, y: (52, 48, 54, 255) if x <= 2 else ((152, 146, 150, 255) if x <= 7 else (114, 108, 114, 255)))
    set_tile(15, lambda x, y: (52, 48, 54, 255) if x >= 29 else ((84, 78, 86, 255) if x >= 23 else (114, 108, 114, 255)))

    # 16..18: Warm Reception Cream-Sandstone Entrance Plaza Pavers
    for ri in range(3):
        def plaza_fn(tx, ty, s=ri):
            n = hash2(tx // 2, ty // 2, s + 404)
            seam = (ty % 24 == 0) or ((tx + (8 if (ty // 24) % 2 else 0)) % 24 == 0)
            if seam:
                return (126, 98, 78, 255)
            if ty % 24 == 1 or ((tx + (8 if (ty // 24) % 2 else 0)) % 24 == 1):
                return (226, 200, 170, 255)
            return (204, 172, 140, 255) if n > 0.35 else (188, 156, 126, 255)
        set_tile(16 + ri, plaza_fn)

    # 20..22: West Winding Cobblestone / Stair Treads
    for wi in range(3):
        def step_fn(tx, ty, s=wi):
            n = hash2(tx // 2, ty // 2, s + 700)
            step_y = ty % 16
            if step_y >= 14 or step_y == 0:
                return (74, 62, 52, 255)
            if step_y >= 11:
                return (118, 100, 82, 255)
            if (tx + (6 if (ty // 16) % 2 else 0)) % 12 == 0:
                return (88, 98, 62, 255) if n > 0.5 else (82, 72, 60, 255)
            if step_y <= 2:
                return (196, 176, 148, 255)
            return (168, 148, 122, 255) if n > 0.4 else (150, 132, 108, 255)
        set_tile(20 + wi, step_fn)

    # 24: Wooden Boardwalk Planks
    def plank_fn(tx, ty):
        if tx in (0, 15, 31):
            return (64, 38, 20, 255)
        if ty % 16 == 0:
            return (82, 48, 24, 255)
        return (164, 102, 52, 255) if hash2(tx // 2, ty // 2, 912) > 0.3 else (144, 86, 42, 255)
    set_tile(24, plank_fn)

    # 25: Stone Curb Divider (separating south walkway from bottom garden strip)
    set_tile(25, lambda x, y: (52, 48, 54, 255) if y in (0, 1, 30, 31) else ((168, 162, 166, 255) if y < 12 else (122, 116, 122, 255)))

    atlas.save(os.path.join(CAMPUS_DIR, "outdoor_tileset.png"))


# ═══════════════════════════════════════════════════════════════════════════
# 2. OUTDOOR CAMPUS PROPS (TREES, POND, BRIDGE, KIOSK, BENCHES, LAMPS, BEDS)
# ═══════════════════════════════════════════════════════════════════════════
def build_trees():
    # Large Oak Trunk + Roots (72x48) & Canopy (104x84)
    for size, tw, th, cw, ch, seed in (
        ("lg", 72, 48, 104, 84, 101),
        ("md", 44, 34, 66, 56, 202),
        ("sm", 26, 22, 40, 36, 303),
    ):
        trunk = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        td = ImageDraw.Draw(trunk)
        cx, by = tw // 2, th - 6
        # Ground contact oval shadow
        rx_s = int(tw * 0.44)
        td.ellipse([cx - rx_s, by - 5, cx + rx_s, by + 5], fill=SHADOW_DEEP)
        # Trunk & spread roots
        rw = max(4, tw // 8)
        td.polygon([
            (cx - rw, 6), (cx + rw, 6),
            (cx + int(rw * 1.3), by - 5),
            (cx + int(rw * 2.1), by + 1),
            (cx + rw, by),
            (cx, by - 2),
            (cx - rw, by + 1),
            (cx - int(rw * 2.1), by + 1),
            (cx - int(rw * 1.3), by - 5),
        ], fill=OAK_MID)
        # Highlighted left bark stripe & grain
        td.rectangle([cx - rw + 1, 7, cx - 1, by - 4], fill=OAK_LITE)
        td.rectangle([cx + 1, 8, cx + rw - 1, by - 4], fill=OAK_DARK)
        # Bark grain knots
        for by_k in range(10, by - 6, 5):
            td.line([(cx - rw // 2, by_k), (cx - rw // 2, by_k + 3)], fill=WALNUT_DARK)
            td.line([(cx + 2, by_k + 2), (cx + 2, by_k + 4)], fill=WALNUT_MID)
        trunk = px_outline(trunk, INK)
        trunk.save(os.path.join(CAMPUS_DIR, f"tree_oak_{size}_trunk.png"))

        canopy = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        ccx, ccy = cw / 2, ch * 0.52
        clusters = [
            (0.0, 0.14, 0.34, 0.25),
            (-0.24, 0.10, 0.24, 0.22),
            (0.24, 0.12, 0.24, 0.22),
            (-0.18, -0.10, 0.24, 0.22),
            (0.18, -0.08, 0.24, 0.22),
            (0.0, -0.22, 0.27, 0.23),
        ]
        for idx, (ox, oy, rx, ry) in enumerate(clusters):
            draw_leaf_cluster(canopy, ccx + ox * cw, ccy + oy * ch, rx * cw, ry * ch, seed + idx * 13)
        canopy.save(os.path.join(CAMPUS_DIR, f"tree_oak_{size}_canopy.png"))

    # Bush cluster (38x28) & small shrub (24x20)
    bush = Image.new("RGBA", (38, 28), (0, 0, 0, 0))
    bd = ImageDraw.Draw(bush)
    bd.ellipse([4, 18, 34, 26], fill=SHADOW_SOFT)
    draw_leaf_cluster(bush, 14, 14, 9, 8, 41)
    draw_leaf_cluster(bush, 24, 14, 9, 8, 42)
    draw_leaf_cluster(bush, 19, 10, 8, 7, 43)
    bush.save(os.path.join(CAMPUS_DIR, "bush_cluster.png"))

    shrub = Image.new("RGBA", (24, 20), (0, 0, 0, 0))
    ImageDraw.Draw(shrub).ellipse([3, 12, 21, 18], fill=SHADOW_SOFT)
    draw_leaf_cluster(shrub, 12, 10, 7.5, 6.5, 51)
    shrub.save(os.path.join(CAMPUS_DIR, "shrub_small.png"))

    # Mossy boulder (36x28)
    boulder = Image.new("RGBA", (36, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(boulder)
    d.ellipse([3, 19, 33, 27], fill=SHADOW_SOFT)
    d.polygon([(6, 21), (4, 12), (12, 4), (25, 4), (32, 13), (30, 21)], fill=(122, 116, 114, 255))
    d.polygon([(6, 12), (13, 5), (23, 6), (22, 12), (10, 14)], fill=(166, 158, 150, 255))
    d.polygon([(8, 21), (10, 14), (24, 14), (31, 16), (29, 21)], fill=(86, 80, 82, 255))
    boulder = px_outline(boulder, INK_STONE)
    draw_leaf_cluster(boulder, 25, 9, 5, 4, 62)
    boulder.save(os.path.join(CAMPUS_DIR, "campus_boulder.png"))


def build_pond_and_bridge():
    # Pond canvas: 220x380 px (covers 11.0u x 19.0u at 20px/u cleanly centered on east pond)
    pw, ph = 220, 380
    water = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    details = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    wp = water.load()

    def pond_dist(x: float, y: float) -> float:
        # Organic kidney bay silhouette touching east edge (x near 220)
        ny = (y - ph * 0.48) / (ph * 0.43)
        waist = 0.24 * math.exp(-((y - ph * 0.50) / 36.0) ** 2)
        left_curve = 66 - 32 * math.sin(max(-1.0, min(1.0, ny)) * math.pi * 0.48 + 0.3) + waist * 95
        if y < ph * 0.14:
            left_curve += ((ph * 0.14 - y) / 28.0) ** 2 * 52
        if y > ph * 0.84:
            left_curve += ((y - ph * 0.84) / 28.0) ** 2 * 48
        # Smooth organic irregularity
        wobble = math.sin(y * 0.08) * 7 + math.cos(y * 0.19) * 4
        left_x = left_curve + wobble
        right_x = pw if (44 <= y <= ph - 44) else (pw - 18)
        if x < left_x or x >= right_x or y < 22 or y > ph - 22:
            return -min(abs(x - left_x), 20.0)
        dy_top = y - 22
        dy_bot = (ph - 22) - y
        dx_l = x - left_x
        dx_r = (pw + 12) if x >= pw - 2 else (right_x - x)
        return min(dx_l, dx_r, dy_top, dy_bot)

    for y in range(ph):
        for x in range(pw):
            d = pond_dist(x, y)
            if d > 0:
                if d < 3.2:
                    wp[x, y] = (146, 128, 92, 255)  # Wet sandy-stone bank edge
                elif d < 7.5:
                    wp[x, y] = (54, 152, 188, 255)  # Shallow turquoise rim
                elif d < 17:
                    wp[x, y] = (38, 118, 178, 255)  # Mid blue
                else:
                    n = hash2(x // 3, y, 71)
                    if n > 0.94 and (y % 4 == 0):
                        wp[x, y] = (102, 194, 234, 255)  # Water shimmer line
                    elif n < 0.25:
                        wp[x, y] = (26, 86, 142, 255)  # Deep bay water
                    else:
                        wp[x, y] = (32, 98, 158, 255)

    # Water outline (skip east edge where pond leaves viewport)
    water = px_outline(water, (28, 42, 46, 255))
    water.save(os.path.join(CAMPUS_DIR, "pond_water.png"))

    # Details: bank boulders, lily pads + lotus blooms, swimming koi
    dd = ImageDraw.Draw(details)
    # Bank stones along north & west shore
    rocks = [
        (82, 24, 22, 15), (112, 18, 26, 16), (146, 20, 24, 16), (178, 28, 22, 15),
        (54, 52, 18, 14), (42, 96, 16, 13), (36, 146, 18, 15), (48, 252, 18, 14),
        (78, 314, 20, 15), (186, 86, 22, 15), (188, 288, 20, 15),
    ]
    for rx, ry, rw, rh in rocks:
        d = ImageDraw.Draw(details)
        d.ellipse([rx - rw // 2, ry - rh // 2, rx + rw // 2, ry + rh // 2], fill=(128, 122, 118, 255), outline=INK_STONE)
        d.ellipse([rx - rw // 2 + 2, ry - rh // 2 + 2, rx + rw // 4, ry], fill=(172, 166, 158, 255))

    # Lily pads & pink lotus flowers
    lilies = [(96, 122, True), (156, 144, False), (124, 86, True), (138, 248, True), (146, 274, False), (94, 326, True)]
    for lx, ly, has_flower in lilies:
        dd.ellipse([lx - 11, ly - 7, lx + 11, ly + 7], fill=(56, 146, 52, 255), outline=INK_FOLIAGE)
        dd.ellipse([lx - 8, ly - 5, lx + 6, ly + 4], fill=(116, 206, 72, 255))
        dd.line([(lx, ly), (lx + 10, ly + 2)], fill=(32, 104, 162, 255))  # notch
        if has_flower:
            dd.ellipse([lx - 5, ly - 5, lx + 2, ly + 1], fill=(246, 138, 182, 255))
            dd.point((lx - 2, ly - 2), fill=(252, 224, 122, 255))

    # Koi fish!
    kois = [(134, 132, 0), (124, 148, 1), (108, 104, -1), (116, 294, 0)]
    for kx, ky, ang in kois:
        dd.ellipse([kx - 6, ky - 2, kx + 6, ky + 2], fill=(244, 122, 42, 255))
        dd.rectangle([kx - 2, ky - 1, kx + 2, ky + 1], fill=(252, 232, 194, 255))
        dd.polygon([(kx - 6, ky), (kx - 10, ky - 3), (kx - 10, ky + 3)], fill=(238, 92, 32, 255))

    details.save(os.path.join(CAMPUS_DIR, "pond_lilies_koi.png"))

    # Curved Wooden Bridge (164x78)
    bw, bh = 164, 78
    br = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
    bd = ImageDraw.Draw(br)
    # Shadow on water below bridge
    for x in range(8, bw - 6):
        arch = int(round(-10 * math.sin(math.pi * (x - 8) / (bw - 14))))
        bd.line([(x, 56 + arch), (x, 68 + arch)], fill=(14, 34, 58, 115))
    # Bridge deck vertical planks
    for x in range(6, bw - 6):
        arch = int(round(-11 * math.sin(math.pi * (x - 6) / (bw - 12))))
        y0, y1 = 22 + arch, 58 + arch
        is_gap = ((x - 6) % 9 == 0)
        if is_gap:
            bd.line([(x, y0), (x, y1)], fill=OAK_DARK)
        else:
            bd.line([(x, y0 + 2), (x, y1 - 3)], fill=OAK_BASE if (x % 18 < 9) else OAK_LITE)
            bd.line([(x, y0), (x, y0 + 2)], fill=OAK_HIGH)
            bd.line([(x, y1 - 3), (x, y1)], fill=OAK_MID)
    # Top & Bottom arched railings + posts
    for rail_y in (19, 57):
        pts = [(x, rail_y + int(round(-11 * math.sin(math.pi * (x - 6) / (bw - 12))))) for x in range(6, bw - 5)]
        for x, ry in pts:
            bd.line([(x, ry - 3), (x, ry + 1)], fill=WALNUT_BASE)
            bd.point((x, ry - 3), fill=OAK_HIGH)
    for px_post in range(10, bw - 8, 22):
        arch = int(round(-11 * math.sin(math.pi * (px_post - 6) / (bw - 12))))
        for ry in (15 + arch, 53 + arch):
            bd.rectangle([px_post - 2, ry - 4, px_post + 2, ry + 5], fill=OAK_MID, outline=INK)
            bd.rectangle([px_post - 1, ry - 3, px_post + 1, ry - 1], fill=OAK_HIGH)
    br = px_outline(br, INK)
    br.save(os.path.join(CAMPUS_DIR, "bridge_wooden.png"))


def build_campus_furniture():
    # West Wooden Information Kiosk (60x64)
    kw, kh = 60, 64
    k = Image.new("RGBA", (kw, kh), (0, 0, 0, 0))
    d = ImageDraw.Draw(k)
    d.ellipse([6, kh - 10, kw - 6, kh - 2], fill=SHADOW_SOFT)
    # Lower timber booth counter & posts
    d.rectangle([10, 34, kw - 11, kh - 8], fill=WALNUT_BASE)
    d.rectangle([12, 24, kw - 13, 35], fill=(42, 30, 26, 255))
    # Tiny flyers/lantern inside booth
    d.rectangle([18, 26, 26, 33], fill=(236, 224, 198, 255))
    d.rectangle([28, 28, 34, 34], fill=(252, 212, 108, 255))
    d.rectangle([38, 26, 44, 33], fill=(166, 206, 228, 255))
    d.rectangle([12, 36, kw - 13, 40], fill=OAK_LITE)
    d.rectangle([10, 20, 14, kh - 8], fill=OAK_MID)
    d.rectangle([kw - 15, 20, kw - 11, kh - 8], fill=OAK_MID)
    # Pitched Shingled Cedar Roof
    d.polygon([(3, 24), (10, 6), (kw - 11, 6), (kw - 4, 24)], fill=OAK_BASE)
    d.polygon([(5, 22), (11, 8), (kw - 12, 8), (kw - 6, 22)], fill=OAK_LITE)
    for sy in range(10, 23, 4):
        d.line([(6, sy), (kw - 7, sy)], fill=OAK_DARK)
    k = px_outline(k, INK)
    k.save(os.path.join(CAMPUS_DIR, "west_info_kiosk.png"))

    # North Pond Trellis Arch (84x44)
    nw, nh = 84, 44
    tr = Image.new("RGBA", (nw, nh), (0, 0, 0, 0))
    td = ImageDraw.Draw(tr)
    td.rectangle([8, nh - 12, 16, nh - 4], fill=WALNUT_BASE)
    td.rectangle([nw - 17, nh - 12, nw - 9, nh - 4], fill=WALNUT_BASE)
    td.arc([6, 4, nw - 7, 36], 180, 360, fill=WALNUT_BASE, width=6)
    td.arc([8, 6, nw - 9, 34], 180, 360, fill=OAK_LITE, width=2)
    tr = px_outline(tr, INK)
    draw_leaf_cluster(tr, 14, 16, 8, 7, 601)
    draw_leaf_cluster(tr, nw - 14, 16, 8, 7, 602)
    tr.save(os.path.join(CAMPUS_DIR, "north_trellis_arch.png"))

    # Park Benches (Horizontal 42x22 & Vertical 22x46)
    bh = Image.new("RGBA", (42, 22), (0, 0, 0, 0))
    d = ImageDraw.Draw(bh)
    d.rectangle([3, 14, 38, 20], fill=SHADOW_SOFT)
    d.rectangle([5, 13, 8, 18], fill=SLATE_DARK)
    d.rectangle([33, 13, 36, 18], fill=SLATE_DARK)
    d.rectangle([4, 4, 37, 8], fill=OAK_LITE)
    d.rectangle([4, 9, 37, 13], fill=OAK_BASE)
    d.line([(4, 6), (37, 6)], fill=OAK_HIGH)
    bh = px_outline(bh, INK)
    bh.save(os.path.join(CAMPUS_DIR, "park_bench_h.png"))

    bv = Image.new("RGBA", (22, 46), (0, 0, 0, 0))
    d = ImageDraw.Draw(bv)
    d.rectangle([4, 4, 19, 43], fill=SHADOW_SOFT)
    d.rectangle([5, 4, 16, 41], fill=OAK_BASE)
    d.rectangle([6, 5, 10, 40], fill=OAK_LITE)
    for y in range(6, 40, 6):
        d.line([(6, y), (15, y)], fill=OAK_DARK)
    bv = px_outline(bv, INK)
    bv.save(os.path.join(CAMPUS_DIR, "park_bench_v.png"))

    # Outdoor Lamps (Amber & White Lanterns, 18x46) + Crisp Stepped Pixel Halo
    for mode, lantern_col, core_col in (
        ("amber", (246, 148, 44, 255), (255, 232, 132, 255)),
        ("white", (224, 224, 236, 255), (255, 248, 224, 255)),
    ):
        lp = Image.new("RGBA", (18, 46), (0, 0, 0, 0))
        d = ImageDraw.Draw(lp)
        d.ellipse([4, 40, 14, 45], fill=SHADOW_DEEP)
        d.rectangle([6, 38, 11, 42], fill=SLATE_DARK)
        d.rectangle([8, 18, 9, 39], fill=SLATE_MID)
        # Lantern housing + warm glass
        d.rectangle([5, 6, 12, 17], fill=SLATE_DARK)
        d.rectangle([6, 8, 11, 15], fill=lantern_col)
        d.rectangle([7, 9, 10, 13], fill=core_col)
        d.polygon([(4, 6), (9, 2), (13, 6)], fill=SLATE_LITE)
        lp = px_outline(lp, INK)
        lp.save(os.path.join(CAMPUS_DIR, f"lamp_post_{mode}.png"))

    glow = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
    gp = glow.load()
    for y in range(48):
        for x in range(48):
            dist = math.hypot(x - 24, y - 24) / 24.0
            if dist < 1.0:
                a = int(125 * ((1.0 - dist) ** 2))
                gp[x, y] = (255, 198, 96, a)
    glow.save(os.path.join(CAMPUS_DIR, "lamp_glow.png"))

    # Flowerbed Planter (132x38) — SW & SE facade planters
    fb = Image.new("RGBA", (132, 38), (0, 0, 0, 0))
    d = ImageDraw.Draw(fb)
    d.rectangle([2, 28, 129, 36], fill=SHADOW_SOFT)
    d.rectangle([3, 18, 128, 32], fill=CREAM_MID)
    d.rectangle([5, 20, 126, 26], fill=CREAM_BASE)
    fb = px_outline(fb, INK_STONE)
    for fx in range(12, 122, 14):
        draw_leaf_cluster(fb, fx, 15, 10, 8, fx + 800)
    # Flowers (vivid 3x3 & 3x2 blossom rosettes)
    fd = ImageDraw.Draw(fb)
    for _i in range(42):
        fx = int(10 + hash2(_i, 1, 77) * 110)
        fy = int(8 + hash2(_i, 2, 77) * 12)
        col = [(242, 92, 156, 255), (252, 164, 206, 255), (186, 122, 242, 255), (252, 214, 78, 255)][_i % 4]
        fd.rectangle([fx - 1, fy - 1, fx + 1, fy + 1], fill=col)
        fd.point((fx, fy), fill=(255, 246, 210, 255))
    fb.save(os.path.join(CAMPUS_DIR, "flowerbed_planter.png"))

    # South Border Flower Hedge Strip (96x34)
    fh = Image.new("RGBA", (96, 34), (0, 0, 0, 0))
    for fx in range(8, 90, 12):
        draw_leaf_cluster(fh, fx, 18, 11, 9, fx + 910)
    fhd = ImageDraw.Draw(fh)
    for _i in range(36):
        fx = int(5 + hash2(_i, 3, 91) * 86)
        fy = int(10 + hash2(_i, 4, 91) * 15)
        col = [(242, 92, 156, 255), (252, 214, 78, 255), (186, 122, 242, 255), (252, 246, 232, 255)][_i % 4]
        fhd.rectangle([fx - 1, fy - 1, fx + 1, fy + 1], fill=col)
        fhd.point((fx, fy), fill=(255, 246, 210, 255))
    fh.save(os.path.join(CAMPUS_DIR, "flower_hedge_strip.png"))


# ═══════════════════════════════════════════════════════════════════════════
# 3. HERO V1 INTERIOR FURNITURE & CUSTOM EFFECTS SPRITES
# ═══════════════════════════════════════════════════════════════════════════
def build_interior_heroes():
    def save_f(name: str, im: Image.Image):
        im.save(os.path.join(FURN_DIR, f"{name}.png"))

    # ── Shared Basics ──
    save_f("v1_potted_ficus", draw_potted_ficus(26, 36, 15))
    save_f("v1_potted_bush", draw_potted_ficus(22, 28, 37))

    # Ginger Cat (24x16)
    cat = Image.new("RGBA", (24, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(cat)
    d.ellipse([2, 10, 21, 15], fill=SHADOW_SOFT)
    d.ellipse([4, 5, 19, 13], fill=(232, 148, 56, 255))
    d.ellipse([14, 4, 21, 11], fill=(246, 168, 72, 255))
    d.polygon([(4, 6), (2, 2), (7, 4)], fill=(232, 148, 56, 255))
    d.polygon([(8, 6), (9, 2), (11, 5)], fill=(232, 148, 56, 255))
    d.line([(10, 6), (10, 11)], fill=(182, 92, 28, 255))
    d.line([(13, 6), (13, 11)], fill=(182, 92, 28, 255))
    cat = px_outline(cat, INK)
    save_f("v1_ginger_cat", cat)

    # Cozy Blue Sofa (50x28) + Vertical West-Wall Sofa (28x48)
    sofa = Image.new("RGBA", (50, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(sofa)
    d.rectangle([2, 21, 47, 26], fill=SHADOW_SOFT)
    d.rectangle([4, 4, 45, 22], fill=(42, 82, 178, 255))
    d.rectangle([8, 6, 41, 13], fill=(66, 116, 218, 255))
    d.rectangle([8, 13, 41, 19], fill=(56, 102, 206, 255))
    d.line([(24, 6), (24, 19)], fill=(34, 64, 146, 255))
    d.rectangle([3, 8, 8, 21], fill=(52, 98, 198, 255))
    d.rectangle([41, 8, 46, 21], fill=(52, 98, 198, 255))
    save_f("v1_sofa_blue", px_outline(sofa, INK))

    sofav = Image.new("RGBA", (28, 48), (0, 0, 0, 0))
    d = ImageDraw.Draw(sofav)
    d.rectangle([3, 4, 25, 45], fill=SHADOW_SOFT)
    d.rectangle([4, 4, 23, 43], fill=(42, 82, 178, 255))
    d.rectangle([4, 7, 11, 40], fill=(34, 64, 146, 255))  # West backrest
    d.rectangle([11, 8, 21, 39], fill=(66, 116, 218, 255))  # Seat cushions
    d.line([(11, 24), (21, 24)], fill=(34, 64, 146, 255))
    d.rectangle([6, 3, 21, 8], fill=(52, 98, 198, 255))
    d.rectangle([6, 39, 21, 44], fill=(52, 98, 198, 255))
    save_f("v1_sofa_blue_v", px_outline(sofav, INK))

    # Mauve Armchair (32x26)
    mauve = Image.new("RGBA", (32, 26), (0, 0, 0, 0))
    d = ImageDraw.Draw(mauve)
    d.rectangle([3, 19, 28, 24], fill=SHADOW_SOFT)
    d.rectangle([4, 5, 27, 20], fill=(122, 92, 144, 255))
    d.rectangle([8, 7, 23, 16], fill=(154, 122, 176, 255))
    d.rectangle([3, 9, 8, 19], fill=(104, 76, 124, 255))
    d.rectangle([23, 9, 28, 19], fill=(104, 76, 124, 255))
    save_f("v1_sofa_mauve", px_outline(mauve, INK))

    # Dark Bar Stool & Table Stool
    bs = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(bs)
    d.ellipse([2, 11, 13, 15], fill=SHADOW_SOFT)
    d.rectangle([3, 3, 12, 10], fill=SLATE_MID)
    d.rectangle([4, 4, 11, 8], fill=SLATE_LITE)
    d.rectangle([5, 10, 7, 13], fill=SLATE_DARK)
    d.rectangle([9, 10, 11, 13], fill=SLATE_DARK)
    save_f("v1_bar_stool", px_outline(bs, INK))
    save_f("v1_dark_stool", px_outline(bs, INK))

    # ── Home Workspace Hero Props ──
    ceo = draw_beveled_desk(108, 36)
    # Corner return extension left & right monitor setup
    mon_c = draw_monitor(24, 18)
    mon_l = draw_monitor(16, 15, MON_BG, MON_CYAN)
    ceo.alpha_composite(mon_l, (14, 7))
    ceo.alpha_composite(mon_c, (44, 4))
    save_f("v1_ceo_exec_desk", ceo)

    hw_team = draw_beveled_desk(70, 28)
    hw_team.alpha_composite(draw_monitor(18, 15), (26, 4))
    save_f("v1_hw_team_desk", hw_team)

    # Built-in media/cabinet wall shelf (150x24)
    mw = Image.new("RGBA", (150, 24), (0, 0, 0, 0))
    d = ImageDraw.Draw(mw)
    d.rectangle([1, 1, 148, 22], fill=WALNUT_DARK)
    for sx in (4, 34, 68, 104, 128):
        bw = 26 if sx != 68 else 32
        d.rectangle([sx, 3, sx + bw, 19], fill=WALNUT_MID if sx % 2 else (24, 34, 54, 255))
        if sx in (34, 68):
            d.rectangle([sx + 3, 5, sx + bw - 3, 16], fill=MON_CYAN if sx == 68 else (218, 66, 74, 255))
        else:
            for bx in range(sx + 2, sx + bw - 2, 4):
                d.rectangle([bx, 5, bx + 2, 16], fill=[(200, 70, 70, 255), (70, 160, 200, 255), (220, 180, 70, 255)][bx % 3])
    save_f("v1_hw_media_wall", px_outline(mw, INK))

    # ── CEO Brain Core Hologram & Curved Consoles ──
    brain = Image.new("RGBA", (96, 92), (0, 0, 0, 0))
    bp = brain.load()
    cx, cy = 48, 45
    for y in range(92):
        for x in range(96):
            dx, dy = (x - cx) / 42.0, (y - cy) / 38.0
            dist = math.hypot(dx, dy)
            if dist < 1.18:
                halo_a = int(max(0.0, (1.18 - dist) / 1.18) * 215)
                bp[x, y] = (196, 104, 255, halo_a)
            if 0.86 <= dist <= 0.94 and ((int(math.atan2(dy, dx) * 16) % 2) == 0):
                bp[x, y] = (255, 226, 255, 255)
            bx = (x - cx) / 25.0
            by = (y - cy) / 21.0
            hem = (abs(bx) < 0.95 and by * by * 1.12 + bx * bx * 0.86 < 0.90) or (abs(bx) < 0.36 and 0.65 < by < 1.08)
            if hem:
                gfold = math.sin(bx * 8.5 + math.sin(by * 5.0)) * math.cos(by * 7.0)
                if abs(bx) < 0.06 and by < 0.55:
                    bp[x, y] = (178, 66, 244, 255)
                elif gfold > 0.25:
                    bp[x, y] = (255, 248, 255, 255)
                elif gfold > -0.10:
                    bp[x, y] = (255, 184, 255, 255)
                else:
                    bp[x, y] = (238, 114, 248, 255)
    # Save directly to effects/ceo_brain_large.png and furniture/
    brain.save(os.path.join(EFFECTS_DIR, "ceo_brain_large.png"))
    save_f("v1_brain_holo", brain)

    # Curved North Console Arc (192x76) — concave dark console arc + purple/blue wall displays
    arc = Image.new("RGBA", (192, 76), (0, 0, 0, 0))
    ap = arc.load()
    for y in range(6, 72):
        for x in range(8, 184):
            nx = (x - 96) / 86.0
            curve_y = 66 - math.sqrt(max(0.0, 1.0 - nx * nx)) * 54
            if curve_y - 16 <= y <= curve_y + 2:
                ap[x, y] = (46, 48, 66, 255) if y < curve_y - 6 else (154, 92, 44, 255)
            # Glowing console monitors along curve
            if curve_y - 14 <= y <= curve_y - 5:
                seg = int((nx + 0.9) * 5)
                if (abs(nx) < 0.25) and y > curve_y - 12:
                    ap[x, y] = (164, 72, 248, 255) if y % 2 == 0 else (218, 152, 255, 255)
                elif (seg in (1, 2, 6, 7)) and int((nx * 20)) % 2 == 0:
                    ap[x, y] = MON_GLOW if y % 2 else MON_CYAN
    arc = px_outline(arc, INK)
    save_f("v1_brain_north_arc", arc)

    # Curved Foreground Operator Console (94x38)
    fc = draw_beveled_desk(94, 38, OAK_BASE, OAK_LITE, OAK_MID, OAK_DARK)
    fc.alpha_composite(draw_monitor(28, 18, (32, 18, 64, 255), (218, 148, 255, 255), facing_south=False), (33, 5))
    fc.alpha_composite(draw_monitor(16, 14, MON_DARK, MON_GLOW, False), (12, 10))
    fc.alpha_composite(draw_monitor(16, 14, MON_DARK, MON_GLOW, False), (66, 10))
    save_f("v1_brain_front_console", fc)

    sc = Image.new("RGBA", (28, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(sc)
    d.rectangle([2, 24, 25, 30], fill=SHADOW_SOFT)
    d.rectangle([4, 4, 23, 25], fill=SLATE_DARK)
    d.rectangle([6, 6, 21, 18], fill=MON_DARK)
    d.rectangle([8, 8, 19, 15], fill=MON_GLOW)
    save_f("v1_brain_side_console", px_outline(sc, INK))

    bc = Image.new("RGBA", (26, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(bc)
    d.rectangle([3, 21, 22, 26], fill=SHADOW_SOFT)
    d.rectangle([6, 8, 19, 22], fill=OAK_MID)
    d.rectangle([8, 4, 17, 13], fill=(248, 162, 54, 255))
    d.rectangle([10, 6, 15, 11], fill=(255, 232, 132, 255))
    save_f("v1_brain_beacon", px_outline(bc, INK))

    # ── Showcase Props ──
    sl = draw_beveled_desk(134, 32)
    for mx in (22, 52, 82, 108):
        sl.alpha_composite(draw_monitor(18, 14), (mx, 5))
    draw_leaf_cluster(sl, 10, 12, 7, 6, 70)
    save_f("v1_showcase_table_long", sl)

    ss = draw_beveled_desk(86, 26)
    for mx in (14, 38, 60):
        ss.alpha_composite(draw_monitor(16, 13), (mx, 4))
    save_f("v1_showcase_table_sec", ss)

    bp_wall = Image.new("RGBA", (106, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(bp_wall)
    d.rectangle([1, 1, 104, 26], fill=OAK_MID)
    for idx, rx0 in enumerate((6, 38, 72)):
        d.rectangle([rx0, 4, rx0 + 28, 22], fill=(26, 88, 188, 255))
        d.rectangle([rx0 + 2, 6, rx0 + 26, 20], fill=(42, 128, 224, 255))
        d.line([(rx0 + 4, 10), (rx0 + 22, 10)], fill=MON_WHITE)
        d.rectangle([rx0 + 5, 13, rx0 + 20, 18], outline=MON_GLOW)
    save_f("v1_showcase_blueprint_wall", px_outline(bp_wall, INK))

    cw = Image.new("RGBA", (44, 24), (0, 0, 0, 0))
    d = ImageDraw.Draw(cw)
    d.rectangle([1, 1, 42, 22], fill=SLATE_DARK)
    d.rectangle([3, 3, 40, 19], fill=MON_BG)
    bar_cols = [(236, 92, 92, 255), (244, 178, 72, 255), (86, 206, 128, 255), (88, 182, 248, 255)]
    for i, bh_v in enumerate((6, 11, 8, 13)):
        d.rectangle([6 + i * 8, 18 - bh_v, 11 + i * 8, 18], fill=bar_cols[i])
    save_f("v1_showcase_chart_wall", px_outline(cw, INK))

    pb = Image.new("RGBA", (36, 48), (0, 0, 0, 0))
    d = ImageDraw.Draw(pb)
    d.polygon([(4, 2), (32, 10), (32, 46), (4, 38)], fill=OAK_MID)
    d.polygon([(7, 6), (29, 13), (29, 41), (7, 34)], fill=(236, 212, 174, 255))
    for py_n, col in ((12, (238, 108, 132, 255)), (22, (114, 192, 242, 255)), (30, (244, 206, 86, 255))):
        d.rectangle([11, py_n, 24, py_n + 6], fill=col)
    save_f("v1_showcase_pinboard", px_outline(pb, INK))

    # ── Agent Space Pods & White AI Robot NPC ──
    pod = Image.new("RGBA", (46, 42), (0, 0, 0, 0))
    d = ImageDraw.Draw(pod)
    d.ellipse([2, 6, 43, 39], fill=SHADOW_SOFT)
    d.ellipse([3, 3, 42, 34], fill=OAK_DARK)
    d.ellipse([4, 4, 41, 30], fill=OAK_BASE)
    d.ellipse([6, 6, 39, 25], fill=OAK_LITE)
    pod.alpha_composite(draw_monitor(16, 14), (15, 7))
    save_f("v1_agent_round_pod", px_outline(pod, INK))

    hpod = Image.new("RGBA", (46, 54), (0, 0, 0, 0))
    hpod.alpha_composite(pod, (0, 12))
    # Floating holographic bright cyan square UI panel
    hd = ImageDraw.Draw(hpod)
    hd.rectangle([10, 2, 35, 22], fill=(64, 152, 255, 235), outline=(196, 242, 255, 255))
    hd.line([(13, 8), (32, 8)], fill=MON_WHITE)
    hd.rectangle([14, 11, 29, 18], outline=MON_WHITE)
    save_f("v1_agent_holo_pod", hpod)

    # White AI Bot NPC (22x28)
    bot = Image.new("RGBA", (22, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(bot)
    d.ellipse([5, 22, 16, 26], fill=SHADOW_SOFT)
    # Torso & arms
    d.rectangle([6, 15, 15, 23], fill=(224, 234, 244, 255))
    d.rectangle([4, 16, 6, 20], fill=(186, 204, 222, 255))
    d.rectangle([15, 16, 17, 20], fill=(186, 204, 222, 255))
    # Round glossy head + cyan visor
    d.ellipse([4, 3, 17, 15], fill=(246, 250, 255, 255))
    d.rectangle([6, 7, 15, 12], fill=(24, 52, 92, 255))
    d.rectangle([7, 8, 10, 10], fill=(92, 236, 255, 255))
    d.rectangle([12, 8, 14, 10], fill=(92, 236, 255, 255))
    save_f("v1_ai_bot_npc", px_outline(bot, INK))

    # ── Command Hub Panoramic Wall Consoles + Front Dispatch ──
    cw_wall = Image.new("RGBA", (140, 56), (0, 0, 0, 0))
    d = ImageDraw.Draw(cw_wall)
    # Curved console desk
    d.arc([8, 12, 131, 56], 180, 360, fill=OAK_BASE, width=14)
    d.arc([10, 14, 129, 54], 180, 360, fill=OAK_LITE, width=6)
    cw_wall = px_outline(cw_wall, INK)
    # 4 large glowing cyan telemetry monitors along top arc
    for mx, my in ((26, 6), (52, 2), (76, 2), (98, 6)):
        cw_wall.alpha_composite(draw_monitor(20, 18, MON_DARK, MON_GLOW), (mx, my))
    save_f("v1_command_curved_wall", cw_wall)

    cd_desk = draw_beveled_desk(76, 32)
    cd_desk.alpha_composite(draw_monitor(16, 14), (10, 4))
    cd_desk.alpha_composite(draw_monitor(16, 14), (50, 4))
    save_f("v1_command_dispatch_desk", cd_desk)

    spk = Image.new("RGBA", (22, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(spk)
    d.rectangle([2, 24, 19, 30], fill=SHADOW_SOFT)
    d.rectangle([4, 4, 17, 26], fill=SLATE_MID)
    d.rectangle([6, 6, 15, 16], fill=CREAM_BASE)
    save_f("v1_command_speaker_tower", px_outline(spk, INK))

    # ── Office Floor ──
    ow = draw_beveled_desk(68, 32)
    ow.alpha_composite(draw_monitor(16, 14), (14, 4))
    ow.alpha_composite(draw_monitor(16, 14), (40, 4))
    save_f("v1_office_workstation_oak", ow)

    fc_art = Image.new("RGBA", (24, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(fc_art)
    d.rectangle([1, 1, 22, 26], fill=OAK_MID)
    d.rectangle([3, 3, 20, 24], fill=(246, 240, 226, 255))
    d.line([(6, 18), (12, 10), (18, 12)], fill=(214, 72, 62, 255), width=2)
    save_f("v1_framed_chart", px_outline(fc_art, INK))

    # ── Knowledge Hub Hero Props ──
    gs = Image.new("RGBA", (40, 74), (0, 0, 0, 0))
    d = ImageDraw.Draw(gs)
    d.rectangle([2, 64, 37, 72], fill=SHADOW_SOFT)
    # Upright tall wall-hugging walnut library bookcase (no floating skew!)
    d.rectangle([4, 18, 35, 67], fill=WALNUT_DARK)
    d.rectangle([6, 20, 33, 63], fill=WALNUT_MID)
    d.rectangle([4, 16, 35, 20], fill=OAK_LITE)
    for row_y in (28, 40, 52, 61):
        d.rectangle([7, row_y - 7, 32, row_y - 1], fill=(38, 24, 20, 255))
        for bx in range(8, 31, 3):
            d.rectangle([bx, row_y - 6, bx + 1, row_y - 1], fill=[(212, 82, 72, 255), (226, 186, 74, 255), (74, 164, 212, 255), (96, 188, 112, 255)][bx % 4])
    # Iconic Blue Terrestrial Globe perched cleanly atop NW corner
    d.rectangle([10, 13, 18, 17], fill=OAK_MID)
    d.ellipse([5, 1, 22, 16], fill=(42, 144, 232, 255))
    d.ellipse([9, 4, 16, 11], fill=(86, 198, 112, 255))
    d.point((10, 4), fill=MON_WHITE)
    save_f("v1_knowledge_globe_shelf", px_outline(gs, INK))

    st = Image.new("RGBA", (44, 44), (0, 0, 0, 0))
    d = ImageDraw.Draw(st)
    d.ellipse([2, 8, 41, 41], fill=SHADOW_SOFT)
    d.ellipse([3, 4, 40, 37], fill=OAK_DARK)
    d.ellipse([4, 5, 39, 34], fill=OAK_BASE)
    d.ellipse([7, 7, 36, 30], fill=OAK_LITE)
    d.ellipse([16, 13, 27, 23], fill=(46, 168, 242, 255))  # Glowing blue study terminal/book
    d.rectangle([8, 14, 14, 20], fill=(246, 238, 218, 255))
    save_f("v1_knowledge_study_table", px_outline(st, INK))

    bc_k = draw_beveled_desk(28, 124, WALNUT_BASE, WALNUT_LITE, WALNUT_MID, WALNUT_DARK)
    bc_k.alpha_composite(draw_monitor(14, 14), (7, 46))
    save_f("v1_knowledge_bar_counter", bc_k)

    kh = Image.new("RGBA", (58, 46), (0, 0, 0, 0))
    for i in range(4):
        draw_leaf_cluster(kh, 12 + i * 11, 10 + i * 8, 9, 8, 920 + i)
    save_f("v1_knowledge_hedge", kh)

    # ── Meeting Room ──
    mt = draw_beveled_desk(86, 42)
    mt.alpha_composite(draw_monitor(15, 13), (18, 10))
    mt.alpha_composite(draw_monitor(16, 14), (42, 7))
    mt.alpha_composite(draw_monitor(14, 12), (56, 16))
    save_f("v1_meeting_table", mt)

    ms = Image.new("RGBA", (58, 28), (0, 0, 0, 0))
    d = ImageDraw.Draw(ms)
    d.rectangle([1, 1, 56, 26], fill=SLATE_DARK)
    d.rectangle([4, 4, 53, 22], fill=(22, 48, 86, 255))
    d.line([(8, 18), (16, 12), (24, 15), (34, 7), (46, 9)], fill=(198, 242, 255, 255), width=2)
    save_f("v1_meeting_screen", px_outline(ms, INK))

    msp = Image.new("RGBA", (20, 34), (0, 0, 0, 0))
    d = ImageDraw.Draw(msp)
    d.rectangle([1, 1, 18, 32], fill=SLATE_DARK)
    d.rectangle([3, 3, 16, 29], fill=MON_BG)
    for y in range(6, 26, 4):
        d.line([(5, y), (14, y)], fill=MON_GLOW)
    save_f("v1_meeting_side_panel", px_outline(msp, INK))

    # ── AI Club Hero Props ──
    neon = Image.new("RGBA", (72, 72), (0, 0, 0, 0))
    np_px = neon.load()
    for y in range(72):
        for x in range(72):
            dist = math.hypot(x - 36, y - 36) / 34.0
            if dist < 1.0:
                if 0.74 <= dist <= 0.88:
                    np_px[x, y] = (232, 134, 255, 255)
                elif 0.68 <= dist < 0.74 or 0.88 < dist <= 0.94:
                    np_px[x, y] = (176, 62, 244, 210)
                elif dist < 0.68:
                    np_px[x, y] = (74, 22, 122, 225)
                else:
                    a = int(120 * max(0.0, (1.0 - dist) / 0.12))
                    np_px[x, y] = (166, 52, 242, a)
    nd = ImageDraw.Draw(neon)
    # Crisp 2px bold pixel-art 'AI' + 'CLUB' glyphs
    GLYPHS = {
        "A": ["0110", "1001", "1111", "1001", "1001"],
        "I": ["111", "010", "010", "010", "111"],
        "C": ["0111", "1000", "1000", "1000", "0111"],
        "L": ["1000", "1000", "1000", "1000", "1111"],
        "U": ["1001", "1001", "1001", "1001", "0110"],
        "B": ["1110", "1001", "1110", "1001", "1110"],
    }
    def draw_px_word(word, x0, y0, scale=2, fill=(255, 242, 255, 255)):
        cx_w = x0
        for ch in word:
            g = GLYPHS[ch]
            for r_i, row in enumerate(g):
                for c_i, bit in enumerate(row):
                    if bit == "1":
                        nd.rectangle([cx_w + c_i * scale, y0 + r_i * scale, cx_w + (c_i + 1) * scale - 1, y0 + (r_i + 1) * scale - 1], fill=fill)
            cx_w += (len(g[0]) + 1) * scale
    draw_px_word("AI", 27, 21, 2)
    draw_px_word("CLUB", 18, 36, 2)
    neon.save(os.path.join(EFFECTS_DIR, "ai_club_neon.png"))
    save_f("v1_ai_club_neon", neon)

    gt = draw_beveled_desk(56, 48, WALNUT_BASE, WALNUT_LITE, WALNUT_MID, WALNUT_DARK)
    d = ImageDraw.Draw(gt)
    d.rectangle([6, 6, 49, 34], fill=(122, 54, 186, 255))
    d.ellipse([18, 12, 37, 27], fill=(92, 212, 255, 255))
    save_f("v1_ai_club_game_table", gt)

    dj = Image.new("RGBA", (60, 42), (0, 0, 0, 0))
    d = ImageDraw.Draw(dj)
    d.rectangle([2, 32, 57, 40], fill=SHADOW_SOFT)
    d.rectangle([3, 10, 56, 35], fill=(38, 62, 118, 255))
    d.rectangle([5, 12, 54, 22], fill=(66, 106, 178, 255))
    # Golden trophy / lamps on counter
    for tx in (18, 34):
        d.ellipse([tx - 4, 4, tx + 4, 12], fill=(248, 202, 74, 255))
        d.rectangle([tx - 2, 12, tx + 2, 16], fill=(196, 142, 36, 255))
    save_f("v1_ai_club_dj_counter", px_outline(dj, INK))

    pt = draw_beveled_desk(78, 40)
    d = ImageDraw.Draw(pt)
    d.rectangle([6, 6, 71, 27], fill=(34, 122, 72, 255))
    d.rectangle([8, 8, 69, 25], fill=(46, 152, 92, 255))
    # Pool balls + pockets
    for px_c, py_c in ((8, 8), (38, 8), (69, 8), (8, 25), (38, 25), (69, 25)):
        d.ellipse([px_c - 2, py_c - 2, px_c + 2, py_c + 2], fill=INK)
    for bx, by, bc in ((24, 15, (250, 246, 232, 255)), (48, 14, (238, 72, 72, 255)), (52, 16, (244, 198, 64, 255)), (50, 19, (64, 146, 238, 255))):
        d.ellipse([bx - 2, by - 2, bx + 2, by + 2], fill=bc)
    save_f("v1_pool_table", pt)

    vr = Image.new("RGBA", (48, 36), (0, 0, 0, 0))
    d = ImageDraw.Draw(vr)
    d.rectangle([2, 2, 45, 33], fill=WALNUT_DARK)
    d.rectangle([4, 4, 43, 30], fill=(30, 38, 64, 255))
    for rx in range(6, 40, 6):
        d.rectangle([rx, 6, rx + 4, 14], fill=[(238, 84, 96, 255), (96, 212, 252, 255), (248, 202, 72, 255)][rx % 3])
        d.rectangle([rx, 17, rx + 4, 25], fill=[(112, 224, 126, 255), (232, 114, 232, 255), (248, 146, 72, 255)][rx % 3])
    save_f("v1_vending_rack", px_outline(vr, INK))

    va = Image.new("RGBA", (22, 92), (0, 0, 0, 0))
    d = ImageDraw.Draw(va)
    d.rectangle([1, 1, 20, 90], fill=SLATE_DARK)
    for vy in range(4, 86, 14):
        d.rectangle([4, vy, 17, vy + 10], fill=[(56, 132, 232, 255), (218, 78, 138, 255), (246, 176, 62, 255), (86, 212, 148, 255)][(vy // 14) % 4])
    save_f("v1_vertical_arcade_wall", px_outline(va, INK))

    # ── Reception Horseshoe Crescent Greeting Counter (96x48) ──
    rec = Image.new("RGBA", (96, 48), (0, 0, 0, 0))
    rp = rec.load()
    rcx, rcy = 48.0, 12.0
    for y in range(4, 45):
        for x in range(4, 92):
            nx = (x - rcx) / 42.0
            ny = (y - rcy) / 28.0
            d_ring = math.hypot(nx, ny)
            if y >= rcy - 2 and 0.50 <= d_ring <= 1.0:
                if d_ring > 0.88:
                    rp[x, y] = CREAM_MID  # Outer stone bevel drop
                elif d_ring > 0.58:
                    rp[x, y] = CREAM_BASE if y < 28 else CREAM_HIGH  # Cream curved countertop
                else:
                    rp[x, y] = OAK_DARK  # Inner mahogany apron
    rec = px_outline(rec, INK)
    # 4 glowing cyan monitors along inner crescent rim
    rec.alpha_composite(draw_monitor(14, 12, MON_DARK, MON_GLOW, False), (14, 18))
    rec.alpha_composite(draw_monitor(16, 13, MON_DARK, MON_GLOW, False), (29, 25))
    rec.alpha_composite(draw_monitor(16, 13, MON_DARK, MON_GLOW, False), (51, 25))
    rec.alpha_composite(draw_monitor(14, 12, MON_DARK, MON_GLOW, False), (68, 18))
    save_f("v1_reception_crescent", rec)

    # Reception Back Hedge & Art (72x22)
    rb = Image.new("RGBA", (72, 22), (0, 0, 0, 0))
    d = ImageDraw.Draw(rb)
    d.rectangle([16, 4, 30, 18], fill=OAK_MID, outline=INK)
    d.rectangle([18, 6, 28, 16], fill=(54, 136, 198, 255))
    d.rectangle([42, 4, 56, 18], fill=OAK_MID, outline=INK)
    d.rectangle([44, 6, 54, 16], fill=(64, 162, 122, 255))
    draw_leaf_cluster(rb, 8, 12, 7, 7, 650)
    draw_leaf_cluster(rb, 64, 12, 7, 7, 651)
    save_f("v1_reception_back_wall", rb)

    # Secondary Co-Worker Static NPCs (20x26) for extra workstations
    for key, shirt, hair in (("v1_worker_npc_a", (54, 134, 214, 255), (38, 28, 24, 255)),
                             ("v1_worker_npc_b", (118, 62, 166, 255), (96, 46, 28, 255))):
        np_c = Image.new("RGBA", (20, 26), (0, 0, 0, 0))
        d = ImageDraw.Draw(np_c)
        d.ellipse([4, 20, 15, 25], fill=SHADOW_SOFT)
        d.rectangle([5, 13, 14, 21], fill=shirt)
        d.rectangle([6, 5, 13, 13], fill=(242, 196, 156, 255))
        d.rectangle([5, 3, 14, 8], fill=hair)
        d.point((8, 10), fill=INK)
        d.point((11, 10), fill=INK)
        save_f(key, px_outline(np_c, INK))


def build_contact_sheet():
    paths = sorted(glob.glob(os.path.join(FURN_DIR, "v1_*.png"))) + sorted(glob.glob(os.path.join(CAMPUS_DIR, "*.png")))
    cols = 6
    cw, ch = 136, 110
    rows = (len(paths) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * cw, rows * ch), (26, 28, 36, 255))
    d = ImageDraw.Draw(sheet)
    for i, p in enumerate(paths):
        im = Image.open(p).convert("RGBA")
        c = i % cols
        r = i // cols
        x0, y0 = c * cw, r * ch
        d.rectangle([x0 + 1, y0 + 1, x0 + cw - 2, y0 + ch - 2], outline=(62, 70, 92, 255))
        sc = min((cw - 14) / max(1, im.width), (ch - 28) / max(1, im.height))
        if sc > 1.5:
            sc = 1.5
        nw, nh = max(1, int(im.width * sc)), max(1, int(im.height * sc))
        res = im.resize((nw, nh), Image.NEAREST)
        sheet.paste(res, (x0 + (cw - nw) // 2, y0 + 6 + (ch - 28 - nh) // 2), res)
        lbl = os.path.basename(p).replace(".png", "")[:20]
        d.text((x0 + 5, y0 + ch - 22), lbl, fill=(224, 232, 244, 255))
        d.text((x0 + 5, y0 + ch - 11), f"{im.width}x{im.height}", fill=(142, 212, 152, 255))
    sheet.save(SHEET_OUT)
    print(f"Generated {len(paths)} Stage C sprites -> {SHEET_OUT}")


if __name__ == "__main__":
    build_outdoor_tileset()
    build_trees()
    build_pond_and_bridge()
    build_campus_furniture()
    build_interior_heroes()
    build_contact_sheet()
