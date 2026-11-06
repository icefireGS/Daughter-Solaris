/**
 * 她在群里说话的节流阀。
 *
 * 群是公共空间：一条消息可能有三个人在等回应。不加约束，
 * 她会变成那个"每句都接"的机器人——比不说话更糟。
 *
 * 两道闸：
 *   1. 每小时最多说几句（总量）
 *   2. 两句之间至少隔多久（节奏）
 *
 * 都是**硬上限**，不是"建议"。超过就不说，不降级成半句话。
 */

export interface GroupRate {
  /** 每小时最多说几句。 */
  maxPerHour?: number;
  /** 两句之间至少隔几秒。 */
  minIntervalSec?: number;
}

export const DEFAULT_GROUP_RATE: Required<GroupRate> = {
  maxPerHour: 6,
  minIntervalSec: 45,
};

export interface TakeResult {
  allowed: boolean;
  /** 拒绝时离下一次能说还有多久（毫秒）。 */
  waitMs: number;
  /** 这个小时还剩几句。 */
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
  #sent: number[] = [];

  constructor(rate: GroupRate = {}) {
    this.#maxPerHour = rate.maxPerHour ?? DEFAULT_GROUP_RATE.maxPerHour;
    this.#minIntervalMs =
      (rate.minIntervalSec ?? DEFAULT_GROUP_RATE.minIntervalSec) * 1000;
  }

  /** 现在能不能说。能说就记一笔。 */
  tryTake(now: Date = new Date()): TakeResult {
    const result = this.canSpeak(now);
    if (!result.allowed) return result;

    this.#sent.push(now.getTime());
    return {
      allowed: true,
      waitMs: 0,
      remaining: Math.max(0, this.#maxPerHour - this.#sent.length),
    };
  }

  /** 能说吗？**只看不记**——决定要不要说之前不能扣配额。 */
  canSpeak(now: Date = new Date()): TakeResult {
    const at = now.getTime();
    this.#sent = this.#sent.filter((ts) => at - ts < 3600_000);

    const last = this.#sent[this.#sent.length - 1];
    const sinceLast = last === undefined ? Number.POSITIVE_INFINITY : at - last;

    if (this.#sent.length >= this.#maxPerHour) {
      const oldest = this.#sent[0] ?? at;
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
        remaining: this.#maxPerHour - this.#sent.length,
      };
    }

    return {
      allowed: true,
      waitMs: 0,
      remaining: this.#maxPerHour - this.#sent.length,
    };
  }

  /** 不说的时候也要能查还剩多少。 */
  peek(now: Date = new Date()): number {
    const at = now.getTime();
    const recent = this.#sent.filter((ts) => at - ts < 3600_000);
    return Math.max(0, this.#maxPerHour - recent.length);
  }
}

/** 她选择不说话时输出的标记。**决定权在她**，系统只负责认这个标记。 */
export const SILENCE_MARKER = "<不回复>";

export function isSilence(reply: string): boolean {
  const text = reply.trim();
  return text === "" || text.includes(SILENCE_MARKER);
}
