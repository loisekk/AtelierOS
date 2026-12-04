# AtelierOS — Tech Stack, Manifests & Dependency Audit (Phase 0)

> **Scope:** Complete audit of all dependency manifests (`client/atelier-planner/package.json`, `client/atelier-planner/bun.lock`, `client/atelier-planner/server/package.json`, `client/atelier-planner/src-tauri/Cargo.toml`, `client/atelier-planner/src-tauri/Cargo.lock`, `python_engine/requirements.txt`, `docker-compose.yml`, `.github/workflows/`), TS AST import reachability, Read-Only Knip `6.51.0` analysis, and `bun audit`.

---

## Executive Summary

- **Frontend (`client/atelier-planner/package.json`):** `14` runtime `dependencies`, `17` `devDependencies` (`293` audited packages across lockfile; `bun audit` -> **`0` vulnerabilities**).
- **JS Reachability & Knip (`6.51.0`):**
  - `125` source modules in `src/` -> `120` runtime-reachable (`102` static, `18` dynamic-only in 2D Phaser chunk), `3` TypeScript type-only, **`2` completely dead modules** (`src/features/canvas/architecture/buildingGenerator.ts` and `src/features/furniture/templates.ts`).
  - `1` JS-unreferenced `package.json` runtime dependency: **`@tauri-apps/plugin-window-state` (`^2.5.1`)** has zero TypeScript/JS imports (the plugin runs purely in Rust via `src-tauri/src/lib.rs`, so removing the npm package or keeping only what's used needs verification).
  - `0` circular runtime dependencies (`SCCs = 0`).
  - `47` modules contain unused named exports/types reported by Knip.
- **Rust (`client/atelier-planner/src-tauri/Cargo.toml` / `Cargo.lock`):** Declares `tauri = { version = "2", features = [] }` resolving to Tauri `2.13.0` (`7` direct `[dependencies]` + `1` `[dev-dependencies]` crate, `572` total crate entries in `Cargo.lock`).
- **Python (`python_engine/`):** **Manifest gap + duplicate venvs found.** `python_engine/main.py` imports `from fastmcp import FastMCP`, which is **missing** from `python_engine/requirements.txt`. On disk, `python_engine/.venv/` (`68` packages, `62.07 MB`, includes `fastmcp-4.0.11`) coexists with `python_engine/venv/` (`55` packages, `152.23 MB`, includes `fastapi`/`langgraph`).

---

## Dependency Catalog (Sections A–J)

### A. Frontend UI & Styling
| Package | Spec | Installed | Type | Reachable in Prod? | Feature / Purpose | `node_modules` Size | Notes & Overlap |
|---|---:|---:|---|---|---|---|---|
| `react` | `^19.3.1` | `19.3.1` | Prod | **Yes** (`17` runtime, `7` type) | Core UI & modals (`App.tsx`) | `178.7 KB` | Active |
| `react-dom` | `^19.3.1` | `19.3.1` | Prod | **Yes** (`main.tsx`) | React DOM root mount (`React.StrictMode` enabled!) | `8.07 MB` | `StrictMode` double-mounts engines in dev (`localhost:5173`) |
| `@fontsource/archivo` | `^5.3.0` | `5.3.0` | Prod | **Yes** (`main.tsx` side-effect CSS) | Display font (`6` weights) | `1.51 MB` | Imports full CSS including `.woff` + `.woff2` + `cyrillic`/`greek`/`vietnamese`/`latin-ext` (`462 KB` in `dist/`) |
| `@fontsource/manrope` | `^5.3.0` | `5.3.0` | Prod | **Yes** (`main.tsx` side-effect CSS) | Body font (`5` weights) | `728.4 KB` | Same non-Latin `.woff`/`.woff2` bloat (`460 KB` in `dist/`) |
| `@fontsource/jetbrains-mono` | `^5.3.0` | `5.3.0` | Prod | **Yes** (`main.tsx` side-effect CSS) | Monospace HUD font (`3` weights) | `1.80 MB` | Same non-Latin `.woff`/`.woff2` bloat (`285 KB` in `dist/`) |
| `@fortawesome/fontawesome-free` | `^7.3.1` | `7.3.1` | Prod | **Yes** (`main.tsx` `all.min.css`) | UI & 2D/3D icons | `25.34 MB` | `all.min.css` bundles `fa-brands-400`, `fa-regular-400`, `fa-solid-900`, `fa-v4compatibility` (`258.6 KB` webfonts + CSS) despite UI mainly using `fa-solid` |
| `jspdf` | `^4.2.1` | `4.2.1` | Prod | **Yes** (`App.tsx:2` static import!) | Export -> PDF Layout sheet | `30.19 MB` | **Static top-level import** pulls `vendor-pdf` (`630.1 KB`) + `index.es` (`151.3 KB` = `781.4 KB` raw / `237 KB` gz) into initial main chunk instead of lazy `import('jspdf')` on Export click |

### B. Rendering Engines
| Package | Spec | Installed | Type | Reachable in Prod? | Feature / Purpose | `node_modules` Size | Overlap / Status |
|---|---:|---:|---|---|---|---|---|
| `three` | `^0.185.1` | `185.1` | Prod | **Yes** (`45` src files, `2` scripts) | 3D office engine (`AtelierEngine.ts`, `PostFX`, `GLTFLoader`, `MeshoptDecoder`, `RoomEnvironment`, `OrbitControls`, `PointerLockControls`, `InstancedMesh`) | `23.17 MB` | Core 3D renderer (`736.0 KB` chunk in `dist/`) |
| `phaser` | `3` | `3.90.0` | Prod | **Yes** (dynamic `import()` in `Office2DCanvas.tsx`) | 2D pixel-art office (`OfficeScene.ts`) | `146.88 MB` | Code-split into `phaser` (`1,194.3 KB`) + `OfficeScene` (`293.1 KB`) chunks; custom Canvas 2D fallback (`Office2DCanvasFallback.tsx` + `renderer/`) overlaps as legacy/catch fallback |

### C. Desktop & Native Technologies (`src-tauri`)
| Package / Crate | Version | Manifest | Scope | Used In Code? | Purpose |
|---|---|---|---|---|---|
| `@tauri-apps/api` | `2.13.0` | `package.json` | JS Prod | **Yes** (`desktopBridge.ts`: `core`, `window`, `app`) | Tauri IPC (`invoke`, fullscreen/window control, app version) |
| `@tauri-apps/plugin-sql` | `2.6.0` | `package.json` | JS Prod | **Yes** (`desktopBridge.ts`) | SQLite CRUD/backup from WebView2 |
| `@tauri-apps/plugin-updater` | `2.14.1` | `package.json` | JS Prod | **Yes** (`updaterService.ts`, `App.tsx` type) | Check/download/install signed NSIS/MSI updates |
| `@tauri-apps/plugin-process` | `2.4.0` | `package.json` | JS Prod | **Yes** (`updaterService.ts`: `relaunch`) | Restart app after update |
| `@tauri-apps/plugin-window-state` | `2.5.1` | `package.json` | JS Prod | **NO JS IMPORTS (Knip flagged!)** | Only Rust crate (`src-tauri/src/lib.rs`) calls `tauri_plugin_window_state::Builder` |
| `tauri` / `tauri-build` | `2.13.0` / `2.8.0` | `Cargo.toml` | Rust | **Yes** (`src/lib.rs`, `build.rs`) | Core WebView2 native window & custom commands (`LTO` + `opt-level="s"` release binary = `22.51 MB`) |
| `tauri-plugin-sql` (`sqlite`) | `2.6.0` (`sqlx 0.8.6`, `libsqlite3-sys 0.30.1`) | `Cargo.toml` | Rust | **Yes** (`lib.rs`) | Embedded SQLite (`%APPDATA%\com.atelieros.desktop\atelieros.db`) |
| `tauri-plugin-updater` | `2.14.1` (`minisign-verify`) | `Cargo.toml` | Rust | **Yes** (`lib.rs` + `tauri.conf.json`) | Signed updater verification against embedded Minisign pubkey (`RWQqTY8H...`, key ID `37333D2D7078F4D2`) |
| `tauri-plugin-window-state` | `2.5.1` | `Cargo.toml` | Rust | **Yes** (`lib.rs`) | Restores window `SIZE \| POSITION \| MAXIMIZED` |
| `tauri-plugin-process` | `2.4.0` | `Cargo.toml` | Rust | **Yes** (`lib.rs`) | Relaunch support |
| `tauri-plugin-single-instance` | `2.5.5` | `Cargo.toml` | Rust | **Yes** (`lib.rs`, desktop targets) | Enforces single running desktop instance & focuses existing window |
| `serde` / `serde_json` | `1.0.229` / `1.0.154` | `Cargo.toml` | Rust | **Yes** (`lib.rs`) | IPC struct serialization |
| `minisign-verify` | `0.3.0` | `Cargo.toml` (`[dev-dependencies]`) | Rust test | **Yes** (`lib.rs` unit tests) | Verifies embedded Minisign pubkey format |

### D. Backend & Local Services
- **`python_engine/` (`uvicorn`, `fastapi`, `langgraph`, `langchain-core`, `pydantic`, `websockets`, `redis`, `qdrant-client`, `neo4j`, `docker`, `litellm`, `python-dotenv`, plus unlisted `fastmcp`):** Optional local AI gateway (`ws://127.0.0.1:8000/ws/cognitive` + FastMCP `/mcp`). Uses `docker-compose.yml` (`redis:7-alpine`, `qdrant/qdrant:latest`, `neo4j:5.11.0`). Zero code is compiled into `dist/` or `atelier-os.exe`.
- **`client/atelier-planner/server/`:** Standalone Bun WebSocket mock server (`src/index.ts`, `mockAgent.ts`, `types.ts`) listening on `:8787`, using native `Bun.serve` + `Bun.spawn` (`cmd /c`). Only `devDependencies`: `@types/bun ^1.3.14` (`27.71 MB` `server/node_modules`). **Security note:** runs unsanitized `cmd /c echo ... > task_<id>.txt` in dev mode; left `task_*.txt` committed artifacts.

### E. Persistence & Databases
- **Desktop SQLite:** `@tauri-apps/plugin-sql` + `tauri-plugin-sql` (`sqlite:atelieros.db`), schema tables `schema_meta`, `workspaces`, `workspace_backups`, and `app_settings`, plus manual `.sqlite` file backup & corrupt quarantine (`src/platform/desktopBridge.ts` + `src/data/starter-workspace/workspacePersistence.ts`; note `checksum` is written on upsert but not re-verified during `bootstrapDesktopPersistence()`).
- **Browser / Sync Cache:** `window.localStorage` (`atelier.activeWorkspaceId.v1`, `atelier.workspace.v1.<id>`, `atelier.qualityTier.v1`, `atelier.gatewayUrl`, `atelier.updater.*`). `useAtelier.ts` reads `localStorage` synchronously on boot for immediate UI hydration after `bootstrapDesktopPersistence()` mirrors SQLite into `localStorage`.
- **Python Memory Matrix:** Redis (`:6379`), Qdrant (`:6333`, falls back to `:memory:`), Neo4j (`:7687`).

### F. AI / Agent Integrations
- **WebSocket Cognitive Bridge (`src/features/workspace/hooks/useGateway.ts`):** Native browser `WebSocket` (strictly disabled by default in desktop packaged builds; manual override via `atelier.gatewayUrl` + Settings).
- **Web Speech API (`useVoice.ts`, `useAgentSpeech.ts`, `voiceCommands.ts`):** Native browser `SpeechRecognition` / `webkitSpeechRecognition` + `window.speechSynthesis` (zero external libraries).
- **Python Orchestration (`graph.py`, `router.py`, `main.py`):** LangGraph StateGraph + LiteLLM tiered routing (`FAST`/`SMART`/`HEAVY` — Anthropic Claude / OpenAI GPT); `main.py:20` also instantiates `mcp = FastMCP()` (currently unmounted onto FastAPI `app`).

### G. Asset Loading & Media Handling
- **3D GLB:** `three/examples/jsm/loaders/GLTFLoader.js` + `three/examples/jsm/libs/meshopt_decoder.module.js` (bundled in Vite chunk) decoding `agent-build-v1.glb` (`EXT_meshopt_compression`, `KHR_mesh_quantization`, embedded `4096×4096` JPEG).
- **2D Sprites & Tilemaps:** `Phaser 3.90.0` `LoaderPlugin` (`image`, `spritesheet`, `json`) + HTML5 `<canvas>` procedural texture generation (`PBRTextures.ts`, `MaterialTheme.ts`, `WallArtGallery.ts`, `RoomBoards.ts`, `floorTileLibrary.ts`, `doorSystem.ts`, `paintFloorLayers.ts`).
- **Python build scripts (`scripts/`):** `Pillow` (`PIL`), `numpy`, `scipy` (used offline to generate/crop PNG sprites & validate layouts; NOT in runtime).

### H. Developer Tooling (`devDependencies`)
- **Compiler & Language:** `typescript ~6.0.3` (`24.35 MB`), `@types/node ^24.19.4`, `@types/react ^19.3.3`, `@types/react-dom ^19.3.0`, `@types/three ^0.185.4`.
- **Bundler & CSS Pipeline:** `vite ^8.4.0` (`2.50 MB`), `@vitejs/plugin-react ^6.3.0`, `tailwindcss ^3.4.19` (`5.59 MB`), `postcss ^8.5.34`, `autoprefixer ^10.7.1`.
- **Linting:** `eslint ^10.16.0` (`2.97 MB`), `@eslint/js ^10.0.1`, `typescript-eslint ^8.74.0`, `eslint-plugin-react-hooks ^7.1.1`, `eslint-plugin-react-refresh ^0.5.8`, `globals ^17.14.0`.

### I. Build & Distribution Tooling
- `@tauri-apps/cli ^2.13.0` (Node CLI invoked by `bun run tauri:build` / `.github/workflows/release-windows.yml`).
- NSIS per-user installer + WiX MSI packagers inside Rust/Tauri toolchain.
- `scripts/install-windows.ps1` (HTTPS + SHA-256 verification script) & `packaging/winget/manifests/l/loisekk/AtelierOS/1.0.0/*` (WinGet `1.9.0` manifests, locally validated but not yet submitted to `microsoft/winget-pkgs`).

### J. Testing & Verification Infrastructure
- **Active CI Smoke & Validation (`ci.yml`):**
  - `python scripts/validate-2d-layout.py` (geometry/connectivity checker for `public/data/atelieros-2d-layout.json`)
  - `bun run test:starter` (`client/atelier-planner/scripts/starter-persistence-smoke.ts` — note: must stub `document` because importing starter catalog triggers `MaterialTheme.ts` canvas synthesis at import time!)
  - `bun run test:voice` (`client/atelier-planner/scripts/voice-router-smoke.ts`)
  - `bun run test:updater` (`client/atelier-planner/scripts/updater-quality-smoke.ts` — added in v1.1 uncommitted work)
  - `cargo clippy --all-targets -- -D warnings` + `cargo test` (`4` Rust unit tests in `client/atelier-planner/src-tauri/src/lib.rs`)
- **Manual / Local Verification & Benchmarking:**
  - `scripts/benchmark_desktop.py` (Playwright/WebView2 CDP benchmark harness)
  - `scripts/verify_*.py` (`8` legacy/milestone Playwright scripts + `python_engine/test_router.py`)
  - `.testsprite/` (`169` generated test artifacts, `79.89 MB`) & `.playwright-mcp/` (`51` files, `21.36 MB`)

---

## Duplicate / Overlapping Dependencies & Maintenance Notes

1. **`jsPDF` Static Import Eagerly Inflating Main Bundle:** `App.tsx:2` imports `{ jsPDF }` statically rather than lazily on export, adding `vendor-pdf` (`630.1 KB`) + `index.es` (`151.3 KB`) = `781.4 KB` (`~237 KB` gzip) to initial load.
2. **Dual 2D Engines Preserved in Production Build:** `Phaser 3.90.0` (`1,194.3 KB` async chunk) handles primary 2D mode, while `Office2DCanvasFallback.tsx` + `renderer/` (custom HTML5 Canvas 2D renderer) remain statically inside the main `index` bundle purely as a dynamic-import failure fallback (while sharing `hitTest.ts` and `theme.ts` with Phaser).
3. **Font & Icon Family Over-Bundling:** Importing full `@fontsource/*` package CSS + `@fortawesome/fontawesome-free/css/all.min.css` bundles `117` font files (`1.47 MB` total) across Cyrillic/Greek/Vietnamese/Latin-ext `.woff` + `.woff2` subsets and unused icon weights (`fa-brands-400.woff2` `115.4 KB`, `fa-regular-400.woff2` `19.5 KB`).
4. **Unused JS Dependency:** `@tauri-apps/plugin-window-state` in `package.json` has zero JS/TS references (Rust-side only).
5. **Python Manifest Drift & Duplicate Venvs:** `fastmcp` is imported in `python_engine/main.py` but omitted from `python_engine/requirements.txt`; `python_engine/` contains both `.venv/` (`62.07 MB`) and stale `venv/` (`152.23 MB`).
6. **`TypeScript ~6.0.3` & `ESLint 10.16.0` / `Vite 8.4.0`:** Very bleeding-edge versions; note `client/atelier-planner/tsconfig.app.json` and `vite.config.ts` build cleanly (`typecheck`, `lint`, `build` already verified clean in CI config; runtime React `StrictMode` double-mount impact documented in Performance Audit).
7. **Knip Static Analysis Detailed Issues (`knip 6.51.0`):**
   - `2` Unused Files: `src/features/canvas/architecture/buildingGenerator.ts`, `src/features/furniture/templates.ts`.
   - `1` Unused Prod Dependency: `@tauri-apps/plugin-window-state`.
   - `47` Modules with Unused Exports/Types (including `KNOWLEDGE_AICLUB_SWAP`, `showRoomCenters` in `RoomFurnisher.ts`; unused debug/legacy exports in `planGeometry.ts`, `atelierAssetRegistry.ts`, `RoomScanner.ts`, `CampusEnvironment.ts`, `orientation.ts`, etc.). Zero circular dependencies detected (`SCCs = 0`).
