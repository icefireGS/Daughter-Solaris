import { MigrationRegistry, STATE_SCHEMA_VERSION } from "@daughter/contracts";
import { EventLog, StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";
import { readLock, LOCK_STALE_MS } from "./lock.js";

/**
 * 一次说清她好不好。
 *
 * 之前每次出问题都要一句我一句地查——NapCat 死了还是账本坏了还是锁被占了，
 * 外观都一样："她不回我"。
 *
 * 这条命令把"不回我"拆成几个能看懂的原因。
 */

export type CheckLevel = "ok" | "warn" | "bad";

export interface CheckItem {
  level: CheckLevel;
  label: string;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  items: CheckItem[];
}

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export interface DoctorOptions {
  homeDir: string;
  now?: Date;
}

export async function doctor(
  fs: FileSystemPort,
  options: DoctorOptions,
): Promise<DoctorReport> {
  const now = options.now ?? new Date();
  const items: CheckItem[] = [];

  // 1. 家还在不在
  if (!(await fs.exists(options.homeDir))) {
    return {
      ok: false,
      items: [{ level: "bad", label: "家", detail: `${options.homeDir} 不存在` }],
    };
  }
  items.push({ level: "ok", label: "家", detail: options.homeDir });

  // 2. 状态读得出来吗
  const store = new StateStore(fs, homePath(options.homeDir, HOME_PATHS.state), STATE_REGISTRY);
  if (!(await store.exists())) {
    items.push({ level: "bad", label: "状态", detail: "state.json 不存在" });
  } else {
    try {
      const { state } = await store.load();
      const needs = state.needs.length;
      items.push({
        level: "ok",
        label: "状态",
        detail: `${state.age.years} 岁 · ${state.age.stage} · 手头在做「${state.doing.current}」 · ${needs} 件想要`,
      });
    } catch (error) {
      items.push({
        level: "bad",
        label: "状态",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // 3. 账本链完好
  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events), {
    repair: false,
  });
  const problems = await log.verify();
  if (problems.length === 0) {
    items.push({
      level: "ok",
      label: "账本",
      detail: `${log.snapshot.count} 条事件，哈希链完好`,
    });
  } else {
    items.push({
      level: "bad",
      label: "账本",
      detail: `${problems.length} 处问题，最早在 #${problems[0]?.index}（${problems[0]?.kind}）`,
    });
  }

  // 4. 锁：现在谁在跑
  const lock = await readLock(fs, options.homeDir);
  if (lock === null) {
    items.push({ level: "warn", label: "锁", detail: "没有进程持有——她这会儿没在跑" });
  } else {
    const beat = Date.parse(lock.heartbeat);
    const ageMinutes = Number.isFinite(beat) ? Math.round((now.getTime() - beat) / 60_000) : null;
    const stale = ageMinutes === null || ageMinutes * 60_000 > LOCK_STALE_MS;
    items.push({
      level: stale ? "warn" : "ok",
      label: "锁",
      detail: `pid ${lock.pid}${ageMinutes === null ? "" : `，心跳 ${ageMinutes} 分钟前`}${stale ? "（已经算死了）" : ""}`,
    });
  }

  // 5. 错误日志
  const errors =
    (await countLines(fs, `${options.homeDir}/log/life-errors.ndjson`)) +
    (await countLines(fs, `${options.homeDir}/log/wake-errors.ndjson`)) +
    (await countLines(fs, `${options.homeDir}/log/qq-errors.ndjson`));
  items.push({
    level: errors === 0 ? "ok" : "warn",
    label: "错误",
    detail: errors === 0 ? "没有" : `${errors} 条，看 log/*-errors.ndjson`,
  });

  // 6. 她长了什么
  const principles = await countBullets(fs, homePath(options.homeDir, HOME_PATHS.principles));
  const diary = await countFiles(fs, `${options.homeDir}/diary`);
  items.push({
    level: "ok",
    label: "成长",
    detail: `${principles} 条原则 · ${diary} 篇日记`,
  });

  // 7. 备份：按 backup.json 里配的目录数，不猜路径
  const backupDir = await readBackupDir(fs, options.homeDir);
  const backups = backupDir === null ? 0 : await countFiles(fs, backupDir);
  items.push({
    level: backups === 0 ? "warn" : "ok",
    label: "备份",
    detail:
      backups === 0
        ? `一份都没有（配置的目录：${backupDir ?? "未配置"}）`
        : `${backups} 份，在 ${backupDir}（离机备份要你自己拷）`,
  });

  return { ok: items.every((item) => item.level !== "bad"), items };
}

/** 备份目录从 backup.json 读——她可能把家搬过盘。 */
async function readBackupDir(
  fs: FileSystemPort,
  homeDir: string,
): Promise<string | null> {
  const path = homePath(homeDir, HOME_PATHS.backupSettings);
  if (!(await fs.exists(path))) return null;
  try {
    const parsed = JSON.parse(await fs.readFile(path)) as { dir?: unknown };
    return typeof parsed.dir === "string" && parsed.dir !== "" ? parsed.dir : null;
  } catch {
    return null;
  }
}

async function countLines(fs: FileSystemPort, path: string): Promise<number> {
  if (!(await fs.exists(path))) return 0;
  return (await fs.readFile(path)).split("\n").filter((line) => line.trim() !== "").length;
}

async function countBullets(fs: FileSystemPort, path: string): Promise<number> {
  if (!(await fs.exists(path))) return 0;
  return (await fs.readFile(path)).split("\n").filter((line) => line.startsWith("- ")).length;
}

async function countFiles(fs: FileSystemPort, dir: string): Promise<number> {
  if (!(await fs.exists(dir))) return 0;
  try {
    return (await fs.list(dir)).length;
  } catch {
    return 0;
  }
}
