/**
 * 统一记忆检索（两段式 find + read）、轻量「记忆目录」与睡前机械体检。
 *
 * 设计要点（对齐 AGENTS.md 与 docs/design/memory-optimization-plan.md）：
 * 1. 两段式检索：
 *    - `findMemories` 统一覆盖 events（聊天账本）、diary（日记）、weekly（周记）、notes（笔记）、art-class（绘画课）；
 *    - 支持 `kinds`、`from`/`to`（YYYY-MM-DD）按日期翻阅（允许不带 query）；
 *    - 返回短摘录（≤200 字）+ `ref`，零命中时不塞无关聊天，给出换词/按日期翻的引导。
 *    - `readMemoryRef` 按 `ref` 展开原文（默认 ≤2000 字，支持 offset 翻页；聊天类自动带前后各 3 条上下文）。
 * 2. 轻量「记忆目录」：`buildMemoryCatalog` 只列目录不放正文，供开场/稳定前缀锚定，让模型知道自己记过什么。
 * 3. 睡前机械体检：`runMemoryAudit` 纯机械扫描（零 LLM 成本，只报事实），供她睡前自主修复记忆。
 */

import { readFile, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { embed, searchPoints, type EmbeddingConfig, type QdrantConfig } from "@daughter/senses";
import { listMemoryDocuments } from "@daughter/home";
import { nodeFileSystem } from "@daughter/state";
import { readArtClassState } from "./art-class.js";

export type MemoryKind = "events" | "diary" | "weekly" | "notes" | "art-class";

export const ALL_MEMORY_KINDS: readonly MemoryKind[] = [
  "events",
  "diary",
  "weekly",
  "notes",
  "art-class",
];

export const NO_MEMORY_MATCH =
  "照当前说法没找到。原文可能用了别的词：换个词再查，或者不带 query，用 kinds 和 from / to（YYYY-MM-DD）按日期翻那几天的聊天、日记和笔记。";

export interface MemoryHit {
  ref: string;
  kind: MemoryKind;
  date: string;
  time: string;
  title?: string;
  excerpt: string;
  score: number;
}

export interface FindMemoriesInput {
  query?: string;
  kinds?: readonly MemoryKind[];
  from?: string;
  to?: string;
  limit?: number;
}

export interface ReadMemoryResult {
  ok: boolean;
  ref: string;
  title?: string;
  content: string;
  nextOffset?: number;
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max) + "…";
}

