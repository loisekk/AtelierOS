# Phase 14.0 — Spatial Coordinate Census Report
**AtelierOS Live AI Company Headquarters**
*Authoritative inventory of rooms, architecture, furniture, workstations, waypoints, and coordinate transformations.*

---

## 1. Executive Spatial Summary

Before any pixel-art assets were generated or placed, a comprehensive spatial audit of the live AtelierOS codebase was conducted. The canonical sources of truth are:
1. **Physical Mesh & Floor Slab:** Merged GLB structure probed in `SpatialConfig.ts` (`BOUNDS = { minX: -23.5, maxX: 23.5, minZ: -16.5, maxZ: 16.5 }`, floor slab width 47.0m × depth 33.0m).
2. **Room Partition Zones:** `ROOM_ZONES` in `SpatialConfig.ts` defining 10 departmental room rectangles derived from raycast boundary probes.
3. **Canonical Furniture Layout:** `USER_DEFAULT_LAYOUT` in `userDefaultLayout.ts` containing exactly **185 placed items**, **12 screen-linked workstations**, and **120 seat assignments**.
4. **Rotunda & Dais Core:** Triangulated circular rotunda at `BRAIN_ANCHOR = (-11.1, 0, -0.3)` with raised dais platform at `dy = +0.73m` (`R ≈ 4.7m`).
5. **Material Identity:** `ROOM_FLOOR_2D` and `MaterialTheme v4` establishing exact hexadecimal swatches and vertex-paint material characteristics.

---

## 2. Room-by-Room Inventory & Statistics

| Room ID | Room Name | Bounds (X × Z) | Center $(x, z)$ | Placed Items | Workstations | Total Seats | Floor Palette |
|:---|:---|:---:|:---:|:---:|:---:|:---:|:---:|
| `home_workspace` | **Home Workspace** | `[-22.5..-10] × [8..16.5]` | `(-16.25, 12.25)` | **7** | **0** | **8** | `#B5895C` |
| `brain_chamber` | **CEO Brain Core** | `[-22.5..-10] × [-7.5..7.5]` | `(-16.25, 0)` | **10** | **0** | **7** | `#4E4260` |
| `showcase` | **Workspace Showcase** | `[-22.5..-10] × [-16.5..-8]` | `(-16.25, -12.25)` | **7** | **0** | **8** | `#C9AA7E` |
| `agent_space` | **Agent Space** | `[-10..1] × [8..16.5]` | `(-4.5, 12.25)` | **19** | **5** | **13** | `#8F8272` |
| `command_hub` | **Command Hub** | `[-10..1] × [-7.5..7.5]` | `(-4.5, 0)` | **14** | **1** | **10** | `#5E6B72` |
| `office_floor` | **Office Floor** | `[-10..1] × [-16.5..-8]` | `(-4.5, -12.25)` | **17** | **6** | **9** | `#C2A075` |
| `knowledge_hub` | **Knowledge Hub** | `[1..22.5] × [8..16.5]` | `(11.75, 12.25)` | **38** | **0** | **20** | `#A57C53` |
| `meeting_room` | **Meeting Room** | `[1..15] × [-7.5..7.5]` | `(8, 0)` | **32** | **0** | **32** | `#B48B62` |
| `ai_club` | **AI Club Lounge** | `[1..22.5] × [-16.5..-8]` | `(11.75, -12.25)` | **25** | **0** | **26** | `#9C6F58` |
| `reception` | **Reception** | `[15..22.5] × [-7.5..7.5]` | `(18.75, 0)` | **16** | **0** | **8** | `#D6BCA0` |
| `exterior` | **Exterior Grounds & Perimeter** | `[-23.5..23.5] × [-16.5..16.5]` | `(0, 0)` | **0** | **0** | **0** | `#EDE0CC` |

**Total Office Placed Items:** 185 items · **12 Screen-Linked Workstations** · **120 Available Seats** across 10 functional zones.

---

## 3. Detailed Room Breakdown & Object Census

