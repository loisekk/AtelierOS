# AtelierOS 2D — Room-by-Room Furniture Breakdown
**Phase:** Pixel-Accurate Visual Reconstruction  
**Reference Target:** `AtelierOS Pixel 2d.png`  
**Layout Version:** `2.1.0`  
**Date:** 2026-11-22  

---

## Complete 10-Room Furniture & Spatial Inventory

### Room 1: Home Workspace (CEO Personal Overview)
- **Bounds:** $X \in [-22.7, -8.4]$, $Z \in [-19.4, -7.0]$
- **Floor Material:** Warm Honey Oak Parquet (`#C8946E`)
- **Plaque:** Mounted over portal at $(-15.55, -18.4)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `hw_desk_ceo_primary` | `limezu_exec_desk` | Executive Mahogany Desk | $(-15.55, -14.2)$ | $3.4 \times 2.0$ | Workstation (`ceo`) |
| `hw_monitor_ceo` | `limezu_cyber_monitor` | Cyber Dual Monitor | $(-15.55, -15.1)$ | $1.6 \times 1.2$ | Telemetry Display |
| `hw_chair_ceo` | `chair_office_up` | Swivel Office Chair | $(-15.55, -12.8)$ | $0.9 \times 0.9$ | Seating |
| `hw_desk_secondary` | `desk_team` | Assistant Workstation | $(-11.5, -14.2)$ | $3.0 \times 2.0$ | Workstation |
| `hw_bookshelf_oak` | `limezu_bookshelf_oak` | Archival Oak Bookshelf | $(-21.0, -18.2)$ | $2.0 \times 2.8$ | Storage |
| `hw_bookshelf_scrolls`| `limezu_bookshelf_scrolls`| Scroll Library Shelf | $(-10.5, -18.2)$ | $2.0 \times 2.8$ | Storage |
| `hw_couch_blue` | `sofa_couch_blue` | Blue Velvet Lounge Sofa | $(-15.55, -8.4)$ | $3.0 \times 1.6$ | Seating / Rest |
| `hw_sleeping_cat` | `cat_sleeping` | Ginger Office Cat | $(-12.0, -9.0)$ | $1.2 \times 0.9$ | Living Companion |
| `hw_monstera_pot` | `limezu_monstera_plant` | Potted Monstera Plant | $(-21.2, -8.4)$ | $1.4 \times 1.8$ | Decor Greenery |

---

### Room 2: CEO Brain Core (3D Brain & Command Center)
- **Rotunda Center:** $(0.0, -12.86)$, Outer Radius: $6.28\text{u}$, Dais Radius: $4.85\text{u}$
- **Floor Material:** Deep High-Tech Indigo-Violet Dais (`#2E1C44`) with Concentric Glowing Purple Rings & 8 Radial Spokes
- **Plaque:** Mounted over portal at $(0.0, -18.8)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `brain_core_hd` | `ceo_brain_large` | Prominent Pixel-Art CEO Brain | $(0.0, -13.2)$ | $4.6 \times 3.6$ | **Centerpiece Hologram** |
| `brain_wall_consoles` | `rotunda_wall_consoles` | Curved Wall Telemetry Displays | $(0.0, -17.2)$ | $4.8 \times 1.2$ | Wall Monitors |
| `brain_operator_desk` | `desk_curved_command` | Operator Command Console | $(0.0, -8.8)$ | $4.2 \times 2.2$ | Workstation (`controller`) |
| `brain_operator_chair`| `chair_office_up` | Operator High-Back Chair | $(0.0, -7.8)$ | $0.9 \times 0.9$ | Seating |
| `brain_server_rack_w` | `limezu_server_rack` | Primary Server Rack West | $(-4.6, -13.0)$ | $2.0 \times 2.8$ | Infrastructure |
| `brain_server_rack_e` | `limezu_server_rack` | Primary Server Rack East | $(4.6, -13.0)$ | $2.0 \times 2.8$ | Infrastructure |
| `brain_plant_ficus_w` | `plant_ficus_pot` | Ficus Pot West | $(-4.6, -8.8)$ | $1.2 \times 1.6$ | Decor Greenery |
| `brain_plant_ficus_e` | `plant_ficus_pot` | Ficus Pot East | $(4.6, -8.8)$ | $1.2 \times 1.6$ | Decor Greenery |

---

