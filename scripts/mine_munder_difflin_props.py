import os
import json
from PIL import Image, ImageDraw

OUT_DIR = "client/atelier-planner/public/assets/pixel-world/furniture/extracted"
PUB_FURN_DIR = "client/atelier-planner/public/assets/pixel-world/furniture"
TILESETS_DIR = "client/atelier-planner/public/assets/pixel-world/tilesets"
OFFICE_SHEET = os.path.join(TILESETS_DIR, "office-tileset.png")
INTERIORS_SHEET = os.path.join(TILESETS_DIR, "interiors.png")
CATALOG_PATH = "research/atelieros-2d/asset-catalog.json"
OUT_SHEET = "research/atelieros-2d/asset-contact-sheet.png"

os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(PUB_FURN_DIR, exist_ok=True)

# Verified pixel-grid coordinates from visual 16px tileset audit (office_0.png & interiors_0..2.png)
MINED_RECTS = {
    # office-tileset.png (256x512)
    "prop_pc_monitor_lit": ("office", 224, 352, 16, 32),
    "prop_pc_monitor_dark": ("office", 192, 352, 16, 32),
    "limezu_cyber_dual_monitor": ("office", 160, 352, 32, 32),
    "prop_laptop_silver": ("office", 144, 384, 16, 32),
    "prop_laptop_dark": ("office", 128, 384, 16, 32),
    "prop_telephone_desk": ("office", 192, 316, 16, 16),
    "prop_desk_office_wood": ("office", 16, 0, 48, 32),
    "limezu_conference_table_long": ("office", 128, 0, 48, 32),
    "prop_table_conference_end": ("office", 0, 64, 32, 32),
    "prop_chair_swivel_north": ("office", 80, 256, 16, 16),
    "prop_chair_swivel_south": ("office", 64, 256, 16, 16),
    "prop_chair_swivel_east": ("office", 96, 256, 16, 16),
    "prop_chair_swivel_west": ("office", 112, 256, 16, 16),
    "prop_chair_guest_wood": ("office", 0, 288, 16, 16),
    "prop_chair_lounge_blue": ("office", 0, 256, 16, 16),
    "prop_water_cooler_dispenser": ("office", 144, 256, 16, 32),
    "prop_coffee_maker_station": ("office", 160, 304, 16, 32),
    "prop_coffee_mug_tray": ("office", 208, 304, 16, 16),
    "prop_trash_bin_paper": ("office", 128, 272, 16, 16),
    "prop_wall_clock_analog": ("office", 0, 352, 16, 16),
    "prop_plant_terracotta_fern": ("office", 80, 448, 16, 32),
    "prop_plant_desk_succulent": ("office", 48, 448, 16, 16),
    "prop_vending_snack": ("office", 224, 256, 32, 32),

    # interiors.png (256x1424)
    "prop_bookshelf_dark_tall": ("interiors", 176, 1088, 32, 48),
    "prop_bookshelf_scrolls": ("interiors", 208, 1088, 32, 48),
    "prop_filing_cabinet_tall": ("interiors", 192, 640, 16, 32),
    "prop_filing_cabinet_low": ("interiors", 48, 880, 32, 32),
    "prop_cabinet_credenza": ("interiors", 128, 768, 32, 48),
    "prop_corkboard_pinned": ("interiors", 0, 640, 32, 32),
    "prop_whiteboard_sprint": ("interiors", 160, 640, 32, 32),
    "prop_desk_lamp_green": ("interiors", 224, 864, 16, 16),
    "prop_plant_monstera_large": ("interiors", 156, 704, 24, 48),
    "prop_plant_ficus_tall": ("interiors", 204, 704, 26, 48),
    "prop_table_cafe_round": ("interiors", 108, 208, 36, 24),
    "library_globe_pedestal": ("interiors", 208, 576, 16, 32),
    "prop_wall_world_map": ("interiors", 176, 1056, 32, 32),
    "prop_server_rack_small": ("interiors", 192, 640, 16, 32),
    "limezu_server_rack_dual": ("office", 192, 256, 32, 32),
    "limezu_bookshelf_oak_tall": ("interiors", 176, 1088, 32, 48),
    "limezu_bookshelf_scrolls": ("interiors", 208, 1088, 32, 48),
    "limezu_potted_monstera_plant": ("interiors", 156, 704, 24, 48),
}


def extract_all():
    office_img = Image.open(OFFICE_SHEET).convert("RGBA")
    interiors_img = Image.open(INTERIORS_SHEET).convert("RGBA")

    for name, (src, x, y, w, h) in MINED_RECTS.items():
        sheet = office_img if src == "office" else interiors_img
        crop = sheet.crop((x, y, x + w, y + h))
        # Trim fully transparent padding rows only if whole crop wouldn't collapse
        out_ext = os.path.join(OUT_DIR, f"{name}.png")
        out_pub = os.path.join(PUB_FURN_DIR, f"{name}.png")
        crop.save(out_ext)
        crop.save(out_pub)
    print(f"Extracted {len(MINED_RECTS)} verified LimeZu props.")


if __name__ == "__main__":
    extract_all()
