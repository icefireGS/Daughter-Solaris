import { describe, expect, it } from "vitest";
import { addGap, type Gap } from "@daughter/core";
import { initHome, pendingDreamDay, readGaps, writeDream, writeGaps } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const TZ = "Asia/Shanghai";
const NIGHT = new Date("2026-11-07T23:30:00+08:00");
const DAY = new Date("2026-11-07T12:00:00+08:00");

class FakeLlm {
  readonly calls: unknown[] = [];
  constructor(private readonly reply: string) {}
  async complete(request: unknown): Promise<{ text: string }> {
    this.calls.push(request);
    return { text: this.reply };
  }
}

describe("夜里才做梦，一天一次", () => {
  it("白天不做", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NIGHT });
    expect(await pendingDreamDay(fs, DIR, DAY, TZ)).toBeNull();
  });

  it("夜里做，做完就不再排", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NIGHT });
    expect(await pendingDreamDay(fs, DIR, NIGHT, TZ)).toBe("2026-11-07");

    const llm = new FakeLlm("今天好像什么都没想明白。");
    await writeDream(fs, { homeDir: DIR, llm: llm as never, day: "2026-11-07", now: NIGHT });

    expect(await pendingDreamDay(fs, DIR, NIGHT, TZ)).toBeNull();
  });
});

describe("梦会让人松一点，但不会替她想通", () => {
  it("绷着的缺口松一档", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NIGHT });
    const gap: Gap = { what: "QQ 是什么", since: "2026-11-01T00:00:00+08:00", tension: 0.8 };
    await writeGaps(fs, DIR, addGap([], gap.what, gap.since).map(() => gap));

    const llm = new FakeLlm("想了半天也没想明白。");
    await writeDream(fs, { homeDir: DIR, llm: llm as never, day: "2026-11-07", now: NIGHT });

    const [after] = await readGaps(fs, DIR);
    expect(after?.tension).toBeLessThan(0.8);
    expect(after?.tension).toBeGreaterThan(0); // 还在，只是松了，没闭合
  });

  it("梦话存下来", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NIGHT });
    const llm = new FakeLlm("梦见一只猫。");
    const result = await writeDream(fs, { homeDir: DIR, llm: llm as never, day: "2026-11-07", now: NIGHT });

    expect(result.text).toContain("猫");
    expect(await fs.exists(`${DIR}/memory/dreams/2026-11-07.md`)).toBe(true);
  });
});
