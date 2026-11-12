import { describe, expect, it } from "vitest";
import { advanceCollapse } from "../src/collapse.js";
import type { EmotionState } from "@daughter/core";

const emotion = (over: Partial<EmotionState> = {}): EmotionState => ({
  valence: 0,
  energy: 0.5,
  anxiety: 0,
  irritation: 0,
  loneliness: 0,
  security: 0.5,
  at: Date.now(),
  ...over,
});

const HOUR = 3_600_000;

describe("崩溃值", () => {
  it("负面高位会涨", () => {
    const t0 = 1_000_000;
    const { state } = advanceCollapse({ value: 0.2, at: t0, sleepUntil: 0 }, emotion({ anxiety: 0.9 }), t0 + HOUR);
    expect(state.value).toBeGreaterThan(0.2);
  });

  it("正面高位会降", () => {
    const t0 = 1_000_000;
    const { state } = advanceCollapse({ value: 0.6, at: t0, sleepUntil: 0 }, emotion({ valence: 0.9, security: 0.9 }), t0 + HOUR);
    expect(state.value).toBeLessThan(0.6);
  });

  it("平静时缓慢回落", () => {
    const t0 = 1_000_000;
    const { state } = advanceCollapse({ value: 0.5, at: t0, sleepUntil: 0 }, emotion(), t0 + 2 * HOUR);
    expect(state.value).toBeLessThan(0.5);
  });

  it("满值触发强制睡眠", () => {
    const t0 = 1_000_000;
    const { state, collapsed } = advanceCollapse({ value: 0.99, at: t0, sleepUntil: 0 }, emotion({ loneliness: 1 }), t0 + 2 * HOUR);
    expect(collapsed).toBe(true);
    expect(state.sleepUntil).toBeGreaterThan(t0);
  });
});
