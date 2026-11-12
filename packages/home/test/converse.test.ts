import { describe, expect, it } from "vitest";
import {
  HOME_PATHS,
  BudgetExhaustedError,
  converse,
  homePath,
  initHome,
  inspectHome,
} from "@daughter/home";
import { FakeLlm } from "@daughter/llm";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T22:30:00+08:00");
const TZ = "Asia/Shanghai";

const DAD = { name: "爸", relation: "father" as const };

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

describe("她自己的嘴", () => {
  it("说一句话，回一句话，落两条 turn 事件", async () => {
    const fs = await born();
    const llm = new FakeLlm(["……嗯？我在。"]);

    const result = await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:10001", person: DAD, source: "father" },
    });

    expect(result.reply).toBe("……嗯？我在。");
    expect(result.events).toHaveLength(2);

    const status = await inspectHome(fs, DIR);
    expect(status.eventCount).toBeGreaterThanOrEqual(3);
  });

  it("人格走 system 消息，且带上了核与此刻", async () => {
    const fs = await born();
    const llm = new FakeLlm(["嗯。"]);

    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:10001", person: DAD, source: "father" },
    });

    const request = llm.requests[0];
    expect(request?.messages[0]?.role).toBe("system");
    expect(request?.messages[0]?.content).toContain("我是索拉里斯");
    expect(request?.messages[0]?.content).toContain("5 岁");
    expect(request?.messages[1]).toEqual({ role: "user", content: "在吗" });
  });

  it("落盘的是 turn 事件，归属说清楚", async () => {
    const fs = await born();
    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["嗯。"]),
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:10001", person: DAD, source: "father" },
    });

    const lines = (await fs.readFile(homePath(DIR, HOME_PATHS.events)))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    const turns = lines.filter((line) => line["type"] === "turn");
    expect(turns).toHaveLength(2);
    expect(turns[0]?.["source"]).toBe("father");
    expect(turns[1]?.["source"]).toBe("self");
  });

  it("更新 last_talk 与预算", async () => {
    const fs = await born();
    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["嗯。"]),
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:10001", person: DAD, source: "father" },
    });

    const status = await inspectHome(fs, DIR);
    expect(status.state?.runtime.last_talk).toBe("2026-11-06T22:30:00+08:00");
    expect(status.state?.runtime.budget.calls).toBe(1);
    expect(status.state?.runtime.budget.tokens).toBeGreaterThan(0);
  });

  it("预算用完了就不说话，而且不落事件", async () => {
    const fs = await born();
    const statePath = homePath(DIR, HOME_PATHS.state);
    const state = JSON.parse(await fs.readFile(statePath));
    state.runtime.budget = { day: "2026-11-06", calls: 3, tokens: 0 };
    await fs.writeFile(statePath, JSON.stringify(state));

    const llm = new FakeLlm(["不该被调用"]);
    await expect(
      converse(fs, {
        homeDir: DIR,
        llm,
        now: NOW,
        timezone: TZ,
        budget: { dailyCalls: 3, dailyTokens: 1_000_000 },
        input: { text: "在吗", thread: "qq:10001", person: DAD, source: "father" },
      }),
    ).rejects.toThrow(BudgetExhaustedError);

    expect(llm.requests).toHaveLength(0);
  });

  it("跨天预算清零", async () => {
    const fs = await born();
    const statePath = homePath(DIR, HOME_PATHS.state);
    const state = JSON.parse(await fs.readFile(statePath));
    state.runtime.budget = { day: "2026-11-05", calls: 999, tokens: 9_999_999 };
    await fs.writeFile(statePath, JSON.stringify(state));

    const result = await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["早。"]),
      now: NOW,
      timezone: TZ,
      budget: { dailyCalls: 3, dailyTokens: 1_000_000 },
      input: { text: "早", thread: "qq:10001", person: DAD, source: "father" },
    });

    expect(result.reply).toBe("早。");
    const after = await inspectHome(fs, DIR);
    expect(after.state?.runtime.budget.calls).toBe(1);
  });

  it("陌生人面前她也是她：原则和记忆都在", async () => {
    const fs = await born();
    const llm = new FakeLlm(["你找谁？"]);

    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: {
        text: "你好",
        thread: "qq:99999",
        person: { name: "陌生人", relation: "stranger" },
        source: "foreign",
      },
      principles: ["我不骗我爸。"],
      memories: [{ id: "ep:1", when: "2026-11-01", text: "家里的私事" }],
    });

    const persona = llm.requests[0]?.messages[0]?.content ?? "";
    expect(persona).toContain("我还不知道他是谁");
    expect(persona).toContain("我认下的原则（一直在我心里）");
    expect(persona).toContain("家里的私事");
  });
});