function stripLegacyTags(text: string): string {
  return text
    .replace(/<([^<>\n]{1,20})>([\s\S]*?)<\/\1>/g, "$2")
    .replace(/<[^<>\n]{1,40}\/?>/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function shanghaiDayFromIso(ts: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(ts)) {
    const ms = Date.parse(ts);
    if (Number.isFinite(ms)) {
      const sh = new Date(ms + 8 * 3_600_000);
      return `${sh.getUTCFullYear()}-${String(sh.getUTCMonth() + 1).padStart(2, "0")}-${String(sh.getUTCDate()).padStart(2, "0")}`;
    }
    return ts.slice(0, 10);
  }
  return "";
}

function stampShanghai(ts: string): string {
  const ms = Date.parse(ts);
  if (!Number.isFinite(ms)) return ts.slice(0, 16).replace("T", " ");
  const sh = new Date(ms + 8 * 3_600_000);
  const m = String(sh.getUTCMonth() + 1).padStart(2, "0");
  const d = String(sh.getUTCDate()).padStart(2, "0");
  const hh = String(sh.getUTCHours()).padStart(2, "0");
  const mm = String(sh.getUTCMinutes()).padStart(2, "0");
  return `${m}/${d} ${hh}:${mm}`;
}

const ZH_STOP_BIGRAMS = new Set([
  "什么", "怎么", "这个", "那个", "一个", "一下", "一些", "自己", "我们", "你们", "他们", "她们",
  "可以", "没有", "不是", "就是", "已经", "如果", "因为", "所以", "时候", "东西", "地方", "知道",
  "记得", "以前", "之前", "后来", "现在", "今天", "昨天", "明天", "上次", "那次", "最近",
]);

interface QueryTokens {
  words: string[];
  bigrams: string[];
}

function parseQueryTokens(query: string): QueryTokens {
  const rawWords = query
    .split(/[\s，。？、,.?!：:；;（）()【】\[\]「」『』“”"'·\-]+/)
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length >= 1);
  const words: string[] = [];
  const bigramSet = new Set<string>();
  for (const w of rawWords) {
    words.push(w);
    const cjkParts = w.split(/[的了呢吗吧啊呀哦嘛很都也就在是有和跟把被让给对从向到]+/).filter(Boolean);
    for (const part of cjkParts) {
      if (part.length >= 2 && part !== w && /[\u4e00-\u9fff]/.test(part)) {
        words.push(part);
      }
      if (/^[\u4e00-\u9fff]{2,}$/.test(part)) {
        for (let i = 0; i < part.length - 1; i += 1) {
          const bg = part.slice(i, i + 2);
          if (!ZH_STOP_BIGRAMS.has(bg)) bigramSet.add(bg);
        }
      }
    }
  }
  return { words: [...new Set(words)], bigrams: [...bigramSet] };
}

function lexicalScore(text: string, tokens: QueryTokens): number {
  if (tokens.words.length === 0 && tokens.bigrams.length === 0) return 1;
  const lower = text.toLowerCase();
  let score = 0;
  let wordHits = 0;
  for (const w of tokens.words) {
    if (lower.includes(w)) {
      score += w.length >= 3 ? 5 : 3;
      wordHits += 1;
    }
  }
  let bigramHits = 0;
  for (const bg of tokens.bigrams) {
    if (lower.includes(bg)) {
      bigramHits += 1;
    }
  }
  if (wordHits === 0) {
    const minNeeded = tokens.bigrams.length <= 1 ? 1 : 2;
    if (bigramHits < minNeeded) return 0;
  }
  score += bigramHits * 1.5;
  return score;
}

function inDateRange(day: string, from?: string, to?: string): boolean {
  if (from === undefined && to === undefined) return true;
  if (day === "") return false;
  if (from !== undefined && day < from) return false;
  if (to !== undefined && day > to) return false;
  return true;
}

interface EventRow {
  lineNo: number;
  ts: string;
  day: string;
  source?: string;
  seq?: number;
  text: string;
}

async function loadEventRows(homeDir: string): Promise<EventRow[]> {
  let raw = "";
  try {
    raw = await readFile(join(homeDir, "memory", "events.ndjson"), "utf8");
  } catch {
    return [];
  }
  const rows: EventRow[] = [];
  const lines = raw.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim() ?? "";
    if (line === "") continue;
    try {
      const ev = JSON.parse(line) as {
        ts?: string;
        type?: string;
        source?: string;
        seq?: number;
        data?: { role?: string; text?: string; kind?: string; what?: string; test?: boolean };
      };
      if (ev.data?.test === true) continue;
      const ts = ev.ts ?? "";
      let body = "";
      if (ev.type === "note" && typeof ev.data?.what === "string") {
        body = `记：${ev.data.what.trim()}`;
      } else if (ev.type === "turn" && typeof ev.data?.text === "string") {
        const t = ev.data.text.trim();
        if (t === "") continue;
        if (ev.data.role !== "assistant" && t.startsWith("（")) continue;
        const prefix = ev.data.role === "assistant" ? "我说：" : "他说：";
        body = `${prefix}${stripLegacyTags(t)}`;
      }
      if (body === "") continue;
      rows.push({
        lineNo: i,
        ts,
        day: shanghaiDayFromIso(ts),
        ...(ev.source === undefined ? {} : { source: ev.source }),
        ...(typeof ev.seq === "number" ? { seq: ev.seq } : {}),
        text: body,
      });
    } catch {
      // 跳过坏行
    }
  }
  return rows;
}

async function loadShadowFilter(homeDir: string): Promise<(row: EventRow) => boolean> {
  let shadowedRuns: Array<[number, number]> = [];
  try {
    shadowedRuns = JSON.parse(
      await readFile(join(homeDir, "memory", ".dsh-shadowed.json"), "utf8"),
    ) as Array<[number, number]>;
  } catch {
    shadowedRuns = [];
  }
  let maxShadowedSeq = 0;
  for (const run of shadowedRuns) {
    const end = Number(run?.[1] ?? 0);
    if (Number.isFinite(end) && end > maxShadowedSeq) maxShadowedSeq = end;
  }
  let compactedAt = "";
  try {
    compactedAt = (await readFile(join(homeDir, "memory", ".dsh-compacted-at"), "utf8")).trim();
  } catch {
    compactedAt = "";
  }
  return (row: EventRow): boolean => {
    if (row.source !== "dsh") return true;
    if (typeof row.seq === "number" && maxShadowedSeq > 0) {
      return row.seq <= maxShadowedSeq;
    }
    return compactedAt !== "" && row.ts <= compactedAt;
  };
}

function makeExcerptAround(text: string, words: readonly string[], max = 200): string {
  const flat = text.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  if (words.length > 0) {
    const lower = flat.toLowerCase();
    for (const w of words) {
      const idx = lower.indexOf(w);
      if (idx >= 0) {
        const start = Math.max(0, idx - 40);
        const end = Math.min(flat.length, start + max);
        return (start > 0 ? "…" : "") + flat.slice(start, end) + (end < flat.length ? "…" : "");
      }
    }
  }
  return flat.slice(0, max) + "…";
}

/** 统一跨源检索（events / diary / weekly / notes / art-class），支持按日期范围翻阅。 */
export async function findMemories(
  homeDir: string,
  input: FindMemoriesInput,
): Promise<MemoryHit[]> {
  const query = (input.query ?? "").trim();
  const tokens = parseQueryTokens(query);
  const highlightWords = [...tokens.words, ...tokens.bigrams];
  const kinds = new Set<MemoryKind>(
    input.kinds !== undefined && input.kinds.length > 0 ? input.kinds : ALL_MEMORY_KINDS,
  );
  const from = input.from?.trim() || undefined;
  const to = input.to?.trim() || undefined;
  const limit = Math.max(1, Math.min(20, input.limit ?? 8));

  const hits: MemoryHit[] = [];

  if (kinds.has("events")) {
    const [rows, isVisible] = await Promise.all([loadEventRows(homeDir), loadShadowFilter(homeDir)]);
    // 若用户显式指定了日期范围，允许翻看该日期全部账本行；否则优先检索已压缩区（零命中时再兜底检索 5 分钟前的未压缩记录）
    const useVisible = from === undefined && to === undefined;
    const beforeEventHits = hits.length;
    for (const row of rows) {
      if (useVisible && !isVisible(row)) continue;
      if (!inDateRange(row.day, from, to)) continue;
      const score = lexicalScore(row.text, tokens);
      if (score <= 0) continue;
      hits.push({
        ref: `ev:${row.lineNo}`,
        kind: "events",
        date: row.day,
        time: stampShanghai(row.ts),
        excerpt: makeExcerptAround(row.text, highlightWords, 200),
        score,
      });
    }
    if (useVisible && query !== "" && hits.length === beforeEventHits) {
      const cutoffMs = Date.now() - 5 * 60_000;
      for (const row of rows) {
        if (isVisible(row)) continue;
        const rowMs = Date.parse(row.ts);
        if (Number.isFinite(rowMs) && rowMs > cutoffMs) continue;
        const score = lexicalScore(row.text, tokens);
        if (score <= 0) continue;
        hits.push({
          ref: `ev:${row.lineNo}`,
          kind: "events",
          date: row.day,
          time: stampShanghai(row.ts),
          excerpt: makeExcerptAround(row.text, highlightWords, 200),
          score,
        });
      }
    }
  }

  if (kinds.has("diary")) {
    const dir = join(homeDir, "memory", "diary");
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.endsWith(".md")) continue;
      const day = name.slice(0, 10);
      if (!inDateRange(day, from, to)) continue;
      const text = await readFile(join(dir, name), "utf8").catch(() => "");
      if (text.trim() === "") continue;
      const score = lexicalScore(text, tokens);
      if (score <= 0) continue;
      hits.push({
        ref: `diary:${day}`,
        kind: "diary",
        date: day,
        time: day,
        title: `日记 ${day}`,
        excerpt: makeExcerptAround(text, highlightWords, 200),
        score: score + (highlightWords.length > 0 ? 1 : 0),
      });
    }
  }

  if (kinds.has("weekly")) {
    const dir = join(homeDir, "memory", "weekly");
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.endsWith(".md")) continue;
      const full = join(dir, name);
      const info = await stat(full).catch(() => null);
      const day = name.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? (info ? shanghaiDayFromIso(info.mtime.toISOString()) : "");
      if (!inDateRange(day, from, to)) continue;
      const text = await readFile(full, "utf8").catch(() => "");
      if (text.trim() === "") continue;
      const score = lexicalScore(text, tokens);
      if (score <= 0) continue;
      hits.push({
        ref: `weekly:${name}`,
        kind: "weekly",
        date: day,
        time: name.replace(/\.md$/, ""),
        title: `周记 ${name.replace(/\.md$/, "")}`,
        excerpt: makeExcerptAround(text, highlightWords, 200),
        score: score + (highlightWords.length > 0 ? 1 : 0),
      });
    }
  }

  if (kinds.has("notes")) {
    const dirs: Array<{ scope: "memory" | "room"; dir: string }> = [
      { scope: "memory", dir: join(homeDir, "memory", "notes") },
      { scope: "room", dir: join(homeDir, "room", "notes") },
    ];
    for (const { scope, dir } of dirs) {
      const names = await readdir(dir).catch(() => [] as string[]);
      for (const name of names) {
        if (!name.endsWith(".md") && !name.endsWith(".txt")) continue;
        const full = join(dir, name);
        const info = await stat(full).catch(() => null);
        const day = info ? shanghaiDayFromIso(info.mtime.toISOString()) : "";
        if (!inDateRange(day, from, to)) continue;
        const text = await readFile(full, "utf8").catch(() => "");
        if (text.trim() === "") continue;
        const score = lexicalScore(`${name}\n${text}`, tokens);
        if (score <= 0) continue;
        hits.push({
          ref: `note:${scope}:${name}`,
          kind: "notes",
          date: day,
          time: day,
          title: `笔记 ${name}`,
          excerpt: makeExcerptAround(text, highlightWords, 200),
          score: score + (highlightWords.length > 0 ? 2 : 0),
        });
      }
    }
  }

  if (kinds.has("art-class")) {
    const state = readArtClassState(homeDir);
    const lessons = [...state.history, ...(state.active ? [state.active] : [])];
    for (const lesson of lessons) {
      const day = lesson.lessonId.slice(0, 10);
      if (!inDateRange(day, from, to)) continue;
      const summary = `绘画私教课 ${lesson.lessonId} 主题：${lesson.topic || "无"}（老师回话 ${lesson.turns} 轮，目录：${lesson.dir}）`;
      const score = lexicalScore(summary, tokens);
      if (score <= 0) continue;
      hits.push({
        ref: `art:${lesson.lessonId}`,
        kind: "art-class",
        date: day,
        time: day,
        title: `绘画课 ${lesson.lessonId}`,
        excerpt: clip(summary, 200),
        score,
      });
    }
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
  });

  return hits.slice(0, limit);
}

