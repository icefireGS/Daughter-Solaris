/**
 * 绑定：谁是谁。
 *
 * 设计文档 §7.2 的铁律——**身份是通道属性，不是自称**。
 * 所以"我爸的 QQ"不是一句话，是一张只有父亲能改的表。
 *
 * 她做的不是"验证你是谁"。她做的是**认得**：
 * 这个通道上的这个号，是出生时就绑好的那个人。
 *
 * v2：一个平台账号写成 `channel:id`（qq:123 / wechat:wxid_xxx），
 * 同一个人可以绑多个平台。v1 的 father.qq 由 home 的读入层迁移。
 */

export type Channel = "local" | "qq" | "wechat";

/** `channel:id`，例如 qq:700003 / wechat:wxid_abc。 */
export type AccountKey = string;

export interface FatherBindings {
  local: boolean;
  /** `channel:id` 列表。 */
  accounts: AccountKey[];
}

export interface Bindings {
  v: 2;
  /** 父亲。本地通道默认算，外部账号要显式绑。 */
  father: FatherBindings;
  /** 熟人：`channel:id` → 关系库里的 person-id。 */
  acquaintances: Record<string, string>;
}

export const EMPTY_BINDINGS: Bindings = {
  v: 2,
  father: { local: true, accounts: [] },
  acquaintances: {},
};

export const accountKey = (channel: Channel, externalId: string): AccountKey =>
  `${channel}:${externalId.trim()}`;

/** 拆 `channel:id`；没有冒号就当 qq（兼容旧数据）。 */
export function parseAccountKey(key: string): { channel: Channel; id: string } | null {
  const at = key.indexOf(":");
  if (at <= 0) return null;
  const channel = key.slice(0, at);
  const id = key.slice(at + 1);
  if (channel !== "local" && channel !== "qq" && channel !== "wechat") return null;
  if (id.trim() === "") return null;
  return { channel, id };
}

export type ResolvedRole =
  | { role: "father" }
  | { role: "acquaintance"; personId: string }
  | { role: "stranger" };

/** 把（通道, 外部标识）变成"他是谁"。**纯查表，不做任何推断。** */
export function resolveRole(
  bindings: Bindings,
  channel: Channel,
  externalId?: string,
): ResolvedRole {
  if (channel === "local") {
    return bindings.father.local ? { role: "father" } : { role: "stranger" };
  }

  const id = externalId?.trim() ?? "";
  if (id === "") return { role: "stranger" };

  if (bindings.father.accounts.includes(accountKey(channel, id))) {
    return { role: "father" };
  }

  const personId = bindings.acquaintances[accountKey(channel, id)];
  if (personId !== undefined && personId.trim() !== "") {
    return { role: "acquaintance", personId };
  }

  return { role: "stranger" };
}

export interface BindingProblem {
  path: string;
  message: string;
}

/** 自检：绑定表错了会很安静地出错，所以每次写入前都查一遍。 */
export function inspectBindings(bindings: Bindings): BindingProblem[] {
  const problems: BindingProblem[] = [];

  if (!Array.isArray(bindings.father.accounts)) {
    problems.push({ path: "father.accounts", message: "必须是数组" });
  } else {
    const seen = new Set<string>();
    for (const key of bindings.father.accounts) {
      const parsed = parseAccountKey(key);
      if (parsed === null) {
        problems.push({ path: "father.accounts", message: `不是合法账号：${key}` });
      } else if (parsed.channel === "qq" && !/^\d{5,12}$/.test(parsed.id)) {
        problems.push({ path: "father.accounts", message: `不是合法 QQ 号：${key}` });
      }
      if (seen.has(key)) problems.push({ path: "father.accounts", message: `重复：${key}` });
      seen.add(key);
    }
  }

  for (const [key, personId] of Object.entries(bindings.acquaintances)) {
    if (parseAccountKey(key) === null) {
      problems.push({ path: `acquaintances.${key}`, message: "键必须形如 `qq:123456` / `wechat:wxid_xxx`" });
    }
    if (personId.trim() === "") {
      problems.push({ path: `acquaintances.${key}`, message: "person-id 不能为空" });
    }
  }

  return problems;
}

/** 给父亲加一个平台账号。**幂等。** */
export function addFatherAccount(
  bindings: Bindings,
  channel: Channel,
  externalId: string,
): Bindings {
  const key = accountKey(channel, externalId);
  if (bindings.father.accounts.includes(key)) return bindings;
  return {
    ...bindings,
    father: { ...bindings.father, accounts: [...bindings.father.accounts, key] },
  };
}

/** 兼容旧调用：加一个父亲的 QQ。 */
export function addFatherQq(bindings: Bindings, qq: string): Bindings {
  return addFatherAccount(bindings, "qq", qq);
}

/** 父亲在某个平台上的账号 id。 */
export function fatherAccountsOf(bindings: Bindings, channel: Channel): string[] {
  return bindings.father.accounts
    .map(parseAccountKey)
    .filter((parsed): parsed is { channel: Channel; id: string } => parsed !== null && parsed.channel === channel)
    .map((parsed) => parsed.id);
}

/** 把一个账号介绍成熟人（关联到关系库里的 person-id）。 */
export function addAcquaintance(
  bindings: Bindings,
  channel: Channel,
  externalId: string,
  personId: string,
): Bindings {
  return {
    ...bindings,
    acquaintances: { ...bindings.acquaintances, [accountKey(channel, externalId)]: personId.trim() },
  };
}
