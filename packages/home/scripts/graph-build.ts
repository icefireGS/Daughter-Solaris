/**
 * 重建她的图（L1）。
 *
 *   pnpm graph:build
 *
 * 从 events.ndjson 派生 nodes/edges，写到 memory/graph/。
 * 删了能重建——原始记录才是家底。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { buildGraph, toJsonl, type GraphSourceEvent } from "../src/graph.js";

const home = join(homedir(), "daughter");
const eventsPath = join(home, "memory", "events.ndjson");

if (!existsSync(eventsPath)) {
  console.log("没有账本：", eventsPath);
  process.exit(1);
}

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

const graph = buildGraph(events);
const { nodes, edges } = toJsonl(graph);

const dir = join(home, "memory", "graph");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "nodes.jsonl"), nodes, "utf8");
writeFileSync(join(dir, "edges.jsonl"), edges, "utf8");

const byType: Record<string, number> = {};
for (const node of graph.nodes) byType[node.type] = (byType[node.type] ?? 0) + 1;
const byRel: Record<string, number> = {};
for (const edge of graph.edges) byRel[edge.rel] = (byRel[edge.rel] ?? 0) + 1;

console.log(`节点 ${graph.nodes.length}（${JSON.stringify(byType)}）`);
console.log(`关系 ${graph.edges.length}（${JSON.stringify(byRel)}）`);
console.log(`写到 ${dir}`);
