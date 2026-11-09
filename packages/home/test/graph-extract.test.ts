import { describe, expect, it } from "vitest";
import { acceptTriple, isNoisyTriple, parseTriples } from "../src/graph-extract.js";
import { buildGraph, mergeTriples } from "../src/graph.js";

describe("受约束的抽取", () => {
  it("schema 外的关系一律不收", () => {
    expect(acceptTriple({ from: { type: "person", name: "我" }, rel: "暗恋", to: { type: "work", name: "x" } })).toBeNull();
  });

  it("两端类型对不上也不收", () => {
    expect(acceptTriple({ from: { type: "work", name: "x" }, rel: "看过", to: { type: "person", name: "我" } })).toBeNull();
  });

  it("提问和测试数据算噪声", () => {
    const ok = acceptTriple({ from: { type: "person", name: "我" }, rel: "想知道", to: { type: "topic", name: "QQ 长什么样" } })!;
    expect(isNoisyTriple(ok)).toBe(false);

    const question = acceptTriple({ from: { type: "person", name: "我" }, rel: "想知道", to: { type: "topic", name: "今晚吃什么吗" } })!;
    expect(isNoisyTriple(question)).toBe(true);

    const raw = "```json\n[{\"from\":{\"type\":\"person\",\"name\":\"我\"},\"rel\":\"看过\",\"to\":{\"type\":\"work\",\"name\":\"《测试》\"}}]\n```";
    expect(parseTriples(raw)).toHaveLength(0);
  });

  it("同一个人换在用的东西，旧的那条失效而不是删掉", () => {
    const base = buildGraph([]);
    const first = mergeTriples(base, [
      { from: { type: "person", name: "爸" }, rel: "在", to: { type: "work", name: "游戏A" } },
    ], { when: "2026-11-09T10:00:00Z" });

    const second = mergeTriples(first, [
      { from: { type: "person", name: "爸" }, rel: "在", to: { type: "work", name: "游戏B" } },
    ], { when: "2026-11-09T11:00:00Z" });

    const edges = second.edges.filter((edge) => edge.rel === "在");
    expect(edges).toHaveLength(2);
    expect(edges.find((edge) => edge.to.includes("游戏A"))?.valid_to).toBe("2026-11-09T11:00:00Z");
    expect(edges.find((edge) => edge.to.includes("游戏B"))?.valid_to).toBeNull();
  });
});
