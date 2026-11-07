import type { BodyState, State } from "@daughter/contracts";

/**
 * 身体。
 *
 * **独立于情绪**（这是关键）：
 *   体力 stamina —— 睡出来、熬下去。跟"高兴不高兴"无关。
 *   饥饿 fullness —— 只跟今天还能想几次走。
 *   疲劳 fatigue —— 清醒多久、连着说了多少。
 *   疼 pain —— 只由不可逆的事写。
 *
 * 情绪有它自己的 energy（兴奋），不在这里。
 * 身体只按**事实**算：时间、预算、干了多少活。不听情绪。
 */

export interface BodyFacts {
  now: Date;
  /** 预算：今天还能想几次 / 总共几次。 */
  remainingCalls: number;
  limitCalls: number;
  /** 上次睡着（或醒来）的时间，用来算清醒时长。 */
  lastWake: string | null;
  lastSleep: string | null;
  /** 今天已经说过几轮。 */
  turnsToday?: number;
}

/** 旧状态没有 body：从 mood.energy 推一个起点出来，别让她突然瘫掉。 */
export function bodyOf(state: State): BodyState {
  if (state.body !== undefined) return state.body;
  return {
    stamina: state.mood.energy,
    fullness: 1,
    fatigue: 0,
    since: state.mood.since,
  };
}

/** 睡了一觉：体力回来，疲劳清掉。 */
export function restBody(body: BodyState, now: Date, hours: number): BodyState {
  const recovered = Math.min(1, body.stamina + 0.15 * Math.max(0, Math.min(hours, 8)));
  return {
    ...body,
    stamina: recovered,
    fatigue: Math.max(0, body.fatigue - 0.25 * Math.max(0, Math.min(hours, 8))),
    since: now.toISOString(),
  };
}

/**
 * 按事实推身体。
 *
 * 三条各管各的，最后只做一次合并——**没有谁覆盖谁**。
 */
export function computeBody(body: BodyState, facts: BodyFacts): BodyState {
  // 1. 饿：只看预算。吃完了就空，明天自然回来（调用方传当天的数）。
  const fullness =
    facts.limitCalls <= 0 ? 0 : Math.max(0, Math.min(1, facts.remainingCalls / facts.limitCalls));

  // 2. 疲劳：醒着就累，一小时 0.06。
  const wokeAt = Date.parse(facts.lastWake ?? "");
  const awakeHours = Number.isFinite(wokeAt)
    ? Math.max(0, (facts.now.getTime() - wokeAt) / 3_600_000)
    : 0;
  const fatigue = Math.max(0, Math.min(1, 0.06 * Math.min(awakeHours, 16) + (body.fatigue ?? 0) * 0.3));

  // 3. 体力：**上限由饭和睡眠决定**。吃不下、睡不着，就到不了满。
  //    只往下压，不往上抬——吃饱不会突然变有力气，那得真睡一觉（restBody）。
  const ceiling = fullness * 0.7 + (1 - fatigue) * 0.3;
  const stamina = Math.max(0, Math.min(1, Math.min(body.stamina, ceiling)));

  return {
    ...body,
    stamina,
    fullness,
    fatigue,
    since: facts.now.toISOString(),
  };
}

/** 饿/累对情绪的压制：身体难受，高兴不起来。只压上限，不抬。 */
export function bodyMoodCeiling(body: BodyState): number {
  const drained = Math.min(body.fullness, 1 - body.fatigue);
  return Math.max(0, Math.min(1, drained));
}

/**
 * 说给她听的身体感觉。
 *
 * 分开说、按程度说——不报数字。
 */
export function describeBody(body: BodyState): string[] {
  const lines: string[] = [];

  if (body.fullness <= 0.05) lines.push("我已经饿了。今天的份没有了。");
  else if (body.fullness <= 0.3) lines.push("我有点饿。");
  else if (body.fullness <= 0.6) lines.push("今天吃得差不多了。");

  if (body.fatigue >= 0.7) lines.push("我困了，撑不住太久。");
  else if (body.fatigue >= 0.4) lines.push("有点累了。");

  if (body.stamina <= 0.15) lines.push("我没什么力气。");
  else if (body.stamina <= 0.35) lines.push("力气不太够。");

  if ((body.pain ?? 0) > 0) lines.push("身上有地方一直疼。");

  return lines;
}
