import type { DirEntry, FileSystemPort } from "./fs.js";
import { FileSystemError } from "./fs.js";

/**
 * 内存文件系统。测试用，也用来模拟故障。
 *
 * 故障注入是重点：
 * - `failOnRename`  —— 模拟"写完临时文件、重命名前崩溃"
 * - `failOnSync`    —— 模拟 fsync 不可用
 * - `truncateOnAppend` —— 模拟"追加写了一半"
 */
export interface MemoryFsOptions {
  failOnRename?: boolean;
  failOnSync?: boolean;
  /** 下一次 appendFile 只写前 n 个字符（模拟半条记录）。 */
  truncateOnAppend?: number;
}

export class MemoryFileSystem implements FileSystemPort {
  readonly files = new Map<string, string>();
  readonly #dirs = new Set<string>(["/"]);
  #failure: MemoryFsOptions = {};

  static withFiles(initial: Record<string, string>): MemoryFileSystem {
    const fs = new MemoryFileSystem();
    for (const [path, content] of Object.entries(initial)) fs.files.set(path, content);
    return fs;
  }

  fail(failure: MemoryFsOptions): void {
    this.#failure = failure;
  }

  clearFailure(): void {
    this.#failure = {};
  }

  async readFile(path: string): Promise<string> {
    const content = this.files.get(path);
    if (content === undefined) {
      throw new FileSystemError(`ENOENT: ${path}`);
    }
    return content;
  }

  async writeFile(path: string, data: string): Promise<void> {
    this.files.set(path, data);
  }

  async appendFile(path: string, data: string): Promise<void> {
    const previous = this.files.get(path) ?? "";
    const limit = this.#failure.truncateOnAppend;
    const chunk = limit === undefined ? data : data.slice(0, limit);
    if (limit !== undefined) this.#failure = {};
    this.files.set(path, previous + chunk);
  }

  async rename(from: string, to: string): Promise<void> {
    if (this.#failure.failOnRename === true) {
      throw new FileSystemError("EIO: rename 失败（注入）");
    }
    const content = this.files.get(from);
    if (content === undefined) throw new FileSystemError(`ENOENT: ${from}`);
    this.files.delete(from);
    this.files.set(to, content);
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }

  async mkdirp(path: string): Promise<void> {
    this.#dirs.add(path);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.#dirs.has(path);
  }

  async list(dir: string): Promise<DirEntry[]> {
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    const entries: DirEntry[] = [];
    for (const [path, content] of this.files) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest.includes("/")) continue;
      entries.push({ name: rest, kind: "file" });
      void content;
    }
    return entries;
  }

  async syncFile(): Promise<void> {
    if (this.#failure.failOnSync === true) {
      throw new FileSystemError("EIO: fsync 失败（注入）");
    }
  }

  async syncDir(): Promise<void> {
    // 内存里没有目录项要刷
  }
}
