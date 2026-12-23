import { describe, expect, it } from "vitest";
import {
  BackupSettingsError,
  backupFileName,
  homePath,
  initHome,
  inspectHome,
  readBackupSettings,
  runBackup,
} from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T19:30:00+08:00");
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

describe("备份流程", () => {
  it("校验失败不轮转上一份有效备份", async () => {
    const fs = await born();
    const first = await runBackup(fs, { homeDir: DIR, to: "/snapshots", now: NOW });
    const events = homePath(DIR, "memory/events.ndjson");
    const line = JSON.parse(await fs.readFile(events));
    line.data.test = true;
    await fs.writeFile(events, JSON.stringify(line) + "\n");
    const second = await runBackup(fs, { homeDir: DIR, now: new Date(NOW.getTime() + 60000) });
    expect(second.verified).toBe(false);
    expect(second.pruned).toEqual([]);
    expect(await fs.exists(first.file)).toBe(true);
  });

  it("没定目录时拒绝，并告诉你怎么办", async () => {
    const fs = await born();
    await expect(runBackup(fs, { homeDir: DIR, now: NOW })).rejects.toThrow(BackupSettingsError);
    await expect(runBackup(fs, { homeDir: DIR, now: NOW })).rejects.toThrow(/还没定备份目录/);
  });

  it("第一次传目录：备份 + 记住这个目录", async () => {
    const fs = await born();
    const report = await runBackup(fs, {
      homeDir: DIR,
      to: "/mnt/big/daughter-backups",
      now: NOW,
      timezone: TZ,
    });

    expect(report.file).toBe("/mnt/big/daughter-backups/daughter-20261106-193000.tar.gz");
    expect(report.verified).toBe(true);
    expect(report.files).toBeGreaterThan(5);

    const settings = await readBackupSettings(fs, DIR);
    expect(settings.dir).toBe("/mnt/big/daughter-backups");
  });

  it("第二次不传参数就用记下的目录", async () => {
    const fs = await born();
    await runBackup(fs, { homeDir: DIR, to: "/mnt/big/daughter-backups", now: NOW, timezone: TZ });

    const later = new Date(NOW.getTime() + 60_000);
    const report = await runBackup(fs, { homeDir: DIR, now: later, timezone: TZ });

    expect(report.file).toBe("/mnt/big/daughter-backups/daughter-20261106-193100.tar.gz");
    expect(report.verified).toBe(true);
  });

  it("传具体文件路径时不改设置", async () => {
    const fs = await born();
    await runBackup(fs, {
      homeDir: DIR,
      to: "/somewhere/one-off.tar.gz",
      now: NOW,
      timezone: TZ,
    });

    const settings = await readBackupSettings(fs, DIR);
    expect(settings.dir).toBe("");
  });

  it("写台账：她看得到上次什么时候备份的", async () => {
    const fs = await born();
    await runBackup(fs, { homeDir: DIR, to: "/mnt/big/daughter-backups", now: NOW, timezone: TZ });

    const ledger = await fs.readFile(homePath(DIR, "log/backup.ndjson"));
    const line = JSON.parse(ledger.trim()) as Record<string, unknown>;
    expect(line["ts"]).toBe("2026-11-06T19:30:00+08:00");
    expect(line["verified"]).toBe(true);

    const status = await inspectHome(fs, DIR);
    expect(status.lastBackup?.ts).toBe("2026-11-06T19:30:00+08:00");
    expect(status.lastBackup?.verified).toBe(true);
  });

  it("轮转：同一天只留最新那份（按天保，不按份数）", async () => {
    const fs = await born();
    const target = "/mnt/big/daughter-backups";

    for (let index = 0; index < 4; index += 1) {
      await runBackup(fs, {
        homeDir: DIR,
        to: index === 0 ? target : undefined,
        keep: 2,
        now: new Date(NOW.getTime() + index * 60_000),
        timezone: TZ,
      });
    }

    const archives = (await fs.list(target)).filter((entry) => entry.name.endsWith(".tar.gz"));
    // 跑了 4 次（1930/1931/1932/1933）都在同一天 → 只留最新的那份
    expect(archives.map((entry) => entry.name)).toEqual(["daughter-20261106-193300.tar.gz"]);
  });

  it("轮转：按天保留，保留天数才是跨度", async () => {
    const fs = await born();
    const target = "/mnt/big/daughter-backups";
    const DAY = 86_400_000;

    // 连拍 5 天，每天两次
    for (let day = 0; day < 5; day += 1) {
      for (const hour of [9, 21]) {
        await runBackup(fs, {
          homeDir: DIR,
          to: day === 0 && hour === 9 ? target : undefined,
          keep: 2,
          now: new Date(NOW.getTime() + day * DAY + (hour - 19) * 3_600_000),
          timezone: TZ,
        });
      }
    }

    const archives = (await fs.list(target))
      .filter((entry) => entry.name.endsWith(".tar.gz"))
      .map((entry) => entry.name)
      .sort();

    // keep=2 → 最近两天，每天各一份（当天最晚那次）
    expect(archives).toHaveLength(2);
    expect(new Set(archives.map((name) => name.slice(9, 17))).size).toBe(2);
  });

  it("文件名按时间排得开（补零到位）", () => {
    expect(backupFileName(new Date("2026-01-02T03:04:05+08:00"), TZ)).toBe(
      "daughter-20260102-030405.tar.gz",
    );
    expect(backupFileName(NOW, TZ)).toBe("daughter-20261106-193000.tar.gz");
  });
});
