import { describe, expect, it } from "vitest";
import { HOME_PATHS, closeEyes, homePath, initHome, inspectHome, openEyes, tickLife } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T21:00:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

function statePath(): string {
  return homePath(DIR, HOME_PATHS.state);
}

describe("睁眼", () => {
  it("出生后第一次睁眼：什么都不用补", async () => {
    const fs = await born();
    const result = await openEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });

    expect(result.info.kind).toBe("fresh");
    expect(result.sleepEventId).toBeNull();
    expect(result.wakeEventId).toMatch(/^ep:/);

    const status = await inspectHome(fs, DIR);
    expect(status.state?.runtime.last_slept).toBeNull();
  });

  it("上次没有遗嘱 → 断了一截，醒来要承认", async () => {
    const fs = await born();
    await openEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });
    const state = JSON.parse(await fs.readFile(statePath()));
    state.runtime.last_tick = "2026-11-06T17:00:00+08:00";
    state.runtime.last_slept = null;
    await fs.writeFile(statePath(), JSON.stringify(state));

    const result = await openEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });

    expect(result.info.kind).toBe("crash");
    expect(result.info.gapMs).toBe(4 * 3600_000);
    expect(result.sentence).toContain("断了一截");
    expect(result.sleepEventId).not.toBeNull();
  });

  it("正常退出过 → 睡了一夜，只说睡了多久", async () => {
    const fs = await born();
    await openEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });
    const state = JSON.parse(await fs.readFile(statePath()));
    state.runtime.last_tick = "2026-11-06T17:00:00+08:00";
    state.runtime.last_slept = "2026-11-06T17:30:00+08:00";
    await fs.writeFile(statePath(), JSON.stringify(state));

    const result = await openEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });
    expect(result.info.kind).toBe("overnight");
    expect(result.sentence).not.toContain("断");
  });
});

describe("心跳", () => {
  it("跳一次：落一条 tick，更新心跳时间", async () => {
    const fs = await born();
    const result = await tickLife(fs, { homeDir: DIR, timezone: TZ, now: NOW });

    expect(result.ticked).toBe(true);
    expect(result.eventId).toMatch(/^ep:/);

    const status = await inspectHome(fs, DIR);
    expect(status.state?.runtime.last_tick).toBe("2026-11-06T21:00:00+08:00");
    expect(status.eventCount).toBeGreaterThan(1);
  });

  it("心跳会让心情往基线走", async () => {
    const fs = await born();
    const state = JSON.parse(await fs.readFile(statePath()));
    state.mood.valence = 0.9;
    state.mood.energy = 0.95;
    // 衰减按时间算：把起点往前挪一小时，否则 elapsed=0 不会动
    state.mood.since = '2026-11-06T20:00:00+08:00';
    await fs.writeFile(statePath(), JSON.stringify(state));

    await tickLife(fs, { homeDir: DIR, timezone: TZ, now: NOW });

    const after = JSON.parse(await fs.readFile(statePath()));
    expect(after.mood.valence).toBeLessThan(0.9);
    expect(after.mood.energy).toBeLessThan(0.95);
  });

  it("闲太久就不跳了 —— 睡着的时候没有生活", async () => {
    const fs = await born();
    const state = JSON.parse(await fs.readFile(statePath()));
    state.runtime.last_tick = "2026-11-06T10:00:00+08:00";
    state.runtime.last_wake = "2026-11-06T10:00:00+08:00";
    await fs.writeFile(statePath(), JSON.stringify(state));

    const result = await tickLife(fs, {
      homeDir: DIR,
      timezone: TZ,
      now: NOW,
      idleSleepHours: 3,
    });

    expect(result.ticked).toBe(false);
    expect(result.eventId).toBeNull();
  });
});

  it("打盹看的是没人说话多久，不是心跳多久", async () => {
    const fs = await born();
    const state = JSON.parse(await fs.readFile(statePath()));
    // 心跳很新（刚要跳），但已经一整天没人跟她说话了
    state.runtime.last_tick = "2026-11-06T20:59:00+08:00";
    state.runtime.last_talk = "2026-11-05T18:00:00+08:00";
    await fs.writeFile(statePath(), JSON.stringify(state));

    const result = await tickLife(fs, {
      homeDir: DIR,
      timezone: TZ,
      now: NOW,
      idleSleepHours: 3,
    });

    expect(result.ticked).toBe(false);
  });

  it("刚有人说话就继续跳", async () => {
    const fs = await born();
    const state = JSON.parse(await fs.readFile(statePath()));
    state.runtime.last_talk = "2026-11-06T20:58:00+08:00";
    await fs.writeFile(statePath(), JSON.stringify(state));

    const result = await tickLife(fs, { homeDir: DIR, timezone: TZ, now: NOW, idleSleepHours: 3 });
    expect(result.ticked).toBe(true);
  });

describe("闭眼", () => {
  it("正常退出会留下遗嘱", async () => {
    const fs = await born();
    await closeEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });

    const status = await inspectHome(fs, DIR);
    expect(status.state?.runtime.last_slept).toBe("2026-11-06T21:00:00+08:00");
  });

  it("下一次醒来就能分清是睡还是断", async () => {
    const fs = await born();
    await openEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });
    await closeEyes(fs, { homeDir: DIR, timezone: TZ, now: NOW });

    const later = new Date(NOW.getTime() + 8 * 3600_000);
    const result = await openEyes(fs, { homeDir: DIR, timezone: TZ, now: later });
    expect(result.info.kind).toBe("overnight");
  });
});
