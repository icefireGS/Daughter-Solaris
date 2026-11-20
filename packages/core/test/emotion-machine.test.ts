import { describe, expect, it } from "vitest";
import {
  EMOTION_BASELINE,
  bodyDrift,
  driftBaseline,
  apply,
  decay,
  feedback,
  deriveDrives,
  labelsOf,
  tick,
  wakeThreshold,
} from "../src/emotion-machine.js";

const T0 = Date.parse("2026-11-09T20:00:00+08:00");

describe("情绪状态机", () => {
  it("孤独低于基线会压低焦虑/烦躁，高于基线会抬高", () => {
    const baseline = { ...EMOTION_BASELINE, loneliness: 0.1, anxiety: 0, irritation: 0.3, at: T0 };
    const low = feedback({ ...baseline, loneliness: 0 }, 1, baseline);
    const high = feedback({ ...baseline, loneliness: 0.6 }, 1, baseline);
    expect(low.anxiety).toBeLessThanOrEqual(0);
    expect(low.irritation).toBeLessThan(0.3);
    expect(high.anxiety).toBeGreaterThan(0);
    expect(high.irritation).toBeGreaterThan(0.3);
  });

  it("烦躁接近 1 时，焦虑→烦躁改为饱和耦合", () => {
    const high = { ...EMOTION_BASELINE, anxiety: 0.9, irritation: 0.95, at: T0 };
    const next = feedback(high, 1);
    expect(next.irritation - high.irritation).toBeLessThan(0.03);
  });

  it("焦虑会随时间衰减", () => {
    const anxious = { ...EMOTION_BASELINE, anxiety: 0.8, at: T0 };
    const later = decay(anxious, T0 + 5 * 3_600_000);
    expect(later.anxiety).toBeLessThan(0.8);
    expect(later.anxiety).toBeGreaterThan(0.1);
  });

  it("焦虑/烦躁回落到基线，不是归零", () => {
    const baseline = { ...EMOTION_BASELINE, anxiety: 0.12, irritation: 0.07 };
    const empty = { ...EMOTION_BASELINE, anxiety: 0, irritation: 0, at: T0 };
    const later = decay(empty, T0 + 24 * 3_600_000, baseline);
    expect(later.anxiety).toBeGreaterThan(0.09);
    expect(later.irritation).toBeGreaterThan(0.05);
  });

  it("焦虑高会推高烦躁、拖低体力（反馈回路）", () => {
    const anxious = { ...EMOTION_BASELINE, anxiety: 0.9, irritation: 0, energy: 0.8, at: T0 };
    const next = tick(anxious, T0 + 2 * 3_600_000);
    expect(next.irritation).toBeGreaterThan(0);
    expect(next.energy).toBeLessThan(0.8);
  });

  it("他跟我说话会压焦虑和孤独", () => {
    const lonely = { ...EMOTION_BASELINE, anxiety: 0.6, loneliness: 0.7, at: T0 };
    const next = apply(lonely, "talked", T0);
    expect(next.anxiety).toBeLessThan(0.6);
    expect(next.loneliness).toBeLessThan(0.7);
  });

  it("被骂会烦躁上升、安心下降", () => {
    const calm = { ...EMOTION_BASELINE, at: T0 };
    const next = apply(calm, "scolded", T0);
    expect(next.irritation).toBeGreaterThan(calm.irritation);
    expect(next.security).toBeLessThan(calm.security);
  });

  it("驱动力从情绪派生，不是另算", () => {
    const calm = { ...EMOTION_BASELINE };
    const anxious = { ...EMOTION_BASELINE, anxiety: 0.9 };

    const a = deriveDrives(calm, { openTopics: 1, todayDid: 0, hoursSinceTalk: 2 });
    const b = deriveDrives(anxious, { openTopics: 1, todayDid: 0, hoursSinceTalk: 2 });

    expect(b.curiosity).toBeGreaterThan(a.curiosity);
  });

  it("孤单到 0.6 会被叫醒，但只给理由不给话", () => {
    expect(wakeThreshold({ ...EMOTION_BASELINE, loneliness: 0.7 }).wake).toBe(true);
    expect(wakeThreshold({ ...EMOTION_BASELINE, loneliness: 0.1 }).wake).toBe(false);
  });
});

