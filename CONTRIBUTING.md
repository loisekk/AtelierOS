# Contributing to AtelierOS

Thank you for your interest in contributing to **AtelierOS** (`com.atelieros.desktop`)! This guide covers how the project is structured, how to run and verify changes locally, and the safety constraints every pull request must preserve.

## What AtelierOS Is & Current Status

AtelierOS is a local-first **Windows desktop AI-agent operating environment** combining an interactive **3D Three.js headquarters**, a **2D Phaser 3 pixel-art office**, native Windows ConPTY terminals, CLI discovery, capability-aware ACP sessions, persistent agents, task orchestration, single-use approvals, and local SQLite persistence.

- **Current supported OS:** Windows 10 (19041+) / Windows 11 (`x64`).
- **macOS status:** Not yet supported (no native macOS build, signing, or hardware verification exists yet). Cross-platform PRs are welcome if they cleanly separate platform abstractions without regressing Windows.

## Repository Structure

```text
client/atelier-planner/
  src/                     React 19 + TypeScript UI, Three.js 3D HQ, Phaser 3 2D HQ, xterm.js terminal
  scripts/                 Bun contract, smoke, and simulation test suites (test-*.ts)
  src-tauri/
    src/                   Rust host authority (lib.rs, migrations.rs, vault.rs, sidecar.rs, phase*_store.rs)
    src/runtime_supervisor/  ConPTY, Job Objects, redaction, discovery, projects, approved roots, RPC
    tauri.conf.json        Direct GitHub distribution configuration
    tauri.microsoftstore.conf.json  Microsoft Store MSIX overlay configuration
python_engine/             Orchestrator, lifecycle, ACP/CLI adapters, MCP bridge, verifier, voice services
packaging/                 MSIX manifest template & WinGet manifests
docs/                      Release notes, core-engine engineering reports, audits
scripts/                   Layout validator, Windows installer script, isolated desktop E2E & benchmarks
```

## Three Architectural Planes (Keep These Boundaries Clean)

1. **Frontend (`client/atelier-planner/src/`):** Owns UI presentation, visual engines (Three.js / Phaser 3), xterm.js display, ACP event rendering, and typed IPC wrappers. **Never** run privileged OS actions, store plaintext secrets, or bypass Rust validation in React.
2. **Rust Host Authority (`client/atelier-planner/src-tauri/src/`):** Owns canonical SQLite writes (`rusqlite`, schema v10), Windows Credential Manager storage, ConPTY + Job Object process supervision, secret redaction, approved-root/junction checks, executable allowlisting, CSP/navigation guards, and authenticated loopback sidecar startup.
3. **Python Engine (`python_engine/`):** Owns lazy-started task orchestration, provider/ACP protocol adapters, MCP runtime coordination, verification/checker execution, and optional voice services. Communicates with Rust via authenticated loopback RPC.

## Required Developer Tools

- **Bun** `1.x` (frontend package manager, scripts, and contract tests)
- **Rust** `stable-x86_64-pc-windows-msvc` + **Visual Studio 2022 C++ Build Tools** (Desktop development with C++)
- **Python** `3.10+` (for layout validation, `python_engine/`, and isolated desktop test scripts)
- **Windows 10/11 `x64`** with WebView2 Runtime (required for native desktop runtime and tests)

## Local Development Setup

```powershell
# 1. Install frontend dependencies
cd client/atelier-planner
bun install

# 2. Browser preview (UI only — native ConPTY, SQLite, Vault require Tauri desktop)
bun run dev

# 3. Native desktop dev window
bun run tauri dev
```

*(Never point test scripts or `test-isolation` builds at your primary `%APPDATA%\com.atelieros.desktop\atelieros.db`. Isolated native testing always uses `--features test-isolation` with `ATELIEROS_REQUIRE_ISOLATED_DATA_DIR=1` and temporary `ATELIEROS_DATA_DIR` / `WEBVIEW2_USER_DATA_FOLDER`.)*

## Verification Commands

Run the checks relevant to your change before opening a pull request:

```powershell
# From client/atelier-planner/
bun run typecheck
bunx eslint . --max-warnings 0
Get-ChildItem scripts/test-*.ts | ForEach-Object { bun $_.FullName }
bun run test:starter
bun run test:voice
bun run test:updater
bun run build

# From repo root
python scripts/validate-2d-layout.py
python -m unittest discover -s python_engine -p "test_*.py" -v

# From client/atelier-planner/src-tauri/
cargo clippy --locked --all-targets -- -D warnings
cargo check --locked --features microsoft-store
cargo test --locked -- --test-threads=1
```

## Code Style & Architecture Constraints

- **TypeScript / React:** Strict typing (avoid `any`), zero ESLint warnings (`--max-warnings 0`), preserve JetBrains Mono defaults without clobbering saved user font preferences.
- **Rust:** Zero Clippy warnings (`-D warnings`), `--locked` builds, parameterized SQL queries only, never add new dependencies for a few lines of logic.
- **Python:** Standard `unittest` coverage for lifecycle, adapter, and protocol changes; capability-gate optional ACP methods instead of assuming support.
- **Performance & Geometry:** Preserve 2D/3D building geometry, Three.js camera physics, Phaser behavior, `PerformanceGovernor` suspension when inactive, and near-refresh-ceiling idle FPS.
- **UI Discipline:** Prefer grouped actions and context menus over proliferating permanent toolbar buttons.

## Security, Privacy & Data-Safety Requirements

- Never commit API keys, `.pfx` certificates, Minisign private keys, tokens, or local databases.
- Preserve OS Credential Manager storage, `StreamRedactor` disk redaction, approved-root canonicalization, Job Object process-tree cleanup, single-use approvals, and strict CSP.
- Preserve user SQLite data across schema migrations (forward-only with rolling backups); never silently reset or delete user workspaces or audit history.
- Do not fabricate status labels (never mark uninstalled CLIs `Ready`, host-supervised runs `Sandboxed`, or local archive actions `Remotely Deleted`).
- Never bundle large ML/voice model weights into the repository or installers.

## Branches, Commits & Pull Requests

- **Branches:** Use descriptive prefixes such as `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, or `chore/<topic>`.
- **Commits:** Write concise, coherent Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`, `chore(scope): ...`). Group logical changes rather than creating artificial per-file commits or rewriting shared history.
- **Pull Requests:**
  1. Explain **what** changed, **why**, and any trade-offs or limitations.
  2. List exact test commands run and their results (distinguish mocked vs. live checks).
  3. Attach screenshots for UI/layout changes (especially 3D/2D office, terminal modes, or Inspector).
  4. Update relevant docs (`README.md`, `CHANGELOG.md`, `docs/`) when user-facing behavior or setup changes.

## Reporting Bugs & Requesting Features

Use GitHub Issues on [`loisekk/AtelierOS`](https://github.com/loisekk/AtelierOS/issues):

- **Bug reports:** Include OS version, AtelierOS version, distribution channel (`GitHub` or `Microsoft Store`), reproduction steps, expected vs. actual behavior, and redacted logs/screenshots (never attach raw API keys or unredacted transcripts).
- **Feature requests:** Describe the workflow problem you are solving, expected behavior, and any security/performance implications.

## License & Attribution

Contributions are submitted under the repository's **Apache License 2.0** ([`LICENSE`](LICENSE)). Keep all third-party notices in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) intact (including LimeZu attribution and The Higalina Vault non-AI-training terms).
