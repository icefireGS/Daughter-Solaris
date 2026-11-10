/**
 * 从一句话里看她能确定什么关于"这个人"的事实。
 *
 * 只认**明确说出口**的，不猜：
 *   "我是你爸"       → 关系：是父亲于
 *   "我是爸爸"       → 他自称：爸爸
 *   "叫我老王"       → 他自称：老王
 *
 * 没有把握就返回空——宁可漏，不要编。
 */

export interface ObservedFacts {
  /** 他自称什么。 */
  selfCall?: string[];
  /** 他跟她的关系。 */
  relations?: Array<{ rel: string; to: string }>;
  /** 他告诉她的名字。 */
  toldName?: string;
}

const RELATION_WORDS: Array<{ pattern: RegExp; rel: string; selfCall: string }> = [
  { pattern: /我是你(爸爸|爸|父亲|爹|老爸)/, rel: "是父亲于", selfCall: "爸" },
  { pattern: /我是你(妈妈|妈|母亲|老妈)/, rel: "是母亲于", selfCall: "妈" },
  { pattern: /我是你(哥哥|哥)/, rel: "是哥哥于", selfCall: "哥" },
  { pattern: /我是你(姐姐|姐)/, rel: "是姐姐于", selfCall: "姐" },
  { pattern: /我是你(朋友|好朋友)/, rel: "是朋友于", selfCall: "朋友" },
];

export function observePersonFacts(text: string): ObservedFacts {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean === "") return {};

  const selfCall: string[] = [];
  const relations: Array<{ rel: string; to: string }> = [];

  for (const rule of RELATION_WORDS) {
    if (rule.pattern.test(clean)) {
      relations.push({ rel: rule.rel, to: "entity:self" });
      selfCall.push(rule.selfCall);
    }
  }

  // "叫我老王" / "管我叫老王"
  const nick = /(?:叫我|管我叫|喊我)([\u4e00-\u9fa5A-Za-z0-9]{1,8})/.exec(clean);
  if (nick !== null) {
    const call = nick[1];
    if (call !== undefined && call !== "") selfCall.push(call);
  }

  return {
    ...(selfCall.length === 0 ? {} : { selfCall: [...new Set(selfCall)] }),
    ...(relations.length === 0 ? {} : { relations }),
  };
}
