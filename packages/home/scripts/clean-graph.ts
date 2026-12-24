/**
 * 一次性清理图里的脏数据。
 *
 *  · 身份重复：n:person:self 和 n:person:我 是同一个"她"
 *  · 实体同步留下的：n:爸、n:700003、n:示例联系人B（名字节点）
 *  · 测试残留：n:work:测试
 *
 * 规则：统一到规范 id，去掉实体属性节点（那些留在 entities.json 里），
 * 合并重复边。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = join(homedir(), "daughter");
const nodesPath = join(home, "memory", "graph", "nodes.jsonl");
const edgesPath = join(home, "memory", "graph", "edges.jsonl");

if (!existsSync(nodesPath)) {
  console.log("没有图");
  process.exit(0);
}

const nodes = readFileSync(nodesPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const edges = readFileSync(edgesPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

/** 规范 id：同一个东西只有一个 id。 */
const canonical = (node: { id: string; name: string; type: string }): string => {
  if (node.type === "person" && node.name === "我") return "n:person:self";
  if (node.type === "person" && node.name === "爸") return "n:person:爸";
  return node.id;
};

/** 这些节点不该在图里（身份属性留在 entities.json）。 */
const DROP_NAMES = new Set(["测试"]);
const identity = JSON.parse(readFileSync(join(home, "private-identity.json"), "utf8"));
if (!identity.qqOwnerId || !Array.isArray(identity.ownerAliases)) throw new Error("Missing local identity");
const dropIds = new Set(["爸", identity.qqOwnerId, ...identity.ownerAliases].map(name => "n:" + name));

const idMap = new Map<string, string>();
const keep = new Map<string, { id: string; type: string; name: string; first_seen?: string; last_seen?: string }>();

for (const node of nodes) {
  if (DROP_NAMES.has(node.name) || dropIds.has(node.id)) {
    idMap.set(node.id, "");
    continue;
  }
  const id = canonical(node);
  idMap.set(node.id, id);

  const existing = keep.get(id);
  if (existing === undefined) {
    keep.set(id, { ...node, id });
    continue;
  }
  // 合并：名字保留第一个，时间取最早的 first / 最晚的 last
  existing.first_seen =
    existing.first_seen !== undefined && node.first_seen !== undefined && node.first_seen < existing.first_seen
      ? node.first_seen
      : existing.first_seen;
  existing.last_seen =
    existing.last_seen !== undefined && node.last_seen !== undefined && node.last_seen > existing.last_seen
      ? node.last_seen
      : existing.last_seen;
}

const seen = new Set<string>();
const keptEdges = [];

for (const edge of edges) {
  const from = idMap.get(edge.from) ?? edge.from;
  const to = idMap.get(edge.to) ?? edge.to;
  if (from === "" || to === "") continue;
  if (from === to) continue;

  const key = `${from}|${edge.rel}|${to}`;
  if (seen.has(key)) continue;
  seen.add(key);

  keptEdges.push({ ...edge, from, to });
}

writeFileSync(nodesPath, [...keep.values()].map((n) => JSON.stringify(n)).join("\n") + "\n");
writeFileSync(edgesPath, keptEdges.map((e) => JSON.stringify(e)).join("\n") + "\n");

console.log(`节点 ${nodes.length} → ${keep.size}`);
console.log(`边   ${edges.length} → ${keptEdges.length}`);
