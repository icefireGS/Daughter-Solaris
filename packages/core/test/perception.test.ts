import { describe, expect, it } from "vitest";
import { classifySnapshot, type PerceptionConfig } from "@daughter/core";

const APPS = ["chrome", "Code"];

function config(overrides: Partial<PerceptionConfig> = {}): PerceptionConfig {
  return { tier: "activity", apps: APPS, ...overrides };
}

describe("她能看到多少", () => {
  it("白名单里的程序 → 在看它", () => {
    expect(classifySnapshot({ app: "chrome", idleMs: 0 }, config())).toEqual({
      kind: "focus",
      app: "chrome",
    });
  });

  it("不在白名单 → 不知道是什么", () => {
    expect(classifySnapshot({ app: "secret", idleMs: 0 }, config())).toEqual({ kind: "other" });
  });

  it("默认**不要**窗口标题——那是很私人的东西", () => {
    const seen = classifySnapshot({ app: "chrome", title: "某个很私人的网页", idleMs: 0 }, config());
    expect(seen).toEqual({ kind: "focus", app: "chrome" });
  });

  it("爸明确打开 titles 才看得见标题", () => {
    const seen = classifySnapshot(
      { app: "chrome", title: "某个很私人的网页", idleMs: 0 },
      config({ titles: true }),
    );
    expect(seen).toEqual({ kind: "focus", app: "chrome", title: "某个很私人的网页" });
  });

  it("空闲太久 → 不在电脑前", () => {
    expect(classifySnapshot({ app: "chrome", idleMs: 10 * 60_000 }, config())).toEqual({
      kind: "away",
    });
  });
});
