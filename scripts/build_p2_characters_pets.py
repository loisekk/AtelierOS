"""
AtelierOS Phase D / Problem 02 — Character & Pet Companion Sprite Generator

Generates:
  1) 8 Original AtelierOS Archetype Character Spritesheets (48x48 frames, 4x12 grid = 192x576)
     plus 4 distinct Coworker variants (`coworker_a..d`) and animated AI Bot (`p2_ai_bot_sheet.png`).
     True 4-directional walk (down, up, left, right) + idle, type, think, read,
     interact, sit, celebrate, and type_up (back-facing seated typing).
  2) 2 Top-Down 4-Direction Pet Companion Spritesheets (32x32 frames, 4x10 grid = 128x320):
     - `pet_cat_ginger` (Home Workspace ginger tabby cat, sleeping + roaming states)
     - `pet_dog_office` (Top-down warm amber-cream office pup, FrostDog timing metadata)
  3) Visual contact sheet: `research/atelieros-2d/contact-sheets/sheet_characters_pets.png`
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from PIL import Image, ImageDraw

PUB = "client/atelier-planner/public/assets/pixel-world"
CHAR_DIR = os.path.join(PUB, "characters")
PET_DIR = os.path.join(PUB, "pets")
FURN_DIR = os.path.join(PUB, "furniture")
SHEET_OUT = "research/atelieros-2d/contact-sheets/sheet_characters_pets.png"

os.makedirs(CHAR_DIR, exist_ok=True)
os.makedirs(PET_DIR, exist_ok=True)

OUTLINE = (26, 20, 22, 255)
SHOE = (44, 40, 48, 255)
SHOE_HI = (78, 72, 84, 255)
SHADOW = (18, 14, 22, 86)


def shade(rgb: tuple[int, int, int]) -> tuple[tuple[int, int, int, int], tuple[int, int, int, int], tuple[int, int, int, int]]:
    hi = tuple(min(255, int(c * 1.18 + 10)) for c in rgb) + (255,)
    base = rgb + (255,)
    sh = tuple(max(0, int(c * 0.72)) for c in rgb) + (255,)
    return hi, base, sh  # type: ignore[return-value]


def px_outline(img: Image.Image, col=OUTLINE) -> Image.Image:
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
                        dst[x, y] = col
                        break
    return out


@dataclass(frozen=True)
class CharSpec:
    key: str
    skin: tuple[int, int, int]
    hair: tuple[int, int, int]
    hair_style: str  # parted | messy | bun | bob | spiky | cropped | wavy | beret
    shirt: tuple[int, int, int]
    accent: tuple[int, int, int]
    pants: tuple[int, int, int]
    accessory: str  # tie | headphones | glasses | beret | visor | headset | pin | scarf | none


CHARS: list[CharSpec] = [
    CharSpec("ceo",          (246, 202, 168), (54, 38, 28),   "parted",  (44, 52, 68),   (204, 62, 64),  (32, 36, 46),   "tie"),
    CharSpec("engineering",  (242, 196, 162), (96, 58, 34),   "messy",   (42, 118, 206), (242, 178, 54), (38, 48, 66),   "headphones"),
    CharSpec("research",     (228, 178, 142), (112, 66, 38),  "bun",     (236, 240, 244),(48, 164, 152), (56, 62, 78),   "glasses"),
    CharSpec("design",       (248, 212, 184), (156, 56, 134), "bob",     (98, 56, 146),  (228, 84, 132), (42, 36, 52),   "beret"),
    CharSpec("qa",           (212, 160, 118), (42, 36, 34),   "spiky",   (66, 132, 88),  (244, 192, 62), (44, 48, 42),   "visor"),
    CharSpec("operations",   (184, 132, 96),  (34, 30, 32),   "cropped", (48, 76, 128),  (74, 212, 240), (36, 42, 54),   "headset"),
    CharSpec("marketing",    (244, 198, 164), (168, 78, 42),  "wavy",    (206, 98, 58),  (244, 216, 158),(48, 44, 46),   "scarf"),
    CharSpec("receptionist", (236, 190, 156), (40, 30, 30),   "bob",     (128, 62, 166), (238, 218, 248),(46, 38, 54),   "pin"),
    # Original ambient coworkers (for multi-seat desks)
    CharSpec("coworker_a",   (244, 200, 166), (72, 48, 32),   "parted",  (56, 134, 210), (220, 234, 248),(44, 50, 64),   "none"),
    CharSpec("coworker_b",   (218, 166, 126), (38, 28, 26),   "bun",     (176, 72, 98),  (246, 232, 224),(44, 42, 52),   "glasses"),
    CharSpec("coworker_c",   (166, 114, 78),  (32, 26, 26),   "cropped", (214, 152, 56), (244, 236, 218),(46, 46, 56),   "none"),
    CharSpec("coworker_d",   (248, 216, 188), (186, 134, 64), "wavy",    (68, 154, 146), (236, 244, 242),(48, 54, 62),   "scarf"),
]


def draw_char_frame(spec: CharSpec, action: str, fidx: int) -> Image.Image:
    """Render one crisp 48x48 pixel-art character frame (body ~34px tall)."""
    W, H = 48, 48
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    sk_hi, sk_b, sk_sh = shade(spec.skin)
    hr_hi, hr_b, hr_sh = shade(spec.hair)
    sh_hi, sh_b, sh_sh = shade(spec.shirt)
    ac_hi, ac_b, ac_sh = shade(spec.accent)
    pt_hi, pt_b, pt_sh = shade(spec.pants)

    facing = "down"
    if action == "walk_up" or action == "type_up":
        facing = "up"
    elif action == "walk_left":
        facing = "left"
    elif action == "walk_right":
        facing = "right"

    bob_y = 0
    if action in ("walk_down", "walk_up", "walk_left", "walk_right"):
        bob_y = -1 if fidx in (1, 3) else 0
    elif action == "celebrate":
        bob_y = -2 if fidx in (1, 2) else 0
    elif action == "idle" and fidx == 2:
        bob_y = 1

    # Ground shadow
    d.ellipse([15, 41, 32, 46], fill=SHADOW)

    cx = 24
    # Vertical body coordinates (feet ~44, head top ~8)
    hy = 9 + bob_y
    ty = 24 + bob_y
    ly = 35 + bob_y

    # ── LEGS & SHOES ──
    seated = action in ("type", "type_up", "sit")
    if facing in ("down", "up"):
        l_off = -2 if (action.startswith("walk") and fidx == 1) else (1 if (action.startswith("walk") and fidx == 3) else 0)
        r_off = -2 if (action.startswith("walk") and fidx == 3) else (1 if (action.startswith("walk") and fidx == 1) else 0)
        leg_h = 5 if seated else 8
        # Left leg
        d.rectangle([cx - 5, ly, cx - 2, ly + leg_h + l_off], fill=pt_b)
        d.rectangle([cx - 2, ly, cx - 2, ly + leg_h + l_off], fill=pt_sh)
        d.rectangle([cx - 6, ly + leg_h + l_off, cx - 2, ly + leg_h + 2 + l_off], fill=SHOE)
        # Right leg
        d.rectangle([cx + 1, ly, cx + 4, ly + leg_h + r_off], fill=pt_b)
        d.rectangle([cx + 4, ly, cx + 4, ly + leg_h + r_off], fill=pt_sh)
        d.rectangle([cx + 1, ly + leg_h + r_off, cx + 5, ly + leg_h + 2 + r_off], fill=SHOE)
    else:
        stride = 3 if fidx == 1 else (-3 if fidx == 3 else 0)
        # Side stride legs
        d.rectangle([cx - 3 + stride, ly, cx + 1 + stride, ly + 8], fill=pt_sh)
        d.rectangle([cx - 4 + stride, ly + 8, cx + 2 + stride, ly + 10], fill=SHOE)
        d.rectangle([cx - 2 - stride, ly, cx + 2 - stride, ly + 8], fill=pt_b)
        d.rectangle([cx - 3 - stride, ly + 8, cx + 3 - stride, ly + 10], fill=SHOE)

    # ── TORSO & ARMS ──
    if facing in ("down", "up"):
        d.rectangle([cx - 7, ty, cx + 6, ty + 11], fill=sh_b)
        d.rectangle([cx - 7, ty, cx - 5, ty + 11], fill=sh_hi)
        d.rectangle([cx + 4, ty, cx + 6, ty + 11], fill=sh_sh)
        d.line([(cx - 6, ty + 10), (cx + 5, ty + 10)], fill=sh_sh)
        if facing == "down":
            # Collar / tie / scarf / lab coat detail
            d.rectangle([cx - 2, ty, cx + 1, ty + 2], fill=(240, 238, 234, 255))
            if spec.accessory == "tie":
                d.rectangle([cx - 1, ty + 1, cx, ty + 8], fill=ac_b)
            elif spec.accessory == "scarf":
                d.rectangle([cx - 5, ty, cx + 4, ty + 3], fill=ac_b)
                d.rectangle([cx + 1, ty + 3, cx + 3, ty + 7], fill=ac_sh)
            elif spec.accessory == "pin":
                d.rectangle([cx + 2, ty + 3, cx + 3, ty + 4], fill=(246, 206, 82, 255))
        else:
            # Back collar seam
            d.line([(cx - 4, ty + 1), (cx + 3, ty + 1)], fill=sh_sh)
            d.line([(cx, ty + 2), (cx, ty + 9)], fill=sh_sh)

        # Arms by action
        if action == "celebrate":
            # Raised celebratory arms!
            d.rectangle([cx - 10, ty - 5, cx - 7, ty + 4], fill=sh_b)
            d.rectangle([cx - 10, ty - 7, cx - 8, ty - 5], fill=sk_b)
            d.rectangle([cx + 6, ty - 5, cx + 9, ty + 4], fill=sh_sh)
            d.rectangle([cx + 7, ty - 7, cx + 9, ty - 5], fill=sk_b)
        elif action in ("type", "type_up"):
            t_l = 1 if fidx % 2 == 0 else 0
            t_r = 0 if fidx % 2 == 0 else 1
            d.rectangle([cx - 9, ty + 2, cx - 7, ty + 8 + t_l], fill=sh_b)
            d.rectangle([cx - 8, ty + 7 + t_l, cx - 5, ty + 9 + t_l], fill=sk_b)
            d.rectangle([cx + 6, ty + 2, cx + 8, ty + 8 + t_r], fill=sh_sh)
            d.rectangle([cx + 4, ty + 7 + t_r, cx + 7, ty + 9 + t_r], fill=sk_b)
        elif action == "think":
            d.rectangle([cx - 9, ty + 2, cx - 7, ty + 9], fill=sh_b)
            d.rectangle([cx - 9, ty + 9, cx - 7, ty + 11], fill=sk_b)
            # Right arm lifted to chin
            d.rectangle([cx + 5, ty + 1, cx + 8, ty + 6], fill=sh_sh)
            d.rectangle([cx + 2, ty - 2, cx + 5, ty + 1], fill=sk_b)
        elif action == "read":
            d.rectangle([cx - 9, ty + 2, cx - 6, ty + 8], fill=sh_b)
            d.rectangle([cx + 5, ty + 2, cx + 8, ty + 8], fill=sh_sh)
            # Open book held in front
            d.rectangle([cx - 5, ty + 4, cx + 4, ty + 10], fill=(244, 236, 214, 255), outline=OUTLINE)
            d.line([(cx, ty + 5), (cx, ty + 9)], fill=(124, 92, 64, 255))
            if fidx in (1, 2):
                d.line([(cx + 1, ty + 6), (cx + 3, ty + 6)], fill=(90, 146, 206, 255))
        elif action == "interact":
            wave = -2 if fidx in (1, 3) else 0
            d.rectangle([cx - 9, ty + 2, cx - 7, ty + 9], fill=sh_b)
            d.rectangle([cx + 6, ty - 2 + wave, cx + 9, ty + 5], fill=sh_hi)
            d.rectangle([cx + 7, ty - 4 + wave, cx + 9, ty - 2 + wave], fill=sk_b)
        else:
            sw_l = 1 if (action.startswith("walk") and fidx == 3) else (-1 if (action.startswith("walk") and fidx == 1) else 0)
            sw_r = -sw_l
            d.rectangle([cx - 9, ty + 1 + sw_l, cx - 7, ty + 9 + sw_l], fill=sh_b)
            d.rectangle([cx - 9, ty + 9 + sw_l, cx - 7, ty + 11 + sw_l], fill=sk_b)
            d.rectangle([cx + 6, ty + 1 + sw_r, cx + 8, ty + 9 + sw_r], fill=sh_sh)
            d.rectangle([cx + 6, ty + 9 + sw_r, cx + 8, ty + 11 + sw_r], fill=sk_b)
    else:
        # Side profile torso & swinging arm
        d.rectangle([cx - 5, ty, cx + 4, ty + 11], fill=sh_b)
        d.rectangle([cx + 2, ty, cx + 4, ty + 11], fill=sh_sh)
        sw = 3 if fidx == 1 else (-3 if fidx == 3 else 0)
        d.rectangle([cx - 2 - sw // 2, ty + 2, cx + 1 - sw // 2, ty + 9], fill=sh_hi)
        d.rectangle([cx - 2 - sw // 2, ty + 9, cx + 1 - sw // 2, ty + 11], fill=sk_b)

    # ── HEAD & FACE ──
    if facing == "down":
        # Rounded head silhouette (x=16..31, y=hy..hy+14)
        d.rectangle([cx - 7, hy + 2, cx + 6, hy + 13], fill=sk_b)
        d.rectangle([cx - 6, hy + 1, cx + 5, hy + 14], fill=sk_b)
        d.rectangle([cx - 6, hy + 3, cx - 5, hy + 11], fill=sk_hi)
        d.rectangle([cx + 4, hy + 3, cx + 5, hy + 12], fill=sk_sh)
        d.line([(cx - 4, hy + 14), (cx + 3, hy + 14)], fill=sk_sh)
        # Expressive 2x2 eyes (blink on idle frame 2)
        if action == "idle" and fidx == 2:
            d.line([(cx - 4, hy + 9), (cx - 3, hy + 9)], fill=OUTLINE)
            d.line([(cx + 2, hy + 9), (cx + 3, hy + 9)], fill=OUTLINE)
        else:
            d.rectangle([cx - 4, hy + 8, cx - 3, hy + 10], fill=(32, 26, 30, 255))
            d.point((cx - 4, hy + 8), fill=(250, 250, 252, 255))
            d.rectangle([cx + 2, hy + 8, cx + 3, hy + 10], fill=(32, 26, 30, 255))
            d.point((cx + 2, hy + 8), fill=(250, 250, 252, 255))
        # Subtle mouth & blush
        d.line([(cx - 1, hy + 12), (cx + 1, hy + 12)], fill=(182, 108, 92, 255))

        # Hair styles (front)
        d.rectangle([cx - 7, hy, cx + 6, hy + 4], fill=hr_b)
        d.rectangle([cx - 6, hy - 1, cx + 5, hy + 1], fill=hr_hi)
        d.rectangle([cx - 8, hy + 2, cx - 6, hy + 7], fill=hr_b)
        d.rectangle([cx + 5, hy + 2, cx + 7, hy + 7], fill=hr_sh)
        if spec.hair_style == "messy":
            d.rectangle([cx - 5, hy - 2, cx - 2, hy], fill=hr_hi)
            d.rectangle([cx + 1, hy - 2, cx + 4, hy], fill=hr_b)
            d.rectangle([cx - 3, hy + 4, cx + 2, hy + 6], fill=hr_b)
        elif spec.hair_style == "spiky":
            for sx in (-6, -2, 2, 5):
                d.rectangle([cx + sx, hy - 3, cx + sx + 1, hy], fill=hr_hi)
        elif spec.hair_style == "bun":
            d.rectangle([cx - 3, hy - 4, cx + 2, hy - 1], fill=hr_b)
            d.rectangle([cx - 2, hy - 4, cx + 1, hy - 3], fill=hr_hi)
            d.rectangle([cx - 7, hy + 4, cx - 6, hy + 11], fill=hr_b)
            d.rectangle([cx + 5, hy + 4, cx + 6, hy + 11], fill=hr_sh)
        elif spec.hair_style in ("bob", "wavy"):
            d.rectangle([cx - 8, hy + 3, cx - 6, hy + 14], fill=hr_b)
            d.rectangle([cx + 5, hy + 3, cx + 7, hy + 14], fill=hr_sh)
            if spec.hair_style == "wavy":
                d.rectangle([cx - 7, hy + 14, cx - 5, hy + 17], fill=hr_b)
                d.rectangle([cx + 4, hy + 14, cx + 6, hy + 17], fill=hr_sh)

        # Accessories (front)
        if spec.accessory == "glasses":
            d.rectangle([cx - 5, hy + 7, cx - 2, hy + 10], outline=(62, 58, 68, 255))
            d.rectangle([cx + 1, hy + 7, cx + 4, hy + 10], outline=(62, 58, 68, 255))
            d.line([(cx - 1, hy + 8), (cx + 1, hy + 8)], fill=(62, 58, 68, 255))
        elif spec.accessory == "visor":
            d.rectangle([cx - 5, hy + 7, cx - 2, hy + 10], outline=(42, 46, 56, 255))
            d.rectangle([cx + 1, hy + 7, cx + 4, hy + 10], outline=(42, 46, 56, 255))
            d.line([(cx - 1, hy + 8), (cx + 1, hy + 8)], fill=(42, 46, 56, 255))
            d.point((cx - 5, hy + 7), fill=(252, 208, 76, 255))
            d.point((cx + 1, hy + 7), fill=(252, 208, 76, 255))
        elif spec.accessory == "headphones":
            d.rectangle([cx - 9, hy + 4, cx - 7, hy + 10], fill=ac_b)
            d.rectangle([cx + 6, hy + 4, cx + 8, hy + 10], fill=ac_sh)
            d.arc([cx - 8, hy - 3, cx + 7, hy + 6], 180, 360, fill=(44, 48, 60, 255), width=2)
        elif spec.accessory == "headset":
            d.rectangle([cx + 6, hy + 5, cx + 8, hy + 10], fill=(42, 46, 56, 255))
            d.line([(cx + 6, hy + 10), (cx + 2, hy + 12)], fill=ac_b)
        elif spec.accessory == "beret":
            d.rectangle([cx - 7, hy - 3, cx + 6, hy + 1], fill=ac_b)
            d.rectangle([cx - 5, hy - 4, cx + 4, hy - 2], fill=ac_hi)

    elif facing == "up":
        # Back of head (full hair skull + nape + neck)
        d.rectangle([cx - 7, hy, cx + 6, hy + 13], fill=hr_b)
        d.rectangle([cx - 6, hy - 1, cx + 5, hy + 14], fill=hr_b)
        d.rectangle([cx - 5, hy, cx + 3, hy + 3], fill=hr_hi)
        d.rectangle([cx + 4, hy + 2, cx + 6, hy + 12], fill=hr_sh)
        d.rectangle([cx - 2, hy + 13, cx + 1, hy + 15], fill=sk_sh)
        if spec.hair_style == "bun":
            d.rectangle([cx - 3, hy - 4, cx + 2, hy], fill=hr_hi)
        elif spec.hair_style in ("bob", "wavy"):
            d.rectangle([cx - 7, hy + 12, cx + 6, hy + 17], fill=hr_b)
        if spec.accessory == "headphones":
            d.rectangle([cx - 9, hy + 4, cx - 7, hy + 10], fill=ac_b)
            d.rectangle([cx + 6, hy + 4, cx + 8, hy + 10], fill=ac_sh)
        elif spec.accessory == "beret":
            d.rectangle([cx - 7, hy - 3, cx + 6, hy + 1], fill=ac_b)

    else:
        # True side profile (left or right)
        dir_s = -1 if facing == "left" else 1
        d.rectangle([cx - 6, hy + 2, cx + 5, hy + 13], fill=sk_b)
        d.rectangle([cx - 5, hy + 1, cx + 4, hy + 14], fill=sk_b)
        # Eye on facing side
        ex = cx + dir_s * 3
        d.rectangle([ex - 1, hy + 8, ex, hy + 10], fill=(32, 26, 30, 255))
        # Hair covering back & top of head
        d.rectangle([cx - 6, hy - 1, cx + 5, hy + 4], fill=hr_b)
        if dir_s == -1:
            d.rectangle([cx + 1, hy + 2, cx + 6, hy + 13], fill=hr_b)
            d.rectangle([cx + 3, hy + 4, cx + 6, hy + 13], fill=hr_sh)
        else:
            d.rectangle([cx - 7, hy + 2, cx - 2, hy + 13], fill=hr_b)
            d.rectangle([cx - 7, hy + 4, cx - 5, hy + 13], fill=hr_sh)
        if spec.accessory == "headphones":
            d.rectangle([cx - 2, hy + 4, cx + 2, hy + 10], fill=ac_b)
        elif spec.accessory == "beret":
            d.rectangle([cx - 6, hy - 3, cx + 5, hy + 1], fill=ac_b)

    im = px_outline(im, OUTLINE)

    # Floating non-outlined status indicators for think / celebrate / interact
    d = ImageDraw.Draw(im)
    if action == "think" and fidx >= 1:
        d.ellipse([cx + 8, hy - 1, cx + 10, hy + 1], fill=(226, 240, 255, 255))
        if fidx >= 2:
            d.ellipse([cx + 11, hy - 5, cx + 16, hy], fill=(238, 246, 255, 255), outline=(92, 162, 238, 255))
    elif action == "celebrate" and fidx in (1, 2):
        for sx, sy in ((cx - 12, ty - 9), (cx + 11, ty - 9)):
            d.rectangle([sx, sy, sx + 2, sy + 2], fill=(252, 214, 78, 255))
    elif action == "interact" and fidx in (1, 2):
        d.ellipse([cx + 11, hy + 2, cx + 14, hy + 5], fill=(92, 224, 255, 220))
    return im


def build_all_characters() -> None:
    actions = [
        "idle", "walk_down", "walk_up", "walk_left", "walk_right",
        "type", "think", "read", "interact", "sit", "celebrate", "type_up",
    ]
    for spec in CHARS:
        cdir = os.path.join(CHAR_DIR, spec.key)
        os.makedirs(cdir, exist_ok=True)
        sheet = Image.new("RGBA", (48 * 4, 48 * len(actions)), (0, 0, 0, 0))
        for ri, act in enumerate(actions):
            for ci in range(4):
                fr = draw_char_frame(spec, act, ci)
                sheet.paste(fr, (ci * 48, ri * 48), fr)
        sheet.save(os.path.join(cdir, "spritesheet.png"))

    # Animated AI Robot sheet (32x32 frames, 4x3: idle, work, celebrate)
    bot_sheet = Image.new("RGBA", (32 * 4, 32 * 3), (0, 0, 0, 0))
    for ri, act in enumerate(("idle", "work", "celebrate")):
        for ci in range(4):
            fr = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
            d = ImageDraw.Draw(fr)
            bob = -1 if (act == "celebrate" and ci in (1, 2)) else (1 if (ci == 2 and act == "idle") else 0)
            d.ellipse([8, 26, 23, 30], fill=SHADOW)
            # Torso + cyan core
            d.rectangle([9, 17 + bob, 22, 27 + bob], fill=(214, 226, 240, 255))
            d.rectangle([19, 17 + bob, 22, 27 + bob], fill=(166, 184, 210, 255))
            d.rectangle([14, 20 + bob, 17, 23 + bob], fill=(72, 224, 255, 255) if ci % 2 == 0 else (126, 244, 255, 255))
            # Arms
            ay = -4 if act == "celebrate" else (1 if (act == "work" and ci % 2) else 0)
            d.rectangle([6, 18 + bob + ay, 9, 24 + bob + ay], fill=(182, 200, 220, 255))
            d.rectangle([22, 18 + bob - ay, 25, 24 + bob - ay], fill=(162, 180, 202, 255))
            # Antenna + glossy round head + visor
            d.line([(15, 3 + bob), (15, 6 + bob)], fill=(120, 134, 152, 255))
            d.rectangle([14, 2 + bob, 16, 3 + bob], fill=(112, 242, 255, 255))
            d.ellipse([7, 5 + bob, 24, 18 + bob], fill=(246, 250, 255, 255))
            d.rectangle([9, 9 + bob, 22, 15 + bob], fill=(20, 44, 82, 255))
            d.rectangle([11, 11 + bob, 14, 13 + bob], fill=(102, 242, 255, 255))
            d.rectangle([17, 11 + bob, 20, 13 + bob], fill=(102, 242, 255, 255))
            fr = px_outline(fr, OUTLINE)
            bot_sheet.paste(fr, (ci * 32, ri * 32), fr)
    bot_sheet.save(os.path.join(FURN_DIR, "p2_ai_bot_sheet.png"))
    print(f"Built {len(CHARS)} 48x48 4-dir character spritesheets + p2_ai_bot_sheet.png.")


# ═══════════════════════════════════════════════════════════════════════════
# 2. TOP-DOWN 4-DIRECTION PET COMPANION SPRITESHEETS (CAT + OFFICE DOG)
#    32x32 cells, 4 cols x 10 rows (128x320)
#    Rows: idle, walk_down, walk_up, walk_left, walk_right, sit, sleep, sniff, play, interact
# ═══════════════════════════════════════════════════════════════════════════
def draw_pet_frame(species: str, action: str, fidx: int) -> Image.Image:
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    if species == "cat":
        coat_hi, coat_b, coat_sh = shade((238, 156, 62))
        stripe = (178, 86, 28, 255)
        belly = (252, 232, 198, 255)
        nose = (242, 148, 164, 255)
    else:  # office corgi/shepherd pup (distinct warm biscuit-cream + chocolate ears, top-down compatible!)
        coat_hi, coat_b, coat_sh = shade((238, 212, 168))
        stripe = (108, 66, 38, 255)
        belly = (252, 246, 232, 255)
        nose = (34, 28, 30, 255)

    # Sleep pose (curled ball!)
    if action == "sleep":
        d.ellipse([6, 20, 25, 27], fill=SHADOW)
        breathe = 1 if fidx in (1, 2) else 0
        d.ellipse([7, 13 - breathe, 24, 25], fill=coat_b)
        d.ellipse([9, 14 - breathe, 22, 21], fill=coat_hi)
        if species == "cat":
            d.line([(12, 14 - breathe), (12, 19)], fill=stripe)
            d.line([(15, 14 - breathe), (15, 19)], fill=stripe)
        else:
            d.rectangle([16, 17, 21, 22], fill=belly)
        # Tucked head + ears
        d.ellipse([16, 12 - breathe, 25, 20], fill=coat_hi)
        d.polygon([(17, 13 - breathe), (16, 9 - breathe), (19, 12 - breathe)], fill=coat_b)
        d.polygon([(21, 13 - breathe), (22, 9 - breathe), (24, 12 - breathe)], fill=coat_b)
        # Curled tail
        d.arc([6, 17, 18, 26], 60, 240, fill=coat_sh, width=3)
        im = px_outline(im, OUTLINE)
        # Floating pixel Zzz
        dz = ImageDraw.Draw(im)
        if fidx in (1, 2):
            dz.line([(24, 9), (26, 9), (24, 11), (26, 11)], fill=(198, 228, 255, 230))
        if fidx >= 2:
            dz.line([(26, 5), (29, 5), (26, 7), (29, 7)], fill=(224, 242, 255, 240))
        return im

    facing = "down"
    if action == "walk_up":
        facing = "up"
    elif action == "walk_left":
        facing = "left"
    elif action == "walk_right":
        facing = "right"

    hop = -2 if (action == "play" and fidx in (1, 2)) else (-1 if (action.startswith("walk") and fidx in (1, 3)) else 0)
    d.ellipse([7, 23, 24, 29], fill=SHADOW)

    if facing in ("down", "up"):
        # Body (top-down oval)
        by = 15 + hop
        if action == "sit":
            d.ellipse([10, by - 1, 21, by + 11], fill=coat_b)
            d.ellipse([12, by + 3, 19, by + 10], fill=belly)
        else:
            d.ellipse([10, by, 21, by + 11], fill=coat_b)
            d.ellipse([12, by + 1, 19, by + 7], fill=coat_hi)

        # Paws
        p_off = 1 if (action.startswith("walk") and fidx == 1) else (-1 if (action.startswith("walk") and fidx == 3) else 0)
        d.rectangle([10, by + 9 + p_off, 12, by + 12 + p_off], fill=belly)
        d.rectangle([19, by + 9 - p_off, 21, by + 12 - p_off], fill=belly)

        # Tail wagging
        wag = -2 if fidx in (1,) else (2 if fidx in (3,) else 0)
        if facing == "up":
            d.line([(16, by + 8), (16 + wag, by + 1)], fill=coat_sh, width=2)
        else:
            d.line([(19, by + 8), (24 + wag, by + 5)], fill=coat_sh, width=2)

        # Head
        hy = 8 + hop + (2 if action == "sniff" and fidx in (1, 2) else 0)
        d.ellipse([9, hy, 22, hy + 11], fill=coat_hi)
        # Ears
        d.polygon([(9, hy + 4), (8, hy - 2), (13, hy + 1)], fill=coat_b)
        d.polygon([(22, hy + 4), (23, hy - 2), (18, hy + 1)], fill=coat_b)
        if species == "dog":
            # Collar
            d.line([(11, hy + 10), (20, hy + 10)], fill=(214, 62, 62, 255), width=2)
            d.point((16, hy + 11), fill=(248, 212, 74, 255))
        if facing == "down":
            d.ellipse([12, hy + 6, 19, hy + 10], fill=belly)
            d.rectangle([12, hy + 4, 13, hy + 5], fill=OUTLINE)
            d.rectangle([18, hy + 4, 19, hy + 5], fill=OUTLINE)
            d.rectangle([15, hy + 7, 16, hy + 8], fill=nose)
        else:
            d.line([(13, hy + 2), (18, hy + 2)], fill=stripe)

    else:
        # Side-3/4 top-down view (left / right)
        dir_s = -1 if facing == "left" else 1
        cx = 16
        by = 16 + hop
        # Torso
        d.ellipse([cx - 8, by, cx + 7, by + 9], fill=coat_b)
        d.ellipse([cx - 6, by + 1, cx + 5, by + 5], fill=coat_hi)
        if species == "cat":
            d.line([(cx - 3, by + 1), (cx - 3, by + 6)], fill=stripe)
            d.line([(cx + 1, by + 1), (cx + 1, by + 6)], fill=stripe)
        else:
            d.rectangle([cx - 6, by + 6, cx + 5, by + 8], fill=belly)
        # Stride legs
        st = 2 if fidx == 1 else (-2 if fidx == 3 else 0)
        d.rectangle([cx - 6 + st, by + 7, cx - 4 + st, by + 11], fill=belly)
        d.rectangle([cx + 3 - st, by + 7, cx + 5 - st, by + 11], fill=belly)
        # Wagging tail on rear
        tx = cx - dir_s * 8
        ty_off = -2 if fidx % 2 else 0
        d.line([(tx, by + 3), (tx - dir_s * 4, by - 2 + ty_off)], fill=coat_b, width=2)
        # Head on front
        hx = cx + dir_s * 5
        hy = 10 + hop
        d.ellipse([hx - 5, hy, hx + 5, hy + 9], fill=coat_hi)
        d.polygon([(hx - 2, hy + 1), (hx - 1, hy - 3), (hx + 2, hy + 1)], fill=coat_b)
        d.point((hx + dir_s * 2, hy + 4), fill=OUTLINE)
        d.point((hx + dir_s * 4, hy + 6), fill=nose)
        if species == "dog":
            d.line([(hx - dir_s * 3, hy + 8), (hx + dir_s * 2, hy + 8)], fill=(214, 62, 62, 255))

    im = px_outline(im, OUTLINE)
    if action == "interact" and fidx in (1, 2):
        di = ImageDraw.Draw(im)
        for px_h, py_h in ((14, 4), (15, 5), (16, 4), (15, 6)):
            di.point((px_h, py_h), fill=(246, 98, 146, 255))
    return im


def build_all_pets() -> None:
    actions = [
        "idle", "walk_down", "walk_up", "walk_left", "walk_right",
        "sit", "sleep", "sniff", "play", "interact",
    ]
    for sp, fname in (("cat", "pet_cat_ginger.png"), ("dog", "pet_dog_office.png")):
        sheet = Image.new("RGBA", (32 * 4, 32 * len(actions)), (0, 0, 0, 0))
        for ri, act in enumerate(actions):
            for ci in range(4):
                fr = draw_pet_frame(sp, act, ci)
                sheet.paste(fr, (ci * 32, ri * 32), fr)
        sheet.save(os.path.join(PET_DIR, fname))
    print("Built top-down 4-dir pet companion sheets: pet_cat_ginger.png & pet_dog_office.png.")


def build_char_pet_contact_sheet() -> None:
    sheet = Image.new("RGBA", (860, 560), (22, 25, 32, 255))
    d = ImageDraw.Draw(sheet)
    d.rectangle([0, 0, 860, 26], fill=(32, 36, 46, 255))
    d.text((8, 6), "Characters (48x48 4-dir + 12 anims) & Top-Down Pets (32x32 4-dir + 10 anims)", fill=(246, 206, 128, 255))

    for i, spec in enumerate(CHARS):
        sh = Image.open(os.path.join(CHAR_DIR, spec.key, "spritesheet.png")).convert("RGBA")
        # Show down, up, left, right, type, celebrate poses
        c, r = i % 3, i // 3
        x0, y0 = 10 + c * 282, 36 + r * 92
        d.rectangle([x0, y0, x0 + 272, y0 + 84], outline=(56, 64, 78, 255))
        d.text((x0 + 6, y0 + 4), f"{spec.key} (48x48)", fill=(160, 224, 255, 255))
        for pi, row_idx in enumerate((0, 2, 3, 4, 5, 10)):
            fr = sh.crop((48, row_idx * 48, 96, (row_idx + 1) * 48))
            sheet.paste(fr, (x0 + 4 + pi * 44, y0 + 24), fr)

    # Pets row at bottom
    py0 = 415
    for idx, (lbl, fn) in enumerate([("pet_cat_ginger (32x32)", "pet_cat_ginger.png"), ("pet_dog_office (32x32)", "pet_dog_office.png")]):
        psh = Image.open(os.path.join(PET_DIR, fn)).convert("RGBA")
        x0 = 10 + idx * 425
        d.rectangle([x0, py0, x0 + 415, py0 + 132], outline=(56, 64, 78, 255))
        d.text((x0 + 6, py0 + 4), lbl, fill=(160, 240, 168, 255))
        for pi, row_idx in enumerate((0, 1, 2, 3, 4, 5, 6, 8, 9)):
            fr = psh.crop((32, row_idx * 32, 64, (row_idx + 1) * 32))
            up = fr.resize((42, 42), Image.NEAREST)
            sheet.paste(up, (x0 + 6 + pi * 44, py0 + 42), up)

    sheet.save(SHEET_OUT)
    print(f"Saved character & pet contact sheet -> {SHEET_OUT}")


if __name__ == "__main__":
    build_all_characters()
    build_all_pets()
    build_char_pet_contact_sheet()
