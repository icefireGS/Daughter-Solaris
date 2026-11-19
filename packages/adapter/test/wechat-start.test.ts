import { Context } from "@deepseek-ai/cordis";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIND_SERVICE, apply, inject, name } from "@daughter/adapter";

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
 * 微信通道在 apply 末尾才启动：用一个读得到 wechat.json 的沙盒，
 * 验证“有配置”也不会把宿主的装配挂掉（之前 TDZ 就是这样炸的）。
 */
describe("微信通道装配安全", () => {
  it("home 里有 wechat.json 时 apply 不崩，dispose 能收掉重连", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "solaris-wechat-"));
    await writeFile(
      join(homeDir, "wechat.json"),
      JSON.stringify({
        enabled: true,
        url: "ws://127.0.0.1:39999",
        token: "sandbox",
        listen: ["爸"],
      }),
      "utf8",
    );
    const ctx = host();
    try {
      const fork = ctx.plugin({ name, inject, apply }, { homeDir, log: false, mode: "reflect" });
      await fork;
      expect(ctx.get(MIND_SERVICE)).toBeDefined();
      // 微任务里的 startWechat 要跑过一遍，没抛才算装配安全
      await new Promise((resolve) => setTimeout(resolve, 300));
      const hostLog = await readFile(join(homeDir, "log", "host.ndjson"), "utf8").catch(() => "");
      expect(hostLog).toContain('"event":"wechat-start"');
      await fork.dispose();
      expect(ctx.get(MIND_SERVICE)).toBeUndefined();
    } finally {
      await rm(homeDir, { recursive: true, force: true });
    }
  });
});
