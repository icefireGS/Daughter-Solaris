/**
 * 技能（L3）：做过的事提炼成"以后遇到这种情况这么做"。
 *
 * 依据 docs/learning.md 和 Anthropic Agent Skills 的形态：
 * **每个技能是一个文件夹**，里面一份 SKILL.md。
 *
 * 提示词里只放"名字 + 什么时候用"（渐进披露），
 * 她写 <用>名字</用> 才把全文读出来。
 * 这样技能再多也撑不爆提示词。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface SkillSummary {
  name: string;
  /** candidate = 还没转正（她自己认了才算）。 */
  status?: string;
  /** 什么时候用——从 SKILL.md 的 front matter 里读。 */
  when: string;
  /** 文件路径。 */
  path: string;
}

/** SKILL.md 的头部约定：
 *  ```
 *  ---
 *  name: bili-search
 *  when: 想找 B站 上有没有某个东西的时候
 *  ---
 *  正文（怎么做）
 *  ```
 */
export function parseSkill(text: string, fallbackName: string): { name: string; when: string; body: string } {
  const front = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(text);
  if (front === null) {
    return { name: fallbackName, when: "", body: text.trim() };
  }

  const meta: Record<string, string> = {};
  for (const line of (front[1] ?? "").split("\n")) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }

  return {
    name: meta["name"] ?? fallbackName,
    when: meta["when"] ?? "",
    body: (front[2] ?? "").trim(),
  };
}

/** 列出所有技能（只读头部，不读正文）。 */
export function listSkills(skillsDir: string): SkillSummary[] {
  if (!existsSync(skillsDir)) return [];

  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const file = join(skillsDir, entry.name, "SKILL.md");
      if (!existsSync(file)) return [];
      try {
        const parsed = parseSkill(readFileSync(file, "utf8"), entry.name);
        const status = /status:s*(w+)/.exec(readFileSync(file, "utf8"))?.[1];
        return [{ name: parsed.name, when: parsed.when, path: file, ...(status === undefined ? {} : { status }) }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** 读全文（她写 <用>名字</用> 的时候才调）。 */
export function readSkill(skillsDir: string, name: string): string | null {
  const file = join(skillsDir, name, "SKILL.md");
  if (!existsSync(file)) return null;
  try {
    return parseSkill(readFileSync(file, "utf8"), name).body;
  } catch {
    return null;
  }
}

/** 渲染进提示词的那几行（只有索引）。 */
export function renderSkillIndex(skills: readonly SkillSummary[]): string | null {
  if (skills.length === 0) return null;
  const lines = skills.map((skill) => {
    const mark = skill.status === "candidate" ? "（候选）" : "";
    return skill.when === "" ? `- ${skill.name}${mark}` : `- ${skill.name}${mark}：${skill.when}`;
  });
  return ["我会的做法（要用就写 <用>名字</用>）：", ...lines].join("\n");
}
