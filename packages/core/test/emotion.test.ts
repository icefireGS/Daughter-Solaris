import { describe, expect, it } from "vitest";
import {
  FEELING_TTL_HOURS,
  appraise,
  appraiseSelf,
  expireFeelings,
  MAX_READING_LENGTH,
  extractFeeling,
  extractReading,
  temperatureFor,
  VALENCE_HALF_LIFE_MS,
  decayMood,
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

describe("她自己的说法", () => {
  it("标记摘掉，心情留下来", () => {
    const report = extractFeeling("嗯。<心里>委屈</心里>");
    expect(report.reply).toBe("嗯。");
    expect(report.feeling).toBe("委屈");
  });

  it("说了就说出口的话里不带标记", () => {
    const report = extractFeeling("我不想去。<心里>难过</心里>");
    expect(report.reply).not.toContain("心里");
    expect(report.reply).toBe("我不想去。");
  });

  it("不在词表里的丢掉，不瞎认", () => {
    const report = extractFeeling("嗯<心里>有点微妙</心里>");
    expect(report.feeling).toBeUndefined();
    expect(report.ignored).toEqual(["有点微妙"]);
  });

  it("只说一个——自己都没说清的不算", () => {
    const report = extractFeeling("<心里>开心</心里><心里>难过</心里>");
    expect(report.feeling).toBe("开心");
  });

  it("说了就当真：自述会改状态", () => {
    const sad = appraiseSelf(mood(), "难过");
    expect(sad.valence).toBeLessThan(0);
    expect(sad.labels).toContain("难过");
  });

  it("自述比外部推断更重一点", () => {
    const byEvent = appraise(mood(), { kind: "corrected" });
    const bySelf = appraiseSelf(mood(), "委屈");
    expect(Math.abs(bySelf.valence)).toBeGreaterThan(Math.abs(byEvent.valence));
  });

  it("说了委屈，就会闹别扭——表演会反噬", () => {
    const next = appraiseSelf(mood(), "委屈");
    expect(isSulking(next)).toBe(true);
  });
});

describe("她先读一遍，再回答", () => {
  it("读到的话被摘掉，对方看不到", () => {
    const read = extractReading("<读到>他今天话很少。</读到>嗯，我在。");
    expect(read.reading).toBe("他今天话很少。");
    expect(read.reply).toBe("嗯，我在。");
    expect(read.reply).not.toContain("读到");
  });

  it("没读就没读，不硬凑", () => {
    expect(extractReading("在。").reading).toBeUndefined();
  });

  it("太长的不是读到，是本日记——丢掉", () => {
    const long = "他".repeat(MAX_READING_LENGTH + 10);
    expect(extractReading(`<读到>${long}</读到>嗯。`).reading).toBeUndefined();
  });

  it("多行压成一行", () => {
    const read = extractReading("<读到>他心情不好。\n可能是累了。</读到>嗯。");
    expect(read.reading).toBe("他心情不好。 可能是累了。");
  });
});

describe("心情影响怎么说话", () => {
  it("中性心情是出厂温度", () => {
    expect(temperatureFor({ valence: 0, energy: 0.5 })).toBe(0.7);
  });

  it("低落时收敛", () => {
    expect(temperatureFor({ valence: -0.8, energy: 0.5 })).toBeLessThan(0.7);
  });

  it("高兴时发散", () => {
    expect(temperatureFor({ valence: 0.8, energy: 0.7 })).toBeGreaterThan(0.7);
  });

  it("累的时候话会变呆", () => {
    expect(temperatureFor({ valence: 0, energy: 0.1 })).toBeLessThan(0.7);
  });

  it("再极端也不越过 0.45–0.95——温度是表达，不是人格", () => {
    expect(temperatureFor({ valence: 99, energy: 99 })).toBeLessThanOrEqual(0.95);
    expect(temperatureFor({ valence: -99, energy: -99 })).toBeGreaterThanOrEqual(0.45);
  });
});

describe("心情按时间衰减，不按心跳次数", () => {
  const HOUR = 3_600_000;

  it("没到半衰期，掉一半以内", () => {
    const out = decayMood({
      valence: 0.8,
      energy: 1,
      since: new Date(NOW.getTime() - VALENCE_HALF_LIFE_MS / 2),
      now: NOW,
    });
    expect(out.valence).toBeLessThan(0.8);
    expect(out.valence).toBeGreaterThan(0.4);
  });

  it("一个半衰期后差距减半", () => {
    const out = decayMood({
      valence: 0.8,
      energy: 1,
      since: new Date(NOW.getTime() - VALENCE_HALF_LIFE_MS),
      now: NOW,
    });
    expect(out.valence).toBeCloseTo(0.4, 5);
  });

  it("打盹三小时照样在衰减——这正是以前漏掉的", () => {
    const out = decayMood({
      valence: 0.8,
      energy: 1,
      since: new Date(NOW.getTime() - 3 * HOUR),
      now: NOW,
    });
    expect(Math.abs(out.valence - 0.4)).toBeLessThan(0.05);
  });

  it("关机三天和每 20 分钟一跳结果一样", () => {
    const threeDays = decayMood({
      valence: 0.9,
      energy: 0.9,
      since: new Date(NOW.getTime() - 72 * HOUR),
      now: NOW,
    });
    // 手动按 20 分钟一跳算 216 次
    let v = 0.9;
    let e = 0.9;
    for (let index = 0; index < 216; index += 1) {
      const step = decayMood({ valence: v, energy: e, since: new Date(NOW.getTime() - HOUR / 3), now: NOW });
      v = step.valence;
      e = step.energy;
    }
    expect(Math.abs(threeDays.valence - v)).toBeLessThan(0.02);
  });

  it("没有起点就不动——不知道从哪算起，就别瞎算", () => {
    const out = decayMood({ valence: 0.5, energy: 0.5, since: null, now: NOW });
    expect(out.changed).toBe(false);
  });

  it("已经接近基线时不报变化", () => {
    const out = decayMood({ valence: 0, energy: 0.5, since: new Date(NOW.getTime() - HOUR), now: NOW });
    expect(out.changed).toBe(false);
  });
});
