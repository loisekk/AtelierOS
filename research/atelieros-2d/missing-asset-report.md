# AtelierOS Phase D / Problem 02 — Missing-Asset & Defect Audit Report

**Baseline Commit:** `3bcd797` (`stage_d_p1_full_world.png`, `stage_d_p1_live_ui.png`)  
**Visual Authority:** `AtelierOS Pixel 2d-v1.png` (`1522x1033`) & `AtelierOS Pixel 2d.png` (architecture + room plaques)

---

## 1. Systemic Defects Found in Current Build (`3bcd797`)

1. **Misaligned / Clipped LimeZu Crops (`scripts/mine_munder_difflin_props.py`)**:
   - `limezu_potted_monstera_plant.png` & `prop_plant_monstera_large.png` cropped at `x=156, w=24` instead of `x=192, w=24` / `x=160, w=32` — **sliced plants vertically in half**.
   - `prop_plant_ficus_tall.png` cropped at `x=204, w=26` — **sliced tall palm/ficus in half**.
   - `prop_bookshelf_dark_tall.png` & `prop_bookshelf_scrolls.png` cropped at `x=176` & `x=208` instead of `16x16` grid `x=160, 192, 224` — **glued two half-bookshelves together with a center split seam**.
   - `prop_table_cafe_round.png` cropped at `x=108` — **left edge clipped**.
   - `prop_telephone_desk.png` (`y=316`) & `prop_wall_clock_analog.png` (`y=352`) — **vertically clipped**.
   - `prop_chair_swivel_east.png` & `prop_chair_swivel_west.png` — **east/west orientations swapped**.
   - Dozens of real LimeZu props in `office-tileset.png` and `interiors.png` (sofas, armchairs in 4 dirs, floor/desk lamps, 6 packed oak bookshelves, ornate rugs, credenzas, laptops, keyboards, binders, coffee cups, printers, painted frames, world map, globes, vending/coolers) were never mined.
2. **Placeholder "Rainbow Bar" & Flat Block Sprites (`scripts/generate_v1_sprites.py`)**:
   - `v1_vertical_arcade_wall` rendered a flat stack of colored squares used BOTH in AI Club and in Knowledge Hub (`kh_shelf_n2`), clashing completely with pixel-art books & arcade machines.
   - `v1_hw_media_wall`, `v1_showcase_blueprint_wall`, `v1_sofa_blue`, `v1_brain_north_arc`, `v1_command_curved_wall`, and `v1_reception_crescent` lack pixel detail, desk accessories, and proper furniture textures.
3. **Characters Too Small, Flat, and Non-Directional**:
   - `char_*/spritesheet.png` (32x32) renders blocky 14px stick-like sprites without true side profiles (`walk_left` / `walk_right` look identical to `walk_up`), missing `read`, `sit`, and `interact` animations.
   - `v1_worker_npc_a/b` (20x26) are flat static rectangles; live `marketing` agent overlaps static `of_npc_ne` at `(19.6, -5.05)`.
4. **Missing Pet Companion System**:
   - `hw_sleeping_cat` is a frozen furniture image; no animated Cat entity, no compatible top-down Dog companion, no state machine (`idle`, `walk`, `sit`, `sleep`, `sniff`, `play`, `follow`, `interact`).
5. **Room Nameplates Hidden & Clipped**:
   - `App.tsx` defaults `labelsVisible = false`, hiding `plaqueLayer` on startup (`stage_d_p1_live_ui.png` shows zero plaques).
   - `brain_chamber_plaque.png` clips `"Your 3D Brain & Command Cent"` on the right; `office_floor_plaque.png` reads `"One-Workers & Teams"` instead of `"Co-Workers & Teams"`.
6. **Outdoor Tree Monotony**:
   - All 54 exterior trees reuse only 3 identical canopy sprites (`tree_oak_lg/md/sm_canopy.png`).

---

## 2. Room-by-Room Missing Asset & Reconstruction Audit

