import {
  appendFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import type { DirEntry, FileSystemPort } from "./fs.js";

/**
 * `node:fs` 的实现。
 *
 * `syncFile` / `syncDir` 是**尽力而为**：Windows 上目录 fsync 基本不支持，
 * 文件 fsync 在某些容器里会抛 EPERM。我们吞掉这些错误——
 * 崩溃一致性靠"原子重命名 + append-only"，fsync 只是加一道保险。
 */
export const nodeFileSystem: FileSystemPort = {
  readFile: (path) => readFile(path, "utf8"),

  writeFile: async (path, data) => {
    await writeFile(path, data, "utf8");
  },

  readBytes: async (path) => {
    const buffer = await readFile(path);
    return new Uint8Array(buffer);
  },

  writeBytes: async (path, data) => {
    await writeFile(path, data);
  },

  appendFile: async (path, data) => {
    await appendFile(path, data, "utf8");
  },

  rename: async (from, to) => {
    await rename(from, to);
  },

  remove: async (path) => {
    await rm(path, { force: true });
  },

  mkdirp: async (path) => {
    await mkdir(path, { recursive: true });
  },

  exists: async (path) => {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  },

  list: async (dir): Promise<DirEntry[]> => {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      kind: entry.isDirectory() ? "directory" : "file",
    }));
  },

  syncFile: async (path) => {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(path, "r+");
      await handle.sync();
    } catch {
      // 尽力而为，见文件头注释
    } finally {
      await handle?.close().catch(() => undefined);
    }
  },

  syncDir: async () => {
    // Windows 不接受对目录 fsync；POSIX 上也不是处处可用。跳过。
  },
};
