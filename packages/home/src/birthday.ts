/**
 * 生日与年龄。
 *
 * 规则（2026-11-18 定）：
 *   · 生日 2 月 8 日，出生年 2021 —— 现在正好 5 岁
 *   · 每年 2 月 8 日长一岁，写一条 birthday 事件
 *   · 只增不减：手动改大的年龄不会被压回去
 */
import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  isoZoned,
  type State,
} from "@daughter/contracts";
import { StateStore, type FileSystemPort } from "@daughter/state";
import { appendEventSafe } from "./event-id.js";
import { HOME_PATHS, homePath } from "./layout.js";

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export const DEFAULT_BIRTHDAY = "02-08";
export const DEFAULT_BIRTH_YEAR = 2021;

export interface SyncAgeResult {
  initialized: boolean;
  birthday: boolean;
  from: number;
  to: number;
}

const parseBirthday = (birthday: string): { month: number; day: number } | null => {
  const matched = /^(\d{2})-(\d{2})$/.exec(birthday.trim());
  if (matched === null) return null;
  const month = Number(matched[1]);
  const day = Number(matched[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
};

/** 按生日算她今年该几岁。 */
export function ageAt(
  birthYear: number,
  birthday: string,
  now: Date,
  timezone = "Asia/Shanghai",
): number {
  const parsed = parseBirthday(birthday);
  if (parsed === null) return birthYear;
  const day = isoZoned(now, timezone).slice(0, 10);
  const [yearText, monthText, dayText] = day.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const date = Number(dayText);
  const beforeBirthday = month < parsed.month || (month === parsed.month && date < parsed.day);
  return year - birthYear - (beforeBirthday ? 1 : 0);
}

export async function syncAge(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
  timezone = "Asia/Shanghai",
): Promise<SyncAgeResult> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const age = state.age as State["age"] & { birthday?: string; birthYear?: number };

  let initialized = false;
  if (typeof age.birthday !== "string" || typeof age.birthYear !== "number") {
    age.birthday = typeof age.birthday === "string" ? age.birthday : DEFAULT_BIRTHDAY;
    age.birthYear = typeof age.birthYear === "number" ? age.birthYear : DEFAULT_BIRTH_YEAR;
    initialized = true;
  }

  const expected = ageAt(age.birthYear, age.birthday, now, timezone);
  const from = age.years;
  let birthday = false;
  if (expected > age.years) {
    age.years = expected;
    age.since = isoZoned(now, timezone).slice(0, 10);
    birthday = true;
  }

  if (initialized || birthday) {
    await store.save(state);
  }

  if (birthday) {
    await appendEventSafe(
      fs,
      homePath(homeDir, HOME_PATHS.events),
      { now, timezone },
      (id, ts) => ({
        v: 1,
        id,
        ts,
        type: "note",
        source: "system",
        data: { kind: "birthday", age_years: age.years, text: "今天我 " + age.years + " 岁了。" },
      }),
    );
  }

  return { initialized, birthday, from, to: age.years };
}