const FLASH_SKIP_UTTERANCES = new Set([
  "嗯", "嗯嗯", "好", "好的", "好呀", "行", "可以", "早", "早安", "早上好", "晚安", "午安",
  "在吗", "在不在", "哈喽", "你好", "你好呀", "hello", "hi", "ok", "okay", "谢谢", "没事",
  "知道了", "收到", "哈哈", "哈哈哈", "拜拜", "再见", "喂", "喂喂",
]);

/** 从 pre-step 的最新 user 文本中提取对方真实说的话；系统通知/短寒暄返回 null。 */
export function extractUserUtterance(preText: string): { utterance: string; isVoiceCall: boolean } | null {
  const raw = preText.trim();
  if (raw === "") return null;

  let text = "";
  let isVoiceCall = false;

  const voiceMatch = raw.match(/^（实时语音通话中，[^：]+说：([\s\S]+?)）/);
  const voiceMsgMatch = raw.match(/^（语音消息里，[^：]+说：([\s\S]+?)）/);
  const qqMatch = raw.match(/^（QQ 上[^：]+说：([\s\S]+?)(?:）\n|）$)/);
  const wxMatch = raw.match(/^（微信上[^：]+说：([\s\S]+?)(?:）\n|）$)/);
  if (voiceMatch?.[1]) {
    text = voiceMatch[1];
    isVoiceCall = true;
  } else if (voiceMsgMatch?.[1]) {
    text = voiceMsgMatch[1];
  } else if (qqMatch?.[1]) {
    text = qqMatch[1];
  } else if (wxMatch?.[1]) {
    text = wxMatch[1];
  } else if (raw.startsWith("（") || raw.startsWith("[")) {
    // 纯系统提醒（自定义事件/小憩/心跳/醒来/看屏幕等）不做被动联想
    return null;
  } else {
    text = raw;
  }

  const clean = text
    .replace(/\n（(?:要回话|直接输出|不想回|现在|回复)[\s\S]*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const norm = clean.replace(/[\s，。！？、,.!?;；：:（）()【】\[\]…~·\-]+/g, "").toLowerCase();
  if (norm.length < 4 || FLASH_SKIP_UTTERANCES.has(norm)) return null;
  return { utterance: clean.slice(0, 160), isVoiceCall };
}

/**
 * 被动联想闪回（高阈值、宁缺毋滥）：
 *   1. 本地词法高分命中（score >= 5，耗时 <10ms）；
 *   2. 文字消息 ≥8 字且本地 0 命中时，走 600ms 超时的 Qdrant 高相似度兜底（cosine >= 0.62）。
 */
export async function flashMemories(
  homeDir: string,
  query: string,
  options: { allowSemantic?: boolean; limit?: number; minLexicalScore?: number; minSemanticScore?: number } = {},
): Promise<MemoryHit[]> {
  const clean = query.trim();
  if (clean === "") return [];
  const limit = Math.max(1, Math.min(3, options.limit ?? 2));
  const minLexical = options.minLexicalScore ?? 5;
  const minSemantic = options.minSemanticScore ?? 0.62;

  const lexical = await findMemories(homeDir, { query: clean, limit: 4 }).catch(() => [] as MemoryHit[]);
  const strongLexical = lexical
    .filter((h) => h.score >= minLexical)
    .slice(0, limit)
    .map((h) => ({ ...h, excerpt: clip(h.excerpt, 90) }));
  if (strongLexical.length > 0) return strongLexical;

  if (options.allowSemantic === false || clean.length < 8) return [];

  let embedding: EmbeddingConfig | undefined;
  let qdrant: QdrantConfig | undefined;
  try {
    const raw = JSON.parse(
      (await readFile(join(homeDir, "standalone.json"), "utf8")).replace(/^\uFEFF/, ""),
    ) as { embedding?: EmbeddingConfig; qdrant?: QdrantConfig };
    embedding = raw.embedding;
    qdrant = raw.qdrant;
  } catch {
    return [];
  }
  if (embedding === undefined || qdrant === undefined) return [];

  const semanticTask = async (): Promise<MemoryHit[]> => {
    const vecs = await embed([clean], embedding!).catch(() => [] as number[][]);
    const qv = vecs[0] ?? [];
    if (qv.length === 0) return [];
    const points = await searchPoints(qdrant!, qv, 6).catch(() => []);
    const strongPoints = points.filter((p) => p.score >= minSemantic);
    if (strongPoints.length === 0) return [];

    const wantIds = new Set(strongPoints.map((p) => p.id));
    const [rows, isVisible, docs] = await Promise.all([
      loadEventRows(homeDir),
      loadShadowFilter(homeDir),
      listMemoryDocuments(nodeFileSystem, homeDir).catch(() => []),
    ]);

    const byEventId = new Map<string, EventRow>();
    // Map raw event id -> EventRow by reading ids only for matched lines
    let rawEvents = "";
    try {
      rawEvents = await readFile(join(homeDir, "memory", "events.ndjson"), "utf8");
    } catch {
      rawEvents = "";
    }
    if (rawEvents !== "") {
      const rowByLine = new Map(rows.map((r) => [r.lineNo, r]));
      const lines = rawEvents.split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line || !line.includes('"id"')) continue;
        const row = rowByLine.get(i);
        if (!row || !isVisible(row)) continue;
        try {
          const id = (JSON.parse(line) as { id?: string }).id;
          if (id && wantIds.has(id)) byEventId.set(id, row);
        } catch {
          // ignore
        }
      }
    }
    const byDocId = new Map(docs.map((d) => [d.id, d]));

    const out: MemoryHit[] = [];
    for (const pt of strongPoints) {
      if (out.length >= limit) break;
      const evRow = byEventId.get(pt.id);
      if (evRow !== undefined) {
        out.push({
          ref: `ev:${evRow.lineNo}`,
          kind: "events",
          date: evRow.day,
          time: stampShanghai(evRow.ts),
          excerpt: clip(evRow.text, 90),
          score: pt.score,
        });
        continue;
      }
      const doc = byDocId.get(pt.id);
      if (doc !== undefined) {
        const ref = doc.docPath.startsWith("memory/diary/")
          ? `diary:${basename(doc.docPath, ".md")}`
          : doc.docPath.startsWith("memory/weekly/")
            ? `weekly:${basename(doc.docPath)}`
            : doc.docPath.startsWith("room/notes/")
              ? `note:room:${basename(doc.docPath)}`
              : `note:memory:${basename(doc.docPath)}`;
        out.push({
          ref,
          kind: doc.docPath.includes("diary") ? "diary" : doc.docPath.includes("weekly") ? "weekly" : "notes",
          date: "",
          time: basename(doc.docPath, ".md"),
          title: basename(doc.docPath, ".md"),
          excerpt: clip(doc.text, 90),
          score: pt.score,
        });
      }
    }
    return out;
  };

  const timeout = new Promise<MemoryHit[]>((resolve) => {
    const t = setTimeout(() => resolve([]), 600);
    t.unref?.();
  });
  return Promise.race([semanticTask().catch(() => [] as MemoryHit[]), timeout]);
}

