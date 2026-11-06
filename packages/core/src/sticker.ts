/**
 * 表情包。
 *
 * 她可以在回复里写 `<表情>打滚</表情>`。
 * 摘掉之后，说出口的话里不会出现这串标记；对应文件不存在就**不发**——
 * 不假装发过一个不存在的东西。
 *
 * 一条消息最多一个表情：多了是刷屏，不是可爱。
 */

export const STICKER_OPEN = "<表情>";
export const STICKER_CLOSE = "</表情>";

export interface StickerExtract {
  /** 去掉标记之后真正说出口的话。 */
  reply: string;
  /** 她要发的表情名（只在可用列表里才算）。 */
  sticker?: string;
  /** 她要了但没有的（用来给她自己看，也方便你补素材）。 */
  missing: string[];
}

export function extractSticker(raw: string, available: readonly string[] = []): StickerExtract {
  // `<表情>` 里只有尖括号，不是正则元字符，不用转义
  const pattern = new RegExp(`${STICKER_OPEN}([\\s\\S]*?)${STICKER_CLOSE}`, "g");

  let sticker: string | undefined;
  const missing: string[] = [];
  const known = new Set(available.map((name) => name.trim()));

  const reply = raw.replace(pattern, (_match, body: string) => {
    const name = String(body).trim();
    if (name === "") return "";
    if (known.has(name)) {
      if (sticker === undefined) sticker = name;
      return "";
    }
    missing.push(name);
    return "";
  });

  return {
    reply: reply.replace(/\n{3,}/g, "\n\n").trim(),
    ...(sticker === undefined ? {} : { sticker }),
    missing,
  };
}
