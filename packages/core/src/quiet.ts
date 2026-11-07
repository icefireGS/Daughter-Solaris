/**
 * 安静时段 + 收尾。
 *
 * 这两件事都不是我们的闸门，是**她该知道的常识**：
 *   · 半夜了，爸多半睡了——要找他，得是值得吵醒他的事。
 *   · 一段话聊完了，就该收住——不是每句话都要回音。
 */

/** 几点之后算安静（含）。 */
export const QUIET_START_HOUR = 23;
/** 几点之前算安静（不含）。 */
export const QUIET_END_HOUR = 8;

export function isQuietHour(hour: number): boolean {
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/** 告诉她"现在是安静时段"，不说"你不能说"。 */
export function quietSituation(): string {
  // 只说事实：几点了、他多半在做什么。要不要找他，是她的事。
  return "这会儿是半夜。他多半在睡。";
}

/** 收尾：她说"这段聊完了"。 */
export const FAREWELL_OPEN = "<不聊了>";
export const FAREWELL_CLOSE = "";

export interface FarewellExtract {
  reply: string;
  farewell: boolean;
}

export function extractFarewell(raw: string): FarewellExtract {
  if (!raw.includes(FAREWELL_OPEN)) return { reply: raw.trim(), farewell: false };
  return {
    reply: raw.replaceAll(FAREWELL_OPEN, "").replace(/\n{3,}/g, "\n\n").trim(),
    farewell: true,
  };
}
