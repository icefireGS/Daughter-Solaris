import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  inspectState,
  type State,
} from "@daughter/contracts";
import { EventLog, StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

async function countLines(fs: FileSystemPort, path: string): Promise<number> {
  if (!(await fs.exists(path))) return 0;
  const content = await fs.readFile(path);
  return content.split("\n").filter((line) => line.trim() !== "").length;
}

export interface LastBackup {
  ts: string;
  file: string;
  verified: boolean;
}

export interface HomeStatus {
  dir: string;
  exists: boolean;
  hasCore: boolean;
  state: State | null;
  eventCount: number;
  lastEventId: string | null;
  lastBackup: LastBackup | null;
  /** 最后一次心跳。 */
  lastTick: string | null;
  /** 距上次有人跟她说话多久（毫秒）。没有记录时为 null。 */
  quietMs: number | null;
  /** 各类错误日志的条数。不是 0 就该看一眼。 */
  errors: { life: number; wake: number; denials: number };
  /** 需要人看一眼的问题（空数组 = 干净）。 */
  problems: string[];
}

/**
 * 只读地看一眼她的家。**不写任何东西。**
 * 这正是"可以观测、不可以调参"的边界：看得到状态，改不了她（A6）。
 */
export async function inspectHome(
  fs: FileSystemPort,
  dir: string,
): Promise<HomeStatus> {
  const corePath = homePath(dir, HOME_PATHS.core);
  const statePath = homePath(dir, HOME_PATHS.state);
  const eventsPath = homePath(dir, HOME_PATHS.events);

  const status: HomeStatus = {
    dir,
    exists: await fs.exists(corePath),
    hasCore: await fs.exists(corePath),
    state: null,
    eventCount: 0,
    lastEventId: null,
    lastBackup: null,
    lastTick: null,
    quietMs: null,
    errors: { life: 0, wake: 0, denials: 0 },
    problems: [],
  };

  if (await fs.exists(statePath)) {
    try {
      const store = new StateStore(fs, statePath, STATE_REGISTRY);
      const { state, migrated } = await store.load();
      status.state = state;
      if (migrated) status.problems.push(`${HOME_PATHS.state} 还是旧版本，下次启动会迁移`);
      const report = inspectState(state);
      status.problems.push(...report.problems);
    } catch (error) {
      status.problems.push((error as Error).message);
    }
  } else {
    status.problems.push("没有 state.json：她还没有出生");
  }

  if (await fs.exists(eventsPath)) {
    const log = await EventLog.open(fs, eventsPath, { repair: false });
    status.eventCount = log.snapshot.count;
    status.lastEventId = log.snapshot.lastId;

    const chainProblems = await log.verify();
    for (const problem of chainProblems) {
      status.problems.push(`事件链 #${problem.index} 有问题：${problem.kind}`);
    }
  } else {
    status.problems.push("没有 memory/events.ndjson：她没有任何历史");
  }

  // 心跳与安静时长
  const runtime = status.state?.runtime;
  if (runtime !== undefined) {
    status.lastTick = runtime.last_tick ?? null;
    const base = Date.parse(runtime.last_talk ?? runtime.last_wake ?? runtime.last_tick ?? "");
    status.quietMs = Number.isFinite(base) ? Date.now() - base : null;
    if (runtime.last_slept !== null) {
      status.problems.push("last_slept 还没清掉：上次的退出记录没被下次启动消费");
    }
  }

  // 错误日志：不是 0 就该看一眼
  status.errors = {
    life: await countLines(fs, homePath(dir, "log/life-errors.ndjson")),
    wake: await countLines(fs, homePath(dir, "log/wake-errors.ndjson")),
    denials: await countLines(fs, homePath(dir, HOME_PATHS.toolDenials)),
  };

  // 上次备份是什么时候——这条她自己也能看到
  const ledgerPath = homePath(dir, HOME_PATHS.backupLedger);
  if (await fs.exists(ledgerPath)) {
    const lines = (await fs.readFile(ledgerPath))
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    const last = lines.at(-1);
    if (last !== undefined) {
      try {
        const parsed = JSON.parse(last) as { ts?: unknown; file?: unknown; verified?: unknown };
        if (typeof parsed.ts === "string" && typeof parsed.file === "string") {
          status.lastBackup = {
            ts: parsed.ts,
            file: parsed.file,
            verified: parsed.verified === true,
          };
        }
      } catch {
        status.problems.push(`${HOME_PATHS.backupLedger} 最后一行不是合法 JSON`);
      }
    }
  }

  return status;
}
