import type { PersonaMemory } from "./persona.js";

/**
 * 检索：她"想得起来"的那几件事。
 *
 * 关键约束：**只从真实发生过的事件里取**，绝不生成、绝不编。
 * 想不起来就是空——空着比编一条假记忆好一万倍。
 *
 * 先做最朴素的版本：字面重合 + 时间新近。
 * 够用，而且可解释——你能说清"她为什么想起这一条"。
 */

export interface RecallCandidate {
  id: string;
  /** ISO 时间。 */
  when: string;
  text: string;
}

/** 中文也按二元组切，不需要分词器。 */
function bigrams(text: string): Set<string> {
  const clean = text.replace(/[\s\p{P}\p{S}]+/gu, "");
  const grams = new Set<string>();
  for (let index = 0; index < clean.length - 1; index += 1) {
    grams.add(clean.slice(index, index + 2));
  }
  return grams;
}

export function scoreMemory(query: Set<string>, candidate: RecallCandidate): number {
  if (query.size === 0) return 0;
  const grams = bigrams(candidate.text);
  let hits = 0;
  for (const gram of grams) {
    if (query.has(gram)) hits += 1;
  }
  return hits;
}

/**
 * 想起与这次对话有关的几件事。
 *
 * - 一条都不重合就不拿出来（宁可她"没想起来"）
 * - 同分时取新的（近的事更容易被想起）
 * - 最多 `limit` 条，多了反而稀释
 */
export function recall(
  query: string,
  candidates: readonly RecallCandidate[],
  limit = 3,
): PersonaMemory[] {
  const grams = bigrams(query);
  if (grams.size === 0) return [];

  const scored = candidates
    .map((candidate) => ({ candidate, score: scoreMemory(grams, candidate) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.candidate.when.localeCompare(a.candidate.when);
    })
    .slice(0, limit);

  return scored.map((entry) => ({
    id: entry.candidate.id,
    when: entry.candidate.when,
    text: entry.candidate.text,
  }));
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
