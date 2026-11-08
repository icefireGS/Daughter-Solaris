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

/** 有登录就用她的 cookie（只在本机），没有就匿名。 */
let cookieHeader: string | null = null;
export function useCookie(cookie: string | null): void {
  cookieHeader = cookie;
}

/** B站 对 UA 有要求，缺了会返回 -412。 */
// B站 对 UA 和 accept 都有要求，缺了会返回 -412（实测：只带 UA 会时好时坏）
const HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  referer: "https://www.bilibili.com/",
  accept: "application/json, text/plain, */*",
  "accept-language": "zh-CN,zh;q=0.9",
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
      headers: cookieHeader === null ? HEADERS : { ...HEADERS, cookie: cookieHeader },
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
  if (look.ok) rememberList(videos);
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
let lastRanking: BiliVideo[] = [];

/** 把她刚看到的名单记下来，序号就能对着它点。 */
export function rememberList(videos: readonly BiliVideo[]): void {
  lastRanking = [...videos];
}

/** 按标题找一条（她记得的是标题，不是 BV 号）。 */
export function findInRanking(text: string): BiliVideo | null {
  const needle = text.trim().toLowerCase();
  if (needle === "") return null;

  const exact = lastRanking.find((video) => video.title.toLowerCase() === needle);
  if (exact !== undefined) return exact;

  return lastRanking.find((video) => video.title.toLowerCase().includes(needle)) ?? null;
}

/** 按序号（从 1 开始）取上一次热榜里的那条。 */
export function findByIndex(index: number): BiliVideo | null {
  if (!Number.isInteger(index) || index < 1) return null;
  return lastRanking[index - 1] ?? null;
}

export function clearBiliCache(): void {
  cache.clear();
}

/**
 * 一条视频的字幕（有就给，没有就说没有）。
 *
 * 路径：先拿 cid，再问播放器要字幕列表。
 * 很多视频没有字幕、或者字幕要登录——那就如实说"看不到"，不许编。
 */
export async function fetchSubtitle(
  bvid: string,
  options: BiliOptions = {},
): Promise<{ ok: boolean; lines: string[]; why?: string }> {
  if (!/^BV[0-9A-Za-z]+$/.test(bvid)) return { ok: false, lines: [], why: "不是一条视频" };

  const pages = await getJson(`/x/player/pagelist?bvid=${bvid}`, options);
  const list = pages?.data as Array<{ cid?: number }> | undefined;
  const cid = Array.isArray(list) ? list[0]?.cid : undefined;
  if (cid === undefined) return { ok: false, lines: [], why: "拿不到分P" };

  const player = await getJson(`/x/player/v2?bvid=${bvid}&cid=${cid}`, options);
  const subtitles = (player?.data as { subtitle?: { subtitles?: unknown[] } } | undefined)?.subtitle
    ?.subtitles;
  const first = Array.isArray(subtitles) ? (subtitles[0] as Record<string, unknown>) : undefined;
  const url = typeof first?.["subtitle_url"] === "string" ? first["subtitle_url"] : "";
  if (url === "") return { ok: false, lines: [], why: "这条没有字幕" };

  const full = url.startsWith("//") ? `https:${url}` : url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5_000);
  timer.unref?.();

  try {
    const response = await (options.fetchImpl ?? fetch)(full, { signal: controller.signal });
    if (!response.ok) return { ok: false, lines: [], why: "字幕取不到" };

    const body = (await response.json()) as { body?: Array<{ content?: string }> };
    const lines = (body.body ?? [])
      .map((line) => String(line.content ?? "").trim())
      .filter((line) => line !== "")
      .slice(0, 40);

    return lines.length === 0
      ? { ok: false, lines: [], why: "字幕是空的" }
      : { ok: true, lines };
  } catch {
    return { ok: false, lines: [], why: "字幕取不到" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 一条视频的封面图。
 *
 * 她看不见视频本身，但看得见封面——那是“一眼”的量。
 * 拿不到就返回 null，不编。
 */
export async function fetchCover(
  bvid: string,
  options: BiliOptions = {},
): Promise<{ data: string; mediaType: string } | null> {
  if (!/^BV[0-9A-Za-z]+$/.test(bvid)) return null;

  const body = await getJson(`/x/web-interface/view?bvid=${bvid}`, options);
  const pic = (body?.data as { pic?: string } | undefined)?.pic;
  if (typeof pic !== "string" || pic === "") return null;

  const url = pic.startsWith("//") ? `https:${pic}` : pic;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8_000);
  timer.unref?.();

  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      headers: { ...HEADERS, accept: "image/*" },
      signal: controller.signal,
    });
    if (!response.ok) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > 3_000_000) return null;

    const mediaType = url.includes(".png") ? "image/png" : "image/jpeg";
    return { data: buffer.toString("base64"), mediaType };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 别人在这个视频底下说了什么。
 *
 * 她看不见视频，但看得见别人的反应——那是另一种"看见"。
 * 取不到就说取不到。
 */
