/**
 * 文件缓存层：账本读一次就留在内存里，之后只追加。
 *
 * 以前每说一句话都要把 events.ndjson 整个读好几遍
 * （历史、记忆池、回忆、抽取各读一次），文件越长越慢。
 *
 * 这一层做的事：
 *   · readFile 第一次读进来，后面直接给内存里的
 *   · appendFile 写盘之后同步更新内存（不清空重读）
 *   · writeFile / remove / rename 真的改了，就把那一条作废
 *
 * **写盘失败时缓存不作数**——宁可下次重读，也不要给她一份假的记忆。
 */
import type { FileSystemPort } from "@daughter/state";

export function cachedFileSystem(inner: FileSystemPort): FileSystemPort {
  const cache = new Map<string, string>();

  const read = async (path: string): Promise<string> => {
    const cached = cache.get(path);
    if (cached !== undefined) return cached;

    const text = await inner.readFile(path);
    cache.set(path, text);
    return text;
  };

  return {
    ...inner,

    readFile: read,

    async writeFile(path: string, data: string): Promise<void> {
      await inner.writeFile(path, data);
      cache.set(path, data);
    },

    async appendFile(path: string, data: string): Promise<void> {
      await inner.appendFile(path, data);
      const cached = cache.get(path);
      if (cached === undefined) {
        // 还没读过：下一次 readFile 会从盘上取，这里不用猜
        return;
      }
      cache.set(path, cached + data);
    },

    async remove(path: string): Promise<void> {
      await inner.remove(path);
      cache.delete(path);
    },

    async rename(from: string, to: string): Promise<void> {
      await inner.rename(from, to);
      const moved = cache.get(from);
      cache.delete(from);
      if (moved !== undefined) cache.set(to, moved);
    },
  };
}
