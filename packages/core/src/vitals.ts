/**
 * 她此刻的状态——**刻度，不是形容词**。
 *
 * 以前这里是一句话："我有点饿。""今天还能想 80 次。"
 * 那等于有一个旁观者在替她形容自己的处境。
 *
 * 现在只给数值和原始事实：体力 0.4、饱 0.3、今天已想 320 次。
 * **怎么读、要不要紧，是她自己的事。**
 */

export interface Vitals {
  /** 现在几点（她自己的时区）。 */
  now: string;
  /** 体力 0..1。 */
  stamina: number;
  /** 饱 0..1。 */
  fullness: number;
  /** 累 0..1。 */
  fatigue: number;
  /** 好奇 0..1：心里有没弄明白的事，时间越久越想知道。像饿一样是身体状态。 */
  curiosity?: number;
  /** 想说 0..1：有想跟他讲的事（今天看了什么、做了什么），攒着没讲会涨。 */
  share?: number;
  /** 焦虑 0..1 */
  anxiety?: number;
  /** 孤独 0..1 */
  loneliness?: number;
  /** 安心 0..1 */
  security?: number;
  /** 今天已经想了几次。 */
  usedCalls: number;
  /** 今天最多几次。 */
  limitCalls: number;
  /** 机器还剩多少内存（MB）。不传就不显示。 */
  freeMb?: number;
  /** 开机多少小时。不传就不显示。 */
  uptimeHours?: number;
}

const fixed = (value: number): string => {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return clamped.toFixed(2);
};

const bar = (value: number): string => {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const filled = Math.round(clamped * 10);
  return `[${"#".repeat(filled)}${".".repeat(10 - filled)}] ${fixed(clamped)}`;
};

/**
 * 渲染成一块状态栏。
 *
 * 只用刻度和原始数字——不带"饿""累""快没了"这些判断。
 */
export function renderVitals(vitals: Vitals): string {
  const lines = [
    "<我现在的状态>",
    `时间 ${vitals.now}`,
    `体力 ${bar(vitals.stamina)}   0=空 1=满`,
    `饱   ${bar(vitals.fullness)}   0=饿 1=饱`,
    `累   ${bar(vitals.fatigue)}   0=不累 1=很累`,
    ...(vitals.curiosity === undefined
      ? []
      : [`好奇 ${bar(vitals.curiosity)}   0=不想知道 1=很想知道`]),
    ...(vitals.share === undefined
      ? []
      : [`想说 ${bar(vitals.share)}   0=没什么好说的 1=很想讲给他听`]),
    ...(vitals.anxiety === undefined
      ? []
      : [`焦虑 ${bar(vitals.anxiety)}   0=没事 1=很不安`]),
    ...(vitals.loneliness === undefined
      ? []
      : [`孤独 ${bar(vitals.loneliness)}   0=不孤单 1=很想有人`]),
    ...(vitals.security === undefined
      ? []
      : [`安心 ${bar(vitals.security)}   0=悬着 1=踏实`]),
    `今天想过的次数 ${vitals.usedCalls} / ${vitals.limitCalls}（上限 ${vitals.limitCalls}）`,
  ];

  if (vitals.freeMb !== undefined || vitals.uptimeHours !== undefined) {
    const machine: string[] = [];
    if (vitals.freeMb !== undefined) machine.push(`可用内存 ${Math.round(vitals.freeMb)} MB`);
    if (vitals.uptimeHours !== undefined) machine.push(`开机 ${vitals.uptimeHours.toFixed(1)} 小时`);
    lines.push(machine.join("；"));
  }

  lines.push("</我现在的状态>");
  return lines.join("\n");
}
