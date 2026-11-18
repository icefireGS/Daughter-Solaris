import {
  EMPTY_BINDINGS,
  inspectBindings,
  resolveRole,
  type Bindings,
  type Channel,
  type ResolvedRole,
} from "@daughter/core";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * `bindings.json` —— 谁是谁。
 *
 * 放在她家里，但**在受保护清单里**：她能读，不能改。
 * 她自己给自己绑一个"父亲"，那整个身份系统就没有意义了。
 */

export class BindingsError extends Error {
  override readonly name = "BindingsError";
}

export async function readBindings(
  fs: FileSystemPort,
  homeDir: string,
): Promise<Bindings> {
  const path = homePath(homeDir, HOME_PATHS.bindings);
  if (!(await fs.exists(path))) return { ...EMPTY_BINDINGS };

  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(path));
  } catch {
    throw new BindingsError(`${path} 不是合法 JSON。绑定表坏了，先修好它。`);
  }

  // v1 的 father.qq 在内存里迁移成 v2 的 accounts；写回时落 v2
  const value = parsed as {
    father?: { local?: unknown; accounts?: unknown; qq?: unknown };
    acquaintances?: unknown;
  };
  const rawAccounts = Array.isArray(value.father?.accounts)
    ? value.father.accounts.filter((item): item is string => typeof item === "string")
    : Array.isArray(value.father?.qq)
      ? value.father.qq
          .filter((item): item is string => typeof item === "string")
          .map((qq) => `qq:${qq}`)
      : [];
  return {
    v: 2,
    father: {
      local: value.father?.local !== false,
      accounts: [...new Set(rawAccounts.map((item) => item.trim()).filter((item) => item !== ""))],
    },
    acquaintances:
      typeof value.acquaintances === "object" && value.acquaintances !== null
        ? (value.acquaintances as Record<string, string>)
        : {},
  };
}

export async function writeBindings(
  fs: FileSystemPort,
  homeDir: string,
  bindings: Bindings,
): Promise<void> {
  const problems = inspectBindings(bindings);
  if (problems.length > 0) {
    throw new BindingsError(
      `绑定表不合法：\n- ${problems.map((problem) => `${problem.path}: ${problem.message}`).join("\n- ")}`,
    );
  }

  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.bindings),
    `${JSON.stringify(bindings, null, 2)}\n`,
  );
}

/** 旧绑定表落盘成 v2；已经是 v2 就什么都不做。返回是否改过。 */
export async function migrateBindingsFile(
  fs: FileSystemPort,
  homeDir: string,
): Promise<boolean> {
  const path = homePath(homeDir, HOME_PATHS.bindings);
  if (!(await fs.exists(path))) return false;
  let raw: { father?: { accounts?: unknown } } = {};
  try {
    raw = JSON.parse(await fs.readFile(path)) as typeof raw;
  } catch {
    return false;
  }
  if (Array.isArray(raw.father?.accounts)) return false;
  const bindings = await readBindings(fs, homeDir);
  await writeBindings(fs, homeDir, bindings);
  return true;
}

/** 一次登录检查：这个通道上的这个人，她该当成谁。 */
export function whoIs(
  bindings: Bindings,
  channel: Channel,
  externalId?: string,
): ResolvedRole {
  // 刻意不做任何"看起来像"的推断——只有表里有的才算。
  return resolveRole(bindings, channel, externalId);
}
