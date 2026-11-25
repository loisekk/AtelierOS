# AtelierOS Phase D Problem 02 Object Inventory & Room Breakdown

**Target Authority:** `AtelierOS Pixel 2d-v1.png` (`1522x1033`)  
**Total Interior Objects:** 232 across 10 rooms (`98` distinct sprites) + 2 Pet Companions + 54 Campus Trees  

## Home Workspace (`home_workspace`) — 25 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `hw_rug_ceo` | CEO Persian Study Rug | `limezu_rug_ornate_blue` | `(-15.35, -14.8)` | `3.2x3.6` | True | `rug` |
| `hw_media_wall` | Built-in Walnut Media Cabinetry | `p2_hw_media_wall` | `(-14.9, -19.2)` | `7.8x1.55` | True | `wall_art` |
| `hw_wall_clock` | Executive Wall Clock | `prop_wall_clock_gold` | `(-10.3, -19.55)` | `0.72x0.72` | True | `wall_art` |
| `hw_trophy_hutch` | NE Glass Trophy Display Hutch | `prop_cabinet_credenza` | `(-9.55, -18.55)` | `1.5x1.9` | True | `storage` |
| `hw_shelf_nw_v` | West Wall Library Stack | `limezu_bookshelf_oak_tall` | `(-21.05, -17.3)` | `1.85x1.95` | True | `storage` |
| `hw_sofa_west` | West Velvet Reading Sofa | `limezu_sofa_vertical_blue_l` | `(-20.9, -14.0)` | `0.95x2.55` | True | `rest` |
| `hw_lamp_west` | West Reading Floor Lamp | `limezu_lamp_floor_red` | `(-20.8, -15.85)` | `0.8x1.28` | True | `decor` |
| `hw_shelf_sw` | SW Archive Scrolls Bookcase | `limezu_bookshelf_scrolls` | `(-21.0, -10.45)` | `1.85x1.95` | True | `storage` |
| `hw_shelf_e1` | East Wall Bookcase Top | `limezu_bookshelf_oak_b` | `(-9.45, -15.5)` | `1.85x1.95` | True | `storage` |
| `hw_shelf_e2` | East Wall Bookcase Mid | `limezu_bookshelf_walnut_a` | `(-9.45, -12.4)` | `1.85x1.95` | True | `storage` |
| `hw_shelf_e3` | East Wall Credenza Low | `prop_filing_cabinet_low` | `(-9.45, -9.5)` | `1.4x1.25` | True | `storage` |
| `hw_ceo_desk` | CEO Executive Oak L-Desk | `p2_ceo_exec_desk` | `(-15.35, -15.65)` | `5.9x2.1` | True | `workstation:ceo` |
| `hw_ceo_chair` | CEO Executive Swivel Chair | `prop_chair_swivel_south` | `(-15.35, -16.75)` | `1.05x1.15` | True | `seating` |
| `hw_ceo_stool_1` | Visitor Chair Left | `prop_chair_guest_wood` | `(-15.75, -14.25)` | `0.85x0.85` | True | `seating` |
| `hw_ceo_stool_2` | Visitor Chair Right | `prop_chair_guest_wood` | `(-14.15, -14.25)` | `0.85x0.85` | True | `seating` |
| `hw_team_desk` | Studio Assistant Workstation | `p2_hw_assistant_desk` | `(-15.1, -12.15)` | `3.7x1.6` | True | `workstation` |
| `hw_asst_chair` | Assistant Swivel Chair | `prop_chair_swivel_south` | `(-15.1, -12.95)` | `0.95x1.05` | True | `seating` |
| `hw_team_worker` | Executive Chief of Staff | `coworker_b` | `(-15.1, -12.95)` | `1.95x1.95` | False | `npc` |
| `hw_sofa_south` | South Velvet Lounge Sofa | `limezu_sofa_slate_blue` | `(-17.0, -9.45)` | `2.8x1.65` | True | `rest` |
| `hw_coffee_table` | Lounge Coffee Table | `limezu_coffee_table_oak` | `(-17.0, -10.7)` | `1.35x1.05` | True | `decor` |
| `hw_plant_nw1` | NW Corner Ficus | `prop_plant_ficus_tall` | `(-20.1, -18.8)` | `1.12x1.85` | True | `decor` |
| `hw_plant_desk` | Desk Corner Monstera | `limezu_potted_monstera_plant` | `(-18.55, -15.8)` | `1.0x1.6` | True | `decor` |
| `hw_plant_e1` | East Corner Ficus Mid | `prop_plant_ficus_tall` | `(-10.75, -13.1)` | `1.1x1.75` | True | `decor` |
| `hw_plant_e2` | East Corner Monstera South | `limezu_potted_monstera_plant` | `(-10.75, -10.1)` | `1.0x1.6` | True | `decor` |
| `hw_fern_sw` | SW Couch Fern | `prop_plant_terracotta_fern` | `(-19.2, -9.4)` | `0.8x1.0` | True | `decor` |

