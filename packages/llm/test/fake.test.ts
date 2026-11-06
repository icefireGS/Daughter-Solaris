import { describe, expect, it } from "vitest";
import {
  FakeEmbedder,
  FakeLlm,
  approximateTokens,
  cosineSimilarity,
  l2Normalize,
} from "@daughter/llm";

describe("向量接口", () => {
  it("同一段文本永远得到同一个向量（检索测试可重复）", async () => {
    const embedder = new FakeEmbedder({ dimensions: 64 });
    const [first] = await embedder.embed(["爸，那个图我今天又试了一次"]);
    const [second] = await embedder.embed(["爸，那个图我今天又试了一次"]);

    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(Array.from(first ?? [])).toEqual(Array.from(second ?? []));
  });

  it("不同文本得到不同向量", async () => {
    const embedder = new FakeEmbedder({ dimensions: 64 });
    const [a, b] = await embedder.embed(["想说又没说", "今天你没说话"]);

    if (a === undefined || b === undefined) throw new Error("测试构造失败");
    expect(cosineSimilarity(a, b)).toBeLessThan(0.99);
  });

  it("维度按配置，且是单位向量", async () => {
    const embedder = new FakeEmbedder({ dimensions: 128 });
    const [vector] = await embedder.embed(["x"]);
    if (vector === undefined) throw new Error("测试构造失败");

    expect(vector.length).toBe(128);
    const norm = Math.sqrt(Array.from(vector).reduce((sum, v) => sum + v * v, 0));
    expect(norm).toBeCloseTo(1, 5);
  });

  it("记录嵌过哪些文本（用来断言'原始事件没出去'）", async () => {
    const embedder = new FakeEmbedder({ dimensions: 8 });
    await embedder.embed(["views/episodic", "relations/zhou"]);
    expect(embedder.embeddedTexts).toEqual(["views/episodic", "relations/zhou"]);
  });

  it("余弦相似度：自己和自己 = 1", () => {
    const vector = l2Normalize(Float32Array.from([1, 2, 3, 4]));
    expect(cosineSimilarity(vector, vector)).toBeCloseTo(1, 6);
  });

  it("维度不一致直接抛错，不静默截断", () => {
    expect(() => cosineSimilarity(new Float32Array(3), new Float32Array(4))).toThrow(RangeError);
  });

  it("零向量不会产生 NaN", () => {
    expect(cosineSimilarity(new Float32Array(3), new Float32Array(3))).toBe(0);
    expect(Array.from(l2Normalize(new Float32Array(3)))).toEqual([0, 0, 0]);
  });
});

describe("对话接口（测试替身）", () => {
  it("按脚本回复，并记录请求", async () => {
    const llm = new FakeLlm(["嗯？……我在。", "我这边忙着呢。"]);
    const first = await llm.complete({ messages: [{ role: "user", content: "唤醒solaris" }] });
    const second = await llm.complete({ messages: [{ role: "user", content: "在吗" }] });

    expect(first.text).toBe("嗯？……我在。");
    expect(second.finishReason).toBe("stop");
    expect(llm.requests).toHaveLength(2);
  });

  it("脚本用完要响亮地失败，而不是返回空字符串", async () => {
    const llm = new FakeLlm();
    await expect(llm.complete({ messages: [] })).rejects.toThrow(/脚本用完了/);
  });

  it("可以被 abort", async () => {
    const llm = new FakeLlm(["不会走到这里"]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      llm.complete({ messages: [], abortSignal: controller.signal }),
    ).rejects.toThrow();
  });

  it("粗略 token 估算：中文按字，英文按 4 字符", () => {
    expect(approximateTokens("嗯我在")).toBe(3);
    expect(approximateTokens("abcd")).toBe(1);
    expect(approximateTokens("")).toBe(0);
  });
});
