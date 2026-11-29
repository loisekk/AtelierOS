# AtelierOS Starter Workspace v1 — Validation & Comparison Report

**Milestone:** Official Default Starter Workspace (`atelier-starter-v1` v`1.0.0`)  
**Source Export:** `atelier-office-layout-1795937869911.json` (Export v`1.1`, `2026-11-29T07:37:49.911Z`)  
**Workspace Schema Version:** `1` (`DEFAULT_OFFICE_LAYOUT_VERSION = '5.0.0-starter-v1'`)  
**Status:** **PASSED (Production Bundle + Unit/Persistence + Whole-Building Leak Audit)**

---

## 1. Source Export Inventory & Bundled Manifest Fidelity

The customized localhost export (`atelier-office-layout-1795937869911.json`) was validated and compiled via `scripts/build_starter_workspace_v1.ts` into the distributable module `client/atelier-planner/src/data/starter-workspace/`:

- `atelieros-starter-workspace-v1.json` (static ES-bundled manifest, relative asset references only, zero user machine paths)
- `types.ts` (`StarterWorkspaceManifest`, `WorkspaceInitialization`, `PersistedWorkspaceRecord`, `PersistedWorkspaceItem`)
- `starterWorkspaceV1.ts` (`STARTER_WORKSPACE_V1_MANIFEST`, `STARTER_WORKSPACE_V1_FURNITURE`, `STARTER_WORKSPACE_V1_STAFF`, `computeStarterCatalogTotals`, `buildStarterWorkspaceItems`)
- `assetManifest.ts` (`STARTER_V1_REQUIRED_PUBLIC_ASSETS`, `STARTER_V1_CATALOG_TYPES`, `validateStarterWorkspaceManifest`)
- `workspacePersistence.ts` (`loadOrInitializeWorkspace`, `saveWorkspaceItems`, `resetPersistedWorkspaceToStarter`, `resolveActiveWorkspaceId`, `setActiveWorkspaceId`)

### Exact 291-Object Type Breakdown (`ITEM_CATALOG` Computed Totals)

| Catalog Type | Count | Seats Each | Price Each (USD) | Total Seats | Subtotal (USD) | Role Fixture |
|---|---:|---:|---:|---:|---:|---|
| `path_light` | 76 | 0 | $120 | 0 | $9,120 | No |
| `plant` | 53 | 0 | $85 | 0 | $4,505 | No |
| `plant_large` | 24 | 0 | $140 | 0 | $3,360 | No |
| `bookshelf_large` | 23 | 0 | $680 | 0 | $15,640 | No |
| `workstation_set` | 20 | 1 | $950 | 20 | $19,000 | No (`ws: true`) |
| `chair` | 18 | 1 | $95 | 18 | $1,710 | No |
| `pendant` | 17 | 0 | $165 | 0 | $2,805 | No |
| `lounge_sofa` | 12 | 3 | $1,450 | 36 | $17,400 | No |
| `wall_screen` | 6 | 0 | $1,200 | 0 | $7,200 | No |
| `conference_table` | 5 | 8 | $2,400 | 40 | $12,000 | No |
| `round_table` | 5 | 0 | $480 | 0 | $2,400 | No |
| `waiting_bench` | 5 | 3 | $380 | 15 | $1,900 | No |
| `coffee_table` | 4 | 0 | $260 | 0 | $1,040 | No |
| `entrance_mat` | 3 | 0 | $140 | 0 | $420 | No |
| `reading_table` | 2 | 2 | $420 | 4 | $840 | No |
| `archive_server` | 2 | 0 | $2,800 | 0 | $5,600 | No |
| `lounge_chair` | 2 | 1 | $520 | 2 | $1,040 | No |
| `projector_screen` | 2 | 0 | $2,400 | 0 | $4,800 | No |
| `reception_desk` | 1 | 1 | $1,900 | 1 | $1,900 | No (`ws: true`) |
| `filing_cabinet` | 1 | 0 | $310 | 0 | $310 | No |
| `laptop` | 1 | 0 | $180 | 0 | $180 | No |
| `whiteboard` | 1 | 0 | $240 | 0 | $240 | No |
| `command_console` | 1 | 3 | $3,200 | 3 | $3,200 | No (`ws: true`) |
| `ceo_desk` | 1 | 0 | $0 | 0 | $0 | Yes (`CEO`) |
| `frontend_desk` | 1 | 0 | $0 | 0 | $0 | Yes (`Frontend`) |
| `backend_desk` | 1 | 0 | $0 | 0 | $0 | Yes (`Backend`) |
| `qa_desk` | 1 | 0 | $0 | 0 | $0 | Yes (`QA`) |
| `operations_desk` | 1 | 0 | 0 | 0 | $0 | Yes (`Operations`) |
| `research_desk` | 1 | 0 | $0 | 0 | $0 | Yes (`Research`) |
| `receptionist_desk` | 1 | 0 | $0 | 0 | $0 | Yes (`Receptionist`) |
| **Total** | **291** | — | — | **139** | **$116,610** | **284 furniture + 7 role** |

