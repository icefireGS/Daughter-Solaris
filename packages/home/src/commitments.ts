/**
 * 未了结的事（交差）。
 *
 * 她做完一件事，如果还没跟他说，这件事就在心里挂着。
 * 心理学上叫蔡格尼克效应：未完成的事会一直占着注意力。
 *
 * 来源：
 *   · 他交代的事（对话里让她做）—— 暂时只接动手任务
 *   · 她自己答应的（"我明天给你看"）—— 以后再加
 *
 * 消掉：
 *   · 她说了（<交差>…</交差> 或话里带上）
 *   · 他问了并得到答案
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export interface Commitment {
  id: string;
  /** 她在做什么。 */
  what: string;
  /** 谁交代的。 */
  from: string;
  /** 做完的时间（没做完就没有）。 */
  doneAt?: string;
  /** 建的时间。 */
  at: string;
  /** 上次提醒她是什么时候。 */
  nudgedAt?: string;
}

const FILE = "commitments.json";

export async function readCommitments(
  fs: FileSystemPort,
  homeDir: string,
): Promise<Commitment[]> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return [];
  try {
    return JSON.parse(await fs.readFile(path)) as Commitment[];
  } catch {
    return [];
  }
}

async function writeCommitments(
  fs: FileSystemPort,
  homeDir: string,
  list: Commitment[],
): Promise<void> {
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(list, null, 2)}\n`);
}

/** 记一件"要去办的事"（还没做完）。 */
export async function addCommitment(
  fs: FileSystemPort,
  homeDir: string,
  what: string,
  from: string,
  now: Date,
): Promise<Commitment> {
  const list = await readCommitments(fs, homeDir);
  const existing = list.find((item) => item.what === what && item.doneAt === undefined);
  if (existing !== undefined) return existing;

  const entry: Commitment = {
    id: `c:${now.getTime().toString(36)}`,
    what: what.slice(0, 60),
    from,
    at: now.toISOString(),
  };

  await writeCommitments(fs, homeDir, [...list, entry].slice(-20));
  return entry;
}

/** 做完了：标上完成时间，但还没交差。 */
export async function markDone(
  fs: FileSystemPort,
  homeDir: string,
  what: string,
  now: Date,
): Promise<void> {
  const list = await readCommitments(fs, homeDir);
  const next = list.map((item) =>
    item.what === what && item.doneAt === undefined ? { ...item, doneAt: now.toISOString() } : item,
  );
  await writeCommitments(fs, homeDir, next);
}

/** 提醒过了：记一笔，避免反复念。 */
export async function markNudged(
  fs: FileSystemPort,
  homeDir: string,
  id: string,
  now: Date,
): Promise<void> {
  const list = await readCommitments(fs, homeDir);
  const next = list.map((item) => (item.id === id ? { ...item, nudgedAt: now.toISOString() } : item));
  await writeCommitments(fs, homeDir, next);
}

/** 交差了：从列表里拿掉。 */
export async function markReported(
  fs: FileSystemPort,
  homeDir: string,
  what: string,
): Promise<boolean> {
  const list = await readCommitments(fs, homeDir);
  const next = list.filter((item) => !(item.what === what || item.what.includes(what) || what.includes(item.what)));
  if (next.length === list.length) return false;
  await writeCommitments(fs, homeDir, next);
  return true;
}

/** 还没交差的（做完了但没说的）。 */
export function unreported(list: readonly Commitment[]): Commitment[] {
  return list.filter((item) => item.doneAt !== undefined);
}

/** 还没做完的（他交代了但没动）。 */
export function pending(list: readonly Commitment[]): Commitment[] {
  return list.filter((item) => item.doneAt === undefined);
}
