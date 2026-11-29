"""
Builds the complete object inventory from reference scan across all 10 rooms.
Outputs:
  - research/atelieros-2d/reference-object-inventory.json
  - research/atelieros-2d/room-object-inventory.md
  - research/atelieros-2d/object-asset-mapping.json
"""
import os
import json

OUT_INV_JSON = r"c:\Users\yashb\Desktop\open-agents\research\atelieros-2d\reference-object-inventory.json"
OUT_INV_MD = r"c:\Users\yashb\Desktop\open-agents\research\atelieros-2d\room-object-inventory.md"
OUT_MAP_JSON = r"c:\Users\yashb\Desktop\open-agents\research\atelieros-2d\object-asset-mapping.json"

# Room definitions
ROOMS = {
    "home_workspace": {
        "title": "Home Workspace (CEO Personal Overview)",
        "bounds": {"x1": -22.7, "z1": -19.4, "x2": -8.4, "z2": -7.0},
        "floor": "#C8946E",
        "objects": [
            ("hw_desk_ceo", "limezu_executive_mahogany_desk", "Executive Mahogany Desk", "furniture", -15.55, -14.2, 3.4, 2.0, 0, 3, "workstation:ceo"),
            ("hw_monitor_ceo", "prop_pc_monitor_lit", "Cyber Dual Monitor", "technology", -15.55, -15.1, 1.6, 1.2, 0, 4, "telemetry"),
            ("hw_chair_ceo", "prop_chair_swivel_north", "Swivel Chair Facing North", "seating", -15.55, -12.8, 0.9, 0.9, 0, 4, "seating"),
            ("hw_lamp_ceo", "prop_desk_lamp_green", "Banker's Green Desk Lamp", "lighting", -17.0, -14.6, 0.8, 0.8, 0, 4, "decor"),
            ("hw_desk_asst", "desk_team", "Assistant Workstation Desk", "furniture", -11.5, -14.2, 3.0, 2.0, 0, 3, "workstation"),
            ("hw_monitor_asst", "prop_pc_monitor_lit", "Assistant Monitor Display", "technology", -11.5, -15.1, 1.4, 1.0, 0, 4, "telemetry"),
            ("hw_chair_asst", "prop_chair_swivel_north", "Assistant Swivel Chair", "seating", -11.5, -12.8, 0.9, 0.9, 0, 4, "seating"),
            ("hw_bookshelf_oak", "prop_bookshelf_dark_tall", "Archival Oak Bookshelf", "storage", -21.0, -18.0, 2.0, 2.8, 0, 2, "storage"),
            ("hw_bookshelf_scrolls", "prop_bookshelf_scrolls", "Scroll Library Shelf", "storage", -10.5, -18.0, 2.0, 2.8, 0, 2, "storage"),
            ("hw_filing_cabinet", "prop_filing_cabinet_tall", "Tall Metal Filing Cabinet", "storage", -21.2, -13.5, 1.2, 2.0, 0, 2, "storage"),
            ("hw_couch_blue", "sofa_couch_blue", "Blue Velvet Lounge Sofa", "seating", -15.55, -8.4, 3.0, 1.6, 0, 2, "rest"),
            ("hw_table_coffee", "prop_table_cafe_round", "Lounge Coffee Table", "furniture", -15.55, -9.6, 2.0, 1.2, 0, 2, "rest"),
            ("hw_sleeping_cat", "cat_sleeping", "Office Ginger Cat Sleeping", "decor", -12.0, -9.0, 1.2, 0.9, 0, 3, "companion"),
            ("hw_plant_monstera", "prop_plant_monstera_large", "Potted Monstera Planter", "plants", -21.2, -8.4, 1.4, 1.8, 0, 3, "decor"),
            ("hw_plant_fern", "prop_plant_terracotta_fern", "Terracotta Fern Pot", "plants", -21.2, -18.0, 1.2, 1.4, 0, 3, "decor"),
        ]
    },
    "brain_chamber": {
        "title": "CEO Brain Core (3D Brain & Command Center)",
        "bounds": {"x1": -6.4, "z1": -19.4, "x2": 6.4, "z2": -7.0},
        "floor": "#2E1C44",
        "objects": [
            ("brain_core_hd", "ceo_brain_large", "Prominent Pixel-Art CEO Brain", "centerpiece", 0.0, -13.2, 4.6, 3.6, 0, 5, "centerpiece"),
            ("brain_wall_consoles", "rotunda_wall_consoles", "Curved Wall Telemetry Displays", "technology", 0.0, -17.2, 4.8, 1.2, 0, 2, "telemetry"),
            ("brain_operator_desk", "desk_curved_command", "Operator Command Console", "furniture", 0.0, -8.8, 4.2, 2.2, 0, 3, "workstation:controller"),
            ("brain_operator_chair", "prop_chair_swivel_north", "Operator High-Back Chair", "seating", 0.0, -7.8, 0.9, 0.9, 0, 4, "seating"),
            ("brain_operator_monitor", "prop_pc_monitor_lit", "Operator Primary Monitor", "technology", 0.0, -9.6, 1.6, 1.2, 0, 4, "telemetry"),
            ("brain_server_rack_w", "limezu_server_rack_dual", "Primary Server Rack West", "technology", -4.6, -13.0, 2.0, 2.8, 0, 2, "infrastructure"),
            ("brain_server_rack_e", "limezu_server_rack_dual", "Primary Server Rack East", "technology", 4.6, -13.0, 2.0, 2.8, 0, 2, "infrastructure"),
            ("brain_ficus_w", "plant_ficus_pot", "Ficus Planter West", "plants", -4.6, -8.8, 1.2, 1.6, 0, 3, "decor"),
            ("brain_ficus_e", "plant_ficus_pot", "Ficus Planter East", "plants", 4.6, -8.8, 1.2, 1.6, 0, 3, "decor"),
            ("brain_floor_beacon_w", "prop_server_rack_small", "Telemetry Beacon West", "technology", -2.8, -15.5, 1.2, 1.6, 0, 2, "telemetry"),
            ("brain_floor_beacon_e", "prop_server_rack_small", "Telemetry Beacon East", "technology", 2.8, -15.5, 1.2, 1.6, 0, 2, "telemetry"),
        ]
    },
    "showcase": {
        "title": "Workspace Showcase (Atelier Projects Overview)",
        "bounds": {"x1": 8.4, "z1": -19.4, "x2": 22.7, "z2": -7.0},
        "floor": "#BA8058",
        "objects": [
            ("sc_wall_screen_w", "strategy_wall_screen", "Project Telemetry Display West", "technology", 12.5, -18.4, 3.2, 1.6, 0, 2, "telemetry"),
            ("sc_wall_screen_e", "strategy_wall_screen", "Project Telemetry Display East", "technology", 18.5, -18.4, 3.2, 1.6, 0, 2, "telemetry"),
            ("sc_table_main", "limezu_conference_table_long", "Main Collaboration Long Bench", "furniture", 15.55, -14.2, 5.4, 2.0, 0, 3, "workstation"),
            ("sc_laptop_1", "prop_laptop_silver", "Demonstration Laptop 1", "technology", 13.5, -15.0, 1.0, 0.8, 0, 4, "telemetry"),
            ("sc_laptop_2", "prop_laptop_dark", "Demonstration Laptop 2", "technology", 15.55, -15.0, 1.0, 0.8, 0, 4, "telemetry"),
            ("sc_laptop_3", "prop_pc_monitor_lit", "Demonstration Monitor 3", "technology", 17.6, -15.0, 1.2, 1.0, 0, 4, "telemetry"),
            ("sc_chair_1", "prop_chair_swivel_north", "Showcase Chair 1", "seating", 13.5, -12.8, 0.9, 0.9, 0, 4, "seating"),
            ("sc_chair_2", "prop_chair_swivel_north", "Showcase Chair 2", "seating", 15.55, -12.8, 0.9, 0.9, 0, 4, "seating"),
            ("sc_chair_3", "prop_chair_swivel_north", "Showcase Chair 3", "seating", 17.6, -12.8, 0.9, 0.9, 0, 4, "seating"),
            ("sc_table_sec", "desk_team", "Secondary Showcase Table", "furniture", 15.55, -9.2, 4.2, 1.8, 0, 3, "workstation"),
            ("sc_chair_sec1", "prop_chair_swivel_north", "Secondary Showcase Chair 1", "seating", 14.2, -7.8, 0.9, 0.9, 0, 4, "seating"),
            ("sc_chair_sec2", "prop_chair_swivel_north", "Secondary Showcase Chair 2", "seating", 16.8, -7.8, 0.9, 0.9, 0, 4, "seating"),
            ("sc_corkboard_pinned", "prop_corkboard_pinned", "Pinned Notes Showcase Corkboard", "decor", 21.5, -15.0, 1.6, 2.0, 0, 2, "decor"),
            ("sc_whiteboard", "prop_whiteboard_sprint", "Project Roadmap Whiteboard", "decor", 21.5, -10.5, 1.6, 2.0, 0, 2, "decor"),
            ("sc_credenza", "prop_cabinet_credenza", "Executive Project Credenza", "storage", 21.2, -7.8, 1.8, 1.6, 0, 2, "storage"),
            ("sc_ficus_nw", "plant_ficus_pot", "Ficus Planter NW", "plants", 9.8, -18.0, 1.2, 1.6, 0, 3, "decor"),
            ("sc_ficus_ne", "plant_ficus_pot", "Ficus Planter NE", "plants", 21.2, -18.0, 1.2, 1.6, 0, 3, "decor"),
        ]
    },
    "agent_space": {
        "title": "Agent Space (Your AI Employees)",
        "bounds": {"x1": -22.7, "z1": -6.6, "x2": -8.4, "z2": 4.4},
        "floor": "#BE865E",
        "objects": [
            ("as_pod_nw", "desk_circular_pod", "Circular Pod NW (Engineering)", "furniture", -18.0, -3.5, 3.2, 3.2, 0, 3, "workstation:engineering"),
            ("as_chair_nw", "prop_chair_swivel_north", "Engineering Swivel Chair", "seating", -18.0, -1.8, 0.9, 0.9, 0, 4, "seating"),
            ("as_terminal_nw", "prop_pc_monitor_lit", "Engineering Cyber Terminal", "technology", -18.0, -4.2, 1.2, 1.0, 0, 4, "telemetry"),
            ("as_pod_ne", "desk_circular_pod", "Circular Pod NE (QA)", "furniture", -13.0, -3.5, 3.2, 3.2, 0, 3, "workstation:qa"),
            ("as_chair_ne", "prop_chair_swivel_north", "QA Swivel Chair", "seating", -13.0, -1.8, 0.9, 0.9, 0, 4, "seating"),
            ("as_terminal_ne", "prop_pc_monitor_lit", "QA Cyber Terminal", "technology", -13.0, -4.2, 1.2, 1.0, 0, 4, "telemetry"),
            ("as_pod_sw", "desk_circular_pod", "Circular Pod SW (Design)", "furniture", -18.0, 1.5, 3.2, 3.2, 0, 3, "workstation:design"),
            ("as_chair_sw", "prop_chair_swivel_north", "Design Swivel Chair", "seating", -18.0, 3.2, 0.9, 0.9, 0, 4, "seating"),
            ("as_terminal_sw", "prop_pc_monitor_lit", "Design Cyber Terminal", "technology", -18.0, 0.8, 1.2, 1.0, 0, 4, "telemetry"),
            ("as_pod_se", "desk_circular_pod", "Circular Pod SE (Operations Aux)", "furniture", -13.0, 1.5, 3.2, 3.2, 0, 3, "workstation"),
            ("as_chair_se", "prop_chair_swivel_north", "Operations Aux Chair", "seating", -13.0, 3.2, 0.9, 0.9, 0, 4, "seating"),
            ("as_terminal_se", "prop_pc_monitor_lit", "Operations Aux Terminal", "technology", -13.0, 0.8, 1.2, 1.0, 0, 4, "telemetry"),
            ("as_server_north", "limezu_server_rack_dual", "Dual Blade Server Racks North", "technology", -15.55, -5.8, 2.8, 2.4, 0, 2, "infrastructure"),
            ("as_filing_west", "prop_filing_cabinet_tall", "Tech Documentation Filing Bank", "storage", -21.2, -1.0, 1.2, 2.4, 0, 2, "storage"),
            ("as_plant_sw", "prop_plant_monstera_large", "Monstera Plant SW", "plants", -21.2, 3.2, 1.4, 1.8, 0, 3, "decor"),
            ("as_beacon_center", "prop_plant_desk_succulent", "Center Divider Succulent", "plants", -15.55, -1.0, 0.8, 0.8, 0, 3, "decor"),
        ]
    },
    "command_hub": {
        "title": "Command Hub (Dispatch, Monitor, Control)",
        "bounds": {"x1": -6.4, "z1": -6.6, "x2": 6.4, "z2": 2.7},
        "floor": "#B88258",
        "objects": [
            ("ch_wall_screens", "strategy_wall_screen", "Curved Command Telemetry Array", "technology", 0.0, -4.6, 4.8, 1.6, 0, 2, "telemetry"),
            ("ch_console_main", "desk_curved_command", "Curved Dispatch Console", "furniture", 0.0, -1.8, 4.4, 2.2, 0, 3, "workstation:operations"),
            ("ch_chair_operator", "prop_chair_swivel_north", "Dispatch Operator High-Back Chair", "seating", 0.0, -0.8, 0.9, 0.9, 0, 4, "seating"),
            ("ch_monitor_main", "prop_pc_monitor_lit", "Dispatch Primary Telemetry Screen", "technology", 0.0, -2.6, 1.6, 1.2, 0, 4, "telemetry"),
            ("ch_stool_w", "prop_chair_guest_wood", "Side Dispatch Stool West", "seating", -1.6, -1.8, 0.8, 0.8, 0, 4, "seating"),
            ("ch_stool_e", "prop_chair_guest_wood", "Side Dispatch Stool East", "seating", 1.6, -1.8, 0.8, 0.8, 0, 4, "seating"),
            ("ch_rack_w", "prop_server_rack_small", "Auxiliary Tech Rack West", "technology", -4.8, -2.5, 1.6, 2.4, 0, 2, "infrastructure"),
            ("ch_rack_e", "prop_server_rack_small", "Auxiliary Tech Rack East", "technology", 4.8, -2.5, 1.6, 2.4, 0, 2, "infrastructure"),
            ("ch_ficus_w", "plant_ficus_pot", "Entrance Ficus Planter West", "plants", -4.8, 1.5, 1.2, 1.6, 0, 3, "decor"),
            ("ch_ficus_e", "plant_ficus_pot", "Entrance Ficus Planter East", "plants", 4.8, 1.5, 1.2, 1.6, 0, 3, "decor"),
        ]
    },
    "office_floor": {
        "title": "Office Floor (Co-Workers & Teams)",
        "bounds": {"x1": 8.4, "z1": -6.6, "x2": 22.7, "z2": 4.4},
        "floor": "#C28C64",
        "objects": [
            ("of_desk_nw", "desk_team", "Team Workstation NW", "furniture", 12.5, -3.5, 3.2, 2.0, 0, 3, "workstation"),
            ("of_monitor_nw", "prop_pc_monitor_lit", "Dual Monitor NW", "technology", 12.5, -4.3, 1.4, 1.0, 0, 4, "telemetry"),
            ("of_chair_nw", "prop_chair_swivel_north", "Swivel Chair NW", "seating", 12.5, -2.2, 0.9, 0.9, 0, 4, "seating"),
            ("of_desk_ne", "desk_team", "Team Workstation NE (Marketing)", "furniture", 18.5, -3.5, 3.2, 2.0, 0, 3, "workstation:marketing"),
            ("of_monitor_ne", "prop_pc_monitor_lit", "Dual Monitor NE", "technology", 18.5, -4.3, 1.4, 1.0, 0, 4, "telemetry"),
            ("of_chair_ne", "prop_chair_swivel_north", "Swivel Chair NE", "seating", 18.5, -2.2, 0.9, 0.9, 0, 4, "seating"),
            ("of_desk_sw", "desk_team", "Team Workstation SW", "furniture", 12.5, 1.5, 3.2, 2.0, 0, 3, "workstation"),
            ("of_monitor_sw", "prop_pc_monitor_lit", "Dual Monitor SW", "technology", 12.5, 0.7, 1.4, 1.0, 0, 4, "telemetry"),
            ("of_chair_sw", "prop_chair_swivel_north", "Swivel Chair SW", "seating", 12.5, 2.8, 0.9, 0.9, 0, 4, "seating"),
            ("of_desk_se", "desk_team", "Team Workstation SE", "furniture", 18.5, 1.5, 3.2, 2.0, 0, 3, "workstation"),
            ("of_monitor_se", "prop_pc_monitor_lit", "Dual Monitor SE", "technology", 18.5, 0.7, 1.4, 1.0, 0, 4, "telemetry"),
            ("of_chair_se", "prop_chair_swivel_north", "Swivel Chair SE", "seating", 18.5, 2.8, 0.9, 0.9, 0, 4, "seating"),
            ("of_whiteboard", "prop_whiteboard_sprint", "Sprint Whiteboard Stand", "decor", 21.2, -4.2, 1.4, 2.0, 0, 2, "decor"),
            ("of_corkboard", "prop_corkboard_pinned", "Pinned Notes Corkboard", "decor", 21.2, -1.0, 1.4, 1.8, 0, 2, "decor"),
            ("of_water_cooler", "prop_water_cooler_dispenser", "Mineral Water Cooler Dispenser", "amenity", 21.2, 1.5, 1.0, 1.8, 0, 2, "amenity"),
            ("of_ficus_nw", "plant_ficus_pot", "Ficus Planter NW", "plants", 9.8, -5.2, 1.2, 1.6, 0, 3, "decor"),
            ("of_ficus_se", "plant_ficus_pot", "Ficus Planter SE", "plants", 21.2, 3.2, 1.2, 1.6, 0, 3, "decor"),
        ]
    },
    "knowledge_hub": {
        "title": "Knowledge Hub (Company Memory & Docs)",
        "bounds": {"x1": -22.7, "z1": 4.6, "x2": -8.4, "z2": 19.4},
        "floor": "#B67E54",
        "objects": [
            ("kh_shelf_oak_1", "prop_bookshelf_dark_tall", "Archival Oak Bookshelf 1", "storage", -21.0, 6.2, 2.0, 2.8, 0, 2, "storage"),
            ("kh_shelf_scrolls", "prop_bookshelf_scrolls", "Ancient Scrolls Shelf", "storage", -18.0, 6.2, 2.0, 2.8, 0, 2, "storage"),
            ("kh_shelf_oak_2", "prop_bookshelf_dark_tall", "Archival Oak Bookshelf 2", "storage", -15.0, 6.2, 2.0, 2.8, 0, 2, "storage"),
            ("kh_shelf_east_1", "prop_bookshelf_dark_tall", "Corridor Archival Shelf 1", "storage", -10.0, 10.0, 1.8, 2.8, 0, 2, "storage"),
            ("kh_shelf_east_2", "prop_bookshelf_dark_tall", "Corridor Archival Shelf 2", "storage", -10.0, 14.0, 1.8, 2.8, 0, 2, "storage"),
            ("kh_table_study", "desk_circular_pod", "Circular Study Table", "furniture", -15.55, 11.8, 3.4, 3.4, 0, 3, "workstation:research"),
            ("kh_chair_study_n", "prop_chair_swivel_north", "Research Study Chair North", "seating", -15.55, 9.8, 0.9, 0.9, 0, 4, "seating"),
            ("kh_chair_study_s", "prop_chair_swivel_north", "Research Study Chair South", "seating", -15.55, 13.8, 0.9, 0.9, 0, 4, "seating"),
            ("kh_globe_pedestal", "library_globe_pedestal", "Brass Terrestrial World Globe", "decor", -20.5, 11.0, 1.0, 1.5, 0, 3, "decor"),
            ("kh_couch_reading", "sofa_couch_blue", "Velvet Reading Lounge Sofa", "seating", -13.5, 17.2, 3.0, 1.6, 0, 2, "rest"),
            ("kh_lamp_table", "prop_desk_lamp_green", "Reading Side Table with Lamp", "lighting", -11.0, 17.2, 1.2, 1.2, 0, 3, "decor"),
            ("kh_plant_corner", "prop_plant_monstera_large", "Library Monstera Planter", "plants", -19.5, 16.8, 1.4, 1.8, 0, 3, "decor"),
        ]
    },
    "meeting_room": {
        "title": "Meeting Room (Team Meetings & Strategy)",
        "bounds": {"x1": -6.4, "z1": 3.0, "x2": 6.4, "z2": 12.1},
        "floor": "#C08860",
        "objects": [
            ("mr_conf_table", "limezu_conference_table_long", "Long Boardroom Walnut Table", "furniture", 0.0, 7.6, 5.4, 2.2, 0, 3, "meeting"),
            ("mr_strategy_screen", "strategy_wall_screen", "Strategy Wall Telemetry Display", "technology", 0.0, 4.2, 3.2, 1.6, 0, 2, "telemetry"),
            ("mr_chair_n1", "prop_chair_swivel_south", "Boardroom Chair North 1", "seating", -1.6, 6.2, 0.8, 0.8, 0, 4, "seating"),
            ("mr_chair_n2", "prop_chair_swivel_south", "Boardroom Chair North 2", "seating", 0.0, 6.2, 0.8, 0.8, 0, 4, "seating"),
            ("mr_chair_n3", "prop_chair_swivel_south", "Boardroom Chair North 3", "seating", 1.6, 6.2, 0.8, 0.8, 0, 4, "seating"),
            ("mr_chair_s1", "prop_chair_swivel_north", "Boardroom Chair South 1", "seating", -1.6, 9.0, 0.8, 0.8, 0, 4, "seating"),
            ("mr_chair_s2", "prop_chair_swivel_north", "Boardroom Chair South 2", "seating", 0.0, 9.0, 0.8, 0.8, 0, 4, "seating"),
            ("mr_chair_s3", "prop_chair_swivel_north", "Boardroom Chair South 3", "seating", 1.6, 9.0, 0.8, 0.8, 0, 4, "seating"),
            ("mr_chair_w", "prop_chair_swivel_east", "Boardroom Chair West End", "seating", -2.9, 7.6, 0.8, 0.8, 0, 4, "seating"),
            ("mr_chair_e", "prop_chair_swivel_west", "Boardroom Chair East End", "seating", 2.9, 7.6, 0.8, 0.8, 0, 4, "seating"),
            ("mr_ficus_w", "plant_ficus_pot", "Ficus Planter West", "plants", -4.8, 7.6, 1.2, 1.6, 0, 3, "decor"),
            ("mr_ficus_e", "plant_ficus_pot", "Ficus Planter East", "plants", 4.8, 7.6, 1.2, 1.6, 0, 3, "decor"),
        ]
    },
    "ai_club": {
        "title": "AI Club Lounge (Break, Chat & Social)",
        "bounds": {"x1": 8.4, "z1": 4.6, "x2": 22.7, "z2": 19.4},
        "floor": "#684848",
        "objects": [
            ("ac_espresso_bar", "limezu_espresso_coffee_bar", "Full Espresso Coffee Bar Counter", "amenity", 12.0, 7.0, 3.4, 2.2, 0, 3, "amenity"),
            ("ac_espresso_machine", "prop_coffee_maker_station", "Espresso Drip Machine", "amenity", 11.2, 6.2, 1.2, 1.2, 0, 4, "amenity"),
            ("ac_bar_stool_1", "prop_chair_guest_wood", "Coffee Bar Stool 1", "seating", 11.0, 8.5, 0.8, 0.8, 0, 4, "seating"),
            ("ac_bar_stool_2", "prop_chair_guest_wood", "Coffee Bar Stool 2", "seating", 13.0, 8.5, 0.8, 0.8, 0, 4, "seating"),
            ("ac_pool_table", "pool_table_billiards", "Regulation Billiards Pool Table", "recreation", 15.55, 12.0, 4.4, 2.2, 0, 3, "recreation"),
            ("ac_arcade_machine", "arcade_cabinet", "Vintage Arcade Machine", "recreation", 21.2, 11.8, 1.4, 1.8, 0, 3, "recreation"),
            ("ac_neon_sign", "ai_club_neon", "Glowing Purple AI Club Neon Sign", "lighting", 19.5, 7.0, 2.4, 2.4, 0, 2, "branding"),
            ("ac_sofa_lounge", "sofa_couch_blue", "Plush Velvet Lounge Sofa", "seating", 15.55, 16.8, 3.2, 1.6, 0, 2, "rest"),
            ("ac_table_coffee", "prop_table_cafe_round", "Lounge Round Table", "furniture", 15.55, 15.2, 2.0, 1.2, 0, 2, "rest"),
            ("ac_bookshelf_games", "prop_bookshelf_dark_tall", "Lounge Game & Book Rack", "storage", 10.0, 13.5, 1.8, 2.6, 0, 2, "storage"),
            ("ac_monstera_pot", "prop_plant_monstera_large", "Lounge Monstera Planter", "plants", 18.0, 17.5, 1.4, 1.8, 0, 3, "decor"),
        ]
    },
    "reception": {
        "title": "Reception (Welcome to AtelierOS)",
        "bounds": {"x1": -6.4, "z1": 12.3, "x2": 6.4, "z2": 19.4},
        "floor": "#DECBB1",
        "objects": [
            ("rec_desk_arc", "reception_counter", "Semicircular Greeting Counter", "furniture", 0.0, 16.2, 4.8, 2.4, 0, 3, "workstation:receptionist"),
            ("rec_terminal", "prop_pc_monitor_lit", "Concierge Computer Terminal", "technology", 0.0, 15.4, 1.4, 1.0, 0, 4, "telemetry"),
            ("rec_chair", "prop_chair_swivel_north", "Concierge Swivel Chair", "seating", 0.0, 17.2, 0.9, 0.9, 0, 4, "seating"),
            ("rec_floor_medallion", "reception_floor_medallion", "Bronze Inlaid Star Medallion", "decor", 0.0, 16.5, 3.2, 3.2, 0, 1, "floor_art"),
            ("rec_urn_planter_w", "plant_ficus_pot", "Entrance Stone Urn West", "plants", -4.8, 18.2, 1.2, 1.6, 0, 3, "decor"),
            ("rec_urn_planter_e", "plant_ficus_pot", "Entrance Stone Urn East", "plants", 4.8, 18.2, 1.2, 1.6, 0, 3, "decor"),
            ("rec_bench_w", "prop_cabinet_credenza", "Visitor Waiting Bench West", "seating", -4.8, 14.0, 2.0, 1.2, 0, 2, "seating"),
            ("rec_bench_e", "prop_cabinet_credenza", "Visitor Waiting Bench East", "seating", 4.8, 14.0, 2.0, 1.2, 0, 2, "seating"),
            ("rec_directory_pedestal", "prop_plant_desk_succulent", "Guest Directory Stand", "decor", -2.5, 14.2, 0.8, 0.8, 0, 3, "decor"),
        ]
    }
}

