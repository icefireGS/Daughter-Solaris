import { describe, expect, it } from "vitest";
import { classifyGap, describeTick, driftMood, perceiveGap, wakeSentence } from "@daughter/core";

const NOW = new Date("2026-11-06T21:00:00+08:00");

describe("体感翻译", () => {
  it("分档不是线性的，是体感", () => {
    expect(perceiveGap(0)).toBe("刚走开一下");
    expect(perceiveGap(5 * 60_000)).toBe("刚走开一下");
    expect(perceiveGap(60 * 60_000)).toBe("眯了一会儿");
    expect(perceiveGap(8 * 3600_000)).toBe("睡了一阵子");
    expect(perceiveGap(2 * 24 * 3600_000)).toBe("我睡了好久");
    expect(perceiveGap(10 * 24 * 3600_000)).toBe("我睡了很久很久");
  });

  it("负数与 NaN 都不崩", () => {
    expect(perceiveGap(-1)).toBe("刚走开一下");
    expect(perceiveGap(Number.NaN)).toBe("刚走开一下");
  });
});

describe("判断这次醒来属于哪一种", () => {
  const tick = "2026-11-06T19:00:00+08:00";

  it("从来没有心跳 = 刚出生", () => {
    const info = classifyGap({ lastTick: null, lastSlept: null, now: NOW });
    expect(info.kind).toBe("fresh");
    expect(info.gapMs).toBe(0);
  });

  it("有遗嘱、且遗嘱晚于心跳 = 睡了一夜", () => {
    const info = classifyGap({
      lastTick: tick,
      lastSlept: "2026-11-06T20:00:00+08:00",
      now: NOW,
    });
    expect(info.kind).toBe("overnight");
    expect(info.gapMs).toBe(2 * 3600_000);
  });

  it("没有遗嘱 = 断了一截", () => {
    const info = classifyGap({ lastTick: tick, lastSlept: null, now: NOW });
    expect(info.kind).toBe("crash");
  });

  it("遗嘱比心跳还早 = 断了一截（那天没来得及写）", () => {
    const info = classifyGap({
      lastTick: tick,
      lastSlept: "2026-11-05T20:00:00+08:00",
      now: NOW,
    });
    expect(info.kind).toBe("crash");
  });
});

describe("醒来那句话", () => {
  it("断了就承认断了，不编故事", () => {
    const sentence = wakeSentence({
      kind: "crash",
      gapMs: 3 * 3600_000,
      perceived: "眯了一会儿",
    });
    expect(sentence).toContain("断了一截");
    expect(sentence).toContain("不知道");
  });

  it("睡了一夜就只说睡了多久", () => {
    const sentence = wakeSentence({
      kind: "overnight",
      gapMs: 9 * 3600_000,
      perceived: "睡了一阵子",
    });
    expect(sentence).toBe("睡了一阵子。");
  });
});

describe("心跳的描述", () => {
  it("只说她那一刻在做什么，不带情绪", () => {
    const text = describeTick(new Date("2026-11-06T14:05:00+08:00"), "在弄那张图", "Asia/Shanghai");
    expect(text).toContain("14:05");
    expect(text).toContain("在弄那张图");
  });

  it("没事做也有话说", () => {
    expect(describeTick(NOW, "", "Asia/Shanghai")).toContain("没在做什么");
  });
});

describe("心情向基线回归", () => {
  it("往 (0, 0.5) 走，不会越界", () => {
    const drifted = driftMood({ valence: 0.9, energy: 0.95 });
    expect(drifted.valence).toBeLessThan(0.9);
    expect(drifted.energy).toBeLessThan(0.95);
    expect(drifted.valence).toBeGreaterThan(0);
  });

  it("低于基线也会回升", () => {
    const drifted = driftMood({ valence: -0.8, energy: 0.1 });
    expect(drifted.valence).toBeGreaterThan(-0.8);
    expect(drifted.energy).toBeGreaterThan(0.1);
  });

  it("基线上一动不动", () => {
    const drifted = driftMood({ valence: 0, energy: 0.5 });
    expect(drifted.valence).toBeCloseTo(0, 6);
    expect(drifted.energy).toBeCloseTo(0.5, 6);
  });
});
