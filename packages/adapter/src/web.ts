/**
 * 给她用的网页工具：搜索 + 取页面正文。
 *
 * 不依赖额外 key；失败就明确返回失败，不编结果。
 */

import { execFile } from "node:child_process";
import { createConnection } from "node:net";
import { promisify } from "node:util";

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
};

export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match);
}

export function stripTags(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

/** DuckDuckGo 的跳转链接还原成真实地址。 */
export function unwrapDdgUrl(url: string): string {
  const trimmed = url.trim();
  const marker = trimmed.indexOf("uddg=");
  if (marker >= 0) {
    const rest = trimmed.slice(marker + 5).split("&")[0] ?? "";
    try {
      return decodeURIComponent(rest);
    } catch {
      return rest;
    }
  }
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  return trimmed;
}

/** 解析 DuckDuckGo HTML 结果页。 */
export function parseDuckDuckGo(html: string, limit: number): SearchHit[] {
  const hits: SearchHit[] = [];
  const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match = anchor.exec(html);
  while (match !== null && hits.length < limit) {
    const attrs = match[1] ?? "";
    if (!attrs.includes("result__a")) {
      match = anchor.exec(html);
      continue;
    }
    const href = /href="([^"]+)"/i.exec(attrs);
    const url = href === null ? "" : unwrapDdgUrl(href[1] ?? "");
    const title = stripTags(match[2] ?? "");
    if (!url.startsWith("http") || title === "") {
      match = anchor.exec(html);
      continue;
    }
    const tail = html.slice(anchor.lastIndex, anchor.lastIndex + 600);
    const snippetMatch = /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/i.exec(tail);
    hits.push({ title, url, snippet: snippetMatch === null ? "" : stripTags(snippetMatch[1] ?? "") });
    match = anchor.exec(html);
  }
  return hits;
}

/** 解析 Bing 结果页（国内网络通常可达）。 */
export function parseBing(html: string, limit: number): SearchHit[] {
  const hits: SearchHit[] = [];
  const block = /class="b_algo"[\s\S]*?<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=class="b_algo"|<\/ol>)/gi;
  let match = block.exec(html);
  while (match !== null && hits.length < limit) {
    const url = unwrapDdgUrl(match[1] ?? "");
    const title = stripTags(match[2] ?? "");
    const snippetMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(match[3] ?? "");
    const snippet = snippetMatch === null ? "" : stripTags(snippetMatch[1] ?? "");
    if (url.startsWith("http") && title !== "") hits.push({ title, url, snippet });
    match = block.exec(html);
  }
  return hits;
}

/** 解析 DuckDuckGo Lite 结果页（更朴素，反爬更少）。 */
export function parseDuckDuckGoLite(html: string, limit: number): SearchHit[] {
  const hits: SearchHit[] = [];
  const link = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match = link.exec(html);
  while (match !== null && hits.length < limit) {
    const url = unwrapDdgUrl(match[1] ?? "");
    const title = stripTags(match[2] ?? "");
    if (url.startsWith("http") && title !== "" && !url.includes("duckduckgo.com")) {
      hits.push({ title, url, snippet: "" });
    }
    match = link.exec(html);
  }
  return hits;
}

const execFileAsync = promisify(execFile);
const PROXY = process.env.SOLARIS_HTTP_PROXY ?? "http://127.0.0.1:7890";
let proxyCheckedAt = 0;
let proxyUp = false;

/** 本机代理（cloudss 之类）开着没有？30 秒缓存一次。 */
async function proxyAvailable(force = false): Promise<boolean> {
  if (!force && Date.now() - proxyCheckedAt < 30_000) return proxyUp;
  proxyCheckedAt = Date.now();
  const port = Number(new URL(PROXY).port || "7890");
  proxyUp = await new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.setTimeout(600, () => {
      socket.destroy();
      resolve(false);
    });
  });
  return proxyUp;
}

const BROWSER_HEADERS = {
  "user-agent": UA,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
  referer: "https://www.bing.com/",
};

