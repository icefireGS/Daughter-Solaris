#!/usr/bin/env node
/**
 * `pnpm serve` —— 不开 DSH，让她自己跑。
 *
 * 前台进程，Ctrl-C 停。停的时候会 write `last_slept`（正常睡），
 * 被强杀就没有——醒来时她会知道自己"断了一截"。
 */
import { homedir } from "node:os";
import { loadConfig, serve } from "../src/index.js";

const homeDir = process.env.DAUGHTER_HOME ?? `${homedir()}/daughter`;

try {
  const config = loadConfig(homeDir);
  const handle = await serve(config);

  console.log(`她在跑（pid ${process.pid}）`);
  console.log(`  家：${homeDir}`);
  console.log(`  模型：${config.llm.model} @ ${config.llm.baseUrl}`);
  console.log("  Ctrl-C 让她睡");

  const shutdown = async (): Promise<void> => {
    console.log("\n让她睡了…");
    await handle.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