describe("图能不能进到模型那", () => {
  it("带图的消息把图一起交给模型层", async () => {
    const fs = await born();
    const llm = new FakeLlm(["看到了。"]);

    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: {
        text: "看这个",
        thread: "qq:1",
        person: DAD,
        source: "father",
        images: [{ data: "AAAA", mediaType: "image/png" }],
      },
    });

    const user = llm.requests[0]?.messages[1];
    expect(user?.role).toBe("user");
    expect(user?.images?.[0]?.mediaType).toBe("image/png");
  });

  it("没有图就不带那个字段", async () => {
    const fs = await born();
    const llm = new FakeLlm(["嗯。"]);

    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:1", person: DAD, source: "father" },
    });

    expect(llm.requests[0]?.messages[1]?.images).toBeUndefined();
  });
});

describe("她读到的言外之意", () => {
  it("读到的话落进账本，不进对话", async () => {
    const fs = await born();
    const result = await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["<读到>他今天话很少。</读到>嗯，你歇会儿。"]),
      now: NOW,
      timezone: TZ,
      input: { text: "我有点累", thread: "qq:1", person: DAD, source: "father" },
    });

    expect(result.reply).toBe("嗯，你歇会儿。");
    expect(result.reply).not.toContain("读到");

    const events = (await fs.readFile(homePath(DIR, HOME_PATHS.events)))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    const reading = events.find(
      (event) => (event["data"] as { kind?: string } | undefined)?.kind === "reading",
    );
    expect(reading).toBeDefined();
    expect((reading?.["data"] as { text?: string }).text).toBe("他今天话很少。");
  });

  it("她说自己委屈只是记下来，不改情绪", async () => {
    const fs = await born();
    const llm = new FakeLlm(["<心里>委屈</心里>……嗯。"]);

    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: { text: "刚才那样不对", thread: "qq:1", person: DAD, source: "father" },
    });

    // 情绪只能由状态机给：她写什么都不该直接改数值
    const status = await inspectHome(fs, DIR);
    expect(status.state?.mood.valence).toBeGreaterThanOrEqual(0);

    // 但她说的话要留下痕迹：账本里有一条 felt
    const ledger = await fs.readFile(`${DIR}/memory/events.ndjson`);
    expect(ledger).toContain("委屈");
  });
});

describe("自检不该假装跟她亲过", () => {
  it("ephemeral 不动关系、不动情绪", async () => {
    const fs = await born();
    const before = await inspectHome(fs, DIR);

    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["嗯。"]),
      now: NOW,
      timezone: TZ,
      ephemeral: true,
      input: { text: "（自检）在吗", thread: "selftest", person: DAD, source: "father" },
    });

    const after = await inspectHome(fs, DIR);
    expect(after.state?.relations_summary["father"]?.warmth).toBe(
      before.state?.relations_summary["father"]?.warmth,
    );
    expect(after.state?.mood.valence).toBe(before.state?.mood.valence);
  });
});

describe("饿过是她自己的经历", () => {
  it("预算用完时记一笔，下次检索得到", async () => {
    const fs = await born();
    const { recordStarved } = await import("@daughter/home");

    await recordStarved(fs, {
      homeDir: DIR,
      thread: "qq:700003",
      text: "今天想不动了，有句话没说出来。",
      now: NOW,
      timezone: TZ,
    });

    const llm = new FakeLlm(["嗯。"]);
    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: {
        text: "你昨天怎么没说话",
        thread: "qq:700003",
        person: { name: "爸", relation: "father" as never },
        source: "father" as never,
      },
    });

    // 记忆不再自动注入（改由她主动调 recall）；只要那条经历写进了账本就算对
    const ledger = await fs.readFile(`${DIR}/memory/events.ndjson`);
    expect(ledger).toContain("想不动");
  });
});
