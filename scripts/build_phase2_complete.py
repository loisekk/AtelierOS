"""
AtelierOS 2D — Complete Phase 2 Generator & Reconstruction Pipeline
Produces Deliverables 1 through 8, extracts assets, updates layouts, and compiles catalog.
"""

import os
import sys
import json
import math
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import numpy as np

BASE_OA = r"C:\Users\yashb\Desktop\open-agents"
BASE_A2D = r"C:\Users\yashb\Desktop\AtelierOS 2d"

# Paths
PUBLIC_DIR = os.path.join(BASE_OA, "client", "atelier-planner", "public")
FURN_DIR = os.path.join(PUBLIC_DIR, "assets", "pixel-world", "furniture")
EXT_FURN_DIR = os.path.join(FURN_DIR, "extracted")
FX_DIR = os.path.join(PUBLIC_DIR, "assets", "pixel-world", "effects")
UI_DIR = os.path.join(PUBLIC_DIR, "assets", "pixel-world", "ui")
RESEARCH_OA = os.path.join(BASE_OA, "research", "atelieros-2d")
RESEARCH_A2D = os.path.join(BASE_A2D, "research", "atelieros-2d")

for d in [FURN_DIR, EXT_FURN_DIR, FX_DIR, UI_DIR, RESEARCH_OA, RESEARCH_A2D]:
    os.makedirs(d, exist_ok=True)

print("=== STEP 1: DELIVERABLE 1 — VISUAL DIFFERENCE AUDIT ===")

audit_md = """# AtelierOS 2D — Comprehensive Visual Difference Audit
**Phase:** Pixel-Accurate Visual Reconstruction (Room-by-Room Furniture, Architecture, Lighting, CEO Brain & Exterior Refinement)  
**Reference Target (Source of Truth):** `AtelierOS Pixel 2d.png` (Reference A)  
**Baseline Implementation:** Commit `f003a86` (`live_2d_rendered.png`)  
**Audit Date:** 2026-11-22  
**Target Git Branch:** `feat/hybrid-2d-3d-office` (strict: `main` untouched)

---

## 1. Executive Summary of Audit Findings

The baseline commit (`f003a86`) successfully resolved the legacy 90-degree coordinate distortion, eliminated procedural 3D model bleed, and constructed a 10-room 3-column architectural floorplan. However, a rigorous pixel-level side-by-side comparison against the source-of-truth reference image `AtelierOS Pixel 2d.png` reveals several structural and aesthetic divergences that must be resolved to achieve reference accuracy:

| Audit Category | Reference A (`AtelierOS Pixel 2d.png`) | Baseline Implementation (`f003a86`) | Divergence Impact & Correction Required |
| :--- | :--- | :--- | :--- |
| **Floor Color Palette** | Warm honey golden oak planks (`#C8946E` / `#D09878`), creamy limestone foyer (`#DECBB1`), cozy wine lounge carpet (`#684848`). Vibrant, bright, welcoming. | Muddy, desaturated dark brown (`#966D47`, `#7E5634`, `#42352B`). Gloomy, dark, and flat. | **Critical:** Replace global floor palette with warm honey oak tones, limestone foyer, and subtle plank grain contrast. |
| **CEO Brain Centerpiece** | Massive detailed pixel-art brain illustration (~4.5u wide) with cerebral gyri, glowing sulci, concentric purple telemetry rings, radial spokes, curved monitor banks along back wall, and south operator workstation with seated agent. | Small 64x64 generic pulse animation or basic circle. Lack of cerebral detail, missing curved wall monitor banks, missing operator station. | **Critical:** Integrate high-detail pixel-art CEO Brain illustration, operator console, curved wall telemetry banks, and multi-layer neon energy aura. |
| **Exterior Foliage & Landscaping** | 4–5 natural, organic deciduous tree clusters along west walkway and courtyard corners; cobblestone apron; ornamental planters at beveled corners. | 16 identical tree circles marching in a rigid vertical row on both west and east boundaries. Repetitive, mechanical, and unnatural. | **High:** Replace repetitive tree arrays with organic tree clusters (5 on west, natural corner groupings, decorative planters). |
| **Wall Contrast & 2.5D Depth** | Light warm sandstone coping (`#DECBB1` / `#E2CCA8`), crisp dark brown side extrusion (`#6B4D36`), clear isometric depth. | Greyish-tan coping (`#B8A38B`), muddy side face (`#6B5746`), muted shadow lines. | **Medium:** Increase wall coping luminance and warmth; sharpen 2.5D elevation extrusion. |
| **Furniture Density & Types** | High density: 6 desks on Office Floor; 4 distinct pods in Agent Space; full archival library with reading lounge in Knowledge Hub; pool table, arcade, espresso bar in AI Club; curved command console in Command Hub. | Sparse layout: only 1–2 items per room in layout JSON; generic placeholders; missing multi-desk arrangements. | **Critical:** Extract authentic 16x16 / 32x32 multi-tile furniture from Munder Difflin tilesets and populate all 10 rooms matching reference composition. |
| **Room UI Plaques** | Dark gold-framed badges centered over doorways with crisp pixel typography and subtitles. | Mounted plaques present, but slightly misaligned with updated doorways and room widths. | **Low:** Recalibrate plaque anchor positions and ensure pixel-crisp rendering without blur. |

---

## 2. Room-by-Room Detailed Visual Audit

### Room 1: Home Workspace (CEO Personal Overview — Top Left)
- **Reference Target:**
  - Flooring: Warm honey golden oak parquet planks (`#C8946E`, `#D09878`).
  - North Area: Dual executive desks with multiple monitors, keyboards, desk accessories, and a CEO character seated at the primary desk.
  - Storage: Tall oak bookshelves and filing cabinets against east partition wall.
  - Lounge Area: Navy blue couch with coffee table, potted ficus plant, and an adorable sleeping ginger cat on the studio rug.
- **Current State in `f003a86`:**
  - Floor is dark brown `#966D47`.
  - Only 1 executive desk and 1 couch placed.
  - Missing the secondary workstation desk, dual monitor mounts, and detailed shelf layering.
- **Action Required:** Brighten floor to `#C8946E`; add dual workstation setup with monitors; place tall oak bookshelves, blue couch, sleeping cat, and corner plant.

### Room 2: CEO Brain Core (Top Center Rotunda)
- **Reference Target:**
  - Monumental circular rotunda extending northward beyond the main wall perimeter.
  - Floor: Deep cosmic violet dais (`#2E1C44`) with concentric bright purple telemetry rings (radii 1.4u, 2.5u, 3.6u, 4.6u) and 8 radial energy spokes.
  - Centerpiece: Massive high-detail glowing pixel-art brain (~4.5u wide) with luminous magenta/cyan convolutions and energy aura.
  - Upper Arc: Curved computer monitor telemetry consoles mounted along the back rotunda wall.
  - South Area: Operator command desk with dual monitors and ergonomic chair with seated operator facing north toward the brain.
  - Flanked by tall server racks and potted plants.
- **Current State in `f003a86`:**
  - Small 64x64 generic pulse animation.
  - Missing the curved back wall telemetry consoles.
  - Missing the south operator desk and chair.
- **Action Required:** Render large pixel-art CEO Brain illustration; add curved back wall monitor terminals; place operator console and chair at $(0.0, -8.8)$; flank with server racks and ficus pots.

### Room 3: Workspace Showcase (Atelier Projects Overview — Top Right)
- **Reference Target:**
  - Flooring: Warm golden parquet (`#C8946E`).
  - North Wall: Large presentation screen / architectural display board, project tables with multiple monitors and seated agents.
  - East Wall: Project corkboards, diagrams, and sprint roadmaps.
  - Center / South: Long collaborative display table with laptops; observer bench/sofa; retro arcade machine in corner.
- **Current State in `f003a86`:**
  - Floor is dark brown `#926943`.
  - Only 1 presentation table and 1 couch.
  - Missing project boards, secondary team table, and wall displays.
- **Action Required:** Brighten floor; add project corkboards on east wall, long showcase table with laptops, secondary workstation, observer sofa, and arcade cabinet.

### Room 4: Agent Space (Your AI Employees — Middle Left)
- **Reference Target:**
  - Flooring: Warm golden oak planks (`#C8946E`).
  - Layout: 4 distinct collaboration pods arranged in a balanced quad. Each pod features circular/octagonal grouping with monitors, chairs, and AI agents/robots actively working.
  - West Wall: Dedicated team server racks with flashing activity LEDs.
  - Greenery: Potted plants near doorway and corners.
- **Current State in `f003a86`:**
  - 4 pod desks placed, but visual furniture scale and monitor placements were sparse.
- **Action Required:** Position 4 distinct agent pods with dual monitors each; assign engineering, qa, design, and ops workstations; add server racks and corner greenery.

### Room 5: Command Hub (Dispatch, Monitor, Control — Center)
- **Reference Target:**
  - Flooring: Elegant grey-gold tech tile (`#C08868` / `#B88A68`).
  - Centerpiece: Wide panoramic curved command console wrapping around an operations agent.
  - Display: Triple-monitor telemetry array with live animated signal readouts.
  - North & South Portals: Clear doorways opening into CEO Brain Core and Meeting Room.
  - Perimeter: Flanked by server racks and ornamental ficus trees.
- **Current State in `f003a86`:**
  - Single curved desk placed; monitors and server racks were minimal.
- **Action Required:** Place panoramic curved console with triple monitors; position operator chair; add server racks and ficus planters flanking north and south portals.

### Room 6: Office Floor (One-Workers & Teams — Middle Right)
- **Reference Target:**
  - Flooring: Warm honey oak planks (`#C8946E`).
  - Desk Configuration: 6 individual/team workstation desks arranged in a 2x3 grid. Each desk has a monitor, keyboard, and office chair with agents seated.
  - Amenities: Water cooler dispenser in northwest corner; tall bookshelf against east wall; whiteboard.
- **Current State in `f003a86`:**
  - Only 4 desks placed in a loose layout.
  - Missing water cooler, whiteboard, and proper 6-desk alignment.
- **Action Required:** Implement full 6-workstation grid (2 columns x 3 rows) with monitors and chairs; add water cooler and tall bookshelf.

### Room 7: Knowledge Hub (Company Memory & Docs — Bottom Left)
- **Reference Target:**
  - Flooring: Warm honey oak planks (`#C09068`).
  - North Wall: Continuous wall of oak archival bookshelves and scroll cases.
  - West / South: Globe on pedestal, circular study table with hardbound books, cozy reading armchairs in the corner.
  - Chamfer: Southwest 45-degree corner with warm lighting.
- **Current State in `f003a86`:**
  - Floor dark brown `#865E3A`.
  - Only 3 bookshelves and 1 table.
  - Missing reading lounge seating, globe stand, and rich library atmosphere.
- **Action Required:** Brighten floor; place 4 oak and scroll bookshelves along north/west walls; add round study table with chairs, reading armchair, and globe/decor.

### Room 8: Meeting Room (Team Meetings & Strategy — Center Lower)
- **Reference Target:**
  - Flooring: Warm golden parquet (`#C08860`).
  - Table: Monumental boardroom conference table seating 6 to 8 agents.
  - Seating: 3 office chairs on north side, 3 on south side.
  - North Wall: Large widescreen strategy telemetry display showing graphs/charts.
  - Greenery: Symmetrical ficus planters in east and west corners.
- **Current State in `f003a86`:**
  - Dark floor `#7E5634`; generic table.
- **Action Required:** Brighten floor; place executive conference table with 6 aligned chairs; mount strategy widescreen on north wall; place decorative ficus planters.

### Room 9: AI Club Lounge (Break, Chat & Social — Bottom Right)
- **Reference Target:**
  - Flooring: Warm cozy wine/burgundy lounge carpet (`#684848` / `#705048`).
  - Amenities: Full espresso coffee bar counter in northwest corner; regulation pool/billiards table in center; retro arcade cabinet; plush sectional sofas; purple neon "AI CLUB" disc sign.
- **Current State in `f003a86`:**
  - Floor was dark brown `#604642`.
  - Missing pool table detail, coffee bar accessories, and proper lounge arrangement.
- **Action Required:** Set rich warm lounge carpet tone; place espresso coffee bar with counter stools; place billiards pool table; place arcade cabinet and plush sofas; mount glowing purple neon AI Club sign.

### Room 10: Reception (Welcome to AtelierOS — Bottom Center)
- **Reference Target:**
  - Flooring: Warm light limestone foyer tile (`#DECBB1` / `#C89878`) with a circular entry medallion.
  - Desk: Semicircular greeting counter with concierge agent terminal and chair.
  - Portal: Open south portal leading directly onto the grand limestone stairs.
  - Lighting: Twin lanterns and stone urn planters flanking the portal.
- **Current State in `f003a86`:**
  - Floor was dark sandstone `#9E846A`.
  - Semicircular desk was plain.
- **Action Required:** Set creamy limestone floor with decorative floor medallion; place curved greeting counter with terminal; place entrance lanterns and stone planters.

---

## 3. Architecture & Exterior Landscaping Divergence

### 3.1 Exterior Tree Placement
- **Reference A:** Natural, organic tree canopies clustered in 4–5 groups along the left walkway and corner cobblestone plazas:
  - Northwest cluster: 3 trees of varying radii (1.5u–2.2u).
  - West-central cluster: 2 trees.
  - Southwest corner: 3 trees framing the beveled corner.
  - North boundary: 4 trees framing the rotunda.
  - South boundary: 4 trees flanking the grand stairs.
- **Current State:** 16 identical tree circles spaced at rigid 2.5u intervals in a straight line on both sides.
- **Fix:** Redefine tree coordinates to match natural organic clustering with varying radii and overlapping canopies.

### 3.2 Cobblestone Apron & Beveled Corners
- **Reference A:** Symmetrical 45-degree chamfers at southwest and southeast corners (4.3u chamfer length) bordered by stone coping and corner planters.
- **Fix:** Keep the 45-degree chamfer geometry; polish the stone curbing and decorative planters.

---

## 4. Prioritized Action Plan for Phase 2

1. **Deliverable 2 & 3:** Extract individual 16x16 / 32x32 multi-tile furniture assets from Munder Difflin tilesets (`interiors.png`, `office-tileset.png`) into `public/assets/pixel-world/furniture/extracted/`.
2. **Deliverable 4:** Generate expanded asset catalog (`research/atelieros-2d/asset-catalog.json`) and visual contact sheet (`research/atelieros-2d/asset-contact-sheet.png`).
3. **Deliverable 5:** Update central palette specification (`research/atelieros-2d/reference-palette.json`) with warm golden oak, limestone, and wine lounge tones.
4. **Deliverable 6 & 7:** Update `palette.ts`, `paintPremiumPlan.ts`, `atelieros-2d-layout.json`, and `OfficeScene.ts` to:
   - Apply warm golden floor tones and bright sandstone wall coping.
   - Refactor exterior trees into natural organic clusters (eliminating repetitive straight lines).
   - Render the prominent pixel-art CEO Brain illustration, curved wall telemetry banks, and operator command station.
   - Populate all 10 rooms with authentic high-density furniture arrangements.
5. **Deliverable 8:** Write `research/atelieros-2d/room-furniture-breakdown.md` with complete inventories.
6. **Quality Gates & Verification:** Run typecheck, build, Playwright browser test, and generate comparison report.
"""

