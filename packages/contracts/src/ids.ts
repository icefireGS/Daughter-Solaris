/**
 * 事件 id：`ep:YYYYMMDDThhmmss-NNNN`。排序即时间序，人眼可读。
 * 变更 id：`ch:YYYYMMDDThhmmss-NNNN`。
 *
 * 时区由调用方决定（用 `zonedParts()` 拿本地时间分量），这里只做格式化与解析。
 */

export interface TimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface EventIdParts extends TimeParts {
  /** 同一秒内的序号，0–9999。 */
  seq: number;
}

const EVENT_ID_PATTERN = /^ep:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-(\d{4})$/;
const CHANGE_ID_PATTERN = /^ch:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-(\d{4})$/;

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

function assertParts(parts: TimeParts): void {
  const checks: Array<[number, number, number, string]> = [
    [parts.year, 1970, 9999, "year"],
    [parts.month, 1, 12, "month"],
    [parts.day, 1, 31, "day"],
    [parts.hour, 0, 23, "hour"],
    [parts.minute, 0, 59, "minute"],
    [parts.second, 0, 59, "second"],
  ];
  for (const [value, min, max, name] of checks) {
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RangeError(`时间分量 ${name} 越界：${value}（应在 ${min}–${max}）`);
    }
  }
}

export function formatEventId(parts: TimeParts, seq: number): string {
  assertParts(parts);
  if (!Number.isInteger(seq) || seq < 0 || seq > 9999) {
    throw new RangeError(`事件序号越界：${seq}（应在 0–9999）`);
  }
  return `ep:${pad(parts.year, 4)}${pad(parts.month, 2)}${pad(parts.day, 2)}` +
    `T${pad(parts.hour, 2)}${pad(parts.minute, 2)}${pad(parts.second, 2)}-${pad(seq, 4)}`;
}

export function formatChangeId(parts: TimeParts, seq: number): string {
  return formatEventId(parts, seq).replace(/^ep:/, "ch:");
}

function parseWith(pattern: RegExp, id: string): EventIdParts | null {
  const match = pattern.exec(id);
  if (match === null) return null;

  const [, year, month, day, hour, minute, second, seq] = match;
  if (year === undefined || month === undefined || day === undefined) return null;
  if (hour === undefined || minute === undefined || second === undefined) return null;
  if (seq === undefined) return null;

  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
    seq: Number(seq),
  };
}

export function parseEventId(id: string): EventIdParts | null {
  return parseWith(EVENT_ID_PATTERN, id);
}

export function parseChangeId(id: string): EventIdParts | null {
  return parseWith(CHANGE_ID_PATTERN, id);
}

export function isEventId(id: string): boolean {
  return EVENT_ID_PATTERN.test(id);
}
