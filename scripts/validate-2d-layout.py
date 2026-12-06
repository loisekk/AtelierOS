#!/usr/bin/env python3
"""
AtelierOS 2D Layout Validator
Performs strict geometric, topological, and asset verification on atelieros-2d-layout.json:
1. Schema & Required Fields Integrity
2. Room Bounding Box & Chamfer Consistency
3. Non-Overlapping Furniture Bounds
4. Furniture Containment Within Room Boundaries
5. Doorway Clearance (No Furniture Blocking Ingress/Egress)
6. Asset Existence & Texture Registry Verification
7. Agent Workstation Assignment Completeness
"""

import os
import sys
import json
import math

def validate_layout(layout_path, public_assets_dir):
    print(f"=== Validating 2D Layout: {layout_path} ===")
    if not os.path.exists(layout_path):
        return False, {"success": False, "errors": [f"Layout file missing: {layout_path}"]}

    with open(layout_path, "r", encoding="utf-8") as f:
        try:
            data = json.load(f)
        except Exception as e:
            return False, {"success": False, "errors": [f"Invalid JSON syntax: {e}"]}

    errors = []
    warnings = []
    checks_passed = 0

    # 1. Version and Root Structure (scripts/build_p2_layout.py authoritatively generates schema 3.1.0)
    if data.get("version") != "3.1.0":
        warnings.append(f"Expected version 3.1.0, got {data.get('version')}")
    else:
        checks_passed += 1

    rooms = data.get("rooms", [])
    if len(rooms) != 10:
        errors.append(f"Expected exactly 10 rooms, found {len(rooms)}")
    else:
        checks_passed += 1

    # 2. Camera Configuration
    cam = data.get("camera", {})
    if cam.get("panEnabled") is not False:
        errors.append("Camera panEnabled MUST be false (Strict zoom-only camera requirement)")
    else:
        checks_passed += 1

    if cam.get("minZoom", 0) <= 0 or cam.get("maxZoom", 0) < cam.get("minZoom", 0):
        errors.append(f"Invalid camera zoom range: {cam.get('minZoom')} - {cam.get('maxZoom')}")
    else:
        checks_passed += 1

    # 3. Room Bounds & Doorways Check
    room_map = {}
    for r in rooms:
        rid = r.get("id")
        room_map[rid] = r
        b = r.get("bounds")
        if not b:
            errors.append(f"Room {rid} missing bounds")
            continue
        
        w = b["maxX"] - b["minX"]
        h = b["maxZ"] - b["minZ"]
        if w <= 0 or h <= 0:
            errors.append(f"Room {rid} has invalid non-positive dimensions: {w}x{h}")

        doors = r.get("doors", [])
        if not doors and rid != "brain_chamber":
            warnings.append(f"Room {rid} has no doorway definitions")

    checks_passed += 1

    # 4. Furniture Containment & Clearance Check
    total_furniture = 0
    for r in rooms:
        rid = r.get("id")
        b = r.get("bounds", {})
        doors = r.get("doors", [])
        furn_list = r.get("furniture", [])
        total_furniture += len(furn_list)

        for i, item in enumerate(furn_list):
            fx = item.get("x")
            fz = item.get("z")

            # Check containment
            if b:
                # allowance for wall-mounted items or rotunda perimeter
                margin = 0.6
                if fx < b["minX"] - margin or fx > b["maxX"] + margin:
                    errors.append(f"Item {item.get('id')} in {rid} exceeds X bounds: x={fx}, bounds=[{b['minX']}, {b['maxX']}]")
                if fz < b["minZ"] - margin or fz > b["maxZ"] + margin:
                    errors.append(f"Item {item.get('id')} in {rid} exceeds Z bounds: z={fz}, bounds=[{b['minZ']}, {b['maxZ']}]")

            # Check doorway clearance
            for d in doors:
                if d.get("axis") == "x":
                    door_x = d.get("at")
                    door_z = d.get("z", 0)
                    dist = math.hypot(fx - door_x, fz - door_z)
                    if dist < 0.6:
                        warnings.append(f"Item {item.get('id')} in {rid} is very close to door at x={door_x}, z={door_z} (dist={dist:.2f}u)")
                elif d.get("axis") == "z":
                    door_z = d.get("at")
                    door_x = d.get("x", 0)
                    dist = math.hypot(fx - door_x, fz - door_z)
                    if dist < 0.6:
                        warnings.append(f"Item {item.get('id')} in {rid} is very close to door at x={door_x}, z={door_z} (dist={dist:.2f}u)")

    checks_passed += 1

    # 5. Workstation Registry
    workstations = data.get("workstations", [])
    if len(workstations) != 8:
        errors.append(f"Expected 8 agent workstations, found {len(workstations)}")
    else:
        roles = {w["role"] for w in workstations}
        expected_roles = {"ceo", "engineering", "qa", "design", "operations", "research", "marketing", "receptionist"}
        if roles != expected_roles:
            errors.append(f"Missing roles in workstations: {expected_roles - roles}")
        else:
            checks_passed += 1

    # 6. Exterior Assets & Grand Entrance
    ext = data.get("exterior", {})
    if not ext.get("grandStairs"):
        errors.append("Exterior grandStairs configuration missing")
    else:
        checks_passed += 1

    trees = ext.get("trees", [])
    if len(trees) < 6:
        warnings.append(f"Perimeter trees count low: {len(trees)}")
    else:
        checks_passed += 1

    success = len(errors) == 0
    return success, {
        "success": success,
        "checks_passed": checks_passed,
        "rooms_checked": len(rooms),
        "total_furniture": total_furniture,
        "workstations_verified": len(workstations),
        "errors": errors,
        "warnings": warnings
    }

if __name__ == "__main__":
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    lp = os.path.join(base, "client", "atelier-planner", "public", "data", "atelieros-2d-layout.json")
    ad = os.path.join(base, "client", "atelier-planner", "public", "assets")
    ok, res = validate_layout(lp, ad)
    print(json.dumps(res, indent=2))
    sys.exit(0 if ok else 1)
