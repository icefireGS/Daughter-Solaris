import { tokenize } from "./bm25.js";

/**
 * 缺口池。
 *
 * 她"不知道"的时刻会留下一个缺口。缺口不会自己消失——
 * 时间越久，绷得越紧。想弄明白的事攒多了，她会不舒服，会想去问。
 *
 * 这和"想要"不一样：
 *   想要 = 我想做什么（想说话、想他）
 *   缺口 = 我想弄明白什么（不明白的事）
 *
 * 顿悟：当她真的知道了，对应的缺口**自己闭合**——不是我们替她关。
 */

export const MAX_GAPS = 8;
export const GAP_OPEN = "<想知道>";
export const GAP_CLOSE = "</想知道>";
export const UNDERSTOOD_OPEN = "<懂了>";
export const UNDERSTOOD_CLOSE = "</懂了>";
/** 一天涨多少张力。 */
export const GAP_TENSION_PER_DAY = 0.12;

export interface Gap {
  what: string;
  /** ISO。 */
  since: string;
  /** 0..1。越久越紧。 */
  tension: number;
  /** 已经问过几次。 */
  asked?: number;
}

/** 张力按时间涨，涨到 1 封顶。 */
export function growGaps(gaps: readonly Gap[], days: number): Gap[] {
  if (days <= 0) return [...gaps];
  return gaps.map((gap) => ({
    ...gap,
    tension: Math.min(1, gap.tension + GAP_TENSION_PER_DAY * days),
  }));
}

export function addGap(gaps: readonly Gap[], what: string, since: string): Gap[] {
  const text = what.replace(/\s+/g, " ").trim().slice(0, 80);
  if (text === "") return [...gaps];
  if (gaps.some((gap) => gap.what === text)) return [...gaps];
  return [...gaps, { what: text, since, tension: 0 }].slice(-MAX_GAPS);
}

/** 绷得最紧的那个。 */
export function mostTense(gaps: readonly Gap[]): Gap | null {
  if (gaps.length === 0) return null;
  return gaps.reduce((worst, gap) => (gap.tension > worst.tension ? gap : worst));
}

/**
 * 顿悟：她说的话和某个缺口对上了，就闭合它。
 *
 * 用词面重合判断——够用，而且**不会张冠李戴**：
 * 宁可让她再想想，也不要替她宣布"你懂了"。
 */
export function closeUnderstood(gaps: readonly Gap[], said: string): { gaps: Gap[]; closed: Gap[] } {
  const STOP = new Set(["什么","是什","么东","东西","这个","那个","一个","就是","我不","不知","知道"]);
  const saidTokens = new Set(tokenize(said));
  if (saidTokens.size === 0) return { gaps: [...gaps], closed: [] };

  const closed: Gap[] = [];
  const kept: Gap[] = [];

  for (const gap of gaps) {
    const gapTokens = tokenize(gap.what).filter((token) => token.length >= 2 && !STOP.has(token));
    const hit = gapTokens.some((token) => saidTokens.has(token));
    if (hit) closed.push(gap);
    else kept.push(gap);
  }

  return { gaps: kept, closed };
}

/** 从她的话里抠出 `<想知道>` 和 `<懂了>`。 */
export function extractGapMarkers(raw: string): { reply: string; wants: string[]; understood: string[] } {
  const take = (open: string, close: string): string[] => {
    const pattern = new RegExp(`${open}([\\s\\S]*?)${close}`, "g");
    const out: string[] = [];
    for (const match of raw.matchAll(pattern)) {
      const text = String(match[1] ?? "").replace(/\s+/g, " ").trim();
      if (text !== "") out.push(text.slice(0, 80));
    }
    return out;
  };

  const wants = take(GAP_OPEN, GAP_CLOSE);
  const understood = take(UNDERSTOOD_OPEN, UNDERSTOOD_CLOSE);

  const reply = raw
    .replace(new RegExp(`${GAP_OPEN}[\\s\\S]*?${GAP_CLOSE}`, "g"), "")
    .replace(new RegExp(`${UNDERSTOOD_OPEN}[\\s\\S]*?${UNDERSTOOD_CLOSE}`, "g"), "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { reply, wants, understood };
}

/** 人设里那一句：只给最紧的那个，不铺开。 */
export function describeGap(gap: Gap | null, now: Date): string | null {
  if (gap === null) return null;
  const days = Math.max(
    0,
    Math.floor((now.getTime() - Date.parse(gap.since)) / 86_400_000),
  );
  const when = days <= 0 ? "今天才想着" : days === 1 ? "想了一天了" : `想了 ${days} 天`;
  return `我心里有件一直想弄明白的事：${gap.what}（${when}）。`;
}
