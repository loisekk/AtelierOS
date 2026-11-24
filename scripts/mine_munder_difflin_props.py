"""
Mine individual props from Munder Difflin tilesets and compile asset catalog.
Outputs:
  - client/atelier-planner/public/assets/pixel-world/furniture/extracted/*.png
  - research/atelieros-2d/asset-catalog.json
  - research/atelieros-2d/asset-contact-sheet.png
"""
import os
import json
from PIL import Image, ImageDraw, ImageFont
import numpy as np

TILES_DIR = r"c:\Users\yashb\Desktop\open-agents\research\munder-difflin\src\renderer\src\assets\tilesets"
OUT_EXTRACTED = r"c:\Users\yashb\Desktop\open-agents\client\atelier-planner\public\assets\pixel-world\furniture\extracted"
OUT_FURNITURE = r"c:\Users\yashb\Desktop\open-agents\client\atelier-planner\public\assets\pixel-world\furniture"
OUT_CATALOG = r"c:\Users\yashb\Desktop\open-agents\research\atelieros-2d\asset-catalog.json"
OUT_SHEET = r"c:\Users\yashb\Desktop\open-agents\research\atelieros-2d\asset-contact-sheet.png"

os.makedirs(OUT_EXTRACTED, exist_ok=True)

interiors_img = Image.open(os.path.join(TILES_DIR, "interiors.png")).convert("RGBA")
office_img = Image.open(os.path.join(TILES_DIR, "office-tileset.png")).convert("RGBA")

# Mined props definition: (id, name, category, source_img, rect [x, y, w, h])
# In 16px tile units
PROPS = [
    # Office technology
    ("prop_pc_monitor_lit", "Lit Desktop PC Monitor", "technology", office_img, (15*16, 22*16, 32, 32)),
    ("prop_pc_monitor_dark", "Off Desktop PC Monitor", "technology", office_img, (13*16, 22*16, 32, 32)),
    ("prop_laptop_silver", "Silver Workstation Laptop", "technology", interiors_img, (1*16, 18*16, 16, 16)),
    ("prop_laptop_dark", "Dark Obsidian Laptop", "technology", interiors_img, (2*16, 18*16, 16, 16)),
    ("prop_telephone_desk", "Executive Desk Phone", "technology", interiors_img, (4*16, 18*16, 16, 16)),
    ("prop_server_rack_small", "Compact Blade Server Rack", "technology", office_img, (0, 16*16, 32, 48)),
    
    # Seating
    ("prop_chair_swivel_north", "Swivel Chair Facing North", "seating", office_img, (6*16, 8*16, 16, 16)),
    ("prop_chair_swivel_south", "Swivel Chair Facing South", "seating", office_img, (7*16, 8*16, 16, 16)),
    ("prop_chair_swivel_west", "Swivel Chair Facing West", "seating", office_img, (8*16, 8*16, 16, 16)),
    ("prop_chair_swivel_east", "Swivel Chair Facing East", "seating", office_img, (9*16, 8*16, 16, 16)),
    ("prop_chair_guest_wood", "Wooden Guest Stool", "seating", interiors_img, (3*16, 10*16, 16, 16)),
    ("prop_chair_lounge_blue", "Plush Blue Armchair", "seating", interiors_img, (0*16, 14*16, 32, 32)),
    
    # Storage & Bookshelves
    ("prop_filing_cabinet_tall", "Tall Metal Filing Cabinet", "storage", office_img, (4*16, 16*16, 16, 32)),
    ("prop_filing_cabinet_low", "Low Oak Filing Drawers", "storage", office_img, (5*16, 17*16, 16, 16)),
    ("prop_bookshelf_dark_tall", "Dark Walnut Archival Shelf", "storage", interiors_img, (8*16, 0*16, 32, 48)),
    ("prop_bookshelf_scrolls", "Scrolls & Tomes Shelf", "storage", interiors_img, (10*16, 0*16, 32, 48)),
    ("prop_cabinet_credenza", "Executive Credenza Buffet", "storage", interiors_img, (0*16, 26*16, 48, 32)),
    
    # Office accessories & decor
    ("prop_water_cooler_dispenser", "Mineral Water Cooler", "amenity", interiors_img, (7*16, 18*16, 16, 32)),
    ("prop_coffee_maker_station", "Espresso Drip Station", "amenity", interiors_img, (5*16, 18*16, 16, 16)),
    ("prop_whiteboard_sprint", "Sprint Whiteboard Stand", "decor", office_img, (2*16, 12*16, 32, 32)),
    ("prop_corkboard_pinned", "Pinned Notes Corkboard", "decor", office_img, (4*16, 12*16, 32, 32)),
    ("prop_wall_clock_analog", "Round Wall Clock", "decor", interiors_img, (12*16, 18*16, 16, 16)),
    ("prop_desk_lamp_green", "Banker's Desk Lamp", "lighting", interiors_img, (3*16, 18*16, 16, 16)),
    ("prop_trash_bin_paper", "Stainless Waste Basket", "decor", interiors_img, (6*16, 18*16, 16, 16)),
    ("prop_coffee_mug_tray", "Ceramic Coffee Mug Tray", "amenity", interiors_img, (8*16, 18*16, 16, 16)),
    
    # Greenery & Plants
    ("prop_plant_monstera_large", "Large Potted Monstera", "plants", interiors_img, (0*16, 32*16, 32, 32)),
    ("prop_plant_ficus_tall", "Tall Standing Ficus Tree", "plants", interiors_img, (2*16, 32*16, 32, 48)),
    ("prop_plant_desk_succulent", "Desktop Succulent Pot", "plants", interiors_img, (4*16, 33*16, 16, 16)),
    ("prop_plant_terracotta_fern", "Terracotta Fern Pot", "plants", interiors_img, (5*16, 33*16, 16, 16)),
    
    # Collaborative tables
    ("prop_desk_office_wood", "Standard Oak Office Desk", "furniture", office_img, (0*16, 6*16, 32, 32)),
    ("prop_table_cafe_round", "Round Cafe Meeting Table", "furniture", interiors_img, (6*16, 26*16, 32, 32)),
    ("prop_table_conference_end", "Walnut Boardroom Table End", "furniture", interiors_img, (8*16, 26*16, 32, 32)),
]

