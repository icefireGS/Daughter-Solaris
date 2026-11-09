/**
 * 受约束抽取：让模型在她的记录里找关系，只认 schema 里的。
 *
 *   pnpm graph:extract [天数]
 *
 * 读最近 N 天的记录 → 抽三元组 → 校验 → 并进图 → 写回。
 * 抽不出来就不抽，图不会变脏。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { buildGraph, fromJsonl, mergeTriples, toJsonl, type GraphSourceEvent } from "../src/graph.js";
import { EXTRACT_PROMPT, SCHEMA, parseTriples } from "../src/graph-extract.js";

const home = join(homedir(), "daughter");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));
const days = Number(process.argv[2] ?? 7);

const eventsPath = join(home, "memory", "events.ndjson");
const graphDir = join(home, "memory", "graph");
mkdirSync(graphDir, { recursive: true });

const events = readFileSync(eventsPath, "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .flatMap((line) => {
    try {
      return [JSON.parse(line) as GraphSourceEvent];
    } catch {
      return [];
    }
  });

// 只抽最近 N 天，且只要"有话说"的：对话和她看过想过的
const from = Date.now() - days * 86_400_000;
const lines: string[] = [];
for (const event of events) {
  const at = Date.parse(event.ts);
  if (!Number.isFinite(at) || at < from) continue;

  const body =
    event.type === "turn"
      ? event.data?.text
      : event.data?.what;
  if (typeof body !== "string" || body.trim() === "") continue;
  if (body.trimStart().startsWith("（")) continue;

  lines.push(`${event.ts.slice(0, 16)} ${body.trim().slice(0, 80)}`);
}

if (lines.length === 0) {
  console.log("最近这些天没有可抽的记录。");
  process.exit(0);
}

console.log(`取材 ${lines.length} 行（最近 ${days} 天）`);

const response = await fetch(`${config.llm.baseUrl}/chat/completions`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${config.llm.apiKey}` },
  body: JSON.stringify({
    model: config.llm.model,
    messages: [
      { role: "system", content: EXTRACT_PROMPT },
      { role: "user", content: lines.slice(-120).join("\n") },
    ],
    temperature: 0.2,
  }),
});

if (!response.ok) {
  console.log(`抽取失败：HTTP ${response.status}`);
  process.exit(1);
}

const payload = await response.json();
const raw = payload.choices?.[0]?.message?.content ?? "";
const triples = parseTriples(raw);

console.log(`模型给了 ${triples.length} 条通过 schema 的`);

// 读现有图（没有就从账本重建）
const nodesPath = join(graphDir, "nodes.jsonl");
const edgesPath = join(graphDir, "edges.jsonl");
const base = existsSync(nodesPath) && existsSync(edgesPath)
  ? fromJsonl(readFileSync(nodesPath, "utf8"), readFileSync(edgesPath, "utf8"))
  : buildGraph(events);

const merged = mergeTriples(base, triples, { when: new Date().toISOString(), source: "extract" });
const { nodes, edges } = toJsonl(merged);

writeFileSync(nodesPath, nodes, "utf8");
writeFileSync(edgesPath, edges, "utf8");
writeFileSync(join(graphDir, "schema.json"), `${JSON.stringify(SCHEMA, null, 2)}\n`, "utf8");

console.log(`图现在：节点 ${merged.nodes.length} / 关系 ${merged.edges.length}`);
for (const triple of triples) {
  console.log(`  ${triple.from.name} --${triple.rel}--> ${triple.to.name}`);
}
