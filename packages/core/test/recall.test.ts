import { describe, expect, it } from "vitest";
import { recall, scoreMemory, toCandidates } from "@daughter/core";

const A = {
  id: "ep:1",
  when: "2026-11-06T20:00:00+08:00",
  text: "我在看爸用 Chrome。",
};
const B = {
  id: "ep:2",
  when: "2026-11-06T21:00:00+08:00",
  text: "爸说今天很累。",
};

describe("她想起什么", () => {
  it("字面对得上才想起来", () => {
    const found = recall("你今天累不累", [A, B]);
    expect(found.map((m) => m.id)).toEqual(["ep:2"]);
  });

  it("一点都对不上，就一条都不想", () => {
    expect(recall("量子力学", [A, B])).toEqual([]);
  });

  it("同分时取新的", () => {
    const older = { id: "old", when: "2026-11-01T00:00:00+08:00", text: "在看书。" };
    const newer = { id: "new", when: "2026-11-06T00:00:00+08:00", text: "在看书。" };
    expect(recall("在看书", [older, newer]).map((m) => m.id)).toEqual(["new", "old"]);
  });

  it("score 是重合的二元组数目", () => {
    const query = new Set(["我爸", "爸很", "很累"]);
    expect(scoreMemory(query, { id: "x", when: "", text: "爸很累" })).toBeGreaterThan(0);
  });

  it("最多取几条，多了稀释", () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      id: `ep:${index}`,
      when: `2026-11-0${(index % 9) + 1}T00:00:00+08:00`,
      text: "爸说今天很累。",
    }));
    expect(recall("今天累吗", many, 3)).toHaveLength(3);
  });

  it("空查询不检索——不然她会想起随机的事", () => {
    expect(recall("", [A, B])).toEqual([]);
    expect(recall("！！", [A, B])).toEqual([]);
  });
});

describe("候选只来自她真说过的话", () => {
  it("用户说的话不算她的记忆", () => {
    const candidates = toCandidates([
      { id: "1", ts: "2026-11-06T20:00:00+08:00", role: "user", text: "在吗" },
      { id: "2", ts: "2026-11-06T20:01:00+08:00", role: "assistant", text: "在。" },
    ]);
    expect(candidates.map((c) => c.text)).toEqual(["在。"]);
  });

  it("空话不留", () => {
    const candidates = toCandidates([
      { id: "1", ts: "2026-11-06T20:00:00+08:00", role: "assistant", text: "   " },
    ]);
    expect(candidates).toEqual([]);
  });
});
