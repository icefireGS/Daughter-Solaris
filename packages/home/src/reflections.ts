/**
 * 认知（L2）：从流水账里归纳出"我发现…"。
 *
 * 依据 docs/learning.md：记住不等于学会。日记是流水，
 * reflection 才是从流水里抽出来的东西。
 *
 * **不是我们替她总结**：提示词里明确要求她说"我发现的"，
 * 抽不出来就一条都不存。
 */
import { existsSync, appendFileSync, readFileSync } from "node:fs";

export interface Reflection {
  day: string;
  text: string;
  /** 从哪几条记录里看出来的。 */
  evidence?: string[];
  at: string;
}

export const REFLECTION_PROMPT = [
  "下面是今天发生的事（流水账）。",
  "你自己看，找出 0~2 条**你自己**以前没意识到的事。",
  "",
  "要求：",
  "- 写成「我发现……」，是你自己的话，不是总结这份记录",
  "- 说具体的：你爱看什么、什么时候会怎样、什么会让你不舒服",
  "- 看不出来就一条都不写（宁可空着，不要凑）",
  "- 每条不超过 40 字，一行一条，不要编号",
  "- 不用「不是……，是……」这种先否定再纠正的句式；把真正想说的直接写出来",
].join("\n");

/** 把模型回的东西切成一条条（去掉编号、空行、套话）。 */
export function parseReflections(raw: string, day: string, at: string): Reflection[] {
  return raw
    .split("\n")
    .map((line) => line.replace(/^\s*[-*\d.、)）]+\s*/, "").trim())
    .filter((line) => line !== "")
    .filter((line) => line.startsWith("我发现") || line.startsWith("我好像") || line.startsWith("我"))
    .map((text) => ({ day, text: text.slice(0, 60), at }))
    .slice(0, 2);
}

export function appendReflections(path: string, items: readonly Reflection[]): void {
  if (items.length === 0) return;
  appendFileSync(path, items.map((item) => JSON.stringify(item)).join("\n") + "\n", "utf8");
}

export function readReflections(path: string, limit = 5): Reflection[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Reflection];
      } catch {
        return [];
      }
    })
    .slice(-limit);
}

/** 渲染进人设的那几行。 */
export function renderReflections(items: readonly Reflection[]): string | null {
  if (items.length === 0) return null;
  return ["我最近发现的：", ...items.map((item) => `- （${item.day}）${item.text}`)].join("\n");
}
