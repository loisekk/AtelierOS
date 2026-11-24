"""
Phase 3 Layout Reconstructor
Generates canonical client/atelier-planner/public/data/atelieros-2d-layout.json
from reference-object-inventory.json (130 items).
"""
import os
import json

INV_FILE = r"c:\Users\yashb\Desktop\open-agents\research\atelieros-2d\reference-object-inventory.json"
OUT_LAYOUT = r"c:\Users\yashb\Desktop\open-agents\client\atelier-planner\public\data\atelieros-2d-layout.json"

with open(INV_FILE, "r", encoding="utf-8") as f:
    inv = json.load(f)

# Room geometry & doors definitions
ROOM_CONFIGS = {
    "home_workspace": {
        "name": "Home Workspace (CEO Personal Overview)",
        "bounds": {"minX": -22.7, "maxX": -8.4, "minZ": -19.4, "maxZ": -7.0},
        "doors": [{"axis": "x", "at": -8.4, "z": -12.0, "width": 2.0}],
        "floorColor": "#C8946E",
        "floorMaterial": "wood"
    },
    "brain_chamber": {
        "name": "CEO Brain Core (3D Brain & Command Center)",
        "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": -19.4, "maxZ": -7.0},
        "doors": [{"axis": "z", "at": -7.0, "x": 0.0, "width": 4.0}],
        "floorColor": "#2E1C44",
        "floorMaterial": "rotunda"
    },
    "showcase": {
        "name": "Workspace Showcase (Atelier Projects Overview)",
        "bounds": {"minX": 8.4, "maxX": 22.7, "minZ": -19.4, "maxZ": -7.0},
        "doors": [{"axis": "x", "at": 8.4, "z": -12.0, "width": 2.0}],
        "floorColor": "#BA8058",
        "floorMaterial": "wood"
    },
    "agent_space": {
        "name": "Agent Space (Your AI Employees)",
        "bounds": {"minX": -22.7, "maxX": -8.4, "minZ": -6.6, "maxZ": 4.4},
        "doors": [{"axis": "x", "at": -8.4, "z": -1.0, "width": 2.0}],
        "floorColor": "#BE865E",
        "floorMaterial": "wood"
    },
    "command_hub": {
        "name": "Command Hub (Dispatch, Monitor, Control)",
        "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": -6.6, "maxZ": 2.7},
        "doors": [
            {"axis": "z", "at": -6.6, "x": 0.0, "width": 4.0},
            {"axis": "z", "at": 2.7, "x": 0.0, "width": 3.0}
        ],
        "floorColor": "#B88258",
        "floorMaterial": "tile"
    },
    "office_floor": {
        "name": "Office Floor (Co-Workers & Teams)",
        "bounds": {"minX": 8.4, "maxX": 22.7, "minZ": -6.6, "maxZ": 4.4},
        "doors": [{"axis": "x", "at": 8.4, "z": -1.0, "width": 2.0}],
        "floorColor": "#C28C64",
        "floorMaterial": "wood"
    },
    "knowledge_hub": {
        "name": "Knowledge Hub (Company Memory & Docs)",
        "bounds": {"minX": -22.7, "maxX": -8.4, "minZ": 4.6, "maxZ": 19.4},
        "doors": [{"axis": "x", "at": -8.4, "z": 12.0, "width": 2.0}],
        "floorColor": "#B67E54",
        "floorMaterial": "wood"
    },
    "meeting_room": {
        "name": "Meeting Room (Team Meetings & Strategy)",
        "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": 3.0, "maxZ": 12.1},
        "doors": [
            {"axis": "z", "at": 3.0, "x": 0.0, "width": 3.0},
            {"axis": "z", "at": 12.1, "x": 0.0, "width": 3.0}
        ],
        "floorColor": "#C08860",
        "floorMaterial": "wood"
    },
    "ai_club": {
        "name": "AI Club Lounge (Break, Chat & Social)",
        "bounds": {"minX": 8.4, "maxX": 22.7, "minZ": 4.6, "maxZ": 19.4},
        "doors": [{"axis": "x", "at": 8.4, "z": 12.0, "width": 2.0}],
        "floorColor": "#684848",
        "floorMaterial": "carpet"
    },
    "reception": {
        "name": "Reception (Welcome to AtelierOS)",
        "bounds": {"minX": -6.4, "maxX": 6.4, "minZ": 12.3, "maxZ": 19.4},
        "doors": [
            {"axis": "z", "at": 12.3, "x": 0.0, "width": 3.0},
            {"axis": "z", "at": 19.4, "x": 0.0, "width": 4.0}
        ],
        "floorColor": "#DECBB1",
        "floorMaterial": "tile"
    }
}

