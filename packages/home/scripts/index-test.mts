import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "@daughter/state";
import { indexNewEvents } from "../src/memory-index.js";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const cfg = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, "")) as {
  embedding?: { baseUrl?: string; apiKey?: string; model?: string };
  qdrant?: { url?: string; apiKey?: string; collection?: string };
};

console.log("embedding:", cfg.embedding ? Object.keys(cfg.embedding) : "缺");
console.log("qdrant:", cfg.qdrant ? Object.keys(cfg.qdrant) : "缺");

try {
  const result = await indexNewEvents(nodeFileSystem, home, cfg.embedding as never, cfg.qdrant as never);
  console.log("结果:", JSON.stringify(result));
} catch (error) {
  console.log("失败:", String(error));
  console.log((error as Error).stack?.slice(0, 800));
}