inventory_data = {
    "version": "3.0.0",
    "metadata": {
        "title": "AtelierOS Reference Object Inventory",
        "source": "reference_central_viewport.png",
        "world_unit_scale_pixels": 14,
        "total_rooms": len(ROOMS),
        "total_objects": sum(len(r["objects"]) for r in ROOMS.values())
    },
    "rooms": {}
}

mapping_data = {
    "version": "3.0.0",
    "metadata": {
        "title": "AtelierOS Object-to-Asset Mapping Registry",
        "total_mappings": sum(len(r["objects"]) for r in ROOMS.values())
    },
    "mappings": []
}

md_lines = [
    "# AtelierOS Reference Object Inventory & Room Breakdown",
    "**Version:** 3.0.0  ",
    "**Source Target:** `reference_central_viewport.png` (sRGB)  ",
    f"**Total Cataloged Objects:** {sum(len(r['objects']) for r in ROOMS.values())} across 10 rooms  ",
    "",
    "---",
    ""
]

for r_key, r_info in ROOMS.items():
    objs = r_info["objects"]
    inventory_data["rooms"][r_key] = {
        "title": r_info["title"],
        "bounds": r_info["bounds"],
        "floor": r_info["floor"],
        "object_count": len(objs),
        "objects": []
    }
    
    md_lines.append(f"## Room: {r_info['title']}")
    md_lines.append(f"- **Bounds:** $X \\in [{r_info['bounds']['x1']}, {r_info['bounds']['x2']}]$, $Z \\in [{r_info['bounds']['z1']}, {r_info['bounds']['z2']}]$")
    md_lines.append(f"- **Floor Color:** `{r_info['floor']}`")
    md_lines.append(f"- **Object Count:** {len(objs)} individual objects")
    md_lines.append("")
    md_lines.append("| ID | Name | Category | Asset ID | Pos $(X, Z)$ | Size $(W \\times H)$ | Role / Interaction |")
    md_lines.append("| :--- | :--- | :--- | :--- | :--- | :--- | :--- |")
    
    for oid, asset_id, name, cat, x, z, w, h, rot, depth, role in objs:
        # compute pixel pos in reference
        px = int(356 + x * 14)
        py = int(328 + z * 14)
        
        obj_record = {
            "id": oid,
            "name": name,
            "category": cat,
            "asset_id": asset_id,
            "world_pos": {"x": x, "z": z},
            "world_size": {"w": w, "h": h},
            "rotation": rot,
            "depth": depth,
            "role": role,
            "ref_pixel_coords": {"x": px, "y": py}
        }
        inventory_data["rooms"][r_key]["objects"].append(obj_record)
        
        mapping_data["mappings"].append({
            "referenceObjectId": oid,
            "name": name,
            "room": r_key,
            "category": cat,
            "selectedAssetId": asset_id,
            "sourceAssetPath": f"assets/pixel-world/furniture/{asset_id}.png",
            "placement": {"x": x, "z": z, "scale": 1.0, "rotation": rot},
            "matchStatus": "exact" if asset_id.startswith("prop_") or "limezu" in asset_id else "custom"
        })
        
        md_lines.append(f"| `{oid}` | {name} | `{cat}` | `{asset_id}` | $({x}, {z})$ | ${w} \\times {h}$ | {role} |")
        
    md_lines.append("")
    md_lines.append("---")
    md_lines.append("")

with open(OUT_INV_JSON, "w", encoding="utf-8") as f:
    json.dump(inventory_data, f, indent=2)

with open(OUT_MAP_JSON, "w", encoding="utf-8") as f:
    json.dump(mapping_data, f, indent=2)

with open(OUT_INV_MD, "w", encoding="utf-8") as f:
    f.write("\n".join(md_lines))

print(f"Generated {OUT_INV_JSON} ({inventory_data['metadata']['total_objects']} objects)")
print(f"Generated {OUT_MAP_JSON}")
print(f"Generated {OUT_INV_MD}")
