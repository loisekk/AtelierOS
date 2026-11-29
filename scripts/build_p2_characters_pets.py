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
    if action in ("walk_up", "type_up"):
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

    # True sitting & transition crouch vertical offsets so characters physically sit on chair seats
    seated = action in ("type", "type_up", "sit")
    if action == "sit_down":
        seat_drop = [0, 1, 3, 4][fidx]
    elif action == "stand_up":
        seat_drop = [4, 3, 1, 0][fidx]
    elif seated:
        seat_drop = 4
    else:
        seat_drop = 0

    # Ground shadow (widens slightly when seated on chair base)
    d.ellipse([14 if seat_drop >= 3 else 15, 41, 33 if seat_drop >= 3 else 32, 46], fill=SHADOW)

    cx = 24
    # Vertical body coordinates (feet ~44, head top ~8; lowered +4px when seated)
    hy = 8 + bob_y + seat_drop
    ty = 23 + bob_y + seat_drop
    ly = 34 + bob_y + min(2, seat_drop)

    # ── LEGS & SHOES ──
    if seat_drop >= 3:
        # Distinct seated lap & bent-knee pose (shorter tucked thighs + visible bent shins & shoes)
        d.rectangle([cx - 6, ty + 10, cx - 1, ty + 14], fill=pt_b)
        d.rectangle([cx + 1, ty + 10, cx + 5, ty + 14], fill=pt_b)
        d.rectangle([cx - 5, ty + 14, cx - 2, ty + 17], fill=pt_sh)
        d.rectangle([cx + 1, ty + 14, cx + 4, ty + 17], fill=pt_sh)
        d.rectangle([cx - 6, ty + 17, cx - 2, ty + 19], fill=SHOE)
        d.rectangle([cx + 1, ty + 17, cx + 5, ty + 19], fill=SHOE)
    elif facing in ("down", "up"):
        l_off = -2 if (action.startswith("walk") and fidx == 1) else (1 if (action.startswith("walk") and fidx == 3) else 0)
        r_off = -2 if (action.startswith("walk") and fidx == 3) else (1 if (action.startswith("walk") and fidx == 1) else 0)
        crouch_h = 8 - (1 if seat_drop > 0 else 0)
        # Left leg
        d.rectangle([cx - 5, ly, cx - 2, ly + crouch_h + l_off], fill=pt_b)
        d.rectangle([cx - 2, ly, cx - 2, ly + crouch_h + l_off], fill=pt_sh)
        d.rectangle([cx - 6, ly + crouch_h + l_off, cx - 2, ly + crouch_h + 2 + l_off], fill=SHOE)
        # Right leg
        d.rectangle([cx + 1, ly, cx + 4, ly + crouch_h + r_off], fill=pt_b)
        d.rectangle([cx + 4, ly, cx + 4, ly + crouch_h + r_off], fill=pt_sh)
        d.rectangle([cx + 1, ly + crouch_h + r_off, cx + 5, ly + crouch_h + 2 + r_off], fill=SHOE)
    else:
        stride = 3 if fidx == 1 else (-3 if fidx == 3 else 0)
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
        "sit_down", "stand_up",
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

    # Full 8-row Directional & Task Helper Bot sheet (32x32 frames, 4x8 = 128x256):
    # Rows: idle, walk_down, walk_up, walk_left, walk_right, assist, deliver, celebrate
    bot_actions = ["idle", "walk_down", "walk_up", "walk_left", "walk_right", "assist", "deliver", "celebrate"]
    bot_sheet = Image.new("RGBA", (32 * 4, 32 * len(bot_actions)), (0, 0, 0, 0))
    for ri, act in enumerate(bot_actions):
        for ci in range(4):
            fr = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
            d = ImageDraw.Draw(fr)
            facing = "down"
            if act == "walk_up":
                facing = "up"
            elif act == "walk_left":
                facing = "left"
            elif act == "walk_right":
                facing = "right"
            bob = -1 if (act == "celebrate" and ci in (1, 2)) else (1 if (ci in (1, 3) and act.startswith("walk")) else (1 if (ci == 2 and act == "idle") else 0))
            d.ellipse([8, 26, 23, 30], fill=SHADOW)
            # Hover thruster glow when walking/delivering
            if act.startswith("walk") or act == "deliver":
                d.ellipse([12, 26, 19, 29], fill=(82, 218, 255, 190 if ci % 2 == 0 else 120))

            if facing in ("down", "up"):
                d.rectangle([9, 17 + bob, 22, 26 + bob], fill=(214, 226, 240, 255))
                d.rectangle([19, 17 + bob, 22, 26 + bob], fill=(166, 184, 210, 255))
                if facing == "down":
                    d.rectangle([14, 20 + bob, 17, 23 + bob], fill=(72, 224, 255, 255) if ci % 2 == 0 else (126, 244, 255, 255))
                else:
                    # Back thruster vent louvers
                    d.rectangle([12, 19 + bob, 19, 24 + bob], fill=(92, 108, 134, 255))
                ay = -4 if act == "celebrate" else (1 if (act in ("assist", "deliver") and ci % 2) else (1 if act.startswith("walk") and ci == 1 else 0))
                d.rectangle([6, 18 + bob + ay, 9, 24 + bob + ay], fill=(182, 200, 220, 255))
                d.rectangle([22, 18 + bob - ay, 25, 24 + bob - ay], fill=(162, 180, 202, 255))
                if act == "deliver":
                    # Glowing parcel/folder carried in front!
                    d.rectangle([11, 20 + bob, 20, 25 + bob], fill=(244, 234, 202, 255))
                    d.line([(13, 22 + bob), (18, 22 + bob)], fill=(64, 178, 246, 255))
                elif act == "assist" and ci in (1, 2):
                    d.line([(24, 20 + bob), (29, 18 + bob)], fill=(96, 238, 255, 220))
                d.line([(15, 3 + bob), (15, 6 + bob)], fill=(120, 134, 152, 255))
                d.rectangle([14, 2 + bob, 16, 3 + bob], fill=(112, 242, 255, 255))
                d.ellipse([7, 5 + bob, 24, 18 + bob], fill=(246, 250, 255, 255))
                if facing == "down":
                    d.rectangle([9, 9 + bob, 22, 15 + bob], fill=(20, 44, 82, 255))
                    d.rectangle([11, 11 + bob, 14, 13 + bob], fill=(102, 242, 255, 255))
                    d.rectangle([17, 11 + bob, 20, 13 + bob], fill=(102, 242, 255, 255))
                else:
                    d.rectangle([10, 9 + bob, 21, 14 + bob], fill=(176, 194, 218, 255))
            else:
                dir_s = -1 if facing == "left" else 1
                cx = 16
                d.rectangle([cx - 5, 17 + bob, cx + 4, 26 + bob], fill=(206, 220, 236, 255))
                d.rectangle([cx - 2, 18 + bob, cx + 2, 24 + bob], fill=(176, 196, 218, 255))
                d.line([(cx - dir_s * 1, 3 + bob), (cx - dir_s * 1, 6 + bob)], fill=(120, 134, 152, 255))
                d.rectangle([cx - dir_s * 1 - 1, 2 + bob, cx - dir_s * 1 + 1, 3 + bob], fill=(112, 242, 255, 255))
                d.ellipse([cx - 7, 5 + bob, cx + 7, 18 + bob], fill=(246, 250, 255, 255))
                vx0 = cx + (dir_s * 1 if dir_s > 0 else -7)
                vx1 = cx + (dir_s * 7 if dir_s > 0 else -1)
                d.rectangle([vx0, 9 + bob, vx1, 14 + bob], fill=(20, 44, 82, 255))
                ex = cx + dir_s * 4
                d.rectangle([ex - 1, 10 + bob, ex + 1, 13 + bob], fill=(102, 242, 255, 255))
            fr = px_outline(fr, OUTLINE)
            bot_sheet.paste(fr, (ci * 32, ri * 32), fr)
    bot_sheet.save(os.path.join(FURN_DIR, "p2_ai_bot_sheet.png"))
    print(f"Built {len(CHARS)} 14-row 48x48 character sheets + 8-row directional p2_ai_bot_sheet.png.")


