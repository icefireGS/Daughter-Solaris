/**
 * 聊天发送前的“重新说一遍”层。
 *
 * 这里只做纯函数 + 一次 OpenAI-compatible 请求：
 * - 不碰主模型、工具、记忆
 * - 只给 style + 原稿 + 收件人标签
 * - 事实检查不通过就返回原稿
 */

export interface RewriteConfig {
  enabled: boolean;
  /** openai = /v1/chat/completions；gemini = /v1beta/models/<model>:generateContent */
  protocol: "openai" | "gemini";
  baseURL: string;
  model: string;
  apiKeyEnv: string;
  /** 主 key 失败时尝试的备用 key；空字符串表示不启用 fallback。 */
  fallbackApiKeyEnv: string;
  /** 备用模型；空字符串表示沿用 model。 */
  fallbackModel: string;
  timeoutMs: number;
  temperature: number;
  maxTokens: number;
  minChars: number;
  /** Gemini 原生接口的思考预算；0 = 尽量关闭，避免 5 秒超时。 */
  thinkingBudget: number;
}

export const DEFAULT_REWRITE_CONFIG: RewriteConfig = {
  enabled: false,
  // Gemini 的 OpenAI-compatible 入口；也可以换成中转站地址
  protocol: "openai",
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
  model: "gemini-3.8-flash",
  apiKeyEnv: "GEMINI_API_KEY",
  fallbackApiKeyEnv: "",
  fallbackModel: "",
  timeoutMs: 5_000,
  temperature: 0.8,
  maxTokens: 300,
  minChars: 0,
  thinkingBudget: 0,
};

export interface RewriteOutcome {
  /** 实际要发出去的文本 */
  final: string;
  /** 是否真的改写过 */
  rewritten: boolean;
  /** 是否尝试过重写（false = 配置关闭/太短/代码） */
  attempted: boolean;
  /** 失败/跳过原因，用于日志和 tool result */
  reason?: string;
  /** 这次是不是备用 key 救回来的 */
  usedFallback?: boolean;
  /** 主 key 失败的原因 */
  primaryReason?: string;
}

export interface RewriteOptions {
  text: string;
  style: string;
  channel: "qq" | "wechat";
  to?: string;
  apiKey: string;
  /** 主 key 失败时用；没配就不重试 */
  fallbackApiKey?: string;
  config: RewriteConfig;
}

export function normalizeRewriteConfig(raw: unknown): RewriteConfig {
  const base = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const number = (value: unknown, fallback: number, min: number, max: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
  };
  return {
    enabled: base.enabled === true,
    protocol: base.protocol === "gemini" ? "gemini" : "openai",
    baseURL:
      typeof base.baseURL === "string" && base.baseURL.trim() !== ""
        ? base.baseURL.trim().replace(/\/+$/, "")
        : DEFAULT_REWRITE_CONFIG.baseURL,
    model:
      typeof base.model === "string" && base.model.trim() !== ""
        ? base.model.trim()
        : DEFAULT_REWRITE_CONFIG.model,
    apiKeyEnv:
      typeof base.apiKeyEnv === "string" && base.apiKeyEnv.trim() !== ""
        ? base.apiKeyEnv.trim()
        : DEFAULT_REWRITE_CONFIG.apiKeyEnv,
    fallbackApiKeyEnv:
      typeof base.fallbackApiKeyEnv === "string" ? base.fallbackApiKeyEnv.trim() : "",
    fallbackModel:
      typeof base.fallbackModel === "string" ? base.fallbackModel.trim() : "",
    timeoutMs: number(base.timeoutMs, DEFAULT_REWRITE_CONFIG.timeoutMs, 500, 20_000),
    temperature: number(base.temperature, DEFAULT_REWRITE_CONFIG.temperature, 0, 1.5),
    maxTokens: number(base.maxTokens, DEFAULT_REWRITE_CONFIG.maxTokens, 32, 1_000),
    minChars: number(base.minChars, DEFAULT_REWRITE_CONFIG.minChars, 0, 100),
    thinkingBudget: number(
      base.thinkingBudget,
      DEFAULT_REWRITE_CONFIG.thinkingBudget,
      0,
      2_048,
    ),
  };
}

