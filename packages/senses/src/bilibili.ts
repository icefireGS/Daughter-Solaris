/**
 * 眼睛的一种：能看见 B站。
 *
 * 只读。看得见热榜、标题、简介、有时候的字幕；看不见弹幕和评论。
 * 失败就**什么都不给**——不许编。
 *
 * 零安装：直连 B站 的公开接口，不需要 Python，不需要登录。
 */

export interface BiliVideo {
  bvid: string;
  title: string;
  /** 简介，截断。 */
  desc: string;
  /** 播放量。 */
  views: number;
  /** 时长（秒）。 */
  duration: number;
  /** 分区名。 */
  category: string;
  url: string;
}

export interface BiliLook {
  ok: boolean;
  /** 为什么看不到（ok=false 时）。 */
  why?: string;
  videos: BiliVideo[];
}

export interface BiliOptions {
  /** 缓存多久（毫秒）。默认 10 分钟。 */
  ttlMs?: number;
  /** 单次请求超时。默认 5 秒。 */
  timeoutMs?: number;
  /** 测试用：替代 fetch。 */
  fetchImpl?: typeof fetch;
}

const API = "https://api.bilibili.com";

/** B站 对 UA 有要求，缺了会返回 -412。 */
const HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
  referer: "https://www.bilibili.com/",
};

interface CacheEntry {
  at: number;
  look: BiliLook;
}

const cache = new Map<string, CacheEntry>();

const sec = (n: number): number => (Number.isFinite(n) ? n : 0);

function normalize(item: Record<string, unknown>): BiliVideo | null {
  const bvid = typeof item["bvid"] === "string" ? item["bvid"] : "";
  const title = typeof item["title"] === "string" ? item["title"] : "";
  if (bvid === "" || title === "") return null;

  const desc = typeof item["desc"] === "string" ? item["desc"] : "";

  return {
    bvid,
    title: title.replace(/<[^>]+>/g, "").trim(),
    desc: desc.replace(/\s+/g, " ").trim().slice(0, 200),
    // 热榜在 stat.view 里，搜索在 play 里
    views: sec(Number(item["play"] ?? (item["stat"] as Record<string, unknown> | undefined)?.["view"] ?? 0)),
    duration: sec(Number(item["duration"] ?? item["length"] ?? 0)),
    category: typeof item["tname"] === "string" ? item["tname"] : "",
    url: `https://www.bilibili.com/video/${bvid}`,
  };
}

async function getJson(
  path: string,
  options: BiliOptions,
): Promise<Record<string, unknown> | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5_000);
  timer.unref?.();

  try {
    const response = await fetchImpl(`${API}${path}`, {
      headers: HEADERS,
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cached(key: string, ttlMs: number): BiliLook | null {
  const hit = cache.get(key);
  if (hit === undefined) return null;
  return Date.now() - hit.at < ttlMs ? hit.look : null;
}

/**
 * 热榜。
 *
 * 这是她"逛 B站"的入口：一眼看见现在有什么。
 */
export async function fetchRanking(options: BiliOptions = {}): Promise<BiliLook> {
  const ttl = options.ttlMs ?? 10 * 60_000;
  const key = "ranking";
  const hit = cached(key, ttl);
  if (hit !== null) return hit;

  const body = await getJson("/x/web-interface/ranking/v2?rid=0&type=all", options);
  const list = (body?.data as { list?: unknown[] } | undefined)?.list;

  if (!Array.isArray(list)) {
    return { ok: false, why: "热榜没取到", videos: [] };
  }

  const videos = list
    .map((item) => normalize(item as Record<string, unknown>))
    .filter((video): video is BiliVideo => video !== null)
    .slice(0, 20);

  const look: BiliLook = { ok: videos.length > 0, videos };
  if (look.ok) cache.set(key, { at: Date.now(), look });
  return look;
}

/** 一条视频的详情（她挑中某条之后才看这个）。 */
export async function fetchVideo(bvid: string, options: BiliOptions = {}): Promise<BiliVideo | null> {
  if (!/^BV[0-9A-Za-z]+$/.test(bvid)) return null;

  const body = await getJson(`/x/web-interface/view?bvid=${bvid}`, options);
  const data = body?.data as Record<string, unknown> | undefined;
  if (data === undefined) return null;

  const stat = (data["stat"] ?? {}) as Record<string, unknown>;
  return normalize({ ...data, play: stat["view"] ?? 0 });
}

/** 把一条视频变成她读到的一句话（事实，不含评价）。 */
export function describeVideo(video: BiliVideo): string {
  const minutes = Math.floor(video.duration / 60);
  const length = minutes > 0 ? `${minutes} 分钟` : `${video.duration} 秒`;
  const views = video.views >= 10000 ? `${(video.views / 10000).toFixed(1)} 万` : String(video.views);

  return `${video.title}（${video.category || "未分区"}，${length}，${views} 次播放）`;
}

/** 测试用：清缓存。 */
export function clearBiliCache(): void {
  cache.clear();
}
