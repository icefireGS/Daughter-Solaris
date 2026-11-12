/**
 * 周记：每周一次，她读自己的日记和账本，写一段总结，
 * 然后据此小幅调整人格（OCEAN）——补偿系数由人格派生，所以人格一动，反应系数跟着漂。
 *
 * 约束：单周每维最多 ±0.03，整体限制在 0.05..0.95，避免一次周记把人改写。
 */
import { readdir } from "node:fs/promises";
import type { LlmPort } from "@daughter/llm";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";
import { readPersonality, type Ocean } from "./personality.js";

export interface WeeklyResult {
  written: boolean;
  path?: string;
  text?: string;
  changes?: Partial<Ocean>;
  why?: string;
  reason?: string;
}

const MAX_WEEKLY_DELTA = 0.03;
const OCEAN_KEYS: Array<keyof Ocean> = [
  "openness",
  "conscientiousness",
  "extraversion",
  "agreeableness",
  "neuroticism",
];

const WEEKLY_PROMPT = [
  "你在给一个 agent 写周记。基于她这一周的日记和对话摘录，做事实性的总结，不要编。",
  "输出两部分：",
  "1) 周记正文：第一人称，300 字以内，写这周真实发生了什么、她怎么想、有什么变化。不抒情、不评价自己好坏。",
  '2) 紧接着一个 JSON：{"ocean":{...},"why":"一句话依据"}。',
  "   ocean 只写需要调整的维度（openness/conscientiousness/extraversion/agreeableness/neuroticism），",
  "   每维最多 ±0.03；没有依据就不写任何维度（给空对象）。",
  "   维度含义：O 开放性、C 尽责性、E 外向性、A 宜人性、N 神经质。",
  "   不要为了变化而变化：证据不足时给空对象。",
].join("\n");

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

async function collectMaterial(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
): Promise<{ diaries: string[]; lines: string[] }> {
  const cutoff = now.getTime() - 7 * 24 * 3_600_000;
  const diaries: string[] = [];

  try {
    const dir = homePath(homeDir, "diary");
    for (const name of await readdir(dir)) {
      if (!name.endsWith(".md")) continue;
      const day = name.slice(0, 10);
      const at = Date.parse(`${day}T12:00:00+08:00`);
      if (!Number.isFinite(at) || at < cutoff) continue;
      try {
        diaries.push((await fs.readFile(homePath(homeDir, `diary/${name}`))).slice(0, 800));
      } catch {
        // 读不到跳过
      }
    }
  } catch {
    // 没有日记
  }

  const lines: string[] = [];
  try {
    const raw = await fs.readFile(homePath(homeDir, "memory/events.ndjson"));
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      try {
        const event = JSON.parse(line) as {
          ts?: string;
          type?: string;
          data?: { text?: string; role?: string };
        };
        const at = Date.parse(event.ts ?? "");
        if (!Number.isFinite(at) || at < cutoff) continue;
        if (event.type !== "turn") continue;
        const text = String(event.data?.text ?? "").trim();
        if (text === "" || text.startsWith("（")) continue;
        const who = event.data?.role === "assistant" ? "我" : "对方";
        lines.push(`${who}: ${text.slice(0, 80)}`);
      } catch {
        // 坏行跳过
      }
    }
  } catch {
    // 没有账本
  }

  return { diaries: diaries.slice(-7), lines: lines.slice(-120) };
}

const FENCE = /\u0060{3}(?:json)?\s*([\s\S]*?)\u0060{3}/i;
const FENCE_OPEN = /\u0060{3}(?:json)?/i;

/** 从模型输出里拆出「周记正文」和「JSON」。 */
function splitAnswer(raw: string): { weekly: string; jsonText: string | null } {
  const fence = FENCE.exec(raw);
  if (fence !== null) {
    return { weekly: raw.slice(0, fence.index).trim(), jsonText: fence[1] ?? null };
  }

  // 没有闭合的代码块：从开标签起全部当 JSON 区（正文到此为止）
  const openAt = raw.search(FENCE_OPEN);
  if (openAt >= 0) {
    return { weekly: raw.slice(0, openAt).trim(), jsonText: null };
  }

  const at = raw.lastIndexOf("{");
  if (at >= 0) return { weekly: raw.slice(0, at).trim(), jsonText: raw.slice(at) };

  // 再兜底：正文尾部挂着半个 JSON 片段就切掉
  const tail = raw.search(/\n\{/);
  if (tail >= 0) return { weekly: raw.slice(0, tail).trim(), jsonText: raw.slice(tail).trim() };
  return { weekly: raw.trim(), jsonText: null };
}

export async function writeWeeklyReflection(
  fs: FileSystemPort,
  homeDir: string,
  llm: LlmPort,
  options: { now?: Date; dryRun?: boolean } = {},
): Promise<WeeklyResult> {
  const now = options.now ?? new Date();
  const { diaries, lines } = await collectMaterial(fs, homeDir, now);
  if (lines.length < 10 && diaries.length < 2) {
    return { written: false, reason: "这周的材料太少，先不总结。" };
  }

  const material = [
    "【这一周的日记】",
    ...diaries,
    "",
    "【这一周的对话摘录】",
    ...lines,
  ].join("\n");

  const answer = await llm
    .complete({
      messages: [
        { role: "system", content: WEEKLY_PROMPT },
        { role: "user", content: material.slice(0, 12_000) },
      ],
    })
    .catch(() => null);
  if (answer === null || answer.text.trim() === "") {
    return { written: false, reason: "模型没给出总结。" };
  }

  const { weekly, jsonText } = splitAnswer(answer.text);
  const changes: Partial<Ocean> = {};
  let why = "";
  if (jsonText !== null) {
    try {
      const parsed = JSON.parse(jsonText.trim()) as { ocean?: Record<string, number>; why?: string };
      for (const key of OCEAN_KEYS) {
        const delta = parsed.ocean?.[key];
        if (typeof delta === "number" && Number.isFinite(delta) && delta !== 0) {
          changes[key] = Number(clamp(delta, -MAX_WEEKLY_DELTA, MAX_WEEKLY_DELTA).toFixed(3));
        }
      }
      why = typeof parsed.why === "string" ? parsed.why.slice(0, 120) : "";
    } catch {
      // JSON 坏了就只留周记
    }
  }

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(now);
  const path = homePath(homeDir, `memory/weekly/${day}.md`);
  const changeLine =
    Object.keys(changes).length === 0
      ? "（这周人格没有调整。）"
      : "（这周： " +
        Object.entries(changes)
          .map(([key, delta]) => `${key} ${delta! > 0 ? "+" : ""}${delta}`)
          .join("，") +
        (why === "" ? "" : `；依据：${why}`) +
        "）";

  if (options.dryRun !== true) {
    await atomicWriteText(fs, path, `${weekly}\n\n${changeLine}\n`);

    if (Object.keys(changes).length > 0) {
      const { ocean } = await readPersonality(fs, homeDir);
      const next: Ocean = { ...ocean };
      for (const key of OCEAN_KEYS) {
        const delta = changes[key];
        if (delta === undefined) continue;
        next[key] = Number(clamp(next[key] + delta, 0.05, 0.95).toFixed(3));
      }
      let existing: Record<string, unknown> = {};
      try {
        existing = JSON.parse(await fs.readFile(homePath(homeDir, "personality.json"))) as Record<string, unknown>;
      } catch {
        existing = {};
      }
      await atomicWriteText(
        fs,
        homePath(homeDir, "personality.json"),
        `${JSON.stringify({ ...existing, ...next }, null, 2)}\n`,
      );
    }
  }

  return { written: true, path, text: weekly, changes, why };
}
