# Reference Geometry & Architectural Analysis Report
**Reference Image:** `AtelierOS Pixel 2d.png`  
**Canvas Viewport Dimensions:** 697 × 696 px  
**Coordinate Mapping Standard:** 1 World Unit = 14 Pixels (Origin at Central Building Center)  
**Date:** November 22, 2026  
**Auditor:** Antigravity Principal Systems Architect

---

## 1. Global Viewport & Building Footprint

Pixel scanning of `AtelierOS Pixel 2d.png` (viewport isolated at `697x696` px) reveals a strictly symmetric, tri-column architectural complex surrounded by an exterior perimeter.

### A. Coordinate Envelope
| Boundary Element | Pixel Range (Reference) | Normalized World Range (1u = 14px) | Size (Units) |
|:---|:---:|:---:|:---:|
| **Canvas Viewport** | $X \in [0, 697]$, $Y \in [0, 696]$ | $X \in [-24.8, 24.3]$, $Z \in [-23.4, 26.2]$ | $49.1 \\times 49.6$ |
| **Building Outer Walls** | $X \in [38, 675]$, $Y \in [56, 600]$ | $X \in [-22.7, 22.7]$, $Z \in [-19.4, 19.4]$ | $45.4 \\times 38.8$ |
| **Building Center** | $(X_c, Y_c) = (356, 328)$ | $(X_w, Z_w) = (0.0, 0.0)$ | Origin |
| **Grand Entrance Stairs** | $X \in [280, 432]$, $Y \in [600, 638]$ | $X \in [-5.4, 5.4]$, $Z \in [19.4, 22.1]$ | $10.8 \\times 2.7$ |
| **Exterior Cobblestone** | $X \in [10, 687]$, $Y \in [10, 686]$ | $X \in [-24.7, 23.6]$, $Z \in [-22.7, 25.5]$ | Full Apron |

### B. Beveled Corner Geometry
The building features 45-degree chamfered corners on its two southern wings:
- **Southwest Corner (Knowledge Hub):** Chamfer runs from $(38, 540)$ to $(90, 598)$, equivalent to world coordinates $(-22.7, 15.1)$ to $(-19.0, 19.3)$.
- **Southeast Corner (AI Club Lounge):** Chamfer runs from $(625, 598)$ to $(675, 540)$, equivalent to world coordinates $(19.2, 19.3)$ to $(22.7, 15.1)$.

---

## 2. Tri-Column Architectural Partitioning

The building is organized into three distinct vertical columns separated by two 28px (2.0 unit) corridors:

### Column 1: West Wing ($X \\in [-22.7, -8.4]$, Width = 14.3 u / 200 px)
1. **Home Workspace (Top):**
   - Pixel: $X \\in [38, 238]$, $Y \\in [56, 230]$
   - World: $X \\in [-22.7, -8.4]$, $Z \\in [-19.4, -7.0]$
   - Area: $14.3 \\times 12.4 = 177.3 \\text{ u}^2$
   - Key Features: Executive mahogany desk, sleeping ginger cat, oak bookcases, blue couch.

2. **Agent Space (Middle):**
   - Pixel: $X \\in [38, 238]$, $Y \\in [232, 390]$
   - World: $X \\in [-22.7, -8.4]$, $Z \\in [-6.6, 4.4]$
   - Area: $14.3 \\times 11.0 = 157.3 \\text{ u}^2$
   - Key Features: 4 workstation pods, dual blade server racks, potted monstera.

3. **Knowledge Hub (Bottom):**
   - Pixel: $X \\in [38, 238]$, $Y \\in [392, 598]$ (with SW chamfer)
   - World: $X \\in [-22.7, -8.4]$, $Z \\in [4.6, 19.4]$
   - Area: $14.3 \\times 14.8 - \\text{chamfer} \\approx 195.0 \\text{ u}^2$
   - Key Features: Tall oak bookshelves, scroll racks, circular research study table, reading chair.

---