## CEO Brain Core (`brain_chamber`) — 19 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `brain_core_hd` | Prominent Pixel-Art CEO Brain | `ceo_brain_large` | `(-0.05, -13.45)` | `5.1x4.7` | False | `centerpiece` |
| `brain_north_arc` | Curved Rotunda Telemetry Arc | `p2_brain_north_arc` | `(-0.05, -17.35)` | `10.6x4.1` | False | `wall_art` |
| `brain_front_console` | Operator Foreground Cockpit | `p2_brain_front_console` | `(-0.05, -9.95)` | `5.1x2.05` | True | `workstation:controller` |
| `brain_op_chair` | Operator High-Back Chair | `prop_chair_swivel_north` | `(-0.05, -9.0)` | `1.05x1.15` | True | `seating` |
| `brain_op_npc` | Brain Core Systems Operator | `coworker_a` | `(-0.05, -8.9)` | `1.95x1.95` | False | `npc` |
| `brain_console_w` | West Rim Telemetry Terminal | `p2_brain_side_console` | `(-5.75, -13.6)` | `1.5x1.7` | True | `telemetry` |
| `brain_console_e` | East Rim Telemetry Terminal | `p2_brain_side_console` | `(5.65, -13.6)` | `1.5x1.7` | True | `telemetry` |
| `brain_chair_w` | West Terminal Seat | `prop_chair_swivel_west` | `(-4.75, -13.6)` | `0.85x0.95` | True | `seating` |
| `brain_chair_e` | East Terminal Seat | `prop_chair_swivel_east` | `(4.65, -13.6)` | `0.85x0.95` | True | `seating` |
| `brain_beacon_nw` | Amber Telemetry Pylon SW | `p2_brain_beacon` | `(-4.65, -10.3)` | `1.2x1.4` | True | `telemetry` |
| `brain_beacon_ne` | Amber Telemetry Pylon SE | `p2_brain_beacon` | `(4.55, -10.3)` | `1.2x1.4` | True | `telemetry` |
| `brain_term_sw` | SW Floor Command Console | `p2_brain_side_console` | `(-3.45, -8.9)` | `1.35x1.5` | True | `telemetry` |
| `brain_term_se` | SE Floor Command Console | `p2_brain_side_console` | `(3.35, -8.9)` | `1.35x1.5` | True | `telemetry` |
| `brain_spandrel_nw` | Spandrel Ficus NW | `prop_plant_ficus_tall` | `(-6.85, -18.9)` | `1.12x1.85` | True | `decor` |
| `brain_spandrel_ne` | Spandrel Ficus NE | `prop_plant_ficus_tall` | `(6.75, -18.9)` | `1.12x1.85` | True | `decor` |
| `brain_spandrel_sw` | Spandrel Ficus SW | `prop_plant_ficus_tall` | `(-6.85, -8.05)` | `1.12x1.85` | True | `decor` |
| `brain_spandrel_se` | Spandrel Ficus SE | `prop_plant_ficus_tall` | `(6.75, -8.05)` | `1.12x1.85` | True | `decor` |
| `brain_inner_palm_w` | Inner Arc Monstera West | `limezu_potted_monstera_plant` | `(-4.75, -15.35)` | `1.0x1.6` | True | `decor` |
| `brain_inner_palm_e` | Inner Arc Monstera East | `limezu_potted_monstera_plant` | `(4.65, -15.35)` | `1.0x1.6` | True | `decor` |

