#!/usr/bin/env node
/**
 * 把她的记忆推到云端索引。
 *
 *   node scripts/index-memory.mjs          增量（只推没推过的）
 *   node scripts/index-memory.mjs --full   全量重建
 *
 * 推什么：id + 向量 + 元数据。**原文留在本地，一个字都不上传。**
 *
 * 断了也没事：进度记在 memory/.index-cursor，重跑接着来。
 */
import { existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_COLLECTION,
  ensureCollection,
  fingerprint,
  embed,
  upsertPoints,
} from "@daughter/senses";

const home = join(homedir(), "daughter");
const full = process.argv.includes("--full");

const config = JSON.parse(
  readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""),
);

const embedding = config.embedding;
const qdrant = {
  url: config.qdrant?.url ?? "",
  apiKey: config.qdrant?.apiKey ?? "",
  collection: config.qdrant?.collection ?? DEFAULT_COLLECTION,
};

if (!embedding?.apiKey) {
  console.log("缺 embedding 配置（standalone.json 的 embedding 段）。");
  process.exit(1);
}
if (qdrant.url === "" || qdrant.apiKey === "") {
  console.log("缺 qdrant 配置（standalone.json 的 qdrant 段：url + apiKey）。");
  process.exit(1);
}

// 读事件
const eventsPath = join(home, "memory", "events.ndjson");
const lines = readFileSync(eventsPath, "utf8").split("\n").filter((line) => line.trim() !== "");

/** 只索引有内容的：她说过的话、她看的、她写的。 */
const wanted = [];
for (const line of lines) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    continue;
  }

  if (event.type === "turn" && typeof event.data?.text === "string" && event.data.text.trim() !== "") {
    wanted.push({ id: event.id, ts: event.ts, kind: "turn", text: event.data.text });
  } else if (event.type === "note" && typeof event.data?.what === "string") {
    wanted.push({
      id: event.id,
      ts: event.ts,
      kind: event.data.kind ?? "note",
      text: event.data.what,
    });
  }
}

// 增量：读游标
const cursorPath = join(home, "memory", ".index-cursor");
const donePath = join(home, "memory", ".index-done");
const done = new Set(
  !full && existsSync(donePath) ? readFileSync(donePath, "utf8").split("\n").filter(Boolean) : [],
);
const todo = full ? wanted : wanted.filter((item) => !done.has(item.id));

console.log(`总共 ${wanted.length} 条，这次要推 ${todo.length} 条${full ? "（全量）" : ""}`);

if (todo.length === 0) {
  console.log("没有新的，索引是最新的。");
  process.exit(0);
}

await ensureCollection(qdrant, 1024);

const BATCH = 32;
let pushed = 0;

for (let start = 0; start < todo.length; start += BATCH) {
  const slice = todo.slice(start, start + BATCH);
  const vectors = await embed(
    slice.map((item) => item.text.slice(0, 200)),
    embedding,
  );

  const points = [];
  slice.forEach((item, index) => {
    const vector = vectors[index] ?? [];
    if (vector.length === 0) return;
    points.push({
      id: item.id,
      vector,
      payload: { eventId: item.id, kind: item.kind, ts: item.ts },
    });
  });

  const ok = await upsertPoints(qdrant, points);
  if (!ok) {
    console.log(`第 ${start} 批推失败了，进度已保存，重跑能接着来。`);
    break;
  }

  pushed += points.length;
  for (const point of points) done.add(point.id);
  writeFileSync(donePath, [...done].join("\n") + "\n");
  writeFileSync(cursorPath, new Date().toISOString());
  console.log(`  已推 ${pushed} / ${todo.length}`);
}

console.log(`完成。云端现在有 ${done.size} 条索引（原文一个字节都没上去）。`);
