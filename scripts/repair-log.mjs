/**
 * 修事件日志：去重 + 重封哈希链。
 *
 * 两种坏法，都真发生过：
 *   · 同一秒两个写入者 → id 撞车
 *   · 两个写入者交替 → 链分叉（prev 指向了旧链尾）
 *
 * 写入端已经修好了（appendEventSafe：每次重读链尾 + 进程内串行），
 * 这个脚本负责把已经坏掉的文件救回来。
 *
 * 重封会改变历史记录的指纹，所以：**先备份**，而且只在真的坏了才动。
 */

import { readFileSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { GENESIS_HASH, sealRecord, verifyChain } from "../packages/contracts/src/hash.ts";

const path = process.argv[2];
if (!path || !existsSync(path)) {
  console.error("用法：tsx scripts/repair-log.mjs <events.ndjson>");
  process.exit(1);
}

const records = readFileSync(path, "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line));

const before = verifyChain(records);
const seen = new Set();
const kept = [];
let dropped = 0;

for (const record of records) {
  if (seen.has(record.id)) {
    dropped += 1;
    continue;
  }
  seen.add(record.id);
  kept.push(record);
}

if (before.length === 0 && dropped === 0) {
  console.log("链是好的，不用修");
  process.exit(0);
}

let prev = GENESIS_HASH;
const sealed = [];
for (const record of kept) {
  const { hash: _hash, prev: _prev, ...rest } = record;
  const next = sealRecord(rest, prev);
  sealed.push(next);
  prev = next.hash;
}

const after = verifyChain(sealed);
if (after.length > 0) {
  console.error("重封之后还是坏的：", after.slice(0, 3));
  process.exit(1);
}

const backup = `${path}.broken-${Date.now()}`;
copyFileSync(path, backup);
writeFileSync(path, `${sealed.map((s) => JSON.stringify(s)).join("\n")}\n`);

console.log(`原始 ${records.length} 条，丢弃重复 ${dropped} 条，保留 ${sealed.length} 条`);
console.log(`原有问题：${before.length} 处（${before.slice(0, 3).map((p) => `#${p.index}:${p.kind}`).join(", ")}）`);
console.log(`备份：${backup}`);
console.log("链已重封并校验通过");
