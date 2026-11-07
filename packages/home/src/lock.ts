import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 单写者锁。
 *
 * 一个家里只能有一个她在跑。两个写入者会让事件账本撞 id——
 * 这不是理论风险，我们已经踩过一次（启动时"睁眼"和"自检"同时写）。
 *
 * 判据不是"进程还在不在"，是**心跳**：
 * 锁里记着最后一次心跳的时间，超过 `staleAfterMs` 没更新就当作死了。
 * 这样断电、强杀都能被下一次启动接管，不需要人工删文件。
 */

export interface LockInfo {
  pid: number;
  instanceId: string;
  /** ISO 时间：拿到锁的时候。 */
  since: string;
  /** ISO 时间：最后一次心跳。 */
  heartbeat: string;
}

export const LOCK_STALE_MS = 10 * 60_000;

/** 这个 pid 还活着吗。进程没了，锁就该让出来。 */
function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export class LockError extends Error {
  override readonly name = "LockError";
}

export async function readLock(
  fs: FileSystemPort,
  homeDir: string,
): Promise<LockInfo | null> {
  const path = homePath(homeDir, HOME_PATHS.lock);
  if (!(await fs.exists(path))) return null;

  try {
    const parsed = JSON.parse(await fs.readFile(path)) as Partial<LockInfo>;
    if (typeof parsed.instanceId !== "string" || typeof parsed.pid !== "number") return null;
    return {
      pid: parsed.pid,
      instanceId: parsed.instanceId,
      since: typeof parsed.since === "string" ? parsed.since : "",
      heartbeat: typeof parsed.heartbeat === "string" ? parsed.heartbeat : "",
    };
  } catch {
    return null;
  }
}

export interface AcquireInput {
  pid: number;
  instanceId: string;
  now?: Date;
}

export interface AcquireResult {
  acquired: boolean;
  /** 抢不到的时候，锁在谁手上。 */
  heldBy: LockInfo | null;
  /** 抢不到的原因。 */
  reason: "free" | "taken" | "took-over-stale" | "took-over-same-process";
}

export async function acquireLock(
  fs: FileSystemPort,
  homeDir: string,
  input: AcquireInput,
): Promise<AcquireResult> {
  const now = input.now ?? new Date();
  const existing = await readLock(fs, homeDir);

  // 同一个进程里的重载（HMR）：进程只有一个，谁拿着都无所谓，直接接管。
  // 不加这条，每次热重载都会因为旧实例还没来得及让锁而起不来。
  if (
    existing !== null &&
    existing.pid === input.pid &&
    existing.instanceId !== input.instanceId
  ) {
    await write(fs, homeDir, input, now);
    return { acquired: true, heldBy: null, reason: "took-over-same-process" };
  }

  if (existing !== null && existing.instanceId !== input.instanceId) {
    const beat = Date.parse(existing.heartbeat);
    const age = Number.isFinite(beat) ? now.getTime() - beat : Number.POSITIVE_INFINITY;

    // 持有者的进程已经不在了：锁是死的，可以直接接管。
    // 但要给它 30 秒的"刚写上"窗口——两个进程同时起的时候，先写的那个还没被看到。
    const holderDead =
      age >= 30_000 && (existing.pid === undefined || !pidAlive(existing.pid));
    if (age < LOCK_STALE_MS && !holderDead) {
      return { acquired: false, heldBy: existing, reason: "taken" };
    }

    // 心跳停太久：接管。断电、强杀都走这条路。
    await write(fs, homeDir, input, now);
    return { acquired: true, heldBy: null, reason: "took-over-stale" };
  }

  await write(fs, homeDir, input, now);
  return { acquired: true, heldBy: null, reason: existing === null ? "free" : "took-over-stale" };
}

/** 心跳：每次心跳刷新一下，别的进程就知道她还活着。 */
export async function refreshLock(
  fs: FileSystemPort,
  homeDir: string,
  input: AcquireInput,
): Promise<void> {
  const existing = await readLock(fs, homeDir);
  if (existing !== null && existing.instanceId !== input.instanceId) return;
  await write(fs, homeDir, input, input.now ?? new Date());
}

/** 正常退出：把锁让出来。 */
export async function releaseLock(
  fs: FileSystemPort,
  homeDir: string,
  instanceId: string,
): Promise<void> {
  const existing = await readLock(fs, homeDir);
  if (existing === null || existing.instanceId !== instanceId) return;
  await fs.remove(homePath(homeDir, HOME_PATHS.lock)).catch(() => undefined);
}

async function write(
  fs: FileSystemPort,
  homeDir: string,
  input: AcquireInput,
  now: Date,
): Promise<void> {
  const existing = await readLock(fs, homeDir);
  const info: LockInfo = {
    pid: input.pid,
    instanceId: input.instanceId,
    since:
      existing !== null && existing.instanceId === input.instanceId && existing.since !== ""
        ? existing.since
        : now.toISOString(),
    heartbeat: now.toISOString(),
  };

  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.lock),
    `${JSON.stringify(info, null, 2)}\n`,
  );
}
