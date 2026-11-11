import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { hybridRecall } from "../src/hybrid-recall.js";

const home = join(homedir(), "daughter");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));

/** 把标签剥掉——检索的是话，不是动作。 */
function clean(text: string): string {
  return text
    .replace(/<[^>\n]{1,20}>[\s\S]*?<\/[^>\n]{1,20}>/g, "")
    .replace(/<[^>\n]{1,20}>/g, "")
    .trim();
}

const events = readFileSync(join(home, "memory", "events.ndjson"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const pool = events
  .filter((e) => e.type === "turn" && e.data?.test !== true)
  .map((e) => ({ id: e.id, text: clean(String(e.data?.text ?? "")), when: e.ts }))
  .filter((c) => c.text !== "");

console.log("候选池:", pool.length);

for (const query of ["影之刃零", "PUBG", "键盘", "爸在用什么"]) {
  const hits = await hybridRecall(query, pool, 3, {
    embedding: {
      apiKey: config.embedding.apiKey,
      baseUrl: config.embedding.baseUrl,
      model: config.embedding.model,
    },
    qdrant: { url: config.qdrant.url, apiKey: config.qdrant.apiKey, collection: config.qdrant.collection },
  });
  console.log("\n查:", query, "→", hits.length, "条");
  for (const hit of hits) console.log("  ", hit.text.replace(/\s+/g, " ").slice(0, 50));
}
