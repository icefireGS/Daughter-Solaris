/**
 * 文件系统是个**端口**，不是直接调用 `node:fs`。
 *
 * 理由有两条：
 * 1. 测试要能注入"写一半就崩"的假文件系统（崩溃一致性是本项目的硬需求）；
 * 2. 她住在一个目录里，将来若要换载体（加密卷、远程盘），只换实现。
 */
export interface DirEntry {
  name: string;
  kind: "file" | "directory";
}

export interface FileSystemPort {
  readFile(path: string): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  /** 读原始字节。备份要打包 tar，不能只走文本。 */
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, data: Uint8Array): Promise<void>;
  appendFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdirp(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  list(dir: string): Promise<DirEntry[]>;
  /** 把文件内容刷到盘上。尽力而为：不支持的平台允许静默失败。 */
  syncFile(path: string): Promise<void>;
  /** 刷目录项。Windows 上通常不支持，允许静默失败。 */
  syncDir(path: string): Promise<void>;
}

export class FileSystemError extends Error {
  override readonly name = "FileSystemError";
}
