import {
  inspectState,
  type MigrationRegistry,
  type State,
} from "@daughter/contracts";
import { atomicWriteText } from "./atomic.js";
import type { FileSystemPort } from "./fs.js";

/**
 * `state.json` 的读写。
 *
 * 一条纪律：**写之前先自检**。宁可这次写失败，也不要把一份已经违反
 * 有界约束（无 evidence 的 dispositions、超量 needs）的状态落盘——
 * 那种状态一旦落盘，之后每一回合都会带着它。
 */
export class StateStoreError extends Error {
  override readonly name = "StateStoreError";
}

export interface LoadResult {
  state: State;
  /** 是否发生过版本迁移。为 true 时调用方应当落一条 `note` 事件。 */
  migrated: boolean;
  fromVersion: number;
}

export interface StateStoreOptions {
  /** 是否允许把未知字段原样保留（默认保留，迁移时更安全）。 */
  keepUnknown?: boolean;
}

export class StateStore {
  readonly #fs: FileSystemPort;
  readonly #path: string;
  readonly #registry: MigrationRegistry;
  readonly #options: StateStoreOptions;

  constructor(
    fs: FileSystemPort,
    path: string,
    registry: MigrationRegistry,
    options: StateStoreOptions = {},
  ) {
    this.#fs = fs;
    this.#path = path;
    this.#registry = registry;
    this.#options = options;
  }

  get path(): string {
    return this.#path;
  }

  async exists(): Promise<boolean> {
    return this.#fs.exists(this.#path);
  }

  async load(): Promise<LoadResult> {
    if (!(await this.#fs.exists(this.#path))) {
      throw new StateStoreError(`${this.#path} 不存在：她还没有出生（先跑 daughter init）`);
    }

    const raw = await this.#fs.readFile(this.#path);

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new StateStoreError(
        `${this.#path} 不是合法 JSON（${(error as Error).message}）。` +
          "不要猜，去看上一份备份。",
      );
    }

    const fromVersion = this.#registry.versionOf(parsed);
    const migrated = fromVersion < this.#registry.targetVersion;
    const upgraded = this.#registry.upgrade(parsed);

    const state = upgraded as unknown as State;
    this.#assertUsable(state);

    return { state, migrated, fromVersion };
  }

  async save(state: State): Promise<void> {
    this.#assertUsable(state);
    const body = JSON.stringify(state, null, 2);
    await atomicWriteText(this.#fs, this.#path, `${body}\n`);
    void this.#options;
  }

  #assertUsable(state: State): void {
    const report = inspectState(state);
    if (!report.ok) {
      throw new StateStoreError(
        `有界状态违反约束，拒绝写入：\n- ${report.problems.join("\n- ")}`,
      );
    }
  }
}