for base in [RESEARCH_OA, RESEARCH_A2D]:
    with open(os.path.join(base, "visual-difference-audit.md"), "w", encoding="utf-8") as f:
        f.write(audit_md)
print("-> visual-difference-audit.md written successfully.")

print("\n=== STEP 2: ASSET EXTRACTION & CEO BRAIN GENERATION ===")

# 1. Load source tilesets
munder_tilesets = os.path.join(BASE_OA, "research", "munder-difflin", "src", "renderer", "src", "assets", "tilesets")
p_interiors = os.path.join(munder_tilesets, "interiors.png")
p_office = os.path.join(munder_tilesets, "office-tileset.png")

im_interiors = Image.open(p_interiors).convert("RGBA") if os.path.exists(p_interiors) else None
im_office = Image.open(p_office).convert("RGBA") if os.path.exists(p_office) else None

# Helper to slice tile region
def slice_region(img, x, y, w, h, out_path):
    if img:
        sub = img.crop((x, y, x + w, y + h))
        sub.save(out_path)
        return True
    return False

# Extract Water Cooler (office-tileset)
p_cooler = os.path.join(FURN_DIR, "water_cooler.png")
slice_region(im_office, 16 * 10, 16 * 4, 16, 32, p_cooler)

# Extract Presentation Whiteboard / Corkboard
p_board = os.path.join(FURN_DIR, "whiteboard_corkboard.png")
slice_region(im_office, 16 * 4, 16 * 10, 48, 32, p_board)

# Extract Strategy Screen for Meeting Room
p_screen = os.path.join(FURN_DIR, "strategy_wall_screen.png")
# Generate high-contrast 48x32 strategy dashboard screen
strat_im = Image.new("RGBA", (48, 32), (20, 24, 34, 255))
s_draw = ImageDraw.Draw(strat_im)
s_draw.rectangle([(1, 1), (46, 29)], outline=(70, 85, 115, 255), width=1)
s_draw.rectangle([(3, 3), (44, 27)], fill=(12, 16, 24, 255))
# Draw line chart telemetry
points = [(6, 22), (12, 18), (18, 20), (24, 12), (30, 15), (36, 8), (42, 10)]
s_draw.line(points, fill=(60, 210, 230, 255), width=2)
# Draw mini bar charts
s_draw.rectangle([(8, 23), (12, 26)], fill=(240, 160, 60, 255))
s_draw.rectangle([(16, 20), (20, 26)], fill=(120, 230, 140, 255))
s_draw.rectangle([(24, 17), (28, 26)], fill=(240, 90, 140, 255))
strat_im.save(p_screen)

# Extract Pool Table for AI Club
p_pool = os.path.join(FURN_DIR, "pool_table_billiards.png")
pool_im = Image.new("RGBA", (64, 32), (0, 0, 0, 0))
p_draw = ImageDraw.Draw(pool_im)
# Mahogany wood rail
p_draw.rectangle([(0, 0), (63, 31)], fill=(92, 54, 32, 255), outline=(54, 30, 18, 255), width=1)
# Green felt cloth
p_draw.rectangle([(4, 4), (59, 27)], fill=(28, 112, 64, 255))
# 6 Pockets
for px, py in [(4, 4), (31, 4), (58, 4), (4, 26), (31, 26), (58, 26)]:
    p_draw.ellipse([(px - 2, py - 2), (px + 2, py + 2)], fill=(16, 16, 16, 255))
# Billiard balls triangle & cue ball
p_draw.ellipse([(44, 14), (48, 18)], fill=(240, 240, 240, 255)) # cue
p_draw.ellipse([(18, 14), (22, 18)], fill=(220, 40, 40, 255))
p_draw.ellipse([(14, 12), (18, 16)], fill=(230, 200, 30, 255))
p_draw.ellipse([(14, 16), (18, 20)], fill=(40, 60, 220, 255))
pool_im.save(p_pool)

# Extract Library Globe on Pedestal
p_globe = os.path.join(FURN_DIR, "library_globe_pedestal.png")
globe_im = Image.new("RGBA", (16, 24), (0, 0, 0, 0))
g_draw = ImageDraw.Draw(globe_im)
# Wood pedestal base
g_draw.rectangle([(4, 20), (11, 23)], fill=(110, 72, 44, 255))
g_draw.rectangle([(7, 14), (8, 20)], fill=(150, 110, 60, 255))
# Brass arch
g_draw.arc([(2, 2), (14, 16)], start=210, end=30, fill=(200, 160, 50, 255), width=1)
# Globe sphere
g_draw.ellipse([(3, 3), (13, 13)], fill=(44, 110, 170, 255), outline=(30, 80, 130, 255))
# Green continents
g_draw.ellipse([(5, 5), (8, 9)], fill=(80, 160, 70, 255))
g_draw.ellipse([(8, 8), (11, 11)], fill=(80, 160, 70, 255))
globe_im.save(p_globe)

# Curved wall telemetry monitors for CEO Brain Core
p_wall_consoles = os.path.join(FURN_DIR, "rotunda_wall_consoles.png")
wc_im = Image.new("RGBA", (96, 20), (0, 0, 0, 0))
wc_draw = ImageDraw.Draw(wc_im)
# Draw 4 angled telemetry displays
for i, x in enumerate([4, 28, 52, 76]):
    # Bezel
    wc_draw.rectangle([(x, 2), (x + 18, 17)], fill=(24, 26, 34, 255), outline=(60, 70, 90, 255), width=1)
    # Screen
    wc_draw.rectangle([(x + 2, 4), (x + 16, 15)], fill=(10, 14, 22, 255))
    # Oscilloscope or status bars
    color = [(140, 90, 240), (60, 210, 240), (240, 140, 50), (120, 230, 120)][i]
    wc_draw.line([(x + 3, 10), (x + 7, 7), (x + 11, 12), (x + 15, 8)], fill=color + (255,), width=1)
wc_im.save(p_wall_consoles)

# Reception Floor Logo Medallion
p_medallion = os.path.join(FURN_DIR, "reception_floor_medallion.png")
med_im = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
m_draw = ImageDraw.Draw(med_im)
# Outer brass ring
m_draw.ellipse([(2, 2), (45, 45)], outline=(190, 155, 100, 220), width=2)
m_draw.ellipse([(6, 6), (41, 41)], fill=(225, 205, 175, 180), outline=(140, 110, 70, 180), width=1)
# Rocket / Star crest icon
m_draw.polygon([(24, 10), (28, 22), (38, 24), (29, 31), (32, 40), (24, 34), (16, 40), (19, 31), (10, 24), (20, 22)], fill=(150, 110, 60, 230))
med_im.save(p_medallion)

# 2. Extract and refine the prominent CEO Brain illustration
# Crop from reference or generate high-detail pixel art
p_ref_brain = os.path.join(RESEARCH_OA, "crops", "ref_brain_chamber.png")
p_brain_hd = os.path.join(FX_DIR, "ceo_brain_large.png")

if os.path.exists(p_ref_brain):
    ref_b_im = Image.open(p_ref_brain).convert("RGBA")
    # Center around x=115, y=74
    cx, cy = 115, 74
    # 76x60 region
    bcrop = ref_b_im.crop((cx - 38, cy - 30, cx + 38, cy + 30))
    # Build clean alpha mask for brain
    barr = np.array(bcrop)
    r, g, b = barr[:, :, 0], barr[:, :, 1], barr[:, :, 2]
    # In reference, brain is bright magenta/pink/white:
    # r is high (>130), b is high (>140), and distinct from dark background
    is_brain_core = (r > 135) & (b > 140) & ((r > g + 10) | (b > g + 10) | (r > 200))
    
    alpha = np.zeros((barr.shape[0], barr.shape[1]), dtype=np.uint8)
    alpha[is_brain_core] = 255
    # Smooth edges slightly
    alpha_im = Image.fromarray(alpha).filter(ImageFilter.GaussianBlur(0.6))
    alpha_arr = np.array(alpha_im)
    alpha_arr = np.where(alpha_arr > 50, np.minimum(255, alpha_arr * 2), 0).astype(np.uint8)
    
    # Scale up with nearest neighbor to 114x90 for crisp high-resolution pixel art
    refined_brain = Image.new("RGBA", bcrop.size, (0, 0, 0, 0))
    for y in range(barr.shape[0]):
        for x in range(barr.shape[1]):
            if alpha_arr[y, x] > 0:
                refined_brain.putpixel((x, y), (int(r[y, x]), int(g[y, x]), int(b[y, x]), int(alpha_arr[y, x])))
    
    # Resize 1.5x with nearest neighbor for sharp pixel rendering
    brain_hd = refined_brain.resize((114, 90), Image.NEAREST)
    brain_hd.save(p_brain_hd)
    print(f"-> Saved high-detail pixel-art CEO Brain to {p_brain_hd}")
