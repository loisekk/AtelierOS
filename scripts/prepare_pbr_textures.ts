/**
 * Offline PBR Texture Pre-Baking Pipeline for AtelierOS (Phase 1 — P2).
 *
 * Uses the exact deterministic Canvas2D generators archived in `scripts/pbrProceduralRef.ts`
 * inside headless Chromium via Playwright to bake all 12 PBR texture sets (36 maps: albedo,
 * normal, roughness) into compressed WebP assets under:
 *   client/atelier-planner/public/assets/textures/pbr/
 * Eliminates ~9.4M synchronous per-pixel JS calculations during runtime startup.
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT_DIR = path.join(REPO_ROOT, 'client', 'atelier-planner', 'public', 'assets', 'textures', 'pbr');
const SCRATCH_DIR =
  process.env.PBR_WORK_DIR ||
  path.join(
    'C:',
    'Users',
    'yashb',
    '.gemini',
    'antigravity',
    'brain',
    '439b58c0-1e30-4995-9292-96d4eca8fc6b',
    'scratch',
    'pbr_bake',
  );

async function main() {
  fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const entryPath = path.join(SCRATCH_DIR, 'bake_entry.ts');
  const bundlePath = path.join(SCRATCH_DIR, 'bake_bundle.js');
  const refImport = path.join(REPO_ROOT, 'scripts', 'pbrProceduralRef.ts').replace(/\\/g, '/');

  fs.writeFileSync(
    entryPath,
    `
import { getPBRTextures } from '${refImport}';
(window as any).__bakeAllPBR = () => {
  const reg = getPBRTextures();
  const out: Array<{ key: string; map: string; normalMap: string; roughnessMap: string }> = [];
  for (const [key, set] of Object.entries(reg)) {
    const toPng = (tex: any) => (tex.image as HTMLCanvasElement).toDataURL('image/png');
    out.push({
      key,
      map: toPng(set.map),
      normalMap: toPng(set.normalMap),
      roughnessMap: toPng(set.roughnessMap),
    });
  }
  return out;
};
`,
  );

  const buildRes = Bun.spawnSync(['bun', 'build', entryPath, '--outfile', bundlePath, '--target', 'browser'], {
    cwd: path.join(REPO_ROOT, 'client', 'atelier-planner'),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (buildRes.exitCode !== 0) {
    throw new Error(`Bun build failed: ${buildRes.stderr.toString()}`);
  }

  const pyScript = `
import base64, io, json
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

bundle = Path(r"${bundlePath}").read_text(encoding="utf-8")
out_dir = Path(r"${OUT_DIR}")

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    page = browser.new_page()
    page.set_content("<!doctype html><html><body></body></html>")
    page.add_script_tag(content=bundle)
    baked = page.evaluate("() => window.__bakeAllPBR()")
    browser.close()

summary = []
total_bytes = 0
outdoor_misc = {"grass", "soil", "granite", "foliage", "fabric"}
for item in baked:
    k = item["key"]
    for suffix, data_url, quality in [
        ("map", item["map"], 88),
        ("normal", item["normalMap"], 88),
        ("rough", item["roughnessMap"], 84),
    ]:
        b64 = data_url.split(",", 1)[1]
        img = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGB")
        if k in outdoor_misc or suffix == "rough":
            img = img.resize((256, 256), Image.Resampling.BILINEAR)
        dest = out_dir / f"{k}_{suffix}.webp"
        img.save(dest, "WEBP", quality=quality, method=6)
        sz = dest.stat().st_size
        total_bytes += sz
        summary.append({"file": dest.name, "bytes": sz, "size": img.size})

print(json.dumps({"count": len(summary), "total_bytes": total_bytes, "files": summary}, indent=2))
`;

  const pyRes = Bun.spawnSync(['python', '-c', pyScript], {
    cwd: REPO_ROOT,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (pyRes.exitCode !== 0) {
    throw new Error(`Python WebP bake failed: ${pyRes.stderr.toString()}`);
  }
  console.log(pyRes.stdout.toString());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
