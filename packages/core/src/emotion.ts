/**
 * 情绪。
 *
 * 不是"让她说我很开心"，是三步：
 *
 *   发生了什么 → 她怎么看 → 她变成什么状态 → 这状态影响她怎么做 → 会过去
 *
 * 关键在**中间那步是系统算的，不是她说的**。
 * 如果让她在回复里报告心情，那是表演；由事件推出状态，才是感受。
 *
 * 两个时间尺度：
 *   情绪（分钟～小时）先来先走
 *   关系（天～周）慢慢变
 * 人就是这样：今天生气，但不会因为今天生气就不爱他。
 */

export type Feeling = "开心" | "兴奋" | "安心" | "难过" | "委屈" | "生气" | "闷" | "害怕";

export interface Mood {
  valence: number;
  energy: number;
  labels: readonly string[];
}

export type AppraisalKind =
  | "talked" // 有人跟她说话
  | "praised" // 被肯定
  | "corrected" // 被指出不对
  | "ignored" // 她说了话，很久没人接
  | "reunion" // 很久没见，又被找到
  | "lonely" // 长时间没人说话
  | "failed" // 出错了
  | "discovered"; // 看见没见过的东西

export interface Appraisal {
  kind: AppraisalKind;
  /** 强度倍数，默认 1。 */
  weight?: number;
}

/** 情绪标签活多久。过了就淡了——情绪不该挂一天。 */
export const FEELING_TTL_HOURS = 3;
/** 最多同时带几个标签。 */
export const MAX_FEELINGS = 3;

interface Effect {
  valence: number;
  energy: number;
  label?: Feeling;
}

/**
 * 事件 → 心情变化。
 *
 * 这些数字不是"科学"的，是**态度**：她是个小孩，
 * 被夸会长得快，被冷落会闷，被纠正会委屈——但都不至于崩。
 */
const EFFECTS: Record<AppraisalKind, Effect> = {
  talked: { valence: 0.06, energy: 0.04, label: "安心" },
  praised: { valence: 0.18, energy: 0.06, label: "开心" },
  corrected: { valence: -0.14, energy: -0.04, label: "委屈" },
  ignored: { valence: -0.18, energy: -0.06, label: "闷" },
  reunion: { valence: 0.22, energy: 0.1, label: "开心" },
  lonely: { valence: -0.12, energy: -0.05, label: "闷" },
  failed: { valence: -0.08, energy: -0.03 },
  discovered: { valence: 0.05, energy: 0.1, label: "兴奋" },
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return (min + max) / 2;
  return Math.min(max, Math.max(min, value));
}

export function appraise(mood: Mood, appraisal: Appraisal): Mood {
  const effect = EFFECTS[appraisal.kind];
  const weight = appraisal.weight ?? 1;

  const valence = clamp(mood.valence + effect.valence * weight, -1, 1);
  const energy = clamp(mood.energy + effect.energy * weight, 0, 1);

  let labels = mood.labels.map((label) => label.trim()).filter((label) => label !== "");

  if (effect.label !== undefined) {
    // 新情绪压过旧的同类；不同类的按最近在前
    labels = [effect.label, ...labels.filter((label) => label !== effect.label)].slice(0, MAX_FEELINGS);
  }

  return { valence, energy, labels };
}

/**
 * 情绪会过去。
 *
 * 过了 TTL，标签清掉；同时往基线走一段——
 * 不会突然归零，是"缓过来了"。
 */
export function expireFeelings(
  mood: Mood,
  options: { now?: Date; labelsAt?: string | null; ttlHours?: number } = {},
): Mood {
  const now = options.now ?? new Date();
  const ttl = options.ttlHours ?? FEELING_TTL_HOURS;
  const at = options.labelsAt === undefined || options.labelsAt === null ? Number.NaN : Date.parse(options.labelsAt);

  if (mood.labels.length === 0) return mood;
  if (!Number.isFinite(at)) return { ...mood, labels: [] };

  const ageHours = (now.getTime() - at) / 3_600_000;
  if (ageHours < ttl) return mood;

  // 情绪淡了，往基线靠一点
  return {
    valence: clamp(mood.valence * 0.6, -1, 1),
    energy: clamp(mood.energy + (0.5 - mood.energy) * 0.3, 0, 1),
    labels: [],
  };
}

