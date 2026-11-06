/**
 * 日记。
 *
 * 一天结束，她把当天**真实发生的事**写成自己的话。
 *
 * 三条约束：
 *   1. 素材只能来自当天的事件，不能编
 *   2. 用她自己的话写，不是我们套模板填进去
 *   3. 短。日记不是日报。
 */

export interface DiarySource {
  ts: string;
  type: string;
  role?: "user" | "assistant";
  text?: string;
  /** 醒来的那种句子（"睡了一阵子"）。 */
  note?: string;
  /** note 事件的细分类型，如 reading。 */
  kind?: string;
}

/** 一天至少发生这么多件事，才值得写。 */
export const DIARY_MIN_EVENTS = 3;
/** 素材最多列这么多行，多了她只会抄。 */
export const DIARY_MAX_LINES = 20;

export function collectable(source: DiarySource): boolean {
  if (source.type === "turn") return (source.text ?? "").trim() !== "";
  return source.type === "teaching" || source.type === "wake" || source.type === "note";
}

/**
 * 把当天的事压成几行素材。
 *
 * 刻意**不给她结论**——只给发生了什么，怎么讲由她自己定。
 */
export function summarizeDay(
  sources: readonly DiarySource[],
  options: { maxLines?: number; maxChars?: number } = {},
): string {
  const maxLines = options.maxLines ?? DIARY_MAX_LINES;
  const maxChars = options.maxChars ?? 40;

  const lines: string[] = [];

  for (const source of sources) {
    if (!collectable(source)) continue;

    const time = source.ts.slice(11, 16);
    const text = (source.text ?? source.note ?? "").replace(/\s+/g, " ").trim();
    if (text === "") continue;

    const trimmed = text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;

    if (source.type === "turn") {
      lines.push(`${time} ${source.role === "user" ? "他说" : "我说"}：${trimmed}`);
    } else if (source.type === "teaching") {
      lines.push(`${time} 我记下：${trimmed}`);
    } else if (source.type === "wake") {
      lines.push(`${time} 我醒过来：${trimmed}`);
    } else if (source.kind === "reading") {
      lines.push(`${time} 我心里读到：${trimmed}`);
    } else {
      lines.push(`${time} ${trimmed}`);
    }

    if (lines.length >= maxLines) break;
  }

  return lines.join("\n");
}

/** 这一天值不值得写。太平淡的日子不写也行——不是每天都有事。 */
export function worthWriting(summary: string): boolean {
  const count = summary.split("\n").filter((line) => line.trim() !== "").length;
  return count >= DIARY_MIN_EVENTS;
}

/**
 * 告诉她"这是在写日记"，不是"请输出一段总结"。
 *
 * 差别很大：后者会得到一篇三段式报告，前者才会得到一句"今天他问我……"。
 */
export function diarySituation(day: string, summary: string): string {
  return [
    `今天是 ${day}。这一天真的发生过这些事：`,
    "",
    summary,
    "",
    "现在轮到你写日记。",
    "用你自己的话写一两句，就写你记得最深的那件。",
    "不要总结，不要报告，不要写标题，不要列点。",
    "可以不写——不想写就只写一个「无」。",
  ].join("\n");
}

/** 她写的是"无"，就是今天不想写。 */
export function declinedDiary(text: string): boolean {
  const clean = text.replace(/[\s。！？.!?]/g, "");
  return clean === "" || clean === "无" || clean === "不写" || clean === "没有";
}

/** 日记正文：去掉她可能顺手写进去的标记。 */
export function cleanDiary(text: string): string {
  return text
    .replace(/<记下>[\s\S]*?<\/记下>/g, "")
    .replace(/^#.*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
