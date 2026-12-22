import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type MutablePersonaKey =
  | "principles"
  | "habits"
  | "important"
  | "personality"
  | "character"
  | "style"
  | "reflections"
  | "notesCatalog";

export interface MutablePersonaSection {
  key: MutablePersonaKey;
  title: string;
  body: string;
  hash: string;
}

export interface MutablePersonaSnapshot {
  sections: Record<MutablePersonaKey, MutablePersonaSection>;
  hashes: Record<MutablePersonaKey, string>;
}

function sha16(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

function safeReadUtf8(filePath: string): string {
  if (!existsSync(filePath)) return "";
  try {
    return readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return "";
  }
}

function parseBulletItems(markdown: string): string[] {
  const out: string[] = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("- ")) {
      const text = line.slice(2).trim();
      if (text !== "") out.push(text);
    }
  }
  return out;
}

function renderNumbered(items: readonly string[]): string {
  return items.map((item, idx) => `${idx + 1}. ${item}`).join("\n");
}

function readOceanText(homeDir: string): string {
  const raw = safeReadUtf8(join(homeDir, "personality.json")).trim();
  if (raw === "") return "";
  try {
    const parsed = JSON.parse(raw) as {
      ocean?: {
        openness?: number;
        conscientiousness?: number;
        extraversion?: number;
        agreeableness?: number;
        neuroticism?: number;
      };
    };
    const o = parsed.ocean;
    if (
      !o ||
      typeof o.openness !== "number" ||
      typeof o.conscientiousness !== "number" ||
      typeof o.extraversion !== "number" ||
      typeof o.agreeableness !== "number" ||
      typeof o.neuroticism !== "number"
    ) {
      return "";
    }
    return `开放性 ${o.openness.toFixed(2)}、尽责性 ${o.conscientiousness.toFixed(2)}、外向性 ${o.extraversion.toFixed(2)}、宜人性 ${o.agreeableness.toFixed(2)}、神经质 ${o.neuroticism.toFixed(2)}。`;
  } catch {
    return "";
  }
}

function readRecentReflectionsText(homeDir: string): string {
  const raw = safeReadUtf8(join(homeDir, "memory", "reflections.jsonl")).trim();
  if (raw === "") return "";
  const items: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    try {
      const parsed = JSON.parse(trimmed) as { day?: string; text?: string };
      if (typeof parsed.text === "string" && parsed.text.trim() !== "") {
        const day = typeof parsed.day === "string" && parsed.day !== "" ? `（${parsed.day}）` : "";
        items.push(`- ${day}${parsed.text.trim()}`);
      }
    } catch {
      // ignore bad jsonl line
    }
  }
  return items.slice(-5).join("\n");
}

/**
 * 读取 Solaris 全部「运行时可被她自己或爸爸动态修改」的人设与规矩段落。
 * 全程本地小文件同步读取，耗时 < 1ms。
 */
export function computeMutablePersonaSnapshot(homeDir: string): MutablePersonaSnapshot {
  const principles = parseBulletItems(safeReadUtf8(join(homeDir, "memory", "principles.md"))).slice(0, 10);
  const habits = parseBulletItems(safeReadUtf8(join(homeDir, "memory", "habits.md"))).slice(-15);
  const important = parseBulletItems(safeReadUtf8(join(homeDir, "memory", "important.md"))).slice(0, 20);
  const ocean = readOceanText(homeDir);
  const character = safeReadUtf8(join(homeDir, "character.md")).trim();
  const style = safeReadUtf8(join(homeDir, "style.md")).trim();
  const reflections = readRecentReflectionsText(homeDir);
  const notesCatalog = safeReadUtf8(join(homeDir, "room", "notes", "目录.md")).trim().slice(0, 1500);

  const entries: Array<[MutablePersonaKey, string, string]> = [
    ["principles", "我认下的原则（最新）", renderNumbered(principles)],
    ["habits", "我养成的习惯（最新）", renderNumbered(habits)],
    ["important", "我记着的重要的事（最新）", renderNumbered(important)],
    ["personality", "我现在的性格刻度（最新）", ocean],
    ["character", "我是谁：性格（最新）", character],
    ["style", "我怎么说话（最新）", style],
    ["reflections", "我最近发现的（最新）", reflections],
    ["notesCatalog", "我的笔记目录（最新）", notesCatalog],
  ];

  const sections = {} as Record<MutablePersonaKey, MutablePersonaSection>;
  const hashes = {} as Record<MutablePersonaKey, string>;
  for (const [key, title, body] of entries) {
    const hash = sha16(body);
    sections[key] = { key, title, body, hash };
    hashes[key] = hash;
  }
  return { sections, hashes };
}

/**
 * 对比当前磁盘人设与「当前 ACP 会话创建时的基线哈希」：
 * - 若未改动，返回空串（0 extra tokens，完全不打扰缓存）；
 * - 若原则 / 习惯 / 重要的事 / 性格 / 说话习惯 / 笔记目录任一项有改动，
 *   仅输出发生变化的那几段，作为本轮动态覆盖块，保证立刻生效且不中断会话。
 */
export function diffMutablePersonaOverlay(
  homeDir: string,
  baselineHashes: Readonly<Record<string, string>> | null | undefined,
): {
  changedKeys: MutablePersonaKey[];
  overlayText: string;
  currentHashes: Record<MutablePersonaKey, string>;
} {
  const snap = computeMutablePersonaSnapshot(homeDir);
  if (!baselineHashes || Object.keys(baselineHashes).length === 0) {
    return { changedKeys: [], overlayText: "", currentHashes: snap.hashes };
  }

  const changedKeys: MutablePersonaKey[] = [];
  const blocks: string[] = [];
  const order: MutablePersonaKey[] = [
    "principles",
    "habits",
    "important",
    "personality",
    "style",
    "character",
    "reflections",
    "notesCatalog",
  ];

  for (const key of order) {
    const sec = snap.sections[key];
    const baseHash = baselineHashes[key];
    if (baseHash !== undefined && baseHash === sec.hash) continue;
    if (baseHash === undefined && sec.body === "") continue;
    changedKeys.push(key);
    blocks.push(sec.body === "" ? `${sec.title}：（已清空）` : `${sec.title}：\n${sec.body}`);
  }

  if (blocks.length === 0) {
    return { changedKeys: [], overlayText: "", currentHashes: snap.hashes };
  }

  const overlayText = [
    "【人设与规矩实时更新（以下条目已改动，请以这里为准，覆盖本会话开头的旧版本）】",
    ...blocks,
  ].join("\n\n");

  return { changedKeys, overlayText, currentHashes: snap.hashes };
}
