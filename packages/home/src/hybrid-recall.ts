import { cosine, embed, searchPoints, type EmbeddingConfig, type QdrantConfig } from "@daughter/senses";
import { recall, type PersonaMemory, type RecallCandidate } from "@daughter/core";

/**
 * 混合检索：BM25 和语义**加权融合**，不是二选一。
 *
 *   BM25   认字面（她说"轮椅"，记忆里就是"轮椅"）
 *   语义   认意思（她说"带轮子的东西"，也能找到"轮椅"）
 *
 * 融合方式：两路各自归一化，0.5 + 0.5 相加后重排。
 * 没有向量配置就退回纯 BM25——不报错、不挡路。
 */
const LEXICAL_WEIGHT = 0.5;
/** 融合分低于这个值就不算"想起来"，宁缺毋滥。 */
const MIN_FUSED = 0.3;
const VECTOR_WEIGHT = 0.5;

export async function hybridRecall(
  query: string,
  candidates: readonly RecallCandidate[],
  limit: number,
  context: {
    now?: Date;
    currentValence?: number;
    person?: string;
    embedding?: EmbeddingConfig;
    /** 云端向量索引（只存 id 和向量，原文在本地）。 */
    qdrant?: QdrantConfig;
    cachePath?: string;
  } = {},
): Promise<PersonaMemory[]> {
  if (candidates.length === 0) return [];

  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));

  /** 一路结果的归一化分数：第 1 名 1.0，往后线性递减。 */
  const normalize = (ids: readonly string[], scores?: readonly number[]): Map<string, number> => {
    const out = new Map<string, number>();
    const top = Math.max(1, ids.length);

    ids.forEach((id, index) => {
      const raw = scores?.[index];
      const value = raw === undefined ? 1 - index / top : Math.min(1, Math.max(0, raw));
      out.set(id, value);
    });

    return out;
  };

  // ① 字面（BM25）：多取一倍，融合时才有得挑
  const lexical = recall(query, candidates, limit * 2, context);
  const lexicalScores = normalize(lexical.map((item) => item.id));

  // ② 语义：优先云端索引（只发查询向量），否则本地算
  let vectorScores = new Map<string, number>();

  if (context.embedding !== undefined) {
    const queryVector = (await embed([query], context.embedding))[0] ?? [];

    if (queryVector.length > 0 && context.qdrant !== undefined) {
      const hits = await searchPoints(context.qdrant, queryVector, limit * 2);
      const known = hits.filter((hit) => byId.has(hit.id));
      if (known.length > 0) {
        vectorScores = normalize(
          known.map((hit) => hit.id),
          known.map((hit) => hit.score),
        );
      }
    }

    // 云端没配/没结果：本地算。**最多算最近的 60 条**——
    // 不然 500 条候选算一遍要十几秒，回复就卡住了。
    if (vectorScores.size === 0 && candidates.length >= 5) {
      const recent = candidates.slice(-60);
      const vectors = await embed([query, ...recent.map((candidate) => candidate.text)], context.embedding, {
        ...(context.cachePath === undefined ? {} : { cachePath: context.cachePath }),
      });

      const q = vectors[0] ?? [];
      if (q.length > 0) {
        const scored = recent
          .map((candidate, index) => ({
            id: candidate.id,
            score: cosine(q, vectors[index + 1] ?? []),
          }))
          .filter((item) => item.score > 0.2)
          .sort((a, b) => b.score - a.score)
          .slice(0, limit * 2);

        vectorScores = normalize(
          scored.map((item) => item.id),
          scored.map((item) => item.score),
        );
      }
    }
  }

  // ③ 融合：两路加分。只在一路出现的，另一路算 0
  const fused = new Map<string, number>();
  for (const [id, score] of lexicalScores) {
    fused.set(id, (fused.get(id) ?? 0) + score * LEXICAL_WEIGHT);
  }
  for (const [id, score] of vectorScores) {
    fused.set(id, (fused.get(id) ?? 0) + score * VECTOR_WEIGHT);
  }

  return [...fused.entries()]
    .filter(([, score]) => score >= MIN_FUSED)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .flatMap(([id]) => {
      const candidate = byId.get(id);
      return candidate === undefined
        ? []
        : [{ id: candidate.id, when: candidate.when, text: candidate.text }];
    });
}
