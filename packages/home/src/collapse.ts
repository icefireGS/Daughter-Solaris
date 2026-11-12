/**
 * 崩溃值：负面情绪维持高位会涨，正面高位会降，平时缓慢回落。
 * 涨满 → 强制睡一段时间；睡醒后回落到 0.4。
 *
 * 存在 memory/collapse.json，跟情绪分开（它是慢变量，别每拍重写 emotion.json）。
 */
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";
import type { EmotionState } from "@daughter/core";

export interface CollapseState {
  /** 0..1，越高越撑不住。 */
  value: number;
  /** 上次结算的时间（毫秒）。 */
  at: number;
  /** 强制睡觉到什么时候（毫秒，0=没在睡）。 */
  sleepUntil: number;
  /** 崩溃值冻结到什么时候（睡醒后 12 小时内不再涨）。 */
  frozenUntil?: number;
}

const FILE = "memory/collapse.json";
const EMPTY: CollapseState = { value: 0, at: 0, sleepUntil: 0 };

/** 结算一次：按经过的小时数推进崩溃值。返回新状态 + 是否刚崩。 */
export function advanceCollapse(
  state: CollapseState,
  emotion: EmotionState,
  now: number,
): { state: CollapseState; collapsed: boolean } {
  const hours = state.at <= 0 ? 0 : Math.max(0, Math.min((now - state.at) / 3_600_000, 24));

  const negative = Math.max(emotion.anxiety, emotion.irritation, emotion.loneliness, 1 - emotion.security);
  const positive = Math.max(emotion.valence, emotion.security);

  let value = state.value;
  const frozen = (state.frozenUntil ?? 0) > now;
  if (hours > 0 && !frozen) {
    // 负面高位：涨
    if (negative >= 0.65) value += 0.16 * ((negative - 0.65) / 0.35) * hours;
    // 正面高位：降
    if (positive >= 0.55) value -= 0.06 * ((positive - 0.55) / 0.45) * hours;
    // 日常缓慢回落
    value -= 0.015 * hours;
  }
  value = Math.max(0, Math.min(1, value));

  let collapsed = false;
  let sleepUntil = state.sleepUntil;
  if (value >= 1) {
    collapsed = true;
    value = 1;
    sleepUntil = now + 2 * 3_600_000; // 强制睡 2 小时
  }

  return { state: { value, at: now, sleepUntil, ...(state.frozenUntil === undefined ? {} : { frozenUntil: state.frozenUntil }) }, collapsed };
}

export async function readCollapse(fs: FileSystemPort, homeDir: string): Promise<CollapseState> {
  try {
    const raw = JSON.parse(await fs.readFile(homePath(homeDir, FILE))) as Partial<CollapseState>;
    return {
      value: typeof raw.value === "number" ? raw.value : 0,
      at: typeof raw.at === "number" ? raw.at : 0,
      sleepUntil: typeof raw.sleepUntil === "number" ? raw.sleepUntil : 0,
      frozenUntil: typeof raw.frozenUntil === "number" ? raw.frozenUntil : 0,
    };
  } catch {
    return { ...EMPTY };
  }
}

export async function writeCollapse(
  fs: FileSystemPort,
  homeDir: string,
  state: CollapseState,
): Promise<void> {
  await fs.writeFile(homePath(homeDir, FILE), JSON.stringify(state) + "\n");
}
