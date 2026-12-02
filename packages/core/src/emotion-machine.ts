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
  | "answered" // 她等到了回音
  | "reunited" // 很久没出现的人回来了
  | "answered-late" // 被晾了很久之后才回
  | "ignored" // 叫了没应
  | "left-long" // 他很久没来
  | "praised" // 被夸
  | "scolded" // 被骂/被纠正
  | "failed" // 想做的事没做成
  | "understood" // 自己看懂了什么
  | "slept" // 睡了一觉
  | "withheld" // 想说什么，憋着没说
  | "acted" // 做成了想做的事
  | "action-failed"; // 自己的动作没做成/结果不好

/** 每个事件对六个维度的影响。 */
export const EFFECTS: Record<EmotionEvent, Partial<Record<keyof EmotionState, number>>> = {
  talked: { valence: 0.10, anxiety: -0.06, irritation: -0.04, loneliness: -0.06, security: 0.06 },
  answered: { valence: 0.07, anxiety: -0.09, loneliness: -0.09, security: 0.05, irritation: -0.03 },
  reunited: { valence: 0.10, anxiety: -0.11, loneliness: -0.15, security: 0.06, irritation: -0.03 },
  "answered-late": { valence: 0.05, anxiety: -0.06, loneliness: -0.06, security: 0.03, irritation: -0.02 },
  ignored: { valence: -0.12, anxiety: 0.12, irritation: 0.08, loneliness: 0.1, security: -0.08 },
  "left-long": { valence: -0.05, anxiety: 0.08, irritation: 0.03, loneliness: 0.15, security: -0.05 },
  praised: { valence: 0.18, anxiety: -0.06, irritation: -0.05, loneliness: -0.04, security: 0.10 },
  scolded: { valence: -0.15, anxiety: 0.15, irritation: 0.2, security: -0.1, energy: -0.02 },
  failed: { valence: -0.1, anxiety: 0.1, irritation: 0.05, security: -0.05, energy: -0.02 },
  understood: { valence: 0.14, anxiety: -0.10, security: 0.06 },
  slept: { valence: 0.10, anxiety: -0.2, irritation: -0.18, energy: 0.15, loneliness: 0.01 },
  // 憋着：一点点焦虑，但不至于掀桌
  acted: { valence: 0.10, security: 0.07, anxiety: -0.08, irritation: -0.06, energy: -0.02 },
  "action-failed": { valence: -0.02, security: -0.03, irritation: 0.04, anxiety: 0.03 },
  withheld: { anxiety: 0.05, irritation: 0.02, valence: -0.02 },
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** 时间衰减：焦虑/烦躁/孤独半衰期约 4.6 小时；愉悦/安心往基线回落。 */
export function decay(
  state: EmotionState,
  now: number,
  baseline: EmotionState = EMOTION_BASELINE,
): EmotionState {
  const hours = Math.max(0, (now - state.at) / 3_600_000);
  if (hours === 0) return state;

  const fade = Math.exp(-0.15 * hours); // 半衰期 ≈ 4.6h
  const drift = (value: number, base: number): number => value + (base - value) * (1 - fade);

  return {
    ...state,
    // 焦虑/烦躁不是每次都归零：回到她自己的平时水平（正常人有低背景值）
    anxiety: drift(state.anxiety, baseline.anxiety),
    irritation: drift(state.irritation, baseline.irritation),
    // 孤独不随时间消解：没人理就是没人理，久了只会更闷（由 left-long/隔离漂移推高）
    loneliness: state.loneliness,
    valence: drift(state.valence, baseline.valence),
    security: drift(state.security, baseline.security),
    // 精力也会回：休息够了就恢复（否则一旦掉到 0 就永远没劲）
    energy: drift(state.energy, baseline.energy),
    at: now,
  };
}

/** 耦合矩阵：某种情绪每小时后会推高/压低哪些维度。
 *  数值 = 源维度当前值 × 系数 × 小时数。配置化，方便加新链路。 */
export interface Coupling {
  from: keyof EmotionState;
  to: keyof EmotionState;
  /** 每小时系数（正=推高，负=压低）。 */
  perHour: number;
  /** 可选：只在该维度高于此值时生效（阈值型耦合）。 */
  above?: number;
  /** 可选：目标越高推力越小，避免正反馈把维度顶到 1。 */
  saturate?: boolean;
  /** 可选：以基线为中心；低于基线时反向作用。 */
  relativeToBaseline?: boolean;
}

export const COUPLING: readonly Coupling[] = [
  // 焦虑推烦躁、拖体力
  { from: "anxiety", to: "irritation", perHour: 0.35, saturate: true },
  { from: "anxiety", to: "energy", perHour: -0.02 },
  // 烦躁压愉悦
  { from: "irritation", to: "valence", perHour: -0.3 },
  // 孤独以基线为中心推焦虑/烦躁：孤独低于平时会降低，高于平时会抬高
  { from: "loneliness", to: "anxiety", perHour: 0.3, relativeToBaseline: true },
  { from: "loneliness", to: "irritation", perHour: 0.15, relativeToBaseline: true },
  // 安心、愉悦压焦虑：只在很高的时候才明显，避免把背景焦虑压成 0
  { from: "security", to: "anxiety", perHour: -0.2, above: 0.85 },
  { from: "valence", to: "anxiety", perHour: -0.1, above: 0.85 },
  // 高焦虑会吃掉安心（阈值型：焦虑超过 0.5 才开始）
  { from: "anxiety", to: "security", perHour: -0.15, above: 0.5 },
  // 孤独久了会压愉悦（阈值型：孤独超过 0.4）
  { from: "loneliness", to: "valence", perHour: -0.2, above: 0.4 },
];

/** 单步反馈：按矩阵推一遍。 */
export function feedback(
  state: EmotionState,
  hours: number,
  baseline: EmotionState = EMOTION_BASELINE,
): EmotionState {
  if (hours <= 0) return state;

  const next: EmotionState = { ...state };

  for (const link of COUPLING) {
    const rawSource = state[link.from] as number;
    const source = link.relativeToBaseline === true
      ? rawSource - (baseline[link.from] as number)
      : rawSource;
    if (link.above !== undefined && source <= link.above) continue;
    const target = next[link.to] as number;
    const room = link.saturate === true ? Math.max(0, 1 - target) : 1;
    next[link.to] = target + source * link.perHour * hours * room;
  }

  return {
    ...next,
    irritation: clamp(next.irritation, 0, 1),
    energy: clamp(next.energy, 0, 1),
    valence: clamp(next.valence, -1, 1),
    anxiety: clamp(next.anxiety, 0, 1),
    loneliness: clamp(next.loneliness, 0, 1),
    security: clamp(next.security, 0, 1),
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
  baseline: EmotionState = EMOTION_BASELINE,
): EmotionState {
  const hours = Math.max(0, (now - state.at) / 3_600_000);
  let next = decay(state, now, baseline);
  next = feedback(next, hours, baseline);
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
  // 正向事件允许更大的一次性释放；负向仍按 0.2 防暴击
  const cap = isNegative ? 0.2 : 0.35;
  const scale = total * clamped > cap ? (cap / total) * weight : clamped * weight;

  const next: EmotionState = { ...state };
  for (const [key, delta] of Object.entries(effects) as Array<[keyof EmotionState, number]>) {
    if (key === "at") continue;
    const value = (next[key] as number) + delta * scale;
    next[key] = key === "valence" ? clamp(value, -1, 1) : clamp(value, 0, 1);
  }

  next.at = now;
  return next;
}

/**
 * 身体拖着情绪走：饿了烦躁、累了没劲、深夜困。
 * 每小时的小幅推移，不是事件。
 */
export function bodyDrift(
  state: EmotionState,
  body: { fullness: number; fatigue: number; hour: number; stamina?: number },
  hours: number,
): EmotionState {
  if (hours <= 0) return state;

  let { irritation, valence, anxiety, energy, security } = state;

  // 不是只有“饿到 0.3 / 累到 0.7”才影响情绪：
  // 半饱、中等疲劳就应该开始有感觉，否则身体对情绪几乎不可见。
  const hunger = clamp((0.6 - body.fullness) / 0.6, 0, 1);
  const tiredness = clamp((body.fatigue - 0.3) / 0.7, 0, 1);
  const stamina = body.stamina ?? 0.5;
  const weakness = clamp((0.5 - stamina) / 0.5, 0, 1);

  irritation += (0.08 * hunger + 0.06 * tiredness) * hours;
  valence -= (0.1 * hunger + 0.1 * tiredness + 0.05 * weakness) * hours;
  anxiety += (0.05 * hunger + 0.04 * tiredness + 0.03 * weakness) * hours;
  security -= (0.03 * hunger + 0.02 * tiredness) * hours;

  // 精力跟着身体走：体力高、疲劳低时回得快，反之被拖下去
  const target = clamp(
    0.15 + 0.85 * stamina * (1 - 0.65 * body.fatigue) * (0.45 + 0.55 * body.fullness),
    0,
    1,
  );
  energy += (target - energy) * Math.min(0.5, 0.45 * hours);

  // 深夜（23 点到凌晨 5 点）：精力往下掉
  if (body.hour >= 23 || body.hour < 5) energy -= 0.04 * hours;

  return {
    ...state,
    irritation: clamp(irritation, 0, 1),
    valence: clamp(valence, -1, 1),
    anxiety: clamp(anxiety, 0, 1),
    security: clamp(security, 0, 1),
    energy: clamp(energy, 0, 1),
  };
}

/** 基线能漂的范围（防极端经历把人钉死）。 */
export const BASELINE_BOUNDS = {
  valence: [-0.2, 0.6],
  energy: [0.3, 0.9],
  anxiety: [0.05, 0.4],
  irritation: [0.02, 0.35],
  loneliness: [0, 0.4],
  security: [0.25, 0.9],
} as const;

/**
 * 享乐适应：长期偏高的状态会把"平时"往上推一点。
 * 很慢——每小时只挪 0.5%，而且有边界。
 * **只能来自事件**（状态本身），不能来自自报。
 */
export function driftBaseline(
  baseline: EmotionState,
  current: EmotionState,
  hours: number,
): EmotionState {
  if (hours <= 0) return baseline;
  const rate = Math.min(0.05, 0.005 * hours); // 每小时 0.5%，最多 5%

  const next: EmotionState = { ...baseline };
  for (const key of ["valence", "energy", "anxiety", "irritation", "loneliness", "security"] as const) {
    const moved = baseline[key] + (current[key] - baseline[key]) * rate;
    const [lo, hi] = BASELINE_BOUNDS[key];
    next[key] = clamp(moved, lo, hi);
  }

  return { ...next, at: baseline.at };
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

/** 用情绪给此刻起个名字——标签也由状态机给，不是谁写的。 */
export function labelsOf(state: EmotionState): string[] {
  const labels: Array<[string, boolean]> = [
    ["安心", state.security >= 0.8 && state.anxiety < 0.2],
    ["平稳", state.security >= 0.55 && state.security < 0.8 && state.anxiety < 0.25],
    ["高兴", state.valence >= 0.55],
    ["闷", state.loneliness >= 0.45],
    ["烦", state.irritation >= 0.4],
    ["不安", state.anxiety >= 0.45],
    ["累", state.energy <= 0.3],
    [
      "平静",
      state.security < 0.55 && state.anxiety < 0.2 && Math.abs(state.valence) < 0.3,
    ],
  ];

  const picked = labels.filter(([, ok]) => ok).map(([name]) => name);
  if (picked.length === 0) picked.push("说不上来");
  return picked.slice(0, 3);
}

/**
 * 晕厥两小时醒来：按心理学上的"应激后恢复"处理，而不是只动孤独。
 *
 * - 焦虑 −0.40：交感兴奋在意识中断后大幅消散
 * - 烦躁 −0.30：持续张力被释放
 * - 孤独 −0.15：不是社交满足，只是痛苦显著性暂时变钝
 * - 愉悦 +0.10 / 安心 +0.10：身体重新稳定后的轻微松弛
 * - 精力 +0.30：两小时休息
 */
export const FAINT_RECOVERY: Partial<Record<keyof EmotionState, number>> = {
  valence: 0.1,
  energy: 0.3,
  anxiety: -0.4,
  irritation: -0.3,
  loneliness: -0.15,
  security: 0.1,
};

export function recoverFromFaint(emotion: EmotionState): EmotionState {
  const next: EmotionState = { ...emotion };
  for (const [key, delta] of Object.entries(FAINT_RECOVERY)) {
    const dimension = key as keyof EmotionState;
    const limit = dimension === "valence" ? 1 : 1;
    next[dimension] = Math.max(dimension === "valence" ? -limit : 0, Math.min(limit, next[dimension] + (delta ?? 0)));
  }
  return next;
}
