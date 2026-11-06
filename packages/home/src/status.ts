import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  inspectState,
  type State,
} from "@daughter/contracts";
import { EventLog, StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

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
