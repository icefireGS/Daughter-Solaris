/**
 * 她要用一个做法。
 *
 *   <用>bili-search</用>
 *
 * 提示词里只有技能索引（名字 + 什么时候用），
 * 她写了这一句，才把那份 SKILL.md 的正文读出来——
 * 这就是"渐进披露"：技能再多也撑不爆提示词。
 */

export const USE_OPEN = "<用>";
export const USE_CLOSE = "</用>";

export interface UseRequest {
  reply: string;
  /** 她要用的那个做法。 */
  name: string | null;
}

export function extractUse(raw: string): UseRequest {
  // 模板字符串里的 \s 会被吞成 s（踩过三次），这里用正则字面量最稳
  const pattern = /<用>([\s\S]*?)<\/用>/g;
  let name: string | null = null;

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).replace(/\s+/g, "").trim();
    if (text !== "" && name === null) name = text.slice(0, 40);
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), name };
}
