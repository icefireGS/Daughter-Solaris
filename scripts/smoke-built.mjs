#!/usr/bin/env node
/**
 * 打包产物的冒烟测试：**构建出来的那个 .js 真的能当插件用吗？**
 *
 * 这一步比单元测试更接近真实：它加载的是 `dist/host.js`，
 * 也就是 DSH 重启后真正会 import 的那个文件。
 *
 *   node scripts/smoke-built.mjs
 */
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const ARTIFACT = resolve("packages/plugins/dist/host.mjs");

if (!existsSync(ARTIFACT)) {
  console.error(`✗ 没有构建产物：${ARTIFACT}\n  先跑 pnpm build`);
  process.exit(1);
}

const mod = await import(pathToFileURL(ARTIFACT).href);

const missing = ["name", "apply", "inject"].filter((key) => !(key in mod));
if (missing.length > 0) {
  console.error(`✗ 产物缺少插件必需的导出：${missing.join(", ")}`);
  process.exit(1);
}
console.log(`✓ 产物导出齐全：name=${String(mod.name)} inject=[${String(mod.inject)}]`);

// 用真实的 Cordis 加载这个产物
const { Context } = await import("@deepseek-ai/cordis");
const ctx = new Context();
// 宿主里 systemPrompt 永远在（dsh-system-prompt 是核心包）；
// 这里给个桩，让插件的 inject 能解析。
ctx.provide("agents", { roots: () => [] });
ctx.provide("sessions", { flush: async () => true });
ctx.provide("systemPrompt", { section() {} });
ctx.provide("tools", { guard() {} });
ctx.provide("llm", { async *stream() {} });
ctx.provide("agentDefaultModel", {
  currentSelection: () => ({ provider: "smoke", model: "smoke" }),
});
ctx.provide("attachments", { admitPromptContent: async (parts) => parts });
const fork = ctx.plugin(mod, { homeDir: "/tmp/solaris-smoke", log: false });
await fork;

const mind = ctx.get("solarisMind");
if (mind === undefined) {
  console.error("✗ 产物加载后没有注册 solarisMind");
  process.exit(1);
}

const sessionA = ctx.extend({});
const sessionB = ctx.extend({});
const same = sessionA.get("solarisMind") === mind && sessionB.get("solarisMind") === mind;
if (!same) {
  console.error("✗ 两个会话看到的不是同一个实例");
  process.exit(1);
}

console.log(`✓ 产物在真实 Cordis 里注册成功，instanceId=${String(mind.instanceId).slice(0, 8)}…`);
console.log("✓ 两个会话共享同一个实例");

await fork.dispose();
if (ctx.get("solarisMind") !== undefined) {
  console.error("✗ 卸载后服务还在");
  process.exit(1);
}
console.log("✓ 卸载后服务消失");

console.log("\n产物可以直接装进 DSH 了。");
