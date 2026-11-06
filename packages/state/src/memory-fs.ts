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
  /** 文本文件。测试里直接读写这个 map 很方便（篡改事件日志就靠它）。 */
  readonly files = new Map<string, string>();
  /** 二进制文件（备份包）。与 files 互斥：同一个路径只会在其中一边。 */
  readonly binaries = new Map<string, Uint8Array>();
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
    const text = this.files.get(path);
    if (text !== undefined) return text;
    const bytes = this.binaries.get(path);
    if (bytes !== undefined) return new TextDecoder().decode(bytes);
    throw new FileSystemError(`ENOENT: ${path}`);
  }

  async writeFile(path: string, data: string): Promise<void> {
    this.binaries.delete(path);
    this.files.set(path, data);
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const bytes = this.binaries.get(path);
    if (bytes !== undefined) return bytes.slice();
    const text = this.files.get(path);
    if (text !== undefined) return new TextEncoder().encode(text);
    throw new FileSystemError(`ENOENT: ${path}`);
  }

  async writeBytes(path: string, data: Uint8Array): Promise<void> {
    this.files.delete(path);
    this.binaries.set(path, data.slice());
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
    this.binaries.delete(path);
  }

  async mkdirp(path: string): Promise<void> {
    this.#dirs.add(path);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.binaries.has(path) || this.#dirs.has(path);
  }

  async list(dir: string): Promise<DirEntry[]> {
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    const files = new Set<string>();
    const directories = new Set<string>();

    for (const path of [...this.files.keys(), ...this.binaries.keys()]) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) files.add(rest);
      else directories.add(rest.slice(0, slash));
    }

    // 和真实文件系统一样：目录也是条目，否则递归遍历会漏掉嵌套文件
    return [
      ...[...directories].sort().map((name) => ({ name, kind: "directory" as const })),
      ...[...files].sort().map((name) => ({ name, kind: "file" as const })),
    ];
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
