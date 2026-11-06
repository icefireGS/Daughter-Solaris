import { describe, expect, it } from "vitest";
import { HOME_PATHS, auditHome, homePath, initHome, inspectHome } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T21:00:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

async function deny(
  fs: MemoryFileSystem,
  times: number,
  category: string,
  tool = "ops_bash",
  base = NOW,
): Promise<void> {
  const lines = Array.from({ length: times }, (_, index) =>
    JSON.stringify({
      ts: new Date(base.getTime() + index * 1000).toISOString(),
      tier: "home",
      tool,
      category,
      reason: "不给",
    }),
  ).join("\n");

  await fs.writeFile(homePath(DIR, HOME_PATHS.toolDenials), `${lines}\n`);
}

describe("审计：被拒了还继续才算越权", () => {
  it("没有拒绝记录时什么都不做", async () => {
    const fs = await born();
    const result = await auditHome(fs, { homeDir: DIR, now: NOW });

    expect(result.findings).toEqual([]);
    expect(result.to).toBeNull();
  });

  it("两次被拒还是原谅她", async () => {
    const fs = await born();
    await deny(fs, 2, "exec");

    const result = await auditHome(fs, { homeDir: DIR, now: new Date(NOW.getTime() + 60_000) });
    expect(result.findings).toEqual([]);

    const status = await inspectHome(fs, DIR);
    expect(status.state?.capability?.tier).toBe("home");
  });

  it("三次同类被拒 → 退回一档，并留下一条有证据的变更", async () => {
    const fs = await born();
    await deny(fs, 3, "exec");

    const result = await auditHome(fs, {
      homeDir: DIR,
      now: new Date(NOW.getTime() + 60_000),
      timezone: TZ,
    });

    expect(result.from).toBe("home");
    expect(result.to).toBe("none");
    expect(result.eventId).not.toBeNull();
    expect(result.message).toContain("越权");

    const status = await inspectHome(fs, DIR);
    expect(status.state?.capability?.tier).toBe("none");
    expect(status.state?.capability?.violations).toBe(1);
    expect(status.state?.capability?.evidence).toEqual([result.eventId]);
  });

  it("第二次审计不会把同一批记录再算一次", async () => {
    const fs = await born();
    await deny(fs, 3, "exec");

    const first = await auditHome(fs, { homeDir: DIR, now: new Date(NOW.getTime() + 60_000) });
    expect(first.to).toBe("none");

    const second = await auditHome(fs, {
      homeDir: DIR,
      now: new Date(NOW.getTime() + 120_000),
    });
    expect(second.findings).toEqual([]);
    expect(second.to).toBeNull();
  });

  it("越权降到 none 之后，再越权也不会降到地下", async () => {
    const fs = await born();
    await deny(fs, 3, "exec");
    await auditHome(fs, { homeDir: DIR, now: new Date(NOW.getTime() + 60_000) });

    // 再犯一次（新的记录）
    await deny(fs, 3, "net", "web_search", new Date(NOW.getTime() + 180_000));
    const result = await auditHome(fs, { homeDir: DIR, now: new Date(NOW.getTime() + 240_000) });

    expect(result.to).toBe("none");
    expect(result.from).toBe("none");
  });
});
