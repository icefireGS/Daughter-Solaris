import { randomUUID } from "node:crypto";

/**
 * 宿主的消息形状。
 *
 * 我们从 `dsh-llm` 的 `createDeveloperMessage` 反推出来（见 docs/wake.md）：
 *   { id, role, content: [{ type: "text", text }], source: { … }, 深冻结 }
 *
 * **为什么不直接 import `@deepseek-ai/dsh-llm`**：那是宿主的内部包，
 * 不在 npm 上按我们的版本发布；依赖它会让"可搬迁"变成空话。
 * 所以这里复刻同样的约束：稳定 id + 深冻结 + 合法的 source。
 */

export type MessageRole = "user" | "assistant" | "developer" | "system";

export interface TextBlock {
  type: "text";
  text: string;
}

export interface HostMessage {
  id: string;
  role: MessageRole;
  content: TextBlock[];
  source: Record<string, unknown>;
}

/**
 * 一条"插件来源的提示"。
 *
 * `source.kind === "plugin"` 是宿主认识的一类来源（`dsh-context` 就在读它），
 * `form: "notice"` 表示这是一句提示，不是一段对话。
 */
export function createPluginNotice(text: string, summary: string): HostMessage {
  return deepFreeze({
    id: randomUUID(),
    role: "developer",
    content: [{ type: "text", text }],
    source: { kind: "plugin", form: "notice", summary },
  });
}

/** 宿主对消息做了深冻结，我们注入的也必须冻结，否则会被当成可变状态。 */
export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;

  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }

  return Object.freeze(value);
}

/** 从一条宿主消息里取出纯文本（只认 text block）。 */
export function messageText(message: unknown): string {
  if (typeof message !== "object" || message === null) return "";
  const content = (message as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";

  const parts: string[] = [];
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    const typed = block as { type?: unknown; text?: unknown };
    if (typed.type === "text" && typeof typed.text === "string") parts.push(typed.text);
  }
  return parts.join("\n");
}

/** 取最后一条 user 消息的文本——唤醒词只会出现在那里。 */
export function lastUserText(messages: readonly unknown[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (typeof message !== "object" || message === null) continue;
    if ((message as { role?: unknown }).role !== "user") continue;
    return messageText(message);
  }
  return "";
}
