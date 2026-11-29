# Third-Party Notices and Attributions

**Product:** AtelierOS Desktop (`com.atelieros.desktop`)  
**First-party source code license:** MIT License (see [LICENSE](./LICENSE))

AtelierOS Desktop includes or references third-party software libraries, webfonts, icons, and 2D/3D visual assets under the following license terms and attribution requirements.

---

## 1. Visual Asset Packs (Mandatory Attributions)

### LimeZu — Modern Interiors / Modern Office Tilesets
- **Source & Attribution Link:** [LimeZu on itch.io](https://limezu.itch.io/moderninteriors)
- **Author:** LimeZu
- **License:** Complete Version Commercial License (Commercial use permitted in compiled applications; modifications permitted; standalone pack redistribution or resale prohibited).
- **Shipped scope:** Extracted pixel-art office furniture, walls, floors, and props under `client/atelier-planner/public/assets/pixel-world/`.

### The Higalina Vault — 100 Fantasy Trees
- **Author:** The Higalina Vault
- **License:** Fab Standard License (Selective green-tint outdoor campus trees integrated in pixel-world campus assets).
- **Mandatory Restriction:** **No AI/ML Training.** These assets and derived sprites may NOT be scraped, ingested, or used to train, fine-tune, or evaluate machine learning or generative AI models.

### Munder Difflin (Architectural & Timing Reference Only)
- **Author:** Chaitanya Giri
- **License:** MIT License (see `research/munder-difflin/LICENSE`, gitignored research directory).
- **Shipped scope:** None. Used strictly as an architectural/timing reference during development; zero Munder Difflin code or art assets are shipped in AtelierOS binaries or installers.

---

## 2. Offline Typography & Iconography (Bundled Locally)

| Package | Version | License | Usage |
|---|---:|---|---|
| `@fontsource/archivo` | `5.3.0` | `OFL-1.1` (SIL Open Font License 1.1) | Display headings (`Archivo`) |
| `@fontsource/manrope` | `5.3.0` | `OFL-1.1` (SIL Open Font License 1.1) | Body & UI typography (`Manrope`) |
| `@fontsource/jetbrains-mono` | `5.3.0` | `OFL-1.1` (SIL Open Font License 1.1) | Monospace coordinates, spend & clock readouts |
| `@fortawesome/fontawesome-free` | `7.3.1` | `CC-BY-4.0 AND OFL-1.1 AND MIT` | UI glyphs (`@fortawesome/fontawesome-free` CSS/woff2 fonts) |

---

## 3. Core Frontend Runtime Libraries

| Package | Version | License |
|---|---:|---|
| `react` | `19.2.8` | `MIT` |
| `react-dom` | `19.2.8` | `MIT` |
| `three` | `0.185.1` | `MIT` (includes Meshopt WASM decoder) |
| `phaser` | `3.90.0` | `MIT` |
| `jspdf` | `4.2.1` | `MIT` (with `dompurify`, `html2canvas`) |
| `@tauri-apps/api` | `2.13.0` | `Apache-2.0 OR MIT` |
| `@tauri-apps/plugin-sql` | `2.6.0` | `MIT OR Apache-2.0` |

---

## 4. Desktop Shell & Native Rust Runtime Crates

Built on **Tauri v2** (`2.13.0`):

- `tauri` (`2.13.0`), `tauri-build` (`2.8.0`), `tauri-runtime-wry` (`2.13.0`), `wry` (`0.58.2`), `tao` (`0.38.0`) — `Apache-2.0 OR MIT`
- `tauri-plugin-sql` (`2.6.0`), `tauri-plugin-single-instance` (`2.5.5`) — `Apache-2.0 OR MIT`
- `sqlx` (`0.8.6`) — `MIT OR Apache-2.0`
- `libsqlite3-sys` (`0.30.1`) — Bundled SQLite 3 (`Public Domain`)
- `serde` (`1`), `serde_json` (`1`) — `MIT OR Apache-2.0`
- `tokio` (`1.54.1`) — `MIT`
- Microsoft Edge WebView2 Loader (`webview2-com` `0.39.1`, Microsoft Edge WebView2 Runtime Evergreen Bootstrapper) — Redistributable under Microsoft Edge WebView2 SDK/Runtime terms.
