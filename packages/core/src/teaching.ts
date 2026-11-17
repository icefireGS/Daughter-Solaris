/**
 * 教学：她怎么把"这次不对"变成"以后都这样"。
 *
 * 设计文档说这一步跑通，这个项目就成了。所以这里有一条硬规矩：
 *
 *   **原则必须是她说出来的，不是父亲的原话复制。**
 *
 * 所以机制不是"检测到父亲说'不对'就自动存一句"，而是：
 * 父亲纠正她 → 她自己决定要不要记 → 她用第一人称写一句 → 系统只负责收下。
 *
 * 她在回复里输出 `<记下>……</记下>`，就是她决定学了。
 */

export const TEACHING_OPEN = "<记下>";
export const TEACHING_CLOSE = "</记下>";

/** 一条原则最长多少字。太长的不是原则，是日记。 */
export const MAX_PRINCIPLE_LENGTH = 80;
/** 最多带几条进人设（文件可以更多）。 */
export const MAX_PRINCIPLES_IN_PROMPT = 10;

export interface TeachingExtract {
  /** 去掉标记之后，真正发出去的话。 */
  reply: string;
  /** 她这次决定记下的原则（可能为空）。 */
  lessons: string[];
  /** 她写了但没收下的（太长、空、重复），用来给她自己看。 */
  rejected: string[];
}

export function extractTeaching(
  raw: string,
  existing: readonly string[] = [],
): TeachingExtract {
  const lessons: string[] = [];
  const rejected: string[] = [];

  const seen = new Set(existing.map(normalize));
  let reply = raw;

  const pattern = new RegExp(
    `${escape(TEACHING_OPEN)}([\\s\\S]*?)${escape(TEACHING_CLOSE)}`,
    "g",
  );

  reply = reply.replace(pattern, (_match, body: string) => {
    for (const line of String(body).split("\n")) {
      const text = line.replace(/^[-*·]\s*/, "").trim();
      if (text === "") continue;

      if (text.length > MAX_PRINCIPLE_LENGTH) {
        rejected.push(text);
        continue;
      }
      if (seen.has(normalize(text))) continue;

      seen.add(normalize(text));
      lessons.push(text);
    }
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), lessons, rejected };
}

/** 从 principles.md 里读出来。只有 `- ` 开头的行算数。 */
export function parsePrinciples(markdown: string): string[] {
  return markdown
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim())
    .filter((line) => line !== "" && !line.startsWith("（"));
}

/** 写回 principles.md。她在前面，父亲能看到。 */
export function renderPrinciples(principles: readonly string[]): string {
  if (principles.length === 0) {
    return "# 我相信的事\n\n（还空着。她会在经历一些事之后，自己往这里写。）\n";
  }

  return `# 我相信的事\n\n${principles.map((line) => `- ${line}`).join("\n")}\n`;
}

/**
 * 带进人设的那几条。
 *
 * 取**最后写下的**几条：她最近学到的东西，比三个月前的更该影响她。
 */
export function principlesForPrompt(
  principles: readonly string[],
  max = MAX_PRINCIPLES_IN_PROMPT,
): string[] {
  return principles.slice(-max);
}

/** 她养成的习惯，最多带 15 条进提示词。 */
export const MAX_HABITS_IN_PROMPT = 15;
/** 重要的事：每轮都在，最多 20 条。 */
export const MAX_IMPORTANT_IN_PROMPT = 20;

/** 从 habits.md 里读出来。和原则一样，只认 `- ` 开头的行。 */
export function parseHabits(markdown: string): string[] {
  return parsePrinciples(markdown);
}

/** 写回 habits.md。 */
export function renderHabits(habits: readonly string[]): string {
  if (habits.length === 0) {
    return "# 我养成的习惯\n\n（还空着。她会在每天写日记的时候，自己总结。）\n";
  }
  return `# 我养成的习惯\n\n${habits.map((line) => `- ${line}`).join("\n")}\n`;
}

/** 带进人设的习惯：取最近写下的，最多 15 条。 */
export function habitsForPrompt(
  habits: readonly string[],
  max = MAX_HABITS_IN_PROMPT,
): string[] {
  return habits.slice(-max);
}

function normalize(text: string): string {
  return text.replace(/\s+/g, "").replace(/[。！？!?]+$/g, "");
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
