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
  const cursorPath = homePath(homeDir, "memory/.index-line");
  const done = new Set(
    (await fs.exists(donePath)) ? (await fs.readFile(donePath)).split("\n").filter(Boolean) : [],
  );

  const lines = (await fs.readFile(eventsPath))
    .split("\n")
    .filter((line) => line.trim() !== "");

  // 行游标：只解析上次之后新追加的行；账本被轮转/缩短时回退到全量
  let cursor = 0;
  try {
    const saved = Number((await fs.readFile(cursorPath)).trim());
    if (Number.isFinite(saved) && saved >= 0 && saved <= lines.length) cursor = saved;
  } catch {
    cursor = 0;
  }

  const fresh = lines.slice(cursor);
  const wanted = fresh.flatMap((line) => {
    try {
      const event = JSON.parse(line) as Event;
      if (typeof event.id !== "string" || done.has(event.id)) return [];
      const text = event.type === "turn" ? (event.data?.text ?? "") : (event.data?.what ?? "");
      if (text.trim() === "") return [];
      if (event.type !== "turn" && event.type !== "note") return [];
      return [
        {
          id: event.id,
          ts: event.ts ?? "",
          kind: event.type === "turn" ? "turn" : (event.data?.kind ?? "note"),
          text: text.trim(),
        },
      ];
    } catch {
      return [];
    }
  });

  let pushed = 0;
  let okAll = true;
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
    if (!ok) {
      okAll = false;
      break;
    }

    for (const point of points) done.add(point.id);
    pushed += points.length;
    await fs.writeFile(donePath, `${[...done].join("\n")}\n`);
  }

  // 全部推成功才推进游标；失败下次重试（重复推同一个 id 是幂等的）
  if (okAll) await fs.writeFile(cursorPath, `${lines.length}\n`);

  return { pushed, total: done.size };
}
