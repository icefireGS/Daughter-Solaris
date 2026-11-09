import { describe, expect, it } from "vitest";
import { cluesOf, layeredRecall } from "../src/layered-recall.js";

const pool = [
  { id: "1", text: "你说那你自己再看会，爸睡觉去了", when: "2026-11-08T13:44:00Z" },
  { id: "2", text: "我写 影之刃零 左殇，没搜到", when: "2026-11-08T13:44:10Z" },
  { id: "3", text: "左殇掉下悬崖了，真结局是什么", when: "2026-11-08T09:45:00Z" },
  { id: "4", text: "今天的天气不错", when: "2026-11-07T02:00:00Z" },
];

/** 假的检索：按关键词命中，模拟"每一轮查得不一样"。 */
const search = async (query: string, seen: ReadonlySet<string>) => {
  const terms = query.split(/\s+/).filter(Boolean);
  return pool.filter(
    (item) => !seen.has(item.id) && terms.some((term) => item.text.includes(term)),
  );
};

describe("一层一层地回忆", () => {
  it("第一轮按原话找，第二轮顺着线索扩散", async () => {
    // 模拟向量检索：第一轮给"爸睡觉去了"，
    // 第二轮（查询里带上"左殇"）给另外两条
    const rounds: string[] = [];
    const vectorish = async (query: string) => {
      rounds.push(query);
      // 第一轮给"爸睡觉去了"+"左殇没搜到"；
      // 第二轮因为查询里带上了"左殇"，给另一条讲左殇的
      if (query.includes("左殇")) return [pool[2]!];
      return [pool[0]!, pool[1]!];
    };

    const result = await layeredRecall({ query: "昨晚爸几点睡的", search: vectorish, rounds: 3 });

    expect(rounds.length).toBeGreaterThanOrEqual(2);
    expect(result.items.map((item) => item.id)).toEqual(["1", "2", "3"]);
  });

  it("线索用上一轮的原句片段，不挑无意义的词", () => {
    const clues = cluesOf(["我写 <看>影之刃零 左殇</看>，没搜到"]);
    expect(clues[0]).toContain("左殇");
    expect(clues.length).toBeLessThanOrEqual(2);
  });

  it("已经知道的不重复给", async () => {
    const result = await layeredRecall({
      query: "爸睡觉",
      search,
      rounds: 2,
      perRound: 2,
      exclude: new Set(["1"]),
    });
    expect(result.items.every((item) => item.id !== "1")).toBe(true);
  });
});
