import { describe, expect, it } from "vitest";
import {
  GroupLimiter,
  SILENCE_MARKER,
  decideGroupWake,
  groupSituation,
  isGroupAllowed,
  isSilence,
} from "@daughter/core";

const NOW = new Date("2026-11-06T23:00:00+08:00");
const at = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);

describe("群里投递的节流阀", () => {
  it("第一次就能递", () => {
    const limiter = new GroupLimiter({ maxPerHour: 3, minIntervalSec: 45 });
    expect(limiter.canDeliver(NOW).allowed).toBe(true);
    expect(limiter.takeDelivery(NOW).allowed).toBe(true);
  });

  it("两句之间要隔够时间", () => {
    const limiter = new GroupLimiter({ maxPerHour: 10, minIntervalSec: 45 });
    limiter.takeDelivery(NOW);

    const soon = limiter.canDeliver(at(20));
    expect(soon.allowed).toBe(false);
    expect(soon.waitMs).toBe(25_000);

    expect(limiter.canDeliver(at(46)).allowed).toBe(true);
  });

  it("一小时内的总量是硬上限", () => {
    const limiter = new GroupLimiter({ maxPerHour: 2, minIntervalSec: 0 });
    expect(limiter.takeDelivery(at(0)).allowed).toBe(true);
    expect(limiter.takeDelivery(at(10)).allowed).toBe(true);

    const third = limiter.canDeliver(at(20));
    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
  });

  it("一小时后额度回来", () => {
    const limiter = new GroupLimiter({ maxPerHour: 1, minIntervalSec: 0 });
    limiter.takeDelivery(at(0));
    expect(limiter.canDeliver(at(1800)).allowed).toBe(false);
    expect(limiter.canDeliver(at(3601)).allowed).toBe(true);
  });

  it("只看不扣——决定之前不能把额度用掉", () => {
    const limiter = new GroupLimiter({ maxPerHour: 1, minIntervalSec: 0 });
    expect(limiter.canDeliver(NOW).allowed).toBe(true);
    expect(limiter.canDeliver(NOW).allowed).toBe(true);
    expect(limiter.peek(NOW)).toBe(1);

    limiter.takeDelivery(NOW);
    expect(limiter.peek(NOW)).toBe(0);
  });
});

describe("叫不叫醒她", () => {
  const policy = { allowlist: ["700031"], rate: { maxPerHour: 3, minIntervalSec: 45 } };

  it("私聊一定叫醒", () => {
    const wake = decideGroupWake({
      kind: "private",
      groupId: null,
      mentionedSelf: false,
      fromFather: false,
      policy,
      proactiveAvailable: false,
    });
    expect(wake.wake).toBe(true);
    expect(wake.proactive).toBe(false);
  });

  it("不在白名单的群：根本不进耳朵", () => {
    const wake = decideGroupWake({
      kind: "group",
      groupId: "111222",
      mentionedSelf: true,
      fromFather: true,
      policy,
      proactiveAvailable: true,
    });
    expect(wake.wake).toBe(false);
    expect(wake.reason).toBe("group-not-allowed");
  });

  it("点名了：叫醒，但不算主动发言", () => {
    const wake = decideGroupWake({
      kind: "group",
      groupId: "700031",
      mentionedSelf: true,
      fromFather: false,
      policy,
      proactiveAvailable: false,
    });
    expect(wake.wake).toBe(true);
    expect(wake.proactive).toBe(false);
  });

  it("没点名但有额度：叫醒她旁听，回不回她自己定", () => {
    const wake = decideGroupWake({
      kind: "group",
      groupId: "700031",
      mentionedSelf: false,
      fromFather: false,
      policy,
      proactiveAvailable: true,
    });
    expect(wake.wake).toBe(true);
    expect(wake.proactive).toBe(true);
  });

  it("没点名又没额度：不打扰", () => {
    const wake = decideGroupWake({
      kind: "group",
      groupId: "700031",
      mentionedSelf: false,
      fromFather: false,
      policy,
      proactiveAvailable: false,
    });
    expect(wake.wake).toBe(false);
    expect(wake.reason).toBe("no-proactive-budget");
  });

  it("群号比对容忍空白", () => {
    expect(isGroupAllowed(policy, " 700031 ")).toBe(true);
    expect(isGroupAllowed(policy, null)).toBe(false);
  });
});

describe("场合是告诉她的，不是替她决定的", () => {
  it("旁听：明说可以不接话", () => {
    const text = groupSituation({ proactive: true, mentioned: false, speaker: "阿哲" });
    expect(text).toContain("阿哲");
    expect(text).toContain("可以不接话");
  });

  it("点名：也把决定权还给她", () => {
    const text = groupSituation({ proactive: false, mentioned: true, speaker: "阿哲" });
    expect(text).toContain("由我");
  });

  it("沉默标记认得出来", () => {
    expect(isSilence(SILENCE_MARKER)).toBe(true);
    expect(isSilence(`嗯……${SILENCE_MARKER}`)).toBe(true);
    expect(isSilence("   ")).toBe(true);
    expect(isSilence("在。")).toBe(false);
  });
});
