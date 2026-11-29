# AtelierOS v1.0 — Production Audit Report (Phase 0)

**Date:** 2026-11-29  
**Branch audited:** `feat/hybrid-2d-3d-office`  
**Backup anchor:** branch `backup/pre-v1-desktop-20261129` · tag `v1.0-pre-desktop-backup` -> `584eef67bcbfb094e914e05f579f7ff227d21bce`  
**Remote divergence (`origin/main...HEAD`):** `2` behind (`a8d02c6`, `467f3e6` — `assets/AtelierOS Pixel 2d.png` & README link update), `74` ahead.

---

## 1. Repository Structure & Disk Footprint

| Area | On-Disk Size | Git Status | Desktop v1.0 Decision |
|---|---:|---|---|
| `client/atelier-planner/` (incl. `node_modules/` & `dist/`) | `461.29 MB` | App code tracked; untracked `.floorplan-*`, `*.log`, `user-layout.json` | **Primary App**: migrate into Tauri 2 + Vite production build (`dist/` currently `40.21 MB` pre-cleanup) |
| `client/atelier-planner/server/` | `< 0.1 MB` | Tracked (`src/index.ts`, Bun `:8787` mock WS server) | **Dev-only**: do not bundle into desktop installer |
| `python_engine/` (incl. `venv/` / `.venv/`) | `214.50 MB` (`6` tracked files) | Tracked source, untracked virtualenv | **Dev / Future Phase 13 Gateway**: exclude from standalone desktop installer |
| `research/` (`munder-difflin` `598.50 MB`, `atelieros-2d` `104.28 MB`, `atelier-starter-v1` `20.21 MB`, `atelier-h` `0.02 MB`) | `723.01 MB` | `munder-difflin` gitignored; `277` tracked files across other research dirs | **Keep outside bundled desktop binary**; preserve attribution & audit docs; evaluate large media before merging `main` |
| `atelierOS 2d assets/` | `206.84 MB` | Untracked (`trees_icons.zip`, `freebgspack.zip`, `forest_sprite_friends_fab_v10.zip`, `frostdog_fab_v10.zip`) | **Never commit / bundle**: keep gitignored / remove from repo workspace |
| `assets/` (root docs screenshots) | `9.88 MB` (`132` files) + untracked `assets/3d-atelierOS.png` (`1.56 MB`) | Mixed | Keep minimal docs images needed by `README.md`; exclude from desktop `dist/` |
| `.playwright-mcp/`, `.verify/` | `21.36 MB`, `15.93 MB` | Untracked (`memory-bank/` `0.11 MB` gitignored) | Ignore & never commit |
| `.git/` | `240.19 MB` | Repository history | Keep history clean; avoid adding large unreferenced zips/videos |

### Working Tree & Reconciliation Issues Found at Phase 0 Start
- Uncommitted modification in `README.md` with broken line 91 image tag `<img src="assets/.png" ...>`.
- Upstream `origin/main` commits (`a8d02c6`, `467f3e6`) added `assets/AtelierOS Pixel 2d.png` (`2,515,711` bytes) and updated `README.md` to reference it.
- Loose untracked debug outputs in `client/atelier-planner/`: `.floorplan-*`, `.glbinfo.log`, `.glbmeta.json`, `dev*.log`, `vite*.log`, `lint.log`, `tc.log`, `user-layout.json`.

---

## 2. Toolchain Verification (Windows x64)

| Tool | Verified Version / Path | Status |
|---|---|---|
| Rust Compiler / Cargo | `rustc 1.99.1 (58cf8f9c3 2026-10-13)`, `cargo 1.99.1` (`stable-x86_64-pc-windows-msvc`) | Passed (`rustc` MSVC hello-world binary compiled & executed `RUST_MSVC_OK`) |
| MSVC Linker | VS 2022 Community `14.44.35207` `Hostx64\x64\link.exe` | Verified |
| WebView2 Runtime | `158.0.4370.45` | Installed |
| Bun / Node.js | Bun `1.4.0`, Node `v24.16.0` | Installed |
| Python | Python `3.14.5` | Installed |
| NSIS / WiX / `cargo-tauri` | Not pre-installed globally (`%LOCALAPPDATA%\tauri` absent yet) | Install `@tauri-apps/cli` + verify NSIS / WiX installer tooling in Phase 1 |

---

## 3. Dependency & Security Audit (`client/atelier-planner/package.json`)