## Workspace Showcase (`showcase`) — 30 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `sc_media_wall` | Showcase North Cabinetry | `p2_showcase_media_wall` | `(15.4, -19.25)` | `8.6x1.4` | True | `wall_art` |
| `sc_blueprint_wall` | 3-Pane Blueprint Display | `p2_showcase_blueprint_wall` | `(13.7, -17.75)` | `5.5x1.45` | True | `wall_art` |
| `sc_chart_wall` | Analytics Pie Wall Screen | `prop_chart_wall_large` | `(18.8, -17.75)` | `1.9x1.35` | True | `wall_art` |
| `sc_pinboard_e` | East Sprint Corkboard | `prop_corkboard_pinned` | `(22.65, -17.0)` | `1.6x1.7` | True | `wall_art` |
| `sc_frame_e` | East Project Gallery Print | `prop_painting_landscape` | `(22.75, -14.2)` | `1.65x0.9` | True | `wall_art` |
| `sc_bookshelf_e` | East Demo Archive Shelf | `limezu_bookshelf_oak_tall` | `(22.9, -11.9)` | `1.85x1.95` | True | `storage` |
| `sc_table_main` | Main Showcase Demo Bench | `p2_showcase_table_long` | `(15.5, -14.7)` | `7.2x1.85` | True | `workstation` |
| `sc_chair_b1` | Showcase Presenter Chair 1 | `prop_chair_swivel_south` | `(13.2, -15.75)` | `0.9x1.0` | True | `seating` |
| `sc_chair_b2` | Showcase Presenter Chair 2 | `prop_chair_swivel_south` | `(15.8, -15.75)` | `0.9x1.0` | True | `seating` |
| `sc_worker_top1` | Showcase Presenter West | `coworker_a` | `(13.2, -15.75)` | `1.9x1.9` | False | `npc` |
| `sc_worker_top2` | Showcase Presenter East | `coworker_d` | `(15.8, -15.75)` | `1.9x1.9` | False | `npc` |
| `sc_stool_s1` | Demo Visitor Stool 1 | `prop_stool_round_wood` | `(12.6, -13.5)` | `0.75x0.75` | True | `seating` |
| `sc_stool_s2` | Demo Visitor Stool 2 | `prop_stool_round_wood` | `(14.5, -13.5)` | `0.75x0.75` | True | `seating` |
| `sc_stool_s3` | Demo Visitor Stool 3 | `prop_stool_round_wood` | `(16.4, -13.5)` | `0.75x0.75` | True | `seating` |
| `sc_stool_s4` | Demo Visitor Stool 4 | `prop_stool_round_wood` | `(18.2, -13.5)` | `0.75x0.75` | True | `seating` |
| `sc_table_sec` | South Collaboration Table | `p2_showcase_table_sec` | `(13.7, -11.3)` | `4.5x1.45` | True | `workstation` |
| `sc_chair_low1` | South Reviewer Chair 1 | `prop_chair_swivel_south` | `(12.4, -12.15)` | `0.85x0.95` | True | `seating` |
| `sc_chair_low2` | South Reviewer Chair 2 | `prop_chair_swivel_south` | `(14.9, -12.15)` | `0.85x0.95` | True | `seating` |
| `sc_worker_low1` | South Reviewer 1 | `coworker_c` | `(12.4, -12.15)` | `1.85x1.85` | False | `npc` |
| `sc_worker_low2` | South Reviewer 2 | `coworker_b` | `(14.9, -12.15)` | `1.85x1.85` | False | `npc` |
| `sc_stool_low1` | South Stool 1 | `prop_stool_round_wood` | `(12.5, -10.1)` | `0.75x0.75` | True | `seating` |
| `sc_stool_low2` | South Stool 2 | `prop_stool_round_wood` | `(13.8, -10.1)` | `0.75x0.75` | True | `seating` |
| `sc_stool_low3` | South Stool 3 | `prop_stool_round_wood` | `(15.1, -10.1)` | `0.75x0.75` | True | `seating` |
| `sc_exhibit_se` | SE Project Exhibit Kiosk | `p2_showcase_kiosk` | `(21.0, -9.85)` | `3.1x1.5` | True | `storage` |
| `sc_sofa_sw` | SW Observer Bench | `limezu_sofa_tan` | `(10.1, -9.3)` | `2.3x1.35` | True | `rest` |
| `sc_ficus_nw` | Ficus NW | `prop_plant_ficus_tall` | `(9.4, -18.7)` | `1.2x1.8` | True | `decor` |
| `sc_ficus_ne` | Ficus NE | `prop_plant_ficus_tall` | `(22.8, -18.9)` | `1.2x1.8` | True | `decor` |
| `sc_ficus_w` | Monstera West Wall | `limezu_potted_monstera_plant` | `(9.1, -15.6)` | `1.0x1.6` | True | `decor` |
| `sc_ficus_se` | Monstera East | `limezu_potted_monstera_plant` | `(21.3, -13.0)` | `1.0x1.6` | True | `decor` |
| `sc_ficus_door` | Ficus South | `prop_plant_ficus_tall` | `(18.2, -9.4)` | `1.15x1.75` | True | `decor` |

