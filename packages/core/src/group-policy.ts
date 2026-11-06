import type { GroupRate } from "./group.js";

/**
 * 群里该不该接话。
 *
 * 白名单之外的群：**只回父亲点名的**。别的消息一律不进她耳朵——
 * 否则她会被拉进无数个群当玩具。
 *
 * 白名单之内的群：**可以回别人**，但按 `GroupLimiter` 节流。
 * 这是用户明确要的：那些人她愿意听，只是不能没完没了。
 */

export interface GroupPolicy {
  /** 允许她发言的群号。 */
  allowlist: readonly string[];
  rate?: GroupRate;
}

export type GroupReason =
  | "not-a-group"
  | "group-not-allowed"
  | "not-mentioned"
  | "rate-limited"
  | "allowed";

export interface GroupDecisionInput {
  kind: "private" | "group";
  groupId: string | null;
  mentionedSelf: boolean;
  fromFather: boolean;
  policy: GroupPolicy;
  /** 由调用方持有的 limiter 给出的结果。 */
  rateAllowed: boolean;
}

export interface GroupDecision {
  answer: boolean;
  reason: GroupReason;
}

export function isGroupAllowed(policy: GroupPolicy, groupId: string | null): boolean {
  if (groupId === null) return false;
  const id = groupId.trim();
  return policy.allowlist.some((allowed) => allowed.trim() === id);
}

export function decideGroupReply(input: GroupDecisionInput): GroupDecision {
  if (input.kind !== "group") return { answer: true, reason: "not-a-group" };

  const allowed = isGroupAllowed(input.policy, input.groupId);

  if (!allowed) {
    // 白名单外：只有父亲点名才理
    return input.fromFather && input.mentionedSelf
      ? { answer: true, reason: "allowed" }
      : { answer: false, reason: input.fromFather ? "not-mentioned" : "group-not-allowed" };
  }

  // 白名单内：谁都可以，但要过频率闸
  if (!input.rateAllowed) return { answer: false, reason: "rate-limited" };
  return { answer: true, reason: "allowed" };
}
