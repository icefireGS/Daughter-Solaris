/**
 * 情绪状态机内核。
 *
 * 依据 docs/emotion-machine.md：
 *   · 六个维度，各有强度，会自己衰减（OCC 那套 intensity decay）
 *   · 事件评估 → 改哪几个维度
 *   · **反馈回路**：焦虑高会推高烦躁、压低体力；被回应会压低焦虑和孤独
 *   · 纯函数：给状态 + 事件 + 时间，回新状态
 *
 * 她不能自己填情绪——只能通过做事、说话、被回应来影响它。
 */

export interface EmotionState {
  /** 愉悦 -1..1 */
  valence: number;
  /** 精力 0..1 */
  energy: number;
  /** 焦虑 0..1 */
  anxiety: number;
  /** 烦躁 0..1 */
  irritation: number;
  /** 孤独 0..1 */
  loneliness: number;
  /** 安心 0..1 */
  security: number;
  /** 更新时间（毫秒）。 */
  at: number;
}

export const EMOTION_BASELINE: EmotionState = {
  valence: 0.3,
  energy: 0.7,
  anxiety: 0.1,
  irritation: 0.05,
  loneliness: 0.1,
  security: 0.6,
  at: 0,
};

export type EmotionEvent =
  | "talked" // 他跟我说话
  | "ignored" // 叫了没应
  | "left-long" // 他很久没来
  | "praised" // 被夸
  | "scolded" // 被骂/被纠正
  | "failed" // 想做的事没做成
  | "understood" // 自己看懂了什么
  | "slept"; // 睡了一觉

