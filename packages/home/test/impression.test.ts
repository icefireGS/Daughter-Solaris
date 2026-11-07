import { describe, expect, it } from "vitest";
import { extractImpression, MAX_IMPRESSION_LENGTH } from "@daughter/core";
import { appendImpression, impressionFile, initHome, readImpression } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-07T12:00:00+08:00");
const TZ = "Asia/Shanghai";

describe("她给人写印象", () => {
  it("抠出标记里的内容", () => {
    const out = extractImpression("好呀。<印象>他说话很直</印象>");
    expect(out.reply).toBe("好呀。");
    expect(out.impressions).toEqual(["他说话很直"]);
  });

  it("一条话里可以写多条", () => {
    const out = extractImpression("<印象>他很有礼貌</印象><印象>他不太爱说话</印象>");
    expect(out.impressions).toHaveLength(2);
  });

  it("说出去的正文里不带标记", () => {
    expect(extractImpression("<印象>他很直</印象>嗯。").reply).not.toContain("印象");
  });

  it("太长就截断——一行，不是一份档案", () => {
    const long = "很".repeat(300);
    expect(extractImpression(`<印象>${long}</印象>`).impressions[0]!.length).toBeLessThanOrEqual(
      MAX_IMPRESSION_LENGTH,
    );
  });

  it("没有标记就什么都不动", () => {
    const out = extractImpression("在。");
    expect(out.impressions).toEqual([]);
    expect(out.reply).toBe("在。");
  });
});

describe("每人一页", () => {
  it("线程 key 变成安全文件名", () => {
    expect(impressionFile("qq:700012")).toBe("qq-700012.md");
    expect(impressionFile("qq:group:700031")).toBe("qq-group-700031.md");
  });

  it("写了就能读回来", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await appendImpression(fs, DIR, "qq:700012", "他说话很直", NOW, TZ);

    const text = await readImpression(fs, DIR, "qq:700012");
    expect(text).toContain("他说话很直");
    expect(text).toContain("2026-11-07");
  });

  it("一个人和另一个人的印象不会混", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await appendImpression(fs, DIR, "qq:1", "甲的话", NOW, TZ);
    await appendImpression(fs, DIR, "qq:2", "乙的话", NOW, TZ);

    expect(await readImpression(fs, DIR, "qq:1")).not.toContain("乙的话");
  });

  it("攒太多只留最近二十条", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    for (let index = 0; index < 25; index += 1) {
      await appendImpression(fs, DIR, "qq:9", `第${index}条`, NOW, TZ);
    }

    const lines = (await readImpression(fs, DIR, "qq:9"))!.split("\n").filter(Boolean);
    expect(lines).toHaveLength(20);
    expect(lines[lines.length - 1]).toContain("第24条");
  });

  it("没写过就是没有", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    expect(await readImpression(fs, DIR, "qq:404")).toBeNull();
  });
});
