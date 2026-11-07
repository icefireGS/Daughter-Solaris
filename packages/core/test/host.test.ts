import { describe, expect, it } from "vitest";
import { describeHost } from "@daughter/core";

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
