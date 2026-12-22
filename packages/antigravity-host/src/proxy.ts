import { execFileSync } from "node:child_process";

export interface ResolvedProxy {
  url: string | null;
  source: "config" | "env" | "windows-system" | "fallback" | "none";
  noProxy: string;
  env: Record<string, string>;
}

const DEFAULT_NO_PROXY = "localhost,127.0.0.1,::1";

function normalizeProxyUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  // Windows ProxyServer 可能是 "http=127.0.0.1:7890;https=127.0.0.1:7890" 形式
  if (trimmed.includes("=")) {
    const parts = trimmed.split(";").map((p) => p.trim());
    const httpsEntry = parts.find((p) => p.toLowerCase().startsWith("https="));
    const httpEntry = parts.find((p) => p.toLowerCase().startsWith("http="));
    const chosen = (httpsEntry ?? httpEntry ?? parts[0] ?? "").split("=").slice(1).join("=").trim();
    if (chosen === "") return null;
    return /^[a-z]+:\/\//i.test(chosen) ? chosen : `http://${chosen}`;
  }
  return /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/**
 * 读取 Windows 注册表里的系统代理设置（HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings）。
 * 仅在 ProxyEnable == 1 且 ProxyServer 非空时返回代理地址。
 */
export function readWindowsSystemProxy(): string | null {
  if (process.platform !== "win32") return null;
  try {
    const out = execFileSync(
      "reg.exe",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
      { encoding: "utf8", timeout: 2000, windowsHide: true },
    );
    const enabledMatch = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i.exec(out);
    if (!enabledMatch || Number.parseInt(enabledMatch[1] ?? "0", 16) !== 1) {
      return null;
    }
    const serverMatch = /ProxyServer\s+REG_SZ\s+(.+)/i.exec(out);
    if (!serverMatch || !serverMatch[1]) return null;
    return normalizeProxyUrl(serverMatch[1]);
  } catch {
    return null;
  }
}

/**
 * 解析 agy CLI 与外网请求应使用的代理，优先级：
 *   1. 显式传入的 configProxy
 *   2. 环境变量 HTTPS_PROXY / HTTP_PROXY
 *   3. Windows 系统代理（注册表 ProxyEnable=1）
 *   4. 可选 fallbackProxy（默认 null；传 "http://127.0.0.1:7890" 可兜底）
 */
export function resolveProxy(options: {
  configProxy?: string;
  fallbackProxy?: string | null;
  noProxy?: string;
} = {}): ResolvedProxy {
  const noProxy = options.noProxy ?? process.env["NO_PROXY"] ?? DEFAULT_NO_PROXY;
  let url: string | null = null;
  let source: ResolvedProxy["source"] = "none";

  if (options.configProxy && options.configProxy.trim() !== "") {
    url = normalizeProxyUrl(options.configProxy);
    if (url !== null) source = "config";
  }

  if (url === null) {
    const fromEnv = process.env["HTTPS_PROXY"] ?? process.env["https_proxy"] ?? process.env["HTTP_PROXY"] ?? process.env["http_proxy"];
    if (fromEnv && fromEnv.trim() !== "") {
      url = normalizeProxyUrl(fromEnv);
      if (url !== null) source = "env";
    }
  }

  if (url === null) {
    const fromWin = readWindowsSystemProxy();
    if (fromWin !== null) {
      url = fromWin;
      source = "windows-system";
    }
  }

  if (url === null && options.fallbackProxy) {
    url = normalizeProxyUrl(options.fallbackProxy);
    if (url !== null) source = "fallback";
  }

  const env: Record<string, string> = {
    NO_PROXY: noProxy,
    no_proxy: noProxy,
    NODE_USE_ENV_PROXY: "1",
  };
  if (url !== null) {
    env["HTTP_PROXY"] = url;
    env["HTTPS_PROXY"] = url;
    env["http_proxy"] = url;
    env["https_proxy"] = url;
    env["ALL_PROXY"] = url;
  }

  return { url, source, noProxy, env };
}
