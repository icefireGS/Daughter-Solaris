import { createHttpLlm } from "@daughter/llm";
import { startRuntime, type RuntimeConfig, type RuntimeHandle } from "@daughter/runtime";
import { windowsProbe } from "@daughter/home";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

/**
 * 不开 DSH 也能跑。
 *
 * 真正的循环在 `@daughter/runtime`——**宿主无关**。
 * 这里只是给它两样东西：一个 HTTP 模型端口、一个观察探针。
 */

export interface StandaloneConfig {
  homeDir: string;
  llm: {
    baseUrl: string;
    apiKey: string;
    model: string;
    /** 思考挡位：none | low | high | max（默认 max——她要真想事情）。 */
    reasoningEffort?: "none" | "low" | "high" | "max";
  };
  qq: { url: string; token?: string; selfId?: string; groups?: string[] };
  tickMinutes: number;
  idleSleepHours: number;
  timezone: string;
  observe?: { enabled: boolean; apps: string[]; titles?: boolean };
  web?: { enabled?: boolean; port?: number };
  /** 借来的手。默认关。 */
  tools?: { enabled?: boolean; cwd?: string };
  /** 向量检索用的 embedding（硅基流动）。没有就退回纯字面。 */
  embedding?: { apiKey: string; baseUrl: string; model: string };
  /** 云端向量索引（Qdrant）。配了就优先问它。 */
  qdrant?: { url: string; apiKey: string; collection: string };
}

interface RawConfig {
  llm?: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    reasoningEffort?: "none" | "low" | "high" | "max";
  };
  qq?: { url?: string; token?: string; selfId?: string; groups?: string[] };
  tickMinutes?: number;
  idleSleepHours?: number;
  timezone?: string;
  observe?: { enabled?: boolean; apps?: string[]; titles?: boolean };
  web?: { enabled?: boolean; port?: number };
  tools?: { enabled?: boolean; cwd?: string };
  embedding?: { apiKey?: string; baseUrl?: string; model?: string };
  qdrant?: { url?: string; apiKey?: string; collection?: string };
}

export class StandaloneConfigError extends Error {
  override readonly name = "StandaloneConfigError";
}

/** 读 `~/daughter/standalone.json`。没有就直说缺什么。 */
export function loadConfig(homeDir: string): StandaloneConfig {
  const path = `${homeDir}/standalone.json`;
  if (!existsSync(path)) {
    throw new StandaloneConfigError(
      "缺 ~/daughter/standalone.json。独立运行要用你自己的模型凭据——DSH 的 token 不能复用（实测 401）。",
    );
  }

  // Windows 的记事本/PowerShell 会写 BOM，JSON.parse 会直接炸
  const raw = readFileSync(path, "utf8").replace(/^﻿/, "");
  const parsed = JSON.parse(raw) as RawConfig;
  const apiKey = process.env.SOLARIS_LLM_KEY ?? parsed.llm?.apiKey ?? "";
  if (apiKey === "") {
    throw new StandaloneConfigError(
      "standalone.json 里没写 apiKey，也没有环境变量 SOLARIS_LLM_KEY。",
    );
  }

  return {
    homeDir,
    llm: {
      baseUrl: parsed.llm?.baseUrl ?? "https://api.deepseek.com",
      apiKey,
      model: parsed.llm?.model ?? "deepseek-flash",
      reasoningEffort: parsed.llm?.reasoningEffort ?? "max",
    },
    qq: {
      url: parsed.qq?.url ?? "ws://127.0.0.1:3001",
      ...(parsed.qq?.token === undefined ? {} : { token: parsed.qq.token }),
      ...(parsed.qq?.selfId === undefined ? {} : { selfId: parsed.qq.selfId }),
      ...(parsed.qq?.groups === undefined ? {} : { groups: parsed.qq.groups }),
    },
    tickMinutes: parsed.tickMinutes ?? 20,
    idleSleepHours: parsed.idleSleepHours ?? 3,
    timezone: parsed.timezone ?? "Asia/Shanghai",
    observe: {
      enabled: parsed.observe?.enabled ?? true,
      apps: parsed.observe?.apps ?? [],
      ...(parsed.observe?.titles === true ? { titles: true } : {}),
    },
    ...(parsed.web === undefined ? {} : { web: parsed.web }),
    ...(parsed.tools === undefined ? {} : { tools: parsed.tools }),
    ...(parsed.embedding?.apiKey === undefined || parsed.embedding.apiKey === ""
      ? {}
      : {
          embedding: {
            apiKey: parsed.embedding.apiKey,
            baseUrl: parsed.embedding.baseUrl ?? "https://api.siliconflow.cn/v1",
            model: parsed.embedding.model ?? "BAAI/bge-m3",
          },
        }),
    ...(parsed.qdrant?.url === undefined || parsed.qdrant.url === ""
      ? {}
      : {
          qdrant: {
            url: parsed.qdrant.url,
            apiKey: parsed.qdrant.apiKey ?? "",
            collection: parsed.qdrant.collection ?? "solaris_memory",
          },
        }),
  };
}

export type ServeHandle = RuntimeHandle;

/** 跑起来。循环本身在 runtime 包里。 */
export async function serve(config: StandaloneConfig): Promise<ServeHandle> {
  const runtimeConfig: RuntimeConfig = {
    homeDir: config.homeDir,
    llm: createHttpLlm({
      baseUrl: config.llm.baseUrl,
      apiKey: config.llm.apiKey,
      model: config.llm.model,
      ...(config.llm.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: config.llm.reasoningEffort }),
    }),
    qq: config.qq,
    tickMinutes: config.tickMinutes,
    idleSleepHours: config.idleSleepHours,
    timezone: config.timezone,
    ...(config.observe === undefined ? {} : { observe: config.observe }),
    ...(config.web === undefined ? {} : { web: config.web }),
    ...(config.embedding === undefined ? {} : { embedding: config.embedding }),
    ...(config.qdrant === undefined ? {} : { qdrant: config.qdrant }),
    ...(config.tools?.enabled === true
      ? {
          tools: {
            enabled: true,
            apiKey: config.llm.apiKey,
            cwd: config.tools.cwd ?? config.homeDir,
          },
        }
      : {}),
  };

  return startRuntime(runtimeConfig, {
    probe: windowsProbe,
    onLog: (file, payload) => {
      try {
        appendFileSync(`${config.homeDir}/log/${file}`, `${JSON.stringify(payload)}\n`);
      } catch {
        // 日志写不进去不该让她停
      }
    },
  });
}
