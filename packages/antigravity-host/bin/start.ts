import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AntigravitySolarisHost, type AntigravityHostConfig } from "../src/index.js";

function argValue(prefix: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

const isShadow = process.argv.includes("--shadow");
const homeDir =
  argValue("--home=") ??
  process.env["SOLARIS_HOME"] ??
  join(homedir(), isShadow ? "daughter-shadow" : "daughter");

const configFile = join(homeDir, "antigravity-host.json");
let fileCfg: Partial<AntigravityHostConfig> = {};
if (existsSync(configFile)) {
  try {
    fileCfg = JSON.parse(readFileSync(configFile, "utf8").replace(/^\uFEFF/, "")) as Partial<AntigravityHostConfig>;
  } catch (err) {
    console.error(`[antigravity-host] 读取 ${configFile} 失败:`, err);
    process.exit(1);
  }
}

const dashboardPort = Number(argValue("--port=") ?? fileCfg.dashboardPort ?? (isShadow ? 7798 : 7788));
const mcpPort = Number(argValue("--mcp-port=") ?? fileCfg.mcpPort ?? (isShadow ? 7799 : 7789));
const defaultModel = argValue("--model=") ?? fileCfg.defaultModel ?? "gemini-4-neon-medium";
const proxyUrl = argValue("--proxy=") ?? fileCfg.proxyUrl;

const host = new AntigravitySolarisHost({
  ...fileCfg,
  homeDir,
  dashboardPort,
  mcpPort,
  defaultModel,
  ...(proxyUrl === undefined ? {} : { proxyUrl }),
  ...(fileCfg.appDataDir === undefined ? {} : { appDataDir: fileCfg.appDataDir }),
});

const shutdown = async (sig: string): Promise<void> => {
  console.log(`\n[antigravity-host] 收到 ${sig}，正在安全关闭…`);
  await host.stop();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

const info = await host.start();
console.log("[antigravity-host] Solaris Antigravity 宿主已就绪:");
console.log(`  模式: ${isShadow ? "影子隔离测试 (--shadow)" : "正式生产"}`);
console.log(`  家目录: ${homeDir}`);
console.log(`  模型: ${info.modelId} (会话 ${info.sessionId})`);
console.log(`  代理: ${host.acp.proxyInfo.url ?? "直连"} (${host.acp.proxyInfo.source})`);
console.log(`  MCP: ${info.mcpUrl} (${host.mcpServer.listToolNames().length} 个工具)`);
console.log(`  网页控制台: http://127.0.0.1:${info.dashboardPort}/chat`);
