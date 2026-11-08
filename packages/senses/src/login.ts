/**
 * 给她一个 B站 账号。
 *
 * 不登录的话，她看到的永远是"大众首页"——B站 不知道她是谁，
 * 也就不会按她刷过的东西推。要养成自己的口味，得有个属于她的号。
 *
 * 流程：生成二维码 → 手机 B站 扫 → 轮询到登录成功 → 把 cookie 存本地。
 * cookie **只落在她的家目录**，不进仓库、不上传。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface BiliCookie {
  /** 直接拼进 Cookie 头的那些 k=v。 */
  cookie: string;
  /** 登录时间（ISO）。 */
  at: string;
  /** 登录后的昵称（有就存，方便确认是不是那个号）。 */
  name?: string;
}

export interface QrSession {
  key: string;
  url: string;
}

interface ApiBody {
  code?: number;
  message?: string;
  data?: Record<string, unknown>;
}

const HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  referer: "https://www.bilibili.com/",
};

/** 生成一张登录二维码。 */
export async function generateQrLogin(): Promise<QrSession | null> {
  try {
    const response = await fetch(
      "https://passport.bilibili.com/x/passport-login/web/qrcode/generate",
      { headers: HEADERS },
    );
    const body = (await response.json()) as ApiBody;
    const url = body.data?.["url"];
    const key = body.data?.["qrcode_key"];
    if (typeof url !== "string" || typeof key !== "string") return null;
    return { key, url };
  } catch {
    return null;
  }
}

export interface QrPoll {
  /** 86101=还没扫 86090=扫了没确认 0=成功 86038=过期 */
  code: number;
  message: string;
  cookie?: string;
}

/** 问一次"扫了没"。 */
export async function pollQrLogin(key: string): Promise<QrPoll> {
  try {
    const response = await fetch(
      `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}`,
      { headers: HEADERS },
    );

    const body = (await response.json()) as ApiBody;
    const code = Number(body.data?.["code"] ?? body.code ?? -1);
    const message = String(body.data?.["message"] ?? body.message ?? "");

    // 成功时 cookie 在 Set-Cookie 里
    const raw = response.headers.getSetCookie?.() ?? [];
    const pairs = raw
      .map((line) => line.split(";")[0] ?? "")
      .map((pair) => pair.trim())
      .filter((pair) => pair !== "" && pair.includes("="));

    return {
      code,
      message,
      ...(pairs.length === 0 ? {} : { cookie: pairs.join("; ") }),
    };
  } catch {
    return { code: -1, message: "网络不通" };
  }
}

export function saveCookie(path: string, cookie: BiliCookie): void {
  writeFileSync(path, `${JSON.stringify(cookie, null, 2)}\n`, "utf8");
}

export function loadCookie(path: string): BiliCookie | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as BiliCookie;
    return typeof parsed.cookie === "string" && parsed.cookie !== "" ? parsed : null;
  } catch {
    return null;
  }
}