interface HttpResult {
  ok: boolean;
  status: number;
  body: string;
  contentType: string;
  viaProxy: boolean;
  error?: string;
}

async function directGet(url: string): Promise<HttpResult> {
  const response = await fetch(url, {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(15_000),
  });
  let body = "";
  try {
    body = await response.text();
  } catch {
    body = "";
  }
  return {
    ok: response.ok,
    status: response.status,
    body,
    contentType: response.headers.get("content-type") ?? "",
    viaProxy: false,
  };
}

const MIHOMO_EXE = "D:/Daughter-Solaris/tools/mihomo/mihomo-windows-amd64-compatible.exe";
const MIHOMO_DIR = "D:/Daughter-Solaris/tools/mihomo/config";
let proxyStartAt = 0;

/** 代理没开就拉起 cloudss，最多等 25 秒；60 秒内只试一次。 */
async function ensureProxy(): Promise<boolean> {
  if (await proxyAvailable()) return true;
  if (Date.now() - proxyStartAt < 60_000) return false;
  proxyStartAt = Date.now();
  try {
    const { spawn } = await import("node:child_process");
    const child = spawn(
      MIHOMO_EXE,
      ["-d", MIHOMO_DIR, "-f", MIHOMO_DIR + "/config.yaml"],
      { stdio: "ignore", windowsHide: true, detached: true },
    );
    child.unref();
  } catch {
    return false;
  }
  for (let i = 0; i < 25; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (await proxyAvailable(true)) return true;
  }
  return false;
}

/** 走本机代理抓（系统 curl，失败返回 error）。 */
async function proxyGet(url: string): Promise<HttpResult> {
  const marker = "\n__SOLARIS_STATUS__";
  try {
    const { stdout } = await execFileAsync(
      "curl.exe",
      [
        "-s",
        "--max-time",
        "25",
        "-L",
        "-A",
        UA,
        "-H",
        "accept-language: zh-CN,zh;q=0.9,en;q=0.8",
        "-x",
        PROXY,
        "-w",
        marker + "%{http_code}\\n",
        url,
      ],
      { maxBuffer: 6 * 1024 * 1024, timeout: 30_000, windowsHide: true },
    );
    const at = stdout.lastIndexOf(marker);
    if (at < 0) return { ok: false, status: 0, body: "", contentType: "", viaProxy: true, error: "代理请求失败" };
    const status = Number(stdout.slice(at + marker.length).trim());
    const body = stdout.slice(0, at);
    return {
      ok: status >= 200 && status < 400,
      status,
      body,
      contentType: body.includes("<html") || body.includes("<!DOCTYPE") ? "text/html" : "text/plain",
      viaProxy: true,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: "",
      contentType: "",
      viaProxy: true,
      error: String(error).slice(0, 120),
    };
  }
}

/** 先直连；直连失败/被挡/空壳时，若本机代理开着就走代理重试。 */
async function get(url: string): Promise<HttpResult> {
  let direct: HttpResult | null = null;
  try {
    direct = await directGet(url);
    if (direct.ok && direct.body.length >= 200) return direct;
  } catch (error) {
    direct = {
      ok: false,
      status: 0,
      body: "",
      contentType: "",
      viaProxy: false,
      error: String(error).slice(0, 120),
    };
  }

  if (await ensureProxy()) {
    const proxied = await proxyGet(url);
    if (proxied.ok && proxied.body.length >= 200) return proxied;
    if (direct === null || direct.body.length < 200) return proxied;
  }
  return direct ?? { ok: false, status: 0, body: "", contentType: "", viaProxy: false, error: "请求失败" };
}

/** 最近搜索结果的摘要：页面抓不到时，至少还能把摘要给她。 */
const snippetCache = new Map<string, { title: string; snippet: string }>();
const rememberSnippets = (hits: readonly SearchHit[]): void => {
  for (const hit of hits) {
    if (hit.snippet.trim() === "") continue;
    snippetCache.set(hit.url, { title: hit.title, snippet: hit.snippet });
  }
  while (snippetCache.size > 300) {
    const first = snippetCache.keys().next().value;
    if (first === undefined) break;
    snippetCache.delete(first);
  }
};