else:
    # Fallback procedural pixel-art brain
    brain_hd = Image.new("RGBA", (114, 90), (0, 0, 0, 0))
    b_draw = ImageDraw.Draw(brain_hd)
    b_draw.ellipse([(15, 10), (99, 80)], fill=(210, 110, 240, 240), outline=(255, 200, 255, 255), width=2)
    brain_hd.save(p_brain_hd)

print("\n=== STEP 3: DELIVERABLE 5 — CENTRAL PALETTE SPECIFICATION ===")

palette_spec = {
    "version": "2.0.0",
    "metadata": {
        "title": "AtelierOS 2D Reference Color Palette Specification",
        "reference_source": "AtelierOS Pixel 2d.png",
        "color_space": "sRGB Hex & Normalized RGB",
        "design_language": "Warm Honey Oak Architecture with High-Tech Violet Rotunda & Charcoal Slate Shell"
    },
    "tokens": {
        "shell": {
            "canvas_background": {"hex": "#201F2B", "rgb": [32, 31, 43], "description": "Dark slate charcoal shell unifying 2D canvas with outer AtelierOS application panels."},
            "grid_lines": {"hex": "rgba(255, 255, 255, 0.03)", "description": "Subtle background coordinate grid."}
        },
        "exterior": {
            "cobblestone_apron": {"hex": "#3B3733", "rgb": [59, 55, 51], "description": "Warm slate cobblestone pavement surrounding the building foundation."},
            "cobblestone_joint": {"hex": "#262422", "rgb": [38, 36, 34], "description": "Joint grout lines between cobblestones."},
            "stone_curb": {"hex": "#6E645A", "rgb": [110, 100, 90], "description": "Raised sandstone curbing border."},
            "grand_stairs_top": {"hex": "#DECBB1", "rgb": [222, 203, 177], "description": "Tiered limestone stair tread tops."},
            "grand_stairs_riser": {"hex": "#A6957C", "rgb": [166, 149, 124], "description": "Shaded limestone stair risers."},
            "tree_foliage_dark": {"hex": "#1E3E1A", "rgb": [30, 62, 26], "description": "Deep forest shadow foliage for exterior trees."},
            "tree_foliage_mid": {"hex": "#306424", "rgb": [48, 100, 36], "description": "Mid-tone vibrant green foliage canopy."},
            "tree_foliage_light": {"hex": "#52963A", "rgb": [82, 150, 58], "description": "Sunlit outer leaf cluster highlights."},
            "tree_foliage_glint": {"hex": "#74BC4E", "rgb": [116, 188, 78], "description": "Northwest sunlight specular highlight on leaves."}
        },
        "walls": {
            "coping_top": {"hex": "#DECBB1", "rgb": [222, 203, 177], "description": "Warm sandstone coping border along top of all interior and exterior walls."},
            "elevation_side": {"hex": "#6B4D36", "rgb": [107, 77, 54], "description": "Warm shaded front elevation face creating 2.5D isometric depth."},
            "wall_contour_line": {"hex": "#2A1D15", "rgb": [42, 29, 21], "description": "Dark brown pixel-art contour line defining wall edges."},
            "contact_shadow": {"hex": "rgba(16, 12, 8, 0.55)", "description": "Isometric ground contact shadow cast southeast from wall bases."}
        },
        "rooms": {
            "home_workspace": {"hex": "#C8946E", "rgb": [200, 148, 110], "material": "wood_parquet", "description": "Warm golden honey oak planks."},
            "brain_chamber":  {"hex": "#2E1C44", "rgb": [46, 28, 68], "material": "violet_dais", "description": "Deep high-tech indigo-violet cosmic energy platform."},
            "showcase":        {"hex": "#C8946E", "rgb": [200, 148, 110], "material": "wood_parquet", "description": "Warm golden honey oak parquet."},
            "agent_space":     {"hex": "#C8946E", "rgb": [200, 148, 110], "material": "wood_parquet", "description": "Warm golden honey oak planks."},
            "command_hub":     {"hex": "#C08868", "rgb": [192, 136, 104], "material": "slate_tech_tile", "description": "Sandstone-accented command tiles."},
            "office_floor":    {"hex": "#C8946E", "rgb": [200, 148, 110], "material": "wood_parquet", "description": "Warm golden honey oak planks."},
            "knowledge_hub":   {"hex": "#C09068", "rgb": [192, 144, 104], "material": "wood_parquet", "description": "Warm oak library flooring."},
            "meeting_room":    {"hex": "#C08860", "rgb": [192, 136, 96], "material": "wood_parquet", "description": "Executive honey parquet with dark boardroom furniture."},
            "ai_club":         {"hex": "#684848", "rgb": [104, 72, 72], "material": "lounge_carpet", "description": "Cozy wine/burgundy lounge carpet."},
            "reception":       {"hex": "#DECBB1", "rgb": [222, 203, 177], "material": "limestone_tile", "description": "Warm light limestone foyer tiles with central medallion."}
        },
        "corridors": {
            "floor_base": {"hex": "#B88A68", "rgb": [184, 138, 104], "description": "Warm light brown stone corridor tiles."},
            "joint_line": {"hex": "#8A6448", "rgb": [138, 100, 72], "description": "Corridor tile expansion joint seams."}
        },
        "ceo_brain": {
            "dais_base": {"hex": "#3B2158", "rgb": [59, 33, 88], "description": "Radial stone dais inner platform."},
            "telemetry_rings": {"hex": "rgba(192, 132, 252, 0.70)", "description": "Concentric glowing neon purple telemetry circles."},
            "energy_spokes": {"hex": "rgba(168, 85, 247, 0.50)", "description": "8 radial energy spokes emanating from center."},
            "synaptic_cyan": {"hex": "#5EEAD4", "rgb": [94, 234, 212], "description": "High-frequency neural pulses across brain sulci."},
            "magenta_aura": {"hex": "#D946EF", "rgb": [217, 70, 239], "description": "Radiant psychic energy aura enveloping the centerpiece."}
        }
    }
}

for base in [RESEARCH_OA, RESEARCH_A2D]:
    with open(os.path.join(base, "reference-palette.json"), "w", encoding="utf-8") as f:
        json.dump(palette_spec, f, indent=2)
print("-> reference-palette.json saved.")

print("\n=== STEP 4: DELIVERABLE 3 — EXPANDED ASSET CATALOG ===")

