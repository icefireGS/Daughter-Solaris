/**
 * 她自己要翻哪一段——**由她给出日期**，我们不做"前天是几号"的换算。
 *
 *   <回忆>2026-11-06</回忆>            翻那一天的记录
 *   <回忆>2026-11-06 晚上聊了什么</回忆>  同上，后半句只是她的说明
 *   <回忆>轮椅</回忆>                   没写日期就按内容找
 *
 * 日期算错是她的事；我们只负责把写的那一天原样倒出来。
 * 但她算错了，得能看出来**是不是我们给的事实有问题**——
 * 所以世界段里要写清楚今天几号、星期几、什么时区。
 */

export interface RecallTarget {
  /** 明确的日期（YYYY-MM-DD）。没写就是 null。 */
  date: string | null;
  /** 她说"最近 N 天"时填 N。跟 date 二选一。 */
  recentDays: number | null;
  /** 她自己写的说明（可能为空）。 */
  note: string;
}

const FULL_DATE = /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/;
const SHORT_DATE = /(?<!\d)(\d{1,2})[-/月](\d{1,2})日?(?!\d)/;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** 从她写的话里认出日期。没有就 null——**不猜**。 */
export function parseRecallTarget(query: string, now: Date = new Date(), timezone = "Asia/Shanghai"): RecallTarget {
  const trimmed = query.trim();

  const full = FULL_DATE.exec(trimmed);
  if (full !== null) {
    const [, y, m, d] = full;
    return {
      date: `${y}-${pad(Number(m))}-${pad(Number(d))}`,
      recentDays: null,
      note: trimmed.replace(full[0], "").trim(),
    };
  }

  const short = SHORT_DATE.exec(trimmed);
  if (short !== null) {
    // 没写年份就按今年；跨年写错是她的事，我们不替她补
    const year = Number(
      new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric" }).format(now),
    );
    const [, m, d] = short;
    return {
      date: `${year}-${pad(Number(m))}-${pad(Number(d))}`,
      recentDays: null,
      note: trimmed.replace(short[0], "").trim(),
    };
  }

  // "最近三天""最近7天"——天数她自己说，我们只按数字取
  const recent = /最近s*([一二三四五六七八九十d]+)s*天/.exec(trimmed);
  if (recent !== null) {
    const raw = recent[1] ?? "";
    const zh = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 } as Record<string, number>;
    const days = Number(raw) || zh[raw] || 3;
    return { date: null, recentDays: Math.min(30, days), note: trimmed.replace(recent[0], "").trim() };
  }

  return { date: null, recentDays: null, note: trimmed };
}

/** 这一天在某个时区的起止时刻（时区换算是算术，不是判断）。 */
export function dayBounds(date: string, timezone: string): { from: Date; to: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const noonUtc = new Date(`${date}T12:00:00Z`);
  if (!Number.isFinite(noonUtc.getTime())) return null;

  const localHour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", hour12: false }).format(
      noonUtc,
    ),
  );
  const offsetHours = 12 - (localHour % 24);

  const start = Date.parse(`${date}T00:00:00Z`) + offsetHours * 3_600_000;
  return { from: new Date(start), to: new Date(start + 86_400_000) };
}
