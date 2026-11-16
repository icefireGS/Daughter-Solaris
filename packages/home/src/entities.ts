/**
 * 实体（人）的结构化记录。
 *
 * 一个人身上挂的不止一个名字：
 *   · 外部身份：QQ 号、昵称、备注
 *   · 他自称什么（"爸爸回来了"里的"爸爸"）
 *   · 她怎么叫他（preferred，可以是她自己起的）
 *   · 跟她的关系（父亲/朋友/陌生人）
 *   · 其他实体指向他的关系（谁是谁的谁）
 *
 * 这些放到一起才叫"认得这个人"。只存一个名字，换个昵称她就认不出了。
 *
 * 形状（v2）：
 *   {
 *     id: "entity:person:<qq>",
 *     kind: "person",
 *     identity: { qq, nickname, remark, selfCall: [] },   ← 外部给的身份
 *     names: ["示例联系人A", "700003", "爸"],            ← 别名集（自动包含 identity 里的值）
 *     preferred: "爸",                                     ← 她习惯怎么叫
 *     preferredBy: "her" | "derived",
 *     relations: [{ rel: "是父亲于", to: "entity:self" }],  ← 本体关系（以后进图）
 *     since, lastSeen
 *   }
 *
 * 认人靠 id；称呼靠 preferred；关系结构留给图和查询。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export type EntityKind = "person" | "work" | "topic" | "place";

export interface EntityIdentity {
  /** QQ 号等外部账号。 */
  qq?: string;
  /** QQ 昵称。 */
  nickname?: string;
  /** QQ 备注。 */
  remark?: string;
  /** 他说过自己叫什么（"叫我老王"）。**声明，不是认定**。 */
  saidNames?: string[];
}

export interface EntityRelation {
  /** 关系名：是父亲于 / 是朋友于 / 工作于… */
  rel: string;
  /** 指向的实体 id 或实体名。 */
  to: string;
}

export interface Entity {
  id: string;
  kind: EntityKind;
  /** 外部身份（结构化，不只一个名字）。 */
  identity?: EntityIdentity;
  /** 所有已知叫法。 */
  names: string[];
  /** 她习惯怎么叫。 */
  preferred: string;
  /** 称呼是谁定的。 */
  preferredBy?: "her" | "derived";
  /** 认定过的关系（可信）。 */
  relations?: EntityRelation[];
  /**
   * 他自己声称的关系——**没有经过认定**。
   * 任何账号都能说"我是你爸"，所以声明不等于事实。
   */
  claims?: Array<{ rel: string; to: string; saidAt: string }>;
  since: string;
  /** 最后一次出现（说话/被提到）。 */
  lastSeen?: string;
  /** 性别：QQ 资料预填，她也可以自己改。 */
  gender?: "male" | "female" | "unknown";
}

const FILE = "entities.json";

export function personEntityId(qq: string): string {
  return `entity:person:${qq}`;
}

/** 把 identity 里的名字都算进别名集。 */
function withIdentityNames(entity: Entity): Entity {
  const extra = [
    entity.identity?.nickname,
    entity.identity?.remark,
    entity.identity?.qq,
    ...(entity.identity?.saidNames ?? []),
  ].filter((value): value is string => typeof value === "string" && value.trim() !== "");

  return { ...entity, names: [...new Set([...entity.names, ...extra])] };
}