### Room 3: Workspace Showcase (Atelier Projects Overview)
- **Bounds:** $X \in [8.4, 22.7]$, $Z \in [-19.4, -7.0]$
- **Floor Material:** Warm Honey Oak Parquet (`#C8946E`)
- **Plaque:** Mounted over portal at $(15.55, -18.4)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `sc_table_presentation`| `limezu_conf_table` | Showcase Presentation Table | $(15.55, -13.8)$ | $4.8 \times 2.2$ | Collaborative Project Table |
| `sc_monitor_main` | `limezu_cyber_monitor` | Presentation Dual Monitor | $(15.55, -14.8)$ | $1.6 \times 1.2$ | Display Screen |
| `sc_workstation_team` | `desk_team` | Demo Workstation Desk | $(11.5, -13.8)$ | $3.0 \times 2.0$ | Workstation |
| `sc_corkboard_east` | `whiteboard_corkboard` | Architecture Project Board | $(21.4, -13.8)$ | $3.0 \times 1.8$ | Wall Presentation Board |
| `sc_couch_observer` | `sofa_couch_blue` | Observer Velvet Sofa | $(15.55, -8.4)$ | $3.0 \times 1.6$ | Seating / Rest |
| `sc_arcade_cabinet` | `arcade_cabinet` | Vintage Simulation Cabinet | $(21.2, -18.0)$ | $1.4 \times 1.8$ | Interactive Amenity |
| `sc_monstera_pot` | `limezu_monstera_plant` | Corner Monstera Greenery | $(9.8, -18.2)$ | $1.4 \times 1.8$ | Decor Greenery |

---

