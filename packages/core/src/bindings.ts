/**
 * 绑定：谁是谁。
 *
 * 设计文档 §7.2 的铁律——**身份是通道属性，不是自称**。
 * 所以"我爸的 QQ"不是一句话，是一张只有父亲能改的表。
 *
 * 她做的不是"验证你是谁"。她做的是**认得**：
 * 这个通道上的这个号，是出生时就绑好的那个人。
 */

export type Channel = "local" | "qq";

export interface Bindings {
  v: 1;
  /** 父亲。本地通道默认算，QQ 号要显式绑。 */
  father: {
    local: boolean;
    qq: string[];
  };
  /** 熟人：`qq:123456` → 关系库里的 person-id。 */
  acquaintances: Record<string, string>;
}

export const EMPTY_BINDINGS: Bindings = {
  v: 1,
  father: { local: true, qq: [] },
  acquaintances: {},
};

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

  if (bindings.father.qq.includes(id)) return { role: "father" };

  const personId = bindings.acquaintances[`${channel}:${id}`];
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

  if (!Array.isArray(bindings.father.qq)) {
    problems.push({ path: "father.qq", message: "必须是数组" });
  } else {
    const seen = new Set<string>();
    for (const qq of bindings.father.qq) {
      if (!/^\d{5,12}$/.test(qq)) {
        problems.push({ path: "father.qq", message: `不是合法 QQ 号：${qq}` });
      }
      if (seen.has(qq)) {
        problems.push({ path: "father.qq", message: `重复：${qq}` });
      }
      seen.add(qq);
    }
  }

  for (const [key, personId] of Object.entries(bindings.acquaintances)) {
    if (!key.includes(":")) {
      problems.push({ path: `acquaintances.${key}`, message: "键必须形如 `qq:123456`" });
    }
    if (personId.trim() === "") {
      problems.push({ path: `acquaintances.${key}`, message: "person-id 不能为空" });
    }
  }

  return problems;
}

/** 加一个父亲的 QQ。**幂等。** */
export function addFatherQq(bindings: Bindings, qq: string): Bindings {
  const trimmed = qq.trim();
  if (bindings.father.qq.includes(trimmed)) return bindings;
  return { ...bindings, father: { ...bindings.father, qq: [...bindings.father.qq, trimmed] } };
}

/** 把一个 QQ 介绍成熟人（关联到关系库里的 person-id）。 */
export function addAcquaintance(
  bindings: Bindings,
  channel: Channel,
  externalId: string,
  personId: string,
): Bindings {
  return {
    ...bindings,
    acquaintances: { ...bindings.acquaintances, [`${channel}:${externalId.trim()}`]: personId.trim() },
  };
}
