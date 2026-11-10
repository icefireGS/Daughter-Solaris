/**
 * 情绪状态的落地：读、写、随时间演化。
 *
 * 存在 `~/daughter/emotion.json`，跟 state.json 分开——
 * 情绪是高频变化的量，别让它去动人格状态的 schema。
 */
import type { FileSystemPort } from "@daughter/state";
import {
  EMOTION_BASELINE,
  applyScaled,
  bodyDrift,
  deriveDrives,
  tickEmotion as tick,
  type EmotionEvent,
  type EmotionState,
} from "@daughter/core";
import { homePath } from "./layout.js";
import { readPersonality } from "./personality.js";

const FILE = "emotion.json";

/** 读出来，顺便按现在的时间做一次衰减——读到的一直是"此刻的她"。 */
export async function readEmotion(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
): Promise<EmotionState> {
  const path = homePath(homeDir, FILE);
  if (!(await fs.exists(path))) {
    return { ...EMOTION_BASELINE, at: now.getTime() };
  }

  try {
    const raw = JSON.parse(await fs.readFile(path)) as Partial<EmotionState>;
    return tick({ ...EMOTION_BASELINE, ...raw, at: raw.at ?? now.getTime() }, now.getTime());
  } catch {
    return { ...EMOTION_BASELINE, at: now.getTime() };
  }
}

export async function saveEmotion(
  fs: FileSystemPort,
  homeDir: string,
  state: EmotionState,
): Promise<void> {
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(state, null, 2)}\n`);
}

/** 一个事件落在她身上：先演化到此刻，再叠加这件事。 */
export async function feelEvent(
  fs: FileSystemPort,
  homeDir: string,
  event: EmotionEvent,
  now: Date,
): Promise<EmotionState> {
  const current = await readEmotion(fs, homeDir, now);
  const next = tick(current, now.getTime(), event);
  await saveEmotion(fs, homeDir, next);
  return next;
}

/** 按强度缩放的事件（LLM 判完幅度之后用这个）。 */
export async function feelEventScaled(
  fs: FileSystemPort,
  homeDir: string,
  event: EmotionEvent,
  intensity: number,
  now: Date,
): Promise<EmotionState> {
  const current = await readEmotion(fs, homeDir, now);
  const { traits } = await readPersonality(fs, homeDir);
  const next = applyScaled(current, event, intensity, now.getTime(), traits.sensitivity);
  await saveEmotion(fs, homeDir, next);
  return next;
}

/** 只随时间演化（心跳调用），顺带让身体拖着情绪走。 */
export async function tickEmotion(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
): Promise<EmotionState> {
  const current = await readEmotion(fs, homeDir, now);

  // 身体：饿了、累了、深夜
  const body = await readBody(fs, homeDir);
  const next =
    body === null
      ? current
      : bodyDrift(
          current,
          { fullness: body.fullness, fatigue: body.fatigue, hour: now.getHours() },
          1 / 12, // 心跳约每 5 分钟一次，折成小时
        );

  await saveEmotion(fs, homeDir, next);
  return next;
}

/** 从 state.json 读身体三项（读不到就 null）。 */
async function readBody(
  fs: FileSystemPort,
  homeDir: string,
): Promise<{ fullness: number; fatigue: number } | null> {
  try {
    const raw = JSON.parse(await fs.readFile(homePath(homeDir, "state.json"))) as {
      body?: { fullness?: number; fatigue?: number };
    };
    const fullness = raw.body?.fullness;
    const fatigue = raw.body?.fatigue;
    if (typeof fullness !== "number" || typeof fatigue !== "number") return null;
    return { fullness, fatigue };
  } catch {
    return null;
  }
}

/** 从情绪派生驱动力（好奇/想说）。 */
export function drivesOf(
  emotion: EmotionState,
  context: { openTopics: number; todayDid: number; hoursSinceTalk: number },
): { curiosity: number; share: number } {
  return deriveDrives(emotion, context);
}
