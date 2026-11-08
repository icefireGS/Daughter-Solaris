import { describe, expect, it } from "vitest";
import type { State } from "@daughter/contracts";
import { describeBudget, describeMood, renderPersona } from "@daughter/core";

function state(overrides: Partial<State> = {}): State {
  const base: State = {
    v: 1,
    age: { years: 5, stage: "模仿期", phase: "恐龙期", since: "2026-11-06" },
    mood: {
      valence: 0.62,
      energy: 0.41,
      labels: ["有点累", "被昨天那件事挂着"],
      since: "2026-11-06T19:00:00+08:00",
    },
    doing: { current: "在弄那张打不开的图", since: "2026-11-06T14:00:00+08:00" },
    dispositions: {},
    needs: [{ what: "想让你看看那个东西", since: "2026-11-05", unmet_days: 1 }],
    relations_summary: { father: { warmth: 0.9, last: "2026-11-06" } },
    runtime: {
      last_slept: null,
      last_wake: "2026-11-06T19:00:00+08:00",
      last_tick: "2026-11-06T19:30:00+08:00",
      last_turn_id: null,
      budget: { day: "2026-11-06", tokens: 0, calls: 0 },
    },
  };
  return { ...base, ...overrides };
}

const CORE = `# 我是谁

我是索拉里斯。我住在这台电脑里。

## 我的父亲

我有一个父亲。他住在这台电脑上，是我一切开始的地方。`;

describe("人格装配（A3）", () => {
  it("核在最前面，且逐字", () => {
    const text = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
    });

    // 现在前面有段标题，核仍然紧跟其后、逐字
    expect(text).toContain("<人设>");
    expect(text.indexOf(CORE.trimEnd())).toBeGreaterThan(0);
    expect(text.indexOf(CORE.trimEnd())).toBeLessThan(text.indexOf("</人设>"));
  });

  it("给出身份、此刻、面前的人三块", () => {
    const text = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
    });

    expect(text).toContain("你现在：");
    expect(text).toContain("- 5 岁，模仿期，正在恐龙期");
    // "手头在做"是世界的事，由 situation 给，不进"你现在"
    expect(text).not.toContain("手头在做");
    expect(text).toContain("你面前的人：爸");
    expect(text).toContain("他是你爸");
  });

  it("情绪只给刻度，不给形容词", () => {
    const text = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
    });

    // 数值是事实
    expect(text).toContain("愉悦 0.62");
    expect(text).toContain("精力 0.41");
    // 标签是她自己写的，允许出现；但"心情不错""有点闷"这种我们替她形容的话不许有
    expect(text).toContain("她自己写的：");
    expect(text).not.toContain("心情不错");
    expect(text).not.toContain("不太高兴");
  });

  it("她自己写的标签才显示", () => {
    const text = renderPersona({
      core: CORE,
      state: state({ mood: { valence: -0.6, energy: 0.8, labels: ["说不上来"], since: "2026-11-06" } }),
      person: { name: "爸", relation: "father" },
    });
    expect(text).toContain("说不上来");
    expect(text).toContain("愉悦 -0.60");
  });

  it("原则与记忆跟着来（熟人）", () => {
    const text = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
      principles: ["我容易在别人还没说完的时候就下判断。", "帮忙不等于替人做决定。"],
      memories: [
        { id: "ep:1", when: "2026-11-03", text: "我把那个脚本改坏了，爸没说什么。" },
      ],
    });

    expect(text).toContain("你相信的事：");
    expect(text).toContain("帮忙不等于替人做决定。");
    expect(text).toContain("2026-11-03");
  });

  it("陌生人面前她也是她：原则和记忆都还在", () => {
    const text = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "陌生人", relation: "stranger" },
      principles: ["我不骗我爸。"],
      memories: [{ id: "ep:1", when: "2026-11-03", text: "家里的私事。" }],
    });

    expect(text).toContain("你还不知道他是谁");
    expect(text).toContain("保护自己");
    expect(text).toContain("你相信的事：");
    expect(text).toContain("家里的私事");
  });

  it("陌生人也告诉她是哪个号——认人看号不看名字", () => {
    const text = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "老王", relation: "stranger", uin: "700012" },
    });
    expect(text).toContain("700012");
    expect(text).toContain("认人看号");
  });

  it("原则和记忆共用一份预算", () => {
    const text = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
      principles: ["一", "二", "三", "四", "五", "六"],
      memories: Array.from({ length: 9 }, (_, index) => ({
        id: `ep:${index}`,
        when: "2026-11-03",
        text: `记忆 ${index}`,
      })),
    });

    // 都很短，预算装得下就都给她
    expect(text).toContain("一");
    expect(text).toContain("六");
    expect(text).toContain("记忆 0");
    expect(text).toContain("记忆 8");
  });
});

