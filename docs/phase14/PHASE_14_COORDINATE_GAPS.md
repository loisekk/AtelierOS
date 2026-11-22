# Phase 14.0 — Spatial Gaps and Reconciliation Report
**AtelierOS Live AI Company Headquarters**

---

## 1. Identified Spatial Discrepancies & Resolutions

### Discrepancy 1: Historical 182-Item Reference vs Live 185-Item Array
- **Finding:** Historical documentation cited 182 placed items. The live `userDefaultLayout.ts` array contains 185 items.
- **Root Cause:** In Phase 14 v4.2.2, 2 `projector_screen` items (in Showcase and Home Workspace) were promoted from hardcoded procedural meshes into placed layout entries, and 1 wall screen was adjusted.
- **Resolution:** The live 185-item census is adopted as authoritative truth.

### Discrepancy 2: Merged Tripo GLB Structural Meshes
- **Finding:** The building's walls, exterior facade, rotunda archways, and outdoor staircases are baked into a single merged mesh named `tripo_node_*`. They do not possess independent semantic object nodes in Three.js.
- **Resolution:** Architectural bounds were determined by raycast perimeter probes and vertex-paint height splits (`SpatialConfig.ts` bounds). The modular tilesets (`wall_tileset.png` and `floor_tileset.png`) replicate these structural contours without mutating the merged mesh.

### Discrepancy 3: Dual Facing Conventions (Furniture vs Chairs)
- **Finding:** Desks, sofas, screens, and shelves face $+Z$ at rotation $0$ (user side facing $+Z$). Independent chairs (`type: 'chair'`) face $-Z$ at rotation $0$ (front facing $-Z$).
- **Resolution:** A dedicated facing calculator `deg(d)` vs `degC(d)` in `coords.ts` was validated and is documented in the manifest. Seated agents face their monitors ($180^circ$ opposite to desk sitter-side yaw).

### Discrepancy 4: Conference Table Integrated Chairs vs Standalone Chairs
- **Finding:** The `conference_table` catalog item ($4.6	ext{m} 	imes 1.7	ext{m}$) contains 8 baked-in chair meshes in its 3D model.
- **Resolution:** The 2D pixel asset for conference tables includes the 8 perimeter seats in its composite sprite. No additional duplicate chair sprites are spawned at conference tables, preventing sprite stacking.

### Discrepancy 5: Raised Rotunda Dais Elevation (`dy = +0.73m`)
- **Finding:** The CEO Brain Core stands on an elevated circular stone dais ($R approx 4.7	ext{m}$, $+0.73	ext{m}$ above floor slab). The 8 orbiting chairs carry `dy: 0.73`.
- **Resolution:** Both the dais platform and chair offsets are recorded in the census manifest and visually rendered with concentric stone dais steps and depth shadows in the 2D view.

---

## 2. Unresolved / Approximate Spatial Features

1. **Exterior Garden Foliage:** Trees and hedges outside the building footprint ($X < -23.5$ and $X > 23.5$) are decorative canvas borders. They do not possess raycast collision geometry in the simulation.
2. **Ceiling Sconces and Pendants:** Light fixtures carry $Y$-elevations ($2.8	ext{m} - 3.5	ext{m}$). In top-down orthographic 2D, they are rendered in the lighting/effects overlay layer at depth 4.
