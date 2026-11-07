import { describe, expect, it } from "vitest";
import { describeHost, shouldSkipObservation, skippedObservationLine } from "@daughter/core";

const base = { memoryUsed: 0.5, uptimeHours: 3 };

describe("她感觉得到这台电脑", () => {
  it("一切正常就什么都不说", () => {
    expect(describeHost(base)).toBeNull();
  });

  it("内存满了会说", () => {
    expect(describeHost({ ...base, memoryUsed: 0.93 })).toContain("内存");
  });

  it("开了一周会说", () => {
    expect(describeHost({ ...base, uptimeHours: 200 })).toContain("七天");
  });

  it("机器很忙会说", () => {
    expect(describeHost({ ...base, cpuBusy: 0.95 })).toContain("很忙");
  });

  it("说人话，不报数字", () => {
    const text = describeHost({ memoryUsed: 0.95, uptimeHours: 200, cpuBusy: 0.9 }) ?? "";
    expect(text).not.toMatch(/\d/);
  });
});

describe("机器紧的时候不看", () => {
  it("空闲够就正常观察", () => {
    expect(shouldSkipObservation({ freeMb: 8000, freeRatio: 0.4 })).toBe(false);
  });

  it("空闲少于 1.5G 就跳过", () => {
    expect(shouldSkipObservation({ freeMb: 900, freeRatio: 0.4 })).toBe(true);
  });

  it("比例太低也跳过", () => {
    expect(shouldSkipObservation({ freeMb: 4000, freeRatio: 0.05 })).toBe(true);
  });

  it("量不到就不乱跳过", () => {
    expect(shouldSkipObservation({ freeMb: Number.NaN, freeRatio: Number.NaN })).toBe(false);
  });

  it("跳过了要告诉她，而且要像人话", () => {
    const line = skippedObservationLine();
    expect(line).toContain("机器");
    expect(line).not.toMatch(/\d/);
  });
});
