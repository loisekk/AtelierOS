# AtelierOS v1.2.0 — Release & Store Artifacts Manifest

## 1. Live Public GitHub Release (`v1.2.0`)

- **Release Page:** https://github.com/loisekk/AtelierOS/releases/tag/v1.2.0
- **Updater Feed:** https://github.com/loisekk/AtelierOS/releases/latest/download/latest.json
- **Tag / Commit:** `v1.2.0` -> `6511dab1724ddb3671146a314b9518eec531fe91` (`main`)
- **CI Source Build:** https://github.com/loisekk/AtelierOS/actions/runs/47876601600
- **Minisign Public Key (`tauri.conf.json`):** `37333D2D7078F4D2A` (`RWQqTY8H19IzN2IH80/IYkYGMMFbJZ+432MPE39/aw8jthG/uu55l0jx`) — unchanged from `v1.1.0`

### Published GitHub Release Assets (`dist/releases/v1.2.0/` mirror)

| Filename | Size (Bytes) | Authenticode | Minisign `.sig` | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_1.2.0_x64-setup.exe` | `11,495,464` | `NotSigned` (SmartScreen prompt without CA cert) | **Verified** (`v1.2.0`) | `B0AAE3212B293AF7B81E9EAC67944FF4916E3097D5BFAC8B5EA775030CC811BE` |
| `AtelierOS_1.2.0_x64-setup.exe.sig` | `440` | N/A | Signatures `.exe` | `D354F0B45CD783B6CDDE37DADDFA4AAF72D1EE225DA20826B9221471CD79E449` |
| `AtelierOS_1.2.0_x64_en-US.msi` | `12,333,056` | `NotSigned` | **Verified** (`v1.2.0`) | `DAAA627748F30FC2E9D94F11FF72A22FF7CDB13164EA52AF19227E7E4500D4BE` |
| `AtelierOS_1.2.0_x64_en-US.msi.sig` | `440` | N/A | Signatures `.msi` | `2D6A1CDD423A5CE3D0A291D25724CB135D49EEDEF4DA406FB2382147BBC631DD` |
| `latest.json` | `6,057` | N/A | Embeds `.exe.sig` | `509EDFC5D7F5F97B9AE3303CEE27390C428EF26026CD7C077F199BA52BBD1550` |
| `SHA256SUMS.txt` | `475` | N/A | Digest list | `031B02E6FA0DA29548302F1E21350B300F6B9C4E99B4EB2DA57882D758AB20D3` |

---

## 2. Microsoft Store Submission Package (`release/microsoft-store/`)

| Artifact | Size (Bytes) | Tracked in Git? | Purpose / Notes | SHA-256 |
|---|---:|---|---|---|
| `AtelierOS_1.2.0_x64.msix` | `9,379,030` | **No** (`.gitignore`) | Store `--features microsoft-store` build packed & unpack-verified via `makeappx.exe`; **rebuild after inserting Partner Center Identity values** (`AppxManifest.xml`) | `038F5E71A2FE6FBB50FD13129F1274C1DE7C6637BF61E16A25AD1EF191BCB5A9` |
| `AppxManifest.xml` | ~1.5 KB | **Yes** | Windows 10/11 `x64` Desktop Bridge manifest (`Placeholder` Partner Center Identity marked clearly) | — |
| `Assets/StoreListingLogo300x300.png` | `58,169` | **Yes** | `300x300` PNG Partner Center listing logo (`+` 11 package/tile icon PNGs in `Assets/`) | — |
| `screenshots/01_3d_headquarters_overview.png` | `2,684,625` | **Yes** | `1920x1080` real desktop capture: 3D headquarters overview | — |
| `screenshots/02_2d_pixel_office_topview.png` | `1,333,803` | **Yes** | `1920x1080` real desktop capture: 2D Phaser pixel-art floorplan | — |
| `screenshots/03_customize_floorplan_mode.png` | `2,613,411` | **Yes** | `1920x1080` real desktop capture: Customize floorplan mode | — |
| `screenshots/04_settings_graphics_updater.png` | `663,641` | **Yes** | `1920x1080` real desktop capture: Settings, quality tiers & updater UI | — |
| `screenshots/05_ceo_first_person_view.png` | `1,421,685` | **Yes** | `1920x1080` real desktop capture: CEO first-person reception view | — |
| `LISTING_COPY.md`, `STORE_SUBMISSION_GUIDE.md` | Markdown | **Yes** | Copy-paste Store descriptions, requirements, disclosures & upload steps | — |

---

## 3. Preserved Legacy Release Artifacts (`v1.0.0` & `v1.1.0`)

- **Published `v1.1.0` GitHub Release:** https://github.com/loisekk/AtelierOS/releases/tag/v1.1.0 (tag `d207e56db6c890831d5bf9b2ce90f02e0620c972` untouched; local copy at `dist/releases/v1.1.0/`).
- **Published `v1.0.0` Artifacts (`v1.0.0` tag & `bundle/`):** Untouched (`AtelierOS_1.0.0_x64-setup.exe`, `AtelierOS_1.0.0_x64_en-US.msi`).
