import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import type { FileSystemPort } from "./fs.js";

/**
 * 原子写：临时文件 → fsync → 重命名 → fsync 目录。
 *
 * 保证的是**要么看到旧值，要么看到新值**，不会出现半个 JSON。
 * 这个性质对 `state.json` 是硬要求：她在崩溃后醒来时读到的必须是一份完整的自传。
 *
 * 临时文件与目标同目录（跨盘 rename 不是原子的）。
 */
export async function atomicWriteText(
  fs: FileSystemPort,
  path: string,
  content: string,
): Promise<void> {
  const dir = dirname(path);
  await fs.mkdirp(dir);

  const temp = `${path}.${randomUUID()}.tmp`;

  try {
    await fs.writeFile(temp, content);
    await fs.syncFile(temp);
    await fs.rename(temp, path);
  } catch (error) {
    // 失败时清掉临时文件，别在目录里留垃圾
    await fs.remove(temp).catch(() => undefined);
    throw error;
  }

  await fs.syncDir(dir);
}

/** 读-改-写一个 JSON 文件，中间不允许别的写者插进来（单写者模型下的最简保证）。 */
export async function updateJsonFile<T>(
  fs: FileSystemPort,
  path: string,
  update: (current: T | undefined) => T,
): Promise<T> {
  const current = (await fs.exists(path)) ? (JSON.parse(await fs.readFile(path)) as T) : undefined;
  const next = update(current);
  await atomicWriteText(fs, path, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