/** 读旧格式也能用（v1 只有 names/preferred/bound）。 */
function migrate(raw: unknown): Entity | null {
  if (typeof raw !== "object" || raw === null) return null;
  const item = raw as Partial<Entity> & { bound?: { qq?: string } };

  if (typeof item.id !== "string" || item.id === "") return null;

  const qq = item.identity?.qq ?? item.bound?.qq;
  const legacy = item.identity as { selfCall?: string[] } | undefined;
  const identity: EntityIdentity = {
    ...(item.identity ?? {}),
    ...(qq === undefined ? {} : { qq }),
    // 旧字段 selfCall 并进来
    ...(legacy?.selfCall === undefined
      ? {}
      : { saidNames: [...new Set([...(item.identity?.saidNames ?? []), ...legacy.selfCall])] }),
  };

  const names = Array.isArray(item.names) ? item.names.filter((n): n is string => typeof n === "string") : [];

  return withIdentityNames({
    id: item.id,
    kind: item.kind ?? "person",
    ...(Object.keys(identity).length === 0 ? {} : { identity }),
    names: names.length === 0 ? [item.id] : names,
    preferred:
      typeof item.preferred === "string" && item.preferred !== ""
        ? item.preferred
        : (identity.nickname ?? qq ?? item.id),
    ...(item.preferredBy === "her" || item.preferredBy === "derived"
      ? { preferredBy: item.preferredBy }
      : {}),
    ...(Array.isArray(item.relations) ? { relations: item.relations } : {}),
    ...(item.gender === "male" || item.gender === "female" || item.gender === "unknown"
      ? { gender: item.gender }
      : {}),
    since: typeof item.since === "string" ? item.since : new Date().toISOString(),
    ...(typeof item.lastSeen === "string" ? { lastSeen: item.lastSeen } : {}),
  });
}

