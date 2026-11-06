import { gunzipSync, gzipSync } from "node:zlib";

/**
 * 最小 ustar 读写 + gzip。
 *
 * 为什么自己写而不是引依赖：
 * 1. 核心包坚持零运行时依赖（ADR-0003），备份是她的身体的一部分；
 * 2. **备份必须能被别的工具打开**。tar.gz 是五十年的通用格式，
 *    二十年后没有我们这个程序，`tar -xzf` 照样能解开她。
 *
 * 只支持普通文件（typeflag '0'）。目录由文件路径隐含。
 */

const BLOCK = 512;
const NAME_LENGTH = 100;
const PREFIX_LENGTH = 155;

export class TarError extends Error {
  override readonly name = "TarError";
}

export interface TarEntry {
  path: string;
  data: Uint8Array;
  mode?: number;
  /** unix 秒。 */
  mtime?: number;
}

export function createTar(
  entries: readonly TarEntry[],
  options: { mtime?: number } = {},
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const mtime = options.mtime ?? Math.floor(Date.now() / 1000);

  for (const entry of entries) {
    const { name, prefix } = splitPath(entry.path);
    const header = new Uint8Array(BLOCK);

    writeString(header, 0, NAME_LENGTH, name);
    writeOctal(header, 100, 8, entry.mode ?? 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, entry.data.length);
    writeOctal(header, 136, 12, entry.mtime ?? mtime);
    header.fill(0x20, 148, 156); // 校验和字段先填空格
    header[156] = 0x30; // '0' = 普通文件
    writeString(header, 257, 6, "ustar\0");
    writeString(header, 263, 2, "00");
    writeString(header, 265, 32, "daughter");
    writeString(header, 297, 32, "daughter");
    writeOctal(header, 329, 8, 0);
    writeOctal(header, 337, 8, 0);
    writeString(header, 345, PREFIX_LENGTH, prefix);

    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    writeChecksum(header, checksum);

    chunks.push(header);
    chunks.push(entry.data);

    const padding = (BLOCK - (entry.data.length % BLOCK)) % BLOCK;
    if (padding > 0) chunks.push(new Uint8Array(padding));
  }

  // 结束标记：两个全零块
  chunks.push(new Uint8Array(BLOCK * 2));
  return concat(chunks);
}

export function readTar(archive: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;

  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK);

    if (header.every((byte) => byte === 0)) break;

    const name = readString(header, 0, NAME_LENGTH);
    const prefix = readString(header, 345, PREFIX_LENGTH);
    const size = readOctal(header, 124, 12);
    const typeflag = header[156] ?? 0;
    const stored = readOctal(header, 148, 8);

    const copy = header.slice();
    copy.fill(0x20, 148, 156);
    const computed = copy.reduce((sum, byte) => sum + byte, 0);
    if (computed !== stored) {
      throw new TarError(`tar 头校验和不符（偏移 ${offset}）：${computed} != ${stored}`);
    }

    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (dataEnd > archive.length) throw new TarError(`tar 数据越界（${name}）`);

    if (typeflag === 0x30 || typeflag === 0x00) {
      const path = prefix === "" ? name : `${prefix}/${name}`;
      entries.push({ path, data: archive.slice(dataStart, dataEnd) });
    }

    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;
  }

  return entries;
}

export function gzipBytes(data: Uint8Array): Uint8Array {
  return new Uint8Array(gzipSync(data, { level: 9 }));
}

export function gunzipBytes(data: Uint8Array): Uint8Array {
  return new Uint8Array(gunzipSync(data));
}

// --- 内部 ---------------------------------------------------------------

function splitPath(path: string): { name: string; prefix: string } {
  const bytes = new TextEncoder().encode(path);
  if (bytes.length <= NAME_LENGTH) return { name: path, prefix: "" };

  // 从右往左找切分点，让 prefix ≤155、name ≤100
  for (let index = path.length - 1; index > 0; index -= 1) {
    if (path[index] !== "/") continue;
    const prefix = path.slice(0, index);
    const name = path.slice(index + 1);
    if (
      new TextEncoder().encode(prefix).length <= PREFIX_LENGTH &&
      new TextEncoder().encode(name).length <= NAME_LENGTH
    ) {
      return { name, prefix };
    }
  }

  throw new TarError(`路径太长，无法放进 ustar 头：${path}`);
}

function writeString(target: Uint8Array, offset: number, length: number, value: string): void {
  const bytes = new TextEncoder().encode(value);
  const count = Math.min(bytes.length, length);
  target.set(bytes.subarray(0, count), offset);
}

function writeOctal(target: Uint8Array, offset: number, length: number, value: number): void {
  const text = Math.max(0, Math.floor(value)).toString(8).padStart(length - 1, "0");
  if (text.length > length - 1) throw new TarError(`数值放不进 ${length} 字节的八进制字段：${value}`);
  writeString(target, offset, length, `${text}\0`);
}

function writeChecksum(target: Uint8Array, checksum: number): void {
  const text = checksum.toString(8).padStart(6, "0");
  writeString(target, 148, 8, `${text}\0 `);
}

function readString(source: Uint8Array, offset: number, length: number): string {
  const slice = source.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  const bytes = end === -1 ? slice : slice.subarray(0, end);
  return new TextDecoder().decode(bytes).trim();
}

function readOctal(source: Uint8Array, offset: number, length: number): number {
  const raw = readString(source, offset, length).replace(/\0/g, "").trim();
  if (raw === "") return 0;
  const value = Number.parseInt(raw, 8);
  if (!Number.isFinite(value)) throw new TarError(`八进制字段非法：${JSON.stringify(raw)}`);
  return value;
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
