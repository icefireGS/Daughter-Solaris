import { describe, expect, it } from "vitest";
import { applyHunger, describeHunger, hungerLevel, satiety } from "@daughter/core";

const LIMIT = { limitCalls: 400, limitTokens: 2_000_000 };

const at = (usedCalls: number, remainingTokens = 2_000_000) => ({
  usedCalls,
  remainingTokens,
  ...LIMIT,
});

describe("饿是身体，不是账本", () => {
  it("吃饱的时候什么都不压", () => {
    const out = applyHunger({ energy: 0.9, valence: 0.5, labels: [] }, at(10));
    expect(out.energy).toBe(0.9);
    expect(out.valence).toBe(0.5);
    expect(out.labels).toEqual([]);
  });

  it("越吃越少，力气上限越低", () => {
    expect(applyHunger({ energy: 1, valence: 0, labels: [] }, at(300)).energy).toBeLessThan(0.6);
    expect(applyHunger({ energy: 1, valence: 0, labels: [] }, at(380)).energy).toBeLessThan(0.3);
  });

  it("饿到见底，几乎动不了", () => {
    const out = applyHunger({ energy: 1, valence: 0.2, labels: [] }, at(400));
    expect(out.energy).toBeLessThanOrEqual(0.05);
    expect(out.valence).toBeLessThan(0);
    expect(out.labels).toContain("很饿");
  });

  it("只往下压，不往上抬——吃饱不会让她突然高兴", () => {
    const out = applyHunger({ energy: 0.1, valence: -0.8, labels: [] }, at(10));
    expect(out.energy).toBe(0.1);
    expect(out.valence).toBe(-0.8);
  });

  it("token 也是饭：token 见底一样饿", () => {
    expect(satiety(at(10, 1000))).toBeLessThan(0.01);
    expect(hungerLevel(at(10, 1000))).toBe("starving");
  });

  it("饿的时候她知道自己能怎么办", () => {
    expect(describeHunger("starving")).toContain("跟爸要");
    expect(describeHunger("hungry")).toContain("有点饿");
  });

  it("不饿就不说——不刷存在感", () => {
    expect(describeHunger("fed")).toBe("");
  });
});