- **Coordinate Bounds:** All 291 placements lie within `BOUNDS` (`X: -16.66 .. +23.50`, `Z: -16.50 .. +16.50`), with `0` missing catalog keys, `0` duplicate IDs, and `0` wall-mask overlaps (`Export items whose center lands in wallMask cell: 0`).
- **Elevation Restoration:** `exportLayout()` omits `dy` (`yOffset`). `build_starter_workspace_v1.ts` restores `dy = BRAIN_DAIS_Y (0.73)` for all `16` items positioned on the raised Brain Core dais (`dist <= 4.65m` around `BRAIN_ANCHOR (-11.1, -0.3)`: 8 chairs, 1 workstation, and 7 perimeter dais plants), while interior items and the Reception Portico Balcony plant `(23.50, -1.86)` sit flush on `WORLD.floorY` (`dy = 0`).
- **Staff Deduplication:** Because the export contains both the `284` furniture items and the `7` role anchors (`idx 167..173` at their customized desk-paired coordinates), `AtelierEngine.applyPersistedWorkspaceItems` seats the `7` staff anchors after registering all `22` manual workstations (`workstation_set` + `command_console` + `reception_desk`), avoiding double-spawning `14` agents via separate `spawnDefaultTeam()`.

---

## 2. Seat & Valuation Reconciliation (`143 / $109,350` Video vs `139 / $116,610` Export)

Rather than hardcoding stale figures, UI HUD totals are computed dynamically from `ITEM_CATALOG`:

1. **Legacy `USER_DEFAULT_LAYOUT` (Screenshot `11:33:07`):** `190` non-role items + `7` spawned role entities = `197` total objects (`146` seats, `$109,620`).
2. **Earlier Screen Recording (`Screen Recording 2026-11-29 114541.mp4`):** Hud read **`143` seats** (`$109,350`), taken partway through live Customize Mode editing (net `-3` seats / `-$270` relative to `146` / `$109,620`, prior to placing the interior corridor/room `path_light` fixtures).
3. **Final JSON Export (`2026-11-29T07:37:49.911Z`, `13:07` IST):** Between the video capture and export, the user removed `-3 workstation_set` (`-3` seats, `-$2,850`), `-4 chair` (`-4` seats, `-$380`), `-2 round_table` (`-$960`), and `-5 plant_large` (`-$700`), and added `+74 path_light` (`+$8,880`), `+32 plant` (`+$2,720`), and `+2 entrance_mat` (`+$280`), yielding the authoritative **`291` objects · `139` seats · `$116,610`** catalog total (`$109,620 + $6,990 = $116,610`).

---

## 3. Verification Matrix (`unit_test_starter_v1.ts` + Production `vite preview`)

All browser assertions ran against the freshly compiled production bundle (`bun run build` -> `vite preview`) in an isolated headless Chromium D3D11 ANGLE session with clean `localStorage`:

| Check | Result | Measured Evidence |
|---|---|---|
| TypeScript (`tsc -b`), ESLint (`eslint .`), Build (`vite build`) | **PASS** | `0` TS errors, `0` lint issues, 347 modules built in `8.41s` |
| Unit & Persistence Test (`unit_test_starter_v1.ts`) | **PASS** | `291` items (`284` + `7`), `139` seats, `$116,610`, 0 dupes, 0 machine paths, upgrade preservation, reset & multi-workspace isolation |
| Fresh-Install Boot (`after_fresh_install_overview.png`) | **PASS** | `291` items, `6 Employees` / `7` role anchors, `139 Seats` HUD, `$116,610` Export modal (`after_export_inventory_modal.png`), `18` doors (`0` open at boot), `76` `path_light`, `0` console/page errors |
| Whole-Building Leak Audit (Live + Static) | **PASS** | `0` raw leaks, `0` clustered leak groups across `10` rooms & `75` openings (`passed: true`) |
| Reload Idempotency | **PASS** | Page reload keeps `291` items and `7` role entries with `0` duplicates |
| Customization Preservation & Multi-Workspace Isolation | **PASS** | Adding a custom item (`292`) survives reload; switching to `profile_beta` seeds fresh `291`; switching back to `default` retains `292`; Settings `Reset Office Layout` restores `291` |
| 2D & CEO View Parity (`after_2d_view.png`, `after_ceo_fpv_corridor.png`) | **PASS** | Phaser 2D loads with `6` Helper Bots and `139` Seats HUD parity; CEO first-person navigates cleanly past SW corridor into Reception |
| 2D Layout Static Validator (`scripts/validate-2d-layout.py`) | **PASS** | `8/8` checks passed (`10` rooms, `226` pixel props, `8` workstations, `0` errors) |
| Walkthrough Video (`starter_v1_walkthrough.mp4` / `.webm`) | **PASS** | Recorded clean-install 3D/2D/CEO/Settings walkthrough (`7.61 MB` MP4, `7.72 MB` WebM) |
