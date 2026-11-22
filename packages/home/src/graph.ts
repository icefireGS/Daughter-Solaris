/**
 * 从账本里派生出图（L1）。
 *
 * 依据 docs/ontology-design.md：**确定性派生优先**——
 * 看过的、想过的、说过话的人，这些都是白拿的，不用模型。
 * 只有"角色关系/因果/概念"才留给 LLM 抽取（后面再说）。
 *
 * 图是可重建的：删了重新跑一遍就行，原始记录才是家底。
 */

import { homePath } from "./layout.js";

export type EntityType = "person" | "work" | "topic" | "event" | "place";

export interface GraphNode {
  id: string;
  type: EntityType;
  name: string;
  attrs?: Record<string, string>;
  /** 什么时候知道的。 */
  first_seen?: string;
  last_seen?: string;
}

/** 可信度排序：她自己认的 > 直接观察 > 引述 > 抽取推断。 */
export function provenanceRank(edge: GraphEdge): number {
  switch (edge.provenance) {
    case "hers":
      return 0;
    case "observed":
      return 1;
    case "claim":
      return 2;
    case "inferred":
      return 3;
    default:
      return 2;
  }
}

export interface GraphEdge {
  from: string;
  rel: string;
  to: string;
  /** 发生时间。 */
  when: string;
  /** 这条事实从哪条事件来的。 */
  source?: string;
  /** 有效期：null 表示到现在还成立。 */
  valid_to?: string | null;
  /**
   * 这条事实怎么来的：
   *   observed 直接观察（系统事实）
   *   claim    某人说过
   *   inferred 抽取层判断（LLM）
   *   hers     她自己认定
   */
  provenance?: "observed" | "claim" | "inferred" | "hers";
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** 账本里能当输入的形状。 */
export interface GraphSourceEvent {
  id: string;
  ts: string;
  type: string;
  data?: {
    role?: string;
    text?: string;
    kind?: string;
    what?: string;
    thread?: string;
  };
}

const SELF = "n:person:self";

function slug(text: string, max = 24): string {
  return text
    .replace(/[\s\u3000]+/g, "")
    .replace(/[「」《》<>/\\?？!！,，。.：:；;'"（）()]/g, "")
    .slice(0, max);
}

export function personId(thread: string): string {
  return `n:person:${slug(thread, 30) || "unknown"}`;
}

export function workId(title: string): string {
  return `n:work:${slug(title)}`;
}

export function topicId(name: string): string {
  return `n:topic:${slug(name)}`;
}

/**
 * 账本 → 图。
 *
 * 不调模型、不联网，同样输入永远得到同样输出。
 */
export function buildGraph(events: readonly GraphSourceEvent[]): Graph {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];

  const touch = (node: GraphNode, ts: string): void => {
    const existing = nodes.get(node.id);
    if (existing === undefined) {
      nodes.set(node.id, { ...node, first_seen: ts, last_seen: ts });
      return;
    }
    if (existing.last_seen === undefined || ts > existing.last_seen) existing.last_seen = ts;
    if (existing.first_seen === undefined || ts < existing.first_seen) existing.first_seen = ts;
  };

  // 她自己
  if (events.length > 0) {
    const first = events[0];
    if (first !== undefined) {
      touch({ id: SELF, type: "person", name: "我", attrs: { relation: "self" } }, first.ts);
    }
  }

  for (const event of events) {
    const data = event.data;
    if (data === undefined) continue;

    // 对话：说话的人
    if (event.type === "turn") {
      const thread = data.thread ?? "";
      if (thread !== "") {
        touch(
          { id: personId(thread), type: "person", name: thread.replace(/^qq:/, ""), attrs: { thread } },
          event.ts,
        );
      }
      continue;
    }

    if (event.type !== "note") continue;

    // 看过的：她 --看过--> 作品
    if (data.kind === "watched" && typeof data.what === "string") {
      const title = data.what.trim();
      if (title === "") continue;
      touch({ id: workId(title), type: "work", name: title, attrs: { kind: "video" } }, event.ts);
      edges.push({
        from: SELF,
        rel: "看过",
        to: workId(title),
        when: event.ts,
        source: event.id,
        valid_to: null,
        provenance: "observed",
      });
      continue;
    }

    // 想知道的：她 --想知道--> 话题（未解）
    if (data.kind === "wished" && typeof data.what === "string") {
      const name = data.what.trim();
      if (name === "") continue;
      touch({ id: topicId(name), type: "topic", name, attrs: { status: "未解" } }, event.ts);
      edges.push({
        from: SELF,
        rel: "想知道",
        to: topicId(name),
        when: event.ts,
        source: event.id,
        valid_to: null,
        provenance: "hers",
      });
      continue;
    }
  }

  return {
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges,
  };
}

/** 把图渲染成 JSONL（一行一个，方便 diff 和追加）。 */
export function toJsonl(graph: Graph): { nodes: string; edges: string } {
  return {
    nodes: graph.nodes.map((node) => JSON.stringify(node)).join("\n") + (graph.nodes.length ? "\n" : ""),
    edges: graph.edges.map((edge) => JSON.stringify(edge)).join("\n") + (graph.edges.length ? "\n" : ""),
  };
}

/** 从 JSONL 读回来（坏行跳过）。 */
export function fromJsonl(nodesText: string, edgesText: string): Graph {
  const parse = <T>(text: string): T[] =>
    text
      .split("\n")
      .filter((line) => line.trim() !== "")
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as T];
        } catch {
          return [];
        }
      });

  return { nodes: parse<GraphNode>(nodesText), edges: parse<GraphEdge>(edgesText) };
}