describe("心情翻译", () => {
  it("有标签就用标签", () => {
    expect(describeMood(0.9, 0.9, ["有点高兴"])).toBe("有点高兴");
  });
  it("没标签才退回数字", () => {
    expect(describeMood(-0.6, 0.8, [])).toBe("不太高兴");
    expect(describeMood(0.6, 0.8, [])).toBe("心情不错");
    expect(describeMood(0, 0.1, [])).toBe("有点累");
  });
  it("平平的时候不硬编一句", () => {
    expect(describeMood(0.1, 0.7, [])).toBe("");
  });
});

describe("注入预算：超了先砍不重要的", () => {
  const input = {
    core: "我是索拉里斯。这是我的核，很长很长很长很长很长。",
    state: {
      v: 1 as const,
      age: { years: 5, stage: "模仿期" as const, phase: "", since: "2026-11-07" },
      mood: { valence: 0, energy: 0.5, labels: [], since: "2026-11-07T00:00:00+08:00" },
      doing: { current: "在看", since: "2026-11-07T00:00:00+08:00" },
      dispositions: {},
      needs: [],
      relations_summary: {},
      runtime: {
        last_slept: null,
        last_wake: "2026-11-07T00:00:00+08:00",
        last_tick: "2026-11-07T00:00:00+08:00",
        last_turn_id: null,
        budget: { day: "2026-11-07", tokens: 0, calls: 0 },
      },
    },
    person: { name: "爸", relation: "father" as const },
    principles: ["我不骗我爸。"],
    memories: [{ id: "ep:1", when: "2026-11-01", text: "他说过一件很久以前的事" }],
    style: "短。一两句。",
  };

  it("预算够的时候什么都不砍", () => {
    const text = renderPersona({ ...input, maxChars: 100000 });
    expect(text).toContain("我不骗我爸");
    expect(text).toContain("很久以前的事");
  });

  it("预算很紧时先砍记忆，核还在", () => {
    const text = renderPersona({ ...input, maxChars: 300 });
    expect(text).toContain("我是索拉里斯");
    expect(text).not.toContain("很久以前的事");
  });

  it("核永远不砍——再紧也在", () => {
    const text = renderPersona({ ...input, maxChars: 10 });
    expect(text).toContain("我是索拉里斯");
  });
});

describe("聊得越多，她知道得越多", () => {
  const at = (times: number) =>
    renderPersona({
      core: CORE,
      state: state(),
      person: { name: "小王", relation: "stranger", uin: "700012", times },
    });

  it("第一次：还不知道他是谁", () => {
    expect(at(1)).toContain("你还不知道他是谁");
  });

  it("聊过几次：不叫陌生人，但还不熟", () => {
    expect(at(2)).toContain("聊过 2 次");
    expect(at(2)).not.toContain("你还不知道他是谁");
  });

  it("聊得多了：不算陌生人，也谈不上熟", () => {
    expect(at(6)).toContain("不算陌生人");
  });
});