catalog_entries = []

for prop_id, name, cat, src, (rx, ry, rw, rh) in PROPS:
    crop = src.crop((rx, ry, rx + rw, ry + rh))
    out_name = f"{prop_id}.png"
    crop_path = os.path.join(OUT_EXTRACTED, out_name)
    crop.save(crop_path)
    
    # Also copy to main furniture directory for direct Phaser loading
    main_path = os.path.join(OUT_FURNITURE, out_name)
    crop.save(main_path)
    
    catalog_entries.append({
        "id": prop_id,
        "name": name,
        "category": cat,
        "source": "munder-difflin-limezu",
        "rect": {"x": rx, "y": ry, "w": rw, "h": rh},
        "dimensions": {"width": rw, "height": rh},
        "path": f"assets/pixel-world/furniture/extracted/{out_name}",
        "license": "LimeZu Complete Version License / MIT derivative"
    })

print(f"Extracted {len(catalog_entries)} props to {OUT_EXTRACTED}")

# Load existing custom furniture from OUT_FURNITURE
CUSTOM_FURNITURE = [
    ("ceo_brain_large", "Prominent CEO Brain Centerpiece", "centerpiece", 114, 90),
    ("limezu_executive_mahogany_desk", "Executive Mahogany Desk with Blotter", "furniture", 48, 32),
    ("limezu_conference_table_long", "Walnut Boardroom Table with Speakerphone", "furniture", 64, 32),
    ("desk_circular_pod", "Round Collaboration Pod with 4 Workstations", "furniture", 48, 48),
    ("desk_team", "Oak Team Workstation Desk", "furniture", 48, 32),
    ("desk_curved_command", "Curved Command Dispatch Console", "furniture", 56, 32),
    ("reception_counter", "Semicircular Concierge Greeting Counter", "furniture", 64, 32),
    ("pool_table_billiards", "Regulation Billiards Pool Table", "recreation", 64, 32),
    ("arcade_cabinet", "Vintage Retro Arcade Cabinet", "recreation", 16, 32),
    ("ai_club_neon", "Glowing Purple AI Club Neon Sign", "lighting", 32, 32),
    ("strategy_wall_screen", "Widescreen Telemetry Strategy Display", "technology", 48, 32),
    ("rotunda_wall_consoles", "Curved Wall Telemetry Monitors", "technology", 96, 20),
    ("reception_floor_medallion", "Bronze Inlaid Star Medallion", "decor", 48, 48),
    ("library_globe_pedestal", "Brass Terrestrial World Globe", "decor", 16, 24),
    ("cat_sleeping", "Office Ginger Cat Sleeping", "decor", 16, 16),
    ("water_cooler", "Mineral Water Cooler Dispenser", "amenity", 16, 32),
    ("whiteboard_corkboard", "Corkboard & Whiteboard Display", "decor", 48, 32),
    ("sofa_couch_blue", "Plush Blue Velvet Lounge Sofa", "seating", 48, 24),
    ("plant_ficus_pot", "Ornamental Potted Ficus Tree", "plants", 16, 24),
    ("limezu_monstera_plant", "Lounge Monstera Planter", "plants", 20, 24),
    ("limezu_server_rack_dual", "Dual Infrastructure Server Racks", "technology", 32, 40),
    ("limezu_espresso_coffee_bar", "Full Espresso Coffee Bar Counter", "amenity", 48, 32),
]

