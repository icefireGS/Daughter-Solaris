import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { apply, lastUserText, observePreStep } from "@daughter/adapter";

function userMessage(text: string) {
  return { id: "m1", role: "user", content: [{ type: "text", text }], source: { kind: "user" } };
}

type SectionDefinition = { name: string; order: number; text: (context?: unknown) => string };

interface FakeCtx {
  listeners: Map<string, (...args: unknown[]) => unknown>;
  sections: SectionDefinition[];
  provided: Map<string, unknown>;
  ctx: {
    provide(name: string, value: unknown): void;
    effect(): () => void;
    on(event: string, listener: (...args: unknown[]) => unknown): () => void;
    systemPrompt: { section(definition: SectionDefinition): void };
  };
}

function fakeContext(): FakeCtx {
  const listeners = new Map<string, (...args: unknown[]) => unknown>();
  const sections: SectionDefinition[] = [];
  const provided = new Map<string, unknown>();

  const ctx = {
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
    systemPrompt: {
      section(definition: SectionDefinition) {
        sections.push(definition);
      },
    },
  };

  return { listeners, sections, provided, ctx };
}

function preStep(listeners: Map<string, (...args: unknown[]) => unknown>) {
  const listener = listeners.get("agent/pre-step");
  if (listener === undefined) throw new Error("没有注册 agent/pre-step");
  return async (payload: unknown, next: () => unknown) => listener(payload, next);
}

async function eventually<T>(probe: () => T | null, timeoutMs = 800): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = probe();
    if (value !== null) return value;
    if (Date.now() - started > timeoutMs) throw new Error("等不到期望的值");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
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

describe("人格段（persona 模式）", () => {
  let dir: string | undefined;

  afterEach(async () => {
    // 后台的 touchTalk 可能还在写，Windows 上 rm 会 ENOTEMPTY；重试几次
    if (dir !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
    dir = undefined;
  });

  async function home(): Promise<string> {
    const base = await mkdtemp(join(tmpdir(), "solaris-persona-"));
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

  it("注册人格段和动态状态段", async () => {
    const base = await home();
    const { ctx, sections } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "persona" } });

    expect(sections.map((section) => section.name)).toEqual(["solaris:persona", "solaris:state", "solaris:art-teacher"]);
    expect(typeof sections[0]?.text).toBe("function");
    expect(typeof sections[1]?.text).toBe("function");
  });

  it("没被叫过的话，任何会话都拿不到她", async () => {
    const base = await home();
    const { ctx, sections } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "persona" } });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sections[0]?.text({ agent: { id: "session-a" } })).toBe("");
  });

  it("叫过之后，只有她的会话拿得到", async () => {
    const base = await home();
    const { ctx, sections, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "persona" } });

    listeners.get("agent/inbox/inserted")?.({
      agent: { id: "session-a" },
      message: userMessage("唤醒solaris"),
    });

    const text = await eventually(() => {
      const value = sections[0]?.text({ agent: { id: "session-a" } }) ?? "";
      return value === "" ? null : value;
    });

    expect(text).toContain("我是索拉里斯");
    expect(text).toContain("5 岁");
    expect(sections[0]?.text({ agent: { id: "session-b" } })).toBe("");
  });

  it("observe 模式下一个段都不注册", async () => {
    const base = await home();
    const { ctx, sections } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "observe" } });
    expect(sections).toHaveLength(0);
  });

  it("别的会话里的对话不算「有人在跟她说话」", async () => {
    const base = await home();
    const { ctx, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "persona" } });
    await new Promise((resolve) => setTimeout(resolve, 150));

    const decision = { kind: "enter", messages: [userMessage("帮我看下这个仓库")] };
    await preStep(listeners)(
      { messages: decision.messages, turn: 1, step: 1, agent: { id: "session-x" } },
      () => decision,
    );

    await new Promise((resolve) => setTimeout(resolve, 120));
    const state = JSON.parse(await readFile(join(base, "state.json"), "utf8")) as {
      runtime: { last_talk?: string | null };
    };
    expect(state.runtime.last_talk ?? null).toBeNull();
  });

  it("她自己那个会话里说话，才算", async () => {
    const base = await home();
    const { ctx, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "persona" } });
    await new Promise((resolve) => setTimeout(resolve, 150));

    // 第一句把她叫醒（claim），第二句才是"有人跟她说话"
    const first = { kind: "enter", messages: [userMessage("唤醒solaris")] };
    await preStep(listeners)(
      { messages: first.messages, turn: 1, step: 1, agent: { id: "session-y" } },
      () => first,
    );

    const second = { kind: "enter", messages: [userMessage("在吗")] };
    await preStep(listeners)(
      { messages: second.messages, turn: 2, step: 1, agent: { id: "session-y" } },
      () => second,
    );

    // 落盘是异步的：轮询到出现为止（并行跑测试时磁盘会慢，给足时间）
    let talked: string | null = null;
    const started = Date.now();
    while (talked === null && Date.now() - started < 3000) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const state = JSON.parse(await readFile(join(base, "state.json"), "utf8")) as {
        runtime: { last_talk?: string | null };
      };
      talked = state.runtime.last_talk ?? null;
    }
    expect(talked).not.toBeNull();
  });

  it("inbox 事件没到时，pre-step 兜底也能认出来", async () => {
    const base = await home();
    const { ctx, sections, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "persona" } });

    const decision = { kind: "enter", messages: [userMessage("唤醒solaris")] };
    await preStep(listeners)(
      { messages: decision.messages, turn: 1, step: 1, agent: { id: "session-c" } },
      () => decision,
    );

    const text = await eventually(() => {
      const value = sections[0]?.text({ agent: { id: "session-c" } }) ?? "";
      return value === "" ? null : value;
    });
    expect(text).toContain("我是索拉里斯");
  });

  it("人格走段，绝不改动任何消息（不进历史）", async () => {
    const base = await home();
    const { ctx, listeners } = fakeContext();
    apply(ctx, { homeDir: base, log: false, wake: { mode: "persona" } });

    const messages = [userMessage("唤醒solaris")];
    const decision = { kind: "enter", messages };
    await preStep(listeners)(
      { messages, turn: 1, step: 1, agent: { id: "session-a" } },
      () => decision,
    );

    expect(decision.messages).toHaveLength(1);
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
