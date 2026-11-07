import {
  EMPTY_PEOPLE,
  normalizePeople,
  recordEncounter,
  relationFor,
  type Encounter,
  type People,
  type PersonRecord,
  type PersonaRelation,
} from "@daughter/core";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * `relations/people.json` —— 她见过的人。
 *
 * 和绑定表分开存，因为**可写性不一样**：
 *   绑定表：只有父亲能改（她能读）
 *   这张表：她自己攒的（她也能改）
 */

export async function readPeople(
  fs: FileSystemPort,
  homeDir: string,
): Promise<People> {
  const path = homePath(homeDir, HOME_PATHS.people);
  if (!(await fs.exists(path))) return { ...EMPTY_PEOPLE };

  try {
    return normalizePeople(JSON.parse(await fs.readFile(path)));
  } catch {
    return { ...EMPTY_PEOPLE };
  }
}

export async function writePeople(
  fs: FileSystemPort,
  homeDir: string,
  people: People,
): Promise<void> {
  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.people),
    `${JSON.stringify(people, null, 2)}\n`,
  );
}

export interface MeetResult {
  people: People;
  record: PersonRecord | undefined;
  relation: PersonaRelation;
  /** 这一次是不是从陌生人变成了熟人。 */
  becameAcquaintance: boolean;
}

/** 记一次碰面，并回答"现在该把他当谁"。 */
export async function meet(
  fs: FileSystemPort,
  homeDir: string,
  encounter: Encounter,
): Promise<MeetResult> {
  const people = await readPeople(fs, homeDir);
  const before = relationFor(people, encounter.channel, encounter.externalId);
  const next = recordEncounter(people, encounter);

  await writePeople(fs, homeDir, next);

  const after = relationFor(next, encounter.channel, encounter.externalId);
  const key = `${encounter.channel}:${encounter.externalId.trim()}`;

  return {
    people: next,
    record: next.people[key],
    relation: after,
    becameAcquaintance: before === "stranger" && after === "acquaintance",
  };
}

export { describePerson, relationFor } from "@daughter/core";
export type { Encounter, People, PersonRecord };

/** 她说"记住他叫 X"。只改这一条记录，不动身份。 */
export async function setToldName(
  fs: FileSystemPort,
  homeDir: string,
  key: string,
  name: string,
): Promise<boolean> {
  const people = await readPeople(fs, homeDir);
  const record = people.people[key];
  if (record === undefined) return false;

  await writePeople(fs, homeDir, {
    ...people,
    people: { ...people.people, [key]: { ...record, toldName: name } },
  });
  return true;
}