for fid, fname, fcat, fw, fh in CUSTOM_FURNITURE:
    catalog_entries.append({
        "id": fid,
        "name": fname,
        "category": fcat,
        "source": "atelier-custom-art",
        "rect": {"x": 0, "y": 0, "w": fw, "h": fh},
        "dimensions": {"width": fw, "height": fh},
        "path": f"assets/pixel-world/furniture/{fid}.png",
        "license": "AtelierOS Proprietary / CC-BY-4.0"
    })

catalog_data = {
    "version": "3.0.0",
    "metadata": {
        "title": "AtelierOS 2D Master Asset Catalog",
        "description": "Comprehensive individual asset catalog mined from Munder Difflin and custom pixel artwork",
        "total_assets": len(catalog_entries),
        "categories": ["architecture", "furniture", "technology", "seating", "storage", "amenity", "plants", "decor", "lighting", "recreation", "centerpiece"]
    },
    "assets": catalog_entries
}

with open(OUT_CATALOG, "w", encoding="utf-8") as f:
    json.dump(catalog_data, f, indent=2)
print(f"Saved master asset catalog ({len(catalog_entries)} assets) to {OUT_CATALOG}")

# Generate categorized contact sheet
sheet_w = 1000
sheet_h = 750
sheet = Image.new("RGBA", (sheet_w, sheet_h), (26, 22, 28, 255))
draw = ImageDraw.Draw(sheet)

# Header
draw.rectangle([(0, 0), (sheet_w, 40)], fill=(38, 30, 42, 255))
draw.text((20, 12), f"AtelierOS 2D Master Pixel Asset Contact Sheet ({len(catalog_entries)} Categorized Assets)", fill=(245, 230, 210, 255))

# Group by category
grouped = {}
for entry in catalog_entries:
    c = entry["category"]
    grouped.setdefault(c, []).append(entry)

cur_y = 50
for cat_name, items in grouped.items():
    draw.text((25, cur_y), f"CATEGORY: {cat_name.upper()} ({len(items)} items)", fill=(217, 149, 89, 255))
    draw.line([(25, cur_y + 16), (sheet_w - 25, cur_y + 16)], fill=(65, 52, 70, 255), width=1)
    
    cur_x = 30
    row_h = 60
    for item in items:
        # Load asset image
        asset_file = os.path.basename(item["path"])
        full_p = os.path.join(OUT_FURNITURE, asset_file)
        if not os.path.exists(full_p):
            full_p = os.path.join(OUT_EXTRACTED, asset_file)
            
        if os.path.exists(full_p):
            aimg = Image.open(full_p).convert("RGBA")
            # Scale if too large
            max_size = 48
            if aimg.width > max_size or aimg.height > max_size:
                aimg.thumbnail((max_size, max_size), Image.Resampling.NEAREST)
            
            # Draw checkered backing for alpha
            for bx in range(0, aimg.width, 8):
                for by in range(0, aimg.height, 8):
                    c = (42, 36, 46) if ((bx // 8) + (by // 8)) % 2 == 0 else (34, 28, 38)
                    draw.rectangle([(cur_x + bx, cur_y + 22 + by), (cur_x + bx + 7, cur_y + 22 + by + 7)], fill=c)
            
            sheet.paste(aimg, (cur_x, cur_y + 22), aimg)
            
            clean_name = item["id"].replace("prop_", "").replace("limezu_", "")[:11]
            draw.text((cur_x, cur_y + 22 + max_size + 2), clean_name, fill=(180, 180, 180, 255))
            
        cur_x += 65
        if cur_x + 60 > sheet_w:
            cur_x = 30
            cur_y += 75
            
    cur_y += 85
    if cur_y + 80 > sheet_h:
        break

sheet.save(OUT_SHEET)
print(f"Saved master contact sheet to {OUT_SHEET}")