### Column 2: Central Core ($X \\in [-6.4, 6.4]$, Width = 12.8 u / 180 px)
1. **CEO Brain Core (Top Rotunda):**
   - Center: $(X_p, Y_p) = (356, 148) \\rightarrow (X_w, Z_w) = (0.0, -12.86)$
   - Outer Stone Wall Radius: $R_{out} = 88 \\text{ px} \\rightarrow 6.28 \\text{ u}$
   - Inner Raised Dais Radius: $R_{in} = 68 \\text{ px} \\rightarrow 4.85 \\text{ u}$
   - Pulsing Core Radius: $R_{core} = 32 \\text{ px} \\rightarrow 2.28 \\text{ u}$
   - Portal: Open south archway facing Command Hub.

2. **Command Hub (Upper-Middle):**
   - Pixel: $X \\in [266, 446]$, $Y \\in [236, 366]$
   - World: $X \\in [-6.4, 6.4]$, $Z \\in [-6.6, 2.7]$
   - Area: $12.8 \\times 9.3 = 119.0 \\text{ u}^2$
   - Key Features: Curved command console, operator chair, telemetry screen array.

3. **Meeting Room (Lower-Middle):**
   - Pixel: $X \\in [266, 446]$, $Y \\in [370, 498]$
   - World: $X \\in [-6.4, 6.4]$, $Z \\in [3.0, 12.1]$
   - Area: $12.8 \\times 9.1 = 116.5 \\text{ u}^2$
   - Key Features: Long boardroom table, 6 executive chairs, wall presentation display.

4. **Reception (Bottom Entrance):**
   - Pixel: $X \\in [266, 446]$, $Y \\in [500, 600]$
   - World: $X \\in [-6.4, 6.4]$, $Z \\in [12.3, 19.4]$
   - Area: $12.8 \\times 7.1 = 90.9 \\text{ u}^2$
   - Key Features: Semicircular greeting counter at $(0.0, 16.5)$, entrance lamps, south double doors.

---

### Column 3: East Wing ($X \\in [8.4, 22.7]$, Width = 14.3 u / 201 px)
1. **Workspace Showcase (Top):**
   - Pixel: $X \\in [474, 675]$, $Y \\in [56, 230]$
   - World: $X \\in [8.4, 22.7]$, $Z \\in [-19.4, -7.0]$
   - Area: $14.3 \\times 12.4 = 177.3 \\text{ u}^2$
   - Key Features: Demonstration displays, presentation easel, showcase tables, retro arcade.

2. **Office Floor (Middle):**
   - Pixel: $X \\in [474, 675]$, $Y \\in [232, 390]$
   - World: $X \\in [8.4, 22.7]$, $Z \\in [-6.6, 4.4]$
   - Area: $14.3 \\times 11.0 = 157.3 \\text{ u}^2$
   - Key Features: 4 team desks with dual monitors, whiteboard, QA and Engineering workstations.

3. **AI Club Lounge (Bottom):**
   - Pixel: $X \\in [474, 675]$, $Y \\in [392, 598]$ (with SE chamfer)
   - World: $X \\in [8.4, 22.7]$, $Z \\in [4.6, 19.4]$
   - Area: $14.3 \\times 14.8 - \\text{chamfer} \\approx 195.0 \\text{ u}^2$
   - Key Features: Espresso coffee bar, purple neon 'AI CLUB' sign, pool table, blue sofas.

---

## 3. Circulation & Corridor Network

- **West Longitudinal Corridor:**
  - Bounds: $X \\in [-8.4, -6.4]$, $Z \\in [-19.4, 19.4]$ (Width = 2.0 u).
  - Connects Home Workspace, Agent Space, and Knowledge Hub directly to the Central Column.
- **East Longitudinal Corridor:**
  - Bounds: $X \\in [6.4, 8.4]$, $Z \\in [-19.4, 19.4]$ (Width = 2.0 u).
  - Connects Showcase, Office Floor, and AI Club Lounge directly to the Central Column.
- **Transverse Doorways:**
  - Every room has a 2.0 u doorway opening leading into its adjacent corridor, located so that no doorway is obstructed by furniture or seated agents.

---

## 4. Exterior Landscaping & Grand Entrance

- **Grand Entrance Stairs:** Symmetrical tiered stone stairs extending south from Reception between $X \\in [-5.4, 5.4]$ and $Z \\in [19.4, 22.1]$.
- **Perimeter Tree Clusters:** 8 dense leafy pixel-art trees positioned symmetrically at corners and outer perimeter.
- **Cobblestone Border:** 2-meter wide stone pavement surrounds the building footprint.
