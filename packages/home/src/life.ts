import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  isoZoned,
  type State,
} from "@daughter/contracts";
import {
  classifyGap,
  describeTick,
  decayMood,
  perceiveGap,
  wakeSentence,
  type GapInfo,
  type SleepKind,
} from "@daughter/core";
import { NEGLECT_WARMTH } from "@daughter/core";
import { appendEventSafe } from "./event-id.js";
import { EventLog, StateStore, withFileLock, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 她的生命周期：醒、跳、睡。
 *
 * 三条铁律：
 * 1. **睡着的时候没有生活。** 醒来不补算漏掉的跳数——那会让她编故事。
 * 2. **每次跳都落一条 `tick`**，所以 `log/` 里有一个真实的洞。
 * 3. **正常退出写 `last_slept`**；没写成功 = 下次按"断了"处理。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export interface LifeOptions {
  homeDir: string;
  now?: Date;
  timezone?: string;
  /** 超过这么久没动，算"断了一截"。默认 30 天。 */
  maxGapDays?: number;
  /** 软睡阈值。 */
  idleSleepHours?: number;
}

export interface WakeResult {
  info: GapInfo;
  sentence: string;
  sleepEventId: string | null;
  wakeEventId: string;
}

export interface TickResult {
  ticked: boolean;
  eventId: string | null;
  /** 这一跳的时长（毫秒），给调用方判断要不要停。 */
  gapMs: number;
}

export async function openEyes(
  fs: FileSystemPort,
  options: LifeOptions,
): Promise<WakeResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const store = new StateStore(fs, homePath(options.homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  const events = await log.readAll();

  // 从来没醒过 = 刚出生。哪怕 last_tick 有值（出生时写的），也不该算"断了"。
  const everWoke = events.some((event) => event.type === "wake");

  const info = everWoke
    ? classifyGap({
        lastTick: state.runtime.last_tick ?? null,
        lastSlept: state.runtime.last_slept,
        now,
        maxGapDays: options.maxGapDays ?? 30,
      })
    : { kind: "fresh" as const, gapMs: 0, perceived: perceiveGap(0) };

  const ts = isoZoned(now, timezone);

  const sleepEventId =
    info.kind === "fresh"
      ? null
      : await appendEvent(fs, log, now, timezone, "sleep", {
          kind: sleepKindOf(info.kind),
          gap_ms: info.gapMs,
        });

  const wakeEventId = await appendEvent(fs, log, now, timezone, "wake", {
    gap_ms: info.gapMs,
    perceived: info.perceived,
  });

  const woke: State = {
    ...state,
    runtime: {
      ...state.runtime,
      last_wake: ts,
      last_tick: ts,
      last_slept: null,
    },
  };

  // 冷落：很久没说话，关系会淡。
  // 退得慢（每天 0.02），因为"你一天没理我"不该让她立刻疏远你。
  if (info.kind !== "fresh") {
    const talked = Date.parse(state.runtime.last_talk ?? "");
    const quietDays = Number.isFinite(talked) ? (now.getTime() - talked) / 86_400_000 : 0;
    if (quietDays >= 1) {
      // **直接算进这一份快照**，不要另起一次读-改-写：
      // 否则后面的 store.save(woke) 会用旧快照把它盖掉（真发生过）。
      const current = woke.relations_summary.father?.warmth ?? 0.5;
      const next = Math.max(0, Math.min(1, current - Math.min(quietDays, 7) * NEGLECT_WARMTH));
      woke.relations_summary = {
        ...woke.relations_summary,
        father: {
          warmth: next,
          last: woke.relations_summary.father?.last ?? isoZoned(now, timezone).slice(0, 10),
        },
      };
    }
  }

  // 保存前再读一次：她睁眼这会儿，可能正好有人跟她说话（last_talk 由别处写）。
  // 直接存旧快照会把那句话的痕迹抹掉。
  // 和 touchTalk 共用同一把锁：读和写之间不能有别人插进来
  await withFileLock(homePath(options.homeDir, HOME_PATHS.state), async () => {
    await store.save(await withFreshTalk(store, woke));
  });

  return { info, sentence: wakeSentence(info), sleepEventId, wakeEventId };
}

export async function tickLife(
  fs: FileSystemPort,
  options: LifeOptions,
): Promise<TickResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const store = new StateStore(fs, homePath(options.homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const lastTick = Date.parse(state.runtime.last_tick ?? "");
  const gapMs = Number.isFinite(lastTick) ? now.getTime() - lastTick : 0;

  // 打盹看的是"多久没人跟她说话"，**不是**"多久没跳"。
  // 看心跳的话每次心跳都会重置它，她永远不会睡——违背 §6.9。
  // 没人说过话时用 last_wake：心跳会自己刷新，用它做基准就永远不会打盹
  const lastTalkRaw =
    state.runtime.last_talk ?? state.runtime.last_wake ?? state.runtime.last_tick ?? "";
  const lastTalk = Date.parse(lastTalkRaw);
  const quietMs = Number.isFinite(lastTalk) ? now.getTime() - lastTalk : gapMs;

  const idleSleepHours = options.idleSleepHours ?? 3;
  const sleeping = quietMs > idleSleepHours * 3600_000;

  if (sleeping) {
    return { ticked: false, eventId: null, gapMs: quietMs };
  }

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  const eventId = await appendEvent(fs, log, now, timezone, "tick", {
    what: describeTick(now, state.doing.current, timezone),
  });

  const since = Date.parse(state.mood.since ?? "");
  const decayed = decayMood({
    valence: state.mood.valence,
    energy: state.mood.energy,
    since: Number.isFinite(since) ? new Date(since) : null,
    now,
  });

  const next: State = {
    ...state,
    mood: {
      ...state.mood,
      valence: decayed.valence,
      energy: decayed.energy,
      since: isoZoned(now, timezone),
    },
    runtime: { ...state.runtime, last_tick: isoZoned(now, timezone) },
  };

  await store.save(next);

  return { ticked: true, eventId, gapMs };
}

/**
 * 有人跟她说话了。
 *
 * 只更新 `last_talk` —— 打盹的判据。不写事件：谁说了什么由端口负责记。
 */
export async function touchTalk(
  fs: FileSystemPort,
  options: LifeOptions,
): Promise<void> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const path = homePath(options.homeDir, HOME_PATHS.state);
  // 读-改-写必须在锁里：不然另一处同时写就会把 this 次覆盖掉
  await withFileLock(path, async () => {
    const store = new StateStore(fs, path, STATE_REGISTRY);
    if (!(await store.exists())) return;
    const { state } = await store.load();
    await store.save({
      ...state,
      runtime: { ...state.runtime, last_talk: isoZoned(now, timezone) },
    });
  });
}

/** 正常退出：写遗嘱。**尽力而为**——5 秒预算，可能来不及。 */
export async function closeEyes(
  fs: FileSystemPort,
  options: LifeOptions,
): Promise<void> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const store = new StateStore(fs, homePath(options.homeDir, HOME_PATHS.state), STATE_REGISTRY);
  if (!(await store.exists())) return;

  const { state } = await store.load();
  const next: State = {
    ...state,
    runtime: { ...state.runtime, last_slept: isoZoned(now, timezone) },
  };

  await store.save(next);
}

/** 软睡：把"打盹"记下来。不写状态，只落事件。 */
export async function recordNap(
  fs: FileSystemPort,
  options: LifeOptions & { gapMs: number },
): Promise<void> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  await appendEvent(fs, log, now, timezone, "sleep", {
    kind: "nap",
    gap_ms: options.gapMs,
  });
}

