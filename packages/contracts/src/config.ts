/**
 * 部署配置 `solaris.toml`。定义见 schemas/config.schema.json。
 *
 * **找不到的东西就是找不到**：没有 personality、没有 patience、没有 trust_score。
 * 她的人格在 `~/daughter/` 里，由时间和经历改写，不由配置文件决定（A6）。
 */

export const CONFIG_SCHEMA_VERSION = 1;

export type TrustLevel = "father" | "acquaintance" | "stranger";

export interface HomeConfig {
  /**
   * 家就是 `solaris.toml` 所在的目录。
   * **这里不记录家在哪里**——绝对路径一写进来，家就搬不动了。
   */
  timezone: string;
}

export interface LifeConfig {
  tick_minutes: number;
  idle_sleep_hours: number;
  narrative_day: boolean;
  max_gap_days_before_crash: number;
}

export interface DshPortConfig {
  enabled: boolean;
  trust: "father";
}

export interface ImPortConfig {
  enabled: boolean;
  trust: Exclude<TrustLevel, "father">;
}

export interface InboxPortConfig {
  enabled: boolean;
}

export interface PortsConfig {
  dsh?: DshPortConfig;
  qq?: ImPortConfig;
  inbox?: InboxPortConfig;
}

export interface HandConfig {
  executor: "subagent";
  approval: { low: "self"; high: "ask_father" };
  snapshot: "git" | "none";
}

export interface BudgetConfig {
  daily_calls: number;
  daily_tokens: number;
  turn_max_tokens: number;
  on_exhausted: "throttle" | "nap";
}

/**
 * 第三路召回用的云向量（ADR-0009）。
 * 必须 OpenAI 兼容的 `/v1/embeddings`，维度锁死。
 */
export interface EmbeddingConfig {
  enabled: boolean;
  base_url?: string;
  model: string;
  /** 与已缓存向量的维度不符时**拒绝启动**，不许混用两套向量。 */
  dimensions: number;
  api_key_env: string;
  daily_tokens: number;
  fallback: "keyword" | "none";
  /** 只嵌已经抽象过的文本，绝不嵌原始 events.ndjson。 */
  embed_scope: Array<"views" | "relations" | "principles">;
  /** 向量路最多占的召回槽位比例。上限 0.5。 */
  vector_slot_ratio: number;
}

export interface PrivacyConfig {
  redact_patterns: string[];
  deny_read: string[];
}

export interface SolarisConfig {
  home: HomeConfig;
  life: LifeConfig;
  ports: PortsConfig;
  hand: HandConfig;
  budget?: BudgetConfig;
  embedding?: EmbeddingConfig;
  privacy?: PrivacyConfig;
}

/** 向量召回槽位的硬上限（ADR-0009）。超过这个值不是"调参"，是破坏设计。 */
export const MAX_VECTOR_SLOT_RATIO = 0.5;

/** 固定采样必须保住的最低槽位比例（ADR-0009）。 */
export const MIN_FIXED_SAMPLE_RATIO = 0.3;

/**
 * 备份设置（`backup.json`）。运维设置，不是人格设置。
 *
 * `dir` 默认**空**：刻意不默认写到 C 盘。她住在哪块盘，得人自己决定一次。
 */
export interface BackupSettings {
  v: 1;
  dir: string;
  keep: number;
  auto_verify: boolean;
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  v: 1,
  dir: "",
  keep: 14,
  auto_verify: true,
};

export interface ConfigProblem {
  path: string;
  message: string;
}

export function inspectConfig(config: SolarisConfig): ConfigProblem[] {
  const problems: ConfigProblem[] = [];

  if (config.life.tick_minutes < 5 || config.life.tick_minutes > 60) {
    problems.push({ path: "life.tick_minutes", message: "应在 5–60 分钟之间" });
  }

  if (config.embedding !== undefined) {
    if (config.embedding.vector_slot_ratio > MAX_VECTOR_SLOT_RATIO) {
      problems.push({
        path: "embedding.vector_slot_ratio",
        message: `上限 ${MAX_VECTOR_SLOT_RATIO}：向量路不能挤掉固定采样`,
      });
    }
    if (!Number.isInteger(config.embedding.dimensions) || config.embedding.dimensions < 64) {
      problems.push({ path: "embedding.dimensions", message: "必须是 ≥64 的整数" });
    }
    if (config.embedding.enabled && (config.embedding.base_url ?? "") === "") {
      problems.push({ path: "embedding.base_url", message: "启用 embedding 时必须提供" });
    }
  }

  if (config.hand.executor !== "subagent") {
    problems.push({ path: "hand.executor", message: "本版只支持 subagent" });
  }

  return problems;
}
