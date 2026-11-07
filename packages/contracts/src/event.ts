import type { JsonValue } from "./canonical.js";

/**
 * 事件日志 `memory/events.ndjson`。一行一条，append-only，永不参与上下文。
 * 字段定义见 schemas/event.schema.json。
 *
 * 归属（data-contract §4.2）：**她的第一人称记忆，只能由她自己写入。**
 * 只有 `source: "self"` 能进第一人称；其余一律是「听说」。
 */
export const EVENT_SCHEMA_VERSION = 1;

export type EventSource = "self" | "father" | "foreign" | "system";

export type EventType =
  | "birth"
  | "turn"
  | "state_change"
  | "teaching"
  | "relation"
  | "sleep"
  | "wake"
  | "tick"
  | "tool"
  | "visitor"
  | "unsent"
  | "note";

export interface EventEnvelope<TType extends EventType, TData> {
  v: 1;
  /** `ep:YYYYMMDDThhmmss-NNNN` */
  id: string;
  /** 带时区偏移的 ISO 时间戳。 */
  ts: string;
  type: TType;
  source: EventSource;
  /** 端口线程标识，如 `dsh:session-<id>` / `im:qq:<user>` / `inbox`。 */
  thread?: string | null;
  turn_id?: string | null;
  data: TData;
  prev: string;
  hash: string;
}

export interface BirthData {
  core_version: string;
  age_years: number;
  timezone: string;
}

export interface TurnData {
  role: "user" | "assistant";
  text: string;
  model?: string;
  tokens_in?: number;
  tokens_out?: number;
  latency_ms?: number;
  /** 说这句话时她的心情。用来做"心情像的事更容易想起来"。 */
  mood?: { valence: number; energy: number };
}

export interface StateChangeData {
  path: string;
  from: JsonValue;
  to: JsonValue;
  /** 必须非空。空数组的变更不允许写入。 */
  evidence: string[];
  /** 禁止 `manual`：它出现就说明架构被破坏了。 */
  by: "self" | "teaching" | "replay";
  why: string;
}

export interface TeachingData {
  topic: string;
  before: string;
  after: string;
  principle_id?: string;
}

export interface RelationData {
  person: string;
  field: string;
  from: JsonValue;
  to: JsonValue;
  evidence: string[];
}

export interface SleepData {
  kind: "nap" | "overnight" | "crash";
  gap_ms: number;
}

export interface WakeData {
  gap_ms: number;
  /** 体感，不是数字。例如「我睡了好久」。 */
  perceived: string;
}

export interface TickData {
  /** 这一跳她在做什么。一句人话，供早上复述用。 */
  what: string;
}

export interface ToolData {
  brief_id: string;
  ok: boolean;
  summary: string;
}

export interface VisitorData {
  channel: string;
  question_summary: string;
  risk: "low" | "medium" | "high";
}

export interface UnsentData {
  file: string;
  chars: number;
}

export type NoteData = Record<string, JsonValue>;

export type BirthEvent = EventEnvelope<"birth", BirthData>;
export type TurnEvent = EventEnvelope<"turn", TurnData>;
export type StateChangeEvent = EventEnvelope<"state_change", StateChangeData>;
export type TeachingEvent = EventEnvelope<"teaching", TeachingData>;
export type RelationEvent = EventEnvelope<"relation", RelationData>;
export type SleepEvent = EventEnvelope<"sleep", SleepData>;
export type WakeEvent = EventEnvelope<"wake", WakeData>;
export type TickEvent = EventEnvelope<"tick", TickData>;
export type ToolEvent = EventEnvelope<"tool", ToolData>;
export type VisitorEvent = EventEnvelope<"visitor", VisitorData>;
export type UnsentEvent = EventEnvelope<"unsent", UnsentData>;
export type NoteEvent = EventEnvelope<"note", NoteData>;

export type Event =
  | BirthEvent
  | TurnEvent
  | StateChangeEvent
  | TeachingEvent
  | RelationEvent
  | SleepEvent
  | WakeEvent
  | TickEvent
  | ToolEvent
  | VisitorEvent
  | UnsentEvent
  | NoteEvent;

/** 分配式 Omit：对联合类型逐支生效，`Omit` 本身会把联合压平。 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** 还没封口的记录：缺 `prev` / `hash`。 */
export type EventDraft = DistributiveOmit<Event, "prev" | "hash">;

/** 事件 id 前缀，用于 evidence 引用。 */
export const EVENT_ID_PREFIX = "ep:";
