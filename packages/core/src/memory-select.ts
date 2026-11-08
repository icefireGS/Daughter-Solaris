/**
 * 记忆的统一选择。
 *
 * 以前是两套：对话走检索，疤/原则/缺口/接续走"按位置裁剪"——
 * 要么塞进一堆无关的，要么砍掉这次真需要的。
 *
 * 现在只有一套：**所有东西都是候选，按相关度竞争同一份预算**。
 * 预算按字符算，不按条数算——因为爆的是 token，不是条数。
 */

export type MemoryKind = "scar" | "guilt" | "principle" | "gap" | "resume" | "turn" | "diary" | "note";

export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  text: string;
  /** ISO 时间。越新越容易被想起。 */
  when?: string;
  /** 说这句话时的心情（可选，用于心情一致度）。 */
  valence?: number;
  /** 属于谁（线程/人）。不填就是公共的。 */
  person?: string;
}

export interface SelectInput {
  items: readonly MemoryItem[];
  /** 这一轮的话——检索的查询。 */
  query: string;
  /** 字符预算。 */
  budget?: number;
  now?: Date;
  /** 此刻的心情，用于心情一致度。 */
  currentValence?: number;
  /** 只从跟这个人有关的记忆里找。 */
  person?: string;
}

export interface SelectedMemory {
  id: string;
  kind: MemoryKind;
  text: string;
  score: number;
}

/** 不同种类的基础分量——不是"重要程度排序"，是"多容易被想起"。 */
const KIND_WEIGHT: Record<MemoryKind, number> = {
  scar: 3,
  guilt: 3,
  principle: 1.6,
  gap: 1.3,
  resume: 1.4,
  turn: 1,
  diary: 0.7,
  note: 0.9,
};

export const DEFAULT_MEMORY_BUDGET = 1200;

/** 一条记忆在此刻值多少。 */
export function memoryScore(input: {
  kind: MemoryKind;
  relevance: number;
  text?: string;
  when?: string;
  valence?: number;
  currentValence?: number;
  now: Date;
}): number {
  const at = input.when === undefined ? Number.NaN : Date.parse(input.when);
  const ageDays = Number.isFinite(at) ? Math.max(0, input.now.getTime() - at) / 86_400_000 : 0;

  // 三十天减一半
  const freshness = 0.5 ** (ageDays / 30);

  // 心情一致：差 0 → +30%，差满 → -30%
  let congruence = 1;
  if (input.valence !== undefined && input.currentValence !== undefined) {
    const gap = Math.min(2, Math.abs(input.valence - input.currentValence));
    congruence = 1 + 0.3 * (1 - gap);
  }

  // 她反复记下的原则分量更重：写过 3 次的，比写过 1 次的更容易被想起
  let reinforced = 1;
  const times = /（×(d+)）/u.exec(input.text ?? "");
  if (input.kind === "principle" && times !== null) {
    reinforced = 1 + 0.25 * Math.log2(Number(times[1]) + 1);
  }

  // 相关度为 0 的也不是直接扔掉：疤和原则即使这次没提到，
  // 也是她的一部分（分数低，但不为零）。这一点在下面的 selectMemories 里处理。
  return (0.15 + input.relevance) * KIND_WEIGHT[input.kind] * freshness * congruence * reinforced;
}

/** 极简的词重合相关度：查询里的字有多少出现在这条里。 */
export function overlapRelevance(query: string, text: string): number {
  const q = query.replace(/\s+/g, "");
  if (q === "") return 0;

  const haystack = text.replace(/\s+/g, "");
  let hit = 0;
  for (const char of new Set(q)) {
    if (haystack.includes(char)) hit += 1;
  }

  return hit / Math.min(q.length, 40);
}

/**
 * 按预算挑出这次要给她看的记忆。
 *
 * 规则：
 *   · 每条先算分（相关度 × 种类 × 新旧 × 心情）
 *   · 从高分往低分塞，塞满预算为止
 *   · **疤/内疚/原则永远至少各有一条**——那是她是谁，不该因为"这次没聊到"就消失
 */
export function selectMemories(input: SelectInput): SelectedMemory[] {
  const now = input.now ?? new Date();
  const budget = input.budget ?? DEFAULT_MEMORY_BUDGET;

  const pool =
    input.person === undefined
      ? [...input.items]
      : input.items.filter((item) => item.person === undefined || item.person === input.person);

  const scored = pool
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      text: item.text,
      score: memoryScore({
        kind: item.kind,
        relevance: overlapRelevance(input.query, item.text),
        text: item.text,
        ...(item.when === undefined ? {} : { when: item.when }),
        ...(item.valence === undefined ? {} : { valence: item.valence }),
        ...(input.currentValence === undefined ? {} : { currentValence: input.currentValence }),
        now,
      }),
      when: item.when,
    }))
    .sort((a, b) => b.score - a.score);

  // 疤/内疚/原则：各保底一条（最近的那条），无论这次聊没聊到
  const guaranteed = new Set<string>();
  for (const kind of ["scar", "guilt", "principle"] as MemoryKind[]) {
    const newest = scored
      .filter((item) => item.kind === kind)
      .sort((a, b) => (b.when ?? "").localeCompare(a.when ?? ""))[0];
    if (newest !== undefined) guaranteed.add(newest.id);
  }

  const chosen: SelectedMemory[] = [];
  let used = 0;

  // 先把保底的放进去
  for (const item of scored) {
    if (!guaranteed.has(item.id)) continue;
    const cost = item.text.length + 3;
    if (used + cost > budget) continue;
    chosen.push({ id: item.id, kind: item.kind, text: item.text, score: item.score });
    used += cost;
  }

  // 再按分数往下填
  for (const item of scored) {
    if (guaranteed.has(item.id)) continue;
    // 相关度为 0 的也留着（分低，排在后面）：她信过的事不该因为这次没聊到就消失
    if (item.score < 0.1) continue;

    const cost = item.text.length + 3;
    if (used + cost > budget) continue;

    chosen.push({ id: item.id, kind: item.kind, text: item.text, score: item.score });
    used += cost;
  }

  return chosen;
}

/**
 * 渲染成给她看的那一块。
 *
 * 一份预算，但**分开说**：疤是身上的、内疚是欠的、原则是信的、其余是记得的。
 * 混成一行她会分不清"我经历过"和"我相信"。
 */
export function renderMemories(memories: readonly SelectedMemory[]): string {
  if (memories.length === 0) return "";

  const group = (kinds: readonly MemoryKind[]): string[] =>
    memories.filter((memory) => kinds.includes(memory.kind)).map((memory) => `- ${memory.text}`);

  const blocks: string[] = [];

  const wounds = group(["scar"]);
  if (wounds.length > 0) blocks.push(["我身上留下的：", ...wounds].join("\n"));

  const debts = group(["guilt"]);
  if (debts.length > 0) blocks.push(["我欠着的：", ...debts].join("\n"));

  const beliefs = group(["principle"]);
  if (beliefs.length > 0) blocks.push(["你相信的事：", ...beliefs].join("\n"));

  const rest = group(["gap", "resume", "turn", "diary", "note"]);
  if (rest.length > 0) blocks.push(["我记得的：", ...rest].join("\n"));

  return blocks.join("\n\n");
}
