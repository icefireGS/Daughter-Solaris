/**
 * 时间。
 *
 * 规矩（docs/development.md）：**业务代码里不许直接 `Date.now()`**。
 * 时间是注入的，否则没法测"睡了三天"。
 *
 * 另外：年龄与衰减用**单调增量**，不要用墙钟差值——
 * 用户改系统时间、夏令时、合盖唤醒都会让墙钟跳（threat-model T14）。
 */

export interface Clock {
  /** 当前时刻，epoch 毫秒。 */
  now(): number;
}

export const systemClock: Clock = {
  now: () => Date.now(),
};

export function fixedClock(ms: number): Clock {
  let current = ms;
  return {
    now: () => current,
  };
}

/** 可手动推进的假时钟，测试用。 */
export interface ManualClock extends Clock {
  advance(ms: number): number;
  set(ms: number): number;
}

export function manualClock(startMs = 0): ManualClock {
  let current = startMs;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
      return current;
    },
    set(ms: number) {
      current = ms;
      return current;
    },
  };
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/**
 * 把绝对时间拆成**指定时区**的本地分量。
 * 事件 id 用的是本地时间，所以这一步不能省。
 */
export function zonedParts(at: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = new Map<string, number>();
  for (const part of formatter.formatToParts(at)) {
    if (part.type === "literal") continue;
    parts.set(part.type, Number(part.value));
  }

  const year = parts.get("year");
  const month = parts.get("month");
  const day = parts.get("day");
  const hour = parts.get("hour");
  const minute = parts.get("minute");
  const second = parts.get("second");

  if (
    year === undefined || month === undefined || day === undefined ||
    hour === undefined || minute === undefined || second === undefined
  ) {
    throw new Error(`无法解析 ${timeZone} 的时间分量`);
  }

  return { year, month, day, hour, minute, second };
}