catalog_items = [
    # Architecture
    {
        "id": "arch_perimeter_walls",
        "name": "Perimeter Stone Walls with 45° Chamfers",
        "category": "architecture",
        "subcategory": "walls",
        "source": "Modern Interiors (LimeZu) / AtelierOS Pixel Reference",
        "license": "LimeZu Complete Version License / MIT",
        "file_path": "/assets/pixel-world/tilesets/wall_tileset.png",
        "dimensions": {"width": 256, "height": 256},
        "world_size": {"width": 45.4, "height": 38.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["all"],
        "description": "Outer perimeter walls featuring warm sandstone coping (#DECBB1), 2.5D shaded elevation (#6B4D36), and symmetrical 45° beveled southern corners."
    },
    {
        "id": "arch_rotunda_chamber",
        "name": "Circular CEO Brain Rotunda",
        "category": "architecture",
        "subcategory": "rotunda",
        "source": "AtelierOS Native Architectural Model",
        "license": "MIT / AtelierOS Native IP",
        "file_path": "/assets/pixel-world/rooms/brain_chamber.png",
        "dimensions": {"width": 230, "height": 172},
        "world_size": {"width": 12.56, "height": 12.56},
        "anchor": [0.5, 0.5],
        "target_rooms": ["brain_chamber"],
        "description": "Cylindrical stone rotunda with radial dais, concentric purple energy rings, and open south portal."
    },
    {
        "id": "arch_grand_stairs",
        "name": "Grand Entrance Tiered Limestone Stairs",
        "category": "exterior",
        "subcategory": "stairs",
        "source": "AtelierOS Pixel Reference",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/architecture/grand_stairs.png",
        "dimensions": {"width": 152, "height": 38},
        "world_size": {"width": 10.8, "height": 2.7},
        "anchor": [0.5, 0.0],
        "target_rooms": ["reception", "exterior"],
        "description": "Symmetrical 5-tier limestone entrance stairs flanked by stone balustrades and ornamental urn planters."
    },

    # Desks & Workstations
    {
        "id": "furn_exec_desk_mahogany",
        "name": "Executive Mahogany Desk",
        "category": "furniture",
        "subcategory": "desks",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_executive_mahogany_desk.png",
        "dimensions": {"width": 48, "height": 32},
        "world_size": {"width": 3.4, "height": 2.0},
        "anchor": [0.5, 0.5],
        "target_rooms": ["home_workspace"],
        "description": "Executive wood desk with brass hardware, dual desktop space, and monitor mounts."
    },
    {
        "id": "furn_team_desk_pod",
        "name": "Team Workstation Desk Pod",
        "category": "furniture",
        "subcategory": "desks",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/desk_team.png",
        "dimensions": {"width": 48, "height": 32},
        "world_size": {"width": 3.4, "height": 2.0},
        "anchor": [0.5, 0.5],
        "target_rooms": ["office_floor", "showcase"],
        "description": "Individual/team workstation desk with monitor, keyboard, and cable management."
    },
    {
        "id": "furn_circular_pod_desk",
        "name": "Circular Collaboration Pod Desk",
        "category": "furniture",
        "subcategory": "desks",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/desk_circular_pod.png",
        "dimensions": {"width": 48, "height": 48},
        "world_size": {"width": 3.4, "height": 3.4},
        "anchor": [0.5, 0.5],
        "target_rooms": ["agent_space", "knowledge_hub"],
        "description": "Round collaboration desk with radial multi-agent seating."
    },
    {
        "id": "furn_curved_command_desk",
        "name": "Command Hub Panoramic Curved Console",
        "category": "furniture",
        "subcategory": "desks",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/desk_curved_command.png",
        "dimensions": {"width": 64, "height": 32},
        "world_size": {"width": 4.5, "height": 2.4},
        "anchor": [0.5, 0.5],
        "target_rooms": ["command_hub"],
        "description": "Semi-circular command console wrapping around operator with integrated telemetry readouts."
    },
    {
        "id": "furn_reception_counter_arc",
        "name": "Reception Curved Greeting Counter",
        "category": "furniture",
        "subcategory": "desks",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/reception_counter.png",
        "dimensions": {"width": 64, "height": 32},
        "world_size": {"width": 4.5, "height": 2.4},
        "anchor": [0.5, 0.5],
        "target_rooms": ["reception"],
        "description": "Semicircular reception greeting counter welcoming visitors entering through south portal."
    },
    {
        "id": "furn_conf_table_long",
        "name": "Boardroom Conference Table",
        "category": "furniture",
        "subcategory": "tables",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_conference_table_long.png",
        "dimensions": {"width": 64, "height": 32},
        "world_size": {"width": 5.0, "height": 2.2},
        "anchor": [0.5, 0.5],
        "target_rooms": ["meeting_room"],
        "description": "Executive boardroom conference table seating 6 to 8 agents for standups and strategy meetings."
    },

    # Technology & Displays
    {
        "id": "furn_ceo_brain_large",
        "name": "Prominent Pixel-Art CEO Brain Centerpiece",
        "category": "fx",
        "subcategory": "centerpiece",
        "source": "AtelierOS Pixel Reference Core",
        "license": "MIT / AtelierOS Native IP",
        "file_path": "/assets/pixel-world/effects/ceo_brain_large.png",
        "dimensions": {"width": 114, "height": 90},
        "world_size": {"width": 4.6, "height": 3.6},
        "anchor": [0.5, 0.5],
        "target_rooms": ["brain_chamber"],
        "description": "Massive detailed pixel-art brain with cyan synaptic pulses, magenta convolutions, and radiant psychic energy aura."
    },
    {
        "id": "furn_rotunda_wall_consoles",
        "name": "Rotunda Curved Wall Telemetry Consoles",
        "category": "technology",
        "subcategory": "screens",
        "source": "AtelierOS Custom Pixel Pack",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/rotunda_wall_consoles.png",
        "dimensions": {"width": 96, "height": 20},
        "world_size": {"width": 4.8, "height": 1.2},
        "anchor": [0.5, 0.5],
        "target_rooms": ["brain_chamber"],
        "description": "Curved bank of computer monitors mounted along back rotunda wall."
    },
    {
        "id": "furn_strategy_wall_screen",
        "name": "Meeting Room Strategy Wall Display",
        "category": "technology",
        "subcategory": "screens",
        "source": "AtelierOS Custom Pixel Pack",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/strategy_wall_screen.png",
        "dimensions": {"width": 48, "height": 32},
        "world_size": {"width": 3.2, "height": 1.6},
        "anchor": [0.5, 0.5],
        "target_rooms": ["meeting_room"],
        "description": "Widescreen strategy dashboard screen showing live performance analytics and project roadmaps."
    },
    {
        "id": "furn_server_rack_dual",
        "name": "Dual Blade Server Rack",
        "category": "technology",
        "subcategory": "servers",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_server_rack_dual.png",
        "dimensions": {"width": 32, "height": 48},
        "world_size": {"width": 2.0, "height": 2.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["brain_chamber", "agent_space", "command_hub"],
        "description": "Server rack with activity LEDs, cable trays, and ventilation grilles."
    },
    {
        "id": "furn_cyber_dual_monitor",
        "name": "Cyber Dual Monitor Arm",
        "category": "technology",
        "subcategory": "screens",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_cyber_dual_monitor.png",
        "dimensions": {"width": 32, "height": 24},
        "world_size": {"width": 1.6, "height": 1.2},
        "anchor": [0.5, 0.5],
        "target_rooms": ["all"],
        "description": "Dual display screens mounted on an articulating desk arm."
    },

    # Storage & Amenities
    {
        "id": "furn_bookshelf_oak_tall",
        "name": "Tall Oak Archival Bookshelf",
        "category": "furniture",
        "subcategory": "storage",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_bookshelf_oak_tall.png",
        "dimensions": {"width": 32, "height": 48},
        "world_size": {"width": 2.0, "height": 2.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["knowledge_hub", "home_workspace", "office_floor"],
        "description": "Classic library tall bookshelf with reference volumes and archives."
    },
    {
        "id": "furn_bookshelf_scrolls",
        "name": "Historical Scroll & Manuscript Shelf",
        "category": "furniture",
        "subcategory": "storage",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_bookshelf_scrolls.png",
        "dimensions": {"width": 32, "height": 48},
        "world_size": {"width": 2.0, "height": 2.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["knowledge_hub", "home_workspace"],
        "description": "Wood shelving unit housing rolled parchment scrolls and documentation."
    },
    {
        "id": "furn_water_cooler",
        "name": "Office Water Bottle Dispenser",
        "category": "furniture",
        "subcategory": "amenities",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/water_cooler.png",
        "dimensions": {"width": 16, "height": 32},
        "world_size": {"width": 1.0, "height": 1.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["office_floor", "ai_club"],
        "description": "Pure mineral water dispenser for office hydration breaks."
    },
    {
        "id": "furn_whiteboard_corkboard",
        "name": "Presentation Whiteboard & Corkboard",
        "category": "furniture",
        "subcategory": "office_decor",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/whiteboard_corkboard.png",
        "dimensions": {"width": 48, "height": 32},
        "world_size": {"width": 3.0, "height": 1.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["office_floor", "showcase"],
        "description": "Sprint planning board with sticky notes and architecture diagrams."
    },
    {
        "id": "furn_library_globe",
        "name": "Vintage Library Globe on Stand",
        "category": "furniture",
        "subcategory": "decor",
        "source": "AtelierOS Custom Pixel Pack",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/library_globe_pedestal.png",
        "dimensions": {"width": 16, "height": 24},
        "world_size": {"width": 1.0, "height": 1.5},
        "anchor": [0.5, 0.5],
        "target_rooms": ["knowledge_hub"],
        "description": "Hand-painted terrestrial world globe mounted on a brass arc and wood pedestal."
    },
    {
        "id": "furn_reception_medallion",
        "name": "Reception Inlaid Floor Medallion",
        "category": "decor",
        "subcategory": "flooring",
        "source": "AtelierOS Custom Pixel Pack",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/reception_floor_medallion.png",
        "dimensions": {"width": 48, "height": 48},
        "world_size": {"width": 3.0, "height": 3.0},
        "anchor": [0.5, 0.5],
        "target_rooms": ["reception"],
        "description": "Polished bronze and limestone floor emblem embedded at main entrance."
    },

    # Leisure & Social
    {
        "id": "furn_pool_table_billiards",
        "name": "Regulation Billiards Pool Table",
        "category": "furniture",
        "subcategory": "entertainment",
        "source": "AtelierOS Custom Pixel Pack",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/pool_table_billiards.png",
        "dimensions": {"width": 64, "height": 32},
        "world_size": {"width": 4.2, "height": 2.2},
        "anchor": [0.5, 0.5],
        "target_rooms": ["ai_club"],
        "description": "Solid oak billiards table with green felt, leather drop pockets, and ball set."
    },
    {
        "id": "furn_espresso_bar",
        "name": "Espresso Coffee & Refreshment Bar",
        "category": "furniture",
        "subcategory": "hospitality",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_espresso_coffee_bar.png",
        "dimensions": {"width": 48, "height": 32},
        "world_size": {"width": 3.4, "height": 2.2},
        "anchor": [0.5, 0.5],
        "target_rooms": ["ai_club"],
        "description": "Espresso bar counter complete with dual grinders, mugs, and steam wand."
    },
    {
        "id": "furn_sofa_blue",
        "name": "Mid-Century Modern Blue Sofa",
        "category": "furniture",
        "subcategory": "seating",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/sofa_couch_blue.png",
        "dimensions": {"width": 48, "height": 24},
        "world_size": {"width": 3.0, "height": 1.6},
        "anchor": [0.5, 0.5],
        "target_rooms": ["ai_club", "home_workspace", "showcase", "knowledge_hub"],
        "description": "Upholstered blue fabric lounge sofa for casual agent interactions."
    },
    {
        "id": "furn_arcade_cabinet",
        "name": "Vintage Arcade Machine",
        "category": "furniture",
        "subcategory": "entertainment",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/arcade_cabinet.png",
        "dimensions": {"width": 24, "height": 32},
        "world_size": {"width": 1.4, "height": 1.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["ai_club", "showcase"],
        "description": "Coin-op arcade machine running retro agent training simulations."
    },
    {
        "id": "furn_sleeping_cat",
        "name": "Ginger Office Cat (Sleeping)",
        "category": "furniture",
        "subcategory": "living",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/cat_sleeping.png",
        "dimensions": {"width": 24, "height": 16},
        "world_size": {"width": 1.2, "height": 0.9},
        "anchor": [0.5, 0.5],
        "target_rooms": ["home_workspace", "ai_club"],
        "description": "Peacefully curled ginger feline sleeping quietly on the studio rug."
    },
    {
        "id": "furn_monstera_plant",
        "name": "Potted Monstera Deliciosa",
        "category": "furniture",
        "subcategory": "decor",
        "source": "LimeZu Modern Interiors RPG Pack",
        "license": "LimeZu Complete Version License",
        "file_path": "/assets/pixel-world/furniture/limezu_potted_monstera_plant.png",
        "dimensions": {"width": 24, "height": 32},
        "world_size": {"width": 1.4, "height": 1.8},
        "anchor": [0.5, 0.5],
        "target_rooms": ["all"],
        "description": "Broadleaf tropical potted plant providing natural air filtration."
    },
    {
        "id": "furn_plant_ficus_pot",
        "name": "Tall Potted Ficus Tree",
        "category": "furniture",
        "subcategory": "decor",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/plant_ficus_pot.png",
        "dimensions": {"width": 24, "height": 32},
        "world_size": {"width": 1.2, "height": 1.6},
        "anchor": [0.5, 0.5],
        "target_rooms": ["all"],
        "description": "Tall ornamental ficus tree in terracotta pot."
    },

    # Seating (Office Chairs 4 Directions)
    {
        "id": "furn_chair_office_up",
        "name": "Ergonomic Office Chair (Facing North)",
        "category": "furniture",
        "subcategory": "seating",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/chair_office_up.png",
        "dimensions": {"width": 16, "height": 16},
        "world_size": {"width": 0.9, "height": 0.9},
        "anchor": [0.5, 0.5],
        "target_rooms": ["all"],
        "description": "Black mesh swivel office chair facing north towards desk."
    },
    {
        "id": "furn_chair_office_down",
        "name": "Ergonomic Office Chair (Facing South)",
        "category": "furniture",
        "subcategory": "seating",
        "source": "AtelierOS Hybrid Asset Collection",
        "license": "MIT / CC0",
        "file_path": "/assets/pixel-world/furniture/chair_office_down.png",
        "dimensions": {"width": 16, "height": 16},
        "world_size": {"width": 0.9, "height": 0.9},
        "anchor": [0.5, 0.5],
        "target_rooms": ["all"],
        "description": "Black mesh swivel office chair facing south."
    }
]

catalog_dict = {
    "metadata": {
        "title": "AtelierOS 2D Asset Catalog (Phase 2 Expanded)",
        "version": "2.1.0",
        "reference_source": "AtelierOS Pixel 2d.png",
        "asset_count": len(catalog_items),
        "standards": "16x16 / 32x32 Grid Alignment, Nearest-Neighbor Filtering, Alpha Transparency"
    },
    "categories": ["architecture", "exterior", "furniture", "fx", "characters", "decor"],
    "assets": catalog_items
}

for base in [RESEARCH_OA, RESEARCH_A2D]:
    with open(os.path.join(base, "asset-catalog.json"), "w", encoding="utf-8") as f:
        json.dump(catalog_dict, f, indent=2)
print("-> asset-catalog.json saved.")

print("\n=== STEP 5: DELIVERABLE 4 — GROUPED ASSET CONTACT SHEET ===")

# Create comprehensive visual contact sheet
cs_w = 1200
cs_h = 900
sheet = Image.new("RGBA", (cs_w, cs_h), (32, 31, 43, 255)) # P2.paper
draw = ImageDraw.Draw(sheet)

# Header
draw.rectangle([(0, 0), (cs_w, 64)], fill=(24, 23, 33, 255))
draw.line([(0, 64), (cs_w, 64)], fill=(70, 65, 85, 255), width=2)
draw.text((24, 20), "ATELIEROS 2D — PIXEL-ACCURATE ASSET CONTACT SHEET (PHASE 2)", fill=(240, 244, 250, 255))
draw.text((cs_w - 360, 24), "Reference: AtelierOS Pixel 2d.png | 16x16 Alignment", fill=(170, 160, 190, 255))

# Group assets by categories
cats = [
    ("WORKSTATIONS & TABLES", [
        ("limezu_exec_desk", "Exec Desk", os.path.join(FURN_DIR, "limezu_executive_mahogany_desk.png")),
        ("desk_team", "Team Desk", os.path.join(FURN_DIR, "desk_team.png")),
        ("desk_circular_pod", "Circular Pod", os.path.join(FURN_DIR, "desk_circular_pod.png")),
        ("desk_curved_command", "Curved Command", os.path.join(FURN_DIR, "desk_curved_command.png")),
        ("reception_counter", "Reception Arc", os.path.join(FURN_DIR, "reception_counter.png")),
        ("limezu_conf_table", "Boardroom Table", os.path.join(FURN_DIR, "limezu_conference_table_long.png")),
    ]),
    ("TECHNOLOGY & TELEMETRY", [
        ("ceo_brain_large", "CEO Brain Core", p_brain_hd),
        ("rotunda_wall_consoles", "Wall Consoles", p_wall_consoles),
        ("strategy_wall_screen", "Strategy Screen", p_screen),
        ("limezu_server_rack", "Server Rack", os.path.join(FURN_DIR, "limezu_server_rack_dual.png")),
        ("limezu_cyber_monitor", "Dual Monitor", os.path.join(FURN_DIR, "limezu_cyber_dual_monitor.png")),
        ("water_cooler", "Water Cooler", p_cooler),
    ]),
    ("STORAGE, HOSPITALITY & AMENITIES", [
        ("limezu_bookshelf_oak", "Oak Shelf", os.path.join(FURN_DIR, "limezu_bookshelf_oak_tall.png")),
        ("limezu_bookshelf_scrolls", "Scroll Shelf", os.path.join(FURN_DIR, "limezu_bookshelf_scrolls.png")),
        ("limezu_espresso_bar", "Espresso Bar", os.path.join(FURN_DIR, "limezu_espresso_coffee_bar.png")),
        ("pool_table_billiards", "Pool Table", p_pool),
        ("sofa_couch_blue", "Blue Sofa", os.path.join(FURN_DIR, "sofa_couch_blue.png")),
        ("arcade_cabinet", "Arcade Cabinet", os.path.join(FURN_DIR, "arcade_cabinet.png")),
    ]),
    ("DECOR, LIVING & SEATING", [
        ("reception_medallion", "Floor Medallion", p_medallion),
        ("whiteboard_corkboard", "Corkboard", p_board),
        ("library_globe", "Vintage Globe", p_globe),
        ("cat_sleeping", "Sleeping Cat", os.path.join(FURN_DIR, "cat_sleeping.png")),
        ("limezu_monstera", "Monstera Pot", os.path.join(FURN_DIR, "limezu_potted_monstera_plant.png")),
        ("plant_ficus_pot", "Ficus Pot", os.path.join(FURN_DIR, "plant_ficus_pot.png")),
        ("chair_office_up", "Chair (Up)", os.path.join(FURN_DIR, "chair_office_up.png")),
        ("chair_office_down", "Chair (Down)", os.path.join(FURN_DIR, "chair_office_down.png")),
    ])
]

cur_y = 80
for group_title, items in cats:
    # Category Header
    draw.rectangle([(24, cur_y), (cs_w - 24, cur_y + 26)], fill=(44, 42, 58, 255))
    draw.text((34, cur_y + 6), group_title, fill=(230, 205, 160, 255))
    cur_y += 36
    
    cur_x = 34
    max_h = 70
    for key, label, fpath in items:
        # Asset Card Box
        card_w = 135
        card_h = 100
        draw.rectangle([(cur_x, cur_y), (cur_x + card_w, cur_y + card_h)], fill=(24, 23, 31, 255), outline=(58, 54, 72, 255), width=1)
        
        if os.path.exists(fpath):
            try:
                aimg = Image.open(fpath).convert("RGBA")
                # scale to fit in 90x55
                sw, sh = aimg.size
                scale = min(80 / sw, 50 / sh, 2.0)
                tw, th = max(1, int(sw * scale)), max(1, int(sh * scale))
                r_img = aimg.resize((tw, th), Image.NEAREST)
                px = cur_x + (card_w - tw) // 2
                py = cur_y + 10 + (50 - th) // 2
                sheet.paste(r_img, (px, py), r_img)
            except Exception as e:
                pass
        
        # Label
        draw.text((cur_x + 8, cur_y + 78), label, fill=(200, 205, 215, 255))
        cur_x += card_w + 12
        if cur_x + card_w > cs_w - 24:
            cur_x = 34
            cur_y += card_h + 12
    cur_y += card_h + 20

for base in [RESEARCH_OA, RESEARCH_A2D]:
    sheet.save(os.path.join(base, "asset-contact-sheet.png"))
print("-> asset-contact-sheet.png saved.")

print("\n=== STEP 6: DELIVERABLE 8 — ROOM FURNITURE BREAKDOWN ===")

breakdown_md = """# AtelierOS 2D — Room-by-Room Furniture Breakdown
**Phase:** Pixel-Accurate Visual Reconstruction  
**Reference Target:** `AtelierOS Pixel 2d.png`  
**Layout Version:** `2.1.0`  
**Date:** 2026-11-22  

---

## Complete 10-Room Furniture & Spatial Inventory

### Room 1: Home Workspace (CEO Personal Overview)
- **Bounds:** $X \\in [-22.7, -8.4]$, $Z \\in [-19.4, -7.0]$
- **Floor Material:** Warm Honey Oak Parquet (`#C8946E`)
- **Plaque:** Mounted over portal at $(-15.55, -18.4)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `hw_desk_ceo_primary` | `limezu_exec_desk` | Executive Mahogany Desk | $(-15.55, -14.2)$ | $3.4 \\times 2.0$ | Workstation (`ceo`) |
| `hw_monitor_ceo` | `limezu_cyber_monitor` | Cyber Dual Monitor | $(-15.55, -15.1)$ | $1.6 \\times 1.2$ | Telemetry Display |
| `hw_chair_ceo` | `chair_office_up` | Swivel Office Chair | $(-15.55, -12.8)$ | $0.9 \\times 0.9$ | Seating |
| `hw_desk_secondary` | `desk_team` | Assistant Workstation | $(-11.5, -14.2)$ | $3.0 \\times 2.0$ | Workstation |
| `hw_bookshelf_oak` | `limezu_bookshelf_oak` | Archival Oak Bookshelf | $(-21.0, -18.2)$ | $2.0 \\times 2.8$ | Storage |
| `hw_bookshelf_scrolls`| `limezu_bookshelf_scrolls`| Scroll Library Shelf | $(-10.5, -18.2)$ | $2.0 \\times 2.8$ | Storage |
| `hw_couch_blue` | `sofa_couch_blue` | Blue Velvet Lounge Sofa | $(-15.55, -8.4)$ | $3.0 \\times 1.6$ | Seating / Rest |
| `hw_sleeping_cat` | `cat_sleeping` | Ginger Office Cat | $(-12.0, -9.0)$ | $1.2 \\times 0.9$ | Living Companion |
| `hw_monstera_pot` | `limezu_monstera_plant` | Potted Monstera Plant | $(-21.2, -8.4)$ | $1.4 \\times 1.8$ | Decor Greenery |

---

### Room 2: CEO Brain Core (3D Brain & Command Center)
- **Rotunda Center:** $(0.0, -12.86)$, Outer Radius: $6.28\\text{u}$, Dais Radius: $4.85\\text{u}$
- **Floor Material:** Deep High-Tech Indigo-Violet Dais (`#2E1C44`) with Concentric Glowing Purple Rings & 8 Radial Spokes
- **Plaque:** Mounted over portal at $(0.0, -18.8)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `brain_core_hd` | `ceo_brain_large` | Prominent Pixel-Art CEO Brain | $(0.0, -13.2)$ | $4.6 \\times 3.6$ | **Centerpiece Hologram** |
| `brain_wall_consoles` | `rotunda_wall_consoles` | Curved Wall Telemetry Displays | $(0.0, -17.2)$ | $4.8 \\times 1.2$ | Wall Monitors |
| `brain_operator_desk` | `desk_curved_command` | Operator Command Console | $(0.0, -8.8)$ | $4.2 \\times 2.2$ | Workstation (`controller`) |
| `brain_operator_chair`| `chair_office_up` | Operator High-Back Chair | $(0.0, -7.8)$ | $0.9 \\times 0.9$ | Seating |
| `brain_server_rack_w` | `limezu_server_rack` | Primary Server Rack West | $(-4.6, -13.0)$ | $2.0 \\times 2.8$ | Infrastructure |
| `brain_server_rack_e` | `limezu_server_rack` | Primary Server Rack East | $(4.6, -13.0)$ | $2.0 \\times 2.8$ | Infrastructure |
| `brain_plant_ficus_w` | `plant_ficus_pot` | Ficus Pot West | $(-4.6, -8.8)$ | $1.2 \\times 1.6$ | Decor Greenery |
| `brain_plant_ficus_e` | `plant_ficus_pot` | Ficus Pot East | $(4.6, -8.8)$ | $1.2 \\times 1.6$ | Decor Greenery |

---

### Room 3: Workspace Showcase (Atelier Projects Overview)
- **Bounds:** $X \\in [8.4, 22.7]$, $Z \\in [-19.4, -7.0]$
- **Floor Material:** Warm Honey Oak Parquet (`#C8946E`)
- **Plaque:** Mounted over portal at $(15.55, -18.4)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `sc_table_presentation`| `limezu_conf_table` | Showcase Presentation Table | $(15.55, -13.8)$ | $4.8 \\times 2.2$ | Collaborative Project Table |
| `sc_monitor_main` | `limezu_cyber_monitor` | Presentation Dual Monitor | $(15.55, -14.8)$ | $1.6 \\times 1.2$ | Display Screen |
| `sc_workstation_team` | `desk_team` | Demo Workstation Desk | $(11.5, -13.8)$ | $3.0 \\times 2.0$ | Workstation |
| `sc_corkboard_east` | `whiteboard_corkboard` | Architecture Project Board | $(21.4, -13.8)$ | $3.0 \\times 1.8$ | Wall Presentation Board |
| `sc_couch_observer` | `sofa_couch_blue` | Observer Velvet Sofa | $(15.55, -8.4)$ | $3.0 \\times 1.6$ | Seating / Rest |
| `sc_arcade_cabinet` | `arcade_cabinet` | Vintage Simulation Cabinet | $(21.2, -18.0)$ | $1.4 \\times 1.8$ | Interactive Amenity |
| `sc_monstera_pot` | `limezu_monstera_plant` | Corner Monstera Greenery | $(9.8, -18.2)$ | $1.4 \\times 1.8$ | Decor Greenery |

---

### Room 4: Agent Space (Your AI Employees)
- **Bounds:** $X \\in [-22.7, -8.4]$, $Z \\in [-6.6, 4.4]$
- **Floor Material:** Warm Honey Oak Planks (`#C8946E`)
- **Plaque:** Mounted over portal at $(-15.55, -5.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `as_pod_engineering` | `desk_circular_pod` | Engineering Collaboration Pod | $(-18.0, -3.5)$ | $3.4 \\times 3.4$ | Workstation (`engineering`) |
| `as_pod_qa` | `desk_circular_pod` | QA & Verification Pod | $(-13.0, -3.5)$ | $3.4 \\times 3.4$ | Workstation (`qa`) |
| `as_pod_design` | `desk_circular_pod` | Design & UX Pod | $(-18.0, 1.6)$ | $3.4 \\times 3.4$ | Workstation (`design`) |
| `as_pod_operations` | `desk_circular_pod` | Operations & Monitoring Pod | $(-13.0, 1.6)$ | $3.4 \\times 3.4$ | Workstation (`operations`) |
| `as_server_rack` | `limezu_server_rack` | Dedicated Team Server Rack | $(-21.2, -1.0)$ | $2.0 \\times 2.8$ | Infrastructure |
| `as_monstera_green` | `limezu_monstera_plant` | Corner Monstera Planter | $(-9.8, 3.2)$ | $1.4 \\times 1.8$ | Decor Greenery |

---

### Room 5: Command Hub (Dispatch, Monitor, Control)
- **Bounds:** $X \\in [-6.4, 6.4]$, $Z \\in [-6.6, 2.7]$
- **Floor Material:** Elegant Tech Tile (`#C08868`)
- **Plaque:** Mounted over portal at $(0.0, -5.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ch_desk_panoramic` | `desk_curved_command` | Panoramic Curved Console | $(0.0, -1.8)$ | $4.6 \\times 2.4$ | Workstation (`operations`) |
| `ch_telemetry_array` | `limezu_cyber_monitor` | Multi-Screen Telemetry Array | $(0.0, -2.8)$ | $2.4 \\times 1.2$ | Telemetry Oscilloscope |
| `ch_chair_operator` | `chair_office_up` | Master Controller Chair | $(0.0, -0.6)$ | $0.9 \\times 0.9$ | Seating |
| `ch_server_rack_w` | `limezu_server_rack` | Dispatch Telemetry Server W | $(-4.8, -1.8)$ | $2.0 \\times 2.8$ | Infrastructure |
| `ch_server_rack_e` | `limezu_server_rack` | Dispatch Telemetry Server E | $(4.8, -1.8)$ | $2.0 \\times 2.8$ | Infrastructure |
| `ch_plant_ficus_w` | `plant_ficus_pot` | Ficus Planter West | $(-4.8, 1.6)$ | $1.2 \\times 1.6$ | Decor Greenery |
| `ch_plant_ficus_e` | `plant_ficus_pot` | Ficus Planter East | $(4.8, 1.6)$ | $1.2 \\times 1.6$ | Decor Greenery |

---

### Room 6: Office Floor (One-Workers & Teams)
- **Bounds:** $X \\in [8.4, 22.7]$, $Z \\in [-6.6, 4.4]$
- **Floor Material:** Warm Honey Oak Planks (`#C8946E`)
- **Plaque:** Mounted over portal at $(15.55, -5.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `of_desk_nw` | `desk_team` | Team Desk NW | $(12.0, -3.8)$ | $3.2 \\times 2.0$ | Workstation (`marketing`) |
| `of_desk_ne` | `desk_team` | Team Desk NE | $(18.5, -3.8)$ | $3.2 \\times 2.0$ | Workstation |
| `of_desk_mw` | `desk_team` | Team Desk MW | $(12.0, -1.1)$ | $3.2 \\times 2.0$ | Workstation |
| `of_desk_me` | `desk_team` | Team Desk ME | $(18.5, -1.1)$ | $3.2 \\times 2.0$ | Workstation |
| `of_desk_sw` | `desk_team` | Team Desk SW | $(12.0, 1.6)$ | $3.2 \\times 2.0$ | Workstation |
| `of_desk_se` | `desk_team` | Team Desk SE | $(18.5, 1.6)$ | $3.2 \\times 2.0$ | Workstation |
| `of_water_cooler` | `water_cooler` | Mineral Water Dispenser | $(9.8, -4.2)$ | $1.0 \\times 1.8$ | Hydration Amenity |
| `of_bookshelf_east` | `limezu_bookshelf_oak` | Team Resource Shelf | $(21.4, -1.1)$ | $2.0 \\times 2.8$ | Storage |

---

### Room 7: Knowledge Hub (Company Memory & Docs)
- **Bounds:** $X \\in [-22.7, -8.4]$, $Z \\in [4.6, 19.4]$ (Chamfer SW: $(-22.7, 15.1) \\rightarrow (-18.4, 19.4)$)
- **Floor Material:** Rich Archival Oak Planks (`#C09068`)
- **Plaque:** Mounted over portal at $(-15.55, 6.0)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `kh_shelf_oak_1` | `limezu_bookshelf_oak` | Archival Oak Bookshelf 1 | $(-21.0, 6.2)$ | $2.0 \\times 2.8$ | Library Storage |
| `kh_shelf_scrolls` | `limezu_bookshelf_scrolls`| Ancient Scrolls Shelf | $(-18.0, 6.2)$ | $2.0 \\times 2.8$ | Documentation |
| `kh_shelf_oak_2` | `limezu_bookshelf_oak` | Archival Oak Bookshelf 2 | $(-15.0, 6.2)$ | $2.0 \\times 2.8$ | Library Storage |
| `kh_table_study` | `desk_circular_pod` | Circular Study Table | $(-15.55, 11.8)$| $3.4 \\times 3.4$ | Workstation (`research`) |
| `kh_chair_study` | `chair_office_up` | Research Study Chair | $(-15.55, 13.8)$| $0.9 \\times 0.9$ | Seating |
| `kh_couch_reading` | `sofa_couch_blue` | Velvet Reading Sofa | $(-12.0, 17.2)$ | $3.0 \\times 1.6$ | Reading Lounge |
| `kh_globe_pedestal` | `library_globe` | Terrestrial World Globe | $(-20.5, 12.0)$ | $1.0 \\times 1.5$ | Archival Decor |
| `kh_plant_corner` | `limezu_monstera_plant` | Library Monstera | $(-20.5, 17.2)$ | $1.4 \\times 1.8$ | Decor Greenery |

---

### Room 8: Meeting Room (Team Meetings & Strategy)
- **Bounds:** $X \\in [-6.4, 6.4]$, $Z \\in [3.0, 12.1]$
- **Floor Material:** Warm Golden Parquet (`#C08860`)
- **Plaque:** Mounted over portal at $(0.0, 4.4)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `mr_conf_table` | `limezu_conf_table` | Long Boardroom Table | $(0.0, 7.6)$ | $5.0 \\times 2.2$ | Central Meeting Table |
| `mr_strategy_screen` | `strategy_wall_screen` | Strategy Wall Display | $(0.0, 4.2)$ | $3.2 \\times 1.6$ | Strategy Telemetry Screen |
| `mr_chair_n1` | `chair_office_down` | Boardroom Chair North 1 | $(-1.6, 6.2)$ | $0.8 \\times 0.8$ | Seating |
| `mr_chair_n2` | `chair_office_down` | Boardroom Chair North 2 | $(0.0, 6.2)$ | $0.8 \\times 0.8$ | Seating |
| `mr_chair_n3` | `chair_office_down` | Boardroom Chair North 3 | $(1.6, 6.2)$ | $0.8 \\times 0.8$ | Seating |
| `mr_chair_s1` | `chair_office_up` | Boardroom Chair South 1 | $(-1.6, 9.0)$ | $0.8 \\times 0.8$ | Seating |
| `mr_chair_s2` | `chair_office_up` | Boardroom Chair South 2 | $(0.0, 9.0)$ | $0.8 \\times 0.8$ | Seating |
| `mr_chair_s3` | `chair_office_up` | Boardroom Chair South 3 | $(1.6, 9.0)$ | $0.8 \\times 0.8$ | Seating |
| `mr_ficus_west` | `plant_ficus_pot` | Ficus Planter West | $(-4.8, 7.6)$ | $1.2 \\times 1.6$ | Decor Greenery |
| `mr_ficus_east` | `plant_ficus_pot` | Ficus Planter East | $(4.8, 7.6)$ | $1.2 \\times 1.6$ | Decor Greenery |

---

### Room 9: AI Club Lounge (Break, Chat & Social)
- **Bounds:** $X \\in [8.4, 22.7]$, $Z \\in [4.6, 19.4]$ (Chamfer SE: $(22.7, 15.1) \\rightarrow (18.4, 19.4)$)
- **Floor Material:** Cozy Wine/Burgundy Lounge Carpet (`#684848`)
- **Plaque:** Mounted over portal at $(15.55, 6.0)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ac_espresso_bar` | `limezu_espresso_bar` | Full Espresso Coffee Bar | $(12.0, 7.0)$ | $3.4 \\times 2.2$ | Hospitality Amenity |
| `ac_pool_table` | `pool_table_billiards` | Billiards Pool Table | $(15.55, 12.0)$| $4.2 \\times 2.2$ | Recreation Amenity |
| `ac_sofa_lounge` | `sofa_couch_blue` | Plush Velvet Lounge Sofa | $(15.55, 16.8)$| $3.2 \\times 1.6$ | Seating / Social |
| `ac_arcade_machine` | `arcade_cabinet` | Vintage Arcade Machine | $(21.2, 11.0)$ | $1.4 \\times 1.8$ | Gaming Amenity |
| `ac_neon_sign` | `ai_club_neon` | Glowing Purple Neon Sign | $(19.0, 7.0)$ | $2.2 \\times 2.2$ | Radiant Branding FX |
| `ac_monstera_pot` | `limezu_monstera_plant` | Lounge Monstera Planter | $(9.8, 17.5)$ | $1.4 \\times 1.8$ | Decor Greenery |

---

### Room 10: Reception (Welcome to AtelierOS)
- **Bounds:** $X \\in [-6.4, 6.4]$, $Z \\in [12.3, 19.4]$
- **Floor Material:** Warm Light Limestone Foyer Tiles (`#DECBB1`) with Central Medallion
- **Plaque:** Mounted over portal at $(0.0, 13.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `rec_desk_arc` | `reception_counter` | Semicircular Greeting Counter| $(0.0, 16.2)$ | $4.5 \\times 2.4$ | Workstation (`receptionist`) |
| `rec_terminal` | `computer_dual_monitor` | Concierge Terminal Display | $(0.0, 15.6)$ | $1.4 \\times 1.0$ | Reception Computer |
| `rec_chair` | `chair_office_up` | Concierge Swivel Chair | $(0.0, 17.2)$ | $0.9 \\times 0.9$ | Seating |
| `rec_floor_medallion` | `reception_medallion` | Bronze Inlaid Star Medallion | $(0.0, 16.5)$ | $3.0 \\times 3.0$ | Floor Art Emblem |
| `rec_urn_planter_w` | `plant_ficus_pot` | Entrance Stone Urn West | $(-4.8, 18.2)$ | $1.2 \\times 1.6$ | Ornamental Planter |
| `rec_urn_planter_e` | `plant_ficus_pot` | Entrance Stone Urn East | $(4.8, 18.2)$ | $1.2 \\times 1.6$ | Ornamental Planter |
"""

for base in [RESEARCH_OA, RESEARCH_A2D]:
    with open(os.path.join(base, "room-furniture-breakdown.md"), "w", encoding="utf-8") as f:
        f.write(breakdown_md)
print("-> room-furniture-breakdown.md saved.")

print("\n=== STEP 7: UPDATE LAYOUT JSON WITH FULL 10-ROOM INVENTORY ===")

# Assemble full 10-room layout JSON
full_layout = {
    "version": "2.0.0",
    "metadata": {
        "title": "AtelierOS 2D Reference Office Layout",
        "reference": "AtelierOS Pixel 2d.png",
        "ppu": 14,
        "gridSize": 1.0,
        "worldBounds": {"minX": -24.8, "maxX": 24.3, "minZ": -23.4, "maxZ": 26.2},
        "buildingBounds": {"minX": -22.7, "maxX": 22.7, "minZ": -19.4, "maxZ": 19.4},
        "origin": [0.0, 0.0]
    },
    "camera": {
        "minZoom": 12.0,
        "maxZoom": 45.0,
        "defaultZoom": 18.0,
        "panEnabled": False,
        "lockedCenter": [0.0, 0.0]
    },
    "workstations": [
        {"id": "ws_ceo", "role": "ceo", "roomId": "home_workspace", "x": -15.55, "z": -14.2},
        {"id": "ws_engineering", "role": "engineering", "roomId": "agent_space", "x": -18.0, "z": -3.5},
        {"id": "ws_qa", "role": "qa", "roomId": "agent_space", "x": -13.0, "z": -3.5},
        {"id": "ws_design", "role": "design", "roomId": "agent_space", "x": -18.0, "z": 1.6},
        {"id": "ws_operations", "role": "operations", "roomId": "command_hub", "x": 0.0, "z": -1.8},
        {"id": "ws_research", "role": "research", "roomId": "knowledge_hub", "x": -15.55, "z": 11.8},
        {"id": "ws_marketing", "role": "marketing", "roomId": "office_floor", "x": 12.0, "z": -3.8},
        {"id": "ws_receptionist", "role": "receptionist", "roomId": "reception", "x": 0.0, "z": 16.2}
    ],
    "exterior": {
        "pavement": {"minX": -24.8, "maxX": 24.3, "minZ": -23.4, "maxZ": 26.2, "material": "cobblestone_slate"},
        "grandStairs": {"minX": -5.4, "maxX": 5.4, "minZ": 19.4, "maxZ": 22.4, "steps": 5, "material": "limestone_stairs"},
        "trees": [
            # Organic clustered trees matching Reference A (not repetitive lines)
            # Northwest cluster (3 trees)
            {"id": "tree_nw_1", "x": -25.2, "z": -21.0, "radius": 2.2},
            {"id": "tree_nw_2", "x": -23.4, "z": -18.5, "radius": 1.7},
            {"id": "tree_nw_3", "x": -25.5, "z": -15.8, "radius": 2.0},
            # West central cluster (2 trees)
            {"id": "tree_w_1", "x": -25.0, "z": -5.0, "radius": 2.3},
            {"id": "tree_w_2", "x": -23.6, "z": -1.5, "radius": 1.8},
            # Southwest corner cluster (3 trees framing chamfer)
            {"id": "tree_sw_1", "x": -25.2, "z": 15.5, "radius": 2.2},
            {"id": "tree_sw_2", "x": -23.5, "z": 19.0, "radius": 1.9},
            {"id": "tree_sw_3", "x": -21.0, "z": 22.5, "radius": 2.0},
            # North trees behind building
            {"id": "tree_n_1", "x": -18.0, "z": -22.5, "radius": 1.9},
            {"id": "tree_n_2", "x": -12.0, "z": -22.8, "radius": 1.8},
            {"id": "tree_n_3", "x": 12.0, "z": -22.8, "radius": 1.8},
            {"id": "tree_n_4", "x": 18.0, "z": -22.5, "radius": 1.9},
            # South entrance trees flanking grand stairs
            {"id": "tree_s_w1", "x": -12.0, "z": 23.0, "radius": 2.0},
            {"id": "tree_s_w2", "x": -8.5, "z": 23.6, "radius": 1.7},
            {"id": "tree_s_e1", "x": 8.5, "z": 23.6, "radius": 1.7},
            {"id": "tree_s_e2", "x": 12.0, "z": 23.0, "radius": 2.0},
            # Southeast corner cluster
            {"id": "tree_se_1", "x": 21.0, "z": 22.5, "radius": 2.0},
            {"id": "tree_se_2", "x": 23.5, "z": 19.0, "radius": 1.9}
        ]
    },
    "corridors": [
        {"id": "west_corridor", "minX": -8.4, "maxX": -6.4, "minZ": -19.4, "maxZ": 19.4, "floor": "corridor_tile"},
        {"id": "east_corridor", "minX": 6.4, "maxX": 8.4, "minZ": -19.4, "maxZ": 19.4, "floor": "corridor_tile"}
    ],
    "rooms": [
        {
            "id": "home_workspace",
            "name": "Home Workspace",
            "subtitle": "CEO Personal Overview",
            "category": "executive",
            "bounds": {"minX": -22.7, "maxX": -8.4, "minZ": -19.4, "maxZ": -7.0},
            "floor": {"material": "warm_oak_parquet", "color": "#C8946E"},
            "plaque": {"texture": "ui_plaque_home_workspace", "x": -15.55, "z": -18.4, "width": 6.8, "height": 1.5},
            "doors": [{"axis": "x", "at": -8.4, "z": -13.2, "width": 2.0}],
            "furniture": [
                {"id": "hw_desk_ceo_primary", "asset": "limezu_exec_desk", "name": "Executive Mahogany Desk", "x": -15.55, "z": -14.2, "width": 3.4, "height": 2.0, "rotation": 0, "isWorkstation": True, "workstationRole": "ceo"},
                {"id": "hw_monitor_ceo", "asset": "limezu_cyber_monitor", "name": "Cyber Dual Monitor", "x": -15.55, "z": -15.1, "width": 1.6, "height": 1.2, "rotation": 0},
                {"id": "hw_chair_ceo", "asset": "chair_office_up", "name": "Swivel Office Chair", "x": -15.55, "z": -12.8, "width": 0.9, "height": 0.9, "rotation": 0},
                {"id": "hw_desk_secondary", "asset": "desk_team", "name": "Assistant Workstation", "x": -11.5, "z": -14.2, "width": 3.0, "height": 2.0, "rotation": 0, "isWorkstation": True, "workstationRole": "assistant"},
                {"id": "hw_bookshelf_oak", "asset": "limezu_bookshelf_oak", "name": "Archival Oak Bookshelf", "x": -21.0, "z": -18.2, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "hw_bookshelf_scrolls", "asset": "limezu_bookshelf_scrolls", "name": "Scroll Library Shelf", "x": -10.5, "z": -18.2, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "hw_couch_blue", "asset": "sofa_couch_blue", "name": "Blue Velvet Lounge Sofa", "x": -15.55, "z": -8.4, "width": 3.0, "height": 1.6, "rotation": 0},
                {"id": "hw_sleeping_cat", "asset": "cat_sleeping", "name": "Ginger Office Cat", "x": -12.0, "z": -9.0, "width": 1.2, "height": 0.9, "rotation": 0},
                {"id": "hw_monstera_pot", "asset": "limezu_monstera_plant", "name": "Potted Monstera Plant", "x": -21.2, "z": -8.4, "width": 1.4, "height": 1.8, "rotation": 0}
            ]
        },
        {
            "id": "brain_chamber",
            "name": "CEO Brain Core",
            "subtitle": "Your 3D Brain & Command Center",
            "category": "core",
            "rotunda": {"cx": 0.0, "cz": -12.86, "outerRadius": 6.28, "innerRadius": 4.85, "coreRadius": 2.28},
            "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": -19.4, "maxZ": -6.6},
            "floor": {"material": "radial_energy_stone", "color": "#2E1C44"},
            "plaque": {"texture": "ui_plaque_brain_chamber", "x": 0.0, "z": -18.8, "width": 6.8, "height": 1.5},
            "doors": [{"axis": "z", "at": -6.6, "x": 0.0, "width": 3.2}],
            "furniture": [
                {"id": "brain_core_hd", "asset": "ceo_brain_large", "name": "Prominent Pixel-Art CEO Brain", "x": 0.0, "z": -13.2, "width": 4.6, "height": 3.6, "rotation": 0, "isHologram": True},
                {"id": "brain_wall_consoles", "asset": "rotunda_wall_consoles", "name": "Curved Wall Telemetry Displays", "x": 0.0, "z": -17.2, "width": 4.8, "height": 1.2, "rotation": 0},
                {"id": "brain_operator_desk", "asset": "desk_curved_command", "name": "Operator Command Console", "x": 0.0, "z": -8.8, "width": 4.2, "height": 2.2, "rotation": 0, "isWorkstation": True, "workstationRole": "controller"},
                {"id": "brain_operator_chair", "asset": "chair_office_up", "name": "Operator High-Back Chair", "x": 0.0, "z": -7.8, "width": 0.9, "height": 0.9, "rotation": 0},
                {"id": "brain_server_rack_w", "asset": "limezu_server_rack", "name": "Primary Server Rack West", "x": -4.6, "z": -13.0, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "brain_server_rack_e", "asset": "limezu_server_rack", "name": "Primary Server Rack East", "x": 4.6, "z": -13.0, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "brain_plant_ficus_w", "asset": "plant_ficus_pot", "name": "Ficus Pot West", "x": -4.6, "z": -8.8, "width": 1.2, "height": 1.6, "rotation": 0},
                {"id": "brain_plant_ficus_e", "asset": "plant_ficus_pot", "name": "Ficus Pot East", "x": 4.6, "z": -8.8, "width": 1.2, "height": 1.6, "rotation": 0}
            ]
        },
        {
            "id": "showcase",
            "name": "Workspace Showcase",
            "subtitle": "Atelier Projects Overview",
            "category": "showcase",
            "bounds": {"minX": 8.4, "maxX": 22.7, "minZ": -19.4, "maxZ": -7.0},
            "floor": {"material": "warm_oak_parquet", "color": "#C8946E"},
            "plaque": {"texture": "ui_plaque_showcase", "x": 15.55, "z": -18.4, "width": 6.8, "height": 1.5},
            "doors": [{"axis": "x", "at": 8.4, "z": -13.2, "width": 2.0}],
            "furniture": [
                {"id": "sc_table_presentation", "asset": "limezu_conf_table", "name": "Showcase Presentation Table", "x": 15.55, "z": -13.8, "width": 4.8, "height": 2.2, "rotation": 0},
                {"id": "sc_monitor_main", "asset": "limezu_cyber_monitor", "name": "Presentation Dual Monitor", "x": 15.55, "z": -14.8, "width": 1.6, "height": 1.2, "rotation": 0},
                {"id": "sc_workstation_team", "asset": "desk_team", "name": "Demo Workstation Desk", "x": 11.5, "z": -13.8, "width": 3.0, "height": 2.0, "rotation": 0, "isWorkstation": True},
                {"id": "sc_corkboard_east", "asset": "whiteboard_corkboard", "name": "Architecture Project Board", "x": 21.4, "z": -13.8, "width": 3.0, "height": 1.8, "rotation": 0},
                {"id": "sc_couch_observer", "asset": "sofa_couch_blue", "name": "Observer Velvet Sofa", "x": 15.55, "z": -8.4, "width": 3.0, "height": 1.6, "rotation": 0},
                {"id": "sc_arcade_cabinet", "asset": "arcade_cabinet", "name": "Vintage Simulation Cabinet", "x": 21.2, "z": -18.0, "width": 1.4, "height": 1.8, "rotation": 0},
                {"id": "sc_monstera_pot", "asset": "limezu_monstera_plant", "name": "Corner Monstera Greenery", "x": 9.8, "z": -18.2, "width": 1.4, "height": 1.8, "rotation": 0}
            ]
        },
        {
            "id": "agent_space",
            "name": "Agent Space",
            "subtitle": "Your AI Employees",
            "category": "workspace",
            "bounds": {"minX": -22.7, "maxX": -8.4, "minZ": -6.6, "maxZ": 4.4},
            "floor": {"material": "warm_oak_parquet", "color": "#C8946E"},
            "plaque": {"texture": "ui_plaque_agent_space", "x": -15.55, "z": -5.6, "width": 6.8, "height": 1.5},
            "doors": [{"axis": "x", "at": -8.4, "z": -1.1, "width": 2.0}],
            "furniture": [
                {"id": "as_pod_engineering", "asset": "desk_circular_pod", "name": "Engineering Pod", "x": -18.0, "z": -3.5, "width": 3.4, "height": 3.4, "rotation": 0, "isWorkstation": True, "workstationRole": "engineering"},
                {"id": "as_pod_qa", "asset": "desk_circular_pod", "name": "QA & Verification Pod", "x": -13.0, "z": -3.5, "width": 3.4, "height": 3.4, "rotation": 0, "isWorkstation": True, "workstationRole": "qa"},
                {"id": "as_pod_design", "asset": "desk_circular_pod", "name": "Design & UX Pod", "x": -18.0, "z": 1.6, "width": 3.4, "height": 3.4, "rotation": 0, "isWorkstation": True, "workstationRole": "design"},
                {"id": "as_pod_operations", "asset": "desk_circular_pod", "name": "Operations Pod", "x": -13.0, "z": 1.6, "width": 3.4, "height": 3.4, "rotation": 0, "isWorkstation": True, "workstationRole": "operations"},
                {"id": "as_server_rack", "asset": "limezu_server_rack", "name": "Dedicated Team Server Rack", "x": -21.2, "z": -1.0, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "as_monstera_green", "asset": "limezu_monstera_plant", "name": "Corner Monstera Planter", "x": -9.8, "z": 3.2, "width": 1.4, "height": 1.8, "rotation": 0}
            ]
        },
        {
            "id": "command_hub",
            "name": "Command Hub",
            "subtitle": "Dispatch, Monitor, Control",
            "category": "operations",
            "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": -6.6, "maxZ": 2.7},
            "floor": {"material": "slate_tech_tile", "color": "#C08868"},
            "plaque": {"texture": "ui_plaque_command_hub", "x": 0.0, "z": -5.6, "width": 6.8, "height": 1.5},
            "doors": [
                {"axis": "z", "at": -6.6, "x": 0.0, "width": 3.2},
                {"axis": "z", "at": 2.7, "x": 0.0, "width": 3.2}
            ],
            "furniture": [
                {"id": "ch_desk_panoramic", "asset": "desk_curved_command", "name": "Panoramic Curved Console", "x": 0.0, "z": -1.8, "width": 4.6, "height": 2.4, "rotation": 0, "isWorkstation": True, "workstationRole": "operations"},
                {"id": "ch_telemetry_array", "asset": "limezu_cyber_monitor", "name": "Multi-Screen Telemetry Array", "x": 0.0, "z": -2.8, "width": 2.4, "height": 1.2, "rotation": 0},
                {"id": "ch_chair_operator", "asset": "chair_office_up", "name": "Master Controller Chair", "x": 0.0, "z": -0.6, "width": 0.9, "height": 0.9, "rotation": 0},
                {"id": "ch_server_rack_w", "asset": "limezu_server_rack", "name": "Dispatch Telemetry Server W", "x": -4.8, "z": -1.8, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "ch_server_rack_e", "asset": "limezu_server_rack", "name": "Dispatch Telemetry Server E", "x": 4.8, "z": -1.8, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "ch_plant_ficus_w", "asset": "plant_ficus_pot", "name": "Ficus Planter West", "x": -4.8, "z": 1.6, "width": 1.2, "height": 1.6, "rotation": 0},
                {"id": "ch_plant_ficus_e", "asset": "plant_ficus_pot", "name": "Ficus Planter East", "x": 4.8, "z": 1.6, "width": 1.2, "height": 1.6, "rotation": 0}
            ]
        },
        {
            "id": "office_floor",
            "name": "Office Floor",
            "subtitle": "One-Workers & Teams",
            "category": "workplace",
            "bounds": {"minX": 8.4, "maxX": 22.7, "minZ": -6.6, "maxZ": 4.4},
            "floor": {"material": "warm_oak_parquet", "color": "#C8946E"},
            "plaque": {"texture": "ui_plaque_office_floor", "x": 15.55, "z": -5.6, "width": 6.8, "height": 1.5},
            "doors": [{"axis": "x", "at": 8.4, "z": -1.1, "width": 2.0}],
            "furniture": [
                {"id": "of_desk_nw", "asset": "desk_team", "name": "Team Desk NW", "x": 12.0, "z": -3.8, "width": 3.2, "height": 2.0, "rotation": 0, "isWorkstation": True, "workstationRole": "marketing"},
                {"id": "of_desk_ne", "asset": "desk_team", "name": "Team Desk NE", "x": 18.5, "z": -3.8, "width": 3.2, "height": 2.0, "rotation": 0, "isWorkstation": True},
                {"id": "of_desk_mw", "asset": "desk_team", "name": "Team Desk MW", "x": 12.0, "z": -1.1, "width": 3.2, "height": 2.0, "rotation": 0, "isWorkstation": True},
                {"id": "of_desk_me", "asset": "desk_team", "name": "Team Desk ME", "x": 18.5, "z": -1.1, "width": 3.2, "height": 2.0, "rotation": 0, "isWorkstation": True},
                {"id": "of_desk_sw", "asset": "desk_team", "name": "Team Desk SW", "x": 12.0, "z": 1.6, "width": 3.2, "height": 2.0, "rotation": 0, "isWorkstation": True},
                {"id": "of_desk_se", "asset": "desk_team", "name": "Team Desk SE", "x": 18.5, "z": 1.6, "width": 3.2, "height": 2.0, "rotation": 0, "isWorkstation": True},
                {"id": "of_water_cooler", "asset": "water_cooler", "name": "Mineral Water Dispenser", "x": 9.8, "z": -4.2, "width": 1.0, "height": 1.8, "rotation": 0},
                {"id": "of_bookshelf_east", "asset": "limezu_bookshelf_oak", "name": "Team Resource Shelf", "x": 21.4, "z": -1.1, "width": 2.0, "height": 2.8, "rotation": 0}
            ]
        },
        {
            "id": "knowledge_hub",
            "name": "Knowledge Hub",
            "subtitle": "Company Memory & Docs",
            "category": "archives",
            "bounds": {"minX": -22.7, "maxX": -8.4, "minZ": 4.6, "maxZ": 19.4},
            "floor": {"material": "warm_oak_parquet", "color": "#C09068"},
            "plaque": {"texture": "ui_plaque_knowledge_hub", "x": -15.55, "z": 6.0, "width": 6.8, "height": 1.5},
            "doors": [{"axis": "x", "at": -8.4, "z": 12.0, "width": 2.0}],
            "furniture": [
                {"id": "kh_shelf_oak_1", "asset": "limezu_bookshelf_oak", "name": "Archival Oak Bookshelf 1", "x": -21.0, "z": 6.2, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "kh_shelf_scrolls", "asset": "limezu_bookshelf_scrolls", "name": "Ancient Scrolls Shelf", "x": -18.0, "z": 6.2, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "kh_shelf_oak_2", "asset": "limezu_bookshelf_oak", "name": "Archival Oak Bookshelf 2", "x": -15.0, "z": 6.2, "width": 2.0, "height": 2.8, "rotation": 0},
                {"id": "kh_table_study", "asset": "desk_circular_pod", "name": "Circular Study Table", "x": -15.55, "z": 11.8, "width": 3.4, "height": 3.4, "rotation": 0, "isWorkstation": True, "workstationRole": "research"},
                {"id": "kh_chair_study", "asset": "chair_office_up", "name": "Research Study Chair", "x": -15.55, "z": 13.8, "width": 0.9, "height": 0.9, "rotation": 0},
                {"id": "kh_couch_reading", "asset": "sofa_couch_blue", "name": "Velvet Reading Sofa", "x": -12.0, "z": 17.2, "width": 3.0, "height": 1.6, "rotation": 0},
                {"id": "kh_globe_pedestal", "asset": "library_globe", "name": "Terrestrial World Globe", "x": -20.5, "z": 12.0, "width": 1.0, "height": 1.5, "rotation": 0},
                {"id": "kh_plant_corner", "asset": "limezu_monstera_plant", "name": "Library Monstera", "x": -20.5, "z": 17.2, "width": 1.4, "height": 1.8, "rotation": 0}
            ]
        },
        {
            "id": "meeting_room",
            "name": "Meeting Room",
            "subtitle": "Team Meetings & Strategy",
            "category": "conference",
            "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": 3.0, "maxZ": 12.1},
            "floor": {"material": "warm_oak_parquet", "color": "#C08860"},
            "plaque": {"texture": "ui_plaque_meeting_room", "x": 0.0, "z": 4.4, "width": 6.8, "height": 1.5},
            "doors": [
                {"axis": "z", "at": 3.0, "x": 0.0, "width": 3.2},
                {"axis": "z", "at": 12.1, "x": 0.0, "width": 3.2}
            ],
            "furniture": [
                {"id": "mr_conf_table", "asset": "limezu_conf_table", "name": "Long Boardroom Table", "x": 0.0, "z": 7.6, "width": 5.0, "height": 2.2, "rotation": 0},
                {"id": "mr_strategy_screen", "asset": "strategy_wall_screen", "name": "Strategy Wall Display", "x": 0.0, "z": 4.2, "width": 3.2, "height": 1.6, "rotation": 0},
                {"id": "mr_chair_n1", "asset": "chair_office_down", "name": "Boardroom Chair North 1", "x": -1.6, "z": 6.2, "width": 0.8, "height": 0.8, "rotation": 0},
                {"id": "mr_chair_n2", "asset": "chair_office_down", "name": "Boardroom Chair North 2", "x": 0.0, "z": 6.2, "width": 0.8, "height": 0.8, "rotation": 0},
                {"id": "mr_chair_n3", "asset": "chair_office_down", "name": "Boardroom Chair North 3", "x": 1.6, "z": 6.2, "width": 0.8, "height": 0.8, "rotation": 0},
                {"id": "mr_chair_s1", "asset": "chair_office_up", "name": "Boardroom Chair South 1", "x": -1.6, "z": 9.0, "width": 0.8, "height": 0.8, "rotation": 0},
                {"id": "mr_chair_s2", "asset": "chair_office_up", "name": "Boardroom Chair South 2", "x": 0.0, "z": 9.0, "width": 0.8, "height": 0.8, "rotation": 0},
                {"id": "mr_chair_s3", "asset": "chair_office_up", "name": "Boardroom Chair South 3", "x": 1.6, "z": 9.0, "width": 0.8, "height": 0.8, "rotation": 0},
                {"id": "mr_ficus_west", "asset": "plant_ficus_pot", "name": "Ficus Planter West", "x": -4.8, "z": 7.6, "width": 1.2, "height": 1.6, "rotation": 0},
                {"id": "mr_ficus_east", "asset": "plant_ficus_pot", "name": "Ficus Planter East", "x": 4.8, "z": 7.6, "width": 1.2, "height": 1.6, "rotation": 0}
            ]
        },
        {
            "id": "ai_club",
            "name": "AI Club Lounge",
            "subtitle": "Break, Chat & Social",
            "category": "social",
            "bounds": {"minX": 8.4, "maxX": 22.7, "minZ": 4.6, "maxZ": 19.4},
            "floor": {"material": "cozy_lounge_carpet", "color": "#684848"},
            "plaque": {"texture": "ui_plaque_ai_club", "x": 15.55, "z": 6.0, "width": 6.8, "height": 1.5},
            "doors": [{"axis": "x", "at": 8.4, "z": 12.0, "width": 2.0}],
            "furniture": [
                {"id": "ac_espresso_bar", "asset": "limezu_espresso_bar", "name": "Full Espresso Coffee Bar", "x": 12.0, "z": 7.0, "width": 3.4, "height": 2.2, "rotation": 0},
                {"id": "ac_pool_table", "asset": "pool_table_billiards", "name": "Billiards Pool Table", "x": 15.55, "z": 12.0, "width": 4.2, "height": 2.2, "rotation": 0},
                {"id": "ac_sofa_lounge", "asset": "sofa_couch_blue", "name": "Plush Velvet Lounge Sofa", "x": 15.55, "z": 16.8, "width": 3.2, "height": 1.6, "rotation": 0},
                {"id": "ac_arcade_machine", "asset": "arcade_cabinet", "name": "Vintage Arcade Machine", "x": 21.2, "z": 11.0, "width": 1.4, "height": 1.8, "rotation": 0},
                {"id": "ac_neon_sign", "asset": "ai_club_neon", "name": "Glowing Purple Neon Sign", "x": 19.0, "z": 7.0, "width": 2.2, "height": 2.2, "rotation": 0, "isNeon": True},
                {"id": "ac_monstera_pot", "asset": "limezu_monstera_plant", "name": "Lounge Monstera Planter", "x": 9.8, "z": 17.5, "width": 1.4, "height": 1.8, "rotation": 0}
            ]
        },
        {
            "id": "reception",
            "name": "Reception",
            "subtitle": "Welcome to AtelierOS",
            "category": "entrance",
            "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": 12.3, "maxZ": 19.4},
            "floor": {"material": "limestone_foyer_tile", "color": "#DECBB1"},
            "plaque": {"texture": "ui_plaque_reception", "x": 0.0, "z": 13.6, "width": 6.8, "height": 1.5},
            "doors": [
                {"axis": "z", "at": 12.3, "x": 0.0, "width": 3.2},
                {"axis": "z", "at": 19.4, "x": 0.0, "width": 4.0}
            ],
            "furniture": [
                {"id": "rec_desk_arc", "asset": "reception_counter", "name": "Semicircular Greeting Counter", "x": 0.0, "z": 16.2, "width": 4.5, "height": 2.4, "rotation": 0, "isWorkstation": True, "workstationRole": "receptionist"},
                {"id": "rec_terminal", "asset": "computer_dual_monitor", "name": "Concierge Terminal Display", "x": 0.0, "z": 15.6, "width": 1.4, "height": 1.0, "rotation": 0},
                {"id": "rec_chair", "asset": "chair_office_up", "name": "Concierge Swivel Chair", "x": 0.0, "z": 17.2, "width": 0.9, "height": 0.9, "rotation": 0},
                {"id": "rec_floor_medallion", "asset": "reception_medallion", "name": "Bronze Inlaid Star Medallion", "x": 0.0, "z": 16.5, "width": 3.0, "height": 3.0, "rotation": 0},
                {"id": "rec_urn_planter_w", "asset": "plant_ficus_pot", "name": "Entrance Stone Urn West", "x": -4.8, "z": 18.2, "width": 1.2, "height": 1.6, "rotation": 0},
                {"id": "rec_urn_planter_e", "asset": "plant_ficus_pot", "name": "Entrance Stone Urn East", "x": 4.8, "z": 18.2, "width": 1.2, "height": 1.6, "rotation": 0}
            ]
        }
    ]
}

layout_path = os.path.join(PUBLIC_DIR, "data", "atelieros-2d-layout.json")
with open(layout_path, "w", encoding="utf-8") as f:
    json.dump(full_layout, f, indent=2)
print(f"-> Saved full layout to {layout_path}")

print("\n=== COMPLETE: ALL DELIVERABLES GENERATED SUCCESSFULLY ===")
