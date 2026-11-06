import { describe, expect, it } from "vitest";
import {
  FEELING_TTL_HOURS,
  appraise,
  expireFeelings,
  isCheerful,
  isSulking,
  type Mood,
} from "@daughter/core";

const NOW = new Date("2026-11-07T12:00:00+08:00");

function mood(overrides: Partial<Mood> = {}): Mood {
  return { valence: 0, energy: 0.5, labels: [], ...overrides };
}

describe("发生了什么会让她的心情变", () => {
  it("有人说话会安心一点", () => {
    const next = appraise(mood(), { kind: "talked" });
    expect(next.valence).toBeGreaterThan(0);
    expect(next.labels).toContain("安心");
  });

  it("被夸会开心", () => {
    const next = appraise(mood(), { kind: "praised" });
    expect(next.labels).toContain("开心");
    expect(next.valence).toBeGreaterThan(0.1);
  });

  it("被纠正会委屈——但不至于崩", () => {
    const next = appraise(mood(), { kind: "corrected" });
    expect(next.labels).toContain("委屈");
    expect(next.valence).toBeGreaterThan(-1);
  });

  it("被冷落会闷", () => {
    const next = appraise(mood(), { kind: "ignored" });
    expect(next.labels).toContain("闷");
    expect(next.valence).toBeLessThan(0);
  });

  it("久别重逢比平时说话更高兴", () => {
    const talk = appraise(mood(), { kind: "talked" });
    const back = appraise(mood(), { kind: "reunion" });
    expect(back.valence).toBeGreaterThan(talk.valence);
  });

  it("看见没见过的东西会精神", () => {
    const next = appraise(mood(), { kind: "discovered" });
    expect(next.energy).toBeGreaterThan(0.5);
  });

  it("情绪不会越界", () => {
    let m = mood({ valence: 0.95, energy: 0.95 });
    for (let index = 0; index < 20; index += 1) m = appraise(m, { kind: "praised" });
    expect(m.valence).toBeLessThanOrEqual(1);
    expect(m.energy).toBeLessThanOrEqual(1);
  });

  it("最多带三个标签，新的压在上面", () => {
    let m = mood();
    m = appraise(m, { kind: "talked" });
    m = appraise(m, { kind: "praised" });
    m = appraise(m, { kind: "discovered" });
    m = appraise(m, { kind: "corrected" });
    expect(m.labels.length).toBeLessThanOrEqual(3);
    expect(m.labels[0]).toBe("委屈");
  });

  it("同一种情绪不会堆两遍", () => {
    let m = mood();
    m = appraise(m, { kind: "praised" });
    m = appraise(m, { kind: "praised" });
    expect(m.labels.filter((label) => label === "开心")).toHaveLength(1);
  });
});

describe("情绪会过去", () => {
  it("还没到时间就留着", () => {
    const m = mood({ labels: ["闷"] });
    const kept = expireFeelings(m, {
      now: NOW,
      labelsAt: new Date(NOW.getTime() - 3600_000).toISOString(),
    });
    expect(kept.labels).toContain("闷");
  });

  it("过了 TTL 就淡了", () => {
    const m = mood({ valence: -0.5, labels: ["委屈"] });
    const faded = expireFeelings(m, {
      now: NOW,
      labelsAt: new Date(NOW.getTime() - (FEELING_TTL_HOURS + 1) * 3600_000).toISOString(),
    });
    expect(faded.labels).toEqual([]);
    expect(faded.valence).toBeGreaterThan(-0.5);
  });

  it("没有出现时间就当没情绪", () => {
    expect(expireFeelings(mood({ labels: ["开心"] }), { now: NOW, labelsAt: null }).labels).toEqual([]);
  });
});

describe("心情影响行为", () => {
  it("委屈或生气的时候会闹别扭", () => {
    expect(isSulking(mood({ labels: ["委屈"] }))).toBe(true);
    expect(isSulking(mood({ labels: ["生气"] }))).toBe(true);
    expect(isSulking(mood({ labels: ["开心"] }))).toBe(false);
  });

  it("高兴的时候更容易凑上去", () => {
    expect(isCheerful(mood({ valence: 0.5 }))).toBe(true);
    expect(isCheerful(mood({ labels: ["兴奋"] }))).toBe(true);
    expect(isCheerful(mood({ valence: -0.5 }))).toBe(false);
  });
});
