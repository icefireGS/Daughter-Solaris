/**
 * 给她用的网页工具：搜索 + 取页面正文。
 *
 * 不依赖额外 key；Node 不读 WinINET，所以直连失败时自动读取系统代理重试。
 * 失败就明确返回失败，不编结果。
 */

import { execFile } from "node:child_process";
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
  error?: string;
}

const execFileAsync = promisify(execFile);
let proxyCheckedAt = 0;
let wininetProxy: string | null = null;

/** 读 Windows WinINET 系统代理；Node fetch 不会自动用它。 */
async function systemProxyUrl(): Promise<string | null> {
  if (Date.now() - proxyCheckedAt < 60_000) return wininetProxy;
  proxyCheckedAt = Date.now();
  wininetProxy = null;
  if (process.platform !== "win32") return null;
  try {
    const { stdout } = await execFileAsync(
      "reg.exe",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
      { timeout: 3_000, windowsHide: true, maxBuffer: 256 * 1024 },
    );
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(stdout);
    if (!enabled) return null;
    const matched = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout);
    if (matched === null) return null;
    const raw = (matched[1] ?? "").trim();
    if (raw === "") return null;
    let server = raw;
    if (raw.includes("=")) {
      const parts = new Map<string, string>();
      for (const item of raw.split(";")) {
        const index = item.indexOf("=");
        if (index <= 0) continue;
        parts.set(item.slice(0, index).trim().toLowerCase(), item.slice(index + 1).trim());
      }
      server = parts.get("https") ?? parts.get("http") ?? "";
    }
    if (server === "") return null;
    wininetProxy = /^https?:\/\//i.test(server) ? server : "http://" + server;
  } catch {
    wininetProxy = null;
  }
  return wininetProxy;
}

/** 通过 WinINET 代理抓取；没有代理时返回失败。 */
async function proxyGet(url: string, proxy: string): Promise<HttpResult> {
  const marker = "\n__SOLARIS_STATUS__";
  try {
    const { stdout } = await execFileAsync(
      "curl.exe",
      [
        "-sS",
        "--max-time",
        "25",
        "-L",
        "-A",
        UA,
        "-H",
        "accept-language: zh-CN,zh;q=0.9,en;q=0.8",
        "-x",
        proxy,
        "-w",
        marker + "%{http_code}\n",
        url,
      ],
      { maxBuffer: 6 * 1024 * 1024, timeout: 30_000, windowsHide: true },
    );
    const at = stdout.lastIndexOf(marker);
    if (at < 0) return { ok: false, status: 0, body: "", contentType: "", error: "代理请求失败" };
    const status = Number(stdout.slice(at + marker.length).trim());
    const body = stdout.slice(0, at);
    return {
      ok: status >= 200 && status < 400,
      status,
      body,
      contentType: body.includes("<html") || body.includes("<!DOCTYPE") ? "text/html" : "text/plain",
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: "",
      contentType: "",
      error: String(error).slice(0, 120),
    };
  }
}

async function get(url: string): Promise<HttpResult> {
  let direct: HttpResult;
  try {
    const response = await fetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(8_000),
    });
    let body = "";
    try {
      body = await response.text();
    } catch {
      body = "";
    }
    direct = {
      ok: response.ok,
      status: response.status,
      body,
      contentType: response.headers.get("content-type") ?? "",
    };
    if (direct.ok && direct.body.length >= 200) return direct;
  } catch (error) {
    direct = {
      ok: false,
      status: 0,
      body: "",
      contentType: "",
      error: String(error).slice(0, 120),
    };
  }

  const proxy = await systemProxyUrl();
  if (proxy !== null) {
    const proxied = await proxyGet(url, proxy);
    if (proxied.ok && proxied.body.length >= 200) return proxied;
    if (proxied.error === undefined && proxied.status > 0) return proxied;
  }
  return direct;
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

export async function webFetch(url: string): Promise<{ ok: boolean; title: string; text: string; error?: string }> {
  const target = url.trim();
  if (!/^https?:\/\//i.test(target)) return { ok: false, title: "", text: "", error: "不是 http(s) 地址。" };
  const fallback = snippetCache.get(target);
  try {
    const response = await get(target);
    if (!response.ok) {
      const status = response.status;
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
