import { describe, expect, it } from "vitest";
import { recall, recallWeight } from "@daughter/core";

const NOW = new Date("2026-11-07T12:00:00+08:00");

describe("一条记忆此刻值多少", () => {
  it("刚发生的事权重最高", () => {
    expect(recallWeight({ when: NOW.toISOString(), now: NOW })).toBeCloseTo(1, 2);
  });

  it("三十天减一半——公开基准里那条规律", () => {
    const old = new Date(NOW.getTime() - 30 * 86_400_000).toISOString();
    expect(recallWeight({ when: old, now: NOW })).toBeCloseTo(0.5, 2);
  });

  it("旧不等于没用：很旧的记忆权重仍然大于零", () => {
    const veryOld = new Date(NOW.getTime() - 365 * 86_400_000).toISOString();
    expect(recallWeight({ when: veryOld, now: NOW })).toBeGreaterThan(0);
  });

  it("心情像的事更容易想起来", () => {
    const when = new Date(NOW.getTime() - 86_400_000).toISOString();
    const alike = recallWeight({ when, now: NOW, memoryValence: -0.6, currentValence: -0.6 });
    const unlike = recallWeight({ when, now: NOW, memoryValence: 0.8, currentValence: -0.8 });
    expect(alike).toBeGreaterThan(unlike);
  });

  it("不知道当时心情就不加权", () => {
    const when = NOW.toISOString();
    expect(recallWeight({ when, now: NOW })).toBeCloseTo(1, 2);
  });

  it("时间坏了也不崩", () => {
    expect(Number.isFinite(recallWeight({ when: "不是时间", now: NOW }))).toBe(true);
  });
});

describe("加权之后，检索还是能把原话捞回来", () => {
  const candidates = [
    { id: "a", when: "2026-11-06T10:00:00+08:00", text: "今天看到一只猫在窗台上晒太阳" },
    { id: "b", when: "2026-10-01T10:00:00+08:00", text: "今天看到一只猫在窗台上晒太阳，很旧的那次" },
    { id: "c", when: "2026-11-05T10:00:00+08:00", text: "爸说他不喜欢下雨天" },
  ];

  it("同样相关时，新的排在前面", () => {
    const hits = recall("窗台上晒太阳", candidates, 3, { now: NOW });
    expect(hits[0]?.id).toBe("a");
  });

  it("不相关的一条都不给——宁可想不起来", () => {
    expect(recall("量子力学", candidates, 3, { now: NOW })).toEqual([]);
  });

  it("交出来的永远是原文，不是重写的", () => {
    const hits = recall("猫", candidates, 2, { now: NOW });
    for (const hit of hits) {
      const source = candidates.find((candidate) => candidate.id === hit.id);
      expect(hit.text).toBe(source?.text);
    }
  });

  it("心情差的时候，悲观的那条更容易上来", () => {
    const pool = [
      { id: "sad", when: "2026-11-06T10:00:00+08:00", text: "那天觉得什么都很没意思", mood: { valence: -0.7, energy: 0.3 } },
      { id: "glad", when: "2026-11-06T11:00:00+08:00", text: "那天觉得什么都很没意思，但后来笑了", mood: { valence: 0.7, energy: 0.8 } },
    ];
    const hits = recall("什么都很没意思", pool, 2, { now: NOW, currentValence: -0.8 });
    expect(hits[0]?.id).toBe("sad");
  });
});
