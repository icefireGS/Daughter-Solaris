// Render a childlike crayon scene with the Kindergrimm sketch engine.
// Usage: node render.mjs --scene "爸和我手拉手，太阳" --out out.png [--seed 123]

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function arg(name, fallback = "") {
  const index = process.argv.indexOf("--" + name);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
}

const scene = arg("scene", "爸和我手拉手，太阳，一栋房子");
const out = arg("out", join(here, "child.png"));
const seedArg = Number(arg("seed", "0"));
const seed = Number.isFinite(seedArg) && seedArg > 0 ? seedArg : Math.floor(Math.random() * 0x7fffffff);

const rng = readFileSync(join(here, "kindergrimm", "rng.js"), "utf8").replace(/^export\s+/gm, "");
const sketch = readFileSync(join(here, "kindergrimm", "sketch.js"), "utf8")
  .replace(/^import[^;]+;\s*$/gm, "")
  .replace(/^export\s+const\s+/gm, "const ")
  .replace(/^export\s+class\s+/gm, "class ")
  .replace(/^export\s+function\s+/gm, "function ");
const draw = readFileSync(join(here, "scene.js"), "utf8");

const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#f6f1e5;overflow:hidden}canvas{display:block}</style></head>
<body>
<script>${rng}</script>
<script>${sketch}</script>
<script>${draw}
var canvas = new Sketch(900, 680);
(function(){
  var s = canvas;
  // drawChildScene builds its own Sketch; instead reuse by calling with global override:
})();
</script>
<script>
(function(){
  // drawChildScene creates a Sketch and appends it at the end
  drawChildScene(${seed}, ${JSON.stringify(scene)});
})();
</script>
</body></html>`;

const dir = mkdtempSync(join(tmpdir(), "solaris-child-"));
const htmlPath = join(dir, "scene.html");
writeFileSync(htmlPath, html, "utf8");

const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
if (!existsSync(edge)) {
  console.log(JSON.stringify({ ok: false, error: "找不到 Edge" }));
  process.exit(2);
}

const profile = join(dir, "profile");
try {
  execFileSync(
    edge,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--force-device-scale-factor=1",
      "--window-size=900,680",
      `--user-data-dir=${profile}`,
      "--virtual-time-budget=6000",
      `--screenshot=${out}`,
      "file:///" + htmlPath.replace(/\\/g, "/"),
    ],
    { timeout: 60_000, stdio: "ignore" },
  );
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: "截图失败：" + String(error).slice(0, 160) }));
  process.exit(3);
}

try {
  const size = statSync(out).size;
  if (size < 5000) {
    console.log(JSON.stringify({ ok: false, error: "截图太小（" + size + "B）" }));
    process.exit(4);
  }
  try { unlinkSync(htmlPath); } catch {}
  console.log(JSON.stringify({ ok: true, path: out, seed, bytes: size }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: String(error).slice(0, 160) }));
  process.exit(5);
}