export async function webSearch(query: string, limit = 5): Promise<{ ok: boolean; hits: SearchHit[]; error?: string }> {
  const q = query.trim();
  if (q === "") return { ok: false, hits: [], error: "没有搜索词。" };
  const encoded = encodeURIComponent(q);
  const sources = [
    { url: `https://www.bing.com/search?q=${encoded}&setlang=zh-Hans`, parse: parseBing },
    { url: `https://html.duckduckgo.com/html/?q=${encoded}`, parse: parseDuckDuckGo },
    { url: `https://lite.duckduckgo.com/lite/?q=${encoded}`, parse: parseDuckDuckGoLite },
  ];
  let lastError = "";
  for (const source of sources) {
    try {
      const response = await get(source.url);
      if (!response.ok) {
        lastError = "搜索服务返回 " + response.status;
        continue;
      }
      const html = response.body;
      const hits = source.parse(html, limit);
      if (hits.length > 0) {
        rememberSnippets(hits);
        return { ok: true, hits };
      }
      lastError = "没有解析到结果";
    } catch (error) {
      lastError = String(error).slice(0, 120);
    }
  }
  return { ok: false, hits: [], error: lastError };
}

/** 被墙/反爬时，用阅读器代理取正文（走本机代理才能到 r.jina.ai）。 */
async function readViaReader(target: string): Promise<string | null> {
  if (!(await ensureProxy())) return null;
  const reader = await get("https://r.jina.ai/" + target);
  if (!reader.ok) return null;
  const text = reader.body.trim();
  return text.length > 200 ? text.slice(0, 3000) : null;
}

export async function webFetch(url: string): Promise<{ ok: boolean; title: string; text: string; error?: string }> {
  const target = url.trim();
  if (!/^https?:\/\//i.test(target)) return { ok: false, title: "", text: "", error: "不是 http(s) 地址。" };
  const fallback = snippetCache.get(target);
  try {
    const response = await get(target);
    if (!response.ok) {
      const status = response.status;
      const reader = await readViaReader(target);
      if (reader !== null) {
        return { ok: true, title: "", text: "（原页被挡，以下来自阅读器代理）\n" + reader };
      }
      const error =
        status === 403 || status === 401
          ? "站点拒绝抓取（" + status + "，反爬）；可以改用 web_search 看摘要"
          : status === 429
            ? "被限流了（429）"
            : "页面返回 " + status;
      if (fallback !== undefined) {
        return {
          ok: true,
          title: fallback.title,
          text: "（原页打不开，以下只有搜索摘要）\n" + fallback.snippet,
        };
      }
      return { ok: false, title: "", text: "", error };
    }
    const type = response.contentType;
    if (!type.includes("html") && !type.includes("text")) {
      return { ok: false, title: "", text: "", error: "不是网页（" + type.slice(0, 40) + "）" };
    }
    const html = response.body.slice(0, 400_000);
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const title = titleMatch === null ? "" : stripTags(titleMatch[1] ?? "");
    const text = stripTags(html).slice(0, 3000);
    if (text.length < 200) {
      const reader = await readViaReader(target);
      if (reader !== null) {
        return { ok: true, title, text: "（原页是空壳，以下来自阅读器代理）\n" + reader };
      }
      if (fallback !== undefined) {
        return {
          ok: true,
          title: fallback.title,
          text: "（原页是空壳，以下只有搜索摘要）\n" + fallback.snippet,
        };
      }
      return { ok: false, title, text: "", error: "页面是脚本渲染的空壳，抓不到正文；可以用搜索结果里的摘要" };
    }
    return { ok: true, title, text };
  } catch (error) {
    return { ok: false, title: "", text: "", error: String(error).slice(0, 120) };
  }
}
