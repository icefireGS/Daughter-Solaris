/**
 * 从一句话里看能确定什么关于"这个人"的事实。
 *
 * **关系不在这里判断。** "我是你爸""我是你妈"可能是玩笑，
 * 谁来都得她自己判断（她写 `<关系>爸</关系>` 才算）。
 *
 * 这里只认一种：他明确说自己叫什么。
 *   "叫我老王" → 自称：老王
 *
 * 其余一律返回空——宁可漏，不要替她判断。
 */

export interface ObservedFacts {
  /** 他自称什么。 */
  selfCall?: string[];
}

export function observePersonFacts(text: string): ObservedFacts {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean === "") return {};

  // 只有"叫我X"这种明确的自称，不碰"我是你爸"这类关系描述
  const nick = /(?:叫我|管我叫|喊我)([\u4e00-\u9fa5A-Za-z0-9]{1,8})/.exec(clean);
  if (nick === null) return {};

  const call = nick[1];
  return call === undefined || call === "" ? {} : { selfCall: [call] };
}
