import { describe, expect, it } from "vitest";
import { describePerson, nameIn, type PersonRecord } from "@daughter/core";

function record(over: Partial<PersonRecord> = {}): PersonRecord {
  return {
    nickname: "嚯嚯",
    firstMet: "2026-11-06T00:00:00Z",
    lastSeen: "2026-11-06T00:00:00Z",
    times: 3,
    where: "group:700031",
    ...over,
  };
}

describe("认人靠号，叫法看场合", () => {
  it("群里用这个群的名片", () => {
    const r = record({ names: { private: "嚯嚯", cards: { "700031": "老王", "555": "王哥" } } });
    expect(nameIn(r, "group:700031")).toBe("老王");
    expect(nameIn(r, "group:555")).toBe("王哥");
  });

  it("没见过的群回落 QQ 昵称，不会串群", () => {
    const r = record({ names: { cards: { "700031": "老王" } } });
    expect(nameIn(r, "group:999")).toBe("嚯嚯");
  });

  it("私聊用私聊的名字", () => {
    const r = record({ names: { private: "小猪" } });
    expect(nameIn(r, "private")).toBe("小猪");
  });

  it("什么名字都没有就用号——不编一个", () => {
    expect(nameIn(undefined, "private", "1234567")).toBe("QQ 1234567");
  });
});

describe("他告诉我的名字，和平台给的分开", () => {
  it("人设里两个名字都给出来，用哪个她自己判断", () => {
    const line = describePerson(record({ toldName: "张三" }));
    expect(line).toContain("嚯嚯");
    expect(line).toContain("张三");
  });

  it("没告诉过就不提", () => {
    expect(describePerson(record())).not.toContain("告诉过我");
  });
});
