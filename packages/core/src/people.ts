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
  /** QQ 昵称（跨语境的那个）。老的记录只有这个字段。 */
  nickname: string | null;
  /** 这个场合显示的名字（群名片优先）。 */
  name?: string;
  /**
   * 按语境的分身名字。
   *
   * 同一个人在 A 群叫"老王"、B 群叫"王哥"、私聊叫"喂"——
   * **认人靠号，叫法靠场合**。
   */
  names?: { private?: string; cards?: Record<string, string> };
  /**
   * 他告诉过我的名字。
   *
   * 和平台给的名字**分开存**：一个是他自己说的，一个是别人看见的。
   * 该用哪个，她自己判断。
   */
  toldName?: string;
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
  /** 这个场合显示的名字（群名片优先，私聊是昵称）。 */
  name?: string;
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
          ...(encounter.name === undefined ? {} : { names: recordName({}, encounter) }),
          firstMet: encounter.at,
          lastSeen: encounter.at,
          times: 1,
          where: encounter.where,
        }
      : {
          nickname: encounter.nickname ?? existing.nickname,
          ...(encounter.name === undefined ? {} : { names: recordName(existing.names ?? {}, encounter) }),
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
  const count =
    record.times < ACQUAINTANCE_AFTER ? "见过一次" : `我们见过 ${record.times} 次`;

  // 两个名字都给她：平台显示的，和他自己说的。**用哪个她自己判断。**
  const told =
    record.toldName === undefined ? "" : `；他告诉过我他叫「${record.toldName}」`;

  return `${who}（${count}${told}）`;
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

/** 这一次见到的名字该记到哪个格子里。 */
function recordName(
  names: NonNullable<PersonRecord["names"]>,
  encounter: Encounter,
): NonNullable<PersonRecord["names"]> {
  const name = encounter.name ?? "";
  if (name === "") return names;
  if (encounter.where === "private") return { ...names, private: name };
  const groupId = encounter.where.startsWith("group:") ? encounter.where.slice(6) : null;
  if (groupId === null) return names;
  return { ...names, cards: { ...(names.cards ?? {}), [groupId]: name } };
}

/**
 * 这一刻该叫他什么。
 *
 * 优先级：**这个场合里大家看到的名字** → 私聊昵称 → 他知道的名字 → QQ 昵称 → 号。
 * 刻意把"他告诉我的名字"放在场合名字之后：叫错群名片比叫出他的私名更尴尬，
 * 而后者她自己会看场合决定用不用。
 */
export function nameIn(record: PersonRecord | undefined, where: string, externalId?: string): string {
  if (record !== undefined) {
    const groupId = where.startsWith("group:") ? where.slice(6) : null;
    if (groupId !== null) {
      const card = record.names?.cards?.[groupId];
      if (typeof card === "string" && card.trim() !== "") return card.trim();
    }
    if (where === "private" && record.names?.private !== undefined) return record.names.private;
    if (record.nickname !== null && record.nickname !== "") return record.nickname;
  }
  return externalId === undefined ? "一个不认识的人" : `QQ ${externalId}`;
}
