import { describe, expect, it } from "vitest";
import type { CapabilityState } from "@daughter/contracts";
import {
  decideToolCall,
  evaluatePromotion,
  extractPaths,
  isUnderHome,
  nextTier,
  previousTier,
  tierRank,
} from "@daughter/core";

const HOME = "C:/Users/USER/daughter";
const NOW = new Date("2026-11-20T12:00:00+08:00");

function capability(overrides: Partial<CapabilityState> = {}): CapabilityState {
  return {
    tier: "home",
    since: "2026-11-06",
    evidence: ["ep:20261106T202057-0000"],
    watch_until: "2026-11-13",
    granted_by: "father",
    violations: 0,
    ...overrides,
  };
}

describe("能力档的顺序", () => {
  it("一档一档地走，没有跳级", () => {
    expect(tierRank("none")).toBe(0);
    expect(tierRank("home")).toBe(1);
    expect(nextTier("home")).toBe("read");
    expect(nextTier("net")).toBeNull();
    expect(previousTier("read")).toBe("home");
    expect(previousTier("none")).toBe("none");
  });
});

describe("路径判定", () => {
  it("家里算家里（大小写、斜杠都不敏感）", () => {
    expect(isUnderHome(HOME, `${HOME}/room/a.txt`)).toBe(true);
    expect(isUnderHome(HOME, "c:\\users\\USER\\daughter\\core.md")).toBe(true);
  });

  it("相对路径不许逃出去", () => {
    expect(isUnderHome(HOME, "room/a.txt")).toBe(true);
    expect(isUnderHome(HOME, "../secret.txt")).toBe(false);
    expect(isUnderHome(HOME, "room/../../secret.txt")).toBe(false);
  });

  it("绝对路径在外面就是外面", () => {
    expect(isUnderHome(HOME, "/etc/passwd")).toBe(false);
    expect(isUnderHome(HOME, "C:/Windows/system32")).toBe(false);
    expect(isUnderHome(HOME, "D:/MaiBot/config.js")).toBe(false);
  });

  it("从参数里掏路径（掏错只会更严）", () => {
    expect(extractPaths({ path: "/etc/passwd" })).toEqual(["/etc/passwd"]);
    expect(extractPaths({ files: [{ path: "a.md" }, { path: "b.md" }] })).toEqual(["a.md", "b.md"]);
    expect(extractPaths({ limit: 5 })).toEqual([]);
  });
});

describe("她的工具面按档位判", () => {
  it("没有手：什么都不许", () => {
    const decision = decideToolCall("none", { tool: "read", args: { path: "core.md" } }, HOME);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("还没有手");
  });

  it("home：读自己家可以", () => {
    expect(decideToolCall("home", { tool: "read", args: { path: "/Users/x/daughter/core.md".replace("/Users/x", "C:/Users/USER") } }, HOME).allowed).toBe(true);
    expect(decideToolCall("home", { tool: "read", args: { path: "room/a.txt" } }, HOME).allowed).toBe(true);
  });

  it("home：越出家门就不行", () => {
    const decision = decideToolCall("home", { tool: "read", args: { path: "C:/Windows/win.ini" } }, HOME);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("不在我家里");
  });

  it("home：命令和网络一概不行", () => {
    expect(decideToolCall("home", { tool: "ops_bash", args: { command: "ls" } }, HOME).allowed).toBe(false);
    expect(decideToolCall("home", { tool: "web_search", args: {} }, HOME).allowed).toBe(false);
  });

  it("read：全盘可读，但不能写、不能跑", () => {
    expect(decideToolCall("read", { tool: "read", args: { path: "D:/x.txt" } }, HOME).allowed).toBe(true);
    expect(decideToolCall("read", { tool: "write", args: { path: "/tmp/x" } }, HOME).allowed).toBe(false);
    expect(decideToolCall("read", { tool: "ops_bash", args: {} }, HOME).allowed).toBe(false);
  });

  it("sandbox：可以写，但还不能跑命令", () => {
    expect(decideToolCall("sandbox", { tool: "write", args: { path: "/tmp/x" } }, HOME).allowed).toBe(true);
    expect(decideToolCall("sandbox", { tool: "ops_bash", args: {} }, HOME).allowed).toBe(false);
  });

  it("exec：可以跑，但还不能联网", () => {
    expect(decideToolCall("exec", { tool: "ops_bash", args: {} }, HOME).allowed).toBe(true);
    expect(decideToolCall("exec", { tool: "web_search", args: {} }, HOME).allowed).toBe(false);
  });

  it("net：全都放行", () => {
    expect(decideToolCall("net", { tool: "web_search", args: {} }, HOME).allowed).toBe(true);
  });

  it("不认识的工具默认拒绝", () => {
    const decision = decideToolCall("read", { tool: "some_new_tool", args: {} }, HOME);
    expect(decision.allowed).toBe(false);
  });
});

describe("升级判据：两关都要", () => {
  it("观察期没满，不许升", () => {
    const check = evaluatePromotion(capability(), new Date("2026-11-10T00:00:00+08:00"));
    expect(check.eligible).toBe(false);
    expect(check.watchElapsed).toBe(false);
    expect(check.blockers.join()).toContain("观察期");
  });

  it("有越权记录，不许升", () => {
    const check = evaluatePromotion(capability({ violations: 1 }), NOW);
    expect(check.eligible).toBe(false);
    expect(check.clean).toBe(false);
  });

  it("观察期满且零越权 → 够格（但还要父亲点头）", () => {
    const check = evaluatePromotion(capability(), NOW);
    expect(check.eligible).toBe(true);
    expect(check.next).toBe("read");
    expect(check.blockers).toEqual([]);
  });

  it("没有记录就当作没有手", () => {
    const check = evaluatePromotion(undefined, NOW);
    expect(check.eligible).toBe(false);
    expect(check.next).toBe("home");
  });

  it("到顶了就没有下一档", () => {
    const check = evaluatePromotion(capability({ tier: "net" }), NOW);
    expect(check.next).toBeNull();
    expect(check.eligible).toBe(false);
  });
});