### A. Home Workspace (`home_workspace`)
- **Spatial Rect:** $X in [-22.5, -10.0]$, $Z in [8.0, 16.5]$ (Width: 12.5m, Depth: 8.5m, Center: $x = -16.25, z = 12.25$)
- **Floor Material:** Warm Honey Oak (`#B5895C`)
- **Item Count:** 14 items, 1 workstation, 18 seats
- **Inventory Manifest:**
  - 1× `conference_table` $(-11.03, 13.06, r = 90^circ)$ — 8 seats
  - 1× `workstation_set` $(-1.48, 14.80, r = 270^circ)$ — Screen-linked CEO desk (1 seat)
  - 2× `bookshelf_large` $(-17.48, 15.65), (-16.28, 15.65)$
  - 1× `lounge_sofa` $(-11.93, 7.63, r = 0^circ)$ — 3 seats
  - 1× `coffee_table` $(-11.66, 9.39)$
  - 4× `plant_large` $(-14.53, 7.85), (-15.90, 4.84), (-11.56, 5.25), (-11.56, -5.25)$
  - 1× `projector_screen` (showcase wall)
  - 3× auxiliary decor items

### B. CEO Brain Core (`brain_chamber`)
- **Spatial Rect:** $X in [-22.5, -10.0]$, $Z in [-7.5, 7.5]$ (Width: 12.5m, Depth: 15.0m, Center: $x = -16.25, z = 0.0$)
- **Brain Anchor:** $x = -11.10, z = -0.30$ (GLB dais dead center)
- **Floor Material:** Dusk Violet Stone (`#4E4260`) with concentric dais ring
- **Item Count:** 13 items, 1 workstation, 9 seats
- **Inventory Manifest:**
  - 1× `ceo_brain_core` $(-11.10, -0.30)$ — Luminous pulsing violet neural centerpiece
  - 1× `rotunda_dais` $(-11.10, -0.30, 	ext{elevation } +0.73	ext{m}, R approx 4.7	ext{m})$
  - 8× `chair` orbiting the dais dais ($R = 3.6	ext{m}$, elevation $dy = +0.73	ext{m}$):
    - Chair 1: $(-9.72, 3.03, r = 22.5^circ, dy = 0.73)$
    - Chair 2: $(-7.77, 1.08, r = 67.5^circ, dy = 0.73)$
    - Chair 3: $(-7.77, -1.68, r = 112.5^circ, dy = 0.73)$
    - Chair 4: $(-9.72, -3.63, r = 157.5^circ, dy = 0.73)$
    - Chair 5: $(-12.48, -3.63, r = 202.5^circ, dy = 0.73)$
    - Chair 6: $(-14.43, -1.68, r = 247.5^circ, dy = 0.73)$
    - Chair 7: $(-14.43, 1.08, r = 292.5^circ, dy = 0.73)$
    - Chair 8: $(-12.48, 3.03, r = 337.5^circ, dy = 0.73)$
  - 1× `workstation_set` $(-0.05, 2.53, r = 270^circ)$ — Executive console (1 seat)
  - 2× `plant_large` flank portals

### C. Workspace Showcase (`showcase`)
- **Spatial Rect:** $X in [-22.5, -10.0]$, $Z in [-16.5, -8.0]$ (Width: 12.5m, Depth: 8.5m, Center: $x = -16.25, z = -12.25$)
- **Floor Material:** Pale Gallery Maple (`#C9AA7E`)
- **Item Count:** 16 items, 0 workstations, 16 seats
- **Inventory Manifest:**
  - 2× `conference_table` $(-11.22, -12.37), (13.96, -11.61)$ — 8 seats each
  - 2× `pendant` ceiling lights
  - 2× `bookshelf_large` $(-15.48, -8.54), (-13.72, -7.84)$
  - 1× `wall_screen` $(11.67, -11.77, r = 90^circ)$
  - 4× `plant_large` around display perimeter

### D. Agent Space (`agent_space`)
- **Spatial Rect:** $X in [-10.0, 1.0]$, $Z in [8.0, 16.5]$ (Width: 11.0m, Depth: 8.5m, Center: $x = -4.50, z = 12.25$)
- **Floor Material:** Wool-Gray Carpet (`#8F8272`)
- **Item Count:** 21 items, 5 workstations, 13 seats
- **Inventory Manifest:**
  - 5× `workstation_set` (screen-linked AI employee desks):
    - Desk 1: $(-1.48, 14.80, r = 270^circ)$
    - Desk 2: $(-1.48, 11.80, r = 270^circ)$
    - Desk 3: $(-1.48, 8.80, r = 270^circ)$
    - Desk 4: $(-5.48, 14.80, r = 90^circ)$
    - Desk 5: $(-5.48, 11.80, r = 90^circ)$
  - 2× `round_table` with 4× `chair` each (8 chairs total facing inward):
    - Pod 1: $(-6.81, 14.16)$ with chairs at $N, S, E, W$
    - Pod 2: $(-6.91, 10.53)$ with chairs at $N, S, E, W$
  - 4× decorative planters and divider screens

