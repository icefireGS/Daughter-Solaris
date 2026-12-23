import { win32 } from "node:path";

/**
 * 同一个文件的读-改-写，必须排队。
 *
 * 为什么会丢数据（真发生过）：两个调用各自 `load()` → 各自改一个字段 →
 * 各自 `save()`。后写的那个把它看到的旧快照整体写回去，
 * 先写的那次就**无声地消失了**。
 *
 * 事件日志那边踩过一模一样的坑（哈希链分叉）；状态文件这边是丢字段。
 * 进程级的锁管不了进程内部，所以这里按路径排队。
 */

const queues = new Map<string, Promise<unknown>>();

export function withFileLock<T>(key: string, job: () => Promise<T>): Promise<T> {
  // join() 与 homePath() 在 Windows 上会生成同一文件的不同路径表示。
  if (process.platform === "win32" || /^[a-z]:[\\/]/i.test(key)) {
    key = win32.normalize(key).toLowerCase();
  }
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
