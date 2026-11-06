import { describe, expect, it } from "vitest";
import {
  BackupError,
  HOME_PATHS,
  backupHome,
  homePath,
  initHome,
  inspectHome,
  restoreBackup,
  verifyBackup,
} from "@daughter/home";
import { MemoryFileSystem, createTar, gunzipBytes, gzipBytes, readTar } from "@daughter/state";

const DIR = "/home/daughter";
const ARCHIVE = "/backups/b1.tar.gz";
const NOW = new Date("2026-11-06T19:30:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

async function rewriteArchive(
  fs: MemoryFileSystem,
  mutate: (entries: Map<string, Uint8Array>) => void,
): Promise<void> {
  const entries = new Map(
    readTar(gunzipBytes(await fs.readBytes(ARCHIVE))).map((entry) => [entry.path, entry.data]),
  );
  mutate(entries);
  const rebuilt = createTar([...entries].map(([path, data]) => ({ path, data })));
  await fs.writeBytes(ARCHIVE, gzipBytes(rebuilt));
}

describe("备份", () => {
  it("打包之后可以校验通过", async () => {
    const fs = await born();
    const report = await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });

    expect(report.events).toBe(1);
    expect(report.head).toMatch(/^[0-9a-f]{64}$/);

    const verified = await verifyBackup(fs, ARCHIVE);
    expect(verified.problems).toEqual([]);
    expect(verified.ok).toBe(true);
    expect(verified.manifest?.state?.age_years).toBe(5);
    expect(verified.manifest?.created_at).toBe("2026-11-06T19:30:00+08:00");
  });

  it("包里带着整个家（不只是 state）", async () => {
    const fs = await born();
    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });

    const paths = readTar(gunzipBytes(await fs.readBytes(ARCHIVE))).map((entry) => entry.path);
    expect(paths).toContain("MANIFEST.json");
    expect(paths).toContain(`home/${HOME_PATHS.core}`);
    expect(paths).toContain(`home/${HOME_PATHS.events}`);
    expect(paths).toContain(`home/${HOME_PATHS.stranger}`);
  });
});

describe("恢复", () => {
  it("恢复到新目录，她还是她", async () => {
    const fs = await born();
    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });

    const target = "/mnt/big-disk/daughter";
    const report = await restoreBackup(fs, { from: ARCHIVE, to: target });

    expect(report.problems).toEqual([]);
    expect(await fs.exists(homePath(target, HOME_PATHS.core))).toBe(true);

    const status = await inspectHome(fs, target);
    expect(status.problems).toEqual([]);
    expect(status.state?.age.years).toBe(5);
    expect(status.state?.derived_from).toBe("ep:20261106T193000-0000");
    expect(status.eventCount).toBe(1);
  });

  it("目标目录非空时拒绝覆盖", async () => {
    const fs = await born();
    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });

    const target = "/occupied";
    await fs.mkdirp(target);
    await fs.writeFile(`${target}/something.txt`, "别人的东西");

    await expect(restoreBackup(fs, { from: ARCHIVE, to: target })).rejects.toThrow(BackupError);
    await expect(restoreBackup(fs, { from: ARCHIVE, to: target })).rejects.toThrow(/不是空的/);
  });
});

describe("校验抓得住坏东西", () => {
  it("包里的文件被改过", async () => {
    const fs = await born();
    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });

    await rewriteArchive(fs, (entries) => {
      const original = entries.get(`home/${HOME_PATHS.core}`);
      if (original === undefined) throw new Error("测试构造失败：包里没有 core.md");
      // 只改一个字节，长度不变——这样才是"内容被改过"，而不是"大小不符"
      const tampered = original.slice();
      tampered[0] = 0x2a; // '*'
      entries.set(`home/${HOME_PATHS.core}`, tampered);
    });

    const report = await verifyBackup(fs, ARCHIVE);
    expect(report.ok).toBe(false);
    expect(report.problems.join("\n")).toContain("内容被改过");
  });

  it("包里多塞了一个清单外的文件", async () => {
    const fs = await born();
    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });

    await rewriteArchive(fs, (entries) => {
      entries.set("home/room/偷偷加的.txt", new TextEncoder().encode("x"));
    });

    const report = await verifyBackup(fs, ARCHIVE);
    expect(report.ok).toBe(false);
    expect(report.problems.join("\n")).toContain("包里有、清单没有");
  });

  it("事件链断了（历史被改过）", async () => {
    const fs = await born();
    // 绕过 EventLog 直接改盘上的记录：模拟"有人动了历史"
    const eventsPath = homePath(DIR, HOME_PATHS.events);
    const content = await fs.readFile(eventsPath);
    await fs.writeFile(eventsPath, content.replace('"age_years":5', '"age_years":6'));

    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });
    const report = await verifyBackup(fs, ARCHIVE);

    expect(report.ok).toBe(false);
    expect(report.problems.join("\n")).toContain("events.ndjson 链");
  });

  it("state.derived_from 指不到任何事件", async () => {
    const fs = await born();
    const statePath = homePath(DIR, HOME_PATHS.state);
    const state = JSON.parse(await fs.readFile(statePath)) as Record<string, unknown>;
    state["derived_from"] = "ep:19990101T000000-0000";
    await fs.writeFile(statePath, JSON.stringify(state, null, 2));

    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });
    const report = await verifyBackup(fs, ARCHIVE);

    expect(report.ok).toBe(false);
    expect(report.problems.join("\n")).toContain("derived_from 指向的事件不存在");
  });

  it("不是她的备份（随便一个 tar.gz）", async () => {
    const fs = new MemoryFileSystem();
    const junk = createTar([{ path: "hello.txt", data: new TextEncoder().encode("hi") }]);
    await fs.writeBytes(ARCHIVE, gzipBytes(junk));

    const report = await verifyBackup(fs, ARCHIVE);
    expect(report.ok).toBe(false);
    expect(report.problems.join("\n")).toContain("缺少 MANIFEST.json");
  });

  it("坏备份不许被恢复", async () => {
    const fs = await born();
    await backupHome(fs, { dir: DIR, to: ARCHIVE, now: NOW });
    await rewriteArchive(fs, (entries) => {
      entries.set(`home/${HOME_PATHS.core}`, new TextEncoder().encode("坏"));
    });

    await expect(
      restoreBackup(fs, { from: ARCHIVE, to: "/new-home", force: true }),
    ).rejects.toThrow(/过不了校验/);
  });
});
