import { describe, expect, it } from "vitest";
import { initHome, readStop, resume, stop } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-07T02:00:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

describe("急停", () => {
  it("一开始是跑的", async () => {
    const fs = await born();
    expect((await readStop(fs, DIR)).stopped).toBe(false);
  });

  it("停下来，记着为什么和什么时候", async () => {
    const fs = await born();
    await stop(fs, DIR, "她说了不该说的", NOW, TZ);

    const state = await readStop(fs, DIR);
    expect(state.stopped).toBe(true);
    expect(state.why).toBe("她说了不该说的");
    expect(state.since).toBe("2026-11-07T02:00:00+08:00");
  });

  it("能恢复", async () => {
    const fs = await born();
    await stop(fs, DIR, "测试", NOW, TZ);
    expect(await resume(fs, DIR)).toBe(true);
    expect((await readStop(fs, DIR)).stopped).toBe(false);
  });

  it("本来就没停时，恢复不报错", async () => {
    const fs = await born();
    expect(await resume(fs, DIR)).toBe(false);
  });

  it("文件坏了当作停着——宁可不动，也不要误以为她还在跑", async () => {
    const fs = await born();
    await fs.writeFile("/home/daughter/stopped.json", "这不是 json");
    expect((await readStop(fs, DIR)).stopped).toBe(true);
  });

  it("她自己改不了这个开关", async () => {
    const { isProtectedForHer } = await import("@daughter/core");
    expect(isProtectedForHer(DIR, "stopped.json")).toBe(true);
  });
});
