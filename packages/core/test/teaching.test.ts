import { describe, expect, it } from "vitest";
import {
  MAX_PRINCIPLE_LENGTH,
  extractTeaching,
  parsePrinciples,
  principlesForPrompt,
  renderPrinciples,
} from "@daughter/core";

describe("她说要记下什么", () => {
  it("标记里的话被摘出来，剩下的才是要说的话", () => {
    const result = extractTeaching("知道了。<记下>我不在别人没点我的时候插嘴。</记下>");
    expect(result.lessons).toEqual(["我不在别人没点我的时候插嘴。"]);
    expect(result.reply).toBe("知道了。");
    expect(result.reply).not.toContain("记下");
  });

  it("一次可以记多条", () => {
    const result = extractTeaching(
      "<记下>我不抢话。</记下><记下>别人难过的时候先别讲道理。</记下>好。",
    );
    expect(result.lessons).toHaveLength(2);
    expect(result.reply).toBe("好。");
  });

  it("没有标记就什么都不记", () => {
    const result = extractTeaching("在。");
    expect(result.lessons).toEqual([]);
    expect(result.reply).toBe("在。");
  });

  it("已经知道的不会重复记", () => {
    const result = extractTeaching("<记下>我不抢话。</记下>", ["我不抢话"]);
    expect(result.lessons).toEqual([]);
  });

  it("太长的不收——那是日记，不是原则", () => {
    const long = "我".repeat(MAX_PRINCIPLE_LENGTH + 1);
    const result = extractTeaching(`<记下>${long}</记下>嗯。`);
    expect(result.lessons).toEqual([]);
    expect(result.rejected).toHaveLength(1);
  });

  it("多行标记里每行一条", () => {
    const result = extractTeaching("<记下>\n- 第一条\n- 第二条\n</记下>");
    expect(result.lessons).toEqual(["第一条", "第二条"]);
  });

  it("只有标记、没有别的话，就只剩空回复", () => {
    const result = extractTeaching("<记下>我不骗我爸。</记下>");
    expect(result.reply).toBe("");
    expect(result.lessons).toEqual(["我不骗我爸。"]);
  });
});

describe("principles.md 的读写", () => {
  it("只认 `- ` 开头的行", () => {
    const md = "# 我相信的事\n\n- 我不抢话。\n\n随便一句话\n- 我不骗我爸。\n";
    expect(parsePrinciples(md)).toEqual(["我不抢话。", "我不骗我爸。"]);
  });

  it("空模板读出来是空数组", () => {
    expect(parsePrinciples("# 我相信的事\n\n（还空着。）\n")).toEqual([]);
  });

  it("写回去还能读出来", () => {
    const lines = ["我不抢话。", "我不骗我爸。"];
    expect(parsePrinciples(renderPrinciples(lines))).toEqual(lines);
  });

  it("没原则时写回模板", () => {
    expect(renderPrinciples([])).toContain("还空着");
  });
});

describe("带进人设的那几条", () => {
  it("取最新的几条——最近学到的更该影响她", () => {
    const all = ["1", "2", "3", "4", "5", "6"];
    expect(principlesForPrompt(all, 4)).toEqual(["3", "4", "5", "6"]);
  });

  it("不够四条就全给", () => {
    expect(principlesForPrompt(["一", "二"], 4)).toEqual(["一", "二"]);
  });
});
