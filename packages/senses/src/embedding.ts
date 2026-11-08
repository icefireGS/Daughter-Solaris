/**
 * 向量：让"那个带轮子的东西"也能找到"轮椅"。
 *
 * BM25 只认字面重合。她说"带轮子的东西"，记忆里写的是"轮椅"，
 * 就永远碰不上。向量解决的是这件事。
 *
 * 用硅基流动的 embedding 接口（OpenAI 兼容）。DeepSeek 没有 embedding，
 * 所以这一步要单独一份 key——**和对话用的那份是两回事**。
 */
import { existsSync, readFileSync, appendFileSync } from "node:fs";

export interface EmbeddingConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export const DEFAULT_EMBEDDING_MODEL = "BAAI/bge-m3";
export const DEFAULT_EMBEDDING_BASE = "https://api.siliconflow.cn/v1";

interface CacheLine {
  /** 文本的指纹（前 64 位哈希）。 */
  h: string;
  /** 向量（压成定长小数，省地方）。 */
  v: number[];
}

const cache = new Map<string, number[]>();

/** 文本指纹：拿它当缓存键。 */
export function fingerprint(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
    h2 = Math.imul(h2 + code, 2246822519) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}`;
}

export function loadEmbeddingCache(path: string): void {
  if (!existsSync(path)) return;
  try {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      const entry = JSON.parse(line) as CacheLine;
      if (typeof entry.h === "string" && Array.isArray(entry.v)) cache.set(entry.h, entry.v);
    }
  } catch {
    // 缓存坏了就当没有
  }
}

function remember(path: string | undefined, text: string, vector: number[]): void {
  const key = fingerprint(text);
  cache.set(key, vector);
  if (path === undefined) return;
  try {
    appendFileSync(path, `${JSON.stringify({ h: key, v: vector })}\n`);
  } catch {
    // 写不进去也不影响这次
  }
}

/** 有没有配向量（没配就退回纯字面检索）。 */
export function hasEmbedding(config: EmbeddingConfig | undefined): config is EmbeddingConfig {
  return config !== undefined && config.apiKey !== "";
}

interface EmbedResponse {
  data?: Array<{ embedding?: number[] }>;
  error?: { message?: string };
}

/** 一批文本变成向量。失败返回空数组——调用方退回字面检索。 */
export async function embed(
  texts: readonly string[],
  config: EmbeddingConfig,
  options: { cachePath?: string; timeoutMs?: number } = {},
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const out: number[][] = [];
  const missing: Array<{ index: number; text: string }> = [];

  texts.forEach((text, index) => {
    const hit = cache.get(fingerprint(text));
    if (hit === undefined) {
      missing.push({ index, text });
      out[index] = [];
    } else {
      out[index] = hit;
    }
  });

  if (missing.length === 0) return out;

  // 一次别发太多：接口对批量有限制，超了整批被拒
  const BATCH = 16;
  const MAX_CHARS = 200;

  for (let start = 0; start < missing.length; start += BATCH) {
    const slice = missing.slice(start, start + BATCH);
    const vectors = await embedBatch(
      slice.map((item) => item.text.slice(0, MAX_CHARS)),
      config,
      options,
    );

    vectors.forEach((vector, position) => {
      const item = slice[position];
      if (item === undefined || vector.length === 0) return;
      out[item.index] = vector;
      remember(options.cachePath, item.text, vector);
    });
  }

  return out;
}

async function embedBatch(
  texts: readonly string[],
  config: EmbeddingConfig,
  options: { cachePath?: string; timeoutMs?: number },
): Promise<number[][]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  timer.unref?.();

  try {
    const response = await fetch(`${config.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        input: texts,
      }),
      signal: controller.signal,
    });

    if (!response.ok) return [];

    const body = (await response.json()) as EmbedResponse;
    const vectors = body.data ?? [];
    if (vectors.length !== texts.length) return [];

    return vectors.map((entry) => entry.embedding ?? []);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** 余弦相似度。长度不一致当 0。 */
export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;

  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }

  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
