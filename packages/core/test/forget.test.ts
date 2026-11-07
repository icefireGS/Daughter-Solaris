import { describe, expect, it } from "vitest";
import { forgetHint } from "@daughter/core";

describe("想不起来的时候要诚实", () => {
  it("问起过去、又搜不到 → 提醒她别编", () => {
    const hint = forgetHint("上次我答应你什么了？", 0);
    expect(hint.remind).toBe(true);
    expect(hint.text).toContain("不记得");
  });

  it("搜得到就不用提醒", () => {
    expect(forgetHint("上次我答应你什么了？", 3).remind).toBe(false);
  });

  it("没在问过去，也不提醒", () => {
    expect(forgetHint("今天天气怎么样", 0).remind).toBe(false);
  });

  it("只是随口一句\"记得\"也算问过去", () => {
    expect(forgetHint("你记得吗", 0).remind).toBe(true);
  });
});