### Current Production Dependencies
- `react` `^19.2.4`, `react-dom` `^19.2.4` — Core UI
- `three` `^0.185.1` — 3D headquarters renderer (`AtelierEngine`)
- `phaser` `^3.90.0` — 2D pixel-art headquarters (`OfficeScene`)
- `jspdf` `^4.2.1` — PDF export
- `lucide-react` `^1.16.0` — UI icons
- `express` `^5.2.1`, `ws` `^8.21.3` — **UNUSED** in client bundle (zero imports in `src/`), introducing avoidable attack surface

### `bun audit` Baseline (`2026-11-29`)
- **23 total advisories** (`1 critical`, `6 high`, `10 moderate`, `6 low`):
  - **Critical (`1`):** `proxy-addr@2.0.7` via unused `express` (`GHSA-jqcg-44mw-7w3h`)
  - **High (`6`):** `body-parser@2.3.0` via unused `express`, `brace-expansion@5.0.9` (dev/eslint x2), `source-map-js@1.2.1` (postcss), `vite@8.2.2` (`launch-editor` Windows exists check bypass), `zod@4.4.3` (eslint)
  - **Moderate (`10`):** `qs@6.15.3` x3 via unused `express`, `vite@8.2.2` x4, `minimatch@10.2.6`, `postcss-selector-parser@6.1.4`, `brace-expansion@5.0.9`
  - **Low (`6`):** `dompurify@3.4.14` via `jspdf` (5 advisories), `vite@8.2.2` (1 advisory)
- **Remediation plan:** Remove `express` and `ws`, upgrade `vite` & transitive dependencies within semver/lockfile safety, add `@tauri-apps/api`, `@tauri-apps/plugin-sql`, offline fonts (`@fontsource/*`), and Font Awesome local bundle (`@fortawesome/fontawesome-free`), then re-run `bun audit`.

### Secret & Environment Scan
- Zero `.env` files exist anywhere in tracked or untracked workspace outside package/venv folders.
- Regex scan for OpenAI/Anthropic/GitHub/AWS keys and private key headers returned zero matches across source files.

---

## 4. Runtime & Shipped Asset Audit (`client/atelier-planner/public/`)

| Asset / Path | Size | Referenced by Runtime? | Disposition for v1.0 |
|---|---:|---|---|
| `public/models/agent-build-v1.glb` | `13.89 MB` (`14,567,240 B`) | **YES** (`BuildingLoader`) | Keep (primary 3D building) |
| `public/models/agentmodel-v1.glb` | `8.36 MB` (`8,766,096 B`) | **NO** | Remove from shipped `public/` (`-8.36 MB` dist bloat) |
| `public/models/agent model.glb` | `7.90 MB` (`8,282,356 B`) | **NO** | Remove from shipped `public/` (`-7.90 MB` dist bloat) |
| `public/assets/pixel-world/` (`563` `.png` + `manifest.json`) | `6.13 MB` | **YES** (Phaser 2D sprites, interiors, exterior trees) | Keep required runtime textures |
| `public/assets/pixel-world/animations/*.gif` (`33` files) | `0.08 MB` | Verify in Phase 2 (`Phaser` uses PNG spritesheets) | Remove only if confirmed zero code references |
| `public/data/atelieros-2d-layout.json` | `0.17 MB` | **YES** (`layoutRegistry` / 2D office layout) | Keep |
| `public/assets/reference/` (`central_canvas.png`, `AtelierOS Pixel 2d.png`) | `1.35 MB` | **NO** (design reference artifacts) | Remove from `public/` |
| `public/textures/background.png` | `0.07 MB` | Verify references before removal | Remove if unreferenced |
| `public/app/App.tsx` | `0.03 MB` | **NO** (stale copy inside `public/`) | Remove from `public/` |
| `public/icons.svg`, `src/App.css` | `0.008 MB` | **NO** (Vite template remnants) | Verify and remove |
| `public/favicon.svg` | `< 0.002 MB` | **YES** (`index.html`) | Replace with official AtelierOS icon |

---

## 5. External Network & Localhost Assumptions Audit

