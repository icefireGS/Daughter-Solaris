import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHttpLlm } from "@daughter/llm";
import { nodeFileSystem } from "@daughter/state";
import { writeWeeklyReflection } from "@daughter/home";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const cfg = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, "")) as {
  llm?: { baseUrl?: string; apiKey?: string; model?: string };
};
if (cfg.llm?.apiKey === undefined) {
  console.log("没有 llm key");
  process.exit(1);
}
const llm = createHttpLlm({
  baseUrl: cfg.llm.baseUrl!,
  apiKey: cfg.llm.apiKey,
  model: cfg.llm.model!,
  reasoningEffort: "high",
  timeoutMs: 180_000,
});

const result = await writeWeeklyReflection(nodeFileSystem, home, llm, { dryRun: true });
console.log(JSON.stringify(result, null, 2));
