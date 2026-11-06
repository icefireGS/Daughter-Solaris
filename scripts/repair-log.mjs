/**
 * 修复事件日志：去掉重复 id，重算整条哈希链。
 *
 * 为什么会坏：同一秒内两个写入者各数了一遍，都算出 -0000。
 * 现在写入端已经会重试（appendEventSafe），但已经坏掉的文件得先救回来。
 *
 * 重算哈希是**破坏性**的：它改变了历史记录的指纹。所以：
 *   1. 先备份原文件
 *   2. 只删重复 id（保留最早那条）
 *   3. 按顺序重封（prev/hash）
 *   4. 校验通过才落盘
 */

import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { GENESIS_HASH, sealRecord, verifyChain } from "../packages/contracts/src/hash.ts";

const path = process.argv[2] ?? "events.ndjson";
const raw = readFileSync(path, "utf8");

const records = raw
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line));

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

if (dropped === 0) {
  console.log("没有重复 id，不用修");
  process.exit(0);
}

// 重封整条链
let prev = GENESIS_HASH;
const sealed = [];
for (const record of kept) {
  const { hash: _oldHash, prev: _oldPrev, ...rest } = record;
  const next = sealRecord(rest, prev);
  sealed.push(next);
  prev = next.hash;
}

const problems = verifyChain(sealed);
if (problems.length > 0) {
  console.error("重封之后链还是不干净：", problems.slice(0, 3));
  process.exit(1);
}

const backup = `${path}.broken-${Date.now()}`;
copyFileSync(path, backup);

writeFileSync(path, `${sealed.map((s) => JSON.stringify(s)).join("\n")}\n`);

console.log(`原始 ${records.length} 条，丢弃重复 ${dropped} 条，保留 ${sealed.length} 条`);
console.log(`备份：${backup}`);
console.log("链已重封并校验通过");
