/**
 * 门铃：谁能叫她，以及她应不应。
 *
 * 关键分界（设计文档 §6.11）：
 * **架构保证"她能被叫到"，人格决定"她愿不愿意应"。**
 * 这里只做前者——纯粹的匹配与权限，零 LLM，可测。
 */

export const WAKE_WORD = "唤醒solaris";

export interface WakeMatch {
  /** 唤醒词之后剩下的内容（可能为空）。 */
  rest: string;
  /** 用户实际写的那个写法，用来分辨"爸喊她"和"公事公办"。 */
  matched: string;
}

/**
 * 只在**行首**匹配。中间出现不算——引用、转述、别人的话都不该叫醒她。
 * 容忍：前后空格、`唤醒 solaris`（带空格）、大小写。
 */
const WAKE_AT_LINE_START = /^\s*唤醒\s*solaris\b/i;

export function matchWake(text: string): WakeMatch | null {
  const match = WAKE_AT_LINE_START.exec(text);
  if (match === null) return null;
  return {
    matched: match[0].trim(),
    rest: text.slice(match[0].length).trim(),
  };
}

/** 入口通道。父亲只可能来自本地。 */
export type SummonChannel = "local" | "im" | "inbox";

export interface SummonRequest {
  channel: SummonChannel;
  /** 通道上的身份标识；local 不需要。 */
  personId?: string;
  /** 关系库里有没有这个人。 */
  hasRelation?: boolean;
  /** 代持到期时间（ISO）。只在本地发起，到期自动失效。 */
  caretakerUntil?: string | null;
}

export type SummonDecision =
  | { allowed: true; role: "father" | "acquaintance" | "caretaker" }
  | { allowed: false; reason: "stranger" | "caretaker-expired" };

/**
 * 召唤权（§7.5）：门铃只对家里人响。
 *
 * 注意这不是"她决定不理陌生人"——那是人格，太软。
 * 这是**架构层不给路径**（A4）：陌生端口连让她加载的机会都没有。
 */
export function decideSummon(request: SummonRequest, now: Date): SummonDecision {
  if (request.channel === "local") return { allowed: true, role: "father" };

  const caretakerUntil = request.caretakerUntil ?? null;
  if (caretakerUntil !== null) {
    const until = Date.parse(caretakerUntil);
    if (Number.isNaN(until) || until <= now.getTime()) {
      return { allowed: false, reason: "caretaker-expired" };
    }
    return { allowed: true, role: "caretaker" };
  }

  if (request.hasRelation === true && request.personId !== undefined) {
    return { allowed: true, role: "acquaintance" };
  }

  return { allowed: false, reason: "stranger" };
}

/**
 * 她"被叫"的三种体感（§6.11）。同一个机制，三种态度。
 * 注意：这些只是给装配层选的**语气种子**，不是要她照着念。
 */
export type WakeKind = "first-wake" | "knock" | "interrupted";

export interface WakeContext {
  /** 进程刚起、她还睡着。 */
  processJustStarted: boolean;
  /** 她此刻正在跟别人说话。 */
  busy: boolean;
}

export function classifyWake(context: WakeContext): WakeKind {
  if (context.busy) return "interrupted";
  if (context.processJustStarted) return "first-wake";
  return "knock";
}
