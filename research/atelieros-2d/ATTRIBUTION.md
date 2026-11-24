# AtelierOS 2D Asset Attribution & Licensing Documentation

**Version:** 3.1.0  
**Phase:** Problem 02/07 — Reference-Accurate Pixel-Art Flooring Reconstruction  
**Date:** 2026-11-24  

---

## 1. LimeZu Modern Interiors & Modern Office

A substantial portion of the office furniture, technology, and interior decor is mined from LimeZu's authentic pixel-art tilesets, specifically as bundled in the Munder Difflin open-source project.

- **Author / Artist:** LimeZu (https://limezu.itch.io)
- **Asset Collections:**
  - Modern Interiors
  - Modern Office
  - A5 Office Floors & Walls
- **License Terms:** Complete Version License (Personal and Commercial use permitted).
  - You can use these assets in any commercial or non-commercial project.
  - You can modify the assets to fit your needs.
  - Reselling or redistributing the raw assets standalone is prohibited.
- **Mined Prop Files (`public/assets/pixel-world/furniture/extracted/`):**
  - `prop_pc_monitor_lit.png`
  - `prop_pc_monitor_dark.png`
  - `prop_laptop_silver.png`
  - `prop_laptop_dark.png`
  - `prop_telephone_desk.png`
  - `prop_server_rack_small.png`
  - `prop_chair_swivel_north.png`
  - `prop_chair_swivel_south.png`
  - `prop_chair_swivel_west.png`
  - `prop_chair_swivel_east.png`
  - `prop_chair_guest_wood.png`
  - `prop_chair_lounge_blue.png`
  - `prop_filing_cabinet_tall.png`
  - `prop_filing_cabinet_low.png`
  - `prop_bookshelf_dark_tall.png`
  - `prop_bookshelf_scrolls.png`
  - `prop_cabinet_credenza.png`
  - `prop_water_cooler_dispenser.png`
  - `prop_coffee_maker_station.png`
  - `prop_whiteboard_sprint.png`
  - `prop_corkboard_pinned.png`
  - `prop_wall_clock_analog.png`
  - `prop_desk_lamp_green.png`
  - `prop_trash_bin_paper.png`
  - `prop_coffee_mug_tray.png`
  - `prop_plant_monstera_large.png`
  - `prop_plant_ficus_tall.png`
  - `prop_plant_desk_succulent.png`
  - `prop_plant_terracotta_fern.png`
  - `prop_desk_office_wood.png`
  - `prop_table_cafe_round.png`
  - `prop_table_conference_end.png`

---

## 2. Munder Difflin Open-Source Project

The pixel-art tile parsing logic, map schema, and sprite animation patterns reference the Munder Difflin project.

- **Repository:** https://github.com/mizchi/munder-difflin (or local fork in `research/munder-difflin`)
- **License:** MIT License
- **Copyright:** (c) 2024 mizchi

---

## 3. AtelierOS Custom Pixel-Art Assets

Specialized signature elements designed specifically for AtelierOS to faithfully match the master reference target `AtelierOS Pixel 2d.png`.

- **Copyright:** (c) 2026 AtelierOS Team
- **License:** Creative Commons Attribution 4.0 International (CC-BY-4.0)
- **Custom Assets:**
  - `ceo_brain_large.png` — Prominent 114×90 pixel-art brain with cyan electric sulci and radiant magenta coronal glow.
  - `rotunda_wall_consoles.png` — Curved wall telemetry array for the CEO Brain rotunda.
  - `limezu_conference_table_long.png` — 64×32 boardroom table with speakerphone hub.
  - `limezu_executive_mahogany_desk.png` — 48×32 executive mahogany desk with desk blotter.
  - `desk_circular_pod.png` — 48×48 round collaboration pod with 4 workstation positions.
  - `desk_curved_command.png` — 56×32 curved operator command console.
  - `reception_counter.png` — 64×32 semicircular concierge greeting counter.
  - `reception_floor_medallion.png` — 48×48 bronze inlaid star medallion.
  - `strategy_wall_screen.png` — 48×32 widescreen telemetry display.
  - `pool_table_billiards.png` — 64×32 regulation billiards table with pockets and balls.
  - `arcade_cabinet.png` — 16×32 retro arcade cabinet with neon marquee.
  - `ai_club_neon.png` — 32×32 glowing purple neon sign.
  - `library_globe_pedestal.png` — 16×24 brass terrestrial world globe.
  - `cat_sleeping.png` — 16×16 sleeping ginger office cat.
  - `floorTileLibrary.ts` (`floor_tileset_16x16`) — Reusable 16×16 pixel-art wood plank, horizontal corridor plank, ashlar stone paver, woven mat, walnut parquet, and specialized Brain Core dais / Reception Atelier `'A'` chevron emblem tiles.
  - `floorMaterials.ts` & `paintFloorLayers.ts` — Canonical 10-room floor material registry and 5-layer nearest-neighbor floor composition pipeline.