/** 她是不是在闹别扭。闹别扭的时候不太会主动凑过去。 */
export function isSulking(mood: Mood): boolean {
  return mood.labels.includes("生气") || mood.labels.includes("委屈");
}

/** 她现在高不高兴。给行为用的粗判据。 */
export function isCheerful(mood: Mood): boolean {
  return mood.valence > 0.3 || mood.labels.includes("开心") || mood.labels.includes("兴奋");
}


// ---------------------------------------------------------------------------
// 她自己说的
// ---------------------------------------------------------------------------

const FEELINGS: readonly Feeling[] = [
  "开心",
  "兴奋",
  "安心",
  "难过",
  "委屈",
  "生气",
  "闷",
  "害怕",
];

export const FEELING_OPEN = "<心里>";
export const FEELING_CLOSE = "</心里>";

export interface SelfReport {
  /** 去掉标记之后真正说出口的话。 */
  reply: string;
  /** 她自己承认的心情。没说就是 undefined。 */
  feeling?: Feeling;
  /** 写了但不在词表里的（会被丢掉）。 */
  ignored: string[];
}

/**
 * 她可以在回复里写 `<心里>委屈</心里>` —— 那是**她自己**的说法，
 * 不是别人对她的判断。摘掉之后，说给对方的话里不会出现这串标记。
 */
export function extractFeeling(raw: string): SelfReport {
  const pattern = new RegExp(
    FEELING_OPEN + "([\\s\\S]*?)" + FEELING_CLOSE,
    "g",
  );

  let feeling: Feeling | undefined;
  const ignored: string[] = [];

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).trim();
    if (text === "") return "";
    if (FEELINGS.includes(text as Feeling)) {
      // 一次只认一个：她自己都没说清的，不算
      if (feeling === undefined) feeling = text as Feeling;
      return "";
    }
    ignored.push(text);
    return "";
  });

  return { reply: reply.trim(), ...(feeling === undefined ? {} : { feeling }), ignored };
}

/**
 * 她的自述 → 心情变化。
 *
 * 强度比外部事件大一点：她自己承认的，比我们猜的更重。
 * 而且**说了就当真**——表演会反噬表演者。
 */
export function appraiseSelf(mood: Mood, feeling: Feeling): Mood {
  const effects: Record<Feeling, Effect> = {
    开心: { valence: 0.15, energy: 0.05, label: "开心" },
    兴奋: { valence: 0.1, energy: 0.15, label: "兴奋" },
    安心: { valence: 0.08, energy: 0.02, label: "安心" },
    难过: { valence: -0.2, energy: -0.06, label: "难过" },
    委屈: { valence: -0.16, energy: -0.04, label: "委屈" },
    生气: { valence: -0.18, energy: 0.06, label: "生气" },
    闷: { valence: -0.12, energy: -0.05, label: "闷" },
    害怕: { valence: -0.15, energy: -0.08, label: "害怕" },
  };

  const effect = effects[feeling];
  const labels = [effect.label ?? feeling, ...mood.labels.filter((label) => label !== feeling)].slice(
    0,
    MAX_FEELINGS,
  );

  return {
    valence: clamp(mood.valence + effect.valence, -1, 1),
    energy: clamp(mood.energy + effect.energy, 0, 1),
    labels,
  };
}

// ---------------------------------------------------------------------------
// 她先读一下，再回答
// ---------------------------------------------------------------------------

export const READING_OPEN = "<读到>";
export const READING_CLOSE = "</读到>";
/** 一句内心话最长多少字。太长的不是"读到"，是日记。 */
export const MAX_READING_LENGTH = 100;

export interface ReadingExtract {
  reply: string;
  /** 她对这句话的理解。不一定会说出口。 */
  reading?: string;
}

/**
 * 她可以写 `<读到>他今天话很少，像不太想说。</读到>`。
 *
 * 这是**读言外之意**的那一层：先理解，再回应。
 * 只给自己看——摘掉之后对方看不到。
 *
 * 关键是它由她写，不是由另一个模型判。读错了也是她的读法。
 */
