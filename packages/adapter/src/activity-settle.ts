/**
 * 活动结算的节奏：评估器给出的总变化不变，只是不一次砸进去。
 *
 * - 愉悦：两个方向都平滑（沿用原来的做法）。
 * - 负面方向：焦虑/烦躁/孤独往上、安心往下，同样平滑。
 *   之前只有正向愉悦有节流，负面整笔当场落下，健康曲线会出台阶。
 * - 正面方向的其余维度（焦虑下降、安心上升等）照旧当场落。
 *
 * 只改节奏，不改总量；也不判断“该不该烦”——那是评估器按事实给的。
 */

export type ActivityEmotionKey = "valence" | "energy" | "anxiety" | "irritation" | "loneliness" | "security";

/** 一次结算当场落下的上限（每个维度）。 */
export const ACTIVITY_IMMEDIATE = 0.06;
/** 剩余部分每分钟滴入的量（每个维度）。 */
export const ACTIVITY_PER_MIN = 0.012;

/** 负面方向：+1 表示往上是负面，-1 表示往下是负面。 */
const NEGATIVE_DIRECTION: Partial<Record<ActivityEmotionKey, 1 | -1>> = {
  anxiety: 1,
  irritation: 1,
  loneliness: 1,
  security: -1,
};

export type PendingActivity = Partial<Record<ActivityEmotionKey, number>>;

function shouldSmooth(key: ActivityEmotionKey, delta: number): boolean {
  if (Math.abs(delta) <= ACTIVITY_IMMEDIATE) return false;
  if (key === "valence") return true;
  const dir = NEGATIVE_DIRECTION[key];
  return dir !== undefined && Math.sign(delta) === dir;
}

/** 把一次结算拆成“当场落下”和“之后滴入”两部分。 */
export function splitActivityEmotion(emotion: Readonly<Record<string, number>>): {
  immediate: Record<string, number>;
  deferred: PendingActivity;
} {
  const immediate: Record<string, number> = { ...emotion };
  const deferred: PendingActivity = {};
  for (const [rawKey, value] of Object.entries(emotion)) {
    const key = rawKey as ActivityEmotionKey;
    const delta = Number(value);
    if (!Number.isFinite(delta) || !shouldSmooth(key, delta)) continue;
    const now = Math.sign(delta) * ACTIVITY_IMMEDIATE;
    immediate[key] = now;
    deferred[key] = delta - now;
  }
  return { immediate, deferred };
}

/** 合并新的待滴入量。 */
export function addPending(pending: PendingActivity, more: PendingActivity): PendingActivity {
  const next: PendingActivity = { ...pending };
  for (const [key, value] of Object.entries(more) as Array<[ActivityEmotionKey, number]>) {
    next[key] = (next[key] ?? 0) + value;
  }
  return next;
}

/** 按经过的分钟数算出这一拍要滴入的量和剩余量；单拍封顶 2 倍步长，避免睡醒/长间隔后一拍砸出台阶。 */
export function drainPending(
  pending: PendingActivity,
  elapsedMinutes: number,
): { deltas: PendingActivity; remaining: PendingActivity } {
  const deltas: PendingActivity = {};
  const remaining: PendingActivity = {};
  if (!(elapsedMinutes > 0)) return { deltas, remaining: { ...pending } };
  const budget = Math.min(
    ACTIVITY_PER_MIN * 2,
    Math.max(ACTIVITY_PER_MIN, ACTIVITY_PER_MIN * elapsedMinutes),
  );
  for (const [key, value] of Object.entries(pending) as Array<[ActivityEmotionKey, number]>) {
    if (!Number.isFinite(value) || Math.abs(value) < 1e-4) continue;
    const step = Math.sign(value) * Math.min(Math.abs(value), budget);
    deltas[key] = step;
    const left = value - step;
    if (Math.abs(left) >= 1e-4) remaining[key] = left;
  }
  return { deltas, remaining };
}

export function hasPending(pending: PendingActivity): boolean {
  return Object.values(pending).some((v) => v !== undefined && Math.abs(v) >= 1e-4);
}

// —— 观察用：评估理由和数值方向对不上时记一笔，不拦截 ——

const POSITIVE_WHY = /解决|成功|搞定|修好|缓解|安心|愉悦|开心|resolved|success|fixed/i;
const CONTRAST_WHY = /但|却|然而|失败|受阻|挫折|无法|不能|没能|but|fail|unable/i;
/** 焦虑+烦躁的上升合计达到这个值才算“大额负面”。 */
export const MISMATCH_NEGATIVE_TOTAL = 0.15;

/**
 * 理由读起来是正面结果（且没有转折/失败字样），数值却给了大额负面时返回明细；否则 null。
 * 只用于日志观察。
 */
export function appraisalMismatch(
  why: string,
  emotion: Readonly<Record<string, number>>,
): { negativeTotal: number } | null {
  if (!POSITIVE_WHY.test(why) || CONTRAST_WHY.test(why)) return null;
  const up = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const negativeTotal = up(emotion["irritation"]) + up(emotion["anxiety"]);
  return negativeTotal >= MISMATCH_NEGATIVE_TOTAL ? { negativeTotal } : null;
}
