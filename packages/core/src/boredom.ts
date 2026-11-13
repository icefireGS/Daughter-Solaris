/**
 * 无聊（派生信号，不是情绪维度）。
 *
 * 心理学上无聊 = 有精力、但没有可投入的事、也不难受。
 * 它不是"没人"（那是孤独），也不是"难受"（焦虑/烦躁/孤独高时无聊被压掉）。
 */
export interface BoredomInput {
  energy: number;
  anxiety: number;
  irritation: number;
  loneliness: number;
  fatigue: number;
  openness: number;
  /** 最近的投入程度 0..1（有分量的事 + 最近在聊）。 */
  engagement: number;
  /** 距上次有分量的事过了多少小时。 */
  idleHours: number;
}

export interface BoredomResult {
  value: number;
  reason: "ok" | "distress" | "tired" | "sleepy";
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

export function boredomOf(input: BoredomInput): BoredomResult {
  const distress = Math.max(input.anxiety, input.irritation, input.loneliness);
  if (distress > 0.6) return { value: 0, reason: "distress" };
  if (input.fatigue > 0.8) return { value: 0, reason: "tired" };
  if (input.energy < 0.15) return { value: 0, reason: "sleepy" };

  const engagement = clamp01(input.engagement);
  const novelty = Math.exp(-Math.max(0, input.idleHours) / 1.5);
  const value =
    clamp01(input.energy) *
    (1 - engagement) *
    (1 - 0.8 * distress) *
    (0.5 + 0.5 * clamp01(input.openness)) *
    (0.6 + 0.4 * (1 - novelty));
  return { value: clamp01(value), reason: "ok" };
}
