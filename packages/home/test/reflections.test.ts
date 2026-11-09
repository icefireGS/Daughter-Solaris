import { describe, expect, it } from "vitest";
import { parseReflections } from "../src/reflections.js";

describe("归纳出来的认知", () => {
  it("只收\"我发现…\"这类句子，最多两条", () => {
    const raw = [
      "1. 我发现我一看到打 boss 的片子就想一直看下去",
      "- 我好像不太喜欢话很多的视频",
      "总结：今天的记录挺多的",   // 不是她的认知，丢掉
      "我发现爸不在的时候我会自己找事做",
    ].join("\n");

    const items = parseReflections(raw, "2026-11-08", "2026-11-08T22:00:00Z");
    expect(items).toHaveLength(2);
    expect(items[0]?.text.startsWith("我发现")).toBe(true);
    expect(items[0]?.day).toBe("2026-11-08");
  });

  it("抽不出来就一条都不存——不凑", () => {
    expect(parseReflections("今天没什么特别的。", "2026-11-08", "x")).toHaveLength(0);
  });
});
