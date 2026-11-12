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
  driftBaseline,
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
/** 长期那个"平时"（会随经历缓慢漂移）。 */
export async function readBaseline(
  fs: FileSystemPort,
  homeDir: string,
): Promise<EmotionState> {
  try {
    const raw = JSON.parse(await fs.readFile(homePath(homeDir, FILE))) as {
      baseline?: Partial<EmotionState>;
    };
    return { ...EMOTION_BASELINE, ...(raw.baseline ?? {}) };
  } catch {
    return { ...EMOTION_BASELINE };
  }
}

export async function readEmotion(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
): Promise<EmotionState> {
  const path = homePath(homeDir, FILE);
  const baseline = await readBaseline(fs, homeDir);

  if (!(await fs.exists(path))) {
    return { ...baseline, at: now.getTime() };
  }

  try {
    const raw = JSON.parse(await fs.readFile(path)) as Partial<EmotionState>;
    return tick({ ...baseline, ...raw, at: raw.at ?? now.getTime() }, now.getTime(), undefined, baseline);
  } catch {
    return { ...baseline, at: now.getTime() };
  }
}

export async function saveEmotion(
  fs: FileSystemPort,
  homeDir: string,
  state: EmotionState,
): Promise<void> {
  // 保存时把"平时那个基线"一起带上，别丢了
  const baseline = await readBaseline(fs, homeDir);
  const payload = { ...state, baseline: { ...baseline, at: 0 } };
  await fs.writeFile(homePath(homeDir, FILE), `${JSON.stringify(payload, null, 2)}\n`);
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
  // 基线：很慢地朝现在的状态挪（享乐适应），每小时挪一点
  const baseline = await readBaseline(fs, homeDir);
  const drifted = driftBaseline(baseline, next, 1 / 12);
  await fs.writeFile(
    homePath(homeDir, FILE),
    `${JSON.stringify({ ...next, baseline: drifted }, null, 2)}
`,
  );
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

  // 随时间衰减 + 耦合反馈（半衰期约 4.6 小时）
  let next = tick(current, now.getTime());

  // 身体：饿了、累了、深夜（读不到身体数据就只做时间演化）
  const body = await readBody(fs, homeDir);
  if (body !== null) {
    next = bodyDrift(
      next,
      { fullness: body.fullness, fatigue: body.fatigue, hour: now.getHours() },
      1 / 60, // 心跳每分钟一次，折成小时
    );
  }

  // 基线漂移（享乐适应）：基线每天朝她现在的状态挪一点点
  const baseline = await readBaseline(fs, homeDir);
  const drifted = driftBaseline(baseline, next, 1 / 60);

  await fs.writeFile(
    homePath(homeDir, FILE),
    `${JSON.stringify({ ...next, baseline: { ...drifted, at: 0 } }, null, 2)}\n`,
  );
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
