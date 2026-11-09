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
    // 听来的（群消息）要按线程隔离；她自己的笔记是公共的
    const owner = typeof data?.thread === "string" ? data.thread : "";

    return {
      id: event.id,
      ts: event.ts,
      text: `${KIND_LABEL[kind] ?? "听到"}：${what.trim()}`,
      source: "note",
      kind,
      person: owner,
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

/**
 * 最近几天做过的事，**带日期**。
 *
 * 不解释"昨天是哪一段"——时间是她自己看的：
 * 事件上都有时间戳，写成「11-07 12:50」她就能算出来。
 * 我们只出事实，判断归她。
 */
export function recentDigest(
  entries: readonly MemoryEntry[],
  now: Date,
  timezone: string,
  days = 3,
  maxLines = 16,
  person?: string,
): string[] {
  const dayKey = (at: Date): string =>
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);

  const clock = (at: Date): string =>
    new Intl.DateTimeFormat("zh-CN", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(at);

  const from = now.getTime() - days * 86_400_000;
  const todayKey = dayKey(now);

  // 按天分组：她做过的事（note）优先，对话只取最后一句当参照
  const byDay = new Map<string, { notes: MemoryEntry[]; turns: MemoryEntry[] }>();
  for (const entry of entries) {
    const at = Date.parse(entry.ts);
    if (!Number.isFinite(at) || at < from || at > now.getTime()) continue;

    // 别人的对话不能串进来（笔记是公共的，对话按人分）
    if (entry.source === "turn" && person !== undefined && entry.person !== person) continue;

    const key = dayKey(new Date(at));
    const bucket = byDay.get(key) ?? { notes: [], turns: [] };
    if (entry.source === "note") bucket.notes.push(entry);
    else if (entry.role === "assistant" || entry.role === "user") bucket.turns.push(entry);
    byDay.set(key, bucket);
  }

  const lines: string[] = [];

  // 每一天都出一行——**空白也要说出来**。
  // 如果只列有记录的那天，她会把今天的五条算到昨天去。
  const allDays: string[] = [];
  for (let i = 0; i < days; i += 1) {
    allDays.push(dayKey(new Date(now.getTime() - i * 86_400_000)));
  }

  const daysSorted = allDays; // 近的在前

  for (const key of daysSorted) {
    const bucket = byDay.get(key) ?? { notes: [], turns: [] };
    const label = key === todayKey ? "今天" : key.slice(5);

    const watched = bucket.notes.filter((note) => note.kind === "watched");
    const other = bucket.notes.filter((note) => note.kind !== "watched");

    // 那天说过话没有，也说出来——不然她不知道"那天的对话值得去翻"
    if (bucket.turns.length > 0) {
      // 只挑**他真说过的话**：系统回执（"（你朝那个地方看了一眼…）"）
      // 和主动开口的自述（"（你现在想主动给爸发一条消息…）"）都不是他说的
      const synthetic = (text: string): boolean => {
        const trimmed = text.trimStart();
        return trimmed.startsWith("（") || trimmed.startsWith("(") || trimmed.includes("你现在想主动给爸发一条消息");
      };

      const lastHe = [...bucket.turns]
        .reverse()
        .find((turn) => turn.role === "user" && !synthetic(turn.text));

      const said =
        lastHe === undefined ? "" : `，他最后说的是「${lastHe.text.replace(/\s+/g, " ").slice(0, 24)}」`;
      lines.push(`${label}：说过 ${bucket.turns.length} 句${said}`);
    }

    // 一天一行，说清楚**那天看没看**。
    // 只列"有记录的日子"不行——空白那天她会把今天的算上去。
    if (watched.length === 0) lines.push(`${label}：没看 B站`);
    else lines.push(`${label}：看 B站 ${watched.length} 条——${[...new Set(watched.map((n) => n.text.replace(/^看：/, "").slice(0, 22)))].join("、")}`);

    for (const note of other) {
      lines.push(`  ${label} ${clock(new Date(note.ts))} ${note.text.slice(0, 30)}`);
    }

    if (lines.length >= maxLines) break;
  }

  return lines.slice(0, maxLines);
}
