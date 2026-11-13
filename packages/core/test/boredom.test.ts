import { describe, expect, it } from "vitest";
import { boredomOf } from "@daughter/core";

const base = {
  energy: 0.6,
  anxiety: 0,
  irritation: 0,
  loneliness: 0,
  fatigue: 0.2,
  openness: 0.5,
  engagement: 0,
  idleHours: 4,
};

describe("无聊派生", () => {
  it("安心但闲着：会涨", () => {
    const result = boredomOf(base);
    expect(result.value).toBeGreaterThan(0.3);
    expect(result.reason).toBe("ok");
  });

  it("一小时没事做就该明显了", () => {
    const result = boredomOf({ ...base, engagement: 0, idleHours: 1 });
    expect(result.value).toBeGreaterThan(0.3);
  });

  it("正在投入：掉到很低", () => {
    const result = boredomOf({ ...base, engagement: 1, idleHours: 0 });
    expect(result.value).toBeLessThan(0.05);
  });

  it("难受的时候不算无聊", () => {
    expect(boredomOf({ ...base, anxiety: 0.7 }).value).toBe(0);
    expect(boredomOf({ ...base, loneliness: 0.7 }).value).toBe(0);
  });

  it("太累或没精力时归零", () => {
    expect(boredomOf({ ...base, fatigue: 0.9 }).value).toBe(0);
    expect(boredomOf({ ...base, energy: 0.1 }).value).toBe(0);
  });

  it("刚做过事、刚聊过天，比闲着低", () => {
    const idle = boredomOf(base);
    const busy = boredomOf({ ...base, engagement: 0.6, idleHours: 0.2 });
    expect(busy.value).toBeLessThan(idle.value);
  });
});