| Dependency / Pattern | Location | Behavior Before v1.0 | Desktop v1.0 Fix |
|---|---|---|---|
| Google Fonts CDN (`Archivo`, `Manrope`, `JetBrains Mono`) | `client/atelier-planner/index.html:8-13` | External HTTPS fetch on boot | Bundle fonts locally via `@fontsource/*` imports; remove CDN links |
| Font Awesome 6.5.2 CDN | `client/atelier-planner/index.html:14-17` | External `cdnjs.cloudflare.com` CSS + webfonts | Bundle locally via `@fortawesome/fontawesome-free`; remove CDN links |
| Hardcoded Python WS Gateway (`ws://127.0.0.1:8000/ws/cognitive`) | `src/features/workspace/hooks/useGateway.ts:9` | Polls `127.0.0.1:8000` every reconnect tick | Default offline/local mode in Tauri desktop build; allow explicit opt-in gateway URL in settings without console reconnect spam |
| Hardcoded `localhost` dev scripts | `vite.config.ts` / test scripts (`scripts/*.mjs`) | Playwright verification points to dev server URL | Keep desktop app strictly protocol-based (`tauri.localhost` / custom protocol), zero `localhost:5173` requirement for users |
| Browser `localStorage` only persistence | `workspacePersistence.ts` | Isolated to browser origin cache | Mirror and persist in AppData SQLite (`sqlite:atelieros.db`) with schema migrations + backup recovery while retaining instant sync boot + `localStorage` web fallback |

---

## 6. `python_engine` Architectural Evaluation

**Inspection target:** `python_engine/main.py`, `graph.py`, `router.py`, `requirements.txt`, `docker-compose.yml`.

**Findings:**
- Requires FastAPI/Uvicorn, LangGraph, LiteLLM, `fastmcp` (not listed in `requirements.txt`), Docker daemon access (`docker.from_env()` spawning Alpine containers), Redis (`localhost:6379`), Qdrant (`localhost:6333`), Neo4j (`bolt://localhost:7687` with default `neo4j/password` in `main.py`), and cloud LLM API keys for non-simulated runs.
- Zero AtelierOS v1.0 Starter Workspace features (3D architectural HQ, 2D Phaser headquarters, Starter Workspace v1 placement/catalog/inspector, CEO first-person exploration, camera presets, PDF report export) depend on `python_engine` when running offline; `App.tsx` operates completely locally without a gateway connection.
- Bundling a 214 MB Python virtualenv + Docker/Redis/Qdrant/Neo4j stack into a single Windows end-user desktop installer is operationally broken and unsafe for standalone first-run UX.

**Decision:** **Exclude `python_engine/` and `client/atelier-planner/server/` from the AtelierOS v1.0 Tauri desktop installer.** Document `python_engine/` strictly as an optional developer/advanced backend service (`Phase 13` cognitive gateway), while keeping standalone desktop v1.0 100% functional out of the box with zero Python/Docker/Node setup.

---

## 7. Licensing Provenance Summary (Phase 0 Baseline)

| Component / Pack | License | Key Obligations |
|---|---|---|
| AtelierOS source code | MIT (`LICENSE`) | Retain copyright & permission notice |
| `LimeZu` Modern Interiors / Modern Office packs | Commercial license (owned pack) | Permitted in commercial projects & edits; standalone pack redistribution prohibited; **mandatory live link attribution (`https://limezu.itch.io/moderninteriors`)** |
| `The Higalina Vault` 100 Fantasy Trees (10 green variants) | Fab Standard License | Credits required (`The Higalina Vault`); **AI/ML dataset training strictly prohibited** |
| `DaddyDarko` / `CyberVanStudio` packs | Evaluation only | Visual sprites rejected & not shipped |
| `Munder Difflin` (`research/munder-difflin/`) | MIT (`Chaitanya Giri`) | Architecture reference only; zero upstream source/assets bundled |
| npm packages, Three.js, Phaser 3, React, jsPDF, Font Awesome, Google Fonts, Rust/Tauri crates | MIT / Apache-2.0 / OFL-1.1 / ISC / BSD | Generate complete `THIRD_PARTY_NOTICES.md` + `ASSET_LICENSE_AUDIT.md` in Phase 2 |

---

## 8. Risks & Blockers Identified Early

1. **Bundled font/icon offline migration:** Strict Tauri CSP (`default-src 'self'`) will fail webfonts/icons immediately unless Google Fonts + Font Awesome 6.5.2 are locally bundled and CSS font/icon family names are preserved identically (`Archivo`, `Manrope`, `JetBrains Mono`, `Font Awesome 6 Free`).
2. **NSIS / WiX Availability:** Windows installer tools (`makensis.exe`, `wix.exe` / WiX Toolset) are not globally installed on PATH; Tauri bundler or `winget` setup must be verified in Phase 1 before installer packaging.
3. **`README.md` + `origin/main` Divergence:** `feat/hybrid-2d-3d-office` modified `README.md` (with a broken `assets/.png` reference) while `origin/main` added `assets/AtelierOS Pixel 2d.png`. Must reconcile cleanly during Phase 8 merge without losing upstream assets or commits.