/** 按 ref 展开原文（第二段：只读需要展开的那一条）。 */
export async function readMemoryRef(
  homeDir: string,
  ref: string,
  options: { offset?: number; limit?: number } = {},
): Promise<ReadMemoryResult> {
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.max(200, Math.min(8000, options.limit ?? 2000));
  const clean = ref.trim();

  if (clean.startsWith("ev:")) {
    const lineNo = Number(clean.slice(3));
    if (!Number.isInteger(lineNo) || lineNo < 0) {
      return { ok: false, ref: clean, content: "无效的账本引用。" };
    }
    const rows = await loadEventRows(homeDir);
    const idx = rows.findIndex((r) => r.lineNo === lineNo);
    if (idx < 0) {
      return { ok: false, ref: clean, content: "没找到这条账本记录。" };
    }
    const start = Math.max(0, idx - 3);
    const end = Math.min(rows.length, idx + 4);
    const block = rows
      .slice(start, end)
      .map((r, i) => {
        const mark = start + i === idx ? ">>> " : "    ";
        return `${mark}[${stampShanghai(r.ts)}] ${r.text}`;
      })
      .join("\n");
    return sliceContent(clean, `聊天上下文（${rows[idx]!.day}）`, block, offset, limit);
  }

  if (clean.startsWith("diary:")) {
    const day = basename(clean.slice(6));
    const text = await readFile(join(homeDir, "memory", "diary", `${day}.md`), "utf8").catch(() => null);
    if (text === null) return { ok: false, ref: clean, content: `没找到 ${day} 的日记。` };
    return sliceContent(clean, `日记 ${day}`, text, offset, limit);
  }

  if (clean.startsWith("weekly:")) {
    const name = basename(clean.slice(7));
    const text = await readFile(join(homeDir, "memory", "weekly", name), "utf8").catch(() => null);
    if (text === null) return { ok: false, ref: clean, content: `没找到周记 ${name}。` };
    return sliceContent(clean, `周记 ${name}`, text, offset, limit);
  }

  if (clean.startsWith("note:")) {
    const rest = clean.slice(5);
    const sep = rest.indexOf(":");
    if (sep <= 0) return { ok: false, ref: clean, content: "无效的笔记引用。" };
    const scope = rest.slice(0, sep);
    const name = basename(rest.slice(sep + 1));
    const base = scope === "room" ? join(homeDir, "room", "notes") : join(homeDir, "memory", "notes");
    const text = await readFile(join(base, name), "utf8").catch(() => null);
    if (text === null) return { ok: false, ref: clean, content: `没找到笔记 ${name}。` };
    return sliceContent(clean, `笔记 ${name}`, text, offset, limit);
  }

  if (clean.startsWith("art:")) {
    const id = clean.slice(4);
    const state = readArtClassState(homeDir);
    const lesson = [...state.history, ...(state.active ? [state.active] : [])].find((l) => l.lessonId === id);
    if (lesson === undefined) return { ok: false, ref: clean, content: `没找到绘画课 ${id}。` };
    const files = await readdir(lesson.dir).catch(() => [] as string[]);
    const text = [
      `课次：${lesson.lessonId}`,
      `主题：${lesson.topic || "无"}`,
      `老师回话轮数：${lesson.turns}`,
      `目录：${lesson.dir}`,
      `课堂文件（${files.length} 个）：${files.length > 0 ? files.join("、") : "无"}`,
    ].join("\n");
    return sliceContent(clean, `绘画课 ${lesson.lessonId}`, text, offset, limit);
  }

  return { ok: false, ref: clean, content: `不认识的引用格式：${clean}` };
}

