import type { JsonValue } from "./canonical.js";

/**
 * 人格变更日志 `changes.log`。放在她房间里，**她能读**——
 * 所以没有"暗改"这个选项（设计文档 §9.4）。
 *
 * `by` 里没有 `manual`，而且永远不会有。
 */
export const CHANGE_SCHEMA_VERSION = 1;

export interface ChangeRecord {
  v: 1;
  /** `ch:YYYYMMDDThhmmss-NNNN` */
  id: string;
  ts: string;
  /** 点分路径，如 `dispositions.expressiveness`。 */
  field: string;
  from: JsonValue;
  to: JsonValue;
  /** 必须非空。 */
  evidence: string[];
  why: string;
  by: "self" | "teaching" | "replay";
  /** 她自己的话，如「那件事之后她好像不太爱说了」。 */
  narrative: string;
  prev: string;
  hash: string;
}

export type ChangeDraft = Omit<ChangeRecord, "prev" | "hash">;

/** 允许出现在变更日志里的字段前缀。内核与原则也算。 */
export const CHANGEABLE_FIELD_PREFIXES = [
  "dispositions.",
  "mood.",
  "needs.",
  "relations_summary.",
  "principles.",
  "core.",
] as const;

export function isChangeableField(field: string): boolean {
  return CHANGEABLE_FIELD_PREFIXES.some((prefix) => field.startsWith(prefix));
}
