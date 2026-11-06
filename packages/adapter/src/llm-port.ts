import type { ChatMessage, ChatRequest, ChatResult, LlmPort } from "@daughter/llm";

/**
 * 把宿主的 `ctx.llm` 包成她世界里的 `LlmPort`。
 *
 * 这一层是**唯一**知道 DSH 怎么调模型的地方。她不关心 provider 是
 * deepseek-account 还是别的——她只知道"我要说一句话"。
 *
 * 宿主的约定（读源码确认）：
 *   - 服务名 `llm`
 *   - `stream(options)` 返回异步可迭代的 chunk
 *   - chunk: `{ type: "text-delta", index, text }` / `{ type: "usage" }` / `{ type: "finish" }`
 *   - 没有 `system` 参数：系统提示就是 messages 里一条 role:"system"
 */

export interface HostChunk {
  type?: string;
  text?: string;
  index?: number;
  reason?: unknown;
  usage?: unknown;
}

export interface HostLlm {
  stream(options: Record<string, unknown>): AsyncIterable<HostChunk>;
}

export interface ModelSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

export interface HostLlmOptions {
  llm: HostLlm;
  selection: () => ModelSelection;
}

/** 宿主消息：[{ role, content: [{type:"text", text}] }] */
function toHostMessages(messages: readonly ChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((message) => ({
    role: message.role,
    content: [{ type: "text", text: message.content }],
  }));
}

export class HostLlmPort implements LlmPort {
  readonly #llm: HostLlm;
  readonly #selection: () => ModelSelection;

  constructor(options: HostLlmOptions) {
    this.#llm = options.llm;
    this.#selection = options.selection;
  }

  async complete(request: ChatRequest): Promise<ChatResult> {
    const selection = this.#selection();
    const options: Record<string, unknown> = {
      provider: selection.provider,
      model: selection.model,
      messages: toHostMessages(request.messages),
    };

    if (selection.reasoningEffort !== undefined) options["reasoningEffort"] = selection.reasoningEffort;
    if (request.maxTokens !== undefined) options["maxTokens"] = request.maxTokens;
    if (request.temperature !== undefined) options["temperature"] = request.temperature;
    if (request.abortSignal !== undefined) options["signal"] = request.abortSignal;

    let text = "";
    let usage: unknown;
    let failed = false;
    let why = "";

    const stream = this.#llm.stream(options);
    for await (const chunk of stream) {
      if (chunk.type === "text-delta" && typeof chunk.text === "string") {
        text += chunk.text;
        continue;
      }
      if (chunk.type === "usage") {
        usage = chunk.usage;
        continue;
      }
      if (chunk.type === "finish") {
        const reason = chunk.reason as
          | { kind?: unknown; failure?: { code?: unknown; message?: unknown } }
          | undefined;
        failed = reason?.kind === "error" || reason?.kind === "aborted";
        why = [
          typeof reason?.kind === "string" ? reason.kind : "",
          typeof reason?.failure?.code === "string" ? reason.failure.code : "",
          typeof reason?.failure?.message === "string" ? reason.failure.message : "",
        ]
          .filter((part) => part !== "")
          .join(" / ");
      }
    }

    if (failed) {
      throw new Error(`模型没有说完：${why === "" ? "原因未知" : why}`);
    }

    return {
      text,
      model: selection.model,
      finishReason: "stop",
      ...(usageToTokens(usage, request) === undefined ? {} : { usage: usageToTokens(usage, request) }),
    };
  }
}

/** 宿主 usage 的字段名不统一，能认几个认几个。 */
function usageToTokens(
  usage: unknown,
  request: ChatRequest,
): { inputTokens: number; outputTokens: number } | undefined {
  if (typeof usage === "object" && usage !== null) {
    const typed = usage as { inputTokens?: unknown; outputTokens?: unknown };
    if (typeof typed.inputTokens === "number" && typeof typed.outputTokens === "number") {
      return { inputTokens: typed.inputTokens, outputTokens: typed.outputTokens };
    }
  }
  void request;
  return undefined;
}
