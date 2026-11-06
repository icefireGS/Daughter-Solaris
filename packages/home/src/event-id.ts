import { formatEventId, isoZoned, zonedParts } from "@daughter/contracts";
import { EventLog, type FileSystemPort } from "@daughter/state";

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

/** 同一个日志在进程内的写入队列：**读链尾和追加必须是原子的**。 */
const queues = new Map<string, Promise<unknown>>();

function serialize<T>(key: string, job: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(job, job);
  queues.set(
    key,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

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
  const parts = zonedParts(context.now, context.timezone);
  let lastError: unknown = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // 关键：每次重开，链尾不会过期
    const log = await EventLog.open(fs, path);
    const ids = new Set((await log.readAll()).map((event) => event.id));

    let seq = 0;
    while (ids.has(formatEventId(parts, seq))) seq += 1;

    const id = formatEventId(parts, seq);
    const ts = isoZoned(context.now, context.timezone);

    try {
      await log.append(build(id, ts) as Parameters<EventLog["append"]>[0]);
      return id;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      // 只重试"撞 id / 顺序 / 链"这几种，别的错（磁盘坏了）不该重试
      if (!/重复|递增|链/.test(message) || attempt === attempts - 1) throw error;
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
  return serialize(path, () => appendOnce(fs, path, context, build, attempts));
}