/** 某个实体在几跳之内连着谁——给她的是"一小块图"，不是一堆句子。 */
export function neighborhood(
  graph: Graph,
  id: string,
  hops = 2,
  limit = 24,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const seenNodes = new Set<string>([id]);
  const takenEdges: GraphEdge[] = [];
  let frontier = [id];

  for (let hop = 0; hop < hops; hop += 1) {
    const next: string[] = [];

    for (const current of frontier) {
      for (const edge of graph.edges) {
        if (edge.from !== current && edge.to !== current) continue;
        if (takenEdges.some((existing) => existing === edge)) continue;

        takenEdges.push(edge);
        const other = edge.from === current ? edge.to : edge.from;
        if (!seenNodes.has(other)) {
          seenNodes.add(other);
          next.push(other);
        }
        if (takenEdges.length >= limit) break;
      }
      if (takenEdges.length >= limit) break;
    }

    frontier = next;
    if (frontier.length === 0) break;
  }

  return {
    nodes: [...seenNodes].flatMap((nodeId) => {
      const node = byId.get(nodeId);
      return node === undefined ? [] : [node];
    }),
    edges: takenEdges,
  };
}

/** 按名字找实体（给检索当入口）。 */
export function findEntities(graph: Graph, query: string, limit = 5): GraphNode[] {
  const clean = query.replace(/s+/g, "").replace(/[「」《》<>/\?？!！,，。.：:；;'"（）()]/g, "");
  if (clean === "") return [];

  // 整句对整名比较是匹配不上的（"你还记得影之刃零吗" vs "【影之刃零】真最终boss战"）。
  // 用 2~4 字的片段比：**名字里出现的片段越长，分越高**。
  const scored = graph.nodes
    .map((node) => {
      const name = node.name.replace(/[「」《》【】]/g, "");
      let score = 0;

      for (const size of [4, 3, 2]) {
        for (let i = 0; i + size <= clean.length; i += 1) {
          const chunk = clean.slice(i, i + size);
          if (chunk.length < 2) continue;
          if (name.includes(chunk)) {
            score += size * size;
            break; // 同一个长度只算一次
          }
        }
      }

      if (score > 0 && clean.includes(name)) score += name.length * 4;
      return { node, score };
    })
    .filter((item) => item.score >= 8)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((item) => item.node);
}

/** 一块图 → 给她看的几行话。 */
export function renderNeighborhood(
  graph: Graph,
  id: string,
  hops = 2,
): string | null {
  const piece = neighborhood(graph, id, hops);
  if (piece.nodes.length <= 1) return null;

  // 她自己认的、直接看到的东西排前面；抽取推断的排后面
  piece.edges.sort((a, b) => provenanceRank(a) - provenanceRank(b));

  const byId = new Map(piece.nodes.map((node) => [node.id, node]));
  const nameOf = (nodeId: string): string => byId.get(nodeId)?.name ?? nodeId;

  // 同一件事去过很多次（同一部片子看了三遍）只写一行——
  // 关系是"我和它是什么关系"，不是流水账
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const edge of piece.edges) {
    const key = `${edge.from}|${edge.rel}|${edge.to}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const day = edge.when.slice(5, 10);
    lines.push(
      `- ${nameOf(edge.from)} ${edge.rel} ${nameOf(edge.to)}（${day}）${edge.valid_to === null ? "" : "（已失效）"}`,
    );
  }

  return lines.join("\n");
}

/**
 * 把抽出来的三元组合进图里。
 *
 * 两条规则：
 *   · 同名同类只留一个节点（幂等，重跑不会越来越多）
 *   · "在"这类临时关系，新事实来了就把旧的 `valid_to` 填上——
 *     不是删掉，她知道"那会儿他在玩游戏"
 */
export function mergeTriples(
  graph: Graph,
  triples: Array<{
    from: { type: EntityType; name: string };
    rel: string;
    to: { type: EntityType; name: string };
    evidence?: string;
  }>,
  options: { when: string; source?: string } = { when: new Date().toISOString() },
): Graph {
  const nodes = new Map(graph.nodes.map((node) => [node.id, { ...node }]));
  const edges = graph.edges.map((edge) => ({ ...edge }));

  const idOf = (entity: { type: EntityType; name: string }): string => {
    const slugged = slug(entity.name);
    return `n:${entity.type}:${slugged}`;
  };

  const touch = (entity: { type: EntityType; name: string }): void => {
    const id = idOf(entity);
    const existing = nodes.get(id);
    if (existing === undefined) {
      nodes.set(id, {
        id,
        type: entity.type,
        name: entity.name.trim(),
        first_seen: options.when,
        last_seen: options.when,
      });
      return;
    }
    if (existing.last_seen === undefined || options.when > existing.last_seen) {
      existing.last_seen = options.when;
    }
  };

  // 会"过期"的关系：同一个人同一类，新的来了旧的就失效
  const expiring = new Set(["在"]);

  for (const triple of triples) {
    touch(triple.from);
    touch(triple.to);

    const from = idOf(triple.from);
    const to = idOf(triple.to);

    if (expiring.has(triple.rel)) {
      for (const edge of edges) {
        if (edge.from !== from || edge.rel !== triple.rel) continue;
        if (edge.valid_to === undefined || edge.valid_to === null) edge.valid_to = options.when;
      }
    }

    const duplicate = edges.some(
      (edge) => edge.from === from && edge.rel === triple.rel && edge.to === to,
    );
    if (duplicate) continue;

    edges.push({
      from,
      rel: triple.rel,
      to,
      provenance: "inferred",
      when: options.when,
      ...(options.source === undefined ? {} : { source: options.source }),
      valid_to: null,
    });
  }

  return {
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges,
  };
}

/** 她想过但还没弄明白的话题。**只给事实，不替她发问。** */
export function unresolvedTopics(graph: Graph, limit = 5): string[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));

  const out: string[] = [];
  for (const edge of graph.edges) {
    if (edge.rel !== "想知道") continue;
    if (edge.valid_to !== null && edge.valid_to !== undefined) continue;

    const topic = byId.get(edge.to);
    if (topic === undefined) continue;

    // 同一件事的两种说法只留一条（"轮椅" / "轮椅是什么东西"）
    const key = topic.name.replace(/[s，。？！、：；「」（）]/g, "");
    if (out.some((existing) => {
      const other = existing.replace(/[s，。？！、：；「」（）]/g, "");
      return other.includes(key) || key.includes(other);
    })) continue;

    out.push(topic.name);
    if (out.length >= limit) break;
  }

  return out;
}


/** 她自己决定想弄明白什么：写一条「想知道」关系。 */
export async function wonderAbout(
  fs: { exists(path: string): Promise<boolean>; readFile(path: string): Promise<string>; writeFile(path: string, text: string): Promise<void>; mkdirp(path: string): Promise<void> },
  homeDir: string,
  topic: string,
  now: Date = new Date(),
): Promise<{ added: boolean; topic: string }> {
  const name = topic.trim().slice(0, 60);
  if (name === "") return { added: false, topic: "" };
  const nodesPath = homePath(homeDir, "memory/graph/nodes.jsonl");
  const edgesPath = homePath(homeDir, "memory/graph/edges.jsonl");
  const graph =
    (await fs.exists(nodesPath)) && (await fs.exists(edgesPath))
      ? fromJsonl(await fs.readFile(nodesPath), await fs.readFile(edgesPath))
      : { nodes: [], edges: [] };
  const id = topicId(name);
  const at = now.toISOString();
  const selfId =
    graph.nodes.find((node) => node.id === "entity:self" || node.name === "我" || node.attrs?.["relation"] === "self")?.id ??
    "entity:self";

  if (!graph.nodes.some((node) => node.id === id)) {
    graph.nodes.push({ id, type: "topic", name, first_seen: at, last_seen: at, attrs: { status: "未解" } });
  }
  const existing = graph.edges.find(
    (edge) => edge.from === selfId && edge.rel === "想知道" && edge.to === id && (edge.valid_to === null || edge.valid_to === undefined),
  );
  if (existing !== undefined) return { added: false, topic: name };

  graph.edges.push({ from: selfId, rel: "想知道", to: id, when: at, valid_to: null, provenance: "hers", source: "wonder" });
  const { nodes, edges } = toJsonl(graph);
  await fs.mkdirp(homePath(homeDir, "memory/graph"));
  await fs.writeFile(nodesPath, nodes);
  await fs.writeFile(edgesPath, edges);
  return { added: true, topic: name };
}

/** 她觉得弄明白了：把「想知道」关系结掉，答案留在 resolved-questions.ndjson。 */
export async function resolveQuestion(
  fs: { exists(path: string): Promise<boolean>; readFile(path: string): Promise<string>; writeFile(path: string, text: string): Promise<void> },
  homeDir: string,
  query: string,
  answer: string,
  now: Date = new Date(),
): Promise<{ resolved: boolean; topic?: string }> {
  const wanted = query.trim();
  if (wanted === "") return { resolved: false };
  const nodesPath = homePath(homeDir, "memory/graph/nodes.jsonl");
  const edgesPath = homePath(homeDir, "memory/graph/edges.jsonl");
  const graph =
    (await fs.exists(nodesPath)) && (await fs.exists(edgesPath))
      ? fromJsonl(await fs.readFile(nodesPath), await fs.readFile(edgesPath))
      : { nodes: [], edges: [] };

  const normalize = (text: string): string => text.replace(/\s+|[，。？！、：；「」（）,.?!:;]/g, "");
  const key = normalize(wanted);
  if (key === "") return { resolved: false };
  const openTopicIds = new Set(
    graph.edges
      .filter((edge) => edge.rel === "想知道" && (edge.valid_to === null || edge.valid_to === undefined))
      .map((edge) => edge.to),
  );
  const match = (node: (typeof graph.nodes)[number]): boolean => {
    if (node.type !== "topic") return false;
    const name = normalize(node.name);
    return name === key || name.includes(key) || key.includes(name);
  };
  const topics = graph.nodes.filter(match);
  // 先找仍然开着的「想知道」；同名旧话题已解时不能抢走这次结案
  const target =
    topics.find((node) => openTopicIds.has(node.id) && normalize(node.name) === key) ??
    topics.find((node) => openTopicIds.has(node.id)) ??
    topics.find((node) => normalize(node.name) === key) ??
    topics[0];
  if (target === undefined) return { resolved: false };

  const at = now.toISOString();
  let resolved = false;
  const matchedIds = new Set(topics.map((node) => node.id));
  // 同一件事可能被抽成多个 topic（「打抛肉」/「打抛肉什么味道」）。
  // 只要是这次点名匹配到的、还开着的边，全部结掉，不能只结 target 一条。
  for (const edge of graph.edges) {
    if (edge.rel !== "想知道" || !matchedIds.has(edge.to)) continue;
    if (edge.valid_to !== null && edge.valid_to !== undefined) continue;
    edge.valid_to = at;
    resolved = true;
  }
  for (const topic of topics) {
    topic.attrs = { ...(topic.attrs ?? {}), status: "已解" };
  }

  if (resolved) {
    const { nodes, edges } = toJsonl(graph);
    await fs.writeFile(nodesPath, nodes);
    await fs.writeFile(edgesPath, edges);
  }

  const record = JSON.stringify({ topic: target.name, ...(answer.trim() === "" ? {} : { answer: answer.trim() }), at }) + "\n";
  const resolvedPath = homePath(homeDir, "memory/resolved-questions.ndjson");
  const prior = (await fs.exists(resolvedPath)) ? await fs.readFile(resolvedPath) : "";
  await fs.writeFile(resolvedPath, prior + record);
  return { resolved, topic: target.name };
}
