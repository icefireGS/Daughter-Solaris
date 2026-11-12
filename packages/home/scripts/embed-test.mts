import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { embed } from "@daughter/senses";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const cfg = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, "")) as {
  embedding?: { baseUrl?: string; apiKey?: string; model?: string };
};

console.log("embedding config:", JSON.stringify({ ...cfg.embedding, apiKey: "***" }));
try {
  const vectors = await embed(["测试一句话"], cfg.embedding as never);
  console.log("向量数:", vectors.length, "维度:", vectors[0]?.length ?? 0);
  console.log("前 3 个值:", vectors[0]?.slice(0, 3));
} catch (error) {
  console.log("embed 抛错:", String(error));
}
