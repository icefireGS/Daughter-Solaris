/**
 * 她的世界里的模型接口。
 *
 * 这里**只定义形状**，不实现 HTTP。真正的调用在 `packages/adapter`——
 * 那是唯一允许知道宿主存在的地方（ADR-0003）。
 */

export type ChatRole = "system" | "user" | "assistant";

export interface ChatImage {
  /** base64（不带 data: 前缀）。 */
  data: string;
  /** 如 image/png。 */
  mediaType?: string;
  name?: string;
}

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** 这一条附带的图。宿主能收就收，不能收就退回纯文本。 */
  images?: readonly ChatImage[];
}

/** 工具定义（function calling）。名字必须纯 ASCII。 */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema */
  parameters: Record<string, unknown>;
}

/** 模型决定调用某个工具。 */
export interface ToolCall {
  id: string;
  name: string;
  /** JSON 字符串（模型原样给的）。 */
  arguments: string;
}

export interface ChatRequest {
  /** 这一轮给了哪些工具。 */
  tools?: readonly ToolSpec[];
  messages: readonly ChatMessage[];
  model?: string;
  maxTokens?: number;
  temperature?: number;
  abortSignal?: AbortSignal;
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
}

export type FinishReason = "stop" | "length" | "error";

export interface ChatResult {
  /** 模型选择的工具调用（没有就是空）。 */
  toolCalls?: readonly ToolCall[];
  text: string;
  model: string;
  finishReason: FinishReason;
  usage?: ChatUsage;
}

/** 对话。注意 DSH 的 `ctx.llm` 没有 `system` 参数——系统提示就是 messages 里的一条。 */
export interface LlmPort {
  complete(request: ChatRequest): Promise<ChatResult>;
}

/**
 * 向量。第三路召回用（ADR-0009）。
 *
 * `dimensions` 必须与 `~/daughter/solaris.toml` 一致，且**锁死**：
 * 两套向量混在一起比检索不到更糟。
 */
export interface Embedder {
  readonly model: string;
  readonly dimensions: number;
  embed(texts: readonly string[], abortSignal?: AbortSignal): Promise<Float32Array[]>;
}

/** 单位化。余弦相似度不依赖模长，但单位化后点积就是余弦，快一点。 */
export function l2Normalize(vector: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const value = vector[i] ?? 0;
    sum += value * value;
  }
  const norm = Math.sqrt(sum);
  if (norm === 0) return vector.slice();
  const out = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i += 1) {
    out[i] = (vector[i] ?? 0) / norm;
  }
  return out;
}

/** 余弦相似度。-1..1；维度不等直接抛错，不静默截断。 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) {
    throw new RangeError(`向量维度不一致：${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  return denominator === 0 ? 0 : dot / denominator;
}
