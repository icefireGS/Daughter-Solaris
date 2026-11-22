/**
 * 群里**把消息递给她**的节流阀。
 *
 * 群是公共空间：不加约束，她会被每一条群消息叫起来，
 * 最后变成那个"每句都接"的机器人——比不说话更糟。
 *
 * 注意：限的是**投递/叫醒频率**，不是她说话的频率。
 * 消息已经递到她面前，回不回、回几条，是她自己的判断。
 *
 * 两道闸：
 *   1. 每小时最多递几次（总量）
 *   2. 两次投递之间至少隔多久（节奏）
 *
 * 都是**硬上限**，不是"建议"。
 */

export interface GroupRate {
  /** 每小时最多递几次。 */
  maxPerHour?: number;
  /** 两次投递之间至少隔几秒。 */
  minIntervalSec?: number;
}

export const DEFAULT_GROUP_RATE: Required<GroupRate> = {
  maxPerHour: 6,
  minIntervalSec: 45,
};

export interface TakeResult {
  allowed: boolean;
  /** 拒绝时离下一次能递还有多久（毫秒）。 */
  waitMs: number;
  /** 这个小时还能递几次。 */
  remaining: number;
}

/**
 * 一个群一个桶。**状态在内存里**——重启就清零。
 *
 * 这是刻意的：重启后她本来就是个"刚醒"的状态，
 * 不该带着上次的配额继续算。
 */
export class GroupLimiter {
  readonly #maxPerHour: number;
  readonly #minIntervalMs: number;
  #delivered: number[] = [];

  constructor(rate: GroupRate = {}) {
    this.#maxPerHour = rate.maxPerHour ?? DEFAULT_GROUP_RATE.maxPerHour;
    this.#minIntervalMs =
      (rate.minIntervalSec ?? DEFAULT_GROUP_RATE.minIntervalSec) * 1000;
  }

  /** 现在能不能递。能递就记一笔。 */
  takeDelivery(now: Date = new Date()): TakeResult {
    const result = this.canDeliver(now);
    if (!result.allowed) return result;

    this.#delivered.push(now.getTime());
    return {
      allowed: true,
      waitMs: 0,
      remaining: Math.max(0, this.#maxPerHour - this.#delivered.length),
    };
  }

  /** 能递吗？**只看不记**——决定要不要叫醒她之前不能扣配额。 */
  canDeliver(now: Date = new Date()): TakeResult {
    const at = now.getTime();
    this.#delivered = this.#delivered.filter((ts) => at - ts < 3600_000);

    const last = this.#delivered[this.#delivered.length - 1];
    const sinceLast = last === undefined ? Number.POSITIVE_INFINITY : at - last;

    if (this.#delivered.length >= this.#maxPerHour) {
      const oldest = this.#delivered[0] ?? at;
      return {
        allowed: false,
        waitMs: Math.max(0, 3600_000 - (at - oldest)),
        remaining: 0,
      };
    }

    if (sinceLast < this.#minIntervalMs) {
      return {
        allowed: false,
        waitMs: this.#minIntervalMs - sinceLast,
        remaining: this.#maxPerHour - this.#delivered.length,
      };
    }

    return {
      allowed: true,
      waitMs: 0,
      remaining: this.#maxPerHour - this.#delivered.length,
    };
  }

  /** 不递的时候也要能查还剩多少。 */
  peek(now: Date = new Date()): number {
    const at = now.getTime();
    const recent = this.#delivered.filter((ts) => at - ts < 3600_000);
    return Math.max(0, this.#maxPerHour - recent.length);
  }
}

/** 她选择不说话时输出的标记。**决定权在她**，系统只负责认这个标记。 */
export const SILENCE_MARKER = "<不回复>";

export function isSilence(reply: string): boolean {
  const text = reply.trim();
  return text === "" || text.includes(SILENCE_MARKER);
}
