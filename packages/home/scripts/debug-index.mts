import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { embed, upsertPoints } from "@daughter/senses";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const cfg = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, "")) as {
  embedding: { baseUrl: string; apiKey: string; model: string };
  qdrant: { url: string; apiKey: string; collection: string };
};

const done = new Set(
  existsSync(join(home, "memory", ".index-done"))
    ? readFileSync(join(home, "memory", ".index-done"), "utf8").split("\n").filter(Boolean)
    : [],
);

const events = readFileSync(join(home, "memory", "events.ndjson"), "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .flatMap((line) => {
    try {
      return [JSON.parse(line) as { id?: string; type?: string; ts?: string; data?: { text?: string } }];
    } catch {
      return [];
    }
  });

const wanted = events.filter(
  (event) =>
    typeof event.id === "string" &&
    !done.has(event.id) &&
    event.type === "turn" &&
    String(event.data?.text ?? "").trim() !== "",
);

console.log("事件:", events.length, "已索引:", done.size, "待索引:", wanted.length);
const first = wanted.slice(0, 2);
console.log("样例:", first.map((e) => `${e.id} ${String(e.data?.text).slice(0, 20)}`));

if (first.length > 0) {
  const vectors = await embed(first.map((e) => String(e.data?.text).slice(0, 200)), cfg.embedding);
  console.log("向量:", vectors.map((v) => v.length));
  const points = first.map((event, index) => ({
    id: String(event.id),
    vector: vectors[index] ?? [],
    payload: { eventId: String(event.id), kind: "turn", ts: event.ts ?? "" },
  }));
  const ok = await upsertPoints(cfg.qdrant, points);
  console.log("upsertPoints:", ok);

  // 直接看 HTTP 错误
  const url = cfg.qdrant.url.replace(/\/$/, "") + "/collections/" + cfg.qdrant.collection + "/points?wait=true";
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "api-key": cfg.qdrant.apiKey },
    body: JSON.stringify({ points: points.map((p) => ({ ...p, id: Number(p.id.replace(/\D/g, "").slice(0, 12)) || 1 })) }),
  });
  console.log("raw PUT:", response.status, (await response.text()).slice(0, 300));
}
