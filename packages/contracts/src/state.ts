/**
 * 有界状态 `state.json`。字段定义见 schemas/state.schema.json。
 *
 * 硬约束：整份文件渲染成 prompt 后 ≤1000 token。超了必须**合并或丢弃**，
 * 不许"这一版先超一点"。
 */
export const STATE_SCHEMA_VERSION = 1;

export type Stage = "模仿期" | "反抗期" | "回归期";

export interface AgeState {
  years: number;
  stage: Stage;
  /** 当前执念阶段，2–6 周一换；空字符串表示暂时没有。 */
  phase: string;
  /** ISO 日期（YYYY-MM-DD）。 */
  since: string;
}

export interface MoodState {
  /** 情绪标签是什么时候出现的。过了 TTL 就淡了。 */
  labels_at?: string;
  /** -1..1。短半衰期（小时级）。她永远不会直接说出这些数字。 */
  valence: number;
  /** 0..1。 */
  energy: number;
  /** 第一人称短语，如「有点累」。不是分类枚举。 */
  labels: string[];
  since: string;
}

/**
 * 她的身体。
 *
 * 和情绪**分开存**：体力是睡出来、饿出来的；兴奋是被人夸出来、被事激出来的。
 * 混在一个数里，她会在"被夸"和"饿"之间抖。
 *
 * 身体只听事实：时间、预算、干了多少活。不听情绪。
 */
export interface BodyState {
  /** 0..1 体力。睡回来，熬下去。 */
  stamina: number;
  /** 0..1 饥饿。1 = 饱，0 = 见底。只跟预算走。 */
  fullness: number;
  /** 0..1 疲劳。清醒多久、连着说了多少。 */
  fatigue: number;
  /** 0..1 疼。目前只由不可逆的事（疤）写。 */
  pain?: number;
  /** 这些数是什么时候算的，用来按时间推。 */
  since: string;
}

export interface DoingState {
  /** ≤80 字符的一句话。 */
  current: string;
  since: string;
}

export interface Disposition {
  /** 0..1。慢变（周级），有迟滞。 */
  v: number;
  as_of: string;
  /** 必须非空，指向事件 id。没有证据的变更 = 损坏。 */
  evidence: string[];
}

export interface NeedState {
  what: string;
  since: string;
  unmet_days: number;
}

export interface RelationSummaryState {
  warmth: number;
  /** ISO 日期。 */
  last: string;
}

export interface BudgetUsage {
  /** 爸今天额外给的份。她饿了会开口要。 */
  bonus?: number;
  day: string;
  tokens: number;
  calls: number;
}

/**
 * 运行事实，不是人格。渲染进上下文时只取 age/mood/doing/needs，本段不参与。
 */
export interface RuntimeState {
  /** 正常退出才写。为 null = 上次是崩溃，睡法叫「断了一截」。 */
  last_slept: string | null;
  last_wake: string;
  last_tick: string;
  last_turn_id: string | null;
  /** 最后一次收到别人消息的时间。补历史看这个。 */
  last_inbound_at?: string;
  /** 她最后说出口的一句话（截短）。醒来接续用。 */
  last_words?: string;
  /** 上一次主动开口的时间。重启不能重置它，否则她会反复来烦人。 */
  last_proactive_at?: string;
  /** 最后有人跟她说话的时间。打盹看这个，不看心跳。 */
  last_talk?: string | null;
  /** 上一次因为太久没人说话而难过。一天只记一次。 */
  last_lonely?: string;
  budget: BudgetUsage;
}

export interface StateV1 {
  v: 1;
  age: AgeState;
  mood: MoodState;
  /**
   * 身体。旧状态没有这个字段：读的时候用 bodyOf() 补默认值，
   * 不为了加它去改版本号——加了字段不改语义，算不上"破坏性迁移"。
   * 之后 mood.energy 只表示"兴奋"，体力看 body.stamina。
   */
  body?: BodyState;
  doing: DoingState;
  dispositions: Record<string, Disposition>;
  needs: NeedState[];
  relations_summary: Record<string, RelationSummaryState>;
  runtime: RuntimeState;
  /** 上一次给需求催老的日期，防止一天催两次。 */
  needs_day?: string;
  /** 能力档。可选：出生时就该有，但老档案可能没有（视为 none）。 */
  capability?: CapabilityState;
  /** 本状态由哪条事件推导而来。恢复备份时用于一致性校验。 */
  derived_from?: string;
}

export type State = StateV1;

/** 渲染预算（token）。超了就是设计出了问题，不是"再调大一点"。 */
export const STATE_TOKEN_BUDGET = 1000;
export const MAX_DISPOSITIONS = 8;
export const MAX_NEEDS = 5;
export const MAX_RELATIONS_SUMMARY = 12;

/**
 * 能力档。**与年龄无关。**
 *
 * 她可以在一天内学会 bash——用真实时间限制"能不能学会"是在演一个孩子。
 * 真正该挡的是判断力与后果承担，所以门锁写的是"证明过边界"，不是"五岁"。
 */
export type CapabilityTier = "none" | "home" | "read" | "sandbox" | "exec" | "net";

export interface CapabilityState {
  tier: CapabilityTier;
  since: string;
  /** 谁批准的、依据是什么。没有证据的升级不允许。 */
  evidence: string[];
  /** 观察期截止日；期满且零越权才谈得上再升一档。 */
  watch_until: string;
  granted_by: "father" | "self";
  /** 观察期内越权次数；>0 不许升级，并退回一档。 */
  violations: number;
}

export interface StateBudgetReport {
  ok: boolean;
  problems: string[];
}

/**
 * 结构性自检。**不是** JSON Schema 校验器，只抓那几条会让系统静默跑歪的约束。
 * 真正的 schema 校验在 CI 里做（scripts/check.mjs 只是解析）。
 */
export function inspectState(state: State): StateBudgetReport {
  const problems: string[] = [];

  const dispositionCount = Object.keys(state.dispositions).length;
  if (dispositionCount > MAX_DISPOSITIONS) {
    problems.push(`dispositions 有 ${dispositionCount} 项，上限 ${MAX_DISPOSITIONS}`);
  }

  for (const [name, disposition] of Object.entries(state.dispositions)) {
    if (disposition.evidence.length === 0) {
      problems.push(`dispositions.${name} 没有 evidence：不可归因 = 损坏`);
    }
  }

  if (state.needs.length > MAX_NEEDS) {
    problems.push(`needs 有 ${state.needs.length} 项，上限 ${MAX_NEEDS}`);
  }

  const relationCount = Object.keys(state.relations_summary).length;
  if (relationCount > MAX_RELATIONS_SUMMARY) {
    problems.push(`relations_summary 有 ${relationCount} 项，上限 ${MAX_RELATIONS_SUMMARY}`);
  }

  if (state.doing.current.length > 80) {
    problems.push(`doing.current 有 ${state.doing.current.length} 字符，上限 80`);
  }

  if (state.mood.labels.length > 3) {
    problems.push(`mood.labels 有 ${state.mood.labels.length} 项，上限 3`);
  }

  if (state.capability !== undefined) {
    if (state.capability.evidence.length === 0) {
      problems.push("capability 没有 evidence：没有证据的升级不允许");
    }
    if (!Number.isInteger(state.capability.violations) || state.capability.violations < 0) {
      problems.push("capability.violations 必须是非负整数");
    }
  }

  return { ok: problems.length === 0, problems };
}