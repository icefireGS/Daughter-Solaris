import { describe, expect, it } from "vitest";
import { MIND_SERVICE, registerMind, type HostContextLike } from "@daughter/adapter";

/** 最小的假上下文：只记录 provide / effect，什么也不做。 */
function fakeContext() {
  const provided = new Map<string, unknown>();
  const effects: Array<() => unknown> = [];

  const ctx: HostContextLike = {
    provide(name, value) {
      provided.set(name, value);
    },
    effect(execute) {
      effects.push(execute);
    },
  };

  const runEffects = (): Array<() => void> => {
    const disposers: Array<() => void> = [];
    for (const execute of effects) {
      const result = execute();
      if (typeof result === "function") disposers.push(result as () => void);
    }
    return disposers;
  };

  return { ctx, provided, effects, runEffects };
}

describe("注册成宿主级服务", () => {
  it("服务名固定，别的地方靠它 inject", () => {
    const { ctx, provided } = fakeContext();
    const mind = registerMind(ctx, { homeDir: "/home/daughter" });

    expect(MIND_SERVICE).toBe("solarisMind");
    expect(provided.get(MIND_SERVICE)).toBe(mind);
  });

  it("启动回调立刻跑一次，销毁回调只跑一次", () => {
    const { ctx, runEffects } = fakeContext();
    const events: string[] = [];

    registerMind(ctx, {
      homeDir: "/home/daughter",
      onStart: (mind) => events.push(`start:${mind.homeDir}`),
      onDispose: () => events.push("dispose"),
    });

    expect(events).toEqual(["start:/home/daughter"]);

    const disposers = runEffects();
    expect(disposers).toHaveLength(1);

    disposers[0]?.();
    disposers[0]?.(); // 幂等：重复销毁不该再触发
    expect(events).toEqual(["start:/home/daughter", "dispose"]);
  });

  it("拿不到 provide 时给出人话，而不是静默失败", () => {
    expect(() =>
      registerMind({ provide: undefined } as unknown as HostContextLike, {
        homeDir: "/x",
      }),
    ).toThrow(/provide/);
  });

  it("instanceId 每次不一样（用来区分进程）", () => {
    const a = fakeContext();
    const b = fakeContext();
    const one = registerMind(a.ctx, { homeDir: "/x" });
    const two = registerMind(b.ctx, { homeDir: "/x" });

    expect(one.instanceId).not.toBe(two.instanceId);
    expect(one.instanceId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("status 里的时间来自注入的时钟", () => {
    const { ctx } = fakeContext();
    let now = 1_000;
    const mind = registerMind(ctx, { homeDir: "/x", now: () => now });
    now = 3_500;

    expect(mind.status().uptimeMs).toBe(2_500);
    expect(mind.status().homeDir).toBe("/x");
  });
});
