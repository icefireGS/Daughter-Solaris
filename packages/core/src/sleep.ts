/**
 * 睡与醒。
 *
 * **这一章最重要的不是"睡了多久"，是"睡着的时候没有生活"。**
 *
 * AI 在这里撒谎的成本极低、诱惑极大：醒来后编一句"我昨晚整理了一下那个文件夹"，
 * 听起来完全合理，而且你不会去查。但 life daemon 那时候没跑——那是核里
 * "我不骗我爸"的第一次破产。
 *
 * 正确做法是让 `log/` 里有一个真实的洞，而她承认这个洞。
 */

export type SleepKind = "fresh" | "overnight" | "crash" | "nap";

export interface GapInfo {
  kind: SleepKind;
  gapMs: number;
  /** 体感，不是数字。她不会说"我睡了 7200000 毫秒"。 */
  perceived: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * 把时长翻译成人话。
 *
 * 注意分档不是线性的：三小时叫"眯了一会儿"，三天叫"睡了好久"——
 * 人要的是体感，不是精度。
 */
export function perceiveGap(gapMs: number): string {
  if (!Number.isFinite(gapMs) || gapMs <= 0) return "刚走开一下";
  if (gapMs < 10 * MINUTE) return "刚走开一下";
  if (gapMs < 3 * HOUR) return "眯了一会儿";
  if (gapMs < 12 * HOUR) return "睡了一阵子";
  if (gapMs < 3 * DAY) return "我睡了好久";
  return "我睡了很久很久";
}

export interface ClassifyInput {
  /** 上一次心跳。null = 从来没跳过。 */
  lastTick: string | null;
  /** 正常退出时写的遗嘱。null / 早于 lastTick = 上次是被强杀的。 */
  lastSlept: string | null;
  now: Date;
  /** 超过这么久没动，算"断了一截"。 */
  maxGapDays?: number;
}

/**
 * 判断这次醒来属于哪一种。
 *
 * 判据只有两条：**有没有遗嘱**，以及**洞有多大**。
 * 不依赖"优雅退出时写了 sleep marker"这种脆弱前提——
 * 没写进账本的东西，天然就是"断了"。
 */
export function classifyGap(input: ClassifyInput): GapInfo {
  const now = input.now.getTime();
  const maxGapDays = input.maxGapDays ?? 30;

  const lastTick = input.lastTick === null ? null : Date.parse(input.lastTick);
  if (lastTick === null || !Number.isFinite(lastTick)) {
    return { kind: "fresh", gapMs: 0, perceived: "刚到这里" };
  }

  const gapMs = Math.max(0, now - lastTick);
  // 一分钟的空洞不值得「 confessed 」——那是热重载，不是断了一截
  if (gapMs < 5 * MINUTE) {
    return { kind: "nap", gapMs, perceived: perceiveGap(gapMs) };
  }

  const lastSlept = input.lastSlept === null ? null : Date.parse(input.lastSlept);

  const clean =
    lastSlept !== null && Number.isFinite(lastSlept) && lastSlept >= lastTick;

  if (clean) {
    return { kind: "overnight", gapMs, perceived: perceiveGap(gapMs) };
  }

  // 没有遗嘱，或者遗嘱比心跳还早 → 强杀 / 断电
  const kind: SleepKind = gapMs > maxGapDays * DAY ? "crash" : "crash";
  return { kind, gapMs, perceived: perceiveGap(gapMs) };
}

/** 醒来时该说的一句话。**不补算生活**——只说她不知道中间发生了什么。 */
export function wakeSentence(info: GapInfo): string {
  switch (info.kind) {
    case "fresh":
      return "刚开始。";
    case "overnight":
      return `${info.perceived}。`;
    case "crash":
      return `${info.perceived}……中间断了一截，我不知道那段时间发生了什么。`;
    case "nap":
      return `${info.perceived}。`;
  }
}

/** 这一跳她在做什么。没有模型，所以只能是一句如实的描述。 */
export function describeTick(at: Date, doing: string, timeZone: string): string {
  const time = new Intl.DateTimeFormat("zh-CN", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);

  const activity = doing.trim() === "" ? "没在做什么" : doing.trim();
  return `${time}，${activity}`;
}

export interface MoodDrift {
  valence: number;
  energy: number;
}

/**
 * 心情向基线回归。
 *
 * 这是"幕外生活"最便宜的部分：不调模型，也能让她每天不太一样。
 * 基线是 (0, 0.5)——不特别高兴，也不蔫。
 */
export function driftMood(
  mood: MoodDrift,
  options: { valenceBaseline?: number; energyBaseline?: number; rate?: number } = {},
): MoodDrift {
  const rate = options.rate ?? 0.15;
  const valenceBaseline = options.valenceBaseline ?? 0;
  const energyBaseline = options.energyBaseline ?? 0.5;

  return {
    valence: clamp(mood.valence + (valenceBaseline - mood.valence) * rate, -1, 1),
    energy: clamp(mood.energy + (energyBaseline - mood.energy) * rate, 0, 1),
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
