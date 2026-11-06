import { formatEventId, isoZoned, zonedParts } from "@daughter/contracts";
import type { EventLog } from "@daughter/state";

/**
 * 同一秒里写两条事件会撞 id。
 *
 * 这不是理论问题：启动时"睁眼"和"自检"会同时跑，两边都数到 0 条，
 * 都算出 `-0000`，第二条就被 EventLog 拒掉（"事件 id 重复"）。
 *
 * 解法不是加锁，是**乐观重试**：撞了就重新数一遍再写。
 * 事件日志本来就只有很小的一瞬间会争用，重试比锁简单得多。
 */

export interface AppendContext {
  now: Date;
  timezone: string;
}

export async function appendEventSafe<T>(
  log: EventLog,
  context: AppendContext,
  build: (id: string, ts: string) => T,
  attempts = 5,
): Promise<string> {
  const parts = zonedParts(context.now, context.timezone);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const ids = new Set((await log.readAll()).map((event) => event.id));

    let seq = 0;
    while (ids.has(formatEventId(parts, seq))) seq += 1;

    const id = formatEventId(parts, seq);
    const ts = isoZoned(context.now, context.timezone);

    try {
      await log.append(build(id, ts) as Parameters<EventLog["append"]>[0]);
      return id;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 只重试"撞 id / 顺序"这两种，别的错（磁盘坏了）不该重试
      if (!/重复|递增/.test(message) || attempt === attempts - 1) throw error;
    }
  }

  throw new Error("事件 id 连续冲突，写不进去");
}
