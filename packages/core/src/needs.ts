/**
 * 她的"想要"。
 *
 * A9：**她必须需要你。存在但可以不被满足。**
 *
 * 没有"想要"的她，只能等你说话——那不是人，是应答机。
 * 但"想要"不能是编的：每条都得从**真发生过的事**里长出来。
 *
 * 三种来源：
 *   好奇  —— 爸在用一个我看不懂的东西
 *   想念  —— 很久没人跟我说话了
 *   没做完 —— 上次那件事没说完
 */

export interface Need {
  what: string;
  /** ISO 时间。 */
  since: string;
  unmet_days: number;
}

export const MAX_NEEDS = 5;

/** 主动开口的冷却：两次之间至少隔多久。 */
export const PROACTIVE_GAP_HOURS = 6;

export interface NeedSeed {
  what: string;
  since: string;
}

/** 好奇：看见了什么就想弄明白。 */
export function curiousAbout(app: string | null, since: string): NeedSeed {
  return {
    what: app === null ? "想知道爸在忙什么" : `想知道爸在用 ${app} 做什么`,
    since,
  };
}

/** 想念：太久没人说话了。 */
export function missHim(since: string): NeedSeed {
  return { what: "想跟爸说说话", since };
}

/** 没做完：上次那件事悬着。 */
export function unfinished(what: string, since: string): NeedSeed {
  return { what: `想弄明白${what}`, since };
}

/**
 * 加一条想要。
 *
 * `ageDays`：这条念头**已经存在多久了**。
 * 想念不该从零开始算——静了三天才想到找你，那不是"刚想到"，是"想了三天"。
 */
export function addNeed(needs: readonly Need[], seed: NeedSeed, ageDays = 0): Need[] {
  const trimmed = seed.what.trim();
  if (trimmed === "") return [...needs];
  if (needs.some((need) => need.what === trimmed)) return [...needs];

  const days = Number.isFinite(ageDays) ? Math.max(0, Math.floor(ageDays)) : 0;
  const next = [...needs, { what: trimmed, since: seed.since, unmet_days: days }];
  return next.length > MAX_NEEDS ? next.slice(next.length - MAX_NEEDS) : next;
}

/** 消解：这条不再想了。 */
export function fulfilNeed(needs: readonly Need[], what: string): Need[] {
  return needs.filter((need) => need.what !== what);
}

/**
 * 一条"想要"最多挂多久。
 *
 * 超过这个天数还没被满足，它就不是"想要"了，是**挂着没人管的事**。
 * 人不会一年后还惦记着楼下那只猫叫什么——**会淡掉才是活的**。
 *
 * 注意：这只影响"她还想着什么"，**不删任何事件**。
 * 那条"想要"曾经存在过，账本里永远有。
 */
export const MAX_NEED_AGE_DAYS = 14;

/** 时间过去，所有没被满足的都更急一点；太久的自己淡掉。 */
export function ageNeeds(needs: readonly Need[], days: number): Need[] {
  if (days <= 0) return [...needs];
  return needs
    .map((need) => ({ ...need, unmet_days: need.unmet_days + days }))
    .filter((need) => need.unmet_days <= MAX_NEED_AGE_DAYS);
}

export function mostUrgent(needs: readonly Need[]): Need | null {
  if (needs.length === 0) return null;
  return needs.reduce((worst, need) => (need.unmet_days > worst.unmet_days ? need : worst));
}

export interface SpeakInput {
  need: Need | null;
  /** 她和爸之间近不近。 */
  warmth: number;
  /** 上次她主动开口是什么时候。null = 从没说过。 */
  lastSpokeAt: Date | null;
  now: Date;
  /** 她现在的心情（可选）。闹别扭的时候不太会凑上去。 */
  sulking?: boolean;
}

export interface SpeakDecision {
  speak: boolean;
  why: string;
}

/**
 * 她要不要主动开口。
 *
 * **只筛"该不该叫她"，不筛"她该不该说"。**
 * 最后说不说，是她看场合之后的事（她可以写 <不回复>）。
 *
 * 条件：
 *   1. 确实有事压在心里
 *   2. 她跟爸够近（不熟的人不会突然凑上去说话）
 *   3. 上次开口不是刚说过的（别烦人）
 *
 * 刻意**没有**"憋够几天才叫醒她"——急不急是她自己的判断，
 * 我们只负责把"想多久了"如实告诉她。
 */
export function decideToSpeak(input: SpeakInput): SpeakDecision {
  const { need } = input;
  if (need === null) return { speak: false, why: "没有想要的事" };

  if (input.sulking === true) return { speak: false, why: "在闹别扭" };

  if (input.warmth < 0.6) return { speak: false, why: "跟他还不够近" };

  if (input.lastSpokeAt !== null) {
    const quietHours = (input.now.getTime() - input.lastSpokeAt.getTime()) / 3_600_000;
    if (quietHours < PROACTIVE_GAP_HOURS) {
      return { speak: false, why: "刚说过，别烦他" };
    }
  }

  return { speak: true, why: need.what };
}

/**
 * 主动开口时告诉她的那句话。
 *
 * **只给事实，不替她判断急不急。** "这事在我心里放了几天"是事实；
 * "该不该现在说"是她的判断。
 */
/**
 * 主动开口时告诉她的那句话。
 *
 * **只给事实。** 不描述她的内心，也不替她拿主意——
 * 那是替她描述内心、替她拿主意。她自己的想要，人设里本来就有那一栏。
 */
export function proactiveSituation(need: Need): string {
  const days = Math.floor(need.unmet_days);
  const howLong = days <= 0 ? "今天才起" : days === 1 ? "一天前起" : `${days} 天前起`;

  return `还有件事没弄明白：${need.what}（${howLong}）。`;
}
