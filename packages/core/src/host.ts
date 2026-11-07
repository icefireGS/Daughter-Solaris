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
