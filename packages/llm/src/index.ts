/**
 * @daughter/llm
 *
 * 她的世界里的模型接口：对话与向量。**不含任何宿主 import**（ADR-0003）。
 * 真正的 HTTP 实现住在 `packages/adapter`。
 */
export {
  cosineSimilarity,
  l2Normalize,
  type ChatImage,
  type ChatMessage,
  type ChatRequest,
  type ChatResult,
  type ChatRole,
  type ChatUsage,
  type Embedder,
  type FinishReason,
  type LlmPort,
} from "./types.js";

export {
  FakeEmbedder,
  FakeLlm,
  approximateTokens,
  pseudoVector,
  type FakeEmbedderOptions,
  type ScriptedReply,
} from "./fake.js";

export { HttpLlmError, createHttpLlm, type HttpLlmOptions } from "./http.js";
