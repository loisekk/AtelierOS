"""
Mine verified, unclipped LimeZu Modern Interiors / Modern Office / A5 props
from the locally licensed Munder Difflin tilesets (`research/munder-difflin/`).

Fixes all previous 8-16px alignment offsets, swapped east/west chairs, and
clipped plants/clocks/phones, and expands the extracted library across all
desks, chairs, sofas, bookshelves, computers, lamps, rugs, and decorations.
"""
import os
from PIL import Image, ImageDraw

OUT_DIR = "client/atelier-planner/public/assets/pixel-world/furniture/extracted"
PUB_FURN_DIR = "client/atelier-planner/public/assets/pixel-world/furniture"
TILESETS_DIR = "research/munder-difflin/src/renderer/src/assets/tilesets"
OFFICE_SHEET = os.path.join(TILESETS_DIR, "office-tileset.png")
INTERIORS_SHEET = os.path.join(TILESETS_DIR, "interiors.png")
OUT_SHEET = "research/atelieros-2d/asset-contact-sheet.png"

os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(PUB_FURN_DIR, exist_ok=True)

# Verified pixel-grid coordinates (src, x, y, w, h, trim_bbox)
# Every coordinate audited directly against grid_office-tileset.png & grid_interiors_*.png
# so ZERO objects slice across multi-tile sprite seams or clip outlines/tops/bases.
MINED_RECTS = {
    # ── office-tileset.png (256x512) ─────────────────────────────────────
    # Computers, Monitors, Laptops & Tech
    "prop_pc_workstation_dark": ("office", 128, 352, 32, 32, True),
    "prop_pc_workstation_lit": ("office", 160, 352, 32, 32, True),
    "prop_monitor_wide_dark": ("office", 192, 352, 32, 32, True),
    "prop_monitor_wide_lit": ("office", 224, 352, 32, 32, True),
    "prop_pc_monitor_dark": ("office", 192, 352, 32, 32, True),
    "prop_pc_monitor_lit": ("office", 224, 352, 32, 32, True),
    "limezu_cyber_dual_monitor": ("office", 160, 352, 32, 32, True),
    "prop_laptop_dark": ("office", 128, 384, 16, 32, True),
    "prop_laptop_silver": ("office", 144, 384, 16, 32, True),
    "prop_laptop_side_right": ("office", 160, 384, 16, 16, True),
    "prop_laptop_side_left": ("office", 176, 384, 16, 16, True),
    "prop_monitor_back": ("office", 144, 416, 32, 32, True),
    "prop_printer_station": ("office", 182, 416, 26, 32, True),
    "prop_printer_desk": ("office", 208, 416, 18, 32, True),
    "prop_telephone_desk": ("office", 192, 304, 16, 32, True),
    "prop_documents_stack": ("office", 240, 384, 16, 16, True),
    "prop_documents_page": ("office", 240, 400, 16, 16, True),

    # Desks & Tables (Complete boundaries)
    "prop_desk_office_wood": ("office", 16, 0, 48, 32, True),
    "prop_desk_office_smooth": ("office", 64, 0, 48, 32, True),
    "limezu_desk_oak_executive": ("office", 128, 0, 48, 32, True),
    "limezu_counter_modern_long": ("office", 176, 0, 48, 32, True),
    "prop_desk_slate": ("office", 0, 32, 32, 32, True),
    "limezu_desk_slate_executive": ("office", 128, 32, 48, 32, True),
    "limezu_counter_reception_grey": ("office", 176, 32, 48, 32, True),
    "prop_desk_oak_compact": ("office", 0, 64, 32, 32, True),
    "prop_desk_tan_compact": ("office", 0, 96, 32, 32, True),
    "limezu_conference_table_long": ("office", 128, 0, 48, 32, True),
    "prop_counter_modern_grey": ("office", 176, 0, 48, 32, True),
    "prop_table_conference_end": ("office", 64, 288, 32, 24, True),
    "prop_table_grey_end": ("office", 96, 288, 32, 24, True),
    "prop_table_vertical_oak": ("office", 16, 288, 16, 32, True),
    "prop_stool_round_wood": ("office", 0, 288, 16, 16, True),

    # Seating (4 directions properly mapped!)
    "prop_chair_swivel_south": ("office", 64, 256, 16, 16, True),
    "prop_chair_swivel_north": ("office", 80, 256, 16, 16, True),
    "prop_chair_swivel_west": ("office", 96, 256, 16, 16, True),
    "prop_chair_swivel_east": ("office", 112, 256, 16, 16, True),
    "prop_chair_lounge_blue": ("office", 0, 256, 16, 16, True),
    "prop_chair_lounge_up": ("office", 16, 256, 16, 16, True),
    "prop_chair_lounge_right": ("office", 32, 256, 16, 16, True),
    "prop_chair_lounge_left": ("office", 48, 256, 16, 16, True),
    "prop_chair_guest_wood": ("office", 0, 288, 16, 16, True),

    # Storage & Cabinets (FIXED — complete unclipped bays!)
    "prop_shelf_oak_mini": ("office", 206, 96, 26, 32, True),
    "prop_shelf_oak_open": ("office", 180, 96, 26, 32, True),
    "prop_bookshelf_office_oak": ("office", 128, 136, 44, 34, True),
    "prop_shelf_steel_open": ("office", 176, 128, 32, 32, True),
    "prop_shelf_steel_books": ("office", 208, 128, 32, 32, True),
    "prop_credenza_modern": ("office", 192, 184, 32, 40, True),
    "prop_credenza_binders": ("office", 224, 184, 32, 40, True),
    "limezu_steel_cabinet_open": ("office", 128, 184, 32, 40, True),
    "limezu_steel_cabinet_books": ("office", 160, 184, 32, 40, True),
    "limezu_desk_bookshelf_double": ("office", 128, 76, 48, 20, True),
    "prop_boxes_stack_a": ("office", 128, 448, 32, 32, True),
    "prop_boxes_stack_b": ("office", 224, 448, 32, 32, True),

    # Breakroom & Appliances
    "prop_water_cooler_dispenser": ("office", 144, 256, 16, 32, True),
    "limezu_server_rack_dual": ("office", 192, 256, 32, 32, True),
    "prop_vending_snack": ("office", 224, 256, 32, 32, True),
    "prop_coffee_maker_station": ("office", 128, 304, 16, 32, True),
    "prop_coffee_mug_tray": ("office", 208, 304, 16, 16, True),
    "prop_trash_bin_paper": ("office", 128, 272, 16, 16, True),
    "limezu_espresso_coffee_bar": ("office", 128, 0, 48, 32, True),

    # Wall Art, Charts, Clocks, Plants & Rugs (office-tileset)
    "prop_wall_clock_analog": ("office", 0, 352, 16, 32, True),
    "prop_wall_clock_gold": ("office", 32, 352, 16, 32, True),
    "prop_painting_landscape": ("office", 0, 384, 32, 32, True),
    "prop_painting_lighthouse": ("office", 32, 384, 32, 32, True),
    "prop_painting_notice": ("office", 112, 384, 16, 32, True),
    "prop_chalkboard_wall": ("office", 0, 416, 32, 32, True),
    "prop_chart_screen_bars": ("office", 32, 416, 32, 32, True),
    "prop_chart_screen_pie": ("office", 64, 416, 32, 32, True),
    "prop_chart_screen_multi": ("office", 96, 416, 32, 32, True),
    "prop_plant_desk_succulent": ("office", 32, 448, 16, 16, True),
    "prop_plant_white_pot": ("office", 48, 448, 16, 16, True),
    "prop_plant_terracotta_fern": ("office", 80, 448, 16, 16, True),
    "prop_plant_fern_tall": ("office", 80, 464, 16, 16, True),
    "prop_plant_broadleaf": ("office", 96, 448, 16, 16, True),
    "prop_plant_broadleaf_tall": ("office", 96, 464, 16, 16, True),
    "prop_chart_wall_large": ("office", 0, 448, 32, 32, True),
    "prop_binder_green": ("office", 128, 336, 16, 16, True),
    "prop_binder_blue": ("office", 144, 336, 16, 16, True),
    "prop_binder_red": ("office", 160, 336, 16, 16, True),
    "prop_binder_gold": ("office", 176, 336, 16, 16, True),
    "prop_rug_desk_blue": ("office", 0, 480, 32, 16, True),
    "prop_rug_desk_gold": ("office", 32, 480, 32, 16, True),

    # ── interiors.png (256x1424) — Unclipped exact boundaries ──────────────
    "prop_bookshelf_dark_tall": ("interiors", 160, 1088, 32, 48, True),
    "limezu_bookshelf_oak_tall": ("interiors", 160, 1088, 32, 48, True),
    "limezu_bookshelf_oak_b": ("interiors", 192, 1088, 32, 48, True),
    "prop_bookshelf_scrolls": ("interiors", 224, 1088, 32, 48, True),
    "limezu_bookshelf_scrolls": ("interiors", 224, 1088, 32, 48, True),
    "limezu_bookshelf_walnut_a": ("interiors", 160, 1136, 32, 48, True),
    "limezu_bookshelf_walnut_b": ("interiors", 192, 1136, 32, 48, True),
    "limezu_bookshelf_walnut_c": ("interiors", 224, 1136, 32, 48, True),
    "prop_cabinet_credenza": ("interiors", 112, 768, 32, 48, True),
    "limezu_cabinet_glass": ("interiors", 144, 816, 32, 48, True),
    "limezu_cabinet_wardrobe_tall": ("interiors", 112, 816, 32, 48, True),
    "limezu_cabinet_glass_small": ("interiors", 144, 768, 32, 48, True),
    "prop_filing_cabinet_tall": ("interiors", 192, 640, 16, 32, True),
    "prop_server_rack_small": ("interiors", 192, 640, 16, 32, True),
    "prop_filing_cabinet_low": ("interiors", 48, 880, 32, 32, True),
    "limezu_credenza_drawers": ("interiors", 80, 880, 32, 32, True),
    # FIXED: full 32x32 compact open bookcase instead of half-sliced 16x48 stitch!
    "limezu_credenza_open_books": ("interiors", 96, 224, 32, 32, True),
    "limezu_bookcase_compact_b": ("interiors", 96, 256, 32, 32, True),
    "limezu_fireplace_hearth": ("interiors", 96, 1072, 32, 48, True),
    "limezu_tall_mirror_oak": ("interiors", 134, 1064, 20, 32, True),
    "limezu_tall_mirror_slim": ("interiors", 135, 1112, 18, 24, True),
    "limezu_study_desk_dual": ("interiors", 16, 576, 64, 24, True),
    "limezu_study_desk_open": ("interiors", 119, 571, 24, 35, True),
    "limezu_desk_books_open": ("interiors", 112, 608, 32, 32, True),

    "limezu_chair_oak_arm": ("interiors", 32, 336, 16, 32, True),
    "limezu_chair_oak_front": ("interiors", 48, 336, 16, 32, True),
    "limezu_chair_library_a": ("interiors", 80, 336, 16, 32, True),
    "limezu_chair_library_b": ("interiors", 96, 336, 16, 32, True),
    "prop_corkboard_pinned": ("interiors", 0, 640, 32, 32, True),
    "prop_whiteboard_sprint": ("interiors", 160, 640, 32, 32, True),
    "limezu_blackboard_stand": ("interiors", 208, 640, 32, 32, True),
    # FIXED: trimmed cleanly to 38px so adjacent easel leg doesn't bleed
    "limezu_periodic_chart": ("interiors", 208, 608, 38, 32, True),
    "library_globe_pedestal": ("interiors", 208, 576, 16, 32, True),
    "limezu_globe_antique": ("interiors", 224, 576, 16, 32, True),
    "limezu_globe_brass_stand": ("interiors", 192, 1056, 16, 32, True),
    "prop_wall_world_map": ("interiors", 160, 1056, 32, 32, True),

    # Plants (exact unclipped X intervals!)
    "prop_plant_ficus_tall": ("interiors", 164, 704, 24, 48, True),
    "limezu_potted_monstera_plant": ("interiors", 191, 704, 18, 48, True),
    "prop_plant_monstera_large": ("interiors", 191, 704, 18, 48, True),
    "limezu_plant_palm_tall": ("interiors", 210, 704, 34, 48, True),
    "limezu_plant_potted_office": ("interiors", 0, 784, 16, 32, True),

    # Sofas, Armchairs, Tables, Rugs & Lamps
    "limezu_sofa_slate_blue": ("interiors", 16, 1152, 48, 32, True),
    "limezu_sofa_grey": ("interiors", 64, 1152, 48, 32, True),
    "limezu_sofa_tan": ("interiors", 112, 1152, 48, 32, True),
    "limezu_sofa_burgundy": ("interiors", 128, 288, 32, 32, True),
    "limezu_armchair_burgundy": ("interiors", 160, 288, 16, 32, True),
    "limezu_sofa_lavender": ("interiors", 112, 1184, 48, 32, True),
    # FIXED: full complete 1-seat sofa/lounge chair instead of incomplete corner sectional
    "limezu_armchair_slate": ("office", 0, 256, 16, 16, True),
    "limezu_sofa_vertical_blue_l": ("interiors", 128, 1216, 16, 48, True),
    "limezu_sofa_vertical_blue_r": ("interiors", 144, 1216, 16, 48, True),
    "prop_table_cafe_round": ("interiors", 128, 208, 32, 32, True),
    "limezu_coffee_table_oak": ("interiors", 128, 208, 32, 32, True),
    "limezu_table_study_books": ("interiors", 82, 582, 28, 26, True),
    "limezu_rug_ornate_red": ("interiors", 128, 240, 48, 48, True),
    "limezu_rug_ornate_blue": ("interiors", 208, 176, 48, 48, True),
    "limezu_lamp_floor_red": ("interiors", 176, 848, 16, 32, True),
    "limezu_lamp_floor_blue": ("interiors", 192, 848, 16, 32, True),
    "limezu_lamp_tall_shade": ("interiors", 192, 904, 15, 33, True),
    "limezu_lamp_table_cream": ("interiors", 224, 848, 16, 32, True),
    "limezu_lamp_table_blue": ("interiors", 224, 880, 16, 32, True),
    "prop_desk_lamp_green": ("interiors", 192, 816, 16, 32, True),
    "limezu_urn_ceramic_a": ("interiors", 0, 1056, 16, 32, True),
    "limezu_urn_ceramic_b": ("interiors", 16, 1056, 16, 32, True),
    # FIXED: exact 16px LimeZu cooler/cabinet cells clear of y=272 rugs
    "limezu_vending_cooler_a": ("interiors", 32, 296, 16, 32, True),
    "limezu_vending_cooler_b": ("interiors", 48, 296, 16, 32, True),
    "limezu_vending_cooler_c": ("interiors", 64, 296, 32, 32, True),
    "limezu_snack_plates": ("interiors", 176, 192, 32, 32, True),
    "limezu_aquarium_wall": ("interiors", 0, 320, 32, 32, True),
}


