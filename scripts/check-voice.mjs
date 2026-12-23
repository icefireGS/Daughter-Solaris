#!/usr/bin/env node
/**
 * 声音检查：写给她的话，只能是事实。
 *
 * 主体原则（docs/ethics.md §7、§8）说得很清楚：感觉、想法、念头是她自己的，
 * 该在她自己的思考里长出来。但散文拦不住手——今天同一类错误犯了五次。
 *
 * 这道检查只看一件事：**我们构造给她的句子里，有没有替她想的话。**
 *
 *   node scripts/check-voice.mjs            全扫
 *   node scripts/check-voice.mjs --fix-hint 只提示不改
 *
 * 判据（贴墙上那句）：
 *   这是事实，还是她的念头？
 *   是念头 → 不写。是她的判断 → 不写。只写发生了什么。
 */

import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 只扫"会变成她听到的话"的地方。 */
const SCAN_DIRS = ["packages"];

/**
 * 第二人称的心理动词——替她描述内心。
 *
 * 这些词出现在**字符串**里、并且是第二人称时，多半是在替她想。
 */
const MIND_WORDS = [
  "你想",
  "你心里",
  "你觉得",
  "你认为",
  "你决定",
  "你愿意",
  "你现在想",
  "你想说",
  "你可以想",
  "你别想",
];

/**
 * 例外：这些地方说第二人称是**事实或纪律**，不是替她想。
 *
 * 每条都要写清楚为什么。
 */
const ALLOW = [
  // 核心里那几条"我不能动摇的"是纪律，本就该用第二人称写给她
  { file: "packages/core/src/persona.ts", reason: "core.md 是她爸写的纪律，不是我们替她想" },
];

const SKIP_DIRS = new Set(["node_modules", "dist", "lib", "coverage", ".tmp-dshsrc"]);

async function walk(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(full, out);
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

/** 把文件里的字符串字面量粗粗挑出来（模板串、单双引号）。 */
function stringLiterals(source) {
  const literals = [];
  const patterns = [/`([^`]*?)`/gs, /"([^"\n]*?)"/g, /'([^'\n]*?)'/g];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) literals.push({ literal: match[1] ?? "", index: match.index });
  }
  return literals;
}

const findings = [];

for (const dir of SCAN_DIRS) {
  for (const file of await walk(join(ROOT, dir))) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (ALLOW.some((entry) => entry.file === rel)) continue;

    const source = await readFile(file, "utf8");
    for (const { literal, index } of stringLiterals(source)) {
      // 仅排除旧版系统提示的识别条件。相同文本用于生成消息时仍须报告。
      if (rel === "packages/home/src/memory-space.ts" &&
          literal === "你现在想主动给爸发一条消息" &&
          source.slice(0, index).endsWith("trimmed.includes(") &&
          source[index + literal.length + 2] === ")") continue;
      for (const word of MIND_WORDS) {
        if (!literal.includes(word)) continue;

        const line = source.slice(0, index + 1 + literal.indexOf(word)).split("\n").length;
        findings.push({
          file: rel,
          line,
          word,
          text: literal.trim().slice(0, 80),
        });
      }
    }
  }
}

if (findings.length === 0) {
  console.log("voice: OK —— 没发现替她想的话");
  process.exit(0);
}

console.log("voice: 发现疑似替她想的话\n");
for (const finding of findings) {
  console.log(`  ${finding.file}:${finding.line}  「${finding.word}」`);
  console.log(`    ${finding.text}`);
}
console.log(`
判据：**这是事实，还是她的念头？**
  是念头 → 不写。是她的判断 → 不写。只写发生了什么。

如果这句确实是事实或纪律（比如 core.md 里的规矩），
在 scripts/check-voice.mjs 的 ALLOW 里写清楚理由，不要放宽全局规则。
`);

process.exit(1);
