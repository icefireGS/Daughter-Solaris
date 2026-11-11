/**
 * 账本修复：双实例抢写可能留下重复 id 或坏行。
 * 只读校验 + 去重写回，保留第一次出现的那条。
 *
 * 用法：pnpm repair:ledger
 */
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const file = join(home, "memory", "events.ndjson");
const raw = readFileSync(file, "utf8").split("\n").filter((line) => line.trim() !== "");

const seen = new Set<string>();
const kept: string[] = [];
let duplicated = 0;
let broken = 0;

for (const line of raw) {
  let event: { id?: string };
  try {
    event = JSON.parse(line) as { id?: string };
  } catch {
    broken += 1;
    continue;
  }
  const id = typeof event.id === "string" ? event.id : "";
  if (id === "") {
    broken += 1;
    continue;
  }
  if (seen.has(id)) {
    duplicated += 1;
    continue;
  }
  seen.add(id);
  kept.push(line);
}

if (duplicated > 0 || broken > 0) {
  copyFileSync(file, `${file}.before-repair`);
  writeFileSync(file, `${kept.join("\n")}\n`, "utf8");
}

console.log(`总行 ${raw.length}，保留 ${kept.length}`);
console.log(`重复 id 去掉 ${duplicated} 条，坏行 ${broken} 条`);
if (duplicated > 0 || broken > 0) console.log(`备份：${file}.before-repair`);