describe("耦合矩阵", () => {
  it("焦虑高会推烦躁、拖体力（矩阵里的链路）", () => {
    const anxious = { ...EMOTION_BASELINE, anxiety: 0.9, irritation: 0, energy: 0.8, at: T0 };
    const next = tick(anxious, T0 + 2 * 3_600_000);
    expect(next.irritation).toBeGreaterThan(0);
    expect(next.energy).toBeLessThan(0.8);
  });

  it("焦虑超过 0.5 才开始吃安心（阈值型）", () => {
    const low = tick({ ...EMOTION_BASELINE, anxiety: 0.3, security: 0.6, at: T0 }, T0 + 2 * 3_600_000);
    const high = tick({ ...EMOTION_BASELINE, anxiety: 0.9, security: 0.6, at: T0 }, T0 + 2 * 3_600_000);
    expect(high.security).toBeLessThan(low.security);
  });

  it("孤独久了压愉悦（阈值型）", () => {
    const lonely = tick({ ...EMOTION_BASELINE, loneliness: 0.8, valence: 0.3, at: T0 }, T0 + 2 * 3_600_000);
    expect(lonely.valence).toBeLessThan(0.3);
  });
});

describe("身体拖着情绪", () => {
  it("饿了会烦躁", () => {
    const calm = { ...EMOTION_BASELINE };
    const hungry = bodyDrift(calm, { fullness: 0.1, fatigue: 0, hour: 12 }, 2);
    expect(hungry.irritation).toBeGreaterThan(calm.irritation);
  });

  it("累了高兴不起来，也更容易不安", () => {
    const calm = { ...EMOTION_BASELINE };
    const tired = bodyDrift(calm, { fullness: 1, fatigue: 0.9, hour: 12 }, 2);
    expect(tired.valence).toBeLessThan(calm.valence);
    expect(tired.anxiety).toBeGreaterThan(calm.anxiety);
  });

  it("中等疲劳和半饱就会影响情绪，不是只有极端值", () => {
    const calm = { ...EMOTION_BASELINE, energy: 0.7 };
    const after = bodyDrift(calm, { fullness: 0.5, fatigue: 0.6, hour: 12, stamina: 0.7 }, 2);
    expect(after.irritation).toBeGreaterThan(calm.irritation + 0.03);
    expect(after.valence).toBeLessThan(calm.valence - 0.05);
    expect(after.anxiety).toBeGreaterThan(calm.anxiety);
  });

  it("体力低、疲劳高会把精力拖下去", () => {
    const calm = { ...EMOTION_BASELINE, energy: 0.8 };
    const low = bodyDrift(calm, { fullness: 1, fatigue: 0.8, hour: 12, stamina: 0.2 }, 2);
    expect(low.energy).toBeLessThan(0.8);
  });

  it("体力高时精力往回走", () => {
    const calm = { ...EMOTION_BASELINE, energy: 0.3 };
    const rested = bodyDrift(calm, { fullness: 1, fatigue: 0, hour: 12, stamina: 0.9 }, 2);
    expect(rested.energy).toBeGreaterThan(0.3);
  });

  it("深夜精力往下掉", () => {
    const calm = { ...EMOTION_BASELINE, energy: 0.8 };
    const late = bodyDrift(calm, { fullness: 1, fatigue: 0, hour: 1 }, 3);
    expect(late.energy).toBeLessThan(0.8);
  });
});

describe("基线漂移", () => {
  it("长期偏高会把平时往上推，但有边界", () => {
    const baseline = { ...EMOTION_BASELINE, anxiety: 0.05 };
    const current = { ...EMOTION_BASELINE, anxiety: 0.9 };

    let b = baseline;
    for (let i = 0; i < 2000; i += 1) b = driftBaseline(b, current, 1);

    expect(b.anxiety).toBeGreaterThan(0.05);
    expect(b.anxiety).toBeLessThanOrEqual(0.4); // BASELINE_BOUNDS 上限
  });

  it("只漂一点，不会一夜之间变人", () => {
    const baseline = { ...EMOTION_BASELINE };
    const current = { ...EMOTION_BASELINE, anxiety: 0.9 };
    const after = driftBaseline(baseline, current, 1);
    expect(after.anxiety).toBeLessThan(0.3);
  });
});

describe("安心标签", () => {
  const at = T0;
  it("0.7 左右是平稳，不再叫安心", () => {
    const labels = labelsOf({ ...EMOTION_BASELINE, security: 0.7, anxiety: 0.1, at });
    expect(labels).toContain("平稳");
    expect(labels).not.toContain("安心");
  });

  it("0.8 才是安心", () => {
    const labels = labelsOf({ ...EMOTION_BASELINE, security: 0.8, anxiety: 0.1, at });
    expect(labels).toContain("安心");
  });

  it("低于 0.55 不叫安心，也不会冒充平稳", () => {
    const labels = labelsOf({ ...EMOTION_BASELINE, security: 0.5, anxiety: 0.1, valence: 0.1, at });
    expect(labels).not.toContain("安心");
    expect(labels).not.toContain("平稳");
  });
});
