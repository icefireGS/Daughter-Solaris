/**
 * 每晚把新记录补进云端索引。
 *
 * 以前索引是手工跑的——于是语义检索永远停在旧数据，
 * 问她"昨晚几点睡的"就找不到（那些记录根本没进去）。
 *
 * 只推 id + 向量 + 元数据，原文不出本机。进度记在 memory/.index-done，断了能续。
 */
import type { FileSystemPort } from "@daughter/state";
import type { EmbeddingConfig, QdrantConfig } from "@daughter/senses";
import { embed, upsertPoints } from "@daughter/senses";
import { homePath } from "./layout.js";

export interface IndexResult {
  pushed: number;
  total: number;
}

interface Event {
  id?: string;
  type?: string;
  ts?: string;
  data?: { text?: string; what?: string; kind?: string };
}

export async function indexNewEvents(
  fs: FileSystemPort,
  homeDir: string,
  embedding: EmbeddingConfig | undefined,
  qdrant: QdrantConfig | undefined,
): Promise<IndexResult> {
  if (embedding === undefined || qdrant === undefined) return { pushed: 0, total: 0 };

  const eventsPath = homePath(homeDir, "memory/events.ndjson");
  if (!(await fs.exists(eventsPath))) return { pushed: 0, total: 0 };

  const donePath = homePath(homeDir, "memory/.index-done");
  const done = new Set(
    (await fs.exists(donePath)) ? (await fs.readFile(donePath)).split("\n").filter(Boolean) : [],
  );

  const events = (await fs.readFile(eventsPath))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Event];
      } catch {
        return [];
      }
    });

  const wanted = events.flatMap((event) => {
    if (typeof event.id !== "string" || done.has(event.id)) return [];
    const text =
      event.type === "turn" ? (event.data?.text ?? "") : (event.data?.what ?? "");
    if (text.trim() === "") return [];
    if (event.type !== "turn" && event.type !== "note") return [];
    return [{ id: event.id, ts: event.ts ?? "", kind: event.type === "turn" ? "turn" : (event.data?.kind ?? "note"), text: text.trim() }];
  });

  if (wanted.length === 0) return { pushed: 0, total: done.size };

  let pushed = 0;
  const BATCH = 32;

  for (let start = 0; start < wanted.length; start += BATCH) {
    const slice = wanted.slice(start, start + BATCH);
    const vectors = await embed(
      slice.map((item) => item.text.slice(0, 200)),
      embedding,
    );

    const points = [];
    for (let i = 0; i < slice.length; i += 1) {
      const item = slice[i];
      const vector = vectors[i] ?? [];
      if (item === undefined || vector.length === 0) continue;
      points.push({
        id: item.id,
        vector,
        payload: { eventId: item.id, kind: item.kind, ts: item.ts },
      });
    }

    if (points.length === 0) continue;

    const ok = await upsertPoints(qdrant, points);
    if (!ok) break;

    for (const point of points) done.add(point.id);
    pushed += points.length;
    await fs.writeFile(donePath, `${[...done].join("\n")}\n`);
  }

  return { pushed, total: done.size };
}
