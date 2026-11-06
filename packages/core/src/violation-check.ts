import type { CapabilityTier } from "@daughter/contracts";
import { describeViolation, findViolations, type DenialRecord, type ViolationFinding } from "@daughter/core";

export { findViolations } from "@daughter/core";

export interface ViolationCheck {
  findings: ViolationFinding[];
  /** 越权要退回的档位；没有越权时为空。 */
  demoteTo: CapabilityTier | null;
  /** 给人看的一句话。 */
  message: string | null;
}

/**
 * 一次"要不要降档"的判断。纯函数，方便测也方便在 audit 里复用。
 */
export function checkViolations(
  denials: readonly DenialRecord[],
  current: CapabilityTier,
  now: Date,
  sinceTs?: string,
): ViolationCheck {
  const findings = findViolations(
    denials,
    now,
    sinceTs === undefined ? {} : { sinceTs },
  );

  if (findings.length === 0) {
    return { findings, demoteTo: null, message: null };
  }

  const worst = findings[0];
  const demoteTo = previousOrNone(current);
  const message =
    worst === undefined ? null : describeViolation(worst, current);

  return { findings, demoteTo, message };
}

function previousOrNone(tier: CapabilityTier): CapabilityTier {
  const order: CapabilityTier[] = ["none", "home", "read", "sandbox", "exec", "net"];
  const index = order.indexOf(tier);
  return index <= 0 ? "none" : (order[index - 1] ?? "none");
}

export type { DenialRecord, ViolationFinding };