export async function readEntities(fs: FileSystemPort, homeDir: string): Promise<Entity[]> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return [];
  try {
    const raw = JSON.parse(await fs.readFile(path)) as unknown[];
    return raw.flatMap((item) => {
      const migrated = migrate(item);
      return migrated === null ? [] : [migrated];
    });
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

export function findByQq(list: readonly Entity[], qq: string): Entity | undefined {
  return list.find((item) => item.identity?.qq === qq || item.id === personEntityId(qq));
}

/**
 * 认人：有就补身份信息（昵称/备注），没有就新建。
 * 称呼的默认值依次取：备注 → 昵称 → id。
 */
export function genderOf(sex: string): "male" | "female" | "unknown" {
  const clean = sex.trim().toLowerCase();
  if (clean === "male" || clean === "男") return "male";
  if (clean === "female" || clean === "女") return "female";
  return "unknown";
}

export async function setGender(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  sex: string,
): Promise<Entity | null> {
  const list = await readEntities(fs, homeDir);
  const found = list.find((item) => item.id === entityId);
  if (found === undefined) return null;
  const next = { ...found, gender: genderOf(sex) };
  await writeEntities(fs, homeDir, list.map((item) => (item.id === entityId ? next : item)));
  return next;
}

export async function ensurePerson(
  fs: FileSystemPort,
  homeDir: string,
  person: { qq: string; nickname?: string; remark?: string; sex?: string },
  now: Date,
): Promise<Entity> {
  const list = await readEntities(fs, homeDir);
  const found = findByQq(list, person.qq);

  const identity: EntityIdentity = {
    qq: person.qq,
    ...(person.nickname === undefined ? {} : { nickname: person.nickname }),
    ...(person.remark === undefined ? {} : { remark: person.remark }),
  };

  if (found !== undefined) {
    const mergedIdentity: EntityIdentity = { ...found.identity, ...identity };
    const next = withIdentityNames({
      ...found,
      identity: mergedIdentity,
      lastSeen: now.toISOString(),
      ...(person.sex === undefined
        ? {}
        : genderOf(person.sex) !== "unknown"
          ? { gender: genderOf(person.sex) }
          : found.gender === undefined
            ? { gender: "unknown" as const }
            : {}),
    });

    await writeEntities(
      fs,
      homeDir,
      list.map((item) => (item.id === found.id ? next : item)),
    );
    return next;
  }

  const created = withIdentityNames({
    id: personEntityId(person.qq),
    kind: "person" as const,
    identity,
    names: [person.qq],
    preferred: person.remark ?? person.nickname ?? person.qq,
    preferredBy: "derived" as const,
    since: now.toISOString(),
    lastSeen: now.toISOString(),
    ...(person.sex === undefined ? {} : { gender: genderOf(person.sex) }),
  });

  await writeEntities(fs, homeDir, [...list, created]);
  return created;
}

/** 她自己改称呼：原名字留在别名里。 */
export async function setPreferredName(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  name: string,
): Promise<Entity | null> {
  const list = await readEntities(fs, homeDir);
  const found = list.find((item) => item.id === entityId);
  if (found === undefined || name.trim() === "") return null;

  const next = withIdentityNames({
    ...found,
    preferred: name.trim(),
    preferredBy: "her" as const,
    names: [...found.names, name.trim()],
  });

  await writeEntities(
    fs,
    homeDir,
    list.map((item) => (item.id === entityId ? next : item)),
  );
  return next;
}

/** 加一个别名：不改当前称呼，只让她多认识一个叫法。 */
export async function addAlias(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  name: string,
  claimed = false,
): Promise<Entity | null> {
  const list = await readEntities(fs, homeDir);
  const found = list.find((item) => item.id === entityId);
  const clean = name.trim().slice(0, 24);
  if (found === undefined || clean === "") return null;

  const next = claimed
    ? withIdentityNames({
        ...found,
        identity: {
          ...found.identity,
          saidNames: [...new Set([...(found.identity?.saidNames ?? []), clean])],
        },
      })
    : withIdentityNames({ ...found, names: [...new Set([...found.names, clean])] });

  await writeEntities(
    fs,
    homeDir,
    list.map((item) => (item.id === entityId ? next : item)),
  );
  return next;
}

/** 他说过自己叫什么（声明）——只记原话，不认定。 */
export async function addSaidName(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  call: string,
): Promise<Entity | null> {
  const list = await readEntities(fs, homeDir);
  const found = list.find((item) => item.id === entityId);
  if (found === undefined || call.trim() === "") return null;

  const identity: EntityIdentity = {
    ...found.identity,
    saidNames: [...new Set([...(found.identity?.saidNames ?? []), call.trim()])],
  };

  const next = withIdentityNames({ ...found, identity });
  await writeEntities(
    fs,
    homeDir,
    list.map((item) => (item.id === entityId ? next : item)),
  );
  return next;
}

/** 他声称自己跟她什么关系。只是声明，不进"事实"那一栏。 */
export async function addClaim(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  claim: EntityRelation,
  now: Date,
): Promise<void> {
  const list = await readEntities(fs, homeDir);
  await writeEntities(
    fs,
    homeDir,
    list.map((item) => {
      if (item.id !== entityId) return item;
      const claims = item.claims ?? [];
      const exists = claims.some((c) => c.rel === claim.rel && c.to === claim.to);
      return exists ? item : { ...item, claims: [...claims, { ...claim, saidAt: now.toISOString() }] };
    }),
  );
}

/** 把一条声明提升为事实（经过认定之后才调）。 */
export async function confirmClaim(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  claim: EntityRelation,
  now: Date,
): Promise<void> {
  await addRelation(fs, homeDir, entityId, claim);
  const list = await readEntities(fs, homeDir);
  await writeEntities(
    fs,
    homeDir,
    list.map((item) =>
      item.id === entityId
        ? { ...item, claims: (item.claims ?? []).filter((c) => !(c.rel === claim.rel && c.to === claim.to)) }
        : item,
    ),
  );
  void now;
}

/** 加一条本体关系（以后由 nightly 图抽取合并进图）。 */
export async function addRelation(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  relation: EntityRelation,
): Promise<void> {
  const list = await readEntities(fs, homeDir);
  await writeEntities(
    fs,
    homeDir,
    list.map((item) => {
      if (item.id !== entityId) return item;
      const relations = item.relations ?? [];
      const exists = relations.some((r) => r.rel === relation.rel && r.to === relation.to);
      return exists ? item : { ...item, relations: [...relations, relation] };
    }),
  );
}

/** 名字 → 实体（preferred、别名、id 都能对上）。 */
export function resolveByName(list: readonly Entity[], name: string): Entity | undefined {
  const clean = name.trim();
  if (clean === "") return undefined;

  return (
    list.find((item) => item.preferred === clean) ??
    list.find((item) => item.names.includes(clean)) ??
    list.find((item) => item.id === clean) ??
    undefined
  );
}
