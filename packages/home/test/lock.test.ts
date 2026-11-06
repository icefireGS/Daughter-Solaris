import { describe, expect, it } from "vitest";
import { LOCK_STALE_MS, acquireLock, initHome, readLock, refreshLock, releaseLock } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-07T12:00:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

const A = { pid: 111, instanceId: "instance-a", now: NOW };
const B = { pid: 222, instanceId: "instance-b", now: NOW };

describe("一个家里只能有一个她", () => {
  it("空着的锁，谁先来谁拿", async () => {
    const fs = await born();
    const result = await acquireLock(fs, DIR, A);

    expect(result.acquired).toBe(true);
    expect(result.reason).toBe("free");
    expect((await readLock(fs, DIR))?.instanceId).toBe("instance-a");
  });

  it("第二个进程抢不到，而且知道是谁占着", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);

    const second = await acquireLock(fs, DIR, B);
    expect(second.acquired).toBe(false);
    expect(second.reason).toBe("taken");
    expect(second.heldBy?.pid).toBe(111);
  });

  it("同一个实例再拿一次是幂等的", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);
    const again = await acquireLock(fs, DIR, A);
    expect(again.acquired).toBe(true);
  });

  it("心跳停了太久，下一次启动接管——不用人工删锁", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);

    const later = new Date(NOW.getTime() + LOCK_STALE_MS + 60_000);
    const taken = await acquireLock(fs, DIR, { ...B, now: later });

    expect(taken.acquired).toBe(true);
    expect(taken.reason).toBe("took-over-stale");
    expect((await readLock(fs, DIR))?.instanceId).toBe("instance-b");
  });

  it("心跳能续命", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);

    const half = new Date(NOW.getTime() + LOCK_STALE_MS / 2);
    await refreshLock(fs, DIR, { ...A, now: half });

    expect((await readLock(fs, DIR))?.heartbeat).toBe(half.toISOString());
  });

  it("不是自己的锁，刷不了", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);

    await refreshLock(fs, DIR, { ...B, now: new Date(NOW.getTime() + 60_000) });
    expect((await readLock(fs, DIR))?.instanceId).toBe("instance-a");
  });

  it("正常退出会让出来", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);
    await releaseLock(fs, DIR, "instance-a");

    expect(await readLock(fs, DIR)).toBeNull();
    expect((await acquireLock(fs, DIR, B)).acquired).toBe(true);
  });

  it("别人的退出不会把他的锁删掉", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);
    await releaseLock(fs, DIR, "instance-b");

    expect((await readLock(fs, DIR))?.instanceId).toBe("instance-a");
  });

  it("锁文件坏了就当没有——别因为一行坏数据让她起不来", async () => {
    const fs = await born();
    await fs.writeFile(`${DIR}/.lock`, "这不是 json");
    expect((await acquireLock(fs, DIR, A)).acquired).toBe(true);
  });
});

describe("热重载不能把锁卡死", () => {
  it("同一个进程换了实例号，直接接管", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);

    // HMR：同一个 pid，新的 instanceId
    const reloaded = await acquireLock(fs, DIR, {
      pid: 111,
      instanceId: "instance-a2",
      now: new Date(NOW.getTime() + 1000),
    });

    expect(reloaded.acquired).toBe(true);
    expect(reloaded.reason).toBe("took-over-same-process");
    expect((await readLock(fs, DIR))?.instanceId).toBe("instance-a2");
  });

  it("不同进程、心跳还新，还是要拦", async () => {
    const fs = await born();
    await acquireLock(fs, DIR, A);

    const other = await acquireLock(fs, DIR, {
      pid: 222,
      instanceId: "instance-b",
      now: new Date(NOW.getTime() + 1000),
    });

    expect(other.acquired).toBe(false);
  });
});
