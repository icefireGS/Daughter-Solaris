import { describe, expect, it } from "vitest";
import { personOf, recall, toCandidates } from "@daughter/core";

const NOW = new Date("2026-11-07T12:00:00+08:00");

describe("谁的记忆归谁", () => {
  it("私聊按那个人算，群里按群算", () => {
    expect(personOf("qq:700003")).toBe("qq:700003");
    expect(personOf("qq:group:700031")).toBe("qq:group:700031");
    expect(personOf("qq:700003")).not.toBe(personOf("qq:5555555"));
  });

  it("A 说过的话不会飘到 B 面前", () => {
    const pool = [
      { id: "a", when: "2026-11-06T10:00:00+08:00", text: "他说他怕黑", person: "qq:111" },
      { id: "b", when: "2026-11-06T10:00:00+08:00", text: "他说他怕黑，他也怕高", person: "qq:222" },
    ];

    const forA = recall("怕黑", pool, 5, { now: NOW, person: "qq:111" });
    expect(forA.map((hit) => hit.id)).toEqual(["a"]);

    const forB = recall("怕黑", pool, 5, { now: NOW, person: "qq:222" });
    expect(forB.map((hit) => hit.id)).toEqual(["b"]);
  });

  it("群里的记忆不进私聊", () => {
    const pool = [
      { id: "g", when: "2026-11-06T10:00:00+08:00", text: "群里有人说要去爬山", person: "qq:group:1" },
      { id: "p", when: "2026-11-06T10:00:00+08:00", text: "他说要去爬山", person: "qq:111" },
    ];
    const hits = recall("爬山", pool, 5, { now: NOW, person: "qq:111" });
    expect(hits.map((hit) => hit.id)).toEqual(["p"]);
  });

  it("不带 person 的候选（她自己的日记）所有人都能用", () => {
    const pool = [{ id: "d", when: "2026-11-06T10:00:00+08:00", text: "今天下雨了" }];
    expect(recall("下雨", pool, 5, { now: NOW, person: "qq:111" })).toHaveLength(1);
  });

  it("没指定是谁就不筛", () => {
    const pool = [
      { id: "a", when: "2026-11-06T10:00:00+08:00", text: "怕黑", person: "qq:111" },
      { id: "b", when: "2026-11-06T10:00:00+08:00", text: "怕黑", person: "qq:222" },
    ];
    expect(recall("怕黑", pool, 5, { now: NOW })).toHaveLength(2);
  });

  it("从 turn 生成候选时，自动带上归属", () => {
    const candidates = toCandidates([
      { id: "t1", ts: "2026-11-06T10:00:00+08:00", role: "assistant", text: "记得", thread: "qq:111" },
    ]);
    expect(candidates[0]?.person).toBe("qq:111");
  });
});