layout = {
    "version": "2.0.0",
    "metadata": {
        "title": "AtelierOS Master Reference-Accurate 2D Layout",
        "description": "Pixel-accurate 10-room 2D layout reconstructed 1:1 from AtelierOS Pixel 2d reference image",
        "targetResolution": "697x696",
        "worldScalePixelsPerUnit": 14,
        "totalObjects": inv["metadata"]["total_objects"]
    },
    "camera": {
        "fixed": True,
        "panEnabled": False,
        "minZoom": 12,
        "maxZoom": 45,
        "defaultZoom": 20.0,
        "center": {"x": 0.0, "z": 0.0}
    },
    "workstations": [
        {"role": "ceo", "roomId": "home_workspace", "x": -15.55, "z": -12.8, "name": "Executive Desk Chair"},
        {"role": "engineering", "roomId": "agent_space", "x": -18.0, "z": -1.8, "name": "Engineering Pod Chair"},
        {"role": "qa", "roomId": "agent_space", "x": -13.0, "z": -1.8, "name": "QA Pod Chair"},
        {"role": "design", "roomId": "agent_space", "x": -18.0, "z": 3.2, "name": "Design Pod Chair"},
        {"role": "operations", "roomId": "command_hub", "x": 0.0, "z": -0.8, "name": "Dispatch Operator Chair"},
        {"role": "research", "roomId": "knowledge_hub", "x": -15.55, "z": 13.8, "name": "Study Table Chair"},
        {"role": "marketing", "roomId": "office_floor", "x": 18.5, "z": -2.2, "name": "Marketing Desk Chair"},
        {"role": "receptionist", "roomId": "reception", "x": 0.0, "z": 17.2, "name": "Concierge Counter Chair"}
    ],
    "exterior": {
        "grandStairs": {
            "x": 0.0,
            "z": 20.8,
            "width": 10.8,
            "height": 2.8,
            "steps": 4,
            "material": "limestone"
        },
        "cobblestone": {
            "minX": -24.8, "maxX": 24.8,
            "minZ": -23.4, "maxZ": 26.2
        },
        "trees": [
            {"id": "tree_nw_1", "x": -23.0, "z": -21.0, "type": "grove_cluster", "radius": 2.2},
            {"id": "tree_nw_2", "x": -20.5, "z": -22.0, "type": "grove_cluster", "radius": 1.8},
            {"id": "tree_ne_1", "x": 23.0, "z": -21.0, "type": "grove_cluster", "radius": 2.2},
            {"id": "tree_ne_2", "x": 20.5, "z": -22.0, "type": "grove_cluster", "radius": 1.8},
            {"id": "tree_w_1",  "x": -23.5, "z": -1.0,  "type": "grove_cluster", "radius": 2.0},
            {"id": "tree_e_1",  "x": 23.5,  "z": -1.0,  "type": "grove_cluster", "radius": 2.0},
            {"id": "tree_sw_1", "x": -23.0, "z": 21.0,  "type": "grove_cluster", "radius": 2.0},
            {"id": "tree_se_1", "x": 23.0,  "z": 21.0,  "type": "grove_cluster", "radius": 2.0}
        ]
    },
    "corridors": [
        {"id": "corridor_west", "minX": -8.4, "maxX": -6.4, "minZ": -19.4, "maxZ": 19.4},
        {"id": "corridor_east", "minX": 6.4, "maxX": 8.4, "minZ": -19.4, "maxZ": 19.4}
    ],
    "rooms": []
}

for r_id, r_cfg in ROOM_CONFIGS.items():
    r_inv = inv["rooms"].get(r_id, {})
    r_objs = r_inv.get("objects", [])
    
    furniture_list = []
    for obj in r_objs:
        furniture_list.append({
            "id": obj["id"],
            "asset": obj["asset_id"],
            "name": obj["name"],
            "x": obj["world_pos"]["x"],
            "z": obj["world_pos"]["z"],
            "width": obj["world_size"]["w"],
            "height": obj["world_size"]["h"],
            "rotation": obj["rotation"],
            "depth": obj["depth"],
            "role": obj["role"]
        })
        
    layout["rooms"].append({
        "id": r_id,
        "name": r_cfg["name"],
        "bounds": r_cfg["bounds"],
        "doors": r_cfg["doors"],
        "floorColor": r_cfg["floorColor"],
        "floorMaterial": r_cfg["floorMaterial"],
        "furniture": furniture_list
    })

with open(OUT_LAYOUT, "w", encoding="utf-8") as f:
    json.dump(layout, f, indent=2)

print(f"Generated {OUT_LAYOUT} successfully with {len(layout['rooms'])} rooms and {sum(len(r['furniture']) for r in layout['rooms'])} total furniture items.")
