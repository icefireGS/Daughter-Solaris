import { MigrationRegistry, STATE_SCHEMA_VERSION, isoZoned, type State } from "@daughter/contracts";
import {
  appraise,
  appraiseSelf,
  expireFeelings,
  type Appraisal,
  type Mood,
} from "@daughter/core";
import { StateStore, type FileSystemPort } from "@daughter/state";
import { appendEventSafe } from "./event-id.js";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 把情绪写进她的档案。
 *
 * 评价由系统根据**真发生了什么事**算出来，不由她在回复里自报——
 * 自报是表演，事件推出来的才是感受。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

function currentMood(state: State): Mood {
  return {
    valence: state.mood.valence,
    energy: state.mood.energy,
    labels: state.mood.labels,
  };
}

export interface AppraiseOptions {
  now?: Date;
  timezone?: string;
}

export interface AppraiseResult {
  changed: boolean;
  mood: Mood;
}

/** 她心情变了的时候，旧的那一笔要留下——不然写过"委屈"，下次就没了。 */
export async function feel(
  fs: FileSystemPort,
  homeDir: string,
  appraisal: Appraisal,
  options: AppraiseOptions = {},
): Promise<AppraiseResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const next = appraise(currentMood(state), appraisal);
  const changed =
    Math.abs(next.valence - state.mood.valence) > 1e-6 ||
    Math.abs(next.energy - state.mood.energy) > 1e-6 ||
    next.labels.join("|") !== state.mood.labels.join("|");

  if (!changed) return { changed: false, mood: next };

  // 她自己写过的情绪（<心里>）要留下历史——当前状态会被覆盖，
  // 但"我那天觉得委屈"不能就那么没了。
  const written = next.labels.filter(
    (label) => label.trim() !== "" && !state.mood.labels.includes(label),
  );
  if (written.length > 0) {
    await appendEventSafe(
      fs,
      `${homeDir}/memory/events.ndjson`,
      { now, timezone },
      (id, ts) => ({
        v: 1,
        id,
        ts,
        type: "note",
        data: { kind: "felt", what: written.join("、") },
      }),
    ).catch(() => undefined);
  }

  await store.save({
    ...state,
    mood: {
      valence: next.valence,
      energy: next.energy,
      labels: [...next.labels],
      since: isoZoned(now, timezone),
      labels_at: isoZoned(now, timezone),
    },
  } as State);

  return { changed: true, mood: next };
}

/** 每次心跳让情绪淡一点。情绪不该挂一天。 */
export async function settleMood(
  fs: FileSystemPort,
  homeDir: string,
  now: Date = new Date(),
): Promise<{ changed: boolean; mood: Mood }> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const next = expireFeelings(currentMood(state), {
    now,
    labelsAt: state.mood.labels_at ?? null,
  });

  const changed =
    next.labels.length !== state.mood.labels.length ||
    Math.abs(next.valence - state.mood.valence) > 1e-6;

  if (!changed) return { changed: false, mood: next };

  await store.save({
    ...state,
    mood: {
      valence: next.valence,
      energy: next.energy,
      labels: [...next.labels],
      since: state.mood.since,
    },
  } as State);

  return { changed: true, mood: next };
}

/**
 * 孤独：多久没说话了。
 *
 * 一天只判一次（用 runtime.last_lonely 记日期），
 * 不然每个心跳都会给她加一层闷。
 */
export async function feelLonelyIfQuiet(
  fs: FileSystemPort,
  homeDir: string,
  quietHours: number,
  options: AppraiseOptions = {},
): Promise<{ lonely: boolean }> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const today = isoZoned(now, timezone).slice(0, 10);
  const marked = (state.runtime as { last_lonely?: string }).last_lonely;
  if (marked === today) return { lonely: false };

  const lastTalk = Date.parse(state.runtime.last_talk ?? state.runtime.last_wake ?? "");
  if (!Number.isFinite(lastTalk)) return { lonely: false };

  const quiet = (now.getTime() - lastTalk) / 3_600_000;
  if (quiet < quietHours) return { lonely: false };

  const next = appraise(currentMood(state), { kind: "lonely" });

  await store.save({
    ...state,
    mood: {
      valence: next.valence,
      energy: next.energy,
      labels: [...next.labels],
      since: isoZoned(now, timezone),
      labels_at: isoZoned(now, timezone),
    },
    runtime: { ...state.runtime, last_lonely: today },
  } as State);

  return { lonely: true };
}

/** 只看不写：她现在什么心情。 */
export async function readMood(
  fs: FileSystemPort,
  homeDir: string,
): Promise<Mood> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  return currentMood(state);
}

/**
 * 她自己的说法。
 *
 * 和 `feel()` 的区别：那个是**事实推出来的**，这个是**她承认的**。
 * 两者都算，但只有她自己说的，才是"关于她自己"的第一手材料。
 */
export async function feelSelf(
  fs: FileSystemPort,
  homeDir: string,
  feeling: string,
  options: AppraiseOptions = {},
): Promise<AppraiseResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const next = appraiseSelf(currentMood(state), feeling as never);
  const changed =
    Math.abs(next.valence - state.mood.valence) > 1e-6 ||
    next.labels.join("|") !== state.mood.labels.join("|");

  if (!changed) return { changed: false, mood: next };

  await store.save({
    ...state,
    mood: {
      valence: next.valence,
      energy: next.energy,
      labels: [...next.labels],
      since: isoZoned(now, timezone),
      labels_at: isoZoned(now, timezone),
    },
  } as State);

  return { changed: true, mood: next };
}
