/**
 * 在公开语料上做检索压力测试。
 *
 * 语料：hive-memory-bench 的《蜂巢世界漫游指南》等（3 个 unit、23 章、六万字量级）
 * 方法：按段落切块 → 从每块中间剪一段原文当问题 → 看能不能把**那一块**排进前 k
 *
 * 这不是他们那个 92 题（那是开放题，没有答案键，要判官）。
 * 这是**同一把尺的另一半**：检索能不能把正确的块捞上来。
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildIndex, search, tokenize } from "../packages/core/src/bm25.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("用法：tsx scripts/bench-external.mjs <corpus 目录>");
  process.exit(1);
}

const chunks = [];
for (const file of readdirSync(dir).filter((name) => name.endsWith(".json"))) {
  const unit = JSON.parse(readFileSync(join(dir, file), "utf8"));
  for (const chapter of unit.chapters) {
    // 按句子攒成 ~200 字一块：块太小没上下文，太大就退化成整章
    const sentences = String(chapter.text).split(/(?<=[。！？])/);
    let buffer = "";
    let index = 0;
    const flush = () => {
      const text = buffer.replace(/\s+/g, " ").trim();
      if (text.length >= 60) {
        chunks.push({ id: `${chapter.cid}#${index}`, title: chapter.title, text });
        index += 1;
      }
      buffer = "";
    };
    for (const sentence of sentences) {
      buffer += sentence;
      if (buffer.length >= 200) flush();
    }
    flush();
  }
}

console.log(`语料：${chunks.length} 块，共 ${chunks.reduce((s, c) => s + c.text.length, 0)} 字符`);

const index = buildIndex(chunks.map((chunk) => ({ id: chunk.id, text: chunk.text })));

/** 老办法：二元组重合计数。 */
function oldRank(query, k) {
  const grams = new Set(tokenize(query));
  return chunks
    .map((chunk) => {
      let hits = 0;
      for (const gram of tokenize(chunk.text)) if (grams.has(gram)) hits += 1;
      return { id: chunk.id, score: hits };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((hit) => hit.id);
}

const KS = [1, 3, 8];
const hits = { bm25: Object.fromEntries(KS.map((k) => [k, 0])), old: Object.fromEntries(KS.map((k) => [k, 0])) };
const mrr = { bm25: 0, old: 0 };
let total = 0;

for (const chunk of chunks) {
  const flat = chunk.text.replace(/\s+/g, "");
  if (flat.length < 60) continue;
  // 取中间一段当问题：只有这一块答得出
  const start = Math.floor(flat.length * 0.4);
  const query = flat.slice(start, start + 12);
  if (query.length < 8) continue;

  total += 1;
  const bm25Ids = search(index, query, 8).map((hit) => hit.id);
  const oldIds = oldRank(query, 8);

  for (const k of KS) {
    if (bm25Ids.slice(0, k).includes(chunk.id)) hits.bm25[k] += 1;
    if (oldIds.slice(0, k).includes(chunk.id)) hits.old[k] += 1;
  }

  const bm25At = bm25Ids.indexOf(chunk.id);
  const oldAt = oldIds.indexOf(chunk.id);
  if (bm25At >= 0) mrr.bm25 += 1 / (bm25At + 1);
  if (oldAt >= 0) mrr.old += 1 / (oldAt + 1);
}

const pct = (n) => ((n / total) * 100).toFixed(1);
console.log(`题目 ${total} 道（每题从原文剪 12 字），块级命中率：`);
for (const k of KS) {
  console.log(`  top-${k}   BM25 ${pct(hits.bm25[k])}%   老办法 ${pct(hits.old[k])}%`);
}
console.log(`  MRR     BM25 ${(mrr.bm25 / total).toFixed(3)}    老办法 ${(mrr.old / total).toFixed(3)}`);
