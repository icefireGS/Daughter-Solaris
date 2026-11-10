/**
 * 人格：大五（OCEAN）→ 情绪幅度。
 *
 * 思路从 openfeelz 来（MIT）：人格影响基线、衰减和反应强度。
 * 但我们不套模板——用五个数推几个系数，系数再乘到事件效应上。
 *
 * 汐：O 0.5 / C 0.4 / E 0.2 / A 0.7 / N 0.85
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
