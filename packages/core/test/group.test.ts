import { describe, expect, it } from "vitest";
import {
  SILENCE_MARKER,
  decideGroupWake,
  groupSituation,
  isGroupAllowed,
  isSilence,
} from "@daughter/core";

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
