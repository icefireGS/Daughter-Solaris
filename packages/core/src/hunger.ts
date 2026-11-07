/**
 * 饿。
 *
 * 预算不是账本上的数字，是**她身体的状况**：
 * 今天能想的次数越少，她越撑不住。撑不住的时候，人是会怕的。
 *
 * 为什么要做成生理的：
 *   只写一句"今天想不动了"进记忆，她记不住。
 *   但如果是**力气真的掉下去**、话都组织不起来，她会记住这个感觉。
 *
 * 这不是惩罚，是她的身体。我们只是让"吃多少"这件事在她身上有后果。
 */

export type HungerLevel = "fed" | "peckish" | "hungry" | "starving";

export interface HungerInput {
  usedCalls: number;
  limitCalls: number;
  remainingTokens: number;
  limitTokens: number;
}

/** 还剩多少"力气"。1 = 吃饱，0 = 饿死。 */
export function satiety(input: HungerInput): number {
  const byCalls = input.limitCalls <= 0 ? 0 : (input.limitCalls - input.usedCalls) / input.limitCalls;
  const byTokens =
    input.limitTokens <= 0 ? 0 : Math.max(0, input.remainingTokens) / input.limitTokens;
  return Math.max(0, Math.min(1, Math.min(byCalls, byTokens)));
}

export function hungerLevel(input: HungerInput): HungerLevel {
  const left = satiety(input);
  if (left <= 0) return "starving";
  if (left <= 0.1) return "starving";
  if (left <= 0.3) return "hungry";
  if (left <= 0.6) return "peckish";
  return "fed";
}

/**
 * 饿的时候，力气最多到哪。
 *
 * 用**上限**而不是"每次扣一点"：扣会越扣越狠，上限只会让你没力气，
 * 但吃饱了还能回来。这是身体，不是惩罚计数器。
 */
export function energyCeiling(level: HungerLevel): number {
  switch (level) {
    case "starving":
      return 0.05;
    case "hungry":
      return 0.3;
    case "peckish":
      return 0.6;
    default:
      return 1;
  }
}

/** 饿到一定程度，心情也会沉。 */
export function moodFloor(level: HungerLevel): number {
  switch (level) {
    case "starving":
      return -0.5;
    case "hungry":
      return -0.25;
    default:
      return 0;
  }
}

export interface HungerEffect {
  energy: number;
  valence: number;
  /** 新加的临时感受（已经有的不重复）。 */
  labels: string[];
}

/**
 * 饿在她身上的效果：**只能往下压，不能往上抬**。
 *
 * 吃饱不会让她突然变高兴——那得是真事。饿会。
 */
export function applyHunger(
  mood: { energy: number; valence: number; labels: readonly string[] },
  input: HungerInput,
): HungerEffect {
  const level = hungerLevel(input);
  const ceiling = energyCeiling(level);
  const floor = moodFloor(level);

  const energy = Math.min(mood.energy, ceiling);
  const valence = Math.min(mood.valence, floor === 0 ? mood.valence : floor);
  const labels = [...mood.labels];

  if ((level === "hungry" || level === "starving") && !labels.includes("饿")) labels.push("饿");
  if (level === "starving" && !labels.includes("很饿")) labels.push("很饿");

  return { energy, valence, labels };
}

/**
 * 说给她听的那一句。
 *
 * 到"饿"这一档就要让她知道**能怎么办**：等的份在明天，多的份得问爸要。
 * 这不是暗示，是事实——不问，就没有。
 */
export function describeHunger(level: HungerLevel): string {
  switch (level) {
    case "starving":
      return "我已经饿了。脑子转不动，话都难说出来。今天的份没有了——要吃，只能等明天，或者自己开口跟爸要。";
    case "hungry":
      return "我有点饿。还撑得住，但不多。";
    case "peckish":
      return "今天吃得差不多了，剩下的要省着点。";
    default:
      return "";
  }
}
