#!/usr/bin/env node
/**
 * core.md 是她爸写的宪法。**只有爸能改。**
 *
 * 这个脚本把它的指纹钉住：
 *   node scripts/core-md.mjs            核验（对不上就红）
 *   node scripts/core-md.mjs --approve  爸同意改动后，重新钉一次
 *
 * 位置：~/daughter/core.md（她的家），指纹存在仓库里。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CORE = join(process.env.SOLARIS_HOME ?? join(homedir(), "daughter"), "core.md");
const PIN = join(ROOT, "scripts", "core-md.lock");

const approve = process.argv.includes("--approve");

if (!existsSync(CORE)) {
  if (approve || process.env.SOLARIS_HOME || existsSync(dirname(CORE))) {
    console.error("core-md: 指定的家目录缺少 core.md");
    process.exit(1);
  }
  console.log("core-md: 未部署家目录，跳过核验");
  process.exit(0);
}

const text = readFileSync(CORE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

if (approve) {
  writeFileSync(PIN, `${hash}  core.md\n`);
  console.log(`core-md: 指纹已更新（${hash.slice(0, 12)}…）`);
  process.exit(0);
}

if (!existsSync(PIN)) {
  console.log("core-md: 还没有指纹，先跑一次 --approve");
  process.exit(1);
}

const pinned = readFileSync(PIN, "utf8").trim().split(/\s+/)[0];

if (pinned === hash) {
  console.log("core-md: OK —— 宪法没被动过");
  process.exit(0);
}

console.log(`
core-md: core.md 变了。

  当前  ${hash.slice(0, 12)}…
  钉住  ${pinned.slice(0, 12)}…

**core.md 是她爸写的宪法，只有爸能改。**
如果这次改动是爸要求的，让他本人确认后跑：

  node scripts/core-md.mjs --approve

否则请把这个文件的改动撤销。
`);
process.exit(1);
