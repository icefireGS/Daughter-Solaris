import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  isoZoned,
  sha256Bytes,
  verifyChain,
  type State,
} from "@daughter/contracts";
import {
  EventLog,
  StateStore,
  createTar,
  gunzipBytes,
  gzipBytes,
  readTar,
  type FileSystemPort,
  type TarEntry,
} from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 备份 / 校验 / 恢复。
 *
 * 格式：一个 `.tar.gz`，里面是
 *
 *   MANIFEST.json        清单：每个文件的 sha256、事件链头、state.derived_from
 *   home/...             她整个家
 *
 * 为什么是 tar.gz：二十年后没有我们这个程序，`tar -xzf` 照样能解开她。
 *
 * 恢复三关（缺一不可）：
 *   1. MANIFEST 里的 sha256 全部对得上
 *   2. changes.log 的哈希链完整
 *   3. state.derived_from 指向的事件在 events.ndjson 里真的存在
 */

export const BACKUP_FORMAT = "daughter-solaris-backup";
export const BACKUP_VERSION = 1;
export const MANIFEST_PATH = "MANIFEST.json";
export const HOME_PREFIX = "home/";

export class BackupError extends Error {
  override readonly name = "BackupError";
}

export interface ManifestFile {
  /** 相对家目录的路径。 */
  path: string;
  sha256: string;
  bytes: number;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  v: number;
  created_at: string;
  timezone: string;
  core_version: string | null;
  events: { count: number; head: string | null };
  state: { v: number; derived_from: string | null; age_years: number | null } | null;
  files: ManifestFile[];
  totals: { files: number; bytes: number };
}

export interface BackupReport {
  path: string;
  createdAt: string;
  files: number;
  bytes: number;
  events: number;
  head: string | null;
}

export interface VerifyReport {
  ok: boolean;
  problems: string[];
  manifest: BackupManifest | null;
  files: number;
  bytes: number;
}

export interface RestoreReport {
  dir: string;
  files: number;
  bytes: number;
  problems: string[];
}

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export async function backupHome(
  fs: FileSystemPort,
  options: { dir: string; to: string; now?: Date; timezone?: string },
): Promise<BackupReport> {
  const dir = options.dir;
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();
  const createdAt = isoZoned(now, timezone);

  const relatives = await listFiles(fs, dir);

  const files: ManifestFile[] = [];
  const tarEntries: TarEntry[] = [];
  let totalBytes = 0;

  for (const relative of relatives) {
    const bytes = await fs.readBytes(homePath(dir, relative));
    files.push({ path: relative, sha256: sha256Bytes(bytes), bytes: bytes.length });
    totalBytes += bytes.length;
    tarEntries.push({ path: `${HOME_PREFIX}${relative}`, data: bytes });
  }

  const eventsPath = homePath(dir, HOME_PATHS.events);
  let eventCount = 0;
  let head: string | null = null;
  if (await fs.exists(eventsPath)) {
    const log = await EventLog.open(fs, eventsPath);
    eventCount = log.snapshot.count;
    head = log.snapshot.tail;
  }

  const state = await readState(fs, dir);
  const coreVersion = await readCoreVersion(fs, dir);

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    v: BACKUP_VERSION,
    created_at: createdAt,
    timezone,
    core_version: coreVersion,
    events: { count: eventCount, head },
    state:
      state === null
        ? null
        : { v: state.v, derived_from: state.derived_from ?? null, age_years: state.age.years },
    files,
    totals: { files: files.length, bytes: totalBytes },
  };

  const manifestBytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  const archive = createTar(
    [{ path: MANIFEST_PATH, data: manifestBytes }, ...tarEntries],
    { mtime: Math.floor(now.getTime() / 1000) },
  );
  const compressed = gzipBytes(archive);

  await fs.mkdirp(dirname(options.to));
  await fs.writeBytes(options.to, compressed);

  return {
    path: options.to,
    createdAt,
    files: files.length,
    bytes: totalBytes,
    events: eventCount,
    head,
  };
}

