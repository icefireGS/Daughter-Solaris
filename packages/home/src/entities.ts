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
 *     names: ["示例联系人B", "700003", "爸"],            ← 别名集（自动包含 identity 里的值）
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

/** 平台账号。同一个人可以有 QQ、微信等多个。 */
export interface EntityAccount {
  platform: "qq" | "wechat" | "local";
  /** 平台内唯一 id：QQ 号 / wxid。 */
  id: string;
  nickname?: string;
  remark?: string;
  /** 该平台最后一次出现。 */
  lastSeen?: string;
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
  /** 多平台账号；新代码读写这里。 */
  accounts?: EntityAccount[];
  /** 外部身份（QQ 兼容视图，由 accounts 派生；旧代码仍可读）。 */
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

/** 取账号；不传平台就是全部。 */
export function accountsOf(
  entity: Entity,
  platform?: EntityAccount["platform"],
): EntityAccount[] {
  const list = entity.accounts ?? [];
  return platform === undefined ? list : list.filter((account) => account.platform === platform);
}

export function accountOf(
  entity: Entity,
  platform: EntityAccount["platform"],
): EntityAccount | undefined {
  return (entity.accounts ?? []).find((account) => account.platform === platform);
}

export function accountKeyOf(account: EntityAccount): string {
  return `${account.platform}:${account.id}`;
}

export function findByAccount(
  list: readonly Entity[],
  platform: EntityAccount["platform"],
  id: string,
): Entity | undefined {
  return list.find((entity) =>
    (entity.accounts ?? []).some((account) => account.platform === platform && account.id === id),
  );
}

/** 把 accounts 投影成旧的 identity 视图，让旧代码继续能读。 */
function syncIdentity(entity: Entity): Entity {
  const accounts = entity.accounts ?? [];
  if (accounts.length === 0) return entity;
  const qq = accounts.find((account) => account.platform === "qq");
  const identity: EntityIdentity = {
    ...(entity.identity ?? {}),
    ...(qq === undefined
      ? {}
      : {
          qq: qq.id,
          ...(qq.nickname === undefined ? {} : { nickname: qq.nickname }),
          ...(qq.remark === undefined ? {} : { remark: qq.remark }),
        }),
  };
  return { ...entity, identity };
}

/** 把账号上的昵称/备注/号都算进别名集。 */
function withAccountNames(entity: Entity): Entity {
  const extra = (entity.accounts ?? []).flatMap((account) => [
    account.nickname,
    account.remark,
    account.id,
  ]);
  const legacy = [
    entity.identity?.nickname,
    entity.identity?.remark,
    entity.identity?.qq,
    ...(entity.identity?.saidNames ?? []),
  ];
  const names = [...new Set([...entity.names, ...extra, ...legacy].filter(
    (value): value is string => typeof value === "string" && value.trim() !== "",
  ))];
  return syncIdentity({ ...entity, names });
}

/** 读旧格式也能用（v1 只有 names/preferred/bound；v2 只有 identity.qq）。 */
function migrate(raw: unknown): Entity | null {
  if (typeof raw !== "object" || raw === null) return null;
  const item = raw as Partial<Entity> & { bound?: { qq?: string } };

  if (typeof item.id !== "string" || item.id === "") return null;

  const legacy = item.identity as { selfCall?: string[] } | undefined;
  const saidNames = [
    ...new Set([...(item.identity?.saidNames ?? []), ...(legacy?.selfCall ?? [])]),
  ];
  const givenAccounts = Array.isArray(item.accounts)
    ? item.accounts.filter(
        (account): account is EntityAccount =>
          typeof account === "object" &&
          account !== null &&
          (account.platform === "qq" || account.platform === "wechat" || account.platform === "local") &&
          typeof account.id === "string" &&
          account.id.trim() !== "",
      )
    : [];
  const qq = item.identity?.qq ?? item.bound?.qq;
  const accounts =
    givenAccounts.length > 0
      ? givenAccounts
      : qq === undefined
        ? []
        : [
            {
              platform: "qq" as const,
              id: qq,
              ...(item.identity?.nickname === undefined ? {} : { nickname: item.identity.nickname }),
              ...(item.identity?.remark === undefined ? {} : { remark: item.identity.remark }),
            },
          ];

  const identity: EntityIdentity = {
    ...(item.identity ?? {}),
    ...(saidNames.length === 0 ? {} : { saidNames }),
  };

  const names = Array.isArray(item.names)
    ? item.names.filter((name): name is string => typeof name === "string")
    : [];

  return withAccountNames({
    id: item.id,
    kind: item.kind ?? "person",
    ...(accounts.length === 0 ? {} : { accounts }),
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
  return (
    findByAccount(list, "qq", qq) ??
    list.find((item) => item.identity?.qq === qq || item.id === personEntityId(qq))
  );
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

export interface AccountInput {
  platform: EntityAccount["platform"];
  id: string;
  nickname?: string;
  remark?: string;
  sex?: string;
}

const sanitizeId = (value: string): string =>
  value.trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);

export function entityIdForAccount(platform: EntityAccount["platform"], id: string): string {
  if (platform === "qq") return personEntityId(id);
  if (platform === "wechat") return `entity:person:wx_${sanitizeId(id)}`;
  return `entity:person:${platform}_${sanitizeId(id)}`;
}

/** 认人：有就补账号信息，没有就新建。 */
export async function ensureAccount(
  fs: FileSystemPort,
  homeDir: string,
  account: AccountInput,
  now: Date,
): Promise<Entity> {
  const list = await readEntities(fs, homeDir);
  const id = account.id.trim();
  const found =
    findByAccount(list, account.platform, id) ??
    (account.platform === "qq" ? findByQq(list, id) : undefined);

  const nextAccount: EntityAccount = {
    platform: account.platform,
    id,
    ...(account.nickname === undefined ? {} : { nickname: account.nickname }),
    ...(account.remark === undefined ? {} : { remark: account.remark }),
    lastSeen: now.toISOString(),
  };

  if (found !== undefined) {
    const accounts = found.accounts ?? [];
    const index = accounts.findIndex(
      (item) => item.platform === account.platform && item.id === id,
    );
    const existing = index < 0 ? undefined : accounts[index];
    const merged: EntityAccount =
      existing === undefined
        ? nextAccount
        : {
            platform: existing.platform,
            id: existing.id,
            ...(account.nickname ?? existing.nickname) === undefined
              ? {}
              : { nickname: account.nickname ?? existing.nickname },
            ...(account.remark ?? existing.remark) === undefined
              ? {}
              : { remark: account.remark ?? existing.remark },
            lastSeen: now.toISOString(),
          };
    const next = withAccountNames({
      ...found,
      accounts: index < 0 ? [...accounts, merged] : accounts.map((item, at) => (at === index ? merged : item)),
      lastSeen: now.toISOString(),
      ...(account.sex === undefined
        ? {}
        : genderOf(account.sex) !== "unknown"
          ? { gender: genderOf(account.sex) }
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

  const created = withAccountNames({
    id: entityIdForAccount(account.platform, id),
    kind: "person" as const,
    accounts: [nextAccount],
    names: [id],
    preferred: account.remark ?? account.nickname ?? id,
    preferredBy: "derived" as const,
    since: now.toISOString(),
    lastSeen: now.toISOString(),
    ...(account.sex === undefined ? {} : { gender: genderOf(account.sex) }),
  });

  await writeEntities(fs, homeDir, [...list, created]);
  return created;
}

/** 兼容旧入口：认一个 QQ。 */
export async function ensurePerson(
  fs: FileSystemPort,
  homeDir: string,
  person: { qq: string; nickname?: string; remark?: string; sex?: string },
  now: Date,
): Promise<Entity> {
  return ensureAccount(
    fs,
    homeDir,
    {
      platform: "qq",
      id: person.qq,
      ...(person.nickname === undefined ? {} : { nickname: person.nickname }),
      ...(person.remark === undefined ? {} : { remark: person.remark }),
      ...(person.sex === undefined ? {} : { sex: person.sex }),
    },
    now,
  );
}

/**
 * 把 source 合并进 target：账号、别名、关系都并过去，然后删掉 source。
 * 用于「新加的微信其实是我已经认识的姑姑」这种场景。
 */
export async function mergeEntities(
  fs: FileSystemPort,
  homeDir: string,
  sourceId: string,
  targetId: string,
  now: Date = new Date(),
): Promise<Entity | null> {
  if (sourceId === targetId) return null;
  const list = await readEntities(fs, homeDir);
  const source = list.find((item) => item.id === sourceId);
  const target = list.find((item) => item.id === targetId);
  if (source === undefined || target === undefined) return null;

  const accountKey = (account: EntityAccount): string => `${account.platform}:${account.id}`;
  const accounts = [...(target.accounts ?? [])];
  for (const account of source.accounts ?? []) {
    if (!accounts.some((item) => accountKey(item) === accountKey(account))) accounts.push(account);
  }

  const names = [...new Set([...target.names, ...source.names].filter((name) => name.trim() !== ""))];
  const relationKey = (relation: EntityRelation): string => `${relation.rel}\u0000${relation.to}`;
  const relations = [...(target.relations ?? [])];
  for (const relation of source.relations ?? []) {
    if (relation.to === target.id) continue;
    const next = relation.to === source.id ? { ...relation, to: target.id } : relation;
    if (!relations.some((item) => relationKey(item) === relationKey(next))) relations.push(next);
  }
  const claims = [...(target.claims ?? [])];
  for (const claim of source.claims ?? []) {
    if (!claims.some((item) => item.rel === claim.rel && item.to === claim.to)) claims.push(claim);
  }

  const pickEarlier = (a: string, b: string): string => {
    const ta = Date.parse(a);
    const tb = Date.parse(b);
    return Number.isFinite(ta) && Number.isFinite(tb) ? (ta <= tb ? a : b) : a;
  };
  const pickLater = (a: string | undefined, b: string | undefined): string | undefined => {
    const ta = a === undefined ? NaN : Date.parse(a);
    const tb = b === undefined ? NaN : Date.parse(b);
    if (!Number.isFinite(ta) && !Number.isFinite(tb)) return a ?? b;
    if (!Number.isFinite(ta)) return b;
    if (!Number.isFinite(tb)) return a;
    return ta >= tb ? a : b;
  };

  const lastSeen = pickLater(target.lastSeen, source.lastSeen) ?? now.toISOString();
  const merged = withAccountNames(
    syncIdentity({
      ...target,
      accounts,
      names,
      relations,
      ...(claims.length === 0 ? {} : { claims }),
      preferred: target.preferred || source.preferred,
      ...(target.preferredBy === undefined && source.preferredBy === undefined
        ? {}
        : { preferredBy: target.preferredBy ?? source.preferredBy }),
      ...(target.gender === undefined && source.gender === undefined
        ? {}
        : { gender: target.gender ?? source.gender }),
      since: pickEarlier(target.since, source.since),
      lastSeen,
    }),
  );

  // 其他实体指向 source 的关系改指 target，然后删掉 source
  const nextList = list
    .filter((item) => item.id !== source.id)
    .map((item) => {
      if (item.id === target.id) return merged;
      if (item.relations === undefined) return item;
      const nextRelations = item.relations.map((relation) =>
        relation.to === source.id ? { ...relation, to: target.id } : relation,
      );
      return { ...item, relations: nextRelations };
    });
  await writeEntities(fs, homeDir, nextList);
  return merged;
}

/** 给已有实体挂一个新平台账号。 */
export async function addEntityAccount(  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  account: { platform: EntityAccount["platform"]; id: string; nickname?: string; remark?: string },
): Promise<Entity | null> {
  const list = await readEntities(fs, homeDir);
  const found = list.find((item) => item.id === entityId);
  const id = account.id.trim();
  if (found === undefined || id === "") return null;
  const accounts = found.accounts ?? [];
  if (accounts.some((item) => item.platform === account.platform && item.id === id)) return found;
  const next = withAccountNames({
    ...found,
    accounts: [
      ...accounts,
      {
        platform: account.platform,
        id,
        ...(account.nickname === undefined ? {} : { nickname: account.nickname }),
        ...(account.remark === undefined ? {} : { remark: account.remark }),
      },
    ],
  });
  await writeEntities(
    fs,
    homeDir,
    list.map((item) => (item.id === entityId ? next : item)),
  );
  return next;
}

/** 摘掉一个平台账号（账号本身不会被删，只是不再挂在这个实体上）。 */
export async function removeEntityAccount(
  fs: FileSystemPort,
  homeDir: string,
  entityId: string,
  platform: EntityAccount["platform"],
  id: string,
): Promise<Entity | null> {
  const list = await readEntities(fs, homeDir);
  const found = list.find((item) => item.id === entityId);
  if (found === undefined) return null;
  const next = withAccountNames({
    ...found,
    accounts: (found.accounts ?? []).filter(
      (account) => !(account.platform === platform && account.id === id),
    ),
  });
  await writeEntities(
    fs,
    homeDir,
    list.map((item) => (item.id === entityId ? next : item)),
  );
  return next;
}

/** 把旧 entities.json 里 identity.qq 迁成 accounts[]；返回改了几个人。 */
export async function migrateEntityAccounts(
  fs: FileSystemPort,
  homeDir: string,
): Promise<number> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return 0;
  let raw: unknown[];
  try {
    raw = JSON.parse(await fs.readFile(path)) as unknown[];
  } catch {
    return 0;
  }
  const needsMigration = raw.some(
    (item) =>
      typeof item !== "object" ||
      item === null ||
      !Array.isArray((item as { accounts?: unknown }).accounts) ||
      (item as { accounts?: unknown[] }).accounts?.length === 0,
  );
  if (!needsMigration) return 0;
  const migrated = raw.flatMap((item) => {
    const entity = migrate(item);
    return entity === null ? [] : [entity];
  });
  const changed = migrated.filter(
    (entity) => (entity.accounts ?? []).length > 0,
  ).length;
  await writeEntities(fs, homeDir, migrated);
  return changed;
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

  const next = withAccountNames({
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
    ? withAccountNames({
        ...found,
        identity: {
          ...found.identity,
          saidNames: [...new Set([...(found.identity?.saidNames ?? []), clean])],
        },
      })
    : withAccountNames({ ...found, names: [...new Set([...found.names, clean])] });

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

  const next = withAccountNames({ ...found, identity });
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
