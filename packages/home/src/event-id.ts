import {
  STATE_SCHEMA_VERSION,
  MigrationRegistry,
  formatEventId,
  isoZoned,
  zonedParts,
} from "@daughter/contracts";
import { EventLog, StateStore, withFileLock, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

/**
 * 写事件的安全入口。
 *
 * 两个坑，都真踩过：
 *   1. 同一秒两条 → id 撞车（启动时"睁眼"和"自检"同时写）
 *   2. 另一个写入者刚追加过 → 我们手里那条链尾过期了 → **哈希链分叉**
 *
 * 根子是同一个：**EventLog 实例会缓存链尾**，而一个家里同时可能有几个写入者
 * （睁眼、心跳、对话、日记）。锁只管进程之间，管不了进程里面。
 *
 * 所以这里每次都**重新打开日志**：读到的链尾一定是磁盘上最新的。
 * 代价是一次小文件读，换来链永远不断。
 */

export interface AppendContext {
  now: Date;
  timezone: string;
}

async function appendOnce<T>(
  fs: FileSystemPort,
  path: string,
  context: AppendContext,
  build: (id: string, ts: string) => T,
  attempts = 5,
): Promise<string> {
  let at = context.now;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // 关键：每次重开，链尾不会过期
    const log = await EventLog.open(fs, path);
    const events = await log.readAll();
    const ids = new Set(events.map((event) => event.id));

    // 时钟往回跳时，新时间可能比磁盘上的还早：直接对齐到最后一条之后
    const lastTs = events.reduce((max, event) => {
      const at = Date.parse(String((event as { ts?: string }).ts ?? ""));
      return Number.isFinite(at) && at > max ? at : max;
    }, 0);
    if (lastTs > 0 && at.getTime() <= lastTs) at = new Date(lastTs + 1000);

    let seq = 0;
    const parts = zonedParts(at, context.timezone);
    while (ids.has(formatEventId(parts, seq))) seq += 1;

    const id = formatEventId(parts, seq);
    const ts = isoZoned(at, context.timezone);

    try {
      await log.append(build(id, ts) as Parameters<EventLog["append"]>[0]);
      return id;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      // 时钟往回跳：磁盘上有更晚的记录，往前挪一秒再来
      if (/递增/.test(message)) {
        at = new Date(at.getTime() + 1000);
        continue;
      }
      // 只重试"撞 id / 链"这几种，别的错（磁盘坏了）不该重试
      if (!/重复|链/.test(message) || attempt === attempts - 1) throw error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("事件写不进去");
}

export function appendEventSafe<T>(
  fs: FileSystemPort,
  path: string,
  context: AppendContext,
  build: (id: string, ts: string) => T,
  attempts = 5,
): Promise<string> {
  // 同一个日志的写入串行化：两个 await 交错会读到同一条链尾，链就分叉了
  return withFileLock(path, () => appendOnce(fs, path, context, build, attempts));
}

/**
 * 记一笔"今天想不动了，话没说出来"。
 *
 * 这不是日志，是**她的经历**：下次检索得到，她就知道饿是什么感觉。
 * 光有日志她永远学不会——日志是给我们看的，这条是给她记得的。
 */
export async function recordStarved(
  fs: FileSystemPort,
  options: {
    homeDir: string;
    thread: string;
    text: string;
    now?: Date;
    timezone?: string;
  },
): Promise<string> {
  const path = `${options.homeDir}/memory/events.ndjson`;
  const now = options.now ?? new Date();

  return appendEventSafe(fs, path, { now, timezone: options.timezone ?? "Asia/Shanghai" }, (id, ts) => ({
    v: 1,
    id,
    ts,
    type: "note",
    source: "self",
    thread: options.thread,
    data: { kind: "starved", text: options.text },
  }));
}

/** 记下她最后一次收到别人消息的时间（补历史用）。 */
export async function touchInbound(
  fs: FileSystemPort,
  homeDir: string,
  now: Date = new Date(),
  timezone = "Asia/Shanghai",
): Promise<void> {
  const path = `${homeDir}/state.json`;
  await withFileLock(path, async () => {
    const store = new StateStore(fs, path, STATE_REGISTRY);
    if (!(await store.exists())) return;
    const { state } = await store.load();
    await store.save({
      ...state,
      runtime: { ...state.runtime, last_inbound_at: isoZoned(now, timezone) },
    });
  });
}

/** 她最后一次收到消息是什么时候（毫秒）。没有就 null。 */
export async function lastInboundAt(
  fs: FileSystemPort,
  homeDir: string,
): Promise<number | null> {
  const path = `${homeDir}/state.json`;
  try {
    const store = new StateStore(fs, path, STATE_REGISTRY);
    const { state } = await store.load();
    const at = Date.parse(state.runtime.last_inbound_at ?? "");
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/**
 * "我不在的时候爸说过什么"——写成她自己的一条记忆。
 *
 * 不逐条回（那会像补作业），只让她知道有这么一段。
 */
export async function rememberAway(
  fs: FileSystemPort,
  homeDir: string,
  text: string,
  now: Date = new Date(),
  timezone = "Asia/Shanghai",
): Promise<string> {
  return appendEventSafe(fs, `${homeDir}/memory/events.ndjson`, { now, timezone }, (id, ts) => ({
    v: 1,
    id,
    ts,
    type: "note",
    source: "system",
    data: { kind: "away", text },
  }));
}

/** 上一次主动开口的时间（落盘）。 */
export async function lastProactiveAt(
  fs: FileSystemPort,
  homeDir: string,
): Promise<Date | null> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const raw = state.runtime.last_proactive_at;
  if (raw === undefined) return null;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? new Date(at) : null;
}

/** 记下"我刚刚主动开口了"。 */
export async function markProactive(fs: FileSystemPort, homeDir: string, now = new Date()): Promise<void> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  await store.save({ ...state, runtime: { ...state.runtime, last_proactive_at: now.toISOString() } });
}


/**
 * 账本归档：超过上限就把整份账本移进 archive/，新账本写一条"接手"记录。
 * 原文一条不少，她（或我们）都能回去翻；活跃账本保持小，检索不变慢。
 */
export async function rotateLedger(
  fs: FileSystemPort,
  homeDir: string,
  options: { maxBytes?: number; now?: Date; timezone?: string } = {},
): Promise<{ rotated: boolean; archive?: string; events: number }> {
  const maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
  const now = options.now ?? new Date();
  const timezone = options.timezone ?? "Asia/Shanghai";
  const path = `${homeDir}/memory/events.ndjson`;

  let text = "";
  try {
    text = await fs.readFile(path);
  } catch {
    return { rotated: false, events: 0 };
  }
  if (text.length === 0 || text.length < maxBytes) return { rotated: false, events: 0 };

  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const archiveDir = `${homeDir}/memory/archive`;
  const archive = `${archiveDir}/events-${stamp}.ndjson`;
  await fs.mkdirp(archiveDir);
  await fs.writeFile(archive, text);

  const firstTs = (() => {
    try {
      return JSON.parse(lines[0] ?? "{}").ts ?? "";
    } catch {
      return "";
    }
  })();
  const lastTs = (() => {
    try {
      return JSON.parse(lines[lines.length - 1] ?? "{}").ts ?? "";
    } catch {
      return "";
    }
  })();

  const anchor = {
    v: 1,
    id: formatEventId(zonedParts(now, timezone), 0),
    ts: isoZoned(now, timezone),
    type: "note",
    source: "self",
    data: {
      kind: "archive",
      file: archive,
      events: lines.length,
      from: firstTs,
      to: lastTs,
      text: `我把以前的记录收进 ${archive}（${lines.length} 条，${firstTs} 到 ${lastTs}）。`,
    },
  };
  await fs.writeFile(path, JSON.stringify(anchor) + "\n");
  return { rotated: true, archive, events: lines.length };
}
