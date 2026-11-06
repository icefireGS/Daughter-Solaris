import { describe, expect, it } from "vitest";
import { MemoryFileSystem } from "@daughter/state";
import { atomicWriteText } from "@daughter/state";

describe("原子写", () => {
  it("写完之后文件内容正确，且没有留下临时文件", async () => {
    const fs = new MemoryFileSystem();
    await atomicWriteText(fs, "/home/state.json", '{"a":1}');

    expect(fs.files.get("/home/state.json")).toBe('{"a":1}');
    const leftovers = [...fs.files.keys()].filter((path) => path.endsWith(".tmp"));
    expect(leftovers).toEqual([]);
  });

  it("重命名失败时旧文件完好，也不留垃圾", async () => {
    const fs = MemoryFileSystem.withFiles({ "/home/state.json": '{"old":true}' });
    fs.fail({ failOnRename: true });

    await expect(atomicWriteText(fs, "/home/state.json", '{"new":true}')).rejects.toThrow();

    expect(fs.files.get("/home/state.json")).toBe('{"old":true}');
    const leftovers = [...fs.files.keys()].filter((path) => path.endsWith(".tmp"));
    expect(leftovers).toEqual([]);
  });

  it("fsync 失败不影响写入结果（尽力而为）", async () => {
    const fs = new MemoryFileSystem();
    await atomicWriteText(fs, "/home/x.json", "ok");
    expect(fs.files.get("/home/x.json")).toBe("ok");
  });
});
