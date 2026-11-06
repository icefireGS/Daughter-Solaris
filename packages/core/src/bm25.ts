/**
 * BM25 —— 零智能的检索基线。
 *
 * 公开基准（hive-memory-bench）里它是最"笨"的一个：
 * 不调用模型、不做摘要、只按词频排序。结果在"证据轴"上是 100%：
 * **交出来的永远是原文**，所以每一句都能回源核对。
 *
 * 这正好是我们需要的性质：她要想起什么，想起的必须是**当时那句话**，
 * 而不是我们替她总结的一句。
 *
 * 中文不分词：按**二元组**切。没有分词器也能跑，而且对短文本够用。
 */

export interface Bm25Doc {
  id: string;
  text: string;
}

export interface Bm25Index {
  docs: Array<{ id: string; text: string; tokens: string[]; length: number }>;
  /** 词 → 出现在几个文档里。 */
  df: Map<string, number>;
  avgLength: number;
}

/** 中文按二元组、英文数字按词。 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const runs = text.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]+/g) ?? [];

  for (const run of runs) {
    if (/^[a-z0-9]+$/.test(run)) {
      tokens.push(run);
      continue;
    }
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      tokens.push(run.slice(index, index + 2));
    }
  }

  return tokens;
}

export function buildIndex(docs: readonly Bm25Doc[]): Bm25Index {
  const df = new Map<string, number>();
  const built: Bm25Index["docs"] = [];
  let total = 0;

  for (const doc of docs) {
    const tokens = tokenize(doc.text);
    const seen = new Set(tokens);
    for (const token of seen) df.set(token, (df.get(token) ?? 0) + 1);
    built.push({ id: doc.id, text: doc.text, tokens, length: tokens.length });
    total += tokens.length;
  }

  return {
    docs: built,
    df,
    avgLength: built.length === 0 ? 0 : total / built.length,
  };
}

export interface Bm25Hit {
  id: string;
  text: string;
  score: number;
}

/** k1 / b 用经典值：这两个数调来调去不如换检索方式。 */
export function search(
  index: Bm25Index,
  query: string,
  topK = 8,
  options: { k1?: number; b?: number } = {},
): Bm25Hit[] {
  const k1 = options.k1 ?? 1.2;
  const b = options.b ?? 0.75;
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0 || index.docs.length === 0) return [];

  const unique = [...new Set(queryTokens)];
  const total = index.docs.length;
  const hits: Bm25Hit[] = [];

  for (const doc of index.docs) {
    const counts = new Map<string, number>();
    for (const token of doc.tokens) counts.set(token, (counts.get(token) ?? 0) + 1);

    let score = 0;
    for (const token of unique) {
      const termFreq = counts.get(token) ?? 0;
      if (termFreq === 0) continue;

      const docFreq = index.df.get(token) ?? 0;
      const idf = Math.log(1 + (total - docFreq + 0.5) / (docFreq + 0.5));
      const norm = 1 - b + b * (doc.length / (index.avgLength || 1));
      score += idf * ((termFreq * (k1 + 1)) / (termFreq + k1 * norm));
    }

    if (score > 0) hits.push({ id: doc.id, text: doc.text, score });
  }

  return hits.sort((a, b2) => b2.score - a.score).slice(0, topK);
}
