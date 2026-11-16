import {
  MAX_PRINCIPLES_IN_PROMPT,
  parsePrinciples,
  principlesForPrompt,
  renderPrinciples,
} from "@daughter/core";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { appendEventSafe } from "./event-id.js";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * `principles.md` —— 她相信的事。
 *
 * 注意：这张表在**受保护清单**里（她不能拿工具直接改）。
 * 但这不妨碍"她自己写"——她写的是**内容**：
 * 她在回复里说 `<记下>我不该抢话</记下>`，系统替她落盘。
 *
 * 为什么不让工具直写：她可以伪造一整份世界观，
 * 而纠正必须发生在**有人跟她说话的时候**。
 */

export async function readPrinciples(
  fs: FileSystemPort,
  homeDir: string,
): Promise<string[]> {
  const path = homePath(homeDir, HOME_PATHS.principles);
  if (!(await fs.exists(path))) return [];
  return parsePrinciples(await fs.readFile(path));
}

export interface AddPrinciplesResult {
  principles: string[];
  added: string[];
  /** 超上限被降级到账本的旧原则。 */
  demoted?: string[];
}

export async function addPrinciples(
  fs: FileSystemPort,
  homeDir: string,
  lessons: readonly string[],
): Promise<AddPrinciplesResult> {
  const current = await readPrinciples(fs, homeDir);
  const added: string[] = [];
  const next = [...current];
  const bare = (line: string): string =>
    line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");

  // 说过一次就记一次：同一句再说一遍，分量变重（写成「（×N）」）。
  // 这不是惩罚，是加深——她**自己**再写一遍，下次就更容易想起来。
  for (const lesson of lessons) {
    const text = lesson.trim();
    if (text === "") continue;

    const at = next.findIndex((line) => bare(line) === bare(text));
    if (at >= 0) {
      const old = next[at] ?? "";
      const matched = /（×(\d+)）/.exec(old);
      const times = (matched === null ? 1 : Number(matched[1])) + 1;
      next[at] = `${bare(old)}（×${times}）`;
      continue;
    }

    next.push(text);
    added.push(text);
  }

  const demoted: string[] = [];
  while (next.length > MAX_PRINCIPLES_IN_PROMPT) {
    const oldest = next.shift();
    if (oldest === undefined) break;
    demoted.push(oldest);
    await appendEventSafe(
      fs,
      homePath(homeDir, HOME_PATHS.events),
      { now: new Date(), timezone: "Asia/Shanghai" },
      (id, ts) => ({
        v: 1,
        id,
        ts,
        type: "note",
        source: "self",
        data: { kind: "principle", text: oldest, demoted: true },
      }),
    );
  }

  if (next.join("\n") === current.join("\n") && demoted.length === 0) {
    return { principles: current, added: [] };
  }

  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.principles),
    renderPrinciples(next),
  );

  return { principles: next, added, ...(demoted.length > 0 ? { demoted } : {}) };
}

/** 给对话回路用：取最近几条进人设。 */
export function forPrompt(principles: readonly string[]): string[] {
  return principlesForPrompt(principles, MAX_PRINCIPLES_IN_PROMPT);
}


/**
 * 她主动降级一条原则：从 principles.md 拿掉，写进账本（以后靠 recall 想起）。
 * match 支持：原文 / 原文片段 / 序号（从 1 开始）。
 */
export interface DemoteResult {
  demoted: string | null;
  principles: string[];
  candidates: string[];
}

export async function demotePrinciple(
  fs: FileSystemPort,
  homeDir: string,
  match: string,
): Promise<DemoteResult> {
  const current = await readPrinciples(fs, homeDir);
  const bare = (line: string): string => line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");
  const wanted = match.trim();
  let index = -1;

  if (/^\d+$/.test(wanted)) {
    const at = Number(wanted) - 1;
    if (at >= 0 && at < current.length) index = at;
  }
  if (index < 0) {
    index = current.findIndex((line) => bare(line) === bare(wanted));
  }
  if (index < 0) {
    index = current.findIndex((line) => bare(line).includes(bare(wanted)));
  }
  if (index < 0) {
    return { demoted: null, principles: current, candidates: current };
  }

  const removed = current[index] ?? "";
  const next = current.filter((_, i) => i !== index);
  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.principles),
    renderPrinciples(next),
  );
  await appendEventSafe(
    fs,
    homePath(homeDir, HOME_PATHS.events),
    { now: new Date(), timezone: "Asia/Shanghai" },
    (id, ts) => ({
      v: 1,
      id,
      ts,
      type: "note",
      source: "self",
      data: { kind: "principle", text: removed, demoted: true },
    }),
  );

  return { demoted: removed, principles: next, candidates: next };
}

export interface UpdatePrincipleResult {
  updated: string | null;
  replacement: string;
  principles: string[];
  candidates: string[];
}

/** 改写一条已经记下的原则：按原文/片段/序号找到它，换成新的说法。 */
export async function updatePrinciple(
  fs: FileSystemPort,
  homeDir: string,
  match: string,
  text: string,
): Promise<UpdatePrincipleResult> {
  const current = await readPrinciples(fs, homeDir);
  const bare = (line: string): string => line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");
  const wanted = match.trim();
  const nextText = text.trim().slice(0, 120);
  let index = -1;

  if (/^\d+$/.test(wanted)) {
    const at = Number(wanted) - 1;
    if (at >= 0 && at < current.length) index = at;
  }
  if (index < 0) index = current.findIndex((line) => bare(line) === bare(wanted));
  if (index < 0) index = current.findIndex((line) => bare(line).includes(bare(wanted)));
  if (index < 0 || nextText === "") {
    return { updated: null, replacement: nextText, principles: current, candidates: current };
  }

  const before = current[index] ?? "";
  const next = current.map((line, at) => (at === index ? nextText : line));
  await atomicWriteText(fs, homePath(homeDir, HOME_PATHS.principles), renderPrinciples(next));
  await appendEventSafe(
    fs,
    homePath(homeDir, HOME_PATHS.events),
    { now: new Date(), timezone: "Asia/Shanghai" },
    (id, ts) => ({
      v: 1,
      id,
      ts,
      type: "note",
      source: "self",
      data: { kind: "principle", text: before, updatedTo: nextText },
    }),
  );

  return { updated: before, replacement: nextText, principles: next, candidates: next };
}
