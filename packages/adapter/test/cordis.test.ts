import { Context } from "@deepseek-ai/cordis";
import { describe, expect, it } from "vitest";
import { MIND_SERVICE, apply, inject, name, type Mind } from "@daughter/adapter";

/**
 * 造一个带 `systemPrompt` 的根上下文。
 *
 * 真实宿主里这个服务永远在（`dsh-system-prompt` 是核心包）；
 * 这里给一个桩，让插件的 `inject` 能解析。
 */
function host(): Context {
  const ctx = new Context();
  ctx.provide("schedule", { list: async () => ({ items: [] }), create: async () => ({}) });
  ctx.provide("timer", { interval: () => () => {} });
  ctx.provide("agents", { roots: () => [] });
  ctx.provide("sessions", { flush: async () => true });
  ctx.provide("systemPrompt", { section() {} });
  ctx.provide("tools", { guard() {} });
  ctx.provide("llm", { async *stream() {} });
  ctx.provide("agentDefaultModel", {
    currentSelection: () => ({ provider: "test", model: "test-model" }),
  });
  ctx.provide("attachments", {
    admitPromptContent: async (parts: unknown[]) => parts,
  });
  return ctx;
}

/**
 * M0.5 的核心验证：**在真实的 Cordis 里，她是不是单例。**
 *
 * 这个测试替代不了"装进 DSH 重启一次"，但它回答的是同一个问题：
 * 宿主级注册的服务，被不同会话（子上下文）看到时，是不是**同一个实例**。
 *
 * 如果是 —— A11 的地基成立。
 * 如果不是 —— 整个架构要重来，而且越早知道越好。
 */
describe("宿主级单例（真实 Cordis）", () => {
  it("插件能挂上，并且服务真的在", async () => {
    const ctx = host();
    const fork = ctx.plugin({ name, inject, apply }, { homeDir: "/tmp/her-home", log: false });
    await fork;

    const mind = ctx.get(MIND_SERVICE) as Mind | undefined;
    expect(mind).toBeDefined();
    expect(mind?.homeDir).toBe("/tmp/her-home");

    await fork.dispose();
  });

  it("两个「会话」看到的是同一个她", async () => {
    const ctx = host();
    const fork = ctx.plugin({ name, inject, apply }, { homeDir: "/tmp/her-home", log: false });
    await fork;

    const root = ctx.get(MIND_SERVICE) as Mind;
    const sessionA = ctx.extend({});
    const sessionB = ctx.extend({});
    const nested = sessionA.extend({});

    expect(sessionA.get(MIND_SERVICE)).toBe(root);
    expect(sessionB.get(MIND_SERVICE)).toBe(root);
    expect(nested.get(MIND_SERVICE)).toBe(root);

    await fork.dispose();
  });

  it("卸载之后服务没了（不会留一个半死的她）", async () => {
    const ctx = host();
    const fork = ctx.plugin({ name, inject, apply }, { homeDir: "/tmp/her-home", log: false });
    await fork;

    expect(ctx.get(MIND_SERVICE)).toBeDefined();
    await fork.dispose();
    expect(ctx.get(MIND_SERVICE)).toBeUndefined();
  });

  it("不同宿主进程 = 不同的 instanceId", async () => {
    const first = host();
    const second = host();

    const forkA = first.plugin({ name, inject, apply }, { homeDir: "/tmp/h", log: false });
    const forkB = second.plugin({ name, inject, apply }, { homeDir: "/tmp/h", log: false });
    await Promise.all([forkA, forkB]);

    const a = first.get(MIND_SERVICE) as Mind;
    const b = second.get(MIND_SERVICE) as Mind;
    expect(a.instanceId).not.toBe(b.instanceId);

    await Promise.all([forkA.dispose(), forkB.dispose()]);
  });
});