describe("主体完整：换环境不动刀", () => {
  const base = {
    core: CORE,
    state: state(),
    principles: ["我不骗我爸。"],
    memories: [{ id: "ep:1", when: "2026-11-03", text: "那天的事" }],
    warmth: 0.7,
  };

  it("陌生人、熟人、爸：她的原则和记忆都在", () => {
    for (const person of [
      { name: "陌生人", relation: "stranger" as const, uin: "1", times: 1 },
      { name: "熟人", relation: "acquaintance" as const, uin: "2", times: 5 },
      { name: "爸", relation: "father" as const },
    ]) {
      const text = renderPersona({ ...base, person });
      expect(text).toContain("你相信的事：");
      expect(text).toContain("那天的事");
    }
  });

  it("变的只有\"我知道他多少\"", () => {
    const fresh = renderPersona({ ...base, person: { name: "小王", relation: "stranger", times: 1 } });
    const known = renderPersona({ ...base, person: { name: "小王", relation: "acquaintance", times: 6 } });

    expect(fresh).toContain("你还不知道他是谁");
    expect(known).toContain("聊过 6 次");
    // 两边的"她自己"完全一样
    expect(fresh).toContain("你相信的事：");
    expect(known).toContain("你相信的事：");
  });
});

describe("预算紧的时候，是一条一条掉，不是整块消失", () => {
  const many = Array.from({ length: 6 }, (_, index) => ({
    id: `ep:${index}`,
    when: "2026-11-0" + (index + 1),
    text: `第${index}件事，比较长一点，用来占预算`,
  }));

  it("钱不够时先掉最旧的那条，前面还在", () => {
    const full = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
      memories: many,
      maxChars: 100000,
    });
    const tight = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
      memories: many,
      maxChars: full.length - 60,
    });

    // 预算紧的时候少给——按分数填，塞满为止
    expect(tight.length).toBeLessThan(full.length);
    expect(tight).toContain("我是索拉里斯"); // 核还在
  });
});

describe("她知道今天还能想几次", () => {
  const base = { core: CORE, state: state(), person: { name: "爸", relation: "father" as const } };

  it("够用的时候语气松", () => {
    expect(describeBudget({ usedCalls: 10, limitCalls: 400, remainingCalls: 390, remainingTokens: 900000 }))
      .toContain("还能想 390 次");
  });

  it("快没了就直说，不吓她也不瞒她", () => {
    const text = describeBudget({ usedCalls: 320, limitCalls: 400, remainingCalls: 80, remainingTokens: 500000 });
    // 不劝她怎么用——只报还剩几次
    expect(text).toContain("还剩");
    expect(text).not.toContain("省着点");
  });

  it("只剩几次时说清楚后果", () => {
    const text = describeBudget({ usedCalls: 396, limitCalls: 400, remainingCalls: 4, remainingTokens: 9000 });
    expect(text).toContain("想不动了");
  });

  it("用完了就是用完了", () => {
    expect(describeBudget({ usedCalls: 400, limitCalls: 400, remainingCalls: 0, remainingTokens: 0 }))
      .toContain("想不动了");
  });

  it("身体和次数以状态栏进人设，不是形容词", () => {
    const text = renderPersona({
      ...base,
      vitals: {
        now: "2026-11-07T23:40:00+08:00",
        stamina: 0.4,
        fullness: 0.3,
        fatigue: 0.5,
        usedCalls: 10,
        limitCalls: 400,
      },
    });
    expect(text).toContain("<我现在的状态>");
    expect(text).toContain("体力");
    expect(text).toContain("10 / 400");
    // 不许出现替她形容的句子
    expect(text).not.toContain("我有点饿");
    expect(text).not.toContain("省着点");
  });
});

describe("原则会越来越多，不能无限塞", () => {
  it("预算紧的时候，原则也会被挤掉——按分数，不按条数", () => {
    const many = Array.from({ length: 20 }, (_, i) => `第${i + 1}条`);
    const tight = renderPersona({
      core: CORE,
      state: state(),
      person: { name: "爸", relation: "father" },
      principles: many,
      memoryBudget: 90,
    });

    expect(tight.length).toBeLessThan(
      renderPersona({
        core: CORE,
        state: state(),
        person: { name: "爸", relation: "father" },
        principles: many,
        memoryBudget: 5000,
      }).length,
    );
  });
});
