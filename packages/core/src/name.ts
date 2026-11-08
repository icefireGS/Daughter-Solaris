/**
 * 他告诉我的名字。
 *
 * 平台给的名字（群名片/昵称）和她**被告诉的**名字是两回事：
 * 一个是别人看见的，一个是他自己说的。
 *
 * 我们不自作主张挑一个——把两个都给她，让她看场合用哪个。
 */

export const NAME_OPEN = "<名字>";
export const NAME_CLOSE = "</名字>";
export const MAX_NAME_LENGTH = 16;

export interface NameExtract {
  reply: string;
  /** 她记下来的名字（没有就是 undefined）。 */
  name?: string;
}

export function extractToldName(raw: string): NameExtract {
  // 模板字符串里的 \s 会被吞成 s，必须写成 \\s（这个坑踩过两次）
  const pattern = new RegExp(`${NAME_OPEN}([\\s\\S]*?)${NAME_CLOSE}`, "g");
  let name: string | undefined;

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
    if (text === "") return "";
    if (name === undefined) name = text;
    return "";
  });

  return {
    reply: reply.replace(/\n{3,}/g, "\n\n").trim(),
    ...(name === undefined ? {} : { name }),
  };
}
