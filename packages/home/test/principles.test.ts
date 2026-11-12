import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "@daughter/state";
import { addPrinciples, demotePrinciple, readPrinciples } from "../src/principles.js";

const fresh = (): string => {
  const home = mkdtempSync(join(tmpdir(), "solaris-principles-"));
  mkdirSync(join(home, "memory"), { recursive: true });
  writeFileSync(join(home, "memory", "events.ndjson"), "", "utf8");
  return home;
};

describe("原则上限与降级", () => {
  it("超过十条时，最旧的自动降级到账本", async () => {
    const home = fresh();
    const first = Array.from({ length: 10 }, (_, i) => `第${i + 1}条`);
    await addPrinciples(nodeFileSystem, home, first);

    const result = await addPrinciples(nodeFileSystem, home, ["第十一条"]);
    expect(result.principles).toHaveLength(10);
    expect(result.demoted).toEqual(["第1条"]);

    const stored = await readPrinciples(nodeFileSystem, home);
    expect(stored).not.toContain("第1条");
    expect(stored).toContain("第十一条");
  });

  it("她指定哪条，就降级哪条", async () => {
    const home = fresh();
    await addPrinciples(nodeFileSystem, home, ["甲的规矩", "乙的规矩", "丙的规矩"]);

    const result = await demotePrinciple(nodeFileSystem, home, "乙的规矩");
    expect(result.demoted).toBe("乙的规矩");
    expect(result.principles).toEqual(["甲的规矩", "丙的规矩"]);
  });

  it("按序号降级也认", async () => {
    const home = fresh();
    await addPrinciples(nodeFileSystem, home, ["第一", "第二", "第三"]);
    const result = await demotePrinciple(nodeFileSystem, home, "2");
    expect(result.demoted).toBe("第二");
  });

  it("找不到就不动", async () => {
    const home = fresh();
    await addPrinciples(nodeFileSystem, home, ["只有一条"]);
    const result = await demotePrinciple(nodeFileSystem, home, "不存在");
    expect(result.demoted).toBeNull();
    expect(result.principles).toEqual(["只有一条"]);
  });
});
