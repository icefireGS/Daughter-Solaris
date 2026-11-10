/**
 * 她说了话，在等回音。
 *
 * 关键：**她开口本身不降压**——降压的是别人回了她。
 * 所以她主动找人之后，要挂一条"等回音"：
 *
 *   挂起  她发出去一条（主动开口）
 *   消掉  对方回了 → talked（真正的被回应）
 *   超时  一直没人回 → ignored（焦虑、孤独往上走）
 *
 * 这就是"期待"落成状态。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export interface PendingReply {
  /** 挂起时间（毫秒）。 */
  at: number;
  /** 等的那个线程。 */
  thread: string;
  /** 她说的话（留个证据）。 */
  said: string;
}

const FILE = "pending-reply.json";

/** 等超过这么久还没回音，就当没被回。 */
export const REPLY_TIMEOUT_MS = 2 * 3_600_000;

export async function readPending(
  fs: FileSystemPort,
  homeDir: string,
): Promise<PendingReply | null> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return null;
  try {
    return JSON.parse(await fs.readFile(path)) as PendingReply;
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

export async function clearPending(fs: FileSystemPort, homeDir: string): Promise<void> {
  const path = homePath(homeDir, FILE);
  if (await fs.exists(path)) await fs.remove(path);
}

/** 是否已经等到超时。 */
export function isExpired(pending: PendingReply, now: number): boolean {
  return now - pending.at >= REPLY_TIMEOUT_MS;
}
