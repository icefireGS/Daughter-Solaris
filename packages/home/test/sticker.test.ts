import { describe, expect, it } from "vitest";
import { extractSticker } from "@daughter/core";
import { listStickers, stickerPath } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const AVAILABLE = ["打滚", "生气", "困"];

describe("她想发表情", () => {
  it("标记摘掉，名字留下来", () => {
    const out = extractSticker("好呀。<表情>打滚</表情>", AVAILABLE);
    expect(out.reply).toBe("好呀。");
    expect(out.sticker).toBe("打滚");
  });

  it("说出口的话里不带标记", () => {
    const out = extractSticker("<表情>生气</表情>不理你了。", AVAILABLE);
    expect(out.reply).not.toContain("表情");
  });

  it("库里没有的不发——不假装发过", () => {
    const out = extractSticker("哈<表情>跳舞</表情>", AVAILABLE);
    expect(out.sticker).toBeUndefined();
    expect(out.missing).toEqual(["跳舞"]);
  });

  it("一条最多一个，多写的丢掉", () => {
    const out = extractSticker("<表情>打滚</表情><表情>困</表情>嗯。", AVAILABLE);
    expect(out.sticker).toBe("打滚");
  });

  it("没有表情就什么都不动", () => {
    const out = extractSticker("在。", AVAILABLE);
    expect(out.sticker).toBeUndefined();
    expect(out.reply).toBe("在。");
  });

  it("库里没有名字就一个都不能发", () => {
    expect(extractSticker("<表情>打滚</表情>", []).sticker).toBeUndefined();
  });
});

describe("表情库在磁盘上", () => {
  it("文件名就是名字", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp("/home/daughter/stickers");
    await fs.writeFile("/home/daughter/stickers/打滚.gif", "x");
    await fs.writeFile("/home/daughter/stickers/困.png", "x");
    await fs.writeFile("/home/daughter/stickers/说明.txt", "x");

    expect((await listStickers(fs, "/home/daughter")).sort()).toEqual(["困", "打滚"]);
  });

  it("能找到文件，大小写和扩展名都认", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp("/home/daughter/stickers");
    await fs.writeFile("/home/daughter/stickers/HandRoll.GIF", "x");

    expect(await stickerPath(fs, "/home/daughter", "handroll")).toContain("HandRoll.GIF");
  });

  it("没有这个文件就返回 null", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp("/home/daughter/stickers");
    expect(await stickerPath(fs, "/home/daughter", "没有")).toBeNull();
  });

  it("没有目录也不崩", async () => {
    const fs = new MemoryFileSystem();
    expect(await listStickers(fs, "/nowhere")).toEqual([]);
  });
});