## Agent Space (`agent_space`) — 31 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `as_printer_nw` | NW Network Print Station | `prop_printer_station` | `(-19.5, -6.35)` | `1.45x1.65` | True | `storage` |
| `as_credenza_nw` | NW Reference Binders | `prop_credenza_binders` | `(-17.3, -6.45)` | `1.45x1.55` | True | `storage` |
| `as_server_ne` | NE Server Rack Console | `limezu_server_rack_dual` | `(-10.25, -6.1)` | `1.95x1.42` | True | `infrastructure` |
| `as_chart_n` | Agent Telemetry Wall Board | `prop_chart_screen_bars` | `(-15.1, -6.7)` | `1.7x1.25` | True | `wall_art` |
| `as_shelf_w1` | West Tech Library Upper | `limezu_bookshelf_oak_b` | `(-21.45, -3.2)` | `1.85x1.95` | True | `storage` |
| `as_shelf_w2` | West Tech Library Lower | `limezu_bookshelf_walnut_b` | `(-21.45, 0.35)` | `1.85x1.95` | True | `storage` |
| `as_desk_nw` | Engineering AI Workstation | `p2_office_desk_dual` | `(-16.5, -4.0)` | `3.6x1.7` | True | `workstation:engineering` |
| `as_chair_eng` | Engineering Chair | `prop_chair_swivel_south` | `(-17.15, -4.9)` | `0.9x1.0` | True | `seating` |
| `as_chair_eng_r` | Engineering Guest Seat | `prop_chair_swivel_north` | `(-15.8, -3.1)` | `0.9x0.95` | True | `seating` |
| `as_pod_ne` | NE Circular AI Pod | `p2_agent_round_pod` | `(-11.5, -3.5)` | `2.5x2.3` | True | `workstation` |
| `as_chair_ne_w` | Pod NE West Seat | `prop_chair_swivel_east` | `(-12.85, -3.5)` | `0.85x0.95` | True | `seating` |
| `as_chair_ne_s` | Pod NE South Seat | `prop_chair_swivel_north` | `(-11.5, -2.25)` | `0.85x0.95` | True | `seating` |
| `as_bot_ne` | AI Bot NE | `p2_ai_bot_npc` | `(-11.5, -4.55)` | `1.5x1.5` | False | `npc` |
| `as_pod_e_mid` | East Mid Circular Pod | `p2_agent_round_pod` | `(-9.4, -0.35)` | `2.5x2.3` | True | `workstation` |
| `as_chair_em_w` | Pod East Mid Seat | `prop_chair_swivel_east` | `(-10.7, -0.35)` | `0.85x0.95` | True | `seating` |
| `as_bot_emid` | AI Bot East Mid | `p2_ai_bot_npc` | `(-9.4, -1.45)` | `1.5x1.5` | False | `npc` |
| `as_pod_sw` | SW Design AI Pod | `p2_agent_round_pod` | `(-18.2, 1.15)` | `2.5x2.3` | True | `workstation:design` |
| `as_chair_sw_n` | SW Pod Seat N | `prop_chair_swivel_south` | `(-18.2, 0.0)` | `0.85x0.95` | True | `seating` |
| `as_chair_sw_s` | SW Pod Seat S | `prop_chair_swivel_north` | `(-18.2, 2.35)` | `0.85x0.95` | True | `seating` |
| `as_bot_sw` | AI Bot SW | `p2_ai_bot_npc` | `(-19.2, 1.15)` | `1.5x1.5` | False | `npc` |
| `as_pod_center_holo` | Center Holo AI Pod | `p2_agent_holo_pod` | `(-14.3, 0.2)` | `2.6x2.9` | True | `workstation` |
| `as_chair_holo_w` | Holo Pod Chair W | `prop_chair_swivel_east` | `(-15.7, 0.35)` | `0.85x0.95` | True | `seating` |
| `as_chair_holo_s` | Holo Pod Chair S | `prop_chair_swivel_north` | `(-14.3, 1.6)` | `0.85x0.95` | True | `seating` |
| `as_desk_se` | QA Pair Station SE | `p2_office_desk_laptop` | `(-10.2, 1.9)` | `3.3x1.65` | True | `workstation:qa` |
| `as_chair_qa_1` | QA Seat Left | `prop_chair_swivel_south` | `(-10.8, 1.0)` | `0.85x0.95` | True | `seating` |
| `as_chair_qa_2` | QA Seat Right | `prop_chair_swivel_south` | `(-9.5, 1.0)` | `0.85x0.95` | True | `seating` |
| `as_bot_se_w` | AI Bot QA Companion | `p2_ai_bot_npc` | `(-9.5, 1.0)` | `1.45x1.45` | False | `npc` |
| `as_plant_nw` | Ficus NW | `prop_plant_ficus_tall` | `(-21.25, -6.5)` | `1.12x1.8` | True | `decor` |
| `as_plant_ne` | Monstera NE | `limezu_potted_monstera_plant` | `(-8.55, -6.4)` | `0.95x1.55` | True | `decor` |
| `as_plant_sw` | Ficus SW | `prop_plant_ficus_tall` | `(-21.2, 2.75)` | `1.12x1.8` | True | `decor` |
| `as_bin_se` | Recycling Bin | `prop_trash_bin_paper` | `(-8.4, 2.5)` | `0.55x0.55` | True | `decor` |

## Command Hub (`command_hub`) — 12 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `ch_wall_consoles` | Panoramic Curved Command Wall | `p2_command_curved_wall` | `(-0.05, -3.85)` | `8.0x3.2` | True | `telemetry` |
| `ch_speaker_nw` | Comms Array NW | `p2_command_speaker_tower` | `(-4.35, -4.3)` | `1.15x1.6` | True | `infrastructure` |
| `ch_speaker_ne` | Comms Array NE | `p2_command_speaker_tower` | `(4.25, -4.3)` | `1.15x1.6` | True | `infrastructure` |
| `ch_dispatch_desk` | Dispatch Operator Table | `p2_command_dispatch_desk` | `(-0.05, -1.1)` | `4.4x1.8` | True | `workstation:operations` |
| `ch_chair_n` | Command Lead Chair | `prop_chair_swivel_south` | `(-0.05, -2.05)` | `0.95x1.05` | True | `seating` |
| `ch_stool_s` | Front Operator Chair | `prop_chair_swivel_north` | `(-0.05, -0.05)` | `0.85x0.95` | True | `seating` |
| `ch_stool_w` | Wing Seat West | `prop_stool_round_wood` | `(-2.4, -1.1)` | `0.75x0.75` | True | `seating` |
| `ch_stool_e` | Wing Seat East | `prop_stool_round_wood` | `(2.3, -1.1)` | `0.75x0.75` | True | `seating` |
| `ch_rack_w` | Dispatch Side Terminal West | `p2_brain_side_console` | `(-4.4, 0.25)` | `1.2x1.45` | True | `infrastructure` |
| `ch_rack_e` | Dispatch Side Terminal East | `p2_brain_side_console` | `(4.3, 0.25)` | `1.2x1.45` | True | `infrastructure` |
| `ch_palm_w` | Command Ficus West | `prop_plant_ficus_tall` | `(-4.45, -2.45)` | `1.15x1.75` | True | `decor` |
| `ch_palm_e` | Command Ficus East | `prop_plant_ficus_tall` | `(4.35, -2.45)` | `1.15x1.75` | True | `decor` |

