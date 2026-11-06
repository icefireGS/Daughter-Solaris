import { isoZoned } from "@daughter/contracts";
import type { FileSystemPort } from "@daughter/state";
import { backupHome, verifyBackup } from "./backup.js";
import { BackupSettingsError, readBackupSettings, writeBackupSettings } from "./backup-settings.js";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 一次完整备份：打包 → 自动校验 → 写台账 → 轮转旧档。
 *
 * 为什么要有"台账"：她得知道上次是什么时候备份的。
 * 不是靠配置里的计时器，是靠**她自己看得见的记录**。
 */

export class BackupJobError extends Error {
  override readonly name = "BackupJobError";
}

export interface BackupJobOptions {
  homeDir: string;
  /**
   * 目标。可以是文件（`...tar.gz`）也可以是目录。
   * 传目录时会**写进设置**——下次不传参数也能用。
   */
  to?: string;
  keep?: number;
  now?: Date;
  timezone?: string;
}

export interface BackupJobReport {
  file: string;
  files: number;
  bytes: number;
  events: number;
  head: string | null;
  verified: boolean;
  problems: string[];
  pruned: string[];
  ledgerPath: string;
  kept: number;
}

const ARCHIVE_NAME = /^daughter-\d{8}-\d{6}\.tar\.gz$/;

export function backupFileName(now: Date, timezone: string): string {
  const stamp = isoZoned(now, timezone).slice(0, 19).replace(/[-:]/g, "");
  const [day, time] = stamp.split("T");
  return `daughter-${day ?? "00000000"}-${time ?? "000000"}.tar.gz`;
}

export async function runBackup(
  fs: FileSystemPort,
  options: BackupJobOptions,
): Promise<BackupJobReport> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();
  const settings = await readBackupSettings(fs, options.homeDir);

  const resolved = resolveTarget(options.to, settings.dir, now, timezone);

  // 传的是目录 → 记进设置，下次不用再指
  if (options.to !== undefined && !options.to.toLowerCase().endsWith(".tar.gz")) {
    await writeBackupSettings(fs, options.homeDir, { ...settings, dir: resolved.dir });
  }

  const packed = await backupHome(fs, {
    dir: options.homeDir,
    to: resolved.file,
    now,
    timezone,
  });

  let verified = false;
  let problems: string[] = [];

  if (settings.auto_verify) {
    const report = await verifyBackup(fs, resolved.file);
    verified = report.ok;
    problems = report.problems;
  }

  const ledgerPath = homePath(options.homeDir, HOME_PATHS.backupLedger);
  await fs.mkdirp(resolved.dir);
  const ledgerLine = JSON.stringify({
    ts: packed.createdAt,
    file: resolved.file,
    files: packed.files,
    bytes: packed.bytes,
    events: packed.events,
    head: packed.head,
    verified,
    problems,
  });
  await fs.appendFile(ledgerPath, `${ledgerLine}\n`);

  const pruned = await pruneOld(fs, resolved.dir, options.keep ?? settings.keep);

  return {
    file: resolved.file,
    files: packed.files,
    bytes: packed.bytes,
    events: packed.events,
    head: packed.head,
    verified,
    problems,
    pruned,
    ledgerPath,
    kept: (options.keep ?? settings.keep) - pruned.length,
  };
}

function resolveTarget(
  to: string | undefined,
  configuredDir: string,
  now: Date,
  timezone: string,
): { file: string; dir: string } {
  if (to !== undefined) {
    if (to.toLowerCase().endsWith(".tar.gz")) {
      return { file: to, dir: dirname(to) };
    }
    const dir = stripTrailingSlashes(to);
    return { file: `${dir}/${backupFileName(now, timezone)}`, dir };
  }

  if (configuredDir.trim() !== "") {
    const dir = stripTrailingSlashes(configuredDir);
    return { file: `${dir}/${backupFileName(now, timezone)}`, dir };
  }

  throw new BackupSettingsError(
    "还没定备份目录。\n" +
      "  第一次请指定：daughter backup --to \"D:/daughter-backups\"\n" +
      "  之后就不用再指了（会记进 backup.json）。\n" +
      "  为什么留空：不希望默认把她的备份写进 C 盘。",
  );
}

async function pruneOld(
  fs: FileSystemPort,
  dir: string,
  keep: number,
): Promise<string[]> {
  if (keep <= 0) return [];

  let entries;
  try {
    entries = await fs.list(dir);
  } catch {
    return [];
  }

  const archives = entries
    .filter((entry) => entry.kind === "file" && ARCHIVE_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();

  const doomed = archives.slice(keep);
  for (const name of doomed) {
    await fs.remove(`${dir}/${name}`);
  }

  return doomed;
}

function dirname(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "." : normalized.slice(0, index);
}

function stripTrailingSlashes(path: string): string {
  return path.replace(/[\\/]+$/, "");
}
