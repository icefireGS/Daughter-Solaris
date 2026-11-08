/**
 * 她的记忆只有一个池子。
 *
 * 以前是三条路各拼一段：对话一条、日记一条、笔记一条，
 * 云端索引里有笔记、本地候选池里没有——同一本账本，两种读法。
 *
 * 现在只有一个入口：**账本里所有能当记忆的东西，一起出来**。
 * 时间词（今天/昨天）也是在这个池子上筛，不再另写一套。
 */
import type { EventLog } from "@daughter/state";

export type MemorySource = "turn" | "note" | "diary" | "import";

export interface MemoryEntry {
  id: string;
  /** ISO 时间。 */
  ts: string;
  text: string;
  source: MemorySource;
  /** 笔记的种类：watched / wished / felt。 */
  kind?: string;
  /** 谁说的（对话才有）。 */
  person?: string;
  role?: string;
}

interface RawEvent {
  id: string;
  ts: string;
  type: string;
  thread?: string | null;
  data?: {
    role?: string;
    text?: string;
    kind?: string;
    what?: string;
    thread?: string | null;
  };
}

const KIND_LABEL: Record<string, string> = {
  watched: "看",
  wished: "想",
  felt: "心里",
  imported: "记得",
  starved: "饿",
};

/** 把一条事件变成记忆条目。不是记忆的返回 null。 */
export function toMemoryEntry(event: RawEvent): MemoryEntry | null {
  const data = event.data;

  if (event.type === "turn") {
    const text = data?.text ?? "";
    if (text.trim() === "") return null;
    if (data?.role !== "user" && data?.role !== "assistant") return null;
    return {
      id: event.id,
      ts: event.ts,
      text: text.trim(),
      source: "turn",
      role: data.role,
      person: typeof data.thread === "string" ? data.thread : (event.thread ?? ""),
    };
  }

  if (event.type === "note") {
    const what = data?.what ?? "";
    if (what.trim() === "") return null;
    const kind = data?.kind ?? "note";
    return {
      id: event.id,
      ts: event.ts,
      text: `${KIND_LABEL[kind] ?? ""}：${what.trim()}`,
      source: "note",
      kind,
      person: "",
    };
  }

  return null;
}

/** 整本账本 → 一个池子。 */
export async function readMemorySpace(log: EventLog): Promise<MemoryEntry[]> {
  const events = (await log.readAll()) as unknown as RawEvent[];
  const out: MemoryEntry[] = [];
  for (const event of events) {
    const entry = toMemoryEntry(event);
    if (entry !== null) out.push(entry);
  }
  return out;
}

/** 某一天（本地时区）的记忆。时间词就靠这个，而不是另写一套汇总。 */
export function onDay(entries: readonly MemoryEntry[], day: Date, timezone: string): MemoryEntry[] {
  const key = (at: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);

  const target = key(day);
  return entries.filter((entry) => {
    const at = Date.parse(entry.ts);
    return Number.isFinite(at) && key(new Date(at)) === target;
  });
}

/** 今天在 B站 上看过什么——去重、计数。 */
export function watchedSummary(entries: readonly MemoryEntry[]): string | null {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind !== "watched") continue;
    const title = entry.text.replace(/^看：/, "").slice(0, 26);
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }

  if (counts.size === 0) return null;

  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const list = [...counts.entries()]
    .map(([title, times]) => (times > 1 ? `《${title}》×${times}` : `《${title}》`))
    .join("、");

  return `今天我在 B站 上看过 ${total} 条：${list}`;
}
