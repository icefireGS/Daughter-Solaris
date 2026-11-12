/**
 * 人格：大五（OCEAN）→ 情绪幅度。
 *
 * 思路从 openfeelz 来（MIT）：人格影响基线、衰减和反应强度。
 * 但我们不套模板——用五个数推几个系数，系数再乘到事件效应上。
 *
 * 她：O 0.5 / C 0.4 / E 0.2 / A 0.7 / N 0.85
 * 高神经质（N）→ 负面事件冲击更大；低外向（E）→ 不怎么外露。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

export interface Ocean {
  /** 开放性 */
  openness: number;
  /** 尽责性 */
  conscientiousness: number;
  /** 外向性 */
  extraversion: number;
  /** 宜人性 */
  agreeableness: number;
  /** 神经质 */
  neuroticism: number;
}

/** 从她的人格资料蒸馏出来的默认值。 */
export const XIAOYS_OCEAN: Ocean = {
  openness: 0.5,
  conscientiousness: 0.4,
  extraversion: 0.2,
  agreeableness: 0.7,
  neuroticism: 0.85,
};

export interface DerivedTraits {
  /** 负面事件冲击放大倍数（1 = 不放大）。 */
  sensitivity: number;
  /** 外露打折（0.3 = 只露出三成）。 */
  expression: number;
  /** 依恋强度。 */
  attachment: number;
}

/** 五维 → 三个我们实际会用的系数。 */
export function deriveTraits(ocean: Ocean): DerivedTraits {
  return {
    // 神经质高 → 冲击大；宜人性高 → 缓冲一点
    sensitivity: 1 + 1.2 * (ocean.neuroticism - 0.5) - 0.4 * (ocean.agreeableness - 0.5),
    // 外向低 → 外露少
    expression: 0.45 + 0.55 * ocean.extraversion,
    // 依恋 = 外向（要人）+ 神经质（怕失去）
    attachment: 0.5 * ocean.extraversion + 0.5 * ocean.neuroticism,
  };
}

export async function readPersonality(
  fs: FileSystemPort,
  homeDir: string,
): Promise<{ ocean: Ocean; traits: DerivedTraits }> {
  const path = homePath(homeDir, "personality.json");

  if (await fs.exists(path)) {
    try {
      const raw = JSON.parse(await fs.readFile(path)) as Partial<Ocean>;
      const ocean: Ocean = { ...XIAOYS_OCEAN, ...raw };
      return { ocean, traits: deriveTraits(ocean) };
    } catch {
      // 坏了就用默认
    }
  }

  return { ocean: XIAOYS_OCEAN, traits: deriveTraits(XIAOYS_OCEAN) };
}


export interface AdjustPersonalityOptions {
  dimension: keyof Ocean;
  delta: number;
  why?: string;
  now?: Date;
}

export interface AdjustPersonalityResult {
  changed: boolean;
  before: Ocean;
  after: Ocean;
  reason?: string;
}

const WEEKLY_BUDGET = 0.03;
const OCEAN_KEYS: Array<keyof Ocean> = [
  "openness",
  "conscientiousness",
  "extraversion",
  "agreeableness",
  "neuroticism",
];

/** 她自己调性格刻度：单维单周最多 ±0.03，范围 0.05..0.95。 */
export async function adjustPersonality(
  fs: FileSystemPort,
  homeDir: string,
  options: AdjustPersonalityOptions,
): Promise<AdjustPersonalityResult> {
  const now = options.now ?? new Date();
  const { ocean } = await readPersonality(fs, homeDir);
  const key = options.dimension;
  if (!OCEAN_KEYS.includes(key)) {
    return { changed: false, before: ocean, after: ocean, reason: "没有这个维度。" };
  }
  if (!Number.isFinite(options.delta) || options.delta === 0) {
    return { changed: false, before: ocean, after: ocean, reason: "没有给出变化量。" };
  }

  // 过去 7 天这个维度已经调过多少
  const ledgerPath = homePath(homeDir, "memory/personality-adjust.json");
  let ledger: Array<{ dimension: string; delta: number; at: string }> = [];
  try {
    ledger = JSON.parse(await fs.readFile(ledgerPath)) as Array<{ dimension: string; delta: number; at: string }>;
  } catch {
    ledger = [];
  }
  const cutoff = now.getTime() - 7 * 24 * 3_600_000;
  const used = ledger
    .filter((item) => item.dimension === key && Date.parse(item.at) >= cutoff)
    .reduce((sum, item) => sum + item.delta, 0);

  const room = WEEKLY_BUDGET - Math.abs(used);
  if (room <= 0.001) {
    return { changed: false, before: ocean, after: ocean, reason: "这个维度这周已经调满了（±0.03）。" };
  }
  const delta = Math.max(-room, Math.min(room, options.delta));
  const clamp = (value: number): number => Math.max(0.05, Math.min(0.95, value));
  const next: Ocean = { ...ocean, [key]: Number(clamp(ocean[key] + delta).toFixed(3)) };

  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(await fs.readFile(homePath(homeDir, "personality.json"))) as Record<string, unknown>;
  } catch {
    existing = {};
  }
  await fs.writeFile(
    homePath(homeDir, "personality.json"),
    JSON.stringify({ ...existing, ...next }, null, 2) + "\n",
  );
  await fs.writeFile(
    ledgerPath,
    JSON.stringify([...ledger.slice(-200), { dimension: key, delta, at: now.toISOString() }]) + "\n",
  );
  return { changed: true, before: ocean, after: next };
}
