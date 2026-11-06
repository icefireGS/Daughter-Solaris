import {
  MAX_PRINCIPLES_IN_PROMPT,
  parsePrinciples,
  principlesForPrompt,
  renderPrinciples,
} from "@daughter/core";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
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
}

export async function addPrinciples(
  fs: FileSystemPort,
  homeDir: string,
  lessons: readonly string[],
): Promise<AddPrinciplesResult> {
  const current = await readPrinciples(fs, homeDir);
  const existing = new Set(current.map((line) => line.replace(/\s+/g, "")));

  const added: string[] = [];
  for (const lesson of lessons) {
    const text = lesson.trim();
    if (text === "") continue;
    if (existing.has(text.replace(/\s+/g, ""))) continue;
    existing.add(text.replace(/\s+/g, ""));
    added.push(text);
  }

  if (added.length === 0) return { principles: current, added: [] };

  const next = [...current, ...added];
  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.principles),
    renderPrinciples(next),
  );

  return { principles: next, added };
}

/** 给对话回路用：取最近几条进人设。 */
export function forPrompt(principles: readonly string[]): string[] {
  return principlesForPrompt(principles, MAX_PRINCIPLES_IN_PROMPT);
}