export async function fetchComments(
  bvid: string,
  options: BiliOptions & { limit?: number } = {},
): Promise<{ ok: boolean; lines: string[]; why?: string }> {
  if (!/^BV[0-9A-Za-z]+$/.test(bvid)) return { ok: false, lines: [], why: "不是一条视频" };

  const body = await getJson(`/x/web-interface/view?bvid=${bvid}`, options);
  const aid = (body?.data as { aid?: number } | undefined)?.aid;
  if (aid === undefined) return { ok: false, lines: [], why: "拿不到编号" };

  const reply = await getJson(`/x/v2/reply?type=1&oid=${aid}&sort=2&ps=20`, options);
  const list = (reply?.data as { replies?: unknown[] } | undefined)?.replies;
  if (!Array.isArray(list) || list.length === 0) {
    return { ok: false, lines: [], why: "还没有人评论" };
  }

  const limit = options.limit ?? 8;
  const lines = list
    .map((item) => {
      const record = item as Record<string, unknown>;
      const content = (record["content"] ?? {}) as Record<string, unknown>;
      const message = typeof content["message"] === "string" ? content["message"] : "";
      const likes = Number(record["like"] ?? 0);
      return { message: message.replace(/\s+/g, " ").trim(), likes };
    })
    .filter((item) => item.message !== "")
    .sort((a, b) => b.likes - a.likes)
    .slice(0, limit)
    .map((item) => `${item.message.slice(0, 80)}（${item.likes} 赞）`);

  return lines.length === 0
    ? { ok: false, lines: [], why: "评论都是空的" }
    : { ok: true, lines };
}

/**
 * 从视频里抽几帧。
 *
 * 她看不见视频本身，但看得见**画面**——几帧就是"翻了几页"。
 * B站 自带 storyboard（一整张拼图），我们切下来再缩小。
 *
 * 拿不到就返回空数组：不编、不放封面冒充。
 */
export async function fetchFrames(
  bvid: string,
  options: BiliOptions & { count?: number } = {},
): Promise<Array<{ data: string; mediaType: string }>> {
  if (!/^BV[0-9A-Za-z]+$/.test(bvid)) return [];

  const body = await getJson(`/x/player/videoshot?bvid=${bvid}&index=1`, options);
  const data = body?.data as
    | {
        image?: string[];
        index?: Array<{ time?: number }>;
        img_x_len?: number;
        img_y_len?: number;
        img_x_size?: number;
        img_y_size?: number;
      }
    | undefined;

  const sheetUrl = data?.image?.[0];
  const cols = Number(data?.img_x_len ?? 0);
  const rows = Number(data?.img_y_len ?? 0);
  const width = Number(data?.img_x_size ?? 0);
  const height = Number(data?.img_y_size ?? 0);

  if (sheetUrl === undefined || cols <= 0 || rows <= 0 || width <= 0 || height <= 0) return [];

  const url = sheetUrl.startsWith("//") ? `https:${sheetUrl}` : sheetUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  timer.unref?.();

  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      headers: { ...HEADERS, accept: "image/*" },
      signal: controller.signal,
    });
    if (!response.ok) return [];

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0) return [];

    const { default: sharp } = await import("sharp");
    const total = cols * rows;
    const wanted = Math.min(options.count ?? 3, total);
    const frames: Array<{ data: string; mediaType: string }> = [];

    for (let n = 0; n < wanted; n += 1) {
      // 均匀取：开头、中间、结尾
      const at = Math.floor((n * (total - 1)) / Math.max(1, wanted - 1 || 1));
      const left = (at % cols) * width;
      const top = Math.floor(at / cols) * height;

      const cropped = await sharp(buffer)
        .extract({ left, top, width, height })
        .resize({ width: Math.min(width, 480) })
        .jpeg({ quality: 70 })
        .toBuffer();

      frames.push({ data: cropped.toString("base64"), mediaType: "image/jpeg" });
    }

    return frames;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 把几张图拼成一条横图。
 *
 * 为什么要拼：图片的 token 按**面积**算，几张分开发不省面积，
 * 但每张有固定开销。拼成一张，总像素不变、固定开销只付一次。
 *
 * 注意：只拼我们已经缩过的小图。**B站 原始 storyboard 那种大拼图不能直接发**
 * （100 帧塞一张 1600×900，面积大、每帧还小，四倍的钱看不清内容）。
 */
