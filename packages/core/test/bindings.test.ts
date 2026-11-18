import { describe, expect, it } from "vitest";
import {
  EMPTY_BINDINGS,
  addAcquaintance,
  addFatherAccount,
  addFatherQq,
  fatherAccountsOf,
  inspectBindings,
  resolveRole,
  type Bindings,
} from "@daughter/core";

function bindings(overrides: Partial<Bindings> = {}): Bindings {
  return { ...EMPTY_BINDINGS, ...overrides };
}

describe("身份是通道属性，不是自称", () => {
  it("本地通道 = 父亲", () => {
    expect(resolveRole(bindings(), "local")).toEqual({ role: "father" });
  });

  it("没绑的 QQ = 陌生人，哪怕他说他是你爸", () => {
    expect(resolveRole(bindings(), "qq", "10001")).toEqual({ role: "stranger" });
  });

  it("绑过的 QQ = 父亲", () => {
    const bound = addFatherQq(bindings(), "10001");
    expect(resolveRole(bound, "qq", "10001")).toEqual({ role: "father" });
  });

  it("绑过的微信 = 父亲，且不影响 QQ", () => {
    const bound = addFatherAccount(bindings(), "wechat", "wxid_abc");
    expect(resolveRole(bound, "wechat", "wxid_abc")).toEqual({ role: "father" });
    expect(fatherAccountsOf(bound, "qq")).toEqual([]);
    expect(fatherAccountsOf(bound, "wechat")).toEqual(["wxid_abc"]);
  });

  it("绑了父亲的号不影响别人", () => {
    const bound = addFatherQq(bindings(), "10001");
    expect(resolveRole(bound, "qq", "10002")).toEqual({ role: "stranger" });
  });

  it("介绍过的熟人认得出来，且带着 person-id", () => {
    const bound = addAcquaintance(bindings(), "qq", "20002", "zhou");
    expect(resolveRole(bound, "qq", "20002")).toEqual({ role: "acquaintance", personId: "zhou" });
    const wechat = addAcquaintance(bindings(), "wechat", "wxid_xyz", "zhou");
    expect(resolveRole(wechat, "wechat", "wxid_xyz")).toEqual({
      role: "acquaintance",
      personId: "zhou",
    });
  });

  it("空标识一律陌生人", () => {
    const bound = addFatherQq(bindings(), "10001");
    expect(resolveRole(bound, "qq", "")).toEqual({ role: "stranger" });
    expect(resolveRole(bound, "qq", undefined)).toEqual({ role: "stranger" });
    expect(resolveRole(bound, "qq", "  ")).toEqual({ role: "stranger" });
  });

  it("本地绑不绑由表决定（表里写死的是本地=父亲）", () => {
    expect(resolveRole(bindings({ father: { local: false, accounts: [] } }), "local")).toEqual({
      role: "stranger",
    });
  });
});

describe("绑定表的自检", () => {
  it("合法表没有问题", () => {
    expect(inspectBindings(addFatherQq(bindings(), "10001"))).toEqual([]);
    expect(inspectBindings(addFatherAccount(bindings(), "wechat", "wxid_abc"))).toEqual([]);
  });

  it("不是 QQ 号的不收", () => {
    const problems = inspectBindings(bindings({ father: { local: true, accounts: ["qq:abc"] } }));
    expect(problems[0]?.message).toContain("不是合法 QQ 号");
  });

  it("平台名不认识的不收", () => {
    const problems = inspectBindings(bindings({ father: { local: true, accounts: ["telegram:x"] } }));
    expect(problems[0]?.message).toContain("不是合法账号");
  });

  it("重复绑定会被指出来", () => {
    const problems = inspectBindings(
      bindings({ father: { local: true, accounts: ["qq:10001", "qq:10001"] } }),
    );
    expect(problems.some((problem) => problem.message.includes("重复"))).toBe(true);
  });

  it("熟人键必须带通道前缀", () => {
    const problems = inspectBindings(
      bindings({ acquaintances: { "20002": "zhou" } }),
    );
    expect(problems[0]?.message).toContain("qq:");
  });

  it("加父亲的号是幂等的", () => {
    const once = addFatherQq(bindings(), "10001");
    const twice = addFatherQq(once, "10001");
    expect(twice.father.accounts).toEqual(["qq:10001"]);
  });
});
