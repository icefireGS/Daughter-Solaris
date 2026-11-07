/**
 * 她自己的手，是**租来的**。
 *
 * DSH 那个工具窗口一开就占内存（几百 MB 到 1 G）。所以不是"随手就能用"，
 * 而是每用一次租一段时间：租期到了窗口自动关，内存放掉；
 * 没做完就再租一次。
 *
 * 她说：
 *
 *   <动手 10分>看看 D:\ 里有什么</动手>
 *
 * 没写租期就按默认（5 分钟）。租期只影响窗口活多久，不影响她说什么。
 */

export const HANDS_OPEN = "<动手>";
export const HANDS_CLOSE = "</动手>";
export const MAX_TASKS = 2;
export const MAX_TASK_LENGTH = 200;

/** 默认租多久（分钟）。 */
export const DEFAULT_LEASE_MINUTES = 5;

/** 最长能租多久（分钟）——别让她一租就占一晚上内存。 */
export const MAX_LEASE_MINUTES = 60;

export interface HandsTask {
  what: string;
  /** 她要租多少分钟。 */
  leaseMinutes: number;
}

export interface HandsExtract {
  reply: string;
  tasks: HandsTask[];
}

/**
 * 从 `<动手 10分>…</动手>` 里读出任务和租期。
 *
 * 租期写法：`10分`、`10分钟`、`10m`、`10min`、`600秒`。
 * 读不出来就用默认值——**不因为写法不对就不让她动手**。
 */
export function parseLease(head: string): number {
  const text = head.trim();
  if (text === "") return DEFAULT_LEASE_MINUTES;

  const minutes = /(\d+)\s*(分|分钟|m|min)/i.exec(text);
  if (minutes?.[1] !== undefined) {
    return clamp(Number(minutes[1]));
  }

  const seconds = /(\d+)\s*(秒|s|sec)/i.exec(text);
  if (seconds?.[1] !== undefined) {
    return clamp(Math.ceil(Number(seconds[1]) / 60));
  }

  return DEFAULT_LEASE_MINUTES;
}

function clamp(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_LEASE_MINUTES;
  return Math.min(MAX_LEASE_MINUTES, Math.max(1, Math.round(value)));
}

export function extractHands(raw: string): HandsExtract {
  const tasks: HandsTask[] = [];

  const reply = raw.replace(/<动手([^>]*)>([\s\S]*?)<\/动手>/g, (_match, head: string, body: string) => {
    const what = String(body).replace(/\s+/g, " ").trim().slice(0, MAX_TASK_LENGTH);
    if (what !== "" && !tasks.some((task) => task.what === what)) {
      tasks.push({ what, leaseMinutes: parseLease(String(head)) });
    }
    return "";
  });

  return { reply: reply.replace(/\n{3,}/g, "\n\n").trim(), tasks: tasks.slice(0, MAX_TASKS) };
}
