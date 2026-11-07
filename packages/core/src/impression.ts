/**
 * 她对人攒下的印象。
 *
 * 见过几次、说过几句话，那是**流水**；"他说话很直，我不敢乱开玩笑"才是**认识**。
 * 没有这一层，她每次都从零开始——那等于把关于这个人的记忆删了一半。
 *
 * 和别的记忆一样：只写真的发生过的事，宁可不写，不编。
 */

export const IMPRESSION_OPEN = "<印象>";
export const IMPRESSION_CLOSE = "</印象>";

/** 一条印象最多这么长：一行，不是一个档案。 */
export const MAX_IMPRESSION_LENGTH = 80;

/** 一个人最多留这么多条。太多了她自己也不会读。 */
export const MAX_IMPRESSIONS = 20;

export interface ImpressionExtract {
  reply: string;
  impressions: string[];
}

export function extractImpression(raw: string): ImpressionExtract {
  const pattern = new RegExp(`${IMPRESSION_OPEN}([\\s\\S]*?)${IMPRESSION_CLOSE}`, "g");
  const impressions: string[] = [];

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).replace(/\s+/g, " ").trim().slice(0, MAX_IMPRESSION_LENGTH);
    if (text === "") return "";
    if (!impressions.includes(text)) impressions.push(text);
    return "";
  });

  return {
    reply: reply.replace(/\n{3,}/g, "\n\n").trim(),
    impressions: impressions.slice(0, 3),
  };
}
