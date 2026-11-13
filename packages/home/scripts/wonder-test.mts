import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "@daughter/state";
import { fromJsonl, unresolvedTopics, wonderAbout, resolveQuestion } from "../src/graph.js";

const home = await mkdtemp(join(tmpdir(), "solaris-wonder-"));
try {
  console.log("wonder:", await wonderAbout(nodeFileSystem, home, "测试话题"));
  console.log("wonder again:", await wonderAbout(nodeFileSystem, home, "测试话题"));
  const nodes = await readFile(join(home, "memory/graph/nodes.jsonl"), "utf8");
  const edges = await readFile(join(home, "memory/graph/edges.jsonl"), "utf8");
  console.log("未解:", unresolvedTopics(fromJsonl(nodes, edges)));
  console.log("resolve:", await resolveQuestion(nodeFileSystem, home, "测试话题", "答案"));
  const nodes2 = await readFile(join(home, "memory/graph/nodes.jsonl"), "utf8");
  const edges2 = await readFile(join(home, "memory/graph/edges.jsonl"), "utf8");
  console.log("结掉后未解:", unresolvedTopics(fromJsonl(nodes2, edges2)));
  console.log("答案文件:", await readFile(join(home, "memory/resolved-questions.ndjson"), "utf8"));
} finally {
  await rm(home, { recursive: true, force: true });
}