export async function stitchImages(
  images: ReadonlyArray<{ data: string; mediaType: string }>,
  options: { gap?: number; maxHeight?: number } = {},
): Promise<{ data: string; mediaType: string } | null> {
  if (images.length === 0) return null;
  if (images.length === 1) return images[0] ?? null;

  try {
    const { default: sharp } = await import("sharp");
    const gap = options.gap ?? 6;
    const buffers = await Promise.all(
      images.map((image) => sharp(Buffer.from(image.data, "base64")).toBuffer()),
    );
    const metas = await Promise.all(buffers.map((buffer) => sharp(buffer).metadata()));

    const maxHeight = options.maxHeight ?? 270;
    const height = Math.min(
      maxHeight,
      Math.max(...metas.map((meta) => meta.height ?? maxHeight)),
    );

    const resized = await Promise.all(
      buffers.map((buffer) => sharp(buffer).resize({ height }).toBuffer()),
    );
    const widths = await Promise.all(
      resized.map((buffer) => sharp(buffer).metadata().then((meta) => meta.width ?? 0)),
    );

    const totalWidth = widths.reduce((sum, width) => sum + width, 0) + gap * (resized.length - 1);

    const composite = resized.map((input, index) => ({
      input,
      left: widths.slice(0, index).reduce((sum, width) => sum + width, 0) + gap * index,
      top: 0,
    }));

    const out = await sharp({
      create: {
        width: totalWidth,
        height,
        channels: 3,
        background: { r: 16, g: 18, b: 24 },
      },
    })
      .composite(composite)
      .jpeg({ quality: 72 })
      .toBuffer();

    return { data: out.toString("base64"), mediaType: "image/jpeg" };
  } catch {
    return null;
  }
}

/**
 * 弹幕：屏幕上飘过去的那些话。
 *
 * 和评论不一样——评论是有话想说的人写的，弹幕是**看的时候随口说的**。
 * 接口返回的是 deflate 压缩的 XML，要自己解。
 *
 * 取不到就说取不到；一条没有也是一种回答。
 */
