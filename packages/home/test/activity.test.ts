import { describe, expect, it } from "vitest";
import { doingFrom, initHome, inspectHome, noteActivity } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T23:30:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

describe("她手头在做什么", () => {
  it("看见了什么就在做什么", () => {
    expect(doingFrom({ kind: "focus", app: "chrome" }, "chrome")).toBe("在看爸用 chrome");
    expect(doingFrom({ kind: "away" }, null)).toBe("爸不在，我在发呆");
  });

  it("看不清就不改——宁可保持原样，也不编", () => {
    expect(doingFrom({ kind: "other" }, null)).toBe("爸在做别的事");
  });

  it("写进去以后她自己说得出", async () => {
    const fs = await born();
    const result = await noteActivity(fs, DIR, "在看爸用 Code", NOW, TZ);

    expect(result.changed).toBe(true);
    const status = await inspectHome(fs, DIR);
    expect(status.state?.doing.current).toBe("在看爸用 Code");
  });

  it("没变就不写盘", async () => {
    const fs = await born();
    await noteActivity(fs, DIR, "在看爸用 Code", NOW, TZ);
    const second = await noteActivity(fs, DIR, "在看爸用 Code", NOW, TZ);
    expect(second.changed).toBe(false);
  });
});

describe("出生那句话不会用一辈子", () => {
  it("一开始是「刚到这里」，观察之后就不是了", async () => {
    const fs = await born();
    const before = await inspectHome(fs, DIR);
    expect(before.state?.doing.current).toContain("刚到这里");

    await noteActivity(fs, DIR, "在看爸用 msedge", NOW, TZ);

    const after = await inspectHome(fs, DIR);
    expect(after.state?.doing.current).not.toContain("刚到这里");
    expect(after.state?.doing.since).toBe("2026-11-06T23:30:00+08:00");
  });
});