function sliceContent(
  ref: string,
  title: string,
  full: string,
  offset: number,
  limit: number,
): ReadMemoryResult {
  const chunk = full.slice(offset, offset + limit);
  const nextOffset = offset + chunk.length < full.length ? offset + chunk.length : undefined;
  return {
    ok: true,
    ref,
    title,
    content: chunk,
    ...(nextOffset === undefined ? {} : { nextOffset }),
  };
}

export const MEMORY_CATALOG_FILENAME = "目录.md";
export const MEMORY_CATALOG_MAX_CHARS = 1500;

async function readOwnCatalog(homeDir: string): Promise<{ path: string; text: string } | null> {
  for (const p of [
    join(homeDir, "room", "notes", MEMORY_CATALOG_FILENAME),
    join(homeDir, "memory", "notes", MEMORY_CATALOG_FILENAME),
  ]) {
    const raw = await readFile(p, "utf8").catch(() => null);
    if (raw !== null && raw.trim() !== "") return { path: p, text: raw.trim() };
  }
  return null;
}

/**
 * 构建轻量「记忆目录」（只列索引，不放正文）。
 * 优先展示她自己总结的 `room/notes/目录.md`（每条带她自己写的一句话导语），
 * 再由插件补充日记跨度、未列进目录的新笔记和绘画课索引，不破坏 Prompt Cache。
 */
