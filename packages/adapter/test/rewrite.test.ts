import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkRewriteFacts,
  DEFAULT_REWRITE_CONFIG,
  normalizeRewriteConfig,
  rewriteChatText,
} from "../src/rewrite.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("重写层配置", () => {
  it("默认关闭，字段可覆盖", () => {
    expect(DEFAULT_REWRITE_CONFIG.enabled).toBe(false);
    const config = normalizeRewriteConfig({
      enabled: true,
      baseURL: "https://example.test/v1/",
      model: "test-model",
      protocol: "gemini",
      fallbackApiKeyEnv: "FALLBACK_KEY",
      thinkingBudget: 0,
      timeoutMs: 999,
    });
    expect(config.enabled).toBe(true);
    expect(config.protocol).toBe("gemini");
    expect(config.baseURL).toBe("https://example.test/v1");
    expect(config.model).toBe("test-model");
    expect(config.fallbackApiKeyEnv).toBe("FALLBACK_KEY");
    expect(config.thinkingBudget).toBe(0);
    expect(config.timeoutMs).toBe(999);
  });
});

describe("重写事实检查", () => {
  it("保留数字和链接", () => {
    const original = "今天 18:30 出发，链接 https://example.com/a";
    expect(checkRewriteFacts(original, "今天 18:30 走。https://example.com/a")).toEqual({ ok: true });
    expect(checkRewriteFacts("今天 18:30 出发", "十八点半走").reason).toBe("missing-fact:18:30");
    expect(checkRewriteFacts(original, "今天 18:30 走").reason).toBe(
      "missing-fact:https://example.com/a",
    );
  });

  it("拒绝丢失数字和凭空加链接", () => {
    expect(checkRewriteFacts("买了 3 个", "买了几个").ok).toBe(false);
    expect(
      checkRewriteFacts("没有链接", "看这个 https://evil.example/x").ok,
    ).toBe(false);
  });

  it("拒绝过长输出", () => {
    expect(checkRewriteFacts("嗯", "嗯".repeat(300)).reason).toBe("too-long");
  });
});

describe("重写请求", () => {
  it("命中时返回润色版", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "「今天 18:30 走。https://example.com/a」" } }],
        }),
      })),
    );
    const original = "今天我们 18:30 出发，链接 https://example.com/a";
    const result = await rewriteChatText({
      text: original,
      style: "句子短。",
      channel: "qq",
      apiKey: "test",
      config: { ...DEFAULT_REWRITE_CONFIG, enabled: true },
    });
    expect(result.attempted).toBe(true);
    expect(result.rewritten).toBe(true);
    expect(result.final).toContain("18:30");
    expect(result.final.startsWith("「")).toBe(false);
  });

  it("没开时原样返回", async () => {
    const result = await rewriteChatText({
      text: "嗯",
      style: "句子短。",
      channel: "qq",
      apiKey: "test",
      config: DEFAULT_REWRITE_CONFIG,
    });
    expect(result).toMatchObject({ final: "嗯", rewritten: false, attempted: false });
  });

  it("Gemini 原生接口发 x-goog-api-key，并关闭 thinking", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: "18:30 见。" }] } }],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await rewriteChatText({
      text: "今天 18:30 见。",
      style: "句子短。",
      channel: "qq",
      apiKey: "test",
      config: {
        ...DEFAULT_REWRITE_CONFIG,
        enabled: true,
        protocol: "gemini",
        baseURL: "https://apinebula.ai/v1",
        model: "gemini-3.8-flash",
      },
    });
    expect(result.rewritten).toBe(true);
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toBe(
      "https://apinebula.ai/v1beta/models/gemini-3.8-flash:generateContent",
    );
    const init = fetchMock.mock.calls[0]?.[1] as {
      headers?: Record<string, string>;
      body?: string;
    };
    expect(init.headers?.["x-goog-api-key"]).toBe("test");
    const body = JSON.parse(init.body ?? "{}") as {
      generationConfig?: { thinkingConfig?: { thinkingBudget?: number } };
    };
    expect(body.generationConfig?.thinkingConfig?.thinkingBudget).toBe(0);
  });

  it("HTTP 失败时回退原稿", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500 })),
    );
    const result = await rewriteChatText({
      text: "今天 18:30 见。",
      style: "句子短。",
      channel: "qq",
      apiKey: "test",
      config: { ...DEFAULT_REWRITE_CONFIG, enabled: true },
    });
    expect(result.final).toBe("今天 18:30 见。");
    expect(result.reason).toBe("http-500");
  });

  it("主 key 失败后自动用备用 key", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "18:30 见。" } }],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    const result = await rewriteChatText({
      text: "今天 18:30 见。",
      style: "句子短。",
      channel: "qq",
      apiKey: "primary",
      fallbackApiKey: "fallback",
      config: {
        ...DEFAULT_REWRITE_CONFIG,
        enabled: true,
        fallbackModel: "fallback-model",
      },
    });
    expect(result.attempted).toBe(true);
    expect(result.rewritten).toBe(true);
    expect(result.usedFallback).toBe(true);
    expect(result.primaryReason).toBe("http-401");
    expect(result.final).toBe("18:30 见。");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(fetchMock.mock.calls[1]?.[1])).toContain("fallback-model");
  });
});
