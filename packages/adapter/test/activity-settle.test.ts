import { describe, expect, it } from "vitest";
import {
  ACTIVITY_IMMEDIATE,
  addPending,
  appraisalMismatch,
  drainPending,
  hasPending,
  splitActivityEmotion,
} from "../src/activity-settle.js";

describe("活动结算平滑", () => {
  it("负面方向超过上限的只当场落 0.06，其余延后，总量不变", () => {
    const { immediate, deferred } = splitActivityEmotion({
      valence: 0.06, irritation: 0.285, anxiety: 0.228, loneliness: 0.057, security: 0.25,
    });
    expect(immediate.irritation).toBeCloseTo(ACTIVITY_IMMEDIATE);
    expect(immediate.anxiety).toBeCloseTo(ACTIVITY_IMMEDIATE);
    expect(deferred.irritation).toBeCloseTo(0.225);
    expect(deferred.anxiety).toBeCloseTo(0.168);
    // 小额、正面方向（安心上升）照旧当场落
    expect(immediate.loneliness).toBeCloseTo(0.057);
    expect(immediate.security).toBeCloseTo(0.25);
    expect(deferred.loneliness).toBeUndefined();
    expect(deferred.security).toBeUndefined();
  });

  it("安心大幅下降算负面，平滑；焦虑大幅下降算正面，不平滑", () => {
    const { immediate, deferred } = splitActivityEmotion({ security: -0.2, anxiety: -0.2 });
    expect(immediate.security).toBeCloseTo(-0.06);
    expect(deferred.security).toBeCloseTo(-0.14);
    expect(immediate.anxiety).toBeCloseTo(-0.2);
    expect(deferred.anxiety).toBeUndefined();
  });

  it("愉悦两个方向都平滑（沿用原逻辑）", () => {
    expect(splitActivityEmotion({ valence: 0.2 }).deferred.valence).toBeCloseTo(0.14);
    expect(splitActivityEmotion({ valence: -0.2 }).deferred.valence).toBeCloseTo(-0.14);
  });

  it("滴入：每分钟 0.012，单拍封顶 0.024（避免睡醒跨长间隔一拍全砸进去）", () => {
    let pending = addPending({}, { irritation: 0.05, valence: -0.01 });
    const one = drainPending(pending, 1);
    expect(one.deltas.irritation).toBeCloseTo(0.012);
    expect(one.deltas.valence).toBeCloseTo(-0.01);
    expect(one.remaining.valence).toBeUndefined();
    pending = one.remaining; // 0.038
    const afterNap = drainPending(pending, 40);
    expect(afterNap.deltas.irritation).toBeCloseTo(0.024);
    expect(afterNap.remaining.irritation).toBeCloseTo(0.014);
    const finish = drainPending(afterNap.remaining, 2);
    expect(finish.deltas.irritation).toBeCloseTo(0.014);
    expect(hasPending(finish.remaining)).toBe(false);
  });

  it("没经过时间不滴", () => {
    const r = drainPending({ irritation: 0.1 }, 0);
    expect(r.deltas).toEqual({});
    expect(r.remaining.irritation).toBeCloseTo(0.1);
  });
});

describe("评估理由与数值方向不一致", () => {
  it("理由是解决了、却给大额负面 → 记录", () => {
    const hit = appraisalMismatch("Successfully resolved风控 issue with QQ login after troubleshooting", {
      irritation: 0.285, anxiety: 0.228,
    });
    expect(hit?.negativeTotal).toBeCloseTo(0.513);
  });

  it("理由里有转折/失败 → 不记录", () => {
    expect(appraisalMismatch("找到了解决方案但无法自己执行", { irritation: 0.171, anxiety: 0.057 })).toBeNull();
  });

  it("负面小额 → 不记录", () => {
    expect(appraisalMismatch("解决了二维码查找问题，转为愉悦安心", { irritation: 0.057, anxiety: -0.1 })).toBeNull();
  });
});
