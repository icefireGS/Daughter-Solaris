import { describe, expect, it } from "vitest";
import { parseSkill, renderSkillIndex } from "../src/skills.js";

describe("技能是一份文件", () => {
  it("读得出名字和什么时候用，正文分开", () => {
    const text = [
      "---",
      "name: bili-search",
      "when: 想找 B站 上有没有某个东西的时候",
      "---",
      "先看热榜，没有就搜。",
    ].join("\n");

    const parsed = parseSkill(text, "x");
    expect(parsed.name).toBe("bili-search");
    expect(parsed.when).toContain("B站");
    expect(parsed.body).toBe("先看热榜，没有就搜。");
  });

  it("没有头部也能读（名字用文件夹名）", () => {
    const parsed = parseSkill("就这样做。", "my-skill");
    expect(parsed.name).toBe("my-skill");
    expect(parsed.body).toBe("就这样做。");
  });

  it("索引里只有名字和触发条件，没有正文", () => {
    const index = renderSkillIndex([
      { name: "bili-search", when: "想找东西时", path: "/x" },
    ]);
    expect(index).toContain("bili-search");
    expect(index).toContain("想找东西时");
    expect(index).toContain("<用>");
  });
});
