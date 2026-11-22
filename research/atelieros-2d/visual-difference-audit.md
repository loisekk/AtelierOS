# AtelierOS 2D — Comprehensive Visual Difference Audit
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
