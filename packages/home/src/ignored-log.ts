/**
 * 被晾过的记录。
 *
 * ignored 已经结算过一次负面；之后对方再回，
 * 补偿要比正常“等到回音”弱得多，不能又按 answered 全额给。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

interface IgnoredRecord {
  /** 最近一次被晾的时间。 */
  at: number;
  /** 这段时间被晾了几次。 */
  count: number;
}

type Store = Record<string, IgnoredRecord>;

const FILE = "memory/ignored-recent.json";

const readStore = async (fs: FileSystemPort, homeDir: string): Promise<Store> => {
  try {
    const raw = JSON.parse(await fs.readFile(homePath(homeDir, FILE))) as Store;
    return typeof raw === "object" && raw !== null ? raw : {};
  } catch {
    return {};
  }
};

const writeStore = async (
  fs: FileSystemPort,
  homeDir: string,
  store: Store,
  now: number,
): Promise<void> => {
  const cutoff = now - 24 * 3_600_000;
  const trimmed = Object.fromEntries(
    Object.entries(store).filter(([, value]) => value.at >= cutoff),
  );
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(trimmed, null, 2)}\n`);
};

/** ignored 结算后记一笔，等他后来回。 */
export async function noteIgnored(
  fs: FileSystemPort,
  homeDir: string,
  person: string,
  now: number,
): Promise<void> {
  const key = person.trim();
  if (key === "") return;
  const store = await readStore(fs, homeDir);
  const existing = store[key];
  store[key] = {
    at: now,
    count: (existing?.count ?? 0) + 1,
  };
  await writeStore(fs, homeDir, store, now);
}

/** 取出这个人的被晾记录；只在窗口内有效。 */
export async function takeIgnored(
  fs: FileSystemPort,
  homeDir: string,
  person: string,
  now: number,
  windowMs = 6 * 3_600_000,
): Promise<IgnoredRecord | null> {
  const key = person.trim();
  if (key === "") return null;
  const store = await readStore(fs, homeDir);
  const record = store[key];
  if (record === undefined) return null;
  delete store[key];
  await writeStore(fs, homeDir, store, now);
  return now - record.at <= windowMs ? record : null;
}

/** 对方回了，这把之前被晾的记录清掉。 */
export async function clearIgnored(
  fs: FileSystemPort,
  homeDir: string,
  person: string,
): Promise<void> {
  const key = person.trim();
  if (key === "") return;
  const store = await readStore(fs, homeDir);
  if (store[key] === undefined) return;
  delete store[key];
  await writeStore(fs, homeDir, store, Date.now());
}