/** 提取必须原样保留的事实：链接、数字、@、代码片段。 */
function extractFacts(text: string): {
  urls: string[];
  numbers: string[];
  mentions: string[];
  code: string[];
} {
  const urls = [...text.matchAll(/https?:\/\/[^\s，。；、）)\]】]+/g)].map((match) => match[0]);
  const numbers = [...text.matchAll(/\d+(?:[.:：/—-]\d+)*/g)].map((match) => match[0]);
  const mentions = [...text.matchAll(/@[^\s，。；、）)\]】]+/g)].map((match) => match[0]);
  const code = [
    ...text.matchAll(/```[\s\S]*?```/g),
    ...text.matchAll(/`[^`\n]+`/g),
  ].map((match) => match[0]);
  return { urls, numbers, mentions, code };
}

/** 确定性事实检查：不通过就回退原稿。 */
export function checkRewriteFacts(original: string, rewritten: string): { ok: boolean; reason?: string } {
  const next = rewritten.trim();
  if (next === "") return { ok: false, reason: "empty" };
  if (next.length > Math.max(240, Math.round(original.length * 1.6) + 20)) {
    return { ok: false, reason: "too-long" };
  }

  const before = extractFacts(original);
  for (const fact of [...before.urls, ...before.numbers, ...before.mentions, ...before.code]) {
    if (!next.includes(fact)) return { ok: false, reason: "missing-fact:" + fact.slice(0, 40) };
  }

  // 不允许凭空加链接
  const afterUrls = extractFacts(next).urls;
  for (const url of afterUrls) {
    if (!before.urls.includes(url)) return { ok: false, reason: "new-url" };
  }
  return { ok: true };
}

function buildMessages(options: RewriteOptions): Array<{ role: "system" | "user"; content: string }> {
  const style = options.style.trim() === "" ? "（没有 style，按自然短句说。）" : options.style.trim();
  const receiver = options.to === undefined || options.to === "" ? "最近找她说话的人" : options.to;
  return [
    {
      role: "system",
      content: [
        "你负责把索拉里斯马上要发出去的一句话改成她的口吻。",
        "你只改语气、断句、用词，不负责回答，也不负责补内容。",
        "",
        "【她说话的样子】",
        style,
        "",
        "【硬约束】",
        "1. 保留全部事实：数字、时间、链接、@、代码、条件、承诺、拒绝。",
        "2. 不新增原稿没有的事实、数字、链接。",
        "3. 句子短，像即时聊天，不总结、不分点、不先总后分。",
        "4. 不解释自己为什么这么说。",
        "5. 只输出要发出去的话，不要加引号、不要加“润色后：”之类说明。",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "渠道：" + (options.channel === "qq" ? "QQ" : "微信"),
        "收件人：" + receiver,
        "她原本想表达的内容：",
        options.text,
      ].join("\n"),
    },
  ];
}

/** 调一次重写模型；失败/超时都返回原稿，不抛给工具层。 */
async function requestRewrite(
  options: RewriteOptions,
  apiKey: string,
  model: string,
): Promise<RewriteOutcome> {
  const original = options.text;
  if (!options.config.enabled) {
    return { final: original, rewritten: false, attempted: false, reason: "disabled" };
  }
  if (original.trim().length < options.config.minChars) {
    return { final: original, rewritten: false, attempted: false, reason: "too-short" };
  }
  // 代码块不交给语气模型，避免改坏语法
  if (/```[\s\S]*?```/.test(original)) {
    return { final: original, rewritten: false, attempted: false, reason: "code" };
  }
  if (options.style.trim() === "") {
    return { final: original, rewritten: false, attempted: false, reason: "no-style" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.config.timeoutMs);
  try {
    const base = options.config.baseURL.replace(/\/+$/, "");
    const messages = buildMessages(options);
    let endpoint: string;
    let headers: Record<string, string>;
    let requestBody: unknown;
    if (options.config.protocol === "gemini") {
      const root = base.replace(/\/v1(?:beta)?$/, "").replace(/\/chat\/completions$/, "");
      endpoint = root + "/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
      headers = {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      };
      const systemText = messages.find((message) => message.role === "system")?.content ?? "";
      const userText = messages.find((message) => message.role === "user")?.content ?? "";
      requestBody = {
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [{ role: "user", parts: [{ text: userText }] }],
        generationConfig: {
          temperature: options.config.temperature,
          maxOutputTokens: options.config.maxTokens,
          thinkingConfig: { thinkingBudget: options.config.thinkingBudget },
        },
      };
    } else {
      endpoint = base.endsWith("/chat/completions") ? base : base + "/chat/completions";
      headers = {
        "content-type": "application/json",
        authorization: "Bearer " + apiKey,
      };
      requestBody = {
        model,
        messages,
        temperature: options.config.temperature,
        max_tokens: options.config.maxTokens,
      };
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        final: original,
        rewritten: false,
        attempted: true,
        reason: "http-" + response.status,
      };
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      candidates?: Array<{ content?: { parts?: Array<{ text?: unknown; thought?: unknown }> } }>;
    };
    let content: unknown;
    if (options.config.protocol === "gemini") {
      const parts = payload.candidates?.[0]?.content?.parts ?? [];
      content = parts
        .filter((part) => part.thought !== true && typeof part.text === "string")
        .map((part) => String(part.text))
        .join("");
    } else {
      content = payload.choices?.[0]?.message?.content;
    }
    if (typeof content !== "string" || content.trim() === "") {
      return { final: original, rewritten: false, attempted: true, reason: "empty-response" };
    }
    const final = content
      .trim()
      .replace(/^```(?:text)?\s*/i, "")
      .replace(/\s*```$/, "")
      .replace(/^["“「]/, "")
      .replace(/["”」]$/, "")
      .trim();
    const checked = checkRewriteFacts(original, final);
    if (!checked.ok) {
      return { final: original, rewritten: false, attempted: true, reason: checked.reason ?? "fact-check" };
    }
    return {
      final,
      rewritten: final !== original.trim(),
      attempted: true,
      ...(final === original.trim() ? { reason: "unchanged" } : {}),
    };
  } catch (error) {
    const reason = error instanceof Error && error.name === "AbortError" ? "timeout" : "request-failed";
    return { final: original, rewritten: false, attempted: true, reason };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 主 key 失败时才用备用 key。
 * 不在 unchanged / 配置关闭 / 太短 / 代码 这些情况重试。
 */
export async function rewriteChatText(options: RewriteOptions): Promise<RewriteOutcome> {
  const primary = await requestRewrite(options, options.apiKey, options.config.model);
  if (primary.rewritten || !primary.attempted || primary.reason === "unchanged") return primary;
  if (options.fallbackApiKey === undefined || options.fallbackApiKey === "") return primary;

  const fallback = await requestRewrite(
    options,
    options.fallbackApiKey,
    options.config.fallbackModel === "" ? options.config.model : options.config.fallbackModel,
  );
  if (fallback.rewritten) {
    return { ...fallback, usedFallback: true, primaryReason: primary.reason };
  }
  return {
    ...fallback,
    usedFallback: true,
    primaryReason: primary.reason,
    reason: "fallback:" + (fallback.reason ?? "failed"),
  };
}