export async function buildMemoryCatalog(homeDir: string): Promise<string> {
  const lines: string[] = ["【我的记忆目录（只列索引，需要细节用 recall / read_memory）】"];

  const own = await readOwnCatalog(homeDir);
  if (own !== null) {
    const clipped =
      own.text.length > MEMORY_CATALOG_MAX_CHARS
        ? own.text.slice(0, MEMORY_CATALOG_MAX_CHARS) + `\n…（已截断，原文共 ${own.text.length} 字，可在 ${own.path} 精简）`
        : own.text;
    lines.push(clipped);
  }

  // 1. 日记
  const diaries = (await readdir(join(homeDir, "memory", "diary")).catch(() => [] as string[]))
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.slice(0, 10))
    .sort();
  if (diaries.length > 0) {
    const recent = diaries.slice(-5).join("、");
    lines.push(`- 日记（${diaries.length} 篇，${diaries[0]} ~ ${diaries[diaries.length - 1]}；最近：${recent}）`);
  }

  // 2. 周记
  const weeklies = (await readdir(join(homeDir, "memory", "weekly")).catch(() => [] as string[]))
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.replace(/\.md$/, ""))
    .sort();
  if (weeklies.length > 0) {
    lines.push(`- 周记（${weeklies.length} 篇）：${weeklies.slice(-4).join("、")}`);
  }

  // 3. 笔记（若她已写目录.md，只补出尚未写进目录的新笔记）
  const memNotes = (await readdir(join(homeDir, "memory", "notes")).catch(() => [] as string[])).filter(
    (f) => (f.endsWith(".md") || f.endsWith(".txt")) && f !== MEMORY_CATALOG_FILENAME,
  );
  const roomNotes = (await readdir(join(homeDir, "room", "notes")).catch(() => [] as string[])).filter(
    (f) => (f.endsWith(".md") || f.endsWith(".txt")) && f !== MEMORY_CATALOG_FILENAME,
  );
  const allNotes = [...new Set([...memNotes, ...roomNotes])].sort();
  if (allNotes.length > 0) {
    if (own === null) {
      lines.push(`- 笔记（${allNotes.length} 份）：${allNotes.slice(0, 12).join("、")}`);
    } else {
      const unlisted = allNotes.filter(
        (name) => !own.text.includes(name) && !own.text.includes(name.replace(/\.(md|txt)$/i, "")),
      );
      if (unlisted.length > 0) {
        lines.push(`- 尚未写进目录的新笔记：${unlisted.slice(0, 8).join("、")}`);
      }
    }
  }

  // 4. 绘画私教课
  const art = readArtClassState(homeDir);
  const artCount = art.history.length + (art.active ? 1 : 0);
  if (artCount > 0) {
    const latest = art.active ?? art.history[art.history.length - 1]!;
    lines.push(`- 绘画私教课（共 ${artCount} 节；最近：${latest.lessonId}${latest.topic ? `「${latest.topic.slice(0, 24)}」` : ""}）`);
  }

  lines.push(
    "- 目录规矩：我自己维护 room/notes/目录.md（每行「文件名或主题：一句话说明里面写了什么」，总长 1500 字以内），写好后会自动显示在这里；上下文只保留近期对话，记不清细节先用 recall / read_memory 查，不凭印象编。",
  );

  return lines.join("\n").slice(0, 2200);
}