## Office Floor (`office_floor`) — 35 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `of_whiteboard_nw` | Team Sprint Whiteboard | `prop_whiteboard_sprint` | `(11.4, -6.25)` | `1.65x1.35` | True | `wall_art` |
| `of_chart_ne` | Quarterly Target Chart | `prop_chart_screen_multi` | `(20.6, -6.25)` | `1.65x1.25` | True | `wall_art` |
| `of_clock_e` | Office Floor Wall Clock | `prop_wall_clock_analog` | `(22.8, -6.35)` | `0.65x0.65` | True | `wall_art` |
| `of_desk_nw` | Engineering Pod NW | `p2_office_desk_dual` | `(10.2, -4.15)` | `3.5x1.65` | True | `workstation` |
| `of_desk_nc` | Product Desk NC | `p2_office_desk_laptop` | `(15.0, -4.15)` | `3.5x1.65` | True | `workstation` |
| `of_desk_ne` | Marketing Lead Workstation NE | `p2_office_desk_comms` | `(19.8, -4.15)` | `3.5x1.65` | True | `workstation:marketing` |
| `of_desk_sw` | Dev & Co-Pilot Desk SW | `p2_office_desk_dev` | `(10.2, -0.3)` | `3.5x1.65` | True | `workstation` |
| `of_desk_sc` | Operations Desk SC | `p2_office_desk_dual` | `(15.0, -0.3)` | `3.5x1.65` | True | `workstation` |
| `of_desk_se` | Growth Desk SE | `p2_office_desk_laptop` | `(19.8, -0.3)` | `3.5x1.65` | True | `workstation` |
| `of_chair_nw` | Chair NW | `prop_chair_swivel_south` | `(10.1, -5.05)` | `0.85x0.95` | True | `seating` |
| `of_chair_nc` | Chair NC | `prop_chair_swivel_south` | `(15.0, -5.05)` | `0.85x0.95` | True | `seating` |
| `of_chair_ne` | Chair NE (Marketing) | `prop_chair_swivel_south` | `(19.6, -5.05)` | `0.85x0.95` | True | `seating` |
| `of_chair_sw` | Chair SW | `prop_chair_swivel_south` | `(10.0, -1.2)` | `0.85x0.95` | True | `seating` |
| `of_chair_sc` | Chair SC | `prop_chair_swivel_south` | `(15.0, -1.2)` | `0.85x0.95` | True | `seating` |
| `of_chair_se` | Chair SE | `prop_chair_swivel_south` | `(19.8, -1.2)` | `0.85x0.95` | True | `seating` |
| `of_npc_nw` | Team Member NW | `coworker_a` | `(10.1, -5.05)` | `1.85x1.85` | False | `npc` |
| `of_npc_nc` | Team Member NC | `coworker_b` | `(15.0, -5.05)` | `1.85x1.85` | False | `npc` |
| `of_npc_ne` | Team Member NE | `coworker_d` | `(19.6, -5.05)` | `1.85x1.85` | False | `npc` |
| `of_npc_sw` | Team Member SW | `coworker_c` | `(10.0, -1.2)` | `1.85x1.85` | False | `npc` |
| `of_npc_sw_bot` | AI Co-Pilot SW | `p2_ai_bot_npc` | `(11.35, -1.2)` | `1.45x1.45` | False | `npc` |
| `of_npc_sc` | Team Member SC | `coworker_d` | `(15.0, -1.2)` | `1.85x1.85` | False | `npc` |
| `of_npc_se` | Team Member SE | `coworker_a` | `(19.8, -1.2)` | `1.85x1.85` | False | `npc` |
| `of_stool_1` | Guest Stool NW | `prop_stool_round_wood` | `(10.2, -3.0)` | `0.72x0.72` | True | `seating` |
| `of_stool_2` | Guest Stool NC | `prop_stool_round_wood` | `(15.0, -3.0)` | `0.72x0.72` | True | `seating` |
| `of_stool_3` | Guest Stool NE | `prop_stool_round_wood` | `(19.8, -3.0)` | `0.72x0.72` | True | `seating` |
| `of_stool_4` | Guest Stool SW | `prop_stool_round_wood` | `(10.2, 0.85)` | `0.72x0.72` | True | `seating` |
| `of_stool_5` | Guest Stool SC | `prop_stool_round_wood` | `(15.0, 0.85)` | `0.72x0.72` | True | `seating` |
| `of_stool_6` | Guest Stool SE | `prop_stool_round_wood` | `(19.8, 0.85)` | `0.72x0.72` | True | `seating` |
| `of_water_cooler` | East Wall Water Dispenser | `prop_water_cooler_dispenser` | `(23.35, -4.4)` | `0.85x1.5` | True | `amenity` |
| `of_bin_e` | Office Recycling Bin | `prop_trash_bin_paper` | `(22.5, -4.2)` | `0.55x0.55` | True | `decor` |
| `of_cabinet_e` | East Filing Cabinet | `prop_filing_cabinet_tall` | `(23.35, -2.55)` | `0.85x1.7` | True | `storage` |
| `of_ficus_nw` | Ficus NW | `prop_plant_ficus_tall` | `(8.85, -6.25)` | `1.2x1.8` | True | `decor` |
| `of_ficus_ne` | Ficus NE | `prop_plant_ficus_tall` | `(23.35, -6.2)` | `1.2x1.8` | True | `decor` |
| `of_ficus_e` | Monstera East | `limezu_potted_monstera_plant` | `(23.35, -0.7)` | `1.0x1.6` | True | `decor` |
| `of_ficus_se` | Fern SE | `prop_plant_terracotta_fern` | `(23.35, 1.55)` | `0.85x1.05` | True | `decor` |

