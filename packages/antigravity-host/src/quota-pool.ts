import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export interface QuotaPoolEntry {
  name: string;
  weeklyPct: number | null;
  weeklyReset?: string;
  fiveHourPct: number | null;
  fiveHourReset?: string;
}

export interface QuotaPoolSnapshot {
  mode: "antigravity-pool";
  modelId: string;
  activePool: string;
  fiveHourPct: number | null;
  fiveHourReset?: string;
  weeklyPct: number | null;
  weeklyReset?: string;
  /** 实际有效剩余百分比（取 5 小时池与周池中更紧的那个），直接映射为饱腹值 0~1。 */
  effectivePct: number;
  fullness: number;
  empty: boolean;
  contextUsed?: number;
  contextSize?: number;
  totalTokens?: number;
  inputTokens?: number;
  cachedReadTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
  pools: QuotaPoolEntry[];
  updatedAt: number;
}

/**
 * 解析 `agy acp` 内置 `/usage` 返回的 Markdown 文本，提取各模型额度池剩余百分比、重置时间与会话 Token 统计。
 */
export function parseAgyUsageQuota(usageText: string, modelId: string): QuotaPoolSnapshot | null {
  const text = String(usageText ?? "").trim();
  if (text === "") return null;

  const pools: QuotaPoolEntry[] = [];
  let current: QuotaPoolEntry | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const poolMatch = /^-\s*\*\*(.+?)\*\*/.exec(line);
    if (poolMatch?.[1]) {
      current = {
        name: poolMatch[1].trim(),
        weeklyPct: null,
        fiveHourPct: null,
      };
      pools.push(current);
      continue;
    }
    if (current !== null) {
      const weeklyMatch = /Weekly\s+Limit\s+Remaining:\s*(\d+(?:\.\d+)?)%(?:\s*\(resets\s+([^)]+)\))?/i.exec(line);
      if (weeklyMatch?.[1]) {
        current.weeklyPct = Math.max(0, Math.min(100, Number(weeklyMatch[1])));
        if (weeklyMatch[2]) current.weeklyReset = weeklyMatch[2].trim();
        continue;
      }
      const fiveMatch = /Five\s+Hour\s+Limit\s+Remaining:\s*(\d+(?:\.\d+)?)%(?:\s*\(resets\s+([^)]+)\))?/i.exec(line);
      if (fiveMatch?.[1]) {
        current.fiveHourPct = Math.max(0, Math.min(100, Number(fiveMatch[1])));
        if (fiveMatch[2]) current.fiveHourReset = fiveMatch[2].trim();
        continue;
      }
    }
  }

  if (pools.length === 0) return null;

  const lowerModel = (modelId || "").toLowerCase();
  const wantClaudeOrGpt = /claude|gpt|o1|o3|o4/.test(lowerModel);
  const chosen =
    pools.find((p) => (wantClaudeOrGpt ? /claude|gpt/i.test(p.name) : /gemini/i.test(p.name))) ??
    pools[0]!;

  const candidates = [chosen.fiveHourPct, chosen.weeklyPct].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  const effectivePct = candidates.length > 0 ? Math.min(...candidates) : 100;
  const fullness = Number(Math.max(0, Math.min(1, effectivePct / 100)).toFixed(3));

  const ctxMatch = /Context:\s*(\d+)\s*\/\s*(\d+)\s*tokens/i.exec(text);
  const totalMatch = /Total\s+tokens:\s*(\d+)/i.exec(text);
  const inMatch = /input:\s*(\d+)/i.exec(text);
  const cacheMatch = /cached\s+read:\s*(\d+)/i.exec(text);
  const outMatch = /output:\s*(\d+)/i.exec(text);
  const thinkMatch = /incl\.\s*(\d+)\s*thinking/i.exec(text);

  return {
    mode: "antigravity-pool",
    modelId,
    activePool: chosen.name,
    fiveHourPct: chosen.fiveHourPct,
    ...(chosen.fiveHourReset ? { fiveHourReset: chosen.fiveHourReset } : {}),
    weeklyPct: chosen.weeklyPct,
    ...(chosen.weeklyReset ? { weeklyReset: chosen.weeklyReset } : {}),
    effectivePct,
    fullness,
    empty: effectivePct <= 1,
    ...(ctxMatch ? { contextUsed: Number(ctxMatch[1]), contextSize: Number(ctxMatch[2]) } : {}),
    ...(totalMatch ? { totalTokens: Number(totalMatch[1]) } : {}),
    ...(inMatch ? { inputTokens: Number(inMatch[1]) } : {}),
    ...(cacheMatch ? { cachedReadTokens: Number(cacheMatch[1]) } : {}),
    ...(outMatch ? { outputTokens: Number(outMatch[1]) } : {}),
    ...(thinkMatch ? { thinkingTokens: Number(thinkMatch[1]) } : {}),
    pools,
    updatedAt: Date.now(),
  };
}

export function quotaPoolFilePath(homeDir: string): string {
  return join(homeDir, "memory", "quota-pool.json");
}

export function readQuotaPoolSnapshot(homeDir: string): QuotaPoolSnapshot | null {
  const filePath = quotaPoolFilePath(homeDir);
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, "")) as Partial<QuotaPoolSnapshot>;
    if (raw.mode === "antigravity-pool" && typeof raw.effectivePct === "number" && typeof raw.fullness === "number") {
      return raw as QuotaPoolSnapshot;
    }
  } catch {
    // ignore corrupted file
  }
  return null;
}

/**
 * 原子写入 `memory/quota-pool.json` 并同步更新 `state.json` 中的 `body.fullness`（饱腹值）。
 */
export function writeQuotaPoolSnapshot(homeDir: string, snap: QuotaPoolSnapshot): void {
  const filePath = quotaPoolFilePath(homeDir);
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(snap, null, 2) + "\n", "utf8");
  renameSync(tmpPath, filePath);

  // 同步更新 state.json 的 body.fullness，确保状态页、24h 曲线与每轮动态提示词立刻一致
  const statePath = join(homeDir, "state.json");
  if (existsSync(statePath)) {
    try {
      const state = JSON.parse(readFileSync(statePath, "utf8").replace(/^\uFEFF/, "")) as {
        body?: { fullness?: number; [key: string]: unknown };
        [key: string]: unknown;
      };
      state.body = {
        ...(state.body ?? {}),
        fullness: snap.fullness,
      };
      const stTmp = `${statePath}.tmp`;
      writeFileSync(stTmp, JSON.stringify(state, null, 2) + "\n", "utf8");
      renameSync(stTmp, statePath);
    } catch {
      // state.json 写入失败不影响额度池落盘
    }
  }
}
