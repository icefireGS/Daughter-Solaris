import type { PersonaRelation } from "./persona.js";

/**
 * 她见过的人。
 *
 * 和 `bindings.json` 是两件事：
 *   - 绑定表是**父亲定的**（谁是谁），只有他能改
 *   - 这张表是**她自己攒的**（见过谁、几次、在哪）
 *
 * 群聊让她第一次能遇到父亲之外的人。如果见三次还当陌生人，
 * 那她就没有"认识"这个能力，只有一个每次都重新开始的记忆。
 */

export interface PersonRecord {
  nickname: string | null;
  firstMet: string;
  lastSeen: string;
  /** 见过几次（说过几次话）。 */
  times: number;
  /** 最后一次在哪见的，如 `group:700031`。 */
  where: string;
}

export interface People {
  v: 1;
  people: Record<string, PersonRecord>;
}

export const EMPTY_PEOPLE: People = { v: 1, people: {} };

/** 见够几次才算"认识"。**不是权限**，只是不再每次当陌生人。 */
export const ACQUAINTANCE_AFTER = 3;

export function personKey(channel: string, externalId: string): string {
  return `${channel}:${externalId.trim()}`;
}

export interface Encounter {
  channel: string;
  externalId: string;
  nickname?: string | null;
  where: string;
  at: string;
}

export function recordEncounter(people: People, encounter: Encounter): People {
  const key = personKey(encounter.channel, encounter.externalId);
  const existing = people.people[key];

  const next: PersonRecord =
    existing === undefined
      ? {
          nickname: encounter.nickname ?? null,
          firstMet: encounter.at,
          lastSeen: encounter.at,
          times: 1,
          where: encounter.where,
        }
      : {
          nickname: encounter.nickname ?? existing.nickname,
          firstMet: existing.firstMet,
          lastSeen: encounter.at,
          times: existing.times + 1,
          where: encounter.where,
        };

  return { v: 1, people: { ...people.people, [key]: next } };
}

/** 她该把这个人当成谁。见够次数才从陌生人变成熟人。 */
export function relationFor(
  people: People,
  channel: string,
  externalId: string,
): PersonaRelation {
  const record = people.people[personKey(channel, externalId)];
  if (record === undefined) return "stranger";
  return record.times >= ACQUAINTANCE_AFTER ? "acquaintance" : "stranger";
}

/** 人设里那一句。熟人要带上"见过几次"，否则"认识"是空的。 */
export function describePerson(record: PersonRecord | undefined): string | null {
  if (record === undefined) return null;
  const who = record.nickname ?? "一个没留名字的人";
  if (record.times < ACQUAINTANCE_AFTER) {
    return `${who}（见过一次）`;
  }
  return `${who}（我们见过 ${record.times} 次）`;
}

/** 读坏了就当没认识过——不要因为一行坏数据让她认错人。 */
export function normalizePeople(raw: unknown): People {
  if (typeof raw !== "object" || raw === null) return { ...EMPTY_PEOPLE };
  const typed = raw as { people?: unknown };
  if (typeof typed.people !== "object" || typed.people === null) {
    return { ...EMPTY_PEOPLE };
  }

  const people: Record<string, PersonRecord> = {};
  for (const [key, value] of Object.entries(typed.people as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const record = value as Partial<PersonRecord>;
    if (typeof record.times !== "number" || record.times < 1) continue;
    people[key] = {
      nickname: typeof record.nickname === "string" ? record.nickname : null,
      firstMet: typeof record.firstMet === "string" ? record.firstMet : "",
      lastSeen: typeof record.lastSeen === "string" ? record.lastSeen : "",
      times: Math.floor(record.times),
      where: typeof record.where === "string" ? record.where : "",
    };
  }

  return { v: 1, people };
}
