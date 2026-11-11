import type { ChatMessage, ChatRequest, ChatResult } from "./types.js";

/**
 * 一个通用的大模型端口：OpenAI 兼容的 `/chat/completions`。
 *
 * 她独立运行（不开 DSH）时用这个——不依赖任何宿主。
 * DeepSeek、Moonshot、通义、本地 Ollama 都是这个形状。
 */

export interface HttpLlmOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 请求超时，默认 120 秒（`reasoningEffort` 高的时候会慢）。 */
  timeoutMs?: number;
  /** 测试用：替换 fetch。 */
  fetchImpl?: typeof fetch;
  maxTokens?: number;
  /** 官方挡位：none | low | high | max（默认 high）。 */
  reasoningEffort?: "none" | "low" | "high" | "max";
}

interface CompletionBody {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
    };
    finish_reason?: string;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class HttpLlmError extends Error {
  override readonly name = "HttpLlmError";
}

export function createHttpLlm(options: HttpLlmOptions): {
  complete(request: ChatRequest): Promise<ChatResult>;
} {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetchImpl ?? fetch;

  return {
    async complete(request: ChatRequest): Promise<ChatResult> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);
      (timer as unknown as { unref?: () => void }).unref?.();

      try {
        const response = await doFetch(`${base}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model: options.model,
            messages: request.messages.map(toWire),
            ...(request.tools === undefined || request.tools.length === 0
              ? {}
              : {
                  tools: request.tools.map((tool) => ({
                    type: "function",
                    function: {
                      name: tool.name,
                      description: tool.description,
                      parameters: tool.parameters,
                    },
                  })),
                  tool_choice: "auto",
                }),
            ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
            ...(options.reasoningEffort === undefined
              ? {}
              : { reasoning_effort: options.reasoningEffort }),
            ...(options.maxTokens === undefined
              ? {}
              : { max_tokens: options.maxTokens }),
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const body = await response.text().catch(() => "");
          throw new HttpLlmError(`模型没回话（HTTP ${response.status}）：${body.slice(0, 200)}`);
        }

        const body = (await response.json()) as CompletionBody;
        const text = body.choices?.[0]?.message?.content ?? "";

        // 模型可能只调工具、一个字都不说——那不是"空回复"
        const rawCalls = (body.choices?.[0]?.message?.tool_calls ?? []) as Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
        const toolCalls = rawCalls.flatMap((call) =>
          typeof call.function?.name === "string"
            ? [
                {
                  id: call.id ?? "",
                  name: call.function.name,
                  arguments: call.function.arguments ?? "{}",
                },
              ]
            : [],
        );

        if (text.trim() === "" && toolCalls.length === 0) {
          throw new HttpLlmError("模型没有说完（空回复）");
        }

        return {
          model: options.model,
          text,
          finishReason: "stop",
          ...(toolCalls.length === 0 ? {} : { toolCalls }),
          usage: {
            inputTokens: body.usage?.prompt_tokens ?? 0,
            outputTokens: body.usage?.completion_tokens ?? 0,
          },
        };
      } catch (error) {
        if (error instanceof HttpLlmError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        throw new HttpLlmError(
          controller.signal.aborted ? "等太久了，模型没回" : `请求失败：${message}`,
        );
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function toWire(message: ChatMessage): Record<string, unknown> {
  const images = message.images ?? [];
  // 没有图就是普通文本；有图就发多模态 content 数组
  if (images.length === 0) return { role: message.role, content: message.content };

  const parts: Array<Record<string, unknown>> = [];
  if (message.content.trim() !== "") parts.push({ type: "text", text: message.content });

  for (const image of images) {
    const mediaType = image.mediaType ?? "image/png";
    parts.push({
      type: "image_url",
      image_url: { url: `data:${mediaType};base64,${image.data}` },
    });
  }

  return { role: message.role, content: parts };
}
