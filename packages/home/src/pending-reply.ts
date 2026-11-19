/**
 * 她说了话，在等回音。
 *
 * 关键：**她开口本身不降压**——降压的是别人回了她。
 *
 * 每一轮等待是一条记录：
 *   挂起  她发出第一条；同一轮里再发几条，不重置起点
 *   更新  同一个人、同一线程、间隔在窗口内的后续消息：lastAt 往后挪，count+1
 *   结算  有人回了 → 清掉所有等待；多条等待的正面效果递减
 *   超时  **从 firstAt 算**，一直没人回 → ignored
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
  /** 等的是哪个人（实体 id）；清除时按人隔离。 */
  person: string;
  /** 最近一条说了什么（留个证据）。 */
  said: string;
}

/** 兼容旧格式：以前只有 at，后来只有一条等待。 */
type StoredPending = Partial<PendingReply> & { at?: number };

const FILE = "pending-reply.json";

/** 从第一次开口算，等超过这么久还没回音，就当没被回。 */
export const REPLY_TIMEOUT_MS = 2 * 3_600_000;

/** 两条消息间隔超过这么久，算新的一轮等待。 */
export const PENDING_WINDOW_MS = 10 * 60_000;

interface PendingStore {
  v: 2;
  waits: PendingReply[];
}

const normalize = (raw: StoredPending): PendingReply | null => {
  const firstAt = typeof raw.firstAt === "number" ? raw.firstAt : raw.at;
  if (typeof firstAt !== "number" || !Number.isFinite(firstAt)) return null;
  const lastAt = typeof raw.lastAt === "number" && raw.lastAt >= firstAt ? raw.lastAt : firstAt;
  return {
    firstAt,
    lastAt,
    count: typeof raw.count === "number" && raw.count > 0 ? raw.count : 1,
    thread: typeof raw.thread === "string" ? raw.thread : "",
    person:
      typeof raw.person === "string" && raw.person !== ""
        ? raw.person
        : typeof raw.thread === "string"
          ? raw.thread
          : "",
    said: typeof raw.said === "string" ? raw.said : "",
  };
};

const pathOf = (homeDir: string): string => homePath(homeDir, FILE);

export async function readPendingWaits(
  fs: FileSystemPort,
  homeDir: string,
): Promise<PendingReply[]> {
  const path = pathOf(homeDir);
  if (!(await fs.exists(path))) return [];
  try {
    const raw = JSON.parse(await fs.readFile(path)) as
      | (PendingStore & { v?: number })
      | StoredPending;
    if (raw !== null && typeof raw === "object" && Array.isArray((raw as PendingStore).waits)) {
      return (raw as PendingStore).waits
        .map((item) => normalize(item))
        .filter((item): item is PendingReply => item !== null);
    }
    const single = normalize(raw as StoredPending);
    return single === null ? [] : [single];
  } catch {
    return [];
  }
}

const writeWaits = async (
  fs: FileSystemPort,
  homeDir: string,
  waits: readonly PendingReply[],
): Promise<void> => {
  if (waits.length === 0) {
    await clearPending(fs, homeDir);
    return;
  }
  const store: PendingStore = { v: 2, waits: [...waits].slice(-20) };
  await fs.writeFile(pathOf(homeDir), `${JSON.stringify(store, null, 2)}\n`);
};

/** 兼容旧调用：返回第一条等待。 */
export async function readPending(
  fs: FileSystemPort,
  homeDir: string,
): Promise<PendingReply | null> {
  const waits = await readPendingWaits(fs, homeDir);
  return waits[0] ?? null;
}

/** 兼容旧调用：只写一条等待。 */
export async function writePending(
  fs: FileSystemPort,
  homeDir: string,
  pending: PendingReply,
): Promise<void> {
  await writeWaits(fs, homeDir, [pending]);
}

/** 她发出一条私聊：同一轮里连续发，保留第一次的时间。 */
export async function notePendingSend(
  fs: FileSystemPort,
  homeDir: string,
  input: { thread: string; said: string; person?: string; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  const waits = await readPendingWaits(fs, homeDir);
  const person = input.person?.trim() || input.thread;
  const index = waits.findIndex(
    (wait) =>
      (wait.person === person || (wait.person === "" && wait.thread === input.thread)) &&
      now - wait.lastAt <= PENDING_WINDOW_MS,
  );
  if (index >= 0) {
    const existing = waits[index]!;
    waits[index] = {
      ...existing,
      lastAt: now,
      count: existing.count + 1,
      person: existing.person === "" ? person : existing.person,
      said: input.said,
    };
  } else {
    waits.push({
      firstAt: now,
      lastAt: now,
      count: 1,
      thread: input.thread,
      person,
      said: input.said,
    });
  }
  await writeWaits(fs, homeDir, waits);
}

/** 这个人回了：只清掉这个人的等待，按人实体隔离。 */
export async function settlePendingReply(
  fs: FileSystemPort,
  homeDir: string,
  person: string,
): Promise<PendingReply[]> {
  const waits = await readPendingWaits(fs, homeDir);
  const target = person.trim();
  const settled = waits.filter(
    (wait) => target !== "" && (wait.person === target || wait.thread === target),
  );
  if (settled.length === 0) return [];
  const alive = waits.filter((wait) => !settled.includes(wait));
  await writeWaits(fs, homeDir, alive);
  return settled;
}

/** 她判断这个话题说完了：清掉这个人的等待，不结算。 */
export async function clearPendingForPerson(
  fs: FileSystemPort,
  homeDir: string,
  person: string,
): Promise<number> {
  const target = person.trim();
  if (target === "") return 0;
  const waits = await readPendingWaits(fs, homeDir);
  const alive = waits.filter((wait) => wait.person !== target && wait.thread !== target);
  const removed = waits.length - alive.length;
  if (removed > 0) await writeWaits(fs, homeDir, alive);
  return removed;
}

/** 心跳用：取走已经超时的等待，剩下的留着。 */
export async function takeExpiredPending(
  fs: FileSystemPort,
  homeDir: string,
  now: number,
): Promise<PendingReply[]> {
  const waits = await readPendingWaits(fs, homeDir);
  const expired = waits.filter((wait) => isExpired(wait, now));
  if (expired.length === 0) return [];
  const alive = waits.filter((wait) => !isExpired(wait, now));
  await writeWaits(fs, homeDir, alive);
  return expired;
}

export async function clearPending(fs: FileSystemPort, homeDir: string): Promise<void> {
  const path = pathOf(homeDir);
  if (await fs.exists(path)) await fs.remove(path);
}

/** 是否已经等到超时。从她第一次开口算。 */
export function isExpired(pending: PendingReply, now: number): boolean {
  return now - pending.firstAt >= REPLY_TIMEOUT_MS;
}
