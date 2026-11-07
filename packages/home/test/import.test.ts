import { describe, expect, it } from "vitest";
import { extractImported, importPrompt, MAX_IMPORTED } from "@daughter/core";
import { importOne, initHome, listImports } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-07T12:00:00+08:00");
const TZ = "Asia/Shanghai";

class FakeLlm {
  readonly calls: unknown[] = [];
  constructor(private readonly reply: string) {}
  async complete(request: unknown): Promise<{ text: string }> {
    this.calls.push(request);
    return { text: this.reply };
  }
}

describe("只认标记里的，不拿正文兜底", () => {
  it("抠出她挑中的几条", () => {
    const raw = "好的，我挑了几条：\n<记得>爸带我去看过一次海。</记得>\n<记得>我不会用筷子。</记得>";
    expect(extractImported(raw).map((item) => item.text)).toEqual([
      "爸带我去看过一次海。",
      "我不会用筷子。",
    ]);
  });

  it("没有标记就一条都不要——正文不是记忆", () => {
    expect(extractImported("我挑不出什么值得记的。")).toEqual([]);
  });

  it("最多 8 条", () => {
    const raw = Array.from({ length: 20 }, (_, i) => `<记得>第${i}件事。</记得>`).join("");
    expect(extractImported(raw)).toHaveLength(MAX_IMPORTED);
  });

  it("重复的去掉", () => {
    expect(extractImported("<记得>一样的事。</记得><记得>一样的事。</记得>")).toHaveLength(1);
  });

  it("一条太长就截断", () => {
    const long = "很".repeat(500);
    expect(extractImported(`<记得>${long}</记得>`)[0]!.text.length).toBeLessThanOrEqual(120);
  });

  it("指令里写死了不许编", () => {
    const prompt = importPrompt("");
    expect(prompt).toContain("不要补");
    expect(prompt).toContain("一条都不写");
  });
});

describe("迁移舱怎么跑", () => {
  it("读文件、写事件、改名", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await fs.writeFile(`${DIR}/import/old-chat.txt`, "我：你好\n她：你好呀");

    const llm = new FakeLlm("<记得>她第一次说话的时候说你好。</记得>");
    const result = await importOne(fs, { homeDir: DIR, llm: llm as never, file: "old-chat.txt", now: NOW, timezone: TZ });

    expect(result.memories).toHaveLength(1);
    expect(result.empty).toBe(false);
    expect(await listImports(fs, DIR)).toEqual([]);
  });

  it("一条都没挑也算处理过，不会再喂第二遍", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await fs.writeFile(`${DIR}/import/nothing.txt`, "没什么内容");

    const llm = new FakeLlm("没有值得记的。");
    const result = await importOne(fs, { homeDir: DIR, llm: llm as never, file: "nothing.txt", now: NOW, timezone: TZ });

    expect(result.empty).toBe(true);
    expect(await listImports(fs, DIR)).toEqual([]);
  });

  it("没有 import 目录也不崩", async () => {
    const fs = new MemoryFileSystem();
    expect(await listImports(fs, "/nowhere")).toEqual([]);
  });
});