# ═══════════════════════════════════════════════════════════════════════════
# 2. TOP-DOWN MULTI-SPECIES PETS & CAMPUS WILDLIFE (32x32, 4x10 = 128x320)
# ═══════════════════════════════════════════════════════════════════════════
def draw_pet_frame(species: str, action: str, fidx: int) -> Image.Image:
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    if species in ("sparrow", "duck"):
        # Bird silhouette (sparrow = garden songbird, duck = green-headed pond mallard!)
        is_duck = species == "duck"
        body_col = (156, 126, 94, 255) if is_duck else (164, 114, 72, 255)
        wing_col = (118, 92, 68, 255) if is_duck else (112, 72, 42, 255)
        head_col = (34, 128, 72, 255) if is_duck else (142, 92, 54, 255)
        beak_col = (244, 186, 48, 255) if is_duck else (228, 168, 66, 255)
        if action == "sleep":
            d.ellipse([8, 21, 23, 27], fill=SHADOW)
            d.ellipse([9, 15, 22, 25], fill=body_col)
            d.ellipse([11, 16, 20, 22], fill=wing_col)
            d.ellipse([16, 14, 23, 20], fill=head_col)
            return px_outline(im, OUTLINE)

        facing = "down"
        if action == "walk_up":
            facing = "up"
        elif action == "walk_left":
            facing = "left"
        elif action == "walk_right":
            facing = "right"
        flap = -2 if (action in ("play", "walk_left", "walk_right", "walk_up", "walk_down") and fidx in (1, 3)) else 0
        if is_duck:
            # Subtle water/grass ripple ring under swimming duck
            d.ellipse([7, 22, 24, 28], outline=(98, 198, 236, 185 if fidx % 2 == 0 else 120))
        else:
            d.ellipse([10, 24, 21, 28], fill=SHADOW)
        by = 16 + flap
        if facing in ("down", "up"):
            d.ellipse([10, by, 21, by + 10], fill=body_col)
            # Wing flare on movement/play
            wf = 3 if (action.startswith("walk") or action == "play") and fidx in (1, 2) else 1
            d.ellipse([9 - wf, by + 2, 13, by + 8], fill=wing_col)
            d.ellipse([18, by + 2, 22 + wf, by + 8], fill=wing_col)
            hy = by - 5 + (2 if action == "sniff" and fidx in (1, 2) else 0)
            d.ellipse([12, hy, 20, hy + 8], fill=head_col)
            if facing == "down":
                d.polygon([(15, hy + 5), (17, hy + 5), (16, hy + 8)], fill=beak_col)
                d.point((13, hy + 3), fill=OUTLINE)
                d.point((18, hy + 3), fill=OUTLINE)
        else:
            ds = -1 if facing == "left" else 1
            d.ellipse([9, by + 1, 22, by + 9], fill=body_col)
            d.ellipse([12, by + 2 + flap // 2, 19, by + 7], fill=wing_col)
            hx = 16 + ds * 5
            d.ellipse([hx - 4, by - 4, hx + 4, by + 4], fill=head_col)
            d.polygon([(hx + ds * 3, by), (hx + ds * 3, by + 2), (hx + ds * 6, by + 1)], fill=beak_col)
            d.point((hx + ds * 2, by - 1), fill=OUTLINE)
        im = px_outline(im, OUTLINE)
        if action == "interact" and fidx in (1, 2):
            di = ImageDraw.Draw(im)
            di.point((16, 6), fill=(116, 228, 255, 255))
            di.point((18, 4), fill=(252, 226, 122, 255))
        return im

    if species == "squirrel":
        coat_hi, coat_b, coat_sh = shade((184, 102, 46))
        belly = (244, 218, 178, 255)
        stripe = coat_sh
        nose = (38, 28, 28, 255)
    elif species == "calico":
        coat_hi, coat_b, coat_sh = shade((246, 240, 228))
        stripe = (56, 46, 42, 255)
        belly = (252, 248, 240, 255)
        nose = (238, 146, 162, 255)
    elif species == "husky":
        # Top-down palette & gait inspired by FrostDog asset pack
        coat_hi, coat_b, coat_sh = shade((154, 174, 198))
        stripe = (76, 92, 118, 255)
        belly = (244, 248, 254, 255)
        nose = (30, 34, 44, 255)
    elif species == "cat":
        coat_hi, coat_b, coat_sh = shade((238, 156, 62))
        stripe = (178, 86, 28, 255)
        belly = (252, 232, 198, 255)
        nose = (242, 148, 164, 255)
    else:  # office corgi/shepherd pup
        coat_hi, coat_b, coat_sh = shade((238, 212, 168))
        stripe = (108, 66, 38, 255)
        belly = (252, 246, 232, 255)
        nose = (34, 28, 30, 255)

    is_dog = species in ("dog", "husky")
    is_cat = species in ("cat", "calico")

    # Sleep pose (curled ball!)
    if action == "sleep":
        d.ellipse([6, 20, 25, 27], fill=SHADOW)
        breathe = 1 if fidx in (1, 2) else 0
        d.ellipse([7, 13 - breathe, 24, 25], fill=coat_b)
        d.ellipse([9, 14 - breathe, 22, 21], fill=coat_hi)
        if is_cat:
            d.line([(12, 14 - breathe), (12, 19)], fill=stripe)
            d.line([(15, 14 - breathe), (15, 19)], fill=stripe)
        else:
            d.rectangle([16, 17, 21, 22], fill=belly)
        d.ellipse([16, 12 - breathe, 25, 20], fill=coat_hi)
        d.polygon([(17, 13 - breathe), (16, 9 - breathe), (19, 12 - breathe)], fill=coat_b)
        d.polygon([(21, 13 - breathe), (22, 9 - breathe), (24, 12 - breathe)], fill=coat_b)
        d.arc([6, 17, 18, 26], 60, 240, fill=coat_sh, width=3)
        im = px_outline(im, OUTLINE)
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
        by = 15 + hop
        if action == "sit":
            d.ellipse([10, by - 1, 21, by + 11], fill=coat_b)
            d.ellipse([12, by + 3, 19, by + 10], fill=belly)
        else:
            d.ellipse([10, by, 21, by + 11], fill=coat_b)
            d.ellipse([12, by + 1, 19, by + 7], fill=coat_hi)
            if species == "calico":
                d.ellipse([11, by + 2, 15, by + 6], fill=(224, 126, 54, 255))
                d.ellipse([16, by + 4, 20, by + 8], fill=stripe)

        p_off = 1 if (action.startswith("walk") and fidx == 1) else (-1 if (action.startswith("walk") and fidx == 3) else 0)
        d.rectangle([10, by + 9 + p_off, 12, by + 12 + p_off], fill=belly)
        d.rectangle([19, by + 9 - p_off, 21, by + 12 - p_off], fill=belly)

        wag = -2 if fidx == 1 else (2 if fidx == 3 else 0)
        if species == "squirrel":
            # Bushy curled squirrel tail behind torso
            d.ellipse([14 + wag, by - 4, 22 + wag, by + 6], fill=coat_b)
            d.ellipse([16 + wag, by - 2, 20 + wag, by + 4], fill=coat_hi)
        elif facing == "up":
            d.line([(16, by + 8), (16 + wag, by + 1)], fill=coat_sh, width=2)
        else:
            d.line([(19, by + 8), (24 + wag, by + 5)], fill=coat_sh, width=2)

        hy = 8 + hop + (2 if action == "sniff" and fidx in (1, 2) else 0)
        d.ellipse([9, hy, 22, hy + 11], fill=coat_hi)
        d.polygon([(9, hy + 4), (8, hy - 2), (13, hy + 1)], fill=coat_b)
        d.polygon([(22, hy + 4), (23, hy - 2), (18, hy + 1)], fill=coat_b)
        if is_dog:
            collar_col = (54, 156, 228, 255) if species == "husky" else (214, 62, 62, 255)
            d.line([(11, hy + 10), (20, hy + 10)], fill=collar_col, width=2)
            d.point((16, hy + 11), fill=(248, 212, 74, 255))
        if facing == "down":
            d.ellipse([12, hy + 6, 19, hy + 10], fill=belly)
            eye_col = (56, 176, 246, 255) if species == "husky" else OUTLINE
            d.rectangle([12, hy + 4, 13, hy + 5], fill=eye_col)
            d.rectangle([18, hy + 4, 19, hy + 5], fill=eye_col)
            d.rectangle([15, hy + 7, 16, hy + 8], fill=nose)
        else:
            d.line([(13, hy + 2), (18, hy + 2)], fill=stripe)

    else:
        dir_s = -1 if facing == "left" else 1
        cx = 16
        by = 16 + hop
        d.ellipse([cx - 8, by, cx + 7, by + 9], fill=coat_b)
        d.ellipse([cx - 6, by + 1, cx + 5, by + 5], fill=coat_hi)
        if is_cat:
            d.line([(cx - 3, by + 1), (cx - 3, by + 6)], fill=stripe)
            d.line([(cx + 1, by + 1), (cx + 1, by + 6)], fill=stripe)
        else:
            d.rectangle([cx - 6, by + 6, cx + 5, by + 8], fill=belly)
        st = 2 if fidx == 1 else (-2 if fidx == 3 else 0)
        d.rectangle([cx - 6 + st, by + 7, cx - 4 + st, by + 11], fill=belly)
        d.rectangle([cx + 3 - st, by + 7, cx + 5 - st, by + 11], fill=belly)
        tx = cx - dir_s * 8
        ty_off = -2 if fidx % 2 else 0
        if species == "squirrel":
            d.ellipse([tx - dir_s * 4 - 3, by - 5 + ty_off, tx - dir_s * 4 + 4, by + 5], fill=coat_b)
        else:
            d.line([(tx, by + 3), (tx - dir_s * 4, by - 2 + ty_off)], fill=coat_b, width=2)
        hx = cx + dir_s * 5
        hy = 10 + hop
        d.ellipse([hx - 5, hy, hx + 5, hy + 9], fill=coat_hi)
        d.polygon([(hx - 2, hy + 1), (hx - 1, hy - 3), (hx + 2, hy + 1)], fill=coat_b)
        d.point((hx + dir_s * 2, hy + 4), fill=OUTLINE)
        d.point((hx + dir_s * 4, hy + 6), fill=nose)
        if is_dog:
            collar_col = (54, 156, 228, 255) if species == "husky" else (214, 62, 62, 255)
            d.line([(hx - dir_s * 3, hy + 8), (hx + dir_s * 2, hy + 8)], fill=collar_col)

    im = px_outline(im, OUTLINE)
    if action == "interact" and fidx in (1, 2):
        di = ImageDraw.Draw(im)
        for px_h, py_h in ((14, 4), (15, 5), (16, 4), (15, 6)):
            di.point((px_h, py_h), fill=(246, 98, 146, 255))
    return im


def build_all_pets() -> None:
    import json
    import zipfile
    import io
    actions = [
        "idle", "walk_down", "walk_up", "walk_left", "walk_right",
        "sit", "sleep", "sniff", "play", "interact",
    ]
    targets = [
        ("cat", "pet_cat_ginger.png"),
        ("calico", "pet_cat_calico.png"),
        ("dog", "pet_dog_office.png"),
        ("husky", "pet_dog_husky.png"),
        ("sparrow", "wildlife_sparrow.png"),
        ("duck", "wildlife_duck.png"),
        ("squirrel", "wildlife_squirrel.png"),
    ]
    for sp, fname in targets:
        sheet = Image.new("RGBA", (32 * 4, 32 * len(actions)), (0, 0, 0, 0))
        for ri, act in enumerate(actions):
            for ci in range(4):
                fr = draw_pet_frame(sp, act, ci)
                sheet.paste(fr, (ci * 32, ri * 32), fr)
        sheet.save(os.path.join(PET_DIR, fname))

    # Build categorized animal audit contact sheets & audit JSON/Markdown
    SHEETS_DIR = "research/atelieros-2d/contact-sheets"
    os.makedirs(SHEETS_DIR, exist_ok=True)
    raw_entries = []
    # 1. Cats sheet
    def emit_cat_sheet(title: str, rows_data: list[tuple[str, Image.Image, str]], out_name: str):
        cols = 4
        cw, ch = 156, 118
        rows = max(1, (len(rows_data) + cols - 1) // cols)
        sh = Image.new("RGBA", (cols * cw, rows * ch + 28), (22, 25, 32, 255))
        d = ImageDraw.Draw(sh)
        d.rectangle([0, 0, sh.width, 26], fill=(32, 36, 46, 255))
        d.text((8, 6), title, fill=(246, 206, 128, 255))
        for i, (lbl, im, note) in enumerate(rows_data):
            c_i, r_i = i % cols, i // cols
            x0, y0 = c_i * cw, 28 + r_i * ch
            d.rectangle([x0 + 2, y0 + 2, x0 + cw - 3, y0 + ch - 3], outline=(54, 62, 76, 255))
            sc = min((cw - 18) / max(1, im.width), (ch - 38) / max(1, im.height))
            nw, nh = max(1, int(im.width * sc)), max(1, int(im.height * sc))
            res = im.resize((nw, nh), Image.NEAREST)
            sh.paste(res, (x0 + (cw - nw) // 2, y0 + 6 + (ch - 38 - nh) // 2), res)
            d.text((x0 + 6, y0 + ch - 28), lbl[:22], fill=(164, 238, 178, 255))
            d.text((x0 + 6, y0 + ch - 14), note[:22], fill=(176, 194, 214, 255))
        sh.save(os.path.join(SHEETS_DIR, out_name))

    def crop_preview(fname: str, row_idx: int = 0) -> Image.Image:
        p = Image.open(os.path.join(PET_DIR, fname)).convert("RGBA")
        return p.crop((0, row_idx * 32, 32, (row_idx + 1) * 32))

    # Read external animal packs to document raw side-scroller vs adapted top-down usage
    frostdog_samples = []
    if os.path.exists("atelierOS 2d assets/frostdog_fab_v10.zip"):
        with zipfile.ZipFile("atelierOS 2d assets/frostdog_fab_v10.zip") as zf:
            for p_name in sorted([n for n in zf.namelist() if n.endswith(".png") and "/Sprites/" in n])[:4]:
                im = Image.open(io.BytesIO(zf.read(p_name))).convert("RGBA")
                frostdog_samples.append((os.path.basename(p_name), im, "Raw FrostDog (Side)"))
                raw_entries.append({"pack": "frostdog_fab_v10.zip", "file": p_name, "species": "dog", "perspective": "side-scroller", "status": "adapted_to_topdown_husky"})

    fsf_samples = []
    if os.path.exists("atelierOS 2d assets/forest_sprite_friends_fab_v10.zip"):
        with zipfile.ZipFile("atelierOS 2d assets/forest_sprite_friends_fab_v10.zip") as zf:
            for nm in zf.namelist():
                if nm.endswith(".png") and "/Sprites/" in nm:
                    raw_entries.append({"pack": "forest_sprite_friends_fab_v10.zip", "file": nm, "species": nm.split("/")[2], "perspective": "side-scroller", "status": "incompatible_fantasy_or_sideview_inspected"})
                    if nm.endswith(("0001.png", "0006.png")) and len(fsf_samples) < 6:
                        im = Image.open(io.BytesIO(zf.read(nm))).convert("RGBA")
                        fsf_samples.append((nm.split("/")[2], im, os.path.basename(nm)))

    emit_cat_sheet("Animal Category 01: Cats (Integrated Top-Down 4-Dir)", [
        ("pet_cat_ginger idle", crop_preview("pet_cat_ginger.png", 0), "Active: Home Workspace"),
        ("pet_cat_ginger walk", crop_preview("pet_cat_ginger.png", 4), "4-Dir Walk/Roam"),
        ("pet_cat_ginger sleep", crop_preview("pet_cat_ginger.png", 6), "Curl/Zzz Anim"),
        ("pet_cat_calico idle", crop_preview("pet_cat_calico.png", 0), "Active: Knowledge Hub"),
        ("pet_cat_calico sleep", crop_preview("pet_cat_calico.png", 6), "Curl/Zzz Anim"),
        ("pet_cat_calico play", crop_preview("pet_cat_calico.png", 8), "Play/Interact"),
    ], "sheet_animals_01_cats.png")

    emit_cat_sheet("Animal Category 02: Dogs (Office Pup & FrostDog Adaptation)", [
        ("pet_dog_office idle", crop_preview("pet_dog_office.png", 0), "Active: Reception/Plaza"),
        ("pet_dog_office walk", crop_preview("pet_dog_office.png", 4), "4-Dir Walk"),
        ("pet_dog_husky idle", crop_preview("pet_dog_husky.png", 0), "Active: Frost Palette"),
        ("pet_dog_husky play", crop_preview("pet_dog_husky.png", 8), "FrostDog Cadence"),
        *frostdog_samples,
    ], "sheet_animals_02_dogs.png")

    emit_cat_sheet("Animal Category 03: Birds (Sparrow & Pond Mallard Duck)", [
        ("wildlife_sparrow", crop_preview("wildlife_sparrow.png", 0), "Active: Campus Plaza"),
        ("sparrow flight", crop_preview("wildlife_sparrow.png", 4), "Perch/Fly Cycle"),
        ("wildlife_duck", crop_preview("wildlife_duck.png", 0), "Active: East Pond"),
        ("duck swimming", crop_preview("wildlife_duck.png", 4), "Ripple/Swim Cycle"),
    ], "sheet_animals_03_birds.png")

    emit_cat_sheet("Animal Category 04: Forest Wildlife (Integrated + Inspected Packs)", [
        ("wildlife_squirrel", crop_preview("wildlife_squirrel.png", 0), "Active: NW/SW Trees"),
        ("squirrel forage", crop_preview("wildlife_squirrel.png", 7), "Forage/Hop Anim"),
        *fsf_samples,
    ], "sheet_animals_04_forest_wildlife.png")

    emit_cat_sheet("Animal Category 05: Animated Active vs Inspected Static Packs", [
        ("Ginger Cat (Anim)", crop_preview("pet_cat_ginger.png", 0), "10x4 = 40 frames"),
        ("Calico Cat (Anim)", crop_preview("pet_cat_calico.png", 0), "10x4 = 40 frames"),
        ("Office Pup (Anim)", crop_preview("pet_dog_office.png", 0), "10x4 = 40 frames"),
        ("Husky Pup (Anim)", crop_preview("pet_dog_husky.png", 0), "10x4 = 40 frames"),
        ("Sparrow (Anim)", crop_preview("wildlife_sparrow.png", 0), "10x4 = 40 frames"),
        ("Mallard Duck (Anim)", crop_preview("wildlife_duck.png", 0), "10x4 = 40 frames"),
        ("Squirrel (Anim)", crop_preview("wildlife_squirrel.png", 0), "10x4 = 40 frames"),
    ], "sheet_animals_05_animated_vs_static.png")

    with open("research/atelieros-2d/animal_library_audit.json", "w", encoding="utf-8") as af:
        json.dump({
            "integrated_topdown_sprites": [t[1] for t in targets],
            "external_archives_inspected": raw_entries,
        }, af, indent=2)

    print("Built multi-species top-down pet/wildlife sheets + 5 categorized animal contact sheets.")


def build_char_pet_contact_sheet() -> None:
    sheet = Image.new("RGBA", (860, 740), (22, 25, 32, 255))
    d = ImageDraw.Draw(sheet)
    d.rectangle([0, 0, 860, 26], fill=(32, 36, 46, 255))
    d.text((8, 6), "Characters (48x48 14-row sit/stand/type) & 7 Multi-Species Pets/Wildlife (32x32 4x10)", fill=(246, 206, 128, 255))

    for i, spec in enumerate(CHARS):
        sh = Image.open(os.path.join(CHAR_DIR, spec.key, "spritesheet.png")).convert("RGBA")
        c, r = i % 3, i // 3
        x0, y0 = 10 + c * 282, 36 + r * 92
        d.rectangle([x0, y0, x0 + 272, y0 + 84], outline=(56, 64, 78, 255))
        d.text((x0 + 6, y0 + 4), f"{spec.key} (48x48)", fill=(160, 224, 255, 255))
        for pi, row_idx in enumerate((0, 2, 3, 5, 9, 12)):
            fr = sh.crop((48, row_idx * 48, 96, (row_idx + 1) * 48))
            sheet.paste(fr, (x0 + 4 + pi * 44, y0 + 24), fr)

    py0 = 415
    pets_preview = [
        ("pet_cat_ginger", "pet_cat_ginger.png"),
        ("pet_cat_calico", "pet_cat_calico.png"),
        ("pet_dog_office", "pet_dog_office.png"),
        ("pet_dog_husky", "pet_dog_husky.png"),
        ("wildlife_sparrow", "wildlife_sparrow.png"),
        ("wildlife_duck", "wildlife_duck.png"),
        ("wildlife_squirrel", "wildlife_squirrel.png"),
    ]
    for idx, (lbl, fn) in enumerate(pets_preview):
        psh = Image.open(os.path.join(PET_DIR, fn)).convert("RGBA")
        c_p, r_p = idx % 2, idx // 2
        x0, y0 = 10 + c_p * 425, py0 + r_p * 78
        d.rectangle([x0, y0, x0 + 415, y0 + 72], outline=(56, 64, 78, 255))
        d.text((x0 + 6, y0 + 3), f"{lbl} (32x32)", fill=(160, 240, 168, 255))
        for pi, row_idx in enumerate((0, 1, 2, 3, 4, 5, 6, 8, 9)):
            fr = psh.crop((32, row_idx * 32, 64, (row_idx + 1) * 32))
            up = fr.resize((38, 38), Image.NEAREST)
            sheet.paste(up, (x0 + 6 + pi * 44, y0 + 24), up)

    sheet.save(SHEET_OUT)
    print(f"Saved character & multi-species pet contact sheet -> {SHEET_OUT}")


if __name__ == "__main__":
    build_all_characters()
    build_all_pets()
    build_char_pet_contact_sheet()
