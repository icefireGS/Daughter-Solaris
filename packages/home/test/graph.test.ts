import { describe, expect, it } from "vitest";
import type { GraphEdge, GraphNode } from "../src/graph.js";
import {
  buildGraph,
  findEntities,
  neighborhood,
  renderNeighborhood,
  resolveQuestion,
  toJsonl,
  fromJsonl,
} from "../src/graph.js";

const events = [
  { id: "e1", ts: "2026-11-08T04:50:00Z", type: "note", data: { kind: "watched", what: "近十几年的梗都在这里了" } },
  { id: "e2", ts: "2026-11-08T09:32:00Z", type: "note", data: { kind: "watched", what: "【影之刃零】真最终boss战" } },
  { id: "e3", ts: "2026-11-08T10:10:00Z", type: "note", data: { kind: "wished", what: "轮椅是什么东西" } },
  { id: "e4", ts: "2026-11-08T13:44:00Z", type: "turn", data: { role: "user", text: "睡觉去了", thread: "qq:11969" } },
  { id: "e5", ts: "2026-11-09T00:00:00Z", type: "tick" },
];

describe("从账本派生图", () => {
  it("看过的挂成 她--看过--> 作品", () => {
    const graph = buildGraph(events);
    const watched = graph.edges.filter((edge) => edge.rel === "看过");
    expect(watched).toHaveLength(2);
    expect(watched[0]?.source).toBe("e1");
    expect(watched[0]?.valid_to).toBeNull();
  });

  it("想知道的挂成 她--想知道--> 话题，标未解", () => {
    const graph = buildGraph(events);
    const wish = graph.edges.find((edge) => edge.rel === "想知道");
    expect(wish).toBeDefined();
    const topic = graph.nodes.find((node) => node.id === wish?.to);
    expect(topic?.attrs?.["status"]).toBe("未解");
  });

  it("说过话的人变成人节点", () => {
    const graph = buildGraph(events);
    expect(graph.nodes.some((node) => node.type === "person" && node.name === "11969")).toBe(true);
  });

  it("同样的输入永远同样的输出（可重建）", () => {
    expect(JSON.stringify(buildGraph(events))).toBe(JSON.stringify(buildGraph(events)));
  });

  it("JSONL 存了能读回来", () => {
    const graph = buildGraph(events);
    const { nodes, edges } = toJsonl(graph);
    const back = fromJsonl(nodes, edges);
    expect(back.nodes.length).toBe(graph.nodes.length);
    expect(back.edges.length).toBe(graph.edges.length);
  });

  it("按名字找得到实体，并且能看到两跳以内", () => {
    const graph = buildGraph(events);
    const found = findEntities(graph, "影之刃零");
    expect(found.length).toBeGreaterThan(0);

    const piece = neighborhood(graph, found[0]!.id, 2);
    expect(piece.nodes.length).toBeGreaterThan(1);
    expect(renderNeighborhood(graph, found[0]!.id, 2)).toContain("看过");
  });
});

describe("好奇结案", () => {
  it("优先结掉仍然开着的「想知道」，而不是已解的同名旧话题", async () => {
    const nodes: GraphNode[] = [
      {
        id: "n:topic:打抛肉",
        type: "topic" as const,
        name: "打抛肉",
        first_seen: "2026-11-19T22:00:20.767Z",
        last_seen: "2026-11-19T22:00:20.767Z",
        attrs: { status: "已解" },
      },
      {
        id: "n:topic:打抛肉是什么味道",
        type: "topic" as const,
        name: "打抛肉是什么味道",
        first_seen: "2026-11-20T23:00:36.051Z",
        last_seen: "2026-11-20T23:00:36.051Z",
      },
    ];
    const edges: GraphEdge[] = [
      {
        from: "n:person:我",
        rel: "想知道",
        to: "n:topic:打抛肉",
        when: "2026-11-19T22:00:20.767Z",
        valid_to: "2026-11-19T23:32:05.081Z",
        provenance: "inferred",
        source: "extract",
      },
      {
        from: "n:person:我",
        rel: "想知道",
        to: "n:topic:打抛肉是什么味道",
        when: "2026-11-20T23:00:36.051Z",
        valid_to: null,
        provenance: "inferred",
        source: "extract",
      },
    ];
    const { nodes: nodeLines, edges: edgeLines } = toJsonl({ nodes, edges });
    const files = new Map<string, string>([
      ["C:/home/memory/graph/nodes.jsonl", nodeLines],
      ["C:/home/memory/graph/edges.jsonl", edgeLines],
    ]);
    const fs = {
      exists: async (path: string) => files.has(path),
      readFile: async (path: string) => files.get(path) ?? "",
      writeFile: async (path: string, text: string) => {
        files.set(path, text);
      },
    };

    const result = await resolveQuestion(fs, "C:/home", "打抛肉", "辣、酸。爸说的。", new Date("2026-11-21T09:18:41Z"));

    expect(result.resolved).toBe(true);
    expect(result.topic).toBe("打抛肉是什么味道");
    const after = fromJsonl(files.get("C:/home/memory/graph/nodes.jsonl") ?? "", files.get("C:/home/memory/graph/edges.jsonl") ?? "");
    const open = after.edges.filter((edge) => edge.rel === "想知道" && edge.valid_to === null);
    expect(open).toHaveLength(0);
  });
});