// —— P1-4：睡前纯机械记忆体检（零 LLM 成本，只报事实，由她决定怎么修） ——

export interface MemoryAuditFinding {
  kind: "duplicate-entity-name" | "duplicate-principle" | "overdue-commitment" | "stale-gap" | "catalog-gap";
  fact: string;
}

export async function runMemoryAudit(homeDir: string, now: Date): Promise<MemoryAuditFinding[]> {
  const findings: MemoryAuditFinding[] = [];

  // 0. 检查她自己维护的 room/notes/目录.md
  try {
    const own = await readOwnCatalog(homeDir);
    const memNotes = (await readdir(join(homeDir, "memory", "notes")).catch(() => [] as string[])).filter(
      (f) => (f.endsWith(".md") || f.endsWith(".txt")) && f !== MEMORY_CATALOG_FILENAME,
    );
    const roomNotes = (await readdir(join(homeDir, "room", "notes")).catch(() => [] as string[])).filter(
      (f) => (f.endsWith(".md") || f.endsWith(".txt")) && f !== MEMORY_CATALOG_FILENAME,
    );
    const allNotes = [...new Set([...memNotes, ...roomNotes])].sort();
    if (own === null) {
      if (allNotes.length > 0) {
        findings.push({
          kind: "catalog-gap",
          fact: `room/notes/目录.md 还没建（现有笔记 ${allNotes.length} 份：${allNotes.slice(0, 6).join("、")}）；可按「文件名/主题：一句话说明」自己总结一份目录。`,
        });
      }
    } else {
      const unlisted = allNotes.filter(
        (name) => !own.text.includes(name) && !own.text.includes(name.replace(/\.(md|txt)$/i, "")),
      );
      if (unlisted.length > 0) {
        findings.push({
          kind: "catalog-gap",
          fact: `有 ${unlisted.length} 份笔记还没写进目录.md：${unlisted.slice(0, 6).join("、")}。`,
        });
      }
      if (own.text.length > MEMORY_CATALOG_MAX_CHARS) {
        findings.push({
          kind: "catalog-gap",
          fact: `目录.md 当前 ${own.text.length} 字，超过 ${MEMORY_CATALOG_MAX_CHARS} 字上限，超出部分会被截断。`,
        });
      }
    }
  } catch {
    // 跳过
  }

  // 1. 检查 entities.json 是否有不同实体共享同名（只合并事实，不直接断言是同一人）
  try {
    const entities = JSON.parse(await readFile(join(homeDir, "entities.json"), "utf8")) as Array<{
      id?: string;
      preferred?: string;
      names?: string[];
    }>;
    const byName = new Map<string, string[]>();
    for (const e of entities) {
      if (!e.id || e.id === "entity:self") continue;
      const names = new Set<string>([
        ...(e.preferred ? [e.preferred.trim()] : []),
        ...(Array.isArray(e.names) ? e.names.map((n) => String(n).trim()) : []),
      ]);
      for (const n of names) {
        if (n.length < 2) continue;
        const list = byName.get(n) ?? [];
        if (!list.includes(e.id)) list.push(e.id);
        byName.set(n, list);
      }
    }
    for (const [name, ids] of byName.entries()) {
      if (ids.length > 1) {
        findings.push({
          kind: "duplicate-entity-name",
          fact: `档案里有 ${ids.length} 条记录都带名字「${name}」（${ids.slice(0, 3).join("、")}），可用 lookup_person / edit_profile 核对。`,
        });
      }
      if (findings.length >= 4) break;
    }
  } catch {
    // 无档案则跳过
  }

  // 2. 检查 principles.json 是否有重复或高度重合的原则
  try {
    const raw = JSON.parse(await readFile(join(homeDir, "principles.json"), "utf8")) as
      | Array<{ text?: string }>
      | { items?: Array<{ text?: string }> };
    const list = Array.isArray(raw) ? raw : Array.isArray(raw.items) ? raw.items : [];
    const seen = new Map<string, number>();
    for (const item of list) {
      const key = String(item.text ?? "").replace(/\s+/g, "").slice(0, 20);
      if (key.length < 4) continue;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    const dups = [...seen.entries()].filter(([, c]) => c > 1);
    if (dups.length > 0) {
      findings.push({
        kind: "duplicate-principle",
        fact: `principles.json 里有 ${dups.length} 组开头相同的重复原则（例如「${dups[0]![0]}…」）。`,
      });
    }
  } catch {
    // 跳过
  }

  // 3. 检查超期未结的 commitments（> 7 天）
  try {
    const list = JSON.parse(await readFile(join(homeDir, "commitments.json"), "utf8")) as Array<{
      what?: string;
      at?: string;
      done?: boolean;
    }>;
    if (Array.isArray(list)) {
      const cutoff = now.getTime() - 7 * 86_400_000;
      const overdue = list.filter((c) => !c.done && typeof c.at === "string" && Date.parse(c.at) < cutoff);
      if (overdue.length > 0) {
        findings.push({
          kind: "overdue-commitment",
          fact: `有 ${overdue.length} 条超过 7 天未结的承诺（最早：「${String(overdue[0]?.what ?? "").slice(0, 30)}」）。`,
        });
      }
    }
  } catch {
    // 跳过
  }

  // 4. 检查长期挂着的 gaps（> 7 天）
  try {
    const raw = JSON.parse(await readFile(join(homeDir, "gaps.json"), "utf8")) as
      | Array<{ what?: string; since?: string }>
      | { items?: Array<{ what?: string; since?: string }> };
    const list = Array.isArray(raw) ? raw : Array.isArray(raw.items) ? raw.items : [];
    const cutoff = now.getTime() - 7 * 86_400_000;
    const stale = list.filter((g) => typeof g.since === "string" && Date.parse(g.since) < cutoff);
    if (stale.length > 0) {
      findings.push({
        kind: "stale-gap",
        fact: `有 ${stale.length} 条挂了超过 7 天的未解问题（例如：「${String(stale[0]?.what ?? "").slice(0, 30)}」），已弄明白的可用 resolve_question 结掉。`,
      });
    }
  } catch {
    // 跳过
  }

  return findings;
}

export function formatMemoryAuditNotice(day: string, findings: readonly MemoryAuditFinding[]): string {
  if (findings.length === 0) return "";
  return [
    `[睡前记忆体检 · ${day}]`,
    "以下为记忆文件里检出的事实条目（要不要修改、合并或结掉由我自己定）：",
    ...findings.map((f) => `- ${f.fact}`),
  ].join("\n");
}