## Knowledge Hub (`knowledge_hub`) — 24 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `kh_globe_shelf` | NW Globe Archive Bookcase | `p2_knowledge_globe_shelf` | `(-20.85, 7.6)` | `2.0x3.4` | True | `storage` |
| `kh_shelf_n1` | North Library Bookcase 1 | `limezu_bookshelf_oak_tall` | `(-18.2, 6.6)` | `1.85x1.95` | True | `storage` |
| `kh_shelf_n2` | North Library Scrolls Case | `limezu_bookshelf_scrolls` | `(-16.1, 6.6)` | `1.85x1.95` | True | `storage` |
| `kh_world_map` | Archive World Reference Map | `prop_wall_world_map` | `(-13.9, 6.1)` | `1.9x1.2` | True | `wall_art` |
| `kh_archive_screen` | Memory Query Display | `prop_chart_screen_pie` | `(-13.9, 7.25)` | `1.6x1.15` | True | `telemetry` |
| `kh_shelf_n3` | NE Reference Bookcase | `limezu_bookshelf_walnut_a` | `(-11.8, 6.6)` | `1.85x1.95` | True | `storage` |
| `kh_shelf_w1` | West Reading Stack | `limezu_bookshelf_walnut_b` | `(-21.25, 10.4)` | `1.85x1.95` | True | `storage` |
| `kh_study_table` | Round Research Study Table | `p2_knowledge_study_table` | `(-18.1, 11.4)` | `2.3x2.3` | True | `workstation:research` |
| `kh_study_chair_n` | Study Chair North | `limezu_chair_library_a` | `(-18.1, 10.15)` | `0.8x1.24` | True | `seating` |
| `kh_study_chair_s` | Study Chair South | `limezu_chair_library_b` | `(-18.1, 12.65)` | `0.68x1.28` | True | `seating` |
| `kh_study_carrel` | Center Reading Carrel | `limezu_table_study_books` | `(-14.4, 11.4)` | `1.75x1.6` | True | `storage` |
| `kh_bar_counter` | Long East Study Counter | `p2_knowledge_study_counter` | `(-10.15, 12.6)` | `1.5x6.1` | True | `storage` |
| `kh_stool_1` | Counter Stool 1 | `prop_stool_round_wood` | `(-11.3, 10.2)` | `0.75x0.75` | True | `seating` |
| `kh_stool_2` | Counter Stool 2 | `prop_stool_round_wood` | `(-11.3, 12.0)` | `0.75x0.75` | True | `seating` |
| `kh_stool_3` | Counter Stool 3 | `prop_stool_round_wood` | `(-11.3, 13.8)` | `0.75x0.75` | True | `seating` |
| `kh_stool_4` | Counter Stool 4 | `prop_stool_round_wood` | `(-11.3, 15.6)` | `0.75x0.75` | True | `seating` |
| `kh_rug_lounge` | Library Lounge Rug | `limezu_rug_ornate_red` | `(-16.4, 14.3)` | `2.9x2.3` | True | `rug` |
| `kh_armchair_mauve` | Plum Reading Armchair | `prop_chair_lounge_blue` | `(-16.8, 14.35)` | `1.2x1.38` | True | `rest` |
| `kh_lamp_lounge` | Reading Floor Lamp | `limezu_lamp_floor_red` | `(-18.0, 14.2)` | `0.85x1.35` | True | `decor` |
| `kh_companion_npc` | Research Archivist | `coworker_b` | `(-15.3, 13.45)` | `1.85x1.85` | False | `npc` |
| `kh_south_term` | South Catalog Terminal | `p2_office_desk_laptop` | `(-15.4, 15.95)` | `2.5x1.25` | True | `telemetry` |
| `kh_chamfer_fern1` | Chamfer Window Fern 1 | `prop_plant_terracotta_fern` | `(-21.0, 13.6)` | `0.85x1.05` | True | `decor` |
| `kh_chamfer_fern2` | Chamfer Window Leaf 2 | `prop_plant_broadleaf` | `(-19.8, 14.8)` | `0.85x1.05` | True | `decor` |
| `kh_plant_ne` | Ficus East Library | `prop_plant_ficus_tall` | `(-10.5, 7.6)` | `1.15x1.75` | True | `decor` |