export async function fetchDanmaku(
  bvid: string,
  options: BiliOptions & { limit?: number } = {},
): Promise<{ ok: boolean; lines: string[]; why?: string; total?: number }> {
  if (!/^BV[0-9A-Za-z]+$/.test(bvid)) return { ok: false, lines: [], why: "不是一条视频" };

  const pages = await getJson(`/x/player/pagelist?bvid=${bvid}`, options);
  const list = pages?.data as Array<{ cid?: number }> | undefined;
  const cid = Array.isArray(list) ? list[0]?.cid : undefined;
  if (cid === undefined) return { ok: false, lines: [], why: "拿不到分P" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8_000);
  timer.unref?.();

  let xml = "";
  try {
    const response = await (options.fetchImpl ?? fetch)(
      `https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`,
      {
        headers: { ...HEADERS, accept: "*/*" },
        signal: controller.signal,
      },
    );
    if (!response.ok) return { ok: false, lines: [], why: "弹幕取不到" };

    const buffer = Buffer.from(await response.arrayBuffer());

    // 通常是 raw deflate；偶尔是明文 XML 或 zlib 包装，都试一下
    const { inflateRawSync, inflateSync } = await import("node:zlib");
    for (const inflate of [inflateRawSync, inflateSync]) {
      try {
        xml = inflate(buffer).toString("utf8");
        break;
      } catch {
        // 换下一种
      }
    }
    if (xml === "") xml = buffer.toString("utf8");
  } catch {
    return { ok: false, lines: [], why: "弹幕取不到" };
  } finally {
    clearTimeout(timer);
  }

  // B站的默认弹幕（"哔哩哔哩干杯"那串）会刷屏，先滤掉——
  // 那不是观众在说话，是系统塞的。
  const SPAM = /哔哩哔哩|bilibili|干杯|゜|∀|つロ/i;

  const all = [...xml.matchAll(/<d[^>]*>([\s\S]*?)<\/d>/g)]
    .map((match) => String(match[1] ?? "").replace(/\s+/g, " ").trim())
    .filter((text) => text !== "" && text.length <= 60 && !SPAM.test(text));

  if (all.length === 0) return { ok: false, lines: [], why: "这条没人发弹幕" };

  // 均匀取样：开头、中间、结尾都有一点
  const limit = Math.min(options.limit ?? 12, all.length);
  const sampled: string[] = [];
  for (let i = 0; i < limit; i += 1) {
    const at = Math.floor((i * (all.length - 1)) / Math.max(1, limit - 1 || 1));
    const text = all[at];
    if (text !== undefined && !sampled.includes(text)) sampled.push(text);
  }

  return { ok: true, lines: sampled.slice(0, limit), total: all.length };
}

/**
 * 自己搜。
 *
 * 热榜是"现在大家都在看什么"，搜索是"我想看什么"。
 * 后者才是她自己的兴趣。
 */
export async function searchVideos(
  keyword: string,
  options: BiliOptions & { limit?: number } = {},
): Promise<BiliLook> {
  const text = keyword.trim().slice(0, 40);
  if (text === "") return { ok: false, why: "没说要搜什么", videos: [] };

  const body = await getJson(
    `/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(text)}`,
    options,
  );

  const list = (body?.data as { result?: unknown[] } | undefined)?.result;
  if (!Array.isArray(list)) return { ok: false, why: "搜不到", videos: [] };

  const videos = list
    .map((item) => normalize(item as Record<string, unknown>))
    .filter((video): video is BiliVideo => video !== null)
    .slice(0, options.limit ?? 15);

  if (videos.length > 0) rememberList(videos);
  return videos.length === 0
    ? { ok: false, why: "搜不到", videos: [] }
    : { ok: true, videos };
}

/**
 * 首页推荐流。
 *
 * 热榜是"这几天的总榜"，推荐流是"此刻首页上有什么"——
 * 而且**每次调都不一样**，像人往下划一屏。
 *
 * fresh 参数换一换就是"刷新一次"。
 */
export async function fetchFeed(
  options: BiliOptions & { count?: number; refresh?: number } = {},
): Promise<BiliLook> {
  const count = options.count ?? 12;
  const fresh = options.refresh ?? Math.floor(Math.random() * 4) + 1;

  const body = await getJson(
    `/x/web-interface/wbi/index/top/feed/rcmd?ps=${count}&fresh_type=3&fresh_idx=${fresh}`,
    options,
  );

  const list = (body?.data as { item?: unknown[] } | undefined)?.item;
  if (!Array.isArray(list)) return { ok: false, why: "首页没刷出来", videos: [] };

  const videos = list
    .map((item) => {
      const record = item as Record<string, unknown>;
      // 首页的字段和热榜不一样：bvid 在顶层，播放量在 stat.view
      return normalize({
        ...record,
        play: (record["stat"] as Record<string, unknown> | undefined)?.["view"] ?? 0,
      });
    })
    .filter((video): video is BiliVideo => video !== null)
    .slice(0, count);

  if (videos.length > 0) rememberList(videos);
  return videos.length === 0
    ? { ok: false, why: "首页没刷出来", videos: [] }
    : { ok: true, videos };
}