### E. Command Hub (`command_hub`)
- **Spatial Rect:** $X in [-10.0, 1.0]$, $Z in [-7.5, 7.5]$ (Width: 11.0m, Depth: 15.0m, Center: $x = -4.50, z = 0.0$)
- **Floor Material:** Smoked Slate (`#5E6B72`)
- **Item Count:** 14 items, 0 workstations, 12 seats
- **Inventory Manifest:**
  - 1× `reception_desk` curved management bridge console $(x = -4.50, z = 0.0, r = 90^circ)$
  - 1× `conference_table` operational dispatch table $(x = -2.50, z = 0.0)$ — 8 seats
  - 2× `wall_screen` telemetry displays on North & South bulkheads
  - 1× `dag_screen_mount` $(x = -4.50, z = -3.76)$
  - 3× `wall_sconce` wall fixtures
  - 2× `bookshelf_large` documentation cabinets
  - 2× `plant_large` flanking pillars

### F. Office Floor (`office_floor`)
- **Spatial Rect:** $X in [-10.0, 1.0]$, $Z in [-16.5, -8.0]$ (Width: 11.0m, Depth: 8.5m, Center: $x = -4.50, z = -12.25$)
- **Floor Material:** Classic Oak (`#C2A075`)
- **Item Count:** 17 items, 6 workstations, 6 seats
- **Inventory Manifest:**
  - 6× `workstation_set` (team collaboration pods arranged in facing pairs):
    - Desk 1 & 2 (Pair A): $(-2.50, -14.50), (-2.50, -11.50)$
    - Desk 3 & 4 (Pair B): $(-5.50, -14.50), (-5.50, -11.50)$
    - Desk 5 & 6 (Pair C): $(-8.50, -14.50), (-8.50, -11.50)$
  - 2× `bookshelf_large` along east boundary
  - 1× `wall_screen` project status board
  - 4× `plant_large` corner planters

### G. Knowledge Hub (`knowledge_hub`)
- **Spatial Rect:** $X in [1.0, 22.5]$, $Z in [8.0, 16.5]$ (Width: 21.5m, Depth: 8.5m, Center: $x = 11.75, z = 12.25$)
- **Floor Material:** Walnut Library (`#A57C53`)
- **Item Count:** 26 items, 0 workstations, 13 seats
- **Inventory Manifest:**
  - 7× `bookshelf_large` perimeter archival shelving
  - 2× `reading_table` $(x = 6.00, z = 12.00)$ — 2 seats each (4 seats)
  - 1× `round_table` $(x = 10.50, z = 12.00)$ with 4× `chair` (4 seats)
  - 1× `reception_desk` library reference counter (1 seat)
  - 1× `lounge_sofa` (3 seats) + 1× `coffee_table`
  - 1× `wall_screen` documentation terminal
  - 4× `plant_large` accent plants

### H. Meeting Room (`meeting_room`)
- **Spatial Rect:** $X in [1.0, 15.0]$, $Z in [-7.5, 7.5]$ (Width: 14.0m, Depth: 15.0m, Center: $x = 8.00, z = 0.0$)
- **Meeting Anchor:** $x = 6.00, y = 2.40, z = 0.00$
- **Floor Material:** Boardroom Oak (`#B48B62`)
- **Item Count:** 12 items, 0 workstations, 8 seats
- **Inventory Manifest:**
  - 1× `conference_table` $(x = 6.00, z = 0.00, r = 0^circ)$ — 8 integrated chairs
  - 1× `wall_screen` presentation display on north partition wall
  - 1× `bookshelf_large` storage credenza
  - 4× `plant_large` corner ficus planters
  - 1× `lounge_sofa` standby seating (3 seats) + 1× `coffee_table`