export async function verifyBackup(
  fs: FileSystemPort,
  archivePath: string,
): Promise<VerifyReport> {
  const problems: string[] = [];

  if (!(await fs.exists(archivePath))) {
    return { ok: false, problems: [`备份包不存在：${archivePath}`], manifest: null, files: 0, bytes: 0 };
  }

  let entries: TarEntry[];
  try {
    entries = readTar(gunzipBytes(await fs.readBytes(archivePath)));
  } catch (error) {
    return {
      ok: false,
      problems: [`不是合法的 tar.gz：${(error as Error).message}`],
      manifest: null,
      files: 0,
      bytes: 0,
    };
  }

  const byPath = new Map(entries.map((entry) => [entry.path, entry.data]));
  const manifestBytes = byPath.get(MANIFEST_PATH);
  if (manifestBytes === undefined) {
    return { ok: false, problems: ["缺少 MANIFEST.json：这不是她的备份"], manifest: null, files: 0, bytes: 0 };
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as BackupManifest;
  } catch {
    return { ok: false, problems: ["MANIFEST.json 不是合法 JSON"], manifest: null, files: 0, bytes: 0 };
  }

  if (manifest.format !== BACKUP_FORMAT) {
    return {
      ok: false,
      problems: [`不是她的备份（format=${String(manifest.format)}）`],
      manifest: null,
      files: 0,
      bytes: 0,
    };
  }

  // 第一关：清单与档案必须逐一对得上（多一个、少一个、改一个都算坏）
  const archived = new Map<string, Uint8Array>();
  for (const [path, data] of byPath) {
    if (!path.startsWith(HOME_PREFIX)) continue;
    archived.set(path.slice(HOME_PREFIX.length), data);
  }

  const listed = new Set<string>();
  for (const file of manifest.files) {
    listed.add(file.path);
    const data = archived.get(file.path);
    if (data === undefined) {
      problems.push(`清单里有、包里没有：${file.path}`);
      continue;
    }
    if (data.length !== file.bytes) {
      problems.push(`大小不符：${file.path}（${data.length} != ${file.bytes}）`);
      continue;
    }
    const digest = sha256Bytes(data);
    if (digest !== file.sha256) problems.push(`内容被改过：${file.path}`);
  }
  for (const path of archived.keys()) {
    if (!listed.has(path)) problems.push(`包里有、清单没有：${path}`);
  }

  // 第二关：changes.log 的链
  const changes = archived.get(HOME_PATHS.changes);
  if (changes !== undefined && changes.length > 0) {
    const records = parseNdjson(changes, HOME_PATHS.changes, problems);
    for (const problem of verifyChain(records)) {
      problems.push(`changes.log 链 #${problem.index}：${problem.kind}`);
    }
  }

  // 第三关：事件链 + derived_from 必须指得着
  const eventIds = new Set<string>();
  const events = archived.get(HOME_PATHS.events);
  if (events !== undefined) {
    const records = parseNdjson(events, HOME_PATHS.events, problems);
    for (const problem of verifyChain(records)) {
      problems.push(`events.ndjson 链 #${problem.index}：${problem.kind}`);
    }
    for (const record of records) {
      const id = record["id"];
      if (typeof id === "string") eventIds.add(id);
    }
  }

  const stateBytes = archived.get(HOME_PATHS.state);
  if (stateBytes !== undefined) {
    try {
      const state = JSON.parse(new TextDecoder().decode(stateBytes)) as State;
      const derived = state.derived_from;
      if (typeof derived === "string" && !eventIds.has(derived)) {
        problems.push(`state.derived_from 指向的事件不存在：${derived}`);
      }
    } catch {
      problems.push("state.json 不是合法 JSON");
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    manifest,
    files: manifest.files.length,
    bytes: manifest.totals.bytes,
  };
}

export async function restoreBackup(
  fs: FileSystemPort,
  options: { from: string; to: string; force?: boolean },
): Promise<RestoreReport> {
  const report = await verifyBackup(fs, options.from);
  if (!report.ok) {
    throw new BackupError(
      `这个备份过不了校验，拒绝恢复：\n- ${report.problems.join("\n- ")}\n\n` +
        "状态和历史对不上时，模型不会报错，它会编一个解释告诉你她为什么变了。",
    );
  }

  const target = options.to.replace(/[\\/]+$/, "");
  const existing = (await fs.exists(target)) ? await fs.list(target) : [];
  if (existing.length > 0 && options.force !== true) {
    throw new BackupError(`目标目录不是空的：${target}（确认要覆盖请加 --force）`);
  }

  const entries = readTar(gunzipBytes(await fs.readBytes(options.from)));
  let files = 0;
  let bytes = 0;

  for (const entry of entries) {
    if (!entry.path.startsWith(HOME_PREFIX)) continue;
    const relative = entry.path.slice(HOME_PREFIX.length);
    const destination = homePath(target, relative);
    await fs.mkdirp(dirname(destination));
    await fs.writeBytes(destination, entry.data);
    files += 1;
    bytes += entry.data.length;
  }

  // 恢复完再就地验一次：链、derived_from、核
  const problems: string[] = [];
  const eventsPath = homePath(target, HOME_PATHS.events);
  if (!(await fs.exists(eventsPath))) {
    problems.push("恢复后没有 memory/events.ndjson");
  } else {
    const log = await EventLog.open(fs, eventsPath, { repair: false });
    for (const problem of await log.verify()) {
      problems.push(`恢复后事件链 #${problem.index}：${problem.kind}`);
    }
  }

  if (!(await fs.exists(homePath(target, HOME_PATHS.core)))) {
    problems.push("恢复后没有 core.md");
  }

  return { dir: target, files, bytes, problems };
}

// --- 内部 ---------------------------------------------------------------

/**
 * 不进备份的目录。
 *
 * `log/` 是排查用的流水（连接重试、错误、心跳），会一直长，
 * 而且**今天多跑几次就多几万字节**。它不该跟她的记忆一起被封存：
 * 备份的意义是"她经历过什么还在"，不是"日志一条不落"。
 */
const NOT_BACKED_UP = ["log", "memory/traces", "room/diary", "room/weekly", "room/notes", "standalone.json"];

async function listFiles(fs: FileSystemPort, root: string): Promise<string[]> {
  const out: string[] = [];

  const visit = async (relative: string): Promise<void> => {
    const dir = relative === "" ? root : homePath(root, relative);
    for (const entry of await fs.list(dir)) {
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (NOT_BACKED_UP.includes(child)) continue;
      // 修复脚本留下的副本（events.ndjson.broken-…）：它们本身就是全量，别再算一份
      if (/\.broken-\d+$/.test(entry.name)) continue;
      if (entry.kind === "directory") await visit(child);
      else out.push(child);
    }
  };

  await visit("");
  return out.sort();
}

async function readState(fs: FileSystemPort, dir: string): Promise<State | null> {
  const path = homePath(dir, HOME_PATHS.state);
  if (!(await fs.exists(path))) return null;
  try {
    const store = new StateStore(fs, path, STATE_REGISTRY);
    return (await store.load()).state;
  } catch {
    return null;
  }
}

async function readCoreVersion(fs: FileSystemPort, dir: string): Promise<string | null> {
  const path = homePath(dir, HOME_PATHS.events);
  if (!(await fs.exists(path))) return null;
  const log = await EventLog.open(fs, path);
  const first = (await log.readAll())[0];
  if (first === undefined || first.type !== "birth") return null;
  return first.data.core_version;
}

function parseNdjson(
  bytes: Uint8Array,
  label: string,
  problems: string[],
): Record<string, unknown>[] {
  const text = new TextDecoder().decode(bytes);
  const records: Record<string, unknown>[] = [];

  text.split("\n").forEach((line, index) => {
    if (line.trim() === "") return;
    try {
      records.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      problems.push(`${label} 第 ${index + 1} 行不是合法 JSON`);
    }
  });

  return records;
}

function dirname(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "." : normalized.slice(0, index);
}
