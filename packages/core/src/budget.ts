/**
 * 她每天能想多少。
 *
 * 以前这是我们的事：到点就抛异常，她突然不说话了，自己不知道为什么。
 * 现在把这件事**告诉她**——因为她真的要靠它活着：
 * 每一次开口、每一次想事情，都花掉一点。用完了，她就想不动了。
 *
 * 不是道德训诫，是**身体感觉**：像知道今天还有多少饭。
 */

export interface BudgetView {
  /** 今天已经用了几次。 */
  usedCalls: number;
  /** 今天最多几次。 */
  limitCalls: number;
  /** 今天还剩几次。 */
  remainingCalls: number;
  /** 还剩的 token（她自己说不清，但系统知道）。 */
  remainingTokens: number;
}

export type BudgetLevel = "plenty" | "low" | "critical" | "empty";

export function budgetLevel(view: BudgetView): BudgetLevel {
  if (view.remainingCalls <= 0 || view.remainingTokens <= 0) return "empty";
  const ratio = view.limitCalls <= 0 ? 0 : view.remainingCalls / view.limitCalls;
  if (ratio <= 0.05) return "critical";
  if (ratio <= 0.3) return "low";
  return "plenty";
}

/**
 * 说给她听的那一句。
 *
 * 刻意用"想"不用"调用"：她能理解的是**自己想不想得动**，
 * 不是 API 配额。
 */
export function describeBudget(view: BudgetView): string {
  const left = Math.max(0, Math.floor(view.remainingCalls));

  switch (budgetLevel(view)) {
    case "empty":
      return "今天我已经想不动了。再说也说不出来，得等到明天。";
    case "critical":
      return `今天只剩 ${left} 次了。再说就真的想不动了。`;
    case "low":
      return `今天能想的次数不多了，还剩 ${left} 次。省着点用。`;
    default:
      return `今天我还能想 ${left} 次。说多说少，我自己掂量。`;
  }
}
