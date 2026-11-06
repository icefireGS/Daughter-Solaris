import { describe, expect, it } from "vitest";
import { classifyWake, decideSummon, matchWake } from "@daughter/core";

const NOW = new Date("2026-11-06T20:00:00+08:00");

describe("唤醒词", () => {
  it("行首单独一句", () => {
    expect(matchWake("唤醒solaris")?.rest).toBe("");
  });

  it("行首带内容", () => {
    expect(matchWake("唤醒solaris 看看这个报错")?.rest).toBe("看看这个报错");
  });

  it("容忍空格与大写", () => {
    expect(matchWake("  唤醒 solaris")?.matched).toBe("唤醒 solaris");
    expect(matchWake("唤醒Solaris")?.rest).toBe("");
  });

  it("后面紧接字母不算（不误伤 solarises）", () => {
    expect(matchWake("唤醒solarises")).toBeNull();
  });

  it("出现在句子中间不算——引用和转述不该叫醒她", () => {
    expect(matchWake("我刚才说了唤醒solaris")).toBeNull();
    expect(matchWake("他说：唤醒solaris")).toBeNull();
  });

  it("第一行是唤醒词，后面还有内容", () => {
    expect(matchWake("唤醒solaris\n帮我看下那个报错")?.rest).toBe("帮我看下那个报错");
  });

  it("空字符串与无关内容", () => {
    expect(matchWake("")).toBeNull();
    expect(matchWake("你好")).toBeNull();
  });
});

describe("召唤权", () => {
  it("本地通道永远是父亲", () => {
    expect(decideSummon({ channel: "local" }, NOW)).toEqual({ allowed: true, role: "father" });
  });

  it("关系库里有条目的熟人能叫，但只是熟人", () => {
    expect(
      decideSummon({ channel: "im", personId: "zhou", hasRelation: true }, NOW),
    ).toEqual({ allowed: true, role: "acquaintance" });
  });

  it("没被介绍过的人：门铃沉默", () => {
    expect(decideSummon({ channel: "im", personId: "nobody" }, NOW)).toEqual({
      allowed: false,
      reason: "stranger",
    });
  });

  it("代持有效期内可以叫", () => {
    expect(
      decideSummon(
        { channel: "im", personId: "zhang", caretakerUntil: "2026-11-07T00:00:00+08:00" },
        NOW,
      ),
    ).toEqual({ allowed: true, role: "caretaker" });
  });

  it("代持过期就回收（不是永久授权）", () => {
    expect(
      decideSummon(
        { channel: "im", personId: "zhang", caretakerUntil: "2026-11-06T19:00:00+08:00" },
        NOW,
      ),
    ).toEqual({ allowed: false, reason: "caretaker-expired" });
  });

  it("代持时间写坏了也当作过期，不当作永久", () => {
    expect(
      decideSummon({ channel: "im", caretakerUntil: "不是时间" }, NOW),
    ).toEqual({ allowed: false, reason: "caretaker-expired" });
  });
});

describe("三种叫法", () => {
  it("正在跟别人说话 → 被打断", () => {
    expect(classifyWake({ processJustStarted: true, busy: true })).toBe("interrupted");
  });

  it("进程刚起 → 从睡里回来", () => {
    expect(classifyWake({ processJustStarted: true, busy: false })).toBe("first-wake");
  });

  it("已经醒着 → 有人敲门", () => {
    expect(classifyWake({ processJustStarted: false, busy: false })).toBe("knock");
  });
});