## Meeting Room (`meeting_room`) — 18 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `mr_strategy_screen` | Strategy Chart Wall Display | `p2_meeting_screen` | `(-0.05, 5.45)` | `3.2x1.5` | True | `telemetry` |
| `mr_whiteboard` | Strategy Whiteboard | `prop_whiteboard_sprint` | `(-2.9, 5.45)` | `1.5x1.25` | True | `wall_art` |
| `mr_conf_table` | Walnut Boardroom Conference Table | `p2_meeting_table` | `(-0.05, 7.8)` | `4.6x2.25` | True | `meeting` |
| `mr_chair_n1` | Boardroom Chair N1 | `prop_chair_swivel_south` | `(-1.45, 6.55)` | `0.85x0.95` | True | `seating` |
| `mr_chair_n2` | Boardroom Chair N2 | `prop_chair_swivel_south` | `(0.0, 6.55)` | `0.85x0.95` | True | `seating` |
| `mr_chair_n3` | Boardroom Chair N3 | `prop_chair_swivel_south` | `(1.45, 6.55)` | `0.85x0.95` | True | `seating` |
| `mr_chair_s1` | Boardroom Chair S1 | `prop_chair_swivel_north` | `(-1.45, 9.08)` | `0.85x0.95` | True | `seating` |
| `mr_chair_s2` | Boardroom Chair S2 | `prop_chair_swivel_north` | `(0.0, 9.08)` | `0.85x0.95` | True | `seating` |
| `mr_chair_s3` | Boardroom Chair S3 | `prop_chair_swivel_north` | `(1.45, 9.08)` | `0.85x0.95` | True | `seating` |
| `mr_chair_w` | Boardroom Chair West | `prop_chair_swivel_east` | `(-2.65, 7.8)` | `0.85x0.95` | True | `seating` |
| `mr_chair_e` | Boardroom Chair East | `prop_chair_swivel_west` | `(2.55, 7.8)` | `0.85x0.95` | True | `seating` |
| `mr_npc_lead` | Strategy Lead Attendee | `coworker_c` | `(-1.45, 6.48)` | `1.8x1.8` | False | `npc` |
| `mr_panel_w` | AV Rack West | `prop_server_rack_small` | `(-4.45, 7.25)` | `0.85x1.7` | True | `telemetry` |
| `mr_panel_e` | Pinned Agenda Board East | `prop_corkboard_pinned` | `(4.35, 7.25)` | `1.3x1.5` | True | `wall_art` |
| `mr_ficus_nw` | Corner Ficus NW | `prop_plant_ficus_tall` | `(-4.35, 3.6)` | `1.15x1.75` | True | `decor` |
| `mr_ficus_ne` | Corner Ficus NE | `prop_plant_ficus_tall` | `(4.25, 3.6)` | `1.15x1.75` | True | `decor` |
| `mr_ficus_sw` | Corner Monstera SW | `limezu_potted_monstera_plant` | `(-4.35, 10.4)` | `0.95x1.55` | True | `decor` |
| `mr_ficus_se` | Corner Monstera SE | `limezu_potted_monstera_plant` | `(4.25, 10.4)` | `0.95x1.55` | True | `decor` |

