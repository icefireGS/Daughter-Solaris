import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const pkg = (name: string) =>
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@daughter/contracts": pkg("contracts"),
      "@daughter/state": pkg("state"),
      "@daughter/llm": pkg("llm"),
      "@daughter/home": pkg("home"),
      "@daughter/adapter": pkg("adapter"),
      "@daughter/core": pkg("core"),
      "@daughter/standalone": pkg("standalone"),
      "@daughter/runtime": pkg("runtime"),
      "@daughter/acp": pkg("acp"),
      "@daughter/senses": pkg("senses"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    environment: "node",
    // 测试里不许联网：任何真 HTTP 调用都应该在 CI 里直接失败
    globalSetup: [],
  },
});
