import { createHash } from "node:crypto";
import {
  l2Normalize,
  type ChatRequest,
  type ChatResult,
  type Embedder,
  type LlmPort,
} from "./types.js";

/**
 * 测试替身。**任何涉及"她"的测试都不许联网**（docs/development.md）。
 *
 * FakeEmbedder 是确定性的：同一段文本永远得到同一个向量，所以检索测试可重复。
 */

export interface FakeEmbedderOptions {
  model?: string;
  dimensions?: number;
}

export class FakeEmbedder implements Embedder {
  readonly model: string;
  readonly dimensions: number;
  readonly #seen: string[] = [];

  constructor(options: FakeEmbedderOptions = {}) {
    this.model = options.model ?? "fake/bge";
    this.dimensions = options.dimensions ?? 1024;
  }

  /** 已经嵌过的文本，按调用顺序。 */
  get embeddedTexts(): readonly string[] {
    return this.#seen;
  }

  get calls(): number {
    return this.#seen.length;
  }

  async embed(texts: readonly string[], abortSignal?: AbortSignal): Promise<Float32Array[]> {
    abortSignal?.throwIfAborted();
    return texts.map((text) => {
      this.#seen.push(text);
      return pseudoVector(text, this.dimensions);
    });
  }
}

/**
 * 由文本哈希播种的伪随机单位向量。
 * 没有语义，但**稳定**——这正是测试需要的。
 */
export function pseudoVector(text: string, dimensions: number): Float32Array {
  const digest = createHash("sha256").update(text, "utf8").digest();
  let state = digest.readUInt32LE(0) || 0x9e3779b9;
  const out = new Float32Array(dimensions);
  for (let index = 0; index < dimensions; index += 1) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out[index] = (state / 0xffffffff) * 2 - 1;
  }
  return l2Normalize(out);
}

export type ScriptedReply = string | ((request: ChatRequest) => ChatResult);

export class FakeLlm implements LlmPort {
  readonly requests: ChatRequest[] = [];
  readonly #script: ScriptedReply[];

  constructor(script: readonly ScriptedReply[] = []) {
    this.#script = [...script];
  }

  /** 排一条后续回复。 */
  push(reply: ScriptedReply): void {
    this.#script.push(reply);
  }

  async complete(request: ChatRequest): Promise<ChatResult> {
    request.abortSignal?.throwIfAborted();
    this.requests.push(request);

    const next = this.#script.shift();
    if (next === undefined) {
      throw new Error(
        "FakeLlm 的脚本用完了：测试里每一次模型调用都必须事先排好回复",
      );
    }

    if (typeof next === "function") return next(request);

    return {
      text: next,
      model: request.model ?? "fake/llm",
      finishReason: "stop",
      usage: {
        inputTokens: approximateTokens(request.messages.map((message) => message.content).join("")),
        outputTokens: approximateTokens(next),
      },
    };
  }
}

/** 极简粗估：中文按 1 字 1 token，英文按 4 字符 1 token。只给测试用。 */
export function approximateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff]/.test(char)) cjk += 1;
    else other += 1;
  }
  return cjk + Math.ceil(other / 4);
}