| Room ID | Current Count | Key Missing / Broken Items vs `AtelierOS Pixel 2d-v1.png` | Problem 02 Target Upgrades |
| :--- | :---: | :--- | :--- |
| **01 `home_workspace`** | 20 | Flat north media cabinet, single-tone blue sofa, missing desk lamps/keyboards/mugs/documents/coffee table, frozen cat, clipped bookshelves. | Replace with LimeZu packed oak bookshelves (unclipped), detailed north cabinetry + framed displays/trophy, detailed CEO L-desk with dual monitors/keyboard/lamp/mug/documents, executive chair, assistant desk with computer/lamp, detailed blue cushioned lounge sofa + west armchair + rug, animated **Ginger Cat** companion! |
| **02 `brain_chamber`** | 16 | Low-contrast checkerboard brain, floating thin north arc strip, blocky side terminals, missing wall screens, missing chairs around peripheral consoles. | High-detail luminous cerebral Brain (`ceo_brain_large` + pulsing ring), curved rotunda wall monitor array nestled seamlessly along upper niche, curved mahogany/slate foreground operator cockpit with triple monitors & chair, 4 peripheral consoles + chairs + dual amber pylons + potted monsteras/ficus. |
| **03 `showcase`** | 27 | `sc_bookshelf_e` clips right exterior wall; flat blueprint wall rectangles; sparse table props; plain stools. | Fix wall clipping; multi-screen north presentation wall + cabinetry, east corkboard + framed charts + bookcases inside bounds, long showcase table with 4 laptops/monitors/mugs/documents + chairs/stools, south review desk + monitors + chairs, SE exhibit counter with lamp & trophy, corner plants. |
| **04 `agent_space`** | 17 | Flat round discs (`v1_agent_round_pod`), missing chairs around circular pods, blocky 20px robot dots, sparse desk props. | 4 detailed circular collaboration pods + holographic center pod, each with multi-chair seating (`north/south/east/west`), monitors, keyboards, shaded white AI bot agents + human agents, NE server rack + printer/desk, NW print/filing cabinet, west oak shelves, framed art, plants. |
| **05 `command_hub`** | 11 | Thin floating curved wall (`v1_command_curved_wall`), plain dispatch desk, sparse consoles. | Wide panoramic dual-tier curved command desk with 5 glowing telemetry screens, keyboards, speaker/comms racks, curved foreground dispatch table with dual monitors, lamps, 3 operator chairs, flanking server/telemetry stations, corner palms/ficus. |
| **06 `office_floor`** | 25 | 6 identical cloned desk sprites (`v1_office_workstation_oak`), minimal desk accessories, missing trash bin/cabinets/whiteboard. | 6 distinct workstation compositions (varied dual/single/laptop setups, lamps, mugs, keyboards, papers, telephones), 4-dir swivel chairs, sprint whiteboard + chart, east water cooler + trash bin + filing cabinet, varied coworker sprites + AI co-pilot (no duplicate overlap with live marketing agent). |
| **07 `knowledge_hub`** | 17 | `kh_shelf_n2` uses rainbow vertical bar; clipped bookshelves; sparse tables & chairs; missing books/scrolls/lamps. | Replace rainbow bar & clipped shelves with authentic LimeZu 32x48 packed oak/scroll bookshelves, brass globe on oak bookcase, world map + chart screen, round study table with open books & chairs, reading carrel, long east study counter with lamps, open books & 4 stools, plush mauve reading armchair, plants. |
| **08 `meeting_room`** | 17 | Tiny grey dots for south chairs; plain walnut table; sparse tabletop props. | Detailed walnut conference table with central speakerphone, 2 laptops, documents & coffee mugs; 8 full LimeZu swivel chairs in proper `up`/`down`/`left`/`right` orientations; crisp strategy widescreen + whiteboard; side server/telemetry racks; corner ficus plants. |
| **09 `ai_club`** | 19 | Two giant rainbow strips (`v1_vertical_arcade_wall`); sparse lounge seating; plain counter. | Authentic dark cozy club: **real pixel-art retro arcade cabinets**, regulation green-felt pool table with cue & racked balls, LimeZu espresso coffee bar + vending machine + water cooler + boardgame shelves, glowing purple `AI CLUB` neon disc, DJ/lounge bar with golden lamps, plush blue/burgundy sofas & armchairs, coffee table with snacks/drinks, plants. |
| **10 `reception`** | 8 | Plain thin white crescent, minimal side decor, missing reception lamps/accessories. | Richly shaded curved cream-and-mahogany crescent reception counter with front panel emblem, 4 monitors, desk lamp, telephone, guest book; detailed back-wall gallery art & boxwoods; stone urn planters; warm flanking floor lanterns; floor medallion. |
| **Outdoor Campus** | 54 trees | Repetitive single canopy sprite per tree size. | Mix of 8 pixel-converted green Fab oak variants + 2 shrubs (`trees_icons.zip`) + existing oak clusters in irregular overlapping groves + roaming/resting **Office Dog** companion in courtyard/reception! |