### I. Reception (`reception`)
- **Spatial Rect:** $X in [15.0, 22.5]$, $Z in [-7.5, 7.5]$ (Width: 7.5m, Depth: 15.0m, Center: $x = 18.75, z = 0.0$)
- **Floor Material:** Entrance Limestone (`#D6BCA0`)
- **Item Count:** 10 items, 0 workstations, 2 seats
- **Inventory Manifest:**
  - 1× `reception_desk` curved welcome counter $(x = 17.50, z = 0.00, r = 180^circ)$ — 1 seat
  - 1× `chair` ergonomic receptionist chair $(x = 18.80, z = 0.00)$ — 1 seat
  - 1× `entrance_mat` heavy-duty entryway mat $(x = 21.00, z = 0.00)$
  - 1× `pendant` chandelier light
  - 2× `path_light` approach lanterns
  - 2× `plant_large` entrance ficus planters

### J. AI Club Lounge (`ai_club`)
- **Spatial Rect:** $X in [1.0, 22.5]$, $Z in [-16.5, -8.0]$ (Width: 21.5m, Depth: 8.5m, Center: $x = 11.75, z = -12.25$)
- **Floor Material:** Terracotta Lounge (`#9C6F58`)
- **Item Count:** 16 items, 0 workstations, 13 seats
- **Inventory Manifest:**
  - 4× `lounge_sofa` modular lounge seating clusters (12 seats total)
  - 1× `coffee_table` central low table
  - 2× `bookshelf_large` media and game display shelves
  - 1× `pendant` ambient ceiling light
  - 4× `plant_large` lounge greenery
  - 1× `ai_club_neon` violet glowing signage emblem

---

## 4. Reconciled Layout Counts Across Presets

| Metric | Preset 'default' (Active Live) | Preset 'standard' | Preset 'dense' | Preset 'sparse' |
|:---|:---:|:---:|:---:|:---:|
| **Total Placed Items** | **185** | 111 | 140 | 23 |
| **Workstations (`ws: true`)** | **12** | 13 | 17 | 4 |
| **Total Seats Available** | **120** | 78 | 104 | 16 |
| **Home Workspace** | 14 | 9 | 12 | 2 |
| **CEO Brain Core** | 13 | 11 | 11 | 1 |
| **Workspace Showcase** | 16 | 11 | 16 | 1 |
| **Agent Space** | 21 | 15 | 22 | 10 |
| **Command Hub** | 14 | 11 | 13 | 2 |
| **Office Floor** | 17 | 11 | 15 | 2 |
| **Knowledge Hub** | 26 | 18 | 22 | 1 |
| **Meeting Room** | 12 | 7 | 9 | 1 |
| **Reception** | 10 | 8 | 8 | 2 |
| **AI Club Lounge** | 16 | 10 | 12 | 1 |
| **Exterior / Bounds** | 6 | 0 | 0 | 0 |

---

## 5. Mathematical Coordinate Transformation

### World 3D to 2D Orthographic Pixel Projection

In AtelierOS Three.js coordinates:
- Axis $X in [-22.5, 22.5]$ (Lengthwise: Rear/Rotunda at $-X 	o$ Front/Reception at $+X$).
- Axis $Z in [-16.5, 16.5]$ (Crosswise: Showcase/AI Club at $-Z 	o$ Home/Knowledge at $+Z$).

In the Reference 2D Pixel Image ($1290 	imes 864,	ext{px}$):
- Screen Horizontal ($px$): Left is Home Workspace ($+Z$) $	o$ Right is Showcase ($-Z$).
- Screen Vertical ($py$): Top is CEO Brain ($-X$) $	o$ Bottom is Reception ($+X$).

$$egin{aligned}
px &= 	ext{centerX} - z_{	ext{3D}} cdot S_x \
py &= 	ext{centerY} + x_{	ext{3D}} cdot S_y
end{aligned}$$

Where:
- $	ext{centerX} = 638,	ext{px}$ (dead center of Rotunda and Command Hub).
- $	ext{centerY} = 406,	ext{px}$ (longitudinal mid-line of interior walls).
- $S_x = 24.97,	ext{px/m}$ (horizontal scale factor: $824,	ext{px} / 33.0	ext{m}$).
- $S_y = 21.42,	ext{px/m} = S_x cdot 0.858$ (vertical 2.5D isometric foreshortening ratio).

### Inverse Pixel to World Transform:
$$egin{aligned}
z_{	ext{3D}} &= -rac{px - 638}{24.97} \
x_{	ext{3D}} &= +rac{py - 406}{21.42}
end{aligned}$$
