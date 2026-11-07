/**
 * 补历史：她不在的时候，别人说过的话。
 *
 * 断线八小时，这八小时里的话她一个字都不知道——那段时间就等于不存在。
 * 连回来第一件事，把错过的捞回来。
 *
 * 原则：**只捞私聊里对她说的**，不捞群（群里几百条，捞了也没用），
 * 而且只捞她没见过的（按时间戳和 id 去重）。
 */

export interface HistoryMessage {
  messageId: string;
  /** 秒级时间戳。 */
  time: number;
  userId: string;
  text: string;
}

export interface RawHistoryMessage {
  message_id?: number | string;
  time?: number | string;
  sender?: { user_id?: number | string };
  message?: unknown;
  raw_message?: string;
}

function textOf(raw: RawHistoryMessage): string {
  if (typeof raw.raw_message === "string") return raw.raw_message.trim();
  if (typeof raw.message === "string") return raw.message.trim();
  if (Array.isArray(raw.message)) {
    return raw.message
      .map((segment) => {
        const item = segment as { type?: string; data?: { text?: string } };
        return item.type === "text" ? (item.data?.text ?? "") : "";
      })
      .join("")
      .trim();
  }
  return "";
}

/**
 * 挑出"她没见过的、来自某人的"消息。
 *
 * `sinceMs` 用毫秒；OneBot 的时间是秒。
 */
export function filterMissed(
  messages: readonly RawHistoryMessage[],
  options: { sinceMs: number; fromUserId: string; cap?: number },
): HistoryMessage[] {
  const cap = options.cap ?? 20;
  const seen = new Set<string>();
  const out: HistoryMessage[] = [];

  for (const raw of messages) {
    const id = raw.message_id === undefined ? "" : String(raw.message_id);
    const userId = raw.sender?.user_id === undefined ? "" : String(raw.sender.user_id);
    const time = Number(raw.time ?? 0) * 1000;
    const text = textOf(raw);

    if (id === "" || seen.has(id)) continue;
    if (userId !== options.fromUserId) continue;
    if (!Number.isFinite(time) || time <= options.sinceMs) continue;
    if (text === "") continue;

    seen.add(id);
    out.push({ messageId: id, time, userId, text });
  }

  return out.slice(-cap);
}

/** 说给她听的那一段。 */
export function formatMissed(messages: readonly HistoryMessage[]): string | null {
  if (messages.length === 0) return null;
  const lines = messages.slice(-6).map((message) => `- ${message.text.slice(0, 60)}`);
  return ["我不在的时候，爸说过：", ...lines].join("\n");
}
