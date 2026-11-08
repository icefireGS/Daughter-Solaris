import { describe, expect, it } from "vitest";
import {
  MAX_NEED_AGE_DAYS,
  MAX_NEEDS,
  addNeed,
  ageNeeds,
  curiousAbout,
  decideToSpeak,
  fulfilNeed,
  missHim,
  mostUrgent,
  proactiveSituation,
  type Need,
} from "@daughter/core";

const NOW = new Date("2026-11-07T12:00:00+08:00");
const SINCE = "2026-11-06T12:00:00+08:00";

function need(overrides: Partial<Need> = {}): Need {
  return { what: "想跟爸说说话", since: SINCE, unmet_days: 1, ...overrides };
}

describe("她的想要从哪来", () => {
  it("好奇是有对象的", () => {
    expect(curiousAbout("chrome", SINCE).what).toContain("chrome");
    expect(curiousAbout(null, SINCE).what).toContain("忙什么");
  });

  it("同一个想头不会加两遍", () => {
    const once = addNeed([], missHim(SINCE));
    const twice = addNeed(once, missHim(SINCE));
    expect(twice).toHaveLength(1);
  });

  it("想头太多就挤掉最旧的", () => {
    let needs: Need[] = [];
    for (let index = 0; index < MAX_NEEDS + 2; index += 1) {
      needs = addNeed(needs, { what: `想第${index}件事`, since: SINCE });
    }
    expect(needs).toHaveLength(MAX_NEEDS);
    expect(needs[0]?.what).toBe("想第2件事");
  });

  it("没被满足的会越来越急", () => {
    const aged = ageNeeds([need({ unmet_days: 0 })], 3);
    expect(aged[0]?.unmet_days).toBe(3);
  });

  it("满足了就放下", () => {
    expect(fulfilNeed([need()], "想跟爸说说话")).toEqual([]);
  });

  it("最急的那条排前面", () => {
    const urgent = mostUrgent([need({ unmet_days: 1 }), need({ what: "别的", unmet_days: 5 })]);
    expect(urgent?.unmet_days).toBe(5);
  });

  it("没有想头就没有最急的", () => {
    expect(mostUrgent([])).toBeNull();
  });
});

describe("她什么时候会主动开口", () => {
  const base = { warmth: 0.8, lastSpokeAt: null, now: NOW };

  it("没有想头就不说", () => {
    expect(decideToSpeak({ ...base, need: null }).speak).toBe(false);
  });

  it("刚起的念头也能叫醒她——急不急是她的事", () => {
    const decision = decideToSpeak({ ...base, need: need({ unmet_days: 0 }) });
    expect(decision.speak).toBe(true);
  });

  it("场合只给事实：这件事多久了", () => {
    expect(proactiveSituation(need({ unmet_days: 0 }))).toContain("今天才起");
    expect(proactiveSituation(need({ unmet_days: 3 }))).toContain("3 天前起");
  });

  it("还不够近，不凑上去", () => {
    expect(decideToSpeak({ ...base, warmth: 0.4, need: need() }).speak).toBe(false);
  });

  it("刚说过也叫她——烦不烦人是她的判断", () => {
    const spoken = new Date(NOW.getTime() - 60 * 60_000);
    // 我们不再拿"刚说过"拦她，只把"上一次是几个小时前"当事实告诉她
    expect(decideToSpeak({ ...base, lastSpokeAt: spoken, need: need() }).speak).toBe(true);
  });

  it("憋了一天、够近、六小时没开口 —— 说", () => {
    const spoken = new Date(NOW.getTime() - 7 * 3_600_000);
    expect(decideToSpeak({ ...base, lastSpokeAt: spoken, need: need() }).speak).toBe(true);
  });

  it("没说过话的时候不用等冷却", () => {
    expect(decideToSpeak({ ...base, lastSpokeAt: null, need: need() }).speak).toBe(true);
  });

  it("场合不描述内心，也不替她拿主意", () => {
    const text = proactiveSituation(need());
    expect(text).toContain("想跟爸说说话");
    // 不许出现第二人称的心理描述或劝她开口的话
    expect(text).not.toMatch(/你/);
    expect(text).not.toContain("想开口");
  });
});

describe("想要的事会淡掉", () => {
  const need = { what: "想知道那个软件是什么", since: "2026-10-20T10:00:00+08:00", unmet_days: 0 };

  it("时间过去更急一点", () => {
    const [aged] = ageNeeds([need], 1);
    expect(aged?.unmet_days).toBe(1);
  });

  it("太久的自己淡掉——人不会一年后还惦记", () => {
    expect(ageNeeds([need], MAX_NEED_AGE_DAYS + 1)).toEqual([]);
  });

  it("刚好到线还在", () => {
    expect(ageNeeds([need], MAX_NEED_AGE_DAYS)).toHaveLength(1);
  });

  it("别的还留着", () => {
    const old = { ...need, unmet_days: MAX_NEED_AGE_DAYS };
    const fresh = { what: "想问爸一件事", since: "2026-11-06T10:00:00+08:00", unmet_days: 0 };
    const left = ageNeeds([old, fresh], 1);
    expect(left.map((item) => item.what)).toEqual(["想问爸一件事"]);
  });
});
