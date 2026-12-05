/**
 * Rumination：强度够大的事会在心里反复想。
 *
 * 从 openfeelz 的 rumination.ts 学来的思路（MIT）：
 *   · 一件事强度超过阈值 → 挂起一条（带类别、剩余强度、阶段）
 *   · 之后每过一段时间，它继续影响情绪，但**一次比一次弱**
 *   · 弱到 0.05 以下或阶段用完 → 消失
 *
 * 关键参数（照 openfeelz 的默认值）：
 *   MIN_INTENSITY = 0.05
 *   EFFECT_SCALE  = 0.3     （反刍的影响只有直接刺激的 30%）
 *   DECAY_FACTOR  = 0.8     （每阶段强度 ×0.8）
 *   MAX_STAGES    = 4
 *
 * 「她一直想着那句话」就是从这里来的，不是我们写进提示词的。
 */
import type { FileSystemPort } from "@daughter/state";
import { applyScaled, type EmotionEvent, type EmotionState } from "@daughter/core";
import { homePath } from "./layout.js";

export interface RuminationEntry {
  event: EmotionEvent;
  /** 当前剩余强度 0..1。 */
  intensity: number;
  /** 已经过了几阶段。 */
  stage: number;
  /** 挂起时间（毫秒）。 */
  at: number;
  /** 为什么（LLM 判的那句话，留作追查）。 */
  why: string;
}

export interface RuminationState {
  active: RuminationEntry[];
}

const FILE = "rumination.json";
const MIN_INTENSITY = 0.05;
const EFFECT_SCALE = 0.3;
const DECAY_FACTOR = 0.8;
const MAX_STAGES = 4;

/** 超过这个强度才值得反复想。 */
export const RUMINATION_THRESHOLD = 0.35;

export async function readRumination(
  fs: FileSystemPort,
  homeDir: string,
): Promise<RuminationState> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) return { active: [] };
  try {
    return JSON.parse(await fs.readFile(path)) as RuminationState;
  } catch {
    return { active: [] };
  }
}

export async function writeRumination(
  fs: FileSystemPort,
  homeDir: string,
  state: RuminationState,
): Promise<void> {
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(state, null, 2)}\n`);
}

/** 强度够大的事件挂起一条。 */
export function maybeStart(
  state: RuminationState,
  event: EmotionEvent,
  intensity: number,
  why: string,
  now: number,
): RuminationState {
  if (intensity < RUMINATION_THRESHOLD) return state;
  if (state.active.some((entry) => entry.event === event)) return state;

  return {
    active: [
      ...state.active,
      { event, intensity, stage: 0, at: now, why: why.slice(0, 40) },
    ],
  };
}

/**
 * 推进一阶段：强度 ×0.8、阶段 +1，弱到看不见或阶段用完就丢掉。
 * 返回新状态和"这一阶段该施加的影响"。
 */
export function advance(
  state: RuminationState,
  now: number,
): { state: RuminationState; effects: Array<{ event: EmotionEvent; intensity: number }> } {
  const effects: Array<{ event: EmotionEvent; intensity: number }> = [];
  const active: RuminationEntry[] = [];

  for (const entry of state.active) {
    // 只有过了至少一小时后才推进，避免每条消息都狂推
    if (now - entry.at < 3_600_000) {
      active.push(entry);
      continue;
    }

    const nextIntensity = entry.intensity * DECAY_FACTOR;
    const nextStage = entry.stage + 1;

    if (nextStage >= MAX_STAGES || nextIntensity < MIN_INTENSITY) continue;

    effects.push({ event: entry.event, intensity: nextIntensity * EFFECT_SCALE });
    active.push({ ...entry, intensity: nextIntensity, stage: nextStage, at: now });
  }

  return { state: { active }, effects };
}

/** 把反刍的影响落到情绪上。 */
export function applyEffects(
  emotion: EmotionState,
  effects: Array<{ event: EmotionEvent; intensity: number }>,
  now: number,
): EmotionState {
  let next = emotion;
  for (const effect of effects) {
    next = applyScaled(next, effect.event, effect.intensity, now);
  }
  return next;
}