### Room 4: Agent Space (Your AI Employees)
- **Bounds:** $X \in [-22.7, -8.4]$, $Z \in [-6.6, 4.4]$
- **Floor Material:** Warm Honey Oak Planks (`#C8946E`)
- **Plaque:** Mounted over portal at $(-15.55, -5.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `as_pod_engineering` | `desk_circular_pod` | Engineering Collaboration Pod | $(-18.0, -3.5)$ | $3.4 \times 3.4$ | Workstation (`engineering`) |
| `as_pod_qa` | `desk_circular_pod` | QA & Verification Pod | $(-13.0, -3.5)$ | $3.4 \times 3.4$ | Workstation (`qa`) |
| `as_pod_design` | `desk_circular_pod` | Design & UX Pod | $(-18.0, 1.6)$ | $3.4 \times 3.4$ | Workstation (`design`) |
| `as_pod_operations` | `desk_circular_pod` | Operations & Monitoring Pod | $(-13.0, 1.6)$ | $3.4 \times 3.4$ | Workstation (`operations`) |
| `as_server_rack` | `limezu_server_rack` | Dedicated Team Server Rack | $(-21.2, -1.0)$ | $2.0 \times 2.8$ | Infrastructure |
| `as_monstera_green` | `limezu_monstera_plant` | Corner Monstera Planter | $(-9.8, 3.2)$ | $1.4 \times 1.8$ | Decor Greenery |

---

### Room 5: Command Hub (Dispatch, Monitor, Control)
- **Bounds:** $X \in [-6.4, 6.4]$, $Z \in [-6.6, 2.7]$
- **Floor Material:** Elegant Tech Tile (`#C08868`)
- **Plaque:** Mounted over portal at $(0.0, -5.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ch_desk_panoramic` | `desk_curved_command` | Panoramic Curved Console | $(0.0, -1.8)$ | $4.6 \times 2.4$ | Workstation (`operations`) |
| `ch_telemetry_array` | `limezu_cyber_monitor` | Multi-Screen Telemetry Array | $(0.0, -2.8)$ | $2.4 \times 1.2$ | Telemetry Oscilloscope |
| `ch_chair_operator` | `chair_office_up` | Master Controller Chair | $(0.0, -0.6)$ | $0.9 \times 0.9$ | Seating |
| `ch_server_rack_w` | `limezu_server_rack` | Dispatch Telemetry Server W | $(-4.8, -1.8)$ | $2.0 \times 2.8$ | Infrastructure |
| `ch_server_rack_e` | `limezu_server_rack` | Dispatch Telemetry Server E | $(4.8, -1.8)$ | $2.0 \times 2.8$ | Infrastructure |
| `ch_plant_ficus_w` | `plant_ficus_pot` | Ficus Planter West | $(-4.8, 1.6)$ | $1.2 \times 1.6$ | Decor Greenery |
| `ch_plant_ficus_e` | `plant_ficus_pot` | Ficus Planter East | $(4.8, 1.6)$ | $1.2 \times 1.6$ | Decor Greenery |

---

### Room 6: Office Floor (One-Workers & Teams)
- **Bounds:** $X \in [8.4, 22.7]$, $Z \in [-6.6, 4.4]$
- **Floor Material:** Warm Honey Oak Planks (`#C8946E`)
- **Plaque:** Mounted over portal at $(15.55, -5.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `of_desk_nw` | `desk_team` | Team Desk NW | $(12.0, -3.8)$ | $3.2 \times 2.0$ | Workstation (`marketing`) |
| `of_desk_ne` | `desk_team` | Team Desk NE | $(18.5, -3.8)$ | $3.2 \times 2.0$ | Workstation |
| `of_desk_mw` | `desk_team` | Team Desk MW | $(12.0, -1.1)$ | $3.2 \times 2.0$ | Workstation |
| `of_desk_me` | `desk_team` | Team Desk ME | $(18.5, -1.1)$ | $3.2 \times 2.0$ | Workstation |
| `of_desk_sw` | `desk_team` | Team Desk SW | $(12.0, 1.6)$ | $3.2 \times 2.0$ | Workstation |
| `of_desk_se` | `desk_team` | Team Desk SE | $(18.5, 1.6)$ | $3.2 \times 2.0$ | Workstation |
| `of_water_cooler` | `water_cooler` | Mineral Water Dispenser | $(9.8, -4.2)$ | $1.0 \times 1.8$ | Hydration Amenity |
| `of_bookshelf_east` | `limezu_bookshelf_oak` | Team Resource Shelf | $(21.4, -1.1)$ | $2.0 \times 2.8$ | Storage |

---

### Room 7: Knowledge Hub (Company Memory & Docs)
- **Bounds:** $X \in [-22.7, -8.4]$, $Z \in [4.6, 19.4]$ (Chamfer SW: $(-22.7, 15.1) \rightarrow (-18.4, 19.4)$)
- **Floor Material:** Rich Archival Oak Planks (`#C09068`)
- **Plaque:** Mounted over portal at $(-15.55, 6.0)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `kh_shelf_oak_1` | `limezu_bookshelf_oak` | Archival Oak Bookshelf 1 | $(-21.0, 6.2)$ | $2.0 \times 2.8$ | Library Storage |
| `kh_shelf_scrolls` | `limezu_bookshelf_scrolls`| Ancient Scrolls Shelf | $(-18.0, 6.2)$ | $2.0 \times 2.8$ | Documentation |
| `kh_shelf_oak_2` | `limezu_bookshelf_oak` | Archival Oak Bookshelf 2 | $(-15.0, 6.2)$ | $2.0 \times 2.8$ | Library Storage |
| `kh_table_study` | `desk_circular_pod` | Circular Study Table | $(-15.55, 11.8)$| $3.4 \times 3.4$ | Workstation (`research`) |
| `kh_chair_study` | `chair_office_up` | Research Study Chair | $(-15.55, 13.8)$| $0.9 \times 0.9$ | Seating |
| `kh_couch_reading` | `sofa_couch_blue` | Velvet Reading Sofa | $(-12.0, 17.2)$ | $3.0 \times 1.6$ | Reading Lounge |
| `kh_globe_pedestal` | `library_globe` | Terrestrial World Globe | $(-20.5, 12.0)$ | $1.0 \times 1.5$ | Archival Decor |
| `kh_plant_corner` | `limezu_monstera_plant` | Library Monstera | $(-20.5, 17.2)$ | $1.4 \times 1.8$ | Decor Greenery |

---

### Room 8: Meeting Room (Team Meetings & Strategy)
- **Bounds:** $X \in [-6.4, 6.4]$, $Z \in [3.0, 12.1]$
- **Floor Material:** Warm Golden Parquet (`#C08860`)
- **Plaque:** Mounted over portal at $(0.0, 4.4)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `mr_conf_table` | `limezu_conf_table` | Long Boardroom Table | $(0.0, 7.6)$ | $5.0 \times 2.2$ | Central Meeting Table |
| `mr_strategy_screen` | `strategy_wall_screen` | Strategy Wall Display | $(0.0, 4.2)$ | $3.2 \times 1.6$ | Strategy Telemetry Screen |
| `mr_chair_n1` | `chair_office_down` | Boardroom Chair North 1 | $(-1.6, 6.2)$ | $0.8 \times 0.8$ | Seating |
| `mr_chair_n2` | `chair_office_down` | Boardroom Chair North 2 | $(0.0, 6.2)$ | $0.8 \times 0.8$ | Seating |
| `mr_chair_n3` | `chair_office_down` | Boardroom Chair North 3 | $(1.6, 6.2)$ | $0.8 \times 0.8$ | Seating |
| `mr_chair_s1` | `chair_office_up` | Boardroom Chair South 1 | $(-1.6, 9.0)$ | $0.8 \times 0.8$ | Seating |
| `mr_chair_s2` | `chair_office_up` | Boardroom Chair South 2 | $(0.0, 9.0)$ | $0.8 \times 0.8$ | Seating |
| `mr_chair_s3` | `chair_office_up` | Boardroom Chair South 3 | $(1.6, 9.0)$ | $0.8 \times 0.8$ | Seating |
| `mr_ficus_west` | `plant_ficus_pot` | Ficus Planter West | $(-4.8, 7.6)$ | $1.2 \times 1.6$ | Decor Greenery |
| `mr_ficus_east` | `plant_ficus_pot` | Ficus Planter East | $(4.8, 7.6)$ | $1.2 \times 1.6$ | Decor Greenery |

---

### Room 9: AI Club Lounge (Break, Chat & Social)
- **Bounds:** $X \in [8.4, 22.7]$, $Z \in [4.6, 19.4]$ (Chamfer SE: $(22.7, 15.1) \rightarrow (18.4, 19.4)$)
- **Floor Material:** Cozy Wine/Burgundy Lounge Carpet (`#684848`)
- **Plaque:** Mounted over portal at $(15.55, 6.0)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ac_espresso_bar` | `limezu_espresso_bar` | Full Espresso Coffee Bar | $(12.0, 7.0)$ | $3.4 \times 2.2$ | Hospitality Amenity |
| `ac_pool_table` | `pool_table_billiards` | Billiards Pool Table | $(15.55, 12.0)$| $4.2 \times 2.2$ | Recreation Amenity |
| `ac_sofa_lounge` | `sofa_couch_blue` | Plush Velvet Lounge Sofa | $(15.55, 16.8)$| $3.2 \times 1.6$ | Seating / Social |
| `ac_arcade_machine` | `arcade_cabinet` | Vintage Arcade Machine | $(21.2, 11.0)$ | $1.4 \times 1.8$ | Gaming Amenity |
| `ac_neon_sign` | `ai_club_neon` | Glowing Purple Neon Sign | $(19.0, 7.0)$ | $2.2 \times 2.2$ | Radiant Branding FX |
| `ac_monstera_pot` | `limezu_monstera_plant` | Lounge Monstera Planter | $(9.8, 17.5)$ | $1.4 \times 1.8$ | Decor Greenery |

---

### Room 10: Reception (Welcome to AtelierOS)
- **Bounds:** $X \in [-6.4, 6.4]$, $Z \in [12.3, 19.4]$
- **Floor Material:** Warm Light Limestone Foyer Tiles (`#DECBB1`) with Central Medallion
- **Plaque:** Mounted over portal at $(0.0, 13.6)$

| Item ID | Asset Type | Name | World Pos $(X, Z)$ | Size $(W \times H)$ | Role / Interaction |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `rec_desk_arc` | `reception_counter` | Semicircular Greeting Counter| $(0.0, 16.2)$ | $4.5 \times 2.4$ | Workstation (`receptionist`) |
| `rec_terminal` | `computer_dual_monitor` | Concierge Terminal Display | $(0.0, 15.6)$ | $1.4 \times 1.0$ | Reception Computer |
| `rec_chair` | `chair_office_up` | Concierge Swivel Chair | $(0.0, 17.2)$ | $0.9 \times 0.9$ | Seating |
| `rec_floor_medallion` | `reception_medallion` | Bronze Inlaid Star Medallion | $(0.0, 16.5)$ | $3.0 \times 3.0$ | Floor Art Emblem |
| `rec_urn_planter_w` | `plant_ficus_pot` | Entrance Stone Urn West | $(-4.8, 18.2)$ | $1.2 \times 1.6$ | Ornamental Planter |
| `rec_urn_planter_e` | `plant_ficus_pot` | Entrance Stone Urn East | $(4.8, 18.2)$ | $1.2 \times 1.6$ | Ornamental Planter |