## AI Club Lounge (`ai_club`) — 25 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `ac_neon_sign` | AI CLUB Purple Neon Sign | `ai_club_neon` | `(20.6, 6.75)` | `3.6x3.6` | True | `branding` |
| `ac_water_cooler` | Club Water Cooler | `prop_water_cooler_dispenser` | `(9.25, 6.65)` | `0.9x1.55` | True | `amenity` |
| `ac_fridge_nw` | Beverage Vending Machine | `prop_vending_snack` | `(11.0, 6.55)` | `1.65x1.7` | True | `amenity` |
| `ac_espresso_bar` | Artisan Espresso Coffee Bar | `p2_espresso_bar` | `(14.0, 6.65)` | `3.2x1.7` | True | `amenity` |
| `ac_bar_stool_1` | Espresso Stool 1 | `prop_stool_round_wood` | `(13.1, 7.75)` | `0.72x0.72` | True | `seating` |
| `ac_bar_stool_2` | Espresso Stool 2 | `prop_stool_round_wood` | `(14.8, 7.75)` | `0.72x0.72` | True | `seating` |
| `ac_bookshelf_n` | Club Boardgame & Vinyl Rack | `limezu_credenza_open_books` | `(17.4, 6.55)` | `1.85x1.85` | True | `storage` |
| `ac_arcade_w1` | Retro Arcade Cabinet West 1 | `p2_arcade_blue` | `(9.45, 9.7)` | `1.3x2.0` | True | `recreation` |
| `ac_arcade_w2` | Retro Arcade Cabinet West 2 | `p2_arcade_pink` | `(9.45, 12.1)` | `1.3x2.0` | True | `recreation` |
| `ac_arcade_e1` | Retro Arcade Cabinet East 1 | `p2_arcade_gold` | `(23.15, 9.7)` | `1.3x2.0` | True | `recreation` |
| `ac_arcade_e2` | Retro Arcade Cabinet East 2 | `p2_arcade_blue` | `(23.15, 12.1)` | `1.3x2.0` | True | `recreation` |
| `ac_rug_lounge` | Club Velvet Lounge Rug | `limezu_rug_ornate_red` | `(15.1, 11.2)` | `3.8x3.0` | True | `rug` |
| `ac_sofa_burgundy` | Club Velvet Burgundy Sofa | `limezu_sofa_burgundy` | `(12.25, 10.65)` | `2.15x1.75` | True | `rest` |
| `ac_game_table` | Club Illuminated Holo Game Table | `p2_ai_club_game_table` | `(15.1, 10.85)` | `2.6x2.0` | True | `recreation` |
| `ac_dj_counter` | Blue Lounge DJ Counter | `p2_ai_club_dj_counter` | `(19.7, 9.9)` | `3.1x2.1` | True | `recreation` |
| `ac_pool_table` | Championship Billiards Table | `p2_pool_table` | `(15.2, 14.65)` | `4.1x2.15` | True | `recreation` |
| `ac_sofa_east` | South Lounge Blue Sofa | `limezu_sofa_slate_blue` | `(19.8, 14.3)` | `2.5x1.5` | True | `rest` |
| `ac_shelf_sw` | Club Lounge Media Shelf SW | `limezu_bookshelf_walnut_b` | `(9.6, 14.6)` | `1.85x1.95` | True | `storage` |
| `ac_lamp_e` | Lounge Ambient Blue Lamp | `limezu_lamp_floor_blue` | `(21.6, 13.7)` | `0.85x1.35` | True | `decor` |
| `ac_npc_bot` | AI Club Bot Host | `p2_ai_bot_npc` | `(17.15, 9.85)` | `1.45x1.45` | False | `npc` |
| `ac_npc_w` | Club Guest West | `coworker_d` | `(12.2, 12.9)` | `1.85x1.85` | False | `npc` |
| `ac_npc_player` | Billiards Player | `coworker_a` | `(15.2, 13.35)` | `1.85x1.85` | False | `npc` |
| `ac_plant_nw` | Club Ficus NW | `prop_plant_ficus_tall` | `(9.15, 4.6)` | `1.15x1.75` | True | `decor` |
| `ac_plant_ne` | Club Tall Palm NE | `limezu_plant_palm_tall` | `(22.8, 4.7)` | `1.3x1.9` | True | `decor` |
| `ac_plant_se` | Club Monstera SE | `limezu_potted_monstera_plant` | `(18.0, 15.6)` | `0.95x1.55` | True | `decor` |

## Reception (`reception`) — 13 objects
| ID | Name | Asset | Pos `(X, Z)` | Size `(W x H)` | Movable | Role |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `rec_back_wall` | Reception Gallery & Boxwoods | `p2_reception_back_wall` | `(-0.02, 14.15)` | `4.1x1.3` | True | `wall_art` |
| `rec_desk_arc` | Crescent Greeting Counter | `p2_reception_crescent` | `(-0.02, 16.05)` | `5.8x2.8` | True | `workstation:receptionist` |
| `rec_chair` | Concierge Swivel Chair | `prop_chair_swivel_south` | `(-0.02, 15.25)` | `0.9x1.0` | True | `seating` |
| `rec_npc` | Front Desk Concierge | `receptionist` | `(-0.02, 15.25)` | `1.9x1.9` | False | `npc` |
| `rec_floor_medallion` | Atelier Shield Emblem (Floor) | `reception_floor_medallion` | `(-0.02, 18.45)` | `2.2x2.2` | False | `floor_art` |
| `rec_urn_w` | Lobby Ceramic Urn West | `limezu_urn_ceramic_a` | `(-3.45, 14.55)` | `0.85x0.95` | True | `decor` |
| `rec_urn_e` | Lobby Ceramic Urn East | `limezu_urn_ceramic_b` | `(3.45, 14.55)` | `0.85x0.95` | True | `decor` |
| `rec_urn_planter_w` | Entrance Ficus West | `prop_plant_ficus_tall` | `(-4.6, 14.5)` | `1.12x1.85` | True | `decor` |
| `rec_urn_planter_e` | Entrance Ficus East | `prop_plant_ficus_tall` | `(4.55, 14.5)` | `1.12x1.85` | True | `decor` |
| `rec_bench_w` | Visitor Waiting Chair West | `prop_chair_lounge_right` | `(-4.7, 17.2)` | `0.98x1.14` | True | `rest` |
| `rec_bench_e` | Visitor Waiting Chair East | `prop_chair_lounge_left` | `(4.65, 17.2)` | `0.98x1.14` | True | `rest` |
| `rec_shrub_sw` | Step Monstera West | `limezu_potted_monstera_plant` | `(-4.65, 18.85)` | `0.95x1.5` | True | `decor` |
| `rec_shrub_se` | Step Monstera East | `limezu_potted_monstera_plant` | `(4.6, 18.85)` | `0.95x1.5` | True | `decor` |
