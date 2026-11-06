/**
 * 版本迁移。
 *
 * 规矩（docs/data-contract.md §7）：
 * - 迁移是**单向、可重放**的纯函数，不允许"就地手改"；
 * - `from → to` 必须逐版本，不允许跳版；
 * - 版本不兼容时**拒绝启动并给一句人话**，不要静默降级。
 */

export interface Migration {
  from: number;
  to: number;
  /** 一句话说明改了什么，迁移时写进日志。 */
  describe: string;
  migrate(doc: Record<string, unknown>): Record<string, unknown>;
}

export class MigrationError extends Error {
  override readonly name = "MigrationError";
}

export class MigrationRegistry {
  readonly targetVersion: number;
  readonly #byFrom = new Map<number, Migration>();

  constructor(targetVersion: number, migrations: readonly Migration[] = []) {
    if (!Number.isInteger(targetVersion) || targetVersion < 1) {
      throw new MigrationError(`目标版本必须 ≥1，收到 ${targetVersion}`);
    }
    this.targetVersion = targetVersion;
    for (const migration of migrations) this.register(migration);
  }

  register(migration: Migration): void {
    if (migration.to !== migration.from + 1) {
      throw new MigrationError(
        `迁移必须逐版本：${migration.from} → ${migration.to} 跳版了`,
      );
    }
    if (this.#byFrom.has(migration.from)) {
      throw new MigrationError(`版本 ${migration.from} 已有迁移，不能重复注册`);
    }
    this.#byFrom.set(migration.from, migration);
  }

  /** 读出文档的 `v`。缺失或非法直接抛错——不猜。 */
  versionOf(doc: unknown): number {
    if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
      throw new MigrationError("文档不是一个对象");
    }
    const version = (doc as Record<string, unknown>).v;
    if (!Number.isInteger(version) || (version as number) < 1) {
      throw new MigrationError(`文档缺少合法的版本号 v，收到 ${String(version)}`);
    }
    return version as number;
  }

  needsUpgrade(doc: unknown): boolean {
    return this.versionOf(doc) < this.targetVersion;
  }

  /**
   * 把文档升到目标版本。已经是目标版本时原样返回（同一个引用）。
   * 版本高于目标版本 = 数据比代码新 → 拒绝，不要试图"兼容"。
   */
  upgrade(doc: unknown): Record<string, unknown> {
    let current = this.versionOf(doc);

    if (current > this.targetVersion) {
      throw new MigrationError(
        `数据版本 ${current} 高于代码支持的 ${this.targetVersion}：` +
          "请升级程序，不要降级数据",
      );
    }

    let working = doc as Record<string, unknown>;
    let guard = 0;

    while (current < this.targetVersion) {
      const migration = this.#byFrom.get(current);
      if (migration === undefined) {
        throw new MigrationError(
          `缺少 v${current} → v${current + 1} 的迁移，无法升级到 v${this.targetVersion}`,
        );
      }
      const next = migration.migrate(working);
      if (next.v !== migration.to) {
        throw new MigrationError(
          `迁移 ${migration.from} → ${migration.to} 没有把 v 改成 ${migration.to}（得到 ${String(next.v)}）`,
        );
      }
      working = next;
      current = migration.to;
      guard += 1;
      if (guard > 100) throw new MigrationError("迁移陷入循环，已中止");
    }

    return working;
  }
}
