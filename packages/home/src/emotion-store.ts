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
import { labelsOf, type EmotionState as EmotionStateCore } from "@daughter/core";
import { StateStore } from "@daughter/state";
import { STATE_SCHEMA_VERSION, type BodyState, type State } from "@daughter/contracts";
import { MigrationRegistry } from "@daughter/contracts";
import { HOME_PATHS, homePath } from "./layout.js";
import { readPersonality } from "./personality.js";
import { lastInboundAt } from "./event-id.js";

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

/**
 * 读取落盘的情绪原值，不做清醒态的时间衰减与耦合反馈。
 * 供睡眠/小憩/晕厥按拍结算使用，避免在睡着期间把清醒态的孤独→焦虑/烦躁耦合反复叠上去。
 */
export async function readEmotionRaw(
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
    return { ...baseline, ...raw, at: raw.at ?? now.getTime() };
  } catch {
    return { ...baseline, at: now.getTime() };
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

  // 随时间衰减 + 耦合反馈（半衰期约 4.6 小时；孤独不衰减）
  const stepHours = current.at > 0 ? Math.max(0, Math.min((now.getTime() - current.at) / 3_600_000, 12)) : 0;
  const tickBaseline = await readBaseline(fs, homeDir);
  let next = tick(current, now.getTime(), undefined, tickBaseline);

  // 隔离漂移：安静超过 3 小时后，孤独按小时慢慢涨
  const lastInbound = await lastInboundAt(fs, homeDir).catch(() => null);
  if (lastInbound !== null && stepHours > 0) {
    const quietHours = (now.getTime() - lastInbound) / 3_600_000;
    if (quietHours > 3) {
      next = { ...next, loneliness: Math.min(1, next.loneliness + 0.03 * stepHours) };
    }
  }

  // 身体：饿了、累了、深夜（读不到身体数据就只做时间演化）
  const body = await readBody(fs, homeDir);
  if (body !== null) {
    next = bodyDrift(
      next,
      { fullness: body.fullness, fatigue: body.fatigue, hour: now.getHours(), stamina: body.stamina },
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
): Promise<{ fullness: number; fatigue: number; stamina: number } | null> {
  try {
    const raw = JSON.parse(await fs.readFile(homePath(homeDir, "state.json"))) as {
      body?: { fullness?: number; fatigue?: number; stamina?: number };
    };
    const fullness = raw.body?.fullness;
    const fatigue = raw.body?.fatigue;
    const stamina = raw.body?.stamina;
    if (typeof fullness !== "number" || typeof fatigue !== "number") return null;
    return { fullness, fatigue, stamina: typeof stamina === "number" ? stamina : 0.5 };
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

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

/** 身体随时间走：饿、累、体力。心跳调用一次。 */
export async function advanceBody(
  fs: FileSystemPort,
  homeDir: string,
  now: Date = new Date(),
  sleeping?: boolean,
): Promise<{ body: BodyState }> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const body: BodyState = state.body ?? {
    stamina: 0.5,
    fullness: 0.7,
    fatigue: 0.1,
    since: now.toISOString(),
  };

  const lastTick = Date.parse(state.runtime?.last_tick ?? "");
  const hours = Number.isFinite(lastTick)
    ? Math.max(0, Math.min((now.getTime() - lastTick) / 3_600_000, 12))
    : 0;
  if (hours <= 0) return { body };

  // 是否睡着由调用方用统一的睡眠判定传进来（夜睡 / 小憩 / 晕厥）。
  // 不传时退回旧的按钟点判断，兼容命令行和测试。
  const hour = now.getHours();
  // 没有调用方判定时按固定睡眠窗口 01:00–07:00 兜底
  const asleep = sleeping === undefined ? hour >= 1 && hour < 7 : sleeping;
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

  // 饱腹不跟时间走：它只跟每日额度走（见 setBodyFullness / computeBody）。
  // 体力、疲劳才跟作息走。
  const next: BodyState = {
    ...body,
    // 醒着：体力掉得略快、疲劳涨得略慢（2026-11-21 再降到 0.020/h）
    fatigue: clamp01(body.fatigue + (asleep ? -0.1 : 0.020) * hours),
    stamina: clamp01(body.stamina + (asleep ? 0.08 : -0.025) * hours),
    since: now.toISOString(),
  };

  await store.save({
    ...state,
    body: next,
    runtime: { ...state.runtime, last_tick: now.toISOString() },
  } as State);
  return { body: next };
}

/** 把情绪六维同步进 state.mood，让她在"我正在成为"里看到的是真的。 */
/** 每日额度剩下的比例就是饱腹：一天只在跨天时自然回满。 */
export async function setBodyFullness(
  fs: FileSystemPort,
  homeDir: string,
  fullness: number,
  now: Date = new Date(),
): Promise<{ body: BodyState }> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const body: BodyState = state.body ?? {
    stamina: 0.5,
    fullness: 1,
    fatigue: 0.1,
    since: now.toISOString(),
  };
  const next: BodyState = {
    ...body,
    fullness: Math.max(0, Math.min(1, fullness)),
    since: now.toISOString(),
  };
  await store.save({ ...state, body: next } as State);
  return { body: next };
}

export async function syncMoodFromEmotion(
  fs: FileSystemPort,
  homeDir: string,
  now: Date = new Date(),
): Promise<{ changed: boolean }> {
  let emotion: EmotionStateCore | null = null;
  try {
    emotion = JSON.parse(await fs.readFile(homePath(homeDir, FILE))) as EmotionStateCore;
  } catch {
    emotion = null;
  }
  if (emotion === null) return { changed: false };

  const labels = labelsOf({ ...emotion, at: now.getTime() } as EmotionStateCore);

  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const mood = {
    valence: emotion.valence,
    energy: emotion.energy,
    labels: [...labels],
    since: state.mood.since,
  };

  const changed =
    Math.abs(mood.valence - state.mood.valence) > 1e-4 ||
    Math.abs(mood.energy - state.mood.energy) > 1e-4 ||
    mood.labels.join("|") !== state.mood.labels.join("|");
  if (!changed) return { changed: false };

  await store.save({ ...state, mood, mood_labels_at: now.toISOString() } as State);
  return { changed: true };
}

/** 按固定增量更新身体（睡眠每拍用）。 */
export async function adjustBody(
  fs: FileSystemPort,
  homeDir: string,
  deltas: { stamina?: number; fatigue?: number },
  now: Date = new Date(),
): Promise<{ body: BodyState }> {
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const body: BodyState = state.body ?? {
    stamina: 0.5,
    fullness: 0.7,
    fatigue: 0.1,
    since: now.toISOString(),
  };
  const next: BodyState = {
    ...body,
    stamina: clamp01(body.stamina + (deltas.stamina ?? 0)),
    fatigue: clamp01(body.fatigue + (deltas.fatigue ?? 0)),
    since: now.toISOString(),
  };
  await store.save({
    ...state,
    body: next,
    runtime: { ...state.runtime, last_tick: now.toISOString() },
  } as State);
  return { body: next };
}

/** 小憩醒来：按休息时长折算恢复体力、退掉疲劳；饱腹不变。 */
export async function recoverBodyFromRest(
  fs: FileSystemPort,
  homeDir: string,
  factor: number,
  now: Date = new Date(),
): Promise<{ body: BodyState }> {
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
  const f = Math.max(0, Math.min(1, factor));
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const body: BodyState = state.body ?? {
    stamina: 0.5,
    fullness: 0.7,
    fatigue: 0.1,
    since: now.toISOString(),
  };
  const next: BodyState = {
    stamina: clamp01(body.stamina + 0.32 * f),
    fullness: body.fullness,
    fatigue: clamp01(body.fatigue - 0.60 * f),
    since: now.toISOString(),
  };
  await store.save({
    ...state,
    body: next,
    runtime: { ...state.runtime, last_tick: now.toISOString() },
  } as State);
  return { body: next };
}

/** 晕厥醒来：体力回来、疲劳退掉、两小时没吃东西肚子空一点。 */
export async function recoverBodyFromFaint(
  fs: FileSystemPort,
  homeDir: string,
  now: Date = new Date(),
): Promise<{ body: BodyState }> {
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const body: BodyState = state.body ?? {
    stamina: 0.5,
    fullness: 0.7,
    fatigue: 0.1,
    since: now.toISOString(),
  };
  const next: BodyState = {
    stamina: clamp01(body.stamina + 0.35),
    fullness: clamp01(body.fullness - 0.1),
    fatigue: clamp01(body.fatigue - 0.35),
    since: now.toISOString(),
  };
  await store.save({
    ...state,
    body: next,
    runtime: { ...state.runtime, last_tick: now.toISOString() },
  } as State);
  return { body: next };
}
