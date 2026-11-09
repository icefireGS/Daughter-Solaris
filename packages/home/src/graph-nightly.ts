/**
 * 晚上顺手抽一次关系。
 *
 * 依据 docs/ontology-design.md：抽取**受 schema 约束**、在写盘后异步做，
 * 不在查询时做（查询时抽太贵，而且每次结果不一样）。
 */
import type { ChatResult, LlmPort } from "@daughter/llm";
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";
import { buildGraph, fromJsonl, mergeTriples, toJsonl, type GraphSourceEvent } from "./graph.js";
import { EXTRACT_PROMPT, SCHEMA, parseTriples } from "./graph-extract.js";

export interface ExtractGraphResult {
  studied: number;
  accepted: number;
  nodes: number;
  edges: number;
}

/** 读最近几天的记录，抽三元组，并进图。抽不出来就不动图。 */
export async function extractGraph(
  fs: FileSystemPort,
  homeDir: string,
  llm: LlmPort,
  options: { days?: number; now?: Date } = {},
): Promise<ExtractGraphResult> {
  const days = options.days ?? 3;
  const now = options.now ?? new Date();

  const eventsPath = homePath(homeDir, "memory/events.ndjson");
  if (!(await fs.exists(eventsPath))) return { studied: 0, accepted: 0, nodes: 0, edges: 0 };

  const events = (await fs.readFile(eventsPath))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as GraphSourceEvent];
      } catch {
        return [];
      }
    });

  const from = now.getTime() - days * 86_400_000;
  const lines: string[] = [];

  for (const event of events) {
    const at = Date.parse(event.ts);
    if (!Number.isFinite(at) || at < from) continue;

    const body = event.type === "turn" ? event.data?.text : event.data?.what;
    if (typeof body !== "string" || body.trim() === "") continue;
    if (body.trimStart().startsWith("（")) continue;
    lines.push(`${event.ts.slice(0, 16)} ${body.trim().slice(0, 80)}`);
  }

  if (lines.length === 0) return { studied: 0, accepted: 0, nodes: 0, edges: 0 };

  let answer: ChatResult | null = null;
  try {
    answer = await llm.complete({
      messages: [
        { role: "system", content: EXTRACT_PROMPT },
        { role: "user", content: lines.slice(-120).join("\n") },
      ],
    });
  } catch {
    answer = null;
  }

  const triples = parseTriples(answer?.text ?? "");

  const nodesPath = homePath(homeDir, "memory/graph/nodes.jsonl");
  const edgesPath = homePath(homeDir, "memory/graph/edges.jsonl");

  const base =
    (await fs.exists(nodesPath)) && (await fs.exists(edgesPath))
      ? fromJsonl(await fs.readFile(nodesPath), await fs.readFile(edgesPath))
      : buildGraph(events);

  const merged = mergeTriples(base, triples, { when: now.toISOString(), source: "extract" });
  const { nodes, edges } = toJsonl(merged);

  await fs.writeFile(nodesPath, nodes);
  await fs.writeFile(edgesPath, edges);
  await fs.writeFile(homePath(homeDir, "memory/graph/schema.json"), `${JSON.stringify(SCHEMA, null, 2)}\n`);

  return {
    studied: lines.length,
    accepted: triples.length,
    nodes: merged.nodes.length,
    edges: merged.edges.length,
  };
}
