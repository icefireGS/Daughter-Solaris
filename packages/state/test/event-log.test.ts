import { describe, expect, it } from "vitest";
import { GENESIS_HASH, type EventDraft } from "@daughter/contracts";
import { EventLog, EventLogError, MemoryFileSystem } from "@daughter/state";

const PATH = "/home/memory/events.ndjson";

function note(seq: number): EventDraft {
  return {
    v: 1,
    id: `ep:20261106T193000-${String(seq).padStart(4, "0")}`,
    ts: "2026-11-06T19:30:00+08:00",
    type: "note",
    source: "system",
    data: { seq },
  };
}

describe("事件日志", () => {
  it("空日志从创世哈希开始", async () => {
    const log = await EventLog.open(new MemoryFileSystem(), PATH);
    expect(log.snapshot).toEqual({ count: 0, tail: GENESIS_HASH, lastId: null });
    expect(await log.readAll()).toEqual([]);
  });

  it("追加两条后链是干净的", async () => {
    const fs = new MemoryFileSystem();
    const log = await EventLog.open(fs, PATH);
    await log.append(note(1));
    await log.append(note(2));

    expect(log.snapshot.count).toBe(2);
    const events = await log.readAll();
    expect(events).toHaveLength(2);
    expect(await log.verify()).toEqual([]);
    expect(events[1]?.prev).toBe(events[0]?.hash);
  });

  it("重开之后接着上一条的哈希写（不会从头再来）", async () => {
    const fs = new MemoryFileSystem();
    const first = await EventLog.open(fs, PATH);
    const one = await first.append(note(1));

    const second = await EventLog.open(fs, PATH);
    const two = await second.append(note(2));

    expect(two.prev).toBe(one.hash);
    expect(await second.verify()).toEqual([]);
  });

  it("重复 id 被拒绝", async () => {
    const log = await EventLog.open(new MemoryFileSystem(), PATH);
    await log.append(note(1));
    await expect(log.append(note(1))).rejects.toThrow(/重复/);
  });

  it("id 不递增（时钟往回跳）当场失败", async () => {
    const log = await EventLog.open(new MemoryFileSystem(), PATH);
    await log.append(note(2));
    await expect(log.append(note(1))).rejects.toThrow(/必须递增/);
  });

  it("改了一个字节，verify 能指出来", async () => {
    const fs = new MemoryFileSystem();
    const log = await EventLog.open(fs, PATH);
    await log.append(note(1));
    await log.append(note(2));

    const content = fs.files.get(PATH) ?? "";
    fs.files.set(PATH, content.replace('"seq":1', '"seq":99'));

    const reopened = await EventLog.open(fs, PATH);
    const problems = await reopened.verify();
    expect(problems).toEqual([{ index: 0, kind: "hash" }]);
  });

  it("半条记录默认拒绝启动（不猜）", async () => {
    const fs = MemoryFileSystem.withFiles({ [PATH]: '{"v":1,"id":"ep:be' });
    await expect(EventLog.open(fs, PATH)).rejects.toThrow(EventLogError);
    await expect(EventLog.open(fs, PATH)).rejects.toThrow(/不完整/);
  });

  it("repair 会丢掉那半条，并保留前面完整的部分", async () => {
    const fs = new MemoryFileSystem();
    const seed = await EventLog.open(fs, PATH);
    await seed.append(note(1));

    fs.files.set(PATH, `${fs.files.get(PATH) ?? ""}{"v":1,"id":"ep:broken`);

    const repaired = await EventLog.open(fs, PATH, { repair: true });
    expect(repaired.snapshot.count).toBe(1);
    expect((fs.files.get(PATH) ?? "").endsWith("\n")).toBe(true);
    expect(await repaired.verify()).toEqual([]);
  });

  it("链已经坏了就不许 repair（那需要人来看）", async () => {
    const fs = new MemoryFileSystem();
    const seed = await EventLog.open(fs, PATH);
    await seed.append(note(1));
    await seed.append(note(2));

    // 先真的篡改一条已封口的记录，再追加一条半截的——
    // 这时候 repair 只该修半截，不该替人决定"篡改也能接受"。
    const tampered = (fs.files.get(PATH) ?? "").replace('"seq":1', '"seq":99');
    fs.files.set(PATH, `${tampered}{"v":1`);

    await expect(EventLog.open(fs, PATH, { repair: true })).rejects.toThrow(/哈希链已损坏/);
  });
});