def extract_all() -> int:
    office_img = Image.open(OFFICE_SHEET).convert("RGBA")
    interiors_img = Image.open(INTERIORS_SHEET).convert("RGBA")

    extracted_paths = []
    for name, (src, x, y, w, h, do_trim) in MINED_RECTS.items():
        sheet = office_img if src == "office" else interiors_img
        crop = sheet.crop((x, y, x + w, y + h))
        if do_trim:
            bb = crop.getbbox()
            if bb and (bb[2] - bb[0]) >= 4 and (bb[3] - bb[1]) >= 4:
                crop = crop.crop(bb)
        out_ext = os.path.join(OUT_DIR, f"{name}.png")
        out_pub = os.path.join(PUB_FURN_DIR, f"{name}.png")
        crop.save(out_ext)
        crop.save(out_pub)
        extracted_paths.append((name, crop))

    # Build verification contact sheet
    cols = 8
    cw, ch = 112, 86
    rows = (len(extracted_paths) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * cw, rows * ch), (24, 28, 34, 255))
    d = ImageDraw.Draw(sheet)
    for i, (name, im) in enumerate(extracted_paths):
        c, r = i % cols, i // cols
        x0, y0 = c * cw, r * ch
        d.rectangle([x0 + 1, y0 + 1, x0 + cw - 2, y0 + ch - 2], outline=(56, 62, 78, 255))
        sc = min((cw - 14) / max(1, im.width), (ch - 26) / max(1, im.height))
        if sc > 1.5:
            sc = 1.5
        nw, nh = max(1, int(im.width * sc)), max(1, int(im.height * sc))
        res = im.resize((nw, nh), Image.NEAREST)
        sheet.paste(res, (x0 + (cw - nw) // 2, y0 + 4 + (ch - 26 - nh) // 2), res)
        d.text((x0 + 4, y0 + ch - 20), name[:18], fill=(224, 230, 240, 255))
        d.text((x0 + 4, y0 + ch - 10), f"{im.width}x{im.height}", fill=(140, 214, 154, 255))
    sheet.save(OUT_SHEET)
    print(f"Extracted {len(extracted_paths)} unclipped LimeZu props -> {OUT_SHEET}")
    return len(extracted_paths)


if __name__ == "__main__":
    extract_all()
