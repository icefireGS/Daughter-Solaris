/**
 * 把"昨天"换成日期。
 *
 * 这是**日历算术**，不是判断：一年有几个月、今天几号，跟她的想法无关。
 * "那天算不算发生了什么"才是她的判断——这里只负责把那天的记录摆出来。
 */

export interface DayRange {
  /** 这一天的 00:00（含）。 */
  from: Date;
  to: Date;
  /** 人话："11-07"。 */
  label: string;
}

/** 某个时区里，`offsetDays` 天前那一天的零点。 */
export function dayRange(now: Date, offsetDays: number, timezone: string): DayRange {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  const [y, m, d] = today.split("-").map(Number);

  const target = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + offsetDays));
  const iso = target.toISOString().slice(0, 10);

  // 该时区在这个日期上的偏移：拿当地正午反推
  const noonUtc = new Date(`${iso}T12:00:00Z`);
  const localHour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", hour12: false }).format(
      noonUtc,
    ),
  );
  const offsetHours = 12 - (localHour % 24);

  const start = new Date(Date.parse(`${iso}T00:00:00Z`) + offsetHours * 3_600_000);
  const end = new Date(Date.parse(`${iso}T00:00:00Z`) + (offsetHours + 24) * 3_600_000);

  return { from: start, to: end, label: iso.slice(5) };
}

/**
 * 认出"昨天/今天/前天"这种说法，换成日期区间。
 *
 * 只做**明确的**那几种；"上周"这种边界含糊的不猜——猜错比不猜更糟。
 */
export function dayRangeOf(query: string, now: Date, timezone: string): DayRange | null {
  if (/今天|今日/.test(query)) return dayRange(now, 0, timezone);
  if (/前天/.test(query)) return dayRange(now, -2, timezone);
  if (/大前天/.test(query)) return dayRange(now, -3, timezone);
  if (/昨天|昨日/.test(query)) return dayRange(now, -1, timezone);
  return null;
}

/** 一条时间戳落不落在这天。 */
export function inDay(ts: string, range: DayRange): boolean {
  const at = Date.parse(ts);
  return Number.isFinite(at) && at >= range.from.getTime() && at < range.to.getTime();
}
