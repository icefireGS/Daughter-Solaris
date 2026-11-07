import { describe, expect, it } from "vitest";
import { StandaloneConfigError, loadConfig } from "@daughter/standalone";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function homeWith(json: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "solaris-standalone-"));
  writeFileSync(join(dir, "standalone.json"), JSON.stringify(json));
  return dir;
}

describe("独立运行的配置", () => {
  it("没有 standalone.json 就直说缺什么", () => {
    const dir = mkdtempSync(join(tmpdir(), "solaris-empty-"));
    expect(() => loadConfig(dir)).toThrow(StandaloneConfigError);
  });

  it("没有 key 也直说", () => {
    const dir = homeWith({ llm: { model: "deepseek-chat" } });
    expect(() => loadConfig(dir)).toThrow(/apiKey/);
  });

  it("给了 key 就能起来，默认值是 DeepSeek", () => {
    const dir = homeWith({ llm: { apiKey: "sk-test" } });
    const config = loadConfig(dir);
    expect(config.llm.baseUrl).toBe("https://api.deepseek.com");
    expect(config.llm.model).toBe("deepseek-flash");
    expect(config.llm.reasoningEffort).toBe("max");
    expect(config.qq.url).toBe("ws://127.0.0.1:3001");
  });

  it("环境变量优先于文件", () => {
    const dir = homeWith({ llm: { apiKey: "sk-file" } });
    process.env.SOLARIS_LLM_KEY = "sk-env";
    try {
      expect(loadConfig(dir).llm.apiKey).toBe("sk-env");
    } finally {
      delete process.env.SOLARIS_LLM_KEY;
    }
  });
});
