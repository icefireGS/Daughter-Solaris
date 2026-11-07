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
  /** 说这句话时她的心情（老的记录可能没有）。 */
  mood?: { valence: number; energy: number };
  /** 这条记忆属于谁：某个人，或某个群。 */
  person?: string;
  /** 摘要（日记这类压缩过的）权重低一档。 */
  summary?: boolean;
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
/**
 * 一条记忆在"此刻"值多少权重。
 *
 * 两条规则，都是软加权、**不删任何东西**：
 *   1. **记忆会旧**：三十天减半（公开基准里那个"三十天减一半"）。
 *      旧不等于没用，只是排在后面。
 *   2. **心情像的事更容易想起来**：说那句话时的心情和此刻越接近，权重越高。
 *
 * 刻意只影响排序——她被问起来想不起来可以，但数据永远在。
 */
/**
 * 一条线索属于谁。
 *
 * 私聊  → 那个人；群聊  → 那个群。
 * 别的地方（DSH 会话等）按整条线程算。
 *
 * 用途只有一个：**A 说过的话不能飘到 B 面前**。
 */
export function personOf(thread: string): string {
  if (thread.startsWith("qq:group:")) return thread;
  if (thread.startsWith("qq:")) return thread;
  return thread;
}

export function recallWeight(input: {
  when: string;
  now: Date;
  memoryValence?: number;
  currentValence?: number;
}): number {
  const at = Date.parse(input.when);
  const ageDays = Number.isFinite(at) ? Math.max(0, input.now.getTime() - at) / 86_400_000 : 0;

  // 三十天减一半
  const freshness = 0.5 ** (ageDays / 30);

  // 心情一致度：差 0 → +30%，差 2（最远）→ -30%
  let congruence = 1;
  if (input.memoryValence !== undefined && input.currentValence !== undefined) {
    const gap = Math.min(2, Math.abs(input.memoryValence - input.currentValence));
    congruence = 1 + 0.3 * (1 - gap);
  }

  return freshness * congruence;
}

export function recall(
  query: string,
  candidates: readonly RecallCandidate[],
  limit = DEFAULT_RECALL_LIMIT,
  context: { now?: Date; currentValence?: number; person?: string } = {},
): PersonaMemory[] {
  // 只从"跟这个人"的记忆里找——隐私是行为，不是配置
  const pool =
    context.person === undefined
      ? candidates
      : candidates.filter((candidate) => candidate.person === undefined || candidate.person === context.person);
  if (pool.length === 0) return [];

  const index = buildIndex(pool.map((candidate) => ({ id: candidate.id, text: candidate.text })));
  const hits = search(index, query, limit);
  if (hits.length === 0) return [];

  const byId = new Map(pool.map((candidate) => [candidate.id, candidate]));
  const now = context.now ?? new Date();
  const scoreOf = new Map(
    hits.map((hit) => {
      const candidate = byId.get(hit.id);
      const weight = recallWeight({
        when: candidate?.when ?? "",
        now,
        ...(candidate?.mood === undefined ? {} : { memoryValence: candidate.mood.valence }),
        ...(context.currentValence === undefined ? {} : { currentValence: context.currentValence }),
      });
      return [hit.id, hit.score * weight * (candidate?.summary === true ? 0.6 : 1)];
    }),
  );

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
  turns: ReadonlyArray<{
    id: string;
    ts: string;
    role: string;
    text: string;
    thread?: string;
    mood?: { valence: number; energy: number };
  }>,
): RecallCandidate[] {
  return turns
    .filter((turn) => turn.role === "assistant" && turn.text.trim() !== "")
    .map((turn) => ({
      id: turn.id,
      when: turn.ts,
      text: turn.text,
      ...(turn.thread === undefined ? {} : { person: personOf(turn.thread) }),
      ...(turn.mood === undefined ? {} : { mood: turn.mood }),
    }));
}
