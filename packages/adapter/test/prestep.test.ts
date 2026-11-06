import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { apply, lastUserText, observePreStep } from "@daughter/adapter";

function userMessage(text: string) {
  return {
    id: "m1",
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: "user" },
  };
}

function fakeContext() {
  const listeners = new Map<string, (...args: unknown[]) => unknown>();
  const provided = new Map<string, unknown>();

  return {
    provided,
    listeners,
    ctx: {
      provide(name: string, value: unknown) {
        provided.set(name, value);
      },
      effect() {
        return () => undefined;
      },
      on(event: string, listener: (...args: unknown[]) => unknown) {
        listeners.set(event, listener);
        return () => undefined;
      },
    },
  };
}

function preStep(listeners: Map<string, (...args: unknown[]) => unknown>) {
  const listener = listeners.get("agent/pre-step");
  if (listener === undefined) throw new Error("没有注册 agent/pre-step");
  return async (payload: unknown, next: () => unknown) => listener(payload, next);
}

describe("observePreStep —— 最危险的那个函数", () => {
  it("原样继续，并且只调一次 next", async () => {
    const { ctx, listeners } = fakeContext();
    let count = 0;

    observePreStep(ctx, (_payload, next) => {
      count += 1;
      return next();
    });

    const decision = { kind: "enter", messages: [] };
    const result = await preStep(listeners)({}, () => decision);

    expect(result).toBe(decision);
    expect(count).toBe(1);
  });

  it("处理器抛错时仍然调 next —— 她的回合不能因为我们的 bug 坏掉", async () => {
    const { ctx, listeners } = fakeContext();
    let nextCalls = 0;

    observePreStep(ctx, () => {
      throw new Error("我们写错了");
    });

    const decision = { kind: "enter", messages: [] };
    const result = await preStep(listeners)({}, () => {
      nextCalls += 1;
      return decision;
    });

    expect(nextCalls).toBe(1);
    expect(result).toBe(decision);
  });

  it("已经调过 next 之后再抛错，不会重复调", async () => {
    const { ctx, listeners } = fakeContext();
    let nextCalls = 0;

    observePreStep(ctx, (_payload, next) => {
      next();
      throw new Error("调完才炸");
    });

    await preStep(listeners)({}, () => {
      nextCalls += 1;
      return { kind: "enter", messages: [] };
    });

    expect(nextCalls).toBe(1);
  });

  it("宿主没有 on 时安静地不注册", () => {
    expect(observePreStep({ provide: () => undefined }, () => undefined)).toBe(false);
  });
});

describe("门铃接线", () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function home(): Promise<string> {
    const base = await mkdtemp(join(tmpdir(), "solaris-wake-"));
    await writeFile(join(base, "core.md"), "# 我是谁\n\n我是索拉里斯。我住在这台电脑里。\n");
    await writeFile(
      join(base, "state.json"),
      JSON.stringify({
        v: 1,
        age: { years: 5, stage: "模仿期", phase: "恐龙期", since: "2026-11-06" },
        mood: { valence: 0, energy: 0.5, labels: ["有点懵"], since: "2026-11-06T19:00:00+08:00" },
        doing: { current: "刚醒", since: "2026-11-06T19:00:00+08:00" },
        dispositions: {},
        needs: [],
        relations_summary: {},
        runtime: {
          last_slept: null,
          last_wake: "2026-11-06T19:00:00+08:00",
          last_tick: "2026-11-06T19:00:00+08:00",
          last_turn_id: null,
          budget: { day: "2026-11-06", tokens: 0, calls: 0 },
        },
      }),
    );
    dir = base;
    return base;
  }

  it("observe 模式：认得出唤醒词，但一个字都不改", async () => {
    const base = await home();
    const { ctx, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "observe" } });

    const decision = { kind: "enter", messages: [userMessage("唤醒solaris")] };
    const result = (await preStep(listeners)(
      { messages: decision.messages, turn: 1, step: 1, agent: { id: "session-a" } },
      () => decision,
    )) as { messages: unknown[] };

    expect(result.messages).toHaveLength(1);
  });

  it("inject 模式：唤醒时给她人格段", async () => {
    const base = await home();
    const { ctx, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "inject" } });

    const messages = [userMessage("唤醒solaris")];
    const decision = { kind: "enter", messages };
    await preStep(listeners)(
      { messages, turn: 1, step: 1, agent: { id: "session-a" } },
      () => decision,
    );

    expect(decision.messages).toHaveLength(2);
    const injected = decision.messages[1] as { role: string; content: Array<{ text: string }> };
    expect(injected.role).toBe("developer");
    expect(injected.content[0]?.text).toContain("我是索拉里斯");
    expect(injected.content[0]?.text).toContain("5 岁");
  });

  it("别的会话不受影响（新会话里没有她）", async () => {
    const base = await home();
    const { ctx, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "inject" } });

    const messages = [userMessage("帮我看看这个报错")];
    const decision = { kind: "enter", messages };
    await preStep(listeners)(
      { messages, turn: 1, step: 1, agent: { id: "session-b" } },
      () => decision,
    );

    expect(decision.messages).toHaveLength(1);
  });

  it("唤醒过之后，后续回合仍然是她的会话", async () => {
    const base = await home();
    const { ctx, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "inject" } });
    const run = preStep(listeners);

    const first = { kind: "enter", messages: [userMessage("唤醒solaris")] };
    await run({ messages: first.messages, turn: 1, step: 1, agent: { id: "s" } }, () => first);

    const second = { kind: "enter", messages: [userMessage("你在干嘛")] };
    await run({ messages: second.messages, turn: 2, step: 1, agent: { id: "s" } }, () => second);

    expect(second.messages).toHaveLength(2);
  });
});

describe("消息工具", () => {
  it("取最后一条 user 消息的文本", () => {
    expect(
      lastUserText([
        { role: "user", content: [{ type: "text", text: "第一句" }] },
        { role: "assistant", content: [{ type: "text", text: "回答" }] },
        { role: "user", content: [{ type: "text", text: "第二句" }] },
      ]),
    ).toBe("第二句");
  });

  it("没有 user 消息时返回空串", () => {
    expect(lastUserText([{ role: "assistant", content: [] }])).toBe("");
    expect(lastUserText([])).toBe("");
  });
});