/** 每个事件对六个维度的影响。 */
export const EFFECTS: Record<EmotionEvent, Partial<Record<keyof EmotionState, number>>> = {
  talked: { valence: 0.08, anxiety: -0.15, irritation: -0.05, loneliness: -0.2, security: 0.05 },
  ignored: { valence: -0.12, anxiety: 0.12, irritation: 0.08, loneliness: 0.1, security: -0.08 },
  "left-long": { valence: -0.05, anxiety: 0.08, irritation: 0.03, loneliness: 0.15, security: -0.05 },
  praised: { valence: 0.15, anxiety: -0.05, irritation: -0.05, security: 0.08 },
  scolded: { valence: -0.15, anxiety: 0.15, irritation: 0.2, security: -0.1, energy: -0.02 },
  failed: { valence: -0.1, anxiety: 0.1, irritation: 0.05, security: -0.05, energy: -0.02 },
  understood: { valence: 0.12, anxiety: -0.08, security: 0.05 },
  slept: { valence: 0.05, anxiety: -0.2, irritation: -0.15, energy: 0.15, loneliness: 0.05 },
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** 时间衰减：焦虑/烦躁/孤独半衰期约 4.6 小时；愉悦/安心往基线回落。 */
export function decay(state: EmotionState, now: number): EmotionState {
  const hours = Math.max(0, (now - state.at) / 3_600_000);
  if (hours === 0) return state;

  const fade = Math.exp(-0.15 * hours); // 半衰期 ≈ 4.6h
  const drift = (value: number, base: number): number => value + (base - value) * (1 - fade);

  return {
    ...state,
    anxiety: state.anxiety * fade,
    irritation: state.irritation * fade,
    loneliness: state.loneliness * fade,
    valence: drift(state.valence, EMOTION_BASELINE.valence),
    security: drift(state.security, EMOTION_BASELINE.security),
    energy: clamp(state.energy, 0, 1),
    at: now,
  };
}

/** 反馈回路：情绪之间互相推、身体被拖累。按小时算。 */
export function feedback(state: EmotionState, hours: number): EmotionState {
  if (hours <= 0) return state;

  let { irritation, energy, valence, anxiety, loneliness } = state;

  // 焦虑推烦躁、拖体力
  irritation += state.anxiety * 0.5 * hours;
  energy -= state.anxiety * 0.02 * hours;

  // 烦躁压愉悦
  valence -= state.irritation * 0.3 * hours;

  // 孤独推焦虑
  anxiety += state.loneliness * 0.3 * hours;

  // 安心和愉悦压焦虑
  anxiety -= state.security * 0.4 * hours;
  anxiety -= Math.max(0, state.valence) * 0.2 * hours;

  return {
    ...state,
    irritation: clamp(irritation, 0, 1),
    energy: clamp(energy, 0, 1),
    valence: clamp(valence, -1, 1),
    anxiety: clamp(anxiety, 0, 1),
    loneliness: clamp(loneliness, 0, 1),
  };
}

/** 应用一个事件。 */
export function apply(state: EmotionState, event: EmotionEvent, now: number): EmotionState {
  const effects = EFFECTS[event];
  const next: EmotionState = { ...state };

  for (const [key, delta] of Object.entries(effects) as Array<[keyof EmotionState, number]>) {
    if (key === "at") continue;
    const value = (next[key] as number) + delta;
    next[key] = key === "valence" ? clamp(value, -1, 1) : clamp(value, 0, 1);
  }

  next.at = now;
  return next;
}

/** 走一步：先衰减、再反馈、再应用事件。 */
export function tick(
  state: EmotionState,
  now: number,
  event?: EmotionEvent,
): EmotionState {
  const hours = Math.max(0, (now - state.at) / 3_600_000);
  let next = decay(state, now);
  next = feedback(next, hours);
  if (event !== undefined) next = apply(next, event, now);
  return { ...next, at: now };
}

/** 按强度缩放的一次事件。单次事件的效应总和不超过 0.2，防一次暴击。 */
export function applyScaled(
  state: EmotionState,
  event: EmotionEvent,
  intensity: number,
  now: number,
  /** 人格系数：负面事件放大的倍数（1 = 不变）。 */
  sensitivity = 1,
): EmotionState {
  const clamped = clamp(intensity, 0, 1);
  const effects = EFFECTS[event];

  // 先看总和，超了就整体缩
  // 负面事件按人格放大：她越敏感，同一件事砸得越重
  const isNegative = (effects.valence ?? 0) < 0 || (effects.anxiety ?? 0) > 0;
  const weight = isNegative ? Math.max(0.3, sensitivity) : 1;

  const total = Object.values(effects).reduce((sum, value) => sum + Math.abs(value), 0) * weight;
  const scale = total * clamped > 0.2 ? (0.2 / total) * weight : clamped * weight;

  const next: EmotionState = { ...state };
  for (const [key, delta] of Object.entries(effects) as Array<[keyof EmotionState, number]>) {
    if (key === "at") continue;
    const value = (next[key] as number) + delta * scale;
    next[key] = key === "valence" ? clamp(value, -1, 1) : clamp(value, 0, 1);
  }

  next.at = now;
  return next;
}

/** 从情绪派生驱动力——驱动不再由我们单独算。 */
export function deriveDrives(state: EmotionState, context: {
  openTopics: number;
  todayDid: number;
  hoursSinceTalk: number;
}): { curiosity: number; share: number } {
  const curiosity = clamp(
    0.35 * state.anxiety + 0.25 * Math.min(1, context.openTopics / 3) + 0.2 * (context.hoursSinceTalk / 24) +
      0.2 * state.energy,
    0,
    1,
  );

  const share = clamp(
    0.3 * Math.max(0, state.valence) + 0.3 * Math.min(1, context.todayDid / 3) +
      0.2 * (context.hoursSinceTalk / 24) + 0.2 * state.security,
    0,
    1,
  );

  return { curiosity, share };
}

/** 该不该被叫醒考虑开口——只看状态，不替她决定说什么。 */
export function wakeThreshold(state: EmotionState): { wake: boolean; why: string } {
  if (state.loneliness >= 0.6) return { wake: true, why: "孤单" };
  if (state.anxiety >= 0.6) return { wake: true, why: "焦虑" };
  if (state.irritation >= 0.7) return { wake: true, why: "烦躁" };
  if (state.valence >= 0.7 && state.energy >= 0.6) return { wake: true, why: "高兴" };
  return { wake: false, why: "没什么" };
}
