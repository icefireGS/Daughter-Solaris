import { MigrationRegistry, STATE_SCHEMA_VERSION, isoZoned } from "@daughter/contracts";
import {
  cleanDiary,
  declinedDiary,
  diarySituation,
  renderPersona,
  summarizeDay,
  worthWriting,
  type DiarySource,
} from "@daughter/core";
import type { LlmPort } from "@daughter/llm";
import { EventLog, StateStore, atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";
import { appendEventSafe } from "./event-id.js";

/**
 * 写日记。
 *
 * 素材全部来自当天的真实事件；话由她自己写。
 * 写完落一条 `note` 事件，顺便成为她以后"想得起来"的素材。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export interface DiaryOptions {
  homeDir: string;
  llm: LlmPort;
  /** YYYY-MM-DD */
  day: string;
  now?: Date;
  timezone?: string;
}

export interface DiaryResult {
  written: boolean;
  reason: string;
  text?: string;
  path?: string;
}

export async function writeDiary(
  fs: FileSystemPort,
  options: DiaryOptions,
): Promise<DiaryResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();
  const path = homePath(options.homeDir, `${HOME_PATHS.diary}/${options.day}.md`);

  if (await fs.exists(path)) return { written: false, reason: "这一天的日记已经写过了" };

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  const events = await log.readAll();

  const sources: DiarySource[] = [];
  for (const event of events) {
    if (!event.ts.startsWith(options.day)) continue;
    const data = (event as { data?: { role?: string; text?: string; perceived?: string } }).data;

    sources.push({
      ts: event.ts,
      type: event.type,
      ...(data?.role === "user" || data?.role === "assistant" ? { role: data.role } : {}),
      ...(typeof data?.text === "string" ? { text: data.text } : {}),
      ...(typeof data?.perceived === "string" ? { note: data.perceived } : {}),
    });
  }

  const summary = summarizeDay(sources);
  if (!worthWriting(summary)) {
    return { written: false, reason: "这天太平淡，不值得写" };
  }

  const store = new StateStore(fs, homePath(options.homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const core = await fs.readFile(homePath(options.homeDir, HOME_PATHS.core));
  const stylePath = homePath(options.homeDir, HOME_PATHS.style);
  const style = (await fs.exists(stylePath)) ? (await fs.readFile(stylePath)).trim() : "";

  const persona = renderPersona({
    core,
    state,
    person: { name: "爸", relation: "father" },
    ...(style === "" ? {} : { style }),
  });

  const result = await options.llm.complete({
    messages: [
      { role: "system", content: persona },
      { role: "user", content: diarySituation(options.day, summary) },
    ],
  });

  const text = cleanDiary(result.text);
  if (declinedDiary(text)) {
    return { written: false, reason: "她今天不想写" };
  }

  await fs.mkdirp(homePath(options.homeDir, HOME_PATHS.diary));
  await atomicWriteText(fs, path, `# ${options.day}\n\n${text}\n`);

  await appendEventSafe(fs, log.path, { now, timezone }, (id, ts) => ({
    v: 1,
    id,
    ts,
    type: "note",
    source: "self",
    thread: "diary",
    turn_id: null,
    data: { kind: "diary", day: options.day, text },
  }));

  return { written: true, reason: "写了", text, path };
}

export interface DiaryEntry {
  day: string;
  text: string;
}

/** 最近几篇，给检索用。 */
export async function readDiaries(
  fs: FileSystemPort,
  homeDir: string,
  limit = 7,
): Promise<DiaryEntry[]> {
  const dir = homePath(homeDir, HOME_PATHS.diary);
  if (!(await fs.exists(dir))) return [];

  const entries = (await fs.list(dir))
    .filter((entry) => entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort()
    .slice(-limit);

  const out: DiaryEntry[] = [];
  for (const name of entries) {
    try {
      const body = await fs.readFile(`${dir}/${name}`);
      const text = body.replace(/^#.*$/m, "").trim();
      if (text !== "") out.push({ day: name.replace(/\.md$/, ""), text });
    } catch {
      // 坏了一篇不影响别的
    }
  }
  return out;
}

/** 哪天还没写。返回最近一个有事件、没日记的日子。 */
export async function pendingDiaryDay(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
  timezone = "Asia/Shanghai",
): Promise<string | null> {
  const log = await EventLog.open(fs, homePath(homeDir, HOME_PATHS.events));
  const events = await log.readAll();

  const today = isoZoned(now, timezone).slice(0, 10);
  const days = new Set(events.map((event) => event.ts.slice(0, 10)));

  // 从今天往前看两天：今天的和昨天的
  for (const day of [today, previousDay(today)]) {
    if (day === null) continue;
    if (!days.has(day)) continue;
    if (await fs.exists(homePath(homeDir, `${HOME_PATHS.diary}/${day}.md`))) continue;
    return day;
  }

  return null;
}

function previousDay(day: string): string | null {
  const parsed = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed - 86_400_000).toISOString().slice(0, 10);
}
