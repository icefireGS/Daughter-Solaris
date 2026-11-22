/**
 * 群聊里只保留“她选择不说话”的标记。
 *
 * 发言节流不在这里做——投递节奏由群缓存控制，不限制她说话的频率。
 */

/** 她选择不说话时输出的标记。**决定权在她**，系统只负责认这个标记。 */
export const SILENCE_MARKER = "<不回复>";

export function isSilence(reply: string): boolean {
  const text = reply.trim();
  return text === "" || text.includes(SILENCE_MARKER);
}