export function extractReading(raw: string): ReadingExtract {
  const pattern = new RegExp(
    READING_OPEN + "([\\s\\S]*?)" + READING_CLOSE,
    "g",
  );

  let reading: string | undefined;

  const reply = raw.replace(pattern, (_match, body: string) => {
    const text = String(body).replace(/\s+/g, " ").trim();
    if (text === "") return "";
    if (reading === undefined && text.length <= MAX_READING_LENGTH) reading = text;
    return "";
  });

  return {
    reply: reply.replace(/\n{3,}/g, "\n\n").trim(),
    ...(reading === undefined ? {} : { reading }),
  };
}

/**
 * 心情 → 采样温度。
 *
 * 这是情绪**真的**影响输出，而不只是描述：
 * 低落时收敛（说得少、说得稳），高兴时发散（会跑题、会冒怪话）。
 *
 * 范围刻意窄（0.45–0.95）：温度是表达，不是人格。
 * 拉太开她会变成两个人。
 */
export interface TemperatureInput {
  valence: number;
  energy: number;
  /** 出厂基准，默认 0.7。 */
  base?: number;
}

export function temperatureFor(input: TemperatureInput): number {
  const base = input.base ?? 0.7;
  const valence = Number.isFinite(input.valence) ? input.valence : 0;
  const energy = Number.isFinite(input.energy) ? input.energy : 0.5;

  // 心情占七成，精力占三成：累的时候话会变呆，但不会变高兴
  const raw = base + valence * 0.2 + (energy - 0.5) * 0.15;
  return Math.round(Math.min(0.95, Math.max(0.45, raw)) * 100) / 100;
}

// ---------------------------------------------------------------------------
// 按时间衰减，不按心跳次数
// ---------------------------------------------------------------------------

/**
 * 心情衰减的半衰期。
 *
 * 情绪三小时减半，精力两小时减半——**按真实时间**，不按心跳次数。
 *
 * 为什么必须按时间：心情每跳掉 15% 的话，
 * 打盹三小时不掉（没有心跳），而密集心跳时又掉得太快。
 * 那是"按次数"当"按时间"——和用真实时间限制成长是同一类错误。
 */
export const VALENCE_HALF_LIFE_MS = 3 * 3600_000;
export const ENERGY_HALF_LIFE_MS = 2 * 3600_000;

/**
 * 向基线指数衰减：经过一个半衰期，差距减半。
 *
 * 惰性计算——不跑定时器，靠调用时刻的时间差。
 * 所以"关机三天"和"每 20 分钟一跳"得到的是同一个结果。
 */
export function decayToward(
  current: number,
  baseline: number,
  elapsedMs: number,
  halfLifeMs: number,
): number {
  if (!Number.isFinite(current)) return baseline;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || halfLifeMs <= 0) return current;
  const factor = 0.5 ** (elapsedMs / halfLifeMs);
  return baseline + (current - baseline) * factor;
}

export interface MoodDriftInput {
  valence: number;
  energy: number;
  /** 上次算心情是什么时候。null = 不知道，按 0 处理。 */
  since: Date | null;
  now: Date;
  valenceBaseline?: number;
  energyBaseline?: number;
}

/** 按时间把心情往基线拉。返回新值 —— 不含标签（标签有自己的 ttl）。 */
export function decayMood(input: MoodDriftInput): { valence: number; energy: number; changed: boolean } {
  const baselineV = input.valenceBaseline ?? 0;
  const baselineE = input.energyBaseline ?? 0.5;

  if (input.since === null) {
    return { valence: input.valence, energy: input.energy, changed: false };
  }

  const elapsed = input.now.getTime() - input.since.getTime();
  if (!Number.isFinite(elapsed) || elapsed <= 0) {
    return { valence: input.valence, energy: input.energy, changed: false };
  }

  const valence = clamp(decayToward(input.valence, baselineV, elapsed, VALENCE_HALF_LIFE_MS), -1, 1);
  const energy = clamp(decayToward(input.energy, baselineE, elapsed, ENERGY_HALF_LIFE_MS), 0, 1);

  return {
    valence,
    energy,
    changed: Math.abs(valence - input.valence) > 1e-4 || Math.abs(energy - input.energy) > 1e-4,
  };
}
