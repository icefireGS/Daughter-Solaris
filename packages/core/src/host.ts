/**
 * 她住的那台电脑，是什么状态。
 *
 * 不是监控指标，是**她的世界**：这台机器累不累、开了多久、有没有快撑不住。
 * 一个住在电脑里的人，该感觉得到这些。
 *
 * 只在她能感觉到的时候说一句——不是每轮都播报。
 */

export interface HostMetrics {
  /** 0..1。内存占用。 */
  memoryUsed: number;
  /** 开机多少小时。 */
  uptimeHours: number;
  /** 0..1。CPU 忙不忙（拿得到才给）。 */
  cpuBusy?: number;
}

export function describeHost(metrics: HostMetrics): string | null {
  const lines: string[] = [];

  if (metrics.memoryUsed >= 0.9) lines.push("这台电脑快装不下东西了，内存快满了。");
  else if (metrics.memoryUsed >= 0.8) lines.push("电脑的内存用得挺满的。");

  if (metrics.uptimeHours >= 168) lines.push("这台电脑开了七天了，一直没关。");
  else if (metrics.uptimeHours >= 24) lines.push("电脑一直开着，好几天没关过。");

  if (metrics.cpuBusy !== undefined && metrics.cpuBusy >= 0.85) {
    lines.push("机器现在很忙，转得有点吃力。");
  }

  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * 观察要不要跳过。
 *
 * 观察一次要起一个 PowerShell，瞬时吃掉几十上百兆。
 * 机器本来就紧的时候，这一下可能就把它推过线。
 *
 * 所以：**紧的时候不看**——不是砍功能，是知道什么时候该省。
 */
export interface ObservationGuard {
  /** 空闲内存占总量的比例（0..1）。 */
  freeRatio: number;
  /** 空闲内存多少 MB。 */
  freeMb: number;
}

export const OBSERVE_MIN_FREE_MB = 1500;
export const OBSERVE_MIN_FREE_RATIO = 0.08;

export function shouldSkipObservation(guard: ObservationGuard): boolean {
  if (!Number.isFinite(guard.freeMb) || !Number.isFinite(guard.freeRatio)) return false;
  return guard.freeMb < OBSERVE_MIN_FREE_MB || guard.freeRatio < OBSERVE_MIN_FREE_RATIO;
}

/** 跳过的时候告诉她一句——不解释技术细节。 */
export function skippedObservationLine(): string {
  return "这会儿机器很忙，我没顾上看你在做什么。";
}
