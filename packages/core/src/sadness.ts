/**
 * 伤心（派生信号，不是基础维度）。
 *
 * 伤心 ≈ 愉悦低、精力低，而且不是被烦躁或焦虑压住的状态；
 * 孤独或不安会加重它。
 */

export interface SadnessInput {
  valence: number;
  energy: number;
  anxiety: number;
  irritation: number;
  loneliness: number;
  security: number;
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

export function sadnessOf(input: SadnessInput): number {
  const low = Math.max(0, -Math.max(-1, Math.min(1, input.valence)));
  const anger = clamp01(input.irritation);
  const fear = clamp01(input.anxiety);
  const lonely = clamp01(Math.max(input.loneliness, 1 - input.security));
  const tired = clamp01(1 - input.energy);
  const value =
    low *
    (1 - 0.7 * anger) *
    (1 - 0.5 * fear) *
    (0.5 + 0.5 * lonely) *
    (0.4 + 0.6 * tired);
  return clamp01(value);
}