/** 给 `status` 用：现在是不是睡着、睡了多久。 */
export function describeIdle(lastTick: string | null, now: Date, idleSleepHours: number): string {
  const parsed = lastTick === null ? Number.NaN : Date.parse(lastTick);
  if (!Number.isFinite(parsed)) return "没有心跳";

  const gap = now.getTime() - parsed;
  if (gap > idleSleepHours * 3600_000) return `睡着（${perceiveGap(gap)}）`;
  return `醒着（上次心跳 ${perceiveGap(gap)}前）`;
}

function sleepKindOf(kind: GapInfo["kind"]): SleepKind {
  return kind === "fresh" ? "nap" : kind;
}

async function appendEvent(
  fs: FileSystemPort,
  log: EventLog,
  now: Date,
  timezone: string,
  type: "tick" | "wake" | "sleep",
  data: Record<string, unknown>,
): Promise<string> {
  // 走安全入口：每次重读链尾，避免和别的写入者分叉
  return appendEventSafe(fs, log.path, { now, timezone }, (id, ts) => ({
    v: 1,
    id,
    ts,
    type,
    source: "system",
    data,
  }));
}

/** 把磁盘上更新、而快照里没有的 runtime 字段合并进来。 */
async function withFreshTalk(
  store: StateStore,
  snapshot: State,
): Promise<State> {
  try {
    const { state: fresh } = await store.load();

    // 快照是"睁眼前"读的；这期间别人可能写了 last_talk / last_inbound / last_words。
    // 只补**快照里没有的**字段，不覆盖它自己算出来的值。
    const merged: Record<string, unknown> = { ...snapshot.runtime };
    let changed = false;
    for (const [key, value] of Object.entries(fresh.runtime as unknown as Record<string, unknown>)) {
      if (value === undefined) continue;
      if (merged[key] === undefined) {
        merged[key] = value;
        changed = true;
      }
    }
    if (!changed) return snapshot;
    return { ...snapshot, runtime: merged as unknown as typeof snapshot.runtime };
  } catch {
    return snapshot;
  }
}
