import { describe, expect, it } from "vitest";
import { buildGraph, findEntities, neighborhood, renderNeighborhood, toJsonl, fromJsonl } from "../src/graph.js";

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
