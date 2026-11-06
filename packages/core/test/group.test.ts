import { describe, expect, it } from "vitest";
import { GroupLimiter, decideGroupReply, isGroupAllowed } from "@daughter/core";

const NOW = new Date("2026-11-06T23:00:00+08:00");
const at = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);

describe("群里说话的节流阀", () => {
  it("第一次就能说", () => {
    const limiter = new GroupLimiter({ maxPerHour: 3, minIntervalSec: 45 });
    expect(limiter.canSpeak(NOW).allowed).toBe(true);
    expect(limiter.tryTake(NOW).allowed).toBe(true);
  });

  it("两句之间要隔够时间", () => {
    const limiter = new GroupLimiter({ maxPerHour: 10, minIntervalSec: 45 });
    limiter.tryTake(NOW);

    const soon = limiter.canSpeak(at(20));
    expect(soon.allowed).toBe(false);
    expect(soon.waitMs).toBe(25_000);

    expect(limiter.canSpeak(at(46)).allowed).toBe(true);
  });

  it("一小时内的总量是硬上限", () => {
    const limiter = new GroupLimiter({ maxPerHour: 2, minIntervalSec: 0 });
    expect(limiter.tryTake(at(0)).allowed).toBe(true);
    expect(limiter.tryTake(at(10)).allowed).toBe(true);

    const third = limiter.canSpeak(at(20));
    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
  });

  it("一小时后额度回来", () => {
    const limiter = new GroupLimiter({ maxPerHour: 1, minIntervalSec: 0 });
    limiter.tryTake(at(0));
    expect(limiter.canSpeak(at(1800)).allowed).toBe(false);
    expect(limiter.canSpeak(at(3601)).allowed).toBe(true);
  });

  it("只看不扣——决定之前不能把额度用掉", () => {
    const limiter = new GroupLimiter({ maxPerHour: 1, minIntervalSec: 0 });
    expect(limiter.canSpeak(NOW).allowed).toBe(true);
    expect(limiter.canSpeak(NOW).allowed).toBe(true);
    expect(limiter.peek(NOW)).toBe(1);

    limiter.tryTake(NOW);
    expect(limiter.peek(NOW)).toBe(0);
  });

  it("默认值是 6 句/小时、45 秒间隔", () => {
    const limiter = new GroupLimiter();
    expect(limiter.peek(NOW)).toBe(6);
  });
});

describe("群里该不该接话", () => {
  const policy = { allowlist: ["700031"], rate: { maxPerHour: 3, minIntervalSec: 45 } };

  it("私聊不受群规则管", () => {
    expect(
      decideGroupReply({
        kind: "private",
        groupId: null,
        mentionedSelf: false,
        fromFather: false,
        policy,
        rateAllowed: false,
      }).answer,
    ).toBe(true);
  });

  it("白名单外的群：父亲点名才理", () => {
    const base = {
      kind: "group" as const,
      groupId: "111222",
      mentionedSelf: true,
      fromFather: true,
      policy,
      rateAllowed: true,
    };
    expect(decideGroupReply(base).answer).toBe(true);
    expect(decideGroupReply({ ...base, mentionedSelf: false }).answer).toBe(false);
    expect(decideGroupReply({ ...base, fromFather: false }).answer).toBe(false);
  });

  it("白名单内的群：别人说话也能回", () => {
    const decision = decideGroupReply({
      kind: "group",
      groupId: "700031",
      mentionedSelf: false,
      fromFather: false,
      policy,
      rateAllowed: true,
    });
    expect(decision.answer).toBe(true);
  });

  it("白名单内但频率超了：不说", () => {
    const decision = decideGroupReply({
      kind: "group",
      groupId: "700031",
      mentionedSelf: true,
      fromFather: true,
      policy,
      rateAllowed: false,
    });
    expect(decision.answer).toBe(false);
    expect(decision.reason).toBe("rate-limited");
  });

  it("群号比对容忍空白", () => {
    expect(isGroupAllowed(policy, " 700031 ")).toBe(true);
    expect(isGroupAllowed(policy, null)).toBe(false);
  });
});
