import { describe, expect, it } from "vitest";
import { appendEventSafe } from "@daughter/home";
import { EventLog } from "@daughter/state";
import { initHome } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-07T02:10:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<{ fs: MemoryFileSystem; path: string }> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return { fs, path: `${DIR}/memory/events.ndjson` };
}

function draft(id: string, ts: string, text: string) {
  return { v: 1, id, ts, type: "note", source: "self", data: { text } };
}

describe("事件写入不会被并发弄坏", () => {
  it("并发写六条：id 不重复、链不断", async () => {
    const { fs, path } = await born();

    await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        appendEventSafe(fs, path, { now: NOW, timezone: TZ }, (id, ts) =>
          draft(id, ts, `第${index}条`),
        ),
      ),
    );

    const log = await EventLog.open(fs, path);
    expect(await log.verify()).toEqual([]);

    const ids = (await log.readAll()).map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("串行写也不出问题", async () => {
    const { fs, path } = await born();
    for (let index = 0; index < 3; index += 1) {
      await appendEventSafe(fs, path, { now: NOW, timezone: TZ }, (id, ts) =>
        draft(id, ts, `串行${index}`),
      );
    }
    const log = await EventLog.open(fs, path);
    expect(await log.verify()).toEqual([]);
  });
});
