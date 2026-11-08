/**
 * 云端只存"坐标"，不存她的话。
 *
 * 一条记忆在 Qdrant 里长这样：
 *   { id: "ep:2026…-0012", vector: [1024 个数], payload: { kind, ts, person } }
 *
 * 原文永远在本地 events.ndjson。所以：
 *   · 云端被拖走，拿到的是一堆数字
 *   · 云端索引丢了，本地重算一遍就能补回来
 */

export interface QdrantConfig {
  url: string;
  apiKey: string;
  collection: string;
}

export interface QdrantPoint {
  /** 必须能对上本地事件 id。 */
  id: string;
  vector: number[];
  payload: Record<string, unknown>;
}

export const DEFAULT_COLLECTION = "solaris_memory";

async function call(
  config: QdrantConfig,
  path: string,
  init: { method: string; body?: unknown },
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  timer.unref?.();

  try {
    const response = await fetch(`${config.url.replace(/\/$/, "")}${path}`, {
      method: init.method,
      headers: {
        "content-type": "application/json",
        "api-key": config.apiKey,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: controller.signal,
    });

    if (!response.ok) return null;
    const text = await response.text();
    return text === "" ? {} : (JSON.parse(text) as unknown);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 确保 collection 存在（读不到就建）。 */
export async function ensureCollection(config: QdrantConfig, size = 1024): Promise<boolean> {
  const existing = await call(config, `/collections/${config.collection}`, { method: "GET" });
  if (existing !== null) return true;

  const created = await call(config, `/collections/${config.collection}`, {
    method: "PUT",
    body: { vectors: { size, distance: "Cosine" } },
  });

  return created !== null;
}

/** 推送一批（幂等：同一个 id 重复推会覆盖）。 */
export async function upsertPoints(
  config: QdrantConfig,
  points: readonly QdrantPoint[],
): Promise<boolean> {
  if (points.length === 0) return true;

  const result = await call(config, `/collections/${config.collection}/points?wait=false`, {
    method: "PUT",
    body: { points },
  });

  return result !== null;
}

export interface QdrantHit {
  id: string;
  score: number;
}

/** 查最近的几段记忆（只回 id 和分数，不回原文）。 */
export async function searchPoints(
  config: QdrantConfig,
  vector: number[],
  limit = 20,
  filter?: Record<string, unknown>,
): Promise<QdrantHit[]> {
  const body: Record<string, unknown> = { vector, limit, with_payload: false };
  if (filter !== undefined) body["filter"] = filter;

  const result = (await call(config, `/collections/${config.collection}/points/search`, {
    method: "POST",
    body,
  })) as { result?: Array<{ id?: unknown; score?: unknown }> } | null;

  const hits = result?.result;
  if (!Array.isArray(hits)) return [];

  return hits
    .map((hit) => ({
      id: String(hit.id ?? ""),
      score: Number(hit.score ?? 0),
    }))
    .filter((hit) => hit.id !== "");
}

/** 删掉一条（本地删了它才删）。 */
export async function deletePoint(config: QdrantConfig, id: string): Promise<boolean> {
  const result = await call(config, `/collections/${config.collection}/points/delete?wait=false`, {
    method: "POST",
    body: { points: [id] },
  });

  return result !== null;
}
