/**
 * 受约束的抽取：只许用 schema 里的类型和关系。
 *
 * 依据 docs/ontology-research.md：
 *   · Neo4j 的做法——先给 schema，抽取只输出白名单里的三元组
 *   · 越界的不存：宁可少，不要乱
 *   · 边带有效期：同一件事的新事实来了，旧的失效而不是删掉
 */

export type EntityType = "person" | "work" | "topic" | "event" | "place";

export interface EntitySpec {
  attrs: string[];
}

export interface RelationSpec {
  from: EntityType;
  to: EntityType;
}

/** 白名单。改动会写进 schema.json，抽取和校验都以它为准。 */
export const SCHEMA = {
  version: 1,
  entities: {
    person: { attrs: ["name", "relation"] },
    work: { attrs: ["title", "kind", "platform"] },
    topic: { attrs: ["name", "status"] },
    event: { attrs: ["verb", "at"] },
    place: { attrs: ["name"] },
  } satisfies Record<EntityType, EntitySpec>,
  relations: {
    看过: { from: "person", to: "work" },
    想知道: { from: "person", to: "topic" },
    属于: { from: "work", to: "work" },
    是角色于: { from: "topic", to: "work" },
    在: { from: "person", to: "work" },
    害怕: { from: "person", to: "topic" },
  } satisfies Record<string, RelationSpec>,
} as const;

export type RelationName = keyof typeof SCHEMA.relations;

export interface CandidateTriple {
  /** 主语：类型 + 名字。 */
  from: { type: EntityType; name: string };
  rel: string;
  to: { type: EntityType; name: string };
  /** 抽取依据的原话（一条事件里的句子）。 */
  evidence?: string;
}

export interface AcceptedTriple extends CandidateTriple {
  rel: RelationName;
}

/** 校验：类型在不在、关系在不在、两端类型对不对得上。 */
export function acceptTriple(triple: CandidateTriple): AcceptedTriple | null {
  const entityTypes = Object.keys(SCHEMA.entities) as EntityType[];
  if (!entityTypes.includes(triple.from.type)) return null;
  if (!entityTypes.includes(triple.to.type)) return null;
  if (triple.from.name.trim() === "" || triple.to.name.trim() === "") return null;

  const spec = (SCHEMA.relations as Record<string, RelationSpec>)[triple.rel];
  if (spec === undefined) return null;
  if (spec.from !== triple.from.type || spec.to !== triple.to.type) return null;

  return { ...triple, rel: triple.rel as RelationName };
}

/** 从模型回的东西里捞出三元组（容忍 ```json 包裹和多余的话）。 */
export function parseTriples(raw: string): AcceptedTriple[] {
  const jsonText = raw.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim();
  const start = jsonText.search(/[\[{]/);
  if (start < 0) return [];

  let data: unknown;
  try {
    data = JSON.parse(jsonText.slice(start));
  } catch {
    return [];
  }

  const list = Array.isArray(data)
    ? data
    : typeof data === "object" && data !== null && Array.isArray((data as { triples?: unknown }).triples)
      ? (data as { triples: unknown[] }).triples
      : [];

  return list
    .flatMap((item) => {
      const triple = item as Partial<CandidateTriple>;
      if (triple === null || typeof triple !== "object") return [];
      if (triple.from === undefined || triple.to === undefined || typeof triple.rel !== "string") return [];

      const accepted = acceptTriple({
        from: triple.from,
        to: triple.to,
        rel: triple.rel,
        ...(triple.evidence === undefined ? {} : { evidence: triple.evidence }),
      });

      if (accepted === null || isNoisyTriple(accepted)) return [];
      return [accepted];
    })
    .slice(0, 30);
}

/** 给模型的抽取提示：schema 内嵌，避免它自由发挥。 */
export const EXTRACT_PROMPT = [
  "从下面这些记录里，抽出**事实关系**。",
  "",
  "只能用这些实体类型：person（人）、work（作品/视频/游戏）、topic（话题/概念）、place（地方）、event（事件）。",
  "只能用这些关系：",
  ...Object.entries(SCHEMA.relations).map(([name, spec]) => `  ${name}：${spec.from} → ${spec.to}`),
  "",
  '输出 JSON 数组，每项：{"from":{"type":"…","name":"…"},"rel":"…","to":{"type":"…","name":"…"},"evidence":"原文一句"}',
  "",
  "规则：",
  "- 名字用**记录里的原词**，不要翻译、不要改写",
  "- 只抽记录里明确的，不推测",
  "- 没有合适关系就不抽（宁可空数组）",
  "- 最多 12 条",
].join("\n");

/** 抽取里的常见噪声，收进来之后图会脏。 */
const NOISE_NAME = /(吗|呢|什么|怎么|为什么|测试|是谁)$/u;
const NOISE_PREFIX = /^(测试|test)/u;

/** 这一条值得收吗。 */
export function isNoisyTriple(triple: AcceptedTriple): boolean {
  const name = triple.to.name.trim().replace(/^[《「【]|[》」】]$/gu, "");
  const from = triple.from.name.trim().replace(/^[《「【]|[》」】]$/gu, "");

  // 提问不是事实
  if (/[？?]$/u.test(name) || NOISE_NAME.test(name)) return true;
  if (NOISE_PREFIX.test(name)) return true;

  // "爸想知道…" 不是她的记忆；只有当主语是她自己时才收
  if (triple.rel === "想知道" && !/^(我|索拉里斯)$/u.test(from)) return true;

  return false;
}
