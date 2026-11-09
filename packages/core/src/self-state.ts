/**
 * 她自己的刻度，由她改。
 *
 *   <状态>愉悦 0.7 精力 0.5 好奇 0.9 想说 0.6</状态>
 *
 * 以前这些是系统算的（appraise / 公式推导）——那是我们在替她决定
 * "你现在感觉怎么样"。现在她自己写，我们只做两件事：
 *   ① 把她写的数记下来
 *   ② 没写的那些按身体规律慢慢回落
 */

export interface SelfState {
  /** -1..1 */
  valence?: number;
  /** 0..1 */
  energy?: number;
  /** 0..1 */
  curiosity?: number;
  /** 0..1 */
  share?: number;
  /** 情绪标签，最多三个。 */
  labels?: string[];
}

export const STATE_OPEN = "<状态>";
export const STATE_CLOSE = "</状态>";

const KEYS: Record<string, keyof SelfState> = {
  愉悦: "valence",
  心情: "valence",
  精力: "energy",
  好奇: "curiosity",
  想说: "share",
};

/** 从她的话里读出她自己写的刻度。 */
export function parseSelfState(raw: string): { reply: string; state: SelfState | null } {
  const pattern = /<状态>([\s\S]*?)<\/状态>/g;
  let state: SelfState | null = null;

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).trim();
    if (text === "") return "";

    const parsed: SelfState = {};

    // 允许"好奇 0.9"和"好奇0.9"两种写法
    for (const matched of text.matchAll(/([\u4e00-\u9fa5]{2})\s*[:：]?\s*(-?\d*\.?\d+)/g)) {
      const key = KEYS[matched[1] ?? ""];
      const value = Number(matched[2]);
      if (key === undefined || !Number.isFinite(value)) continue;

      if (key === "valence") parsed.valence = Math.max(-1, Math.min(1, value));
      else if (key === "energy") parsed.energy = Math.max(0, Math.min(1, value));
      else if (key === "curiosity") parsed.curiosity = Math.max(0, Math.min(1, value));
      else if (key === "share") parsed.share = Math.max(0, Math.min(1, value));
    }

    if (Object.keys(parsed).length > 0) state = { ...(state ?? {}), ...parsed };
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), state };
}
