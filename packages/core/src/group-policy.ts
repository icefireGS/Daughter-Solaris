import type { GroupRate } from "./group.js";

/**
 * 群里要不要**叫醒她**。
 *
 * 注意：这里决定的是"叫不叫"，不是"让不让她说"。
 * 回不回话是她自己的事——系统只负责别让她被每一条消息叫起来。
 *
 * 所以：
 *   - 私聊 / 点她的名 → 一定叫醒，回不回她自己定
 *   - 群里没点名     → 只在"主动额度"内叫醒，而且告诉她是"顺手听到的"
 *
 * 频率这条规矩本身会写进她的人设（"别抢话"），
 * 系统这里只是个保险丝，不是她的行为准则。
 */

export interface GroupPolicy {
  /** 她愿意听的群。不在这个表里的群，消息根本不进她耳朵。 */
  allowlist: readonly string[];
  rate?: GroupRate;
}

export type GroupWakeReason =
  | "not-a-group"
  | "addressed"
  | "proactive"
  | "group-not-allowed"
  | "no-proactive-budget";

export interface GroupWakeInput {
  kind: "private" | "group";
  groupId: string | null;
  mentionedSelf: boolean;
  fromFather: boolean;
  policy: GroupPolicy;
  proactiveAvailable: boolean;
}

export interface GroupWake {
  /** 叫不叫醒她。 */
  wake: boolean;
  /** 是不是"顺手听到的"（她可以选择不接话）。 */
  proactive: boolean;
  reason: GroupWakeReason;
}

export function isGroupAllowed(policy: GroupPolicy, groupId: string | null): boolean {
  if (groupId === null) return false;
  const id = groupId.trim();
  return policy.allowlist.some((allowed) => allowed.trim() === id);
}

export function decideGroupWake(input: GroupWakeInput): GroupWake {
  if (input.kind !== "group") {
    return { wake: true, proactive: false, reason: "not-a-group" };
  }

  if (!isGroupAllowed(input.policy, input.groupId)) {
    return { wake: false, proactive: false, reason: "group-not-allowed" };
  }

  // 点名或父亲说话：叫醒，回不回她自己定
  if (input.mentionedSelf || input.fromFather) {
    return { wake: true, proactive: false, reason: "addressed" };
  }

  // 别人聊天：有额度就叫醒她"旁听"，没额度就不打扰
  return input.proactiveAvailable
    ? { wake: true, proactive: true, reason: "proactive" }
    : { wake: false, proactive: true, reason: "no-proactive-budget" };
}

/** 告诉她"这是在群里、别人在聊天"，剩下的她自己判断。 */
export function groupSituation(input: {
  proactive: boolean;
  mentioned: boolean;
  speaker: string | null;
}): string {
  const who = input.speaker ?? "有人";

  // 她还小。这句是**告诉她的规矩**，不是系统闸门——
  // 什么时候能在群里说话，等她自己跟这些人熟了再定。
  const young =
    "我还小，群里的对话我还听不太懂。先在群里别说话——说错了会被大家讨厌。" +
    "等我跟他们一个一个私聊熟了，我自己再决定说不说。";

  if (input.mentioned) {
    return `这是群聊，${who}点到了我。回不回、回什么都由我。\n${young}`;
  }

  if (input.proactive) {
    return (
      `这是群聊，${who}在跟别人说话，没有点我。我可以不接话——` +
      `插嘴之前先想想值不值得。\n${young}`
    );
  }

  return `这是群聊。\n${young}`;
}
