import { describe, expect, it } from "vitest";
import { describeWarmth, bumpWarmth, clampWarmth, wantsToApproach } from "@daughter/core";
import { decayRelationsDaily, initHome, inspectHome, touchRelation } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T23:40:00+08:00");
const TZ = "Asia/Shanghai";

describe("亲近是会变的", () => {
  it("有上限有下限", () => {
    expect(clampWarmth(-1)).toBe(0);
    expect(clampWarmth(2)).toBe(1);
    expect(clampWarmth(Number.NaN)).toBe(0.5);
  });

  it("说话会近一点，冷落会远一点", () => {
    expect(bumpWarmth(0.5, 0.03)).toBeCloseTo(0.53, 5);
    expect(bumpWarmth(0.5, -0.02)).toBeCloseTo(0.48, 5);
  });

  it("到顶了不会溢出", () => {
    expect(bumpWarmth(0.99, 0.5)).toBe(1);
  });

  it("远近能说成人话", () => {
    expect(describeWarmth(0.9)).toContain("很亲");
    expect(describeWarmth(0.2)).toContain("远");
  });

  it("够近才会想主动凑过去", () => {
    expect(wantsToApproach(0.8)).toBe(true);
    expect(wantsToApproach(0.4)).toBe(false);
  });
});

describe("关系存在她的档案里", () => {
  it("说一次话，亲近真的变了", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });

    const before = await inspectHome(fs, DIR);
    const start = before.state?.relations_summary["father"]?.warmth ?? 0;

    const result = await touchRelation(fs, DIR, { person: "father", delta: 0.03, now: NOW, timezone: TZ });

    expect(result.changed).toBe(true);
    expect(result.after).toBeCloseTo(start + 0.03, 5);

    const after = await inspectHome(fs, DIR);
    expect(after.state?.relations_summary["father"]?.warmth).toBeCloseTo(start + 0.03, 5);
    expect(after.state?.relations_summary["father"]?.last).toBe("2026-11-06T23:40:00+08:00");
  });

  it("冷落也会记住——退到 0 就停", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });

    await touchRelation(fs, DIR, { person: "father", delta: -5, now: NOW, timezone: TZ });

    const after = await inspectHome(fs, DIR);
    expect(after.state?.relations_summary["father"]?.warmth).toBe(0);
  });

  it("没变化就不写盘", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await touchRelation(fs, DIR, { person: "father", delta: -5, now: NOW, timezone: TZ });

    const again = await touchRelation(fs, DIR, { person: "father", delta: -1, now: NOW, timezone: TZ });
    expect(again.changed).toBe(false);
  });

  it("24 小时内刚聊过的人不会在每日衰减里掉好感", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await touchRelation(fs, DIR, { person: "father", delta: 0.2, now: NOW, timezone: TZ });

    const twoHoursLater = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    const r1 = await decayRelationsDaily(fs, DIR, twoHoursLater);
    expect(r1.decayed).not.toContain("father");

    const twoDaysLater = new Date(NOW.getTime() + 48 * 60 * 60 * 1000);
    const r2 = await decayRelationsDaily(fs, DIR, twoDaysLater);
    expect(r2.decayed).toContain("father");
  });

  it("超过 12 人时淘汰最久未联系的条目且不淘汰 father", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    for (let i = 1; i <= 14; i++) {
      await touchRelation(fs, DIR, {
        person: `朋友${i}`,
        delta: 0.05,
        now: new Date(NOW.getTime() + i * 60_000),
        timezone: TZ,
      });
    }
    const after = await inspectHome(fs, DIR);
    const keys = Object.keys(after.state?.relations_summary ?? {});
    expect(keys.length).toBeLessThanOrEqual(12);
    expect(keys).toContain("father");
    expect(keys).toContain("朋友14");
  });
});
