import { describe, expect, it } from "vitest";
import { advanceBody, initHome } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const TZ = "Asia/Shanghai";
const BORN = new Date("2026-11-08T08:00:00+08:00");

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: BORN });
  return fs;
}

describe("身体的体力和疲劳", () => {
  it("醒着一小时：体力掉、疲劳涨", async () => {
    const fs = await born();
    const result = await advanceBody(fs, DIR, new Date(BORN.getTime() + 3_600_000), false);
    expect(result.body.stamina).toBeCloseTo(0.475, 3);
    expect(result.body.fatigue).toBeCloseTo(0.132, 3);
  });

  it("睡着（夜睡/小憩/晕厥）一小时：体力回、疲劳退", async () => {
    const fs = await born();
    const result = await advanceBody(fs, DIR, new Date(BORN.getTime() + 3_600_000), true);
    expect(result.body.stamina).toBeCloseTo(0.58, 3);
    expect(result.body.fatigue).toBeCloseTo(0, 3);
  });
});
