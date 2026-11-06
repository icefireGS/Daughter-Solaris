import {
  GENESIS_HASH,
  sealRecord,
  verifyChain,
  type ChainProblem,
  type Event,
  type EventDraft,
} from "@daughter/contracts";
import type { FileSystemPort } from "./fs.js";

/**
 * `memory/events.ndjson`：append-only 事件日志，唯一真相源。
 *
 * 三条保证：
 * 1. 每次 append 之后 fsync —— 崩了要么有这条，要么没有，不会有半条；
 * 2. 每行带哈希链 —— 改了任何一行，`verify()` 都会指出来；
 * 3. id 必须严格递增 —— 时钟往回跳会在写入时当场失败，而不是悄悄写乱（T14）。
 */
export class EventLogError extends Error {
  override readonly name = "EventLogError";
}

export interface EventLogSnapshot {
  count: number;
  tail: string;
  lastId: string | null;
}

export interface EventLogOpenOptions {
  /**
   * 末尾有半条记录时是否自动丢弃。
   * 崩溃会发生这种情况；丢弃是安全的——那条从未被确认过。
   * 默认 false（拒绝启动），由调用方显式决定。
   */
  repair?: boolean;
}

export class EventLog {
  readonly #fs: FileSystemPort;
  readonly #path: string;
  readonly #ids = new Set<string>();
  #tail = GENESIS_HASH;
  #count = 0;
  #lastId: string | null = null;

  private constructor(fs: FileSystemPort, path: string) {
    this.#fs = fs;
    this.#path = path;
  }

  get path(): string {
    return this.#path;
  }

  get snapshot(): EventLogSnapshot {
    return { count: this.#count, tail: this.#tail, lastId: this.#lastId };
  }

  static async open(
    fs: FileSystemPort,
    path: string,
    options: EventLogOpenOptions = {},
  ): Promise<EventLog> {
    const log = new EventLog(fs, path);
    if (!(await fs.exists(path))) return log;

    let content = await fs.readFile(path);
    let torn = false;

    if (content.length > 0 && !content.endsWith("\n")) {
      torn = true;
      if (options.repair !== true) {
        throw new EventLogError(
          `${path} 的最后一条记录不完整（崩溃时写了一半）。` +
            "传 repair: true 会丢弃它——那条记录从未被确认过。",
        );
      }
      content = content.slice(0, content.lastIndexOf("\n") + 1);
    }

    const records = parseRecords(content, path);

    if (options.repair === true || torn) {
      const problems = verifyChain(records);
      if (problems.length > 0) {
        throw new EventLogError(
          `哈希链已损坏（${describeProblems(problems)}），拒绝自动修复。` +
            "要么从备份恢复，要么人工确认。",
        );
      }
      if (torn) {
        // 丢掉半条后重写；此时内容仍然是完整的若干行
        await fs.writeFile(path, content);
        await fs.syncFile(path);
      }
    }

    for (const record of records) {
      const { id, hash } = record;
      if (typeof id !== "string" || typeof hash !== "string") {
        throw new EventLogError(`${path} 里有记录缺少 id 或 hash`);
      }
      if (log.#ids.has(id)) throw new EventLogError(`事件 id 重复：${id}`);
      log.#ids.add(id);
      log.#tail = hash;
      log.#lastId = id;
    }
    log.#count = records.length;

    return log;
  }

  /**
   * 追加一条事件。调用方负责填好 `id` / `ts` / `type` / `source` / `data`。
   * 返回封口后的完整记录。
   */
  async append(draft: EventDraft): Promise<Event> {
    const { id } = draft;

    if (this.#ids.has(id)) throw new EventLogError(`事件 id 重复：${id}`);
    if (this.#lastId !== null && id <= this.#lastId) {
      throw new EventLogError(
        `事件 id 必须递增：新 id ${id} 不大于上一条 ${this.#lastId}（时钟往回跳了？）`,
      );
    }

    const sealed = sealRecord(draft as unknown as Record<string, unknown>, this.#tail);

    await this.#fs.appendFile(this.#path, `${JSON.stringify(sealed)}\n`);
    await this.#fs.syncFile(this.#path);

    const hash = String(sealed.hash);
    this.#tail = hash;
    this.#lastId = id;
    this.#count += 1;
    this.#ids.add(id);

    return sealed as unknown as Event;
  }

  async readAll(): Promise<Event[]> {
    if (!(await this.#fs.exists(this.#path))) return [];
    const content = await this.#fs.readFile(this.#path);
    return parseRecords(content, this.#path) as unknown as Event[];
  }

  /** 校验整条链。返回所有问题，空数组 = 干净。 */
  async verify(): Promise<ChainProblem[]> {
    return verifyChain((await this.readAll()) as unknown as Record<string, unknown>[]);
  }
}

function parseRecords(content: string, path: string): Record<string, unknown>[] {
  if (content.trim() === "") return [];

  const lines = content.split("\n");
  const records: Record<string, unknown>[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line.trim() === "") continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new TypeError("不是对象");
      }
      records.push(parsed as Record<string, unknown>);
    } catch (error) {
      throw new EventLogError(
        `${path} 第 ${index + 1} 行不是合法 JSON（${(error as Error).message}）`,
      );
    }
  }

  return records;
}

function describeProblems(problems: readonly ChainProblem[]): string {
  return problems
    .slice(0, 3)
    .map((problem) => `#${problem.index} ${problem.kind}`)
    .join("，");
}
