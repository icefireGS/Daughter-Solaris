import type { PersonaMemory } from "./persona.js";
import { buildIndex, search } from "./bm25.js";

/**
 * 检索：她"想得起来"的那几件事。
 *
 * 两条铁律（来自公开基准 hive-memory-bench 的结论）：
 *
 *   1. **只从真实发生过的事件里取**，绝不生成、绝不编。
 *      想不起来就是空——空着比编一条假记忆好一万倍。
 *
 *   2. **交出来的必须是原文。** 摘要有方向性偏差：按相似度挑段，
 *      而"对面那一块"恰恰与提问词面不重叠，于是被系统性丢掉。
 *      所以检索只排原文，摘要（日记）只当指针用。
 *
 * 排序用 BM25——公开基准里那个"零智能基线"，证据轴 100% 可回源。
 */

export interface RecallCandidate {
  id: string;
  /** ISO 时间。 */
  when: string;
  text: string;
}

/**
 * 默认交付条数。
 *
 * 刻意**不是 3**：基准里"给得越多找得回越多——前提是给原文"。
 * 少给会漏掉对面那一块；多给只是贵一点，漏了是错。
 */
export const DEFAULT_RECALL_LIMIT = 8;

/**
 * 想起与这次对话有关的几件事。
 *
 * - 一条都不重合就不拿出来（宁可她"没想起来"）
 * - 同分时取新的（近的事更容易被想起）
 * - 只回**原文**：调用方拿到的 `text` 就是当时那句话
 */
export function recall(
  query: string,
  candidates: readonly RecallCandidate[],
  limit = DEFAULT_RECALL_LIMIT,
): PersonaMemory[] {
  if (candidates.length === 0) return [];

  const index = buildIndex(candidates.map((candidate) => ({ id: candidate.id, text: candidate.text })));
  const hits = search(index, query, limit);
  if (hits.length === 0) return [];

  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const scoreOf = new Map(hits.map((hit) => [hit.id, hit.score]));

  // 同分时取新的：近的事更容易被想起
  return hits
    .map((hit) => byId.get(hit.id))
    .filter((candidate): candidate is RecallCandidate => candidate !== undefined)
    .sort((a, b) => {
      const diff = (scoreOf.get(b.id) ?? 0) - (scoreOf.get(a.id) ?? 0);
      return diff !== 0 ? diff : b.when.localeCompare(a.when);
    })
    .map((candidate) => ({ id: candidate.id, when: candidate.when, text: candidate.text }));
}

/**
 * 把她自己说过的话变成候选。
 *
 * 只取 `assistant` 的 turn：那是她真说过的话，
 * 不是我们替她写的人设。
 */
export function toCandidates(
  turns: ReadonlyArray<{ id: string; ts: string; role: string; text: string }>,
): RecallCandidate[] {
  return turns
    .filter((turn) => turn.role === "assistant" && turn.text.trim() !== "")
    .map((turn) => ({ id: turn.id, when: turn.ts, text: turn.text }));
}
