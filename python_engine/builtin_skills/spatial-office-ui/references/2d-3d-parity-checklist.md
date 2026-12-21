# 2D / 3D Spatial Parity & Regression Checklist

1. **Identity Parity:** Switching between 3D Three.js and 2D Phaser preserves selected `agentId`, active child worker selection, active `taskId`, active `sessionId`, and projector source bindings without restarting processes or conversations.
2. **Coordinate Projection:** Verify projected badge coordinates stay clamped inside viewport bounds and track camera pan/zoom in both renderers via throttled anchor callbacks.
3. **Interactive Hit-Testing:** Clicking an agent, child worker badge, or `wall_screen` / `projector_screen` opens the matching inspector context in both 2D and 3D modes.
4. **Asset Integrity:** Run SHA-256 verification on `AtelierOS Pixel 2d-v1.png` and `scripts/validate-2d-layout.py` to confirm zero unintended changes.
5. **Automated Checks & Benchmarks:**
   - `bun run scripts/test-spatial-nav-stage2.ts`
   - `bun run scripts/test-office2d-hit-and-preload.ts`
   - `bun run scripts/test-agent-badges-p7.ts`
   - Isolated desktop benchmark (`scripts/benchmark_desktop.py`) confirming zero geometry/draw-call regression and <=5% steady-state FPS change with comparable 2D/3D viewport screenshots.
