/**
 * 用她自己的记忆做一次小检索基准。
 *
 * 方法（不需要模型、不需要判官）：
 *   1. 把她的 turn 原文当语料
 *   2. 从每条里剪一段原文当"问题"（只有原文能答出来的那种）
 *   3. 看检索能不能把**那一条**排进前 k
 *
 * 比的不是"像不像人"，是**找不找得回来**——和公开基准同一把尺。
 */

import { readFileSync } from "node:fs";
import { buildIndex, search, tokenize } from "../packages/core/src/bm25.ts";

const path = process.argv[2];
if (!path) {
  console.error("用法：tsx scripts/memory-bench.mjs <events.ndjson>");
  process.exit(1);
}

const docs = [];
for (const line of readFileSync(path, "utf8").split("\n")) {
  if (line.trim() === "") continue;
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    continue;
  }
  if (event.type !== "turn" && event.data?.kind !== "diary") continue;
  const text = typeof event.data?.text === "string" ? event.data.text.trim() : "";
  if (text.length < 8) continue;
  docs.push({ id: event.id, text });
}

if (docs.length < 4) {
  console.log(`语料太少（${docs.length} 条），跑不出有意义的数`);
  process.exit(0);
}

const index = buildIndex(docs);

/** 老办法：二元组字面重合计数。 */
function oldScore(query, text) {
  const grams = new Set(tokenize(query));
  let hits = 0;
  for (const gram of tokenize(text)) if (grams.has(gram)) hits += 1;
  return hits;
}

function oldRank(query, k) {
  return docs
    .map((doc) => ({ id: doc.id, score: oldScore(query, doc.text) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((hit) => hit.id);
}

function rankOf(ids, target) {
  const at = ids.indexOf(target);
  return at < 0 ? Infinity : at + 1;
}

const KS = [1, 3, 8];
const stats = { bm25: Object.fromEntries(KS.map((k) => [k, 0])), old: Object.fromEntries(KS.map((k) => [k, 0])) };
let total = 0;

for (const doc of docs) {
  // 从原文里剪一段当中段的问题，保证"只有原文答得出"
  const chars = doc.text.replace(/\s+/g, "");
  if (chars.length < 8) continue;
  const start = Math.floor(chars.length / 3);
  const query = chars.slice(start, start + 8);
  if (query.length < 6) continue;

  total += 1;
  const bm25Ids = search(index, query, 8).map((hit) => hit.id);
  const oldIds = oldRank(query, 8);

  for (const k of KS) {
    if (rankOf(bm25Ids, doc.id) <= k) stats.bm25[k] += 1;
    if (rankOf(oldIds, doc.id) <= k) stats.old[k] += 1;
  }
}

console.log(`语料 ${docs.length} 条，题目 ${total} 道，top-k 命中率：`);
for (const k of KS) {
  const bm25 = ((stats.bm25[k] / total) * 100).toFixed(1);
  const old = ((stats.old[k] / total) * 100).toFixed(1);
  console.log(`  top-${k}   BM25 ${bm25}%   （老办法 ${old}%）`);
}
