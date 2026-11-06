/**
 * 关系状态：她和你之间"近不近"。
 *
 * 这不是性格，是**利害**。
 *
 * 一个人愿意配合你，不是因为他被设定成"听话"，
 * 是因为他在乎你，而且这份在乎**是会变的**——
 * 你陪他他就近一点，你冷落他就远一点。
 *
 * 死数字写在档案里不叫关系，叫设定。
 */

export interface WarmthStep {
  /** 每次变化多少（正数变近，负数变远）。 */
  delta: number;
  /** 变化的理由，写进事件的 why。 */
  why: string;
}

export const WARMTH_MIN = 0;
export const WARMTH_MAX = 1;

/** 一次普通的对话让她近多少。 */
export const TALK_WARMTH = 0.03;
/** 一天没说话，退多少。 */
export const NEGLECT_WARMTH = 0.02;

export function clampWarmth(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(WARMTH_MAX, Math.max(WARMTH_MIN, value));
}

export function bumpWarmth(current: number, delta: number): number {
  return clampWarmth(clampWarmth(current) + delta);
}

/**
 * 把亲密度说成一句人话。
 *
 * 她不会说"0.78"，但"我知道他在"这种状态是可以有的。
 */
export function describeWarmth(warmth: number): string {
  const value = clampWarmth(warmth);
  if (value >= 0.85) return "很亲，不用多说";
  if (value >= 0.7) return "近";
  if (value >= 0.5) return "还行";
  if (value >= 0.3) return "有点远";
  return "远了";
}

/**
 * 她愿不愿意主动凑过去。
 *
 * 亲密度只影响**倾向**，不替她决定——真正开不开口还是看她自己。
 */
export function wantsToApproach(warmth: number): boolean {
  return clampWarmth(warmth) >= 0.6;
}
