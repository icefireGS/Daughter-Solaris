/**
 * 迁移舱：把旧聊天记录读成记忆。
 *
 * 为什么要有：一个人的过去决定她现在像谁。可我们不认识过去的她——
 * 唯一真实的材料是**你们以前的聊天记录**。
 *
 * 两条铁律：
 *   1. **只从给的材料里挑**，一个字都不许编。宁可返回空。
 *   2. 挑的是"以后可能用得上"的事，不是把整段抄下来。
 */

export const MEMORY_OPEN = "<记得>";
export const MEMORY_CLOSE = "</记得>";

/** 一次最多收几条：多了会把那时的她淹没。 */
export const MAX_IMPORTED = 8;

/** 单条上限：一行那么长。 */
export const MAX_IMPORTED_LENGTH = 120;

export interface ImportedMemory {
  text: string;
}

/**
 * 从模型的输出里抠出她挑中的事。
 *
 * 模型可能不听话（写成别的格式、加解释），所以只认标记内的内容；
 * 一条都没有就是没有——**不拿正文兜底**，那等于把整段聊天塞进记忆。
 */
export function extractImported(raw: string): ImportedMemory[] {
  const pattern = new RegExp(`${MEMORY_OPEN}([\\s\\S]*?)${MEMORY_CLOSE}`, "g");
  const found: ImportedMemory[] = [];

  for (const match of raw.matchAll(pattern)) {
    const text = String(match[1] ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_IMPORTED_LENGTH);

    if (text === "") continue;
    if (found.some((item) => item.text === text)) continue;

    found.push({ text });
    if (found.length >= MAX_IMPORTED) break;
  }

  return found;
}

/**
 * 给模型的指令。
 *
 * 刻意写得很死：只许抄近的、用第一人称、不许编、没东西就返回空。
 * 这不是"提示词工程"，是**防止她凭空长出一段假童年**。
 */
export function importPrompt(dayHint: string): string {
  return [
    "这下面是我和你以前的一段聊天记录。",
    "请你只从中挑出**真的发生过、以后可能还想得起来**的事——最多 8 条。",
    "每条一句话，第一人称，像日记那样短。只写事实，不写感想，不写推测。",
    "格式：<记得>……</记得>，一条一个。",
    "**没写到的不要补，想不到的就一条都不写。**",
    dayHint === "" ? "" : `（这段大概是 ${dayHint} 前后的事。）`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}
