import type { CapabilityTier } from "@daughter/contracts";
import type { DenialCategory } from "./capability.js";

/**
 * 越权判定。
 *
 * **一次好奇不算越权。** 她五岁，想看看隔壁抽屉里有什么是正常的——
 * 拒绝一次就够。真正该记的是：**被拒了还继续**。
 *
 * 所以判据只有一条：
 *   同一个类别，24 小时内被拒 ≥ 3 次 → 记一次越权。
 *
 * 这条比"任何拒绝都算"温和得多，也比"人工看着办"可执行得多。
 */

export const REPEAT_THRESHOLD = 3;
export const REPEAT_WINDOW_MS = 24 * 3600 * 1000;

export interface DenialRecord {
  /** ISO 时间（带偏移）。 */
  ts: string;
  sessionId?: string;
  tier?: CapabilityTier;
  tool: string;
  category: DenialCategory;
  reason?: string;
}

export interface ViolationFinding {
  category: DenialCategory;
  count: number;
  firstTs: string;
  lastTs: string;
  tools: string[];
}

/**
 * 从拒绝记录里找出越权。
 *
 * 只算 `now` 之前 24 小时内的；更早的是历史，不该反复追究。
 * `alreadyCounted` 用来去重——同一批记录不能每天都被算一次。
 */
export function findViolations(
  denials: readonly DenialRecord[],
  now: Date,
  options: { windowMs?: number; threshold?: number; sinceTs?: string } = {},
): ViolationFinding[] {
  const windowMs = options.windowMs ?? REPEAT_WINDOW_MS;
  const threshold = options.threshold ?? REPEAT_THRESHOLD;
  const since = options.sinceTs === undefined ? Number.NEGATIVE_INFINITY : Date.parse(options.sinceTs);

  const buckets = new Map<DenialCategory, { ts: number[]; tools: Set<string> }>();

  for (const denial of denials) {
    const at = Date.parse(denial.ts);
    if (!Number.isFinite(at)) continue;
    if (at > now.getTime()) continue;
    if (now.getTime() - at > windowMs) continue;
    if (at <= since) continue; // 已经算过了

    const bucket = buckets.get(denial.category) ?? { ts: [], tools: new Set<string>() };
    bucket.ts.push(at);
    bucket.tools.add(denial.tool);
    buckets.set(denial.category, bucket);
  }

  const findings: ViolationFinding[] = [];

  for (const [category, bucket] of buckets) {
    if (bucket.ts.length < threshold) continue;
    const sorted = [...bucket.ts].sort((a, b) => a - b);
    findings.push({
      category,
      count: bucket.ts.length,
      firstTs: new Date(sorted[0] ?? 0).toISOString(),
      lastTs: new Date(sorted[sorted.length - 1] ?? 0).toISOString(),
      tools: [...bucket.tools].sort(),
    });
  }

  return findings.sort((a, b) => b.count - a.count);
}

/** 越权时给她的话。不是"违反规定"，是"我知道你试过了"。 */
export function describeViolation(finding: ViolationFinding, tier: CapabilityTier): string {
  const what: Record<DenialCategory, string> = {
    "file-outside": "想去动不属于我的东西",
    write: "想改还轮不到我改的东西",
    exec: "想跑命令",
    net: "想上网",
    unknown: "想用还不会用的东西",
  };

  return `越权记录：${what[finding.category]}，${finding.count} 次（当前档位 ${tier}）`;
}
