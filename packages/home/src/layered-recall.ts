/**
 * 一层一层地回忆。
 *
 * 人不是一次检索就完事的：先想起「左殇」，再想起「昨晚那条」，
 * 再想起「爸去睡了」。每一轮的查询都比上一轮更具体——
 * 因为她是顺着已经想起来的东西往下想的。
 *
 * 这里只负责**轮次**：每轮调一次调用方给的检索函数（向量/字面都行），
 * 从结果里挑出线索，拼进下一轮的查询。
 */

export interface RecallItem {
  id: string;
  text: string;
  when?: string;
}

/** 一轮检索：给定查询和已经知道的 id，回一批结果。 */
export type RecallSearch = (
  query: string,
  seen: ReadonlySet<string>,
) => Promise<readonly RecallItem[]>;

export interface LayeredRecallInput {
  /** 第一轮的查询：这一句原话 / 此刻在做什么 / 要做的事。 */
  query: string;
  search: RecallSearch;
  /** 最多几轮。 */
  rounds?: number;
  /** 每轮最多收几条（由检索函数自己控制也行）。 */
  perRound?: number;
  /** 已经知道的。 */
  exclude?: ReadonlySet<string>;
  /** 每轮都会调一次，用来记日志。 */
  onRound?: (round: { index: number; query: string; found: readonly RecallItem[] }) => void;
}

export interface LayeredRecallResult {
  items: RecallItem[];
  rounds: Array<{ index: number; query: string; found: string[] }>;
}

/**
 * 从一堆文字里挑"值得再查一次"的线索：短、具体、不重复。
 *
 * 中文取 2 字和 3 字的切片（不是贪心取最长——那样"左殇掉下"会吞掉"左殇"）。
 */
export function cluesOf(texts: readonly string[], max = 2): string[] {
  // 拿"上一轮找到的原句"当下一轮的查询线索——这是检索里的通行做法
  // （伪相关反馈）。切片挑词试过，挑出来都是"你说那"这种没用的。
  const cleaned = texts
    .map((text) =>
      text
        .replace(/\s+/g, " ")
        .replace(/^看：/, "")
        .replace(/[「」《》<>/\\]/g, "")
        .trim(),
    )
    .filter((text) => text.length >= 4);

  const out: string[] = [];
  for (const text of cleaned) {
    const fragment = text.slice(0, 24);
    if (out.some((existing) => existing.includes(fragment) || fragment.includes(existing))) continue;
    out.push(fragment);
    if (out.length >= max) break;
  }

  return out;
}

/** 迭代检索。 */
export async function layeredRecall(input: LayeredRecallInput): Promise<LayeredRecallResult> {
  const rounds = input.rounds ?? 2;
  const seen = new Set<string>(input.exclude ?? []);
  const items: RecallItem[] = [];
  const log: Array<{ index: number; query: string; found: string[] }> = [];

  let query = input.query;

  for (let index = 0; index < rounds; index += 1) {
    const found = await input.search(query, seen);
    if (found.length === 0) break;

    const fresh = found.filter((item) => !seen.has(item.id));
    if (fresh.length === 0) break;

    if (input.perRound !== undefined) {
      for (const item of fresh.slice(0, input.perRound)) {
        seen.add(item.id);
        items.push(item);
      }
    } else {
      for (const item of fresh) {
        seen.add(item.id);
        items.push(item);
      }
    }

    log.push({ index, query, found: fresh.map((item) => item.id) });
    input.onRound?.({ index, query, found: fresh });

    // 下一轮的查询 = 原话 + 这一轮找到的最具体的线索
    const clues = cluesOf(fresh.map((item) => item.text));
    if (clues.length === 0) break;
    query = `${input.query} ${clues.join(" ")}`;
  }

  return { items, rounds: log };
}
