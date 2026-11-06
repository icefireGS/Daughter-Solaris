import { describe, expect, it } from "vitest";
import { TarError, createTar, gunzipBytes, gzipBytes, readTar } from "@daughter/state";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const bytes = (text: string) => encoder.encode(text);

describe("tar", () => {
  it("写完再读，内容和路径都对得上", () => {
    const entries = [
      { path: "MANIFEST.json", data: bytes('{"format":"x"}') },
      { path: "home/core.md", data: bytes("# 我是谁\n") },
      { path: "home/memory/events.ndjson", data: bytes('{"a":1}\n{"b":2}\n') },
      { path: "home/empty.txt", data: new Uint8Array(0) },
    ];

    const archive = createTar(entries, { mtime: 1_700_000_000 });
    const restored = readTar(archive);

    expect(restored.map((entry) => entry.path)).toEqual(entries.map((entry) => entry.path));
    expect(decoder.decode(restored[1]?.data)).toBe("# 我是谁\n");
    expect(restored[3]?.data.length).toBe(0);
  });

  it("超过 100 字节的路径走 prefix 字段", () => {
    // ustar 的 name 只有 100 字节、prefix 只有 155 字节，所以用 ASCII 构造
    const longPath = `home/${"a".repeat(110)}/file.md`;
    const archive = createTar([{ path: longPath, data: bytes("x") }], { mtime: 1_700_000_000 });

    expect(readTar(archive)[0]?.path).toBe(longPath);
  });

  it("512 字节对齐：每条数据后有填充", () => {
    const archive = createTar([{ path: "a", data: bytes("x") }], { mtime: 1_700_000_000 });
    // 头 512 + 数据 512（1 字节 + 511 填充）+ 结束 1024
    expect(archive.length).toBe(512 + 512 + 1024);
  });

  it("头被改过就报错，而不是读出垃圾", () => {
    const archive = createTar([{ path: "a.txt", data: bytes("hello") }], { mtime: 1_700_000_000 });
    archive[0] = 0x62; // 改文件名首字节

    expect(() => readTar(archive)).toThrow(TarError);
    expect(() => readTar(archive)).toThrow(/校验和/);
  });

  it("gzip 往返", () => {
    const original = createTar([{ path: "a", data: bytes("压缩一下".repeat(100)) }]);
    const round = readTar(gunzipBytes(gzipBytes(original)));
    expect(decoder.decode(round[0]?.data)).toBe("压缩一下".repeat(100));
  });
});
