/**
 * 实体与称呼。
 *
 * 问题本质：记忆里只有字符串名字，没有"对象"。
 * 同一个人有 QQ 昵称、备注、id、她起的名字——这些是**别名集**；
 * 她习惯怎么叫，是**她的偏好**（preferred），不是任何外部字段。
 *
 * 用 id 认人，用 preferred 称呼。名字能重，id 不会。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export type EntityKind = "person" | "work" | "topic" | "place";

export interface Entity {
  /** 稳定身份：entity:person:<qq号> */
  id: string;
  kind: EntityKind;
  /** 所有已知叫法（别人怎么称呼、id、她起过的名字）。 */
  names: string[];
  /** 她习惯怎么叫。 */
  preferred: string;
  /** 这个称呼是她自己定的，还是外部给的默认值。 */
  preferredBy?: "her" | "derived";
  /** 外部绑定：qq 号等。 */
  bound?: { qq?: string };
  since: string;
}

const FILE = "entities.json";

export function personEntityId(qq: string): string {
  return `entity:person:${qq}`;
}

export async function readEntities(fs: FileSystemPort, homeDir: string): Promise<Entity[]> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return [];
  try {
    return JSON.parse(await fs.readFile(path)) as Entity[];
  } catch {
    return [];
  }
}

export async function writeEntities(
  fs: FileSystemPort,
  homeDir: string,
  list: Entity[],
): Promise<void> {
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(list, null, 2)}\n`);
}

/** 按 QQ 号找实体。 */
export function findByQq(list: readonly Entity[], qq: string): Entity | undefined {
  return list.find((item) => item.bound?.qq === qq || item.id === personEntityId(qq));
}

/**
 * 认人：有就更新别名，没有就新建。
 * 新建时 preferred 依次取：备注/昵称 → id。
 */
export async function ensurePerson(
  fs: FileSystemPort,
  homeDir: string,
  person: { qq: string; nickname?: string; remark?: string },
  now: Date,
): Promise<Entity> {
  const list = await readEntities(fs, homeDir);
  const found = findByQq(list, person.qq);

  const incoming = [person.remark, person.nickname, person.qq].filter(
    (name): name is string => typeof name === "string" && name.trim() !== "",
  );

  if (found !== undefined) {
    const merged = [...new Set([...found.names, ...incoming])];
    if (merged.length !== found.names.length) {
      const next = list.map((item) => (item.id === found.id ? { ...item, names: merged } : item));
      await writeEntities(fs, homeDir, next);
    }
    return { ...found, names: merged };
  }

  const created: Entity = {
    id: personEntityId(person.qq),
    kind: "person",
    names: [...new Set(incoming.length === 0 ? [person.qq] : incoming)],
    preferred: incoming[0] ?? person.qq,
    bound: { qq: person.qq },
    since: now.toISOString(),
  };

  await writeEntities(fs, homeDir, [...list, created]);
  return created;
}

/** 她自己改称呼：<名字>老爸</名字>。原名字留在别名里。 */
export async function setPreferredName(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  name: string,
): Promise<Entity | null> {
  const list = await readEntities(fs, homeDir);
  const found = list.find((item) => item.id === entityId);
  if (found === undefined || name.trim() === "") return null;

  const next: Entity = {
    ...found,
    preferred: name.trim(),
    preferredBy: "her",
    names: [...new Set([...found.names, name.trim()])],
  };

  await writeEntities(
    fs,
    homeDir,
    list.map((item) => (item.id === entityId ? next : item)),
  );
  return next;
}

/** 把名字解析成实体（账号里出现的人名/昵称/她起的名字都能对上）。 */
export function resolveByName(list: readonly Entity[], name: string): Entity | undefined {
  const clean = name.trim();
  if (clean === "") return undefined;

  return (
    list.find((item) => item.preferred === clean) ??
    list.find((item) => item.names.includes(clean)) ??
    undefined
  );
}
