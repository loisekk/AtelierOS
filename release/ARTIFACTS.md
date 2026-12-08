# AtelierOS v1.2.1 — Release & Store Artifacts Manifest

## 1. Live Public GitHub Release (`v1.2.1`)

- **Release Page:** https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1
- **Updater Feed:** https://github.com/loisekk/AtelierOS/releases/latest/download/latest.json
- **Tag / Commit:** `v1.2.1` -> `2b07ae4` (source/Store/Pages edits `6f31eb6..53bb977`, CI fix `2b07ae4` on `main`)
- **CI Source Build:** https://github.com/loisekk/AtelierOS/actions/runs/48027891520 (`success` in `9m36s`)
- **Public Privacy Policy (GitHub Pages):** https://loisekk.github.io/AtelierOS/privacy.html (`HTTP 200`, workflow `48012093235` `success`)
- **Minisign Public Key (`tauri.conf.json`):** `37333D2D7078F4D2A` (`RWQqTY8H19IzN2IH80/IYkYGMMFbJZ+432MPE39/aw8jthG/uu55l0jx`) — unchanged from `v1.0.0`, `v1.1.0`, and `v1.2.0`

### Published GitHub Release Assets (`dist/releases/v1.2.1/` mirror)

| Filename | Size (Bytes) | Authenticode | Minisign `.sig` | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_1.2.1_x64-setup.exe` | `11,495,503` | `NotSigned` (SmartScreen prompt without CA cert) | **Verified** (`v1.2.1`) | `82F9AE01AF543D1A14953A9AA223EA8061107B72CEB93C0B8AD9283AD0B985FD` |
| `AtelierOS_1.2.1_x64-setup.exe.sig` | `440` | N/A | Signs `.exe` | `4280B40D3333AEB2AF94A857FE5FD507D8AABA16ECB421E42223568631211D7C` |
| `AtelierOS_1.2.1_x64_en-US.msi` | `12,333,056` | `NotSigned` | **Verified** (`v1.2.1`) | `2C50F318C184392EB9234F91ABB200DDD6D2553B79BC0A49F03FE422708AB764` |
| `AtelierOS_1.2.1_x64_en-US.msi.sig` | `440` | N/A | Signs `.msi` | `71CE700BE5171E3BEC7FA4A3701904505B014019D6997A12AD9F22FFC201BEC2` |
| `latest.json` | `4,308` | N/A | Embeds `.exe.sig` | `EABCFFAB7458F00DB8C16C169B76C933FB2689EE983460659383DF4647652D07` |
| `SHA256SUMS.txt` | `475` | N/A | Digest list | `D190FC72B7328F0C36F4323016C42A22F56471F64C60DDB78FE31697A181D87D` |

---

## 2. Microsoft Store Submission Package (`release/microsoft-store/`, `9MSPJGC54T24`)

| Artifact | Size (Bytes) | Tracked in Git? | Purpose / Notes | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_1.2.1_x64.msix` | `9,378,964` | **No** (`.gitignore`) | Store `--features microsoft-store` build packed & unpack-verified via `makeappx.exe` (`Loisekk.AtelierOS` `1.2.1.0`) | `1D5EE4C320CAAF5AA2B627D9A1D109C5190E5C8EED5025756FEF2F20623DC0F4` |
| `AppxManifest.xml` | `1,643` | **Yes** | Windows 10/11 `x64` Desktop Bridge manifest with reserved Partner Center identity (`Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `Loisekk`) | — |
| `Assets/StoreListingLogo300x300.png` | `58,169` | **Yes** | `300x300` PNG Partner Center listing logo (`+` 11 package/tile icon PNGs in `Assets/`) | — |
| `screenshots/01_3d_headquarters_overview.png` | `2,684,625` | **Yes** | `1920x1080` real desktop capture: 3D headquarters overview | — |
| `screenshots/02_2d_pixel_office_topview.png` | `1,333,803` | **Yes** | `1920x1080` real desktop capture: 2D Phaser pixel-art floorplan | — |
| `screenshots/03_customize_floorplan_mode.png` | `2,613,411` | **Yes** | `1920x1080` real desktop capture: Customize floorplan mode | — |
| `screenshots/04_settings_graphics_updater.png` | `654,077` | **Yes** | `1920x1080` live `v1.2.1` Store build capture: Settings, quality tiers & `"Managed by Store"` UI | — |
| `screenshots/05_ceo_first_person_view.png` | `1,421,685` | **Yes** | `1920x1080` real desktop capture: CEO first-person reception view | — |
| `LISTING_COPY.md`, `STORE_SUBMISSION_GUIDE.md`, `PRIVACY_POLICY.md`, `WACK_REPORT.md`, `FINAL_VALIDATION_REPORT.md`, `STORE_PUBLICATION_STATUS.md` | Markdown | **Yes** | Complete Partner Center copy, privacy mirror, WACK admin command, validation report & publication tracker | — |

---

## 3. Preserved Legacy Release Artifacts (`v1.0.0`, `v1.1.0`, `v1.2.0`)

- **Published `v1.2.0` GitHub Release:** https://github.com/loisekk/AtelierOS/releases/tag/v1.2.0 (tag `6511dab1724ddb3671146a314b9518eec531fe91`, preserved untouched; local copy at `dist/releases/v1.2.0/`).
- **Published `v1.1.0` GitHub Release:** https://github.com/loisekk/AtelierOS/releases/tag/v1.1.0 (`v1.1.0` tag untouched; local copy at `dist/releases/v1.1.0/`).
- **Published `v1.0.0` GitHub Release & Bundle:** `v1.0.0` untouched (`AtelierOS_1.0.0_x64-setup.exe`, `AtelierOS_1.0.0_x64_en-US.msi`).
