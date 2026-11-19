/**
 * 她说了话，在等回音。
 *
 * 关键：**她开口本身不降压**——降压的是别人回了她。
 *
 *   挂起  她发出第一条；同一轮里再发几条，不重置起点
 *   更新  同一个人、同一线程的后续消息：lastAt 往后挪，count+1
 *   消掉  对方回了 → talked（真正的被回应）
 *   超时  **从 firstAt 算**，一直没人回 → ignored
 *
 * 这样她连发三条，等待也只算一次，从第一句开始计时。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export interface PendingReply {
  /** 这一轮她第一次开口的时间。等待从这时算。 */
  firstAt: number;
  /** 最近一次开口的时间。 */
  lastAt: number;
  /** 这一轮里她发了几条。 */
  count: number;
  /** 等的那个线程。 */
  thread: string;
  /** 最近一条说了什么（留个证据）。 */
  said: string;
}

/** 兼容旧格式：以前只有 at。 */
type StoredPending = Partial<PendingReply> & { at?: number };

const FILE = "pending-reply.json";

/** 从第一次开口算，等超过这么久还没回音，就当没被回。 */
export const REPLY_TIMEOUT_MS = 2 * 3_600_000;

/** 两条消息间隔超过这么久，算新的一轮等待。 */
export const PENDING_WINDOW_MS = 10 * 60_000;

export async function readPending(
  fs: FileSystemPort,
  homeDir: string,
): Promise<PendingReply | null> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return null;
  try {
    const raw = JSON.parse(await fs.readFile(path)) as StoredPending;
    const firstAt = typeof raw.firstAt === "number" ? raw.firstAt : raw.at;
    if (typeof firstAt !== "number" || !Number.isFinite(firstAt)) return null;
    const lastAt = typeof raw.lastAt === "number" && raw.lastAt >= firstAt ? raw.lastAt : firstAt;
    return {
      firstAt,
      lastAt,
      count: typeof raw.count === "number" && raw.count > 0 ? raw.count : 1,
      thread: typeof raw.thread === "string" ? raw.thread : "",
      said: typeof raw.said === "string" ? raw.said : "",
    };
  } catch {
    return null;
  }
}

export async function writePending(
  fs: FileSystemPort,
  homeDir: string,
  pending: PendingReply,
): Promise<void> {
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(pending, null, 2)}\n`);
}

/** 她发出一条私聊：同一轮里连续发，保留第一次的时间。 */
export async function notePendingSend(
  fs: FileSystemPort,
  homeDir: string,
  input: { thread: string; said: string; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  const existing = await readPending(fs, homeDir);
  if (
    existing !== null &&
    existing.thread === input.thread &&
    now - existing.lastAt <= PENDING_WINDOW_MS
  ) {
    await writePending(fs, homeDir, {
      ...existing,
      lastAt: now,
      count: existing.count + 1,
      said: input.said,
    });
    return;
  }
  await writePending(fs, homeDir, {
    firstAt: now,
    lastAt: now,
    count: 1,
    thread: input.thread,
    said: input.said,
  });
}

export async function clearPending(fs: FileSystemPort, homeDir: string): Promise<void> {
  const path = homePath(homeDir, FILE);
  if (await fs.exists(path)) await fs.remove(path);
}

/** 是否已经等到超时。从她第一次开口算。 */
export function isExpired(pending: PendingReply, now: number): boolean {
  return now - pending.firstAt >= REPLY_TIMEOUT_MS;
}
