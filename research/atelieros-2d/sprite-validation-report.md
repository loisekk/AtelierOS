# AtelierOS Sprite & Layout Validation Report

- **Total Catalog Assets:** 337
- **Placed Interior Items:** 226 across 10 rooms
- **Max Aspect Ratio Distortion:** `<= 1.15x` across all solid furniture, decor, workstations & seating
- **Sprite Anchor Origin:** `(anchorX=0.5, anchorY=0.85)` applied in `OfficeScene.addFurn` (rugs/floor_art `(0.5, 0.5)`)
- **Doorway & Wall Containment:** Verified 0 overlaps and 0 wall/doorway collisions

## Root Causes Resolved (Clipped Furniture Audit)
1. **Source Crop Fixes (`mine_munder_difflin_props.py`):** Fixed shifted 16px boundaries on `limezu_vending_cooler_a/b/c`, `limezu_tall_mirror_oak/slim`, `limezu_study_desk_dual/open`, `limezu_lamp_tall_shade`, `limezu_desk_bookshelf_double`, `limezu_bookshelf_*`, `prop_credenza_*`, `prop_shelf_steel_*`, `limezu_periodic_chart`, and `limezu_plant_palm_tall`.
2. **Aspect Distortion & Overlap Fixes (`build_p2_layout.py`):** Normalized 28 stretched props to `<= 1.15x` of native LimeZu aspect ratio and separated `as_server_ne` from `as_plant_ne`.
3. **Renderer Origin & Ground Depth Alignment (`OfficeScene.ts`):** Applied `.setOrigin(anchorX, anchorY)` using `visualZ = item.z + (anchorY - 0.5) * item.height` so world silhouettes match `groundContactDepth` seamlessly.