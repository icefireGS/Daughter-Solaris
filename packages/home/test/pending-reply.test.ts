import { describe, expect, it } from "vitest";
import { clearPendingForPerson, isExpired, notePendingSend, PENDING_WINDOW_MS, readPending, readPendingWaits, REPLY_TIMEOUT_MS, settlePendingReply, takeExpiredPending } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";

describe("等回音只算一轮", () => {
  it("连续发几条，保留第一条的时间，条数累加", async () => {
    const fs = new MemoryFileSystem();
    const t0 = 1_000_000;
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第一条", now: t0 });
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第二条", now: t0 + 60_000 });
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第三条", now: t0 + 120_000 });
    const waits = await readPendingWaits(fs, DIR);
    expect(waits).toHaveLength(1);
    expect(waits[0]?.firstAt).toBe(t0);
    expect(waits[0]?.lastAt).toBe(t0 + 120_000);
    expect(waits[0]?.count).toBe(3);
    expect(waits[0]?.said).toBe("第三条");
  });

  it("她自己连续标记等待，窗口内只算同一轮", async () => {
    const fs = new MemoryFileSystem();
    const t0 = 1_000_000;
    await notePendingSend(fs, DIR, { thread: "qq:1", person: "entity:person:1", said: "在等", now: t0 });
    await notePendingSend(fs, DIR, { thread: "qq:1", person: "entity:person:1", said: "还在等", now: t0 + 4 * 60_000 });
    const waits = await readPendingWaits(fs, DIR);
    expect(waits).toHaveLength(1);
    expect(waits[0]?.firstAt).toBe(t0);
    expect(waits[0]?.count).toBe(2);
  });

  it("间隔超过窗口就是新的一轮", async () => {
    const fs = new MemoryFileSystem();
    const t0 = 1_000_000;
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "第一条", now: t0 });
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "隔了很久", now: t0 + PENDING_WINDOW_MS + 1 });
    const waits = await readPendingWaits(fs, DIR);
    expect(waits).toHaveLength(2);
    expect(waits[1]?.firstAt).toBe(t0 + PENDING_WINDOW_MS + 1);
    expect(waits[1]?.count).toBe(1);
  });

  it("换了人就是新的一轮", async () => {
    const fs = new MemoryFileSystem();
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "a", now: 1_000 });
    await notePendingSend(fs, DIR, { thread: "qq:2", said: "b", now: 2_000 });
    const waits = await readPendingWaits(fs, DIR);
    expect(waits).toHaveLength(2);
    expect(waits[1]?.thread).toBe("qq:2");
    expect(waits[1]?.firstAt).toBe(2_000);
    expect(waits[1]?.count).toBe(1);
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

  it("有人回了：只清这个人的等待", async () => {
    const fs = new MemoryFileSystem();
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "a", now: 1_000 });
    await notePendingSend(fs, DIR, { thread: "qq:2", said: "b", now: 2_000 });
    const settled = await settlePendingReply(fs, DIR, "qq:1");
    expect(settled).toHaveLength(1);
    const alive = await readPendingWaits(fs, DIR);
    expect(alive).toHaveLength(1);
    expect(alive[0]?.thread).toBe("qq:2");
  });

  it("超时只取走过期的，没到期留着", async () => {
    const fs = new MemoryFileSystem();
    const t0 = 1_000_000;
    await notePendingSend(fs, DIR, { thread: "qq:1", said: "老", now: t0 });
    await notePendingSend(fs, DIR, { thread: "qq:2", said: "新", now: t0 + REPLY_TIMEOUT_MS });
    const expired = await takeExpiredPending(fs, DIR, t0 + REPLY_TIMEOUT_MS + 1);
    expect(expired).toHaveLength(1);
    const alive = await readPendingWaits(fs, DIR);
    expect(alive).toHaveLength(1);
    expect(alive[0]?.thread).toBe("qq:2");
  });

  it("她自己说话题完了：只清这个人的等待，不结算", async () => {
    const fs = new MemoryFileSystem();
    await notePendingSend(fs, DIR, { thread: "qq:1", person: "entity:person:1", said: "a", now: 1_000 });
    await notePendingSend(fs, DIR, { thread: "qq:2", person: "entity:person:2", said: "b", now: 2_000 });
    const removed = await clearPendingForPerson(fs, DIR, "entity:person:1");
    expect(removed).toBe(1);
    const alive = await readPendingWaits(fs, DIR);
    expect(alive).toHaveLength(1);
    expect(alive[0]?.person).toBe("entity:person:2");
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
