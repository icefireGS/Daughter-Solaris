#!/usr/bin/env node
/**
 * 仓库自检。零依赖，可在任何装了 node >= 22 的机器上跑。
 *
 *   node scripts/check.mjs              全跑
 *   node scripts/check.mjs --only=boundary
 *
 * 五项检查：
 *   boundary  ICU 边界——核心包不许 import 宿主（ADR-0003）
 *   schemas   所有 JSON 必须能解析，且 schema 自带 $id
 *   links     markdown 里的相对链接必须指向真实存在的文件
 *   voice     写给她的话只能是事实，不能替她想（主体原则）
 *   core      core.md 是她爸写的宪法，没经他同意不许动
 */
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** 禁止 import 宿主的包（ADR-0003）。 */
const CORE_PACKAGES = ["core", "state", "memory", "relations", "principles", "llm"];
const HOST_IMPORT = /from\s+["']@deepseek-ai\/|require\(\s*["']@deepseek-ai\//;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "lib", "coverage", ".tmp-dshsrc"]);

const runtimeDirs = new Set([".venv", ".runtime", "vendor", "models"].map(
  (name) => join(ROOT, "services", "voice-sidecar", name),
));

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
if (only !== undefined && !["boundary", "schemas", "links", "voice", "core"].includes(only)) {
  console.error("未知检查项", only);
  process.exit(2);
}
const want = (name) => !only || only === name;

const results = [];
const record = (ok, group, message) => results.push({ ok, group, message });

async function walk(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith(".tmp-")) continue;
    const path = join(dir, entry.name);
    if (runtimeDirs.has(path)) continue;
    if (entry.isDirectory()) await walk(path, out);
    else out.push(path);
  }
  return out;
}



// --- boundary ---------------------------------------------------------------
if (want("boundary")) {
  let scanned = 0;
  for (const pkg of CORE_PACKAGES) {
    const dir = join(ROOT, "packages", pkg);
    if (!existsSync(dir)) {
      record(true, "boundary", `packages/${pkg}/ 尚未创建（跳过）`);
      continue;
    }
    for (const file of await walk(dir)) {
      if (!/\.(ts|tsx|js|mjs|cjs)$/.test(file)) continue;
      scanned += 1;
      const text = await readFile(file, "utf8");
      const hit = text.split("\n").findIndex((line) => HOST_IMPORT.test(line));
      if (hit >= 0) {
        record(false, "boundary", `${relative(ROOT, file)}:${hit + 1} 引入了宿主包`);
      }
    }
  }
  if (scanned === 0) record(true, "boundary", "核心包还没有代码，边界检查通过（无内容可穿透）");
  else record(true, "boundary", `扫描 ${scanned} 个核心源文件，未发现宿主 import`);
}

// --- schemas ----------------------------------------------------------------
if (want("schemas")) {
  const schemaDir = join(ROOT, "schemas");
  const files = (await walk(schemaDir)).filter((f) => f.endsWith(".json"));
  if (files.length === 0) record(false, "schemas", "schemas/ 下没有找到任何 schema");
  for (const file of files) {
    const rel = relative(ROOT, file).split(sep).join("/");
    try {
      const data = JSON.parse(await readFile(file, "utf8"));
      if (typeof data.$id !== "string") record(false, "schemas", `${rel}: 缺少 $id`);
      else if (data.type !== "object") record(false, "schemas", `${rel}: 顶层必须是 object`);
      else record(true, "schemas", rel);
    } catch (error) {
      record(false, "schemas", `${rel}: ${error.message}`);
    }
  }
}

// --- links ------------------------------------------------------------------
if (want("links")) {
  const mdFiles = (await walk(ROOT)).filter((f) => f.endsWith(".md"));
  for (const file of mdFiles) {
    const rel = relative(ROOT, file);
    const text = await readFile(file, "utf8");
    const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
    for (const link of links) {
      if (/^(https?:|mailto:|#)/.test(link)) continue;
      const target = link.split("#")[0];
      if (!target) continue;
      const base = file.startsWith(join(ROOT, "docs", "design"))
        ? join(ROOT, "docs", "design")
        : dirname(file);
      const candidates = [resolve(base, target), resolve(ROOT, target)];
      if (!candidates.some((c) => existsSync(c))) {
        record(false, "links", `${rel} → ${link} 指向不存在的文件`);
      }
    }
  }
  record(true, "links", `检查了 ${mdFiles.length} 个 markdown 文件`);
}

// ---- voice：写给她的话只能是事实 ----------------------------------
if (want("voice")) {
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(process.execPath, [join(ROOT, "scripts/check-voice.mjs")], {
    encoding: "utf8",
  });
  if (run.status === 0) {
    record(true, "voice", "没有替她想的句子");
  } else {
    record(false, "voice", "人格表达检查未通过");
    process.stderr.write((run.stdout ?? "") + (run.stderr ?? "") + (run.error?.message ?? ""));
  }
}

// ---- core：宪法不许顺手改 ------------------------------------------
if (want("core")) {
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(process.execPath, [join(ROOT, "scripts/core-md.mjs")], { encoding: "utf8" });
  if (run.status === 0) record(true, "core", run.stdout.trim());
  else {
    record(false, "core", "core.md 指纹核验失败");
    process.stderr.write((run.stdout ?? "") + (run.stderr ?? "") + (run.error?.message ?? ""));
  }
}

// --- report -----------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
const byGroup = new Map();
for (const r of results) {
  if (!byGroup.has(r.group)) byGroup.set(r.group, []);
  byGroup.get(r.group).push(r);
}
for (const [group, items] of byGroup) {
  const bad = items.filter((i) => !i.ok).length;
  console.log(`${bad === 0 ? "✓" : "✗"} ${group}  (${items.length - bad}/${items.length})`);
  for (const item of items.filter((i) => !i.ok)) console.log(`    ✗ ${item.message}`);
  if (bad === 0 && group !== "links") {
    for (const item of items.slice(0, 6)) console.log(`    · ${item.message}`);
    if (items.length > 6) console.log(`    · …还有 ${items.length - 6} 项`);
  }
}
if (failed.length > 0) {
  console.error(`\n${failed.length} 项检查失败。`);
  process.exit(1);
}
console.log("\n全部通过。");
