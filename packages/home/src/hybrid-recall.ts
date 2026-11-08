import { cosine, embed, type EmbeddingConfig } from "@daughter/senses";
import { recall, type PersonaMemory, type RecallCandidate } from "@daughter/core";

/**
 * 字面 + 向量，一起找。
 *
 * BM25 只认字面重合；向量认意思。两个都要：
 *   · 字面准（她说"轮椅"，记忆里就是"轮椅"）
 *   · 语义宽（她说"带轮子的东西"，也能找到"轮椅"）
 *
 * 没有 embedding key 的时候自动退回纯字面——不报错、不挡路。
 */
export async function hybridRecall(
  query: string,
  candidates: readonly RecallCandidate[],
  limit: number,
  context: {
    now?: Date;
    currentValence?: number;
    person?: string;
    embedding?: EmbeddingConfig;
    cachePath?: string;
  } = {},
): Promise<PersonaMemory[]> {
  const lexical = recall(query, candidates, limit, context);

  // 没配向量、或者候选太少，就别花那个钱
  console.error(`[recall] 候选 ${candidates.length} 条 | 向量:${context.embedding === undefined ? "没配" : "有"}`);
  if (context.embedding === undefined || candidates.length < 5) return lexical;

  const texts = candidates.map((candidate) => candidate.text);
  const vectors = await embed([query, ...texts], context.embedding, {
    ...(context.cachePath === undefined ? {} : { cachePath: context.cachePath }),
  });
  if (vectors.length === 0) return lexical;

  const queryVector = vectors[0] ?? [];
  if (queryVector.length === 0) return lexical;

  // 字面结果给个基础分，向量补上"意思像"的那些
  const scores = new Map<string, number>();
  lexical.forEach((memory, index) => {
    scores.set(memory.id, 1 - index / Math.max(1, lexical.length));
  });

  candidates.forEach((candidate, index) => {
    const vector = vectors[index + 1] ?? [];
    const similarity = cosine(queryVector, vector);
    if (similarity <= 0.2) return;

    const previous = scores.get(candidate.id) ?? 0;
    scores.set(candidate.id, previous + similarity * 0.8);
  });

  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => byId.get(id))
    .filter((candidate): candidate is RecallCandidate => candidate !== undefined)
    .map((candidate) => ({
      id: candidate.id,
      when: candidate.when,
      text: candidate.text,
    }));
}
