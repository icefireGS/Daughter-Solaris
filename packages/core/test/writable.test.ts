import { describe, expect, it } from "vitest";
import { classifyPath, decideToolCall } from "@daughter/core";

const HOME = "C:/Users/USER/daughter";

describe("她家的可写边界", () => {
  it("她的房间可以写", () => {
    for (const path of ["room/a.txt", "unsent/1.txt", "diary/2026-11-06.md", "projects/x", "made/y", "observations/z"]) {
      expect(classifyPath(HOME, path), path).toBe("writable");
    }
  });

  it("机械的东西只能读", () => {
    for (const path of [
      "core.md",
      "state.json",
      "memory/events.ndjson",
      "changes.log",
      "solaris.toml",
      "backup.json",
      "perception.json",
    ]) {
      expect(classifyPath(HOME, path), path).toBe("protected");
    }
  });

  it("绝对路径也认得出来", () => {
    expect(classifyPath(HOME, `${HOME}/room/a.txt`)).toBe("writable");
    expect(classifyPath(HOME, `${HOME}/core.md`)).toBe("protected");
    expect(classifyPath(HOME, "C:/Windows/win.ini")).toBe("outside");
  });

  it("想出去（..）一律算外面", () => {
    expect(classifyPath(HOME, "room/../../secret")).toBe("outside");
    expect(classifyPath(HOME, "../secret")).toBe("outside");
  });
});

describe("写工具的闸门", () => {
  it("home 档能写自己的房间", () => {
    const decision = decideToolCall("home", { tool: "write", args: { path: "room/a.txt" } }, HOME);
    expect(decision.allowed).toBe(true);
  });

  it("home 档改不了核", () => {
    const decision = decideToolCall("home", { tool: "write", args: { path: "core.md" } }, HOME);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("不是我能改的");
  });

  it("home 档伪造不了历史", () => {
    const decision = decideToolCall(
      "home",
      { tool: "write", args: { path: "memory/events.ndjson" } },
      HOME,
    );
    expect(decision.allowed).toBe(false);
  });

  it("就算升到 sandbox，核和账本仍然不是她的", () => {
    expect(decideToolCall("sandbox", { tool: "edit", args: { path: "state.json" } }, HOME).allowed).toBe(false);
    expect(decideToolCall("sandbox", { tool: "write", args: { path: "core.md" } }, HOME).allowed).toBe(false);
    expect(decideToolCall("sandbox", { tool: "write", args: { path: "D:/tmp/x.txt" } }, HOME).allowed).toBe(true);
  });

  it("读永远是允许的（读得到才能谈得上知道）", () => {
    expect(decideToolCall("home", { tool: "read", args: { path: "core.md" } }, HOME).allowed).toBe(true);
  });
});
