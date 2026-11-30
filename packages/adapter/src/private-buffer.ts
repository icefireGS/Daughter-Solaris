/**
 * 私聊短时缓冲、轮中插队防抖、发前拦截提示、以及夜醒梦境附带的纯函数逻辑。
 */

/** 常规私聊缓冲时长（毫秒）：把连续多条短消息合成一次投递。 */
export const PRIVATE_BUFFER_MS = 8_000;

/** 短开场白缓冲时长（毫秒）：如「早」「在吗」这类极短句后常紧跟正文。 */
export const PRIVATE_SHORT_BUFFER_MS = 11_000;

/** 思考中同会话新消息的短防抖（毫秒）：尽快插队进当前轮，不等完整缓冲。 */
export const PRIVATE_STEER_DEBOUNCE_MS = 1_200;

/**
 * 判断当前缓冲内容是否像一条未说完的短开场白（单条、1–4 字、无附件、非问句）。
 */
export function isShortOpener(
  texts: ReadonlyArray<{ text: string }>,
  hasAttachment: boolean,
): boolean {
  if (hasAttachment || texts.length !== 1) return false;
  const trimmed = (texts[0]?.text ?? "").trim();
  if (trimmed.length === 0 || trimmed.length > 4) return false;
  if (/[?？]$/.test(trimmed)) return false;
  return true;
}

/**
 * 计算私聊缓冲的等待时长：
 * 1. 她当前正处理同一人的这一轮且还没发回复 → 短防抖，尽快 steer 进本轮；
 * 2. 单条极短开场白 → 稍长等待，减少「刚发招呼还在打下一句」的撞车；
 * 3. 其他情况 → 常规私聊缓冲。
 */
export function computePrivateBufferDelayMs(opts: {
  texts: ReadonlyArray<{ text: string }>;
  hasAttachment: boolean;
  canSteerNow: boolean;
}): number {
  if (opts.canSteerNow) return PRIVATE_STEER_DEBOUNCE_MS;
  if (isShortOpener(opts.texts, opts.hasAttachment)) return PRIVATE_SHORT_BUFFER_MS;
  return PRIVATE_BUFFER_MS;
}

/**
 * 发送前在缓冲里发现同一人刚发来的新消息时，返回给工具调用方的事实提示。
 */
export function formatInterceptedPrivateNotice(
  incoming: string,
  extras: readonly string[] = [],
): string {
  const extraLines = extras.map((line) => line.trim()).filter((line) => line !== "");
  const parts = ["发出前对方刚又发来新消息：", incoming.trim(), ...extraLines, "刚才那条还没发出去。"];
  return parts.join("\n");
}

/**
 * 从 memory/dreams/YYYY-MM-DD.md 提取梦境正文；空内容或仅「没有」返回空串。
 */
export function extractDreamBody(rawMarkdown: string): string {
  const lines = rawMarkdown
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  const body = lines.join("\n").trim();
  if (body === "" || /^没有[。.]?$/.test(body)) return "";
  return body;
}

/**
 * 构造夜间睡醒的通知文本：若昨夜有梦，直接附在醒来通知里。
 */
export function formatNightWakeMessage(day: string, dreamBody: string): string {
  const clean = dreamBody.trim();
  if (clean === "") return "（睡醒了。旁边一个人也没有。）";
  return `（睡醒了。旁边一个人也没有。\n昨晚的梦，记在 memory/dreams/${day}.md：\n${clean}）`;
}
