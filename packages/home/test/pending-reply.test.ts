import { describe, expect, it } from "vitest";
import { isExpired, notePendingSend, PENDING_WINDOW_MS, readPending, REPLY_TIMEOUT_MS } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";

describe("等回音只算一轮", () => {
  it("连续发几条，保留第一条的时间，条数累加", async () => {
    const fs = new MemoryFileSystem();
    const t0 = 1_000_000;
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第一条", now: t0 });
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第二条", now: t0 + 60_000 });
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第三条", now: t0 + 120_000 });
    const pending = await readPending(fs, DIR);
    expect(pending?.firstAt).toBe(t0);
    expect(pending?.lastAt).toBe(t0 + 120_000);
    expect(pending?.count).toBe(3);
    expect(pending?.said).toBe("第三条");
  });

  it("间隔超过窗口就是新的一轮", async () => {
    const fs = new MemoryFileSystem();
    const t0 = 1_000_000;
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第一条", now: t0 });
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "隔了很久", now: t0 + PENDING_WINDOW_MS + 1 });
    const pending = await readPending(fs, DIR);
    expect(pending?.firstAt).toBe(t0 + PENDING_WINDOW_MS + 1);
    expect(pending?.count).toBe(1);
  });

  it("换了人就是新的一轮", async () => {
    const fs = new MemoryFileSystem();
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "a", now: 1_000 });
    await notePendingSend(fs, DIR, { thread: "qq:2", said: "b", now: 2_000 });
    const pending = await readPending(fs, DIR);
    expect(pending?.thread).toBe("qq:2");
    expect(pending?.firstAt).toBe(2_000);
    expect(pending?.count).toBe(1);
  });

  it("超时从第一次开口算，不从最后一条算", async () => {
    const fs = new MemoryFileSystem();
    const t0 = 1_000_000;
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "a", now: t0 });
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "b", now: t0 + 5 * 60_000 });
    const pending = await readPending(fs, DIR);
    expect(isExpired(pending!, t0 + REPLY_TIMEOUT_MS + 1)).toBe(true);
    expect(isExpired(pending!, t0 + REPLY_TIMEOUT_MS - 1)).toBe(false);
  });

  it("旧格式 at 能读出来", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp(DIR);
    await fs.writeFile(`${DIR}/pending-reply.json`, JSON.stringify({ at: 500, thread: "qq:1", said: "旧" }));
    const pending = await readPending(fs, DIR);
    expect(pending?.firstAt).toBe(500);
    expect(pending?.lastAt).toBe(500);
    expect(pending?.count).toBe(1);
  });
});
