import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  isoZoned,
  type NeedState,
} from "@daughter/contracts";
import { addNeed, ageNeeds, fulfilNeed, missHim, type NeedSeed } from "@daughter/core";
import { StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 把"想要"写进她的档案。
 *
 * 只增不减的账本不是生活。她要的东西会被满足、会被放下、
 * 也会因为一直没人管而变得越来越急。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export async function readNeeds(
  fs: FileSystemPort,
  homeDir: string,
): Promise<NeedState[]> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  return state.needs;
}

export async function addWant(
  fs: FileSystemPort,
  homeDir: string,
  seed: NeedSeed,
): Promise<NeedState[]> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const next = addNeed(state.needs, seed) as NeedState[];
  if (next.length === state.needs.length && state.needs.every((n, i) => n.what === next[i]?.what)) {
    return state.needs;
  }

  await store.save({ ...state, needs: next });
  return next;
}

export async function dropWant(
  fs: FileSystemPort,
  homeDir: string,
  what: string,
): Promise<NeedState[]> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const next = fulfilNeed(state.needs, what);
  if (next.length === state.needs.length) return state.needs;

  await store.save({ ...state, needs: next });
  return next;
}

/**
 * 每天把没被满足的需求催老一天。
 *
 * `day` 记在状态里：同一天跑两次不会催两次。
 */
export async function ageWants(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
  timezone = "Asia/Shanghai",
): Promise<{ aged: boolean; needs: NeedState[] }> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const today = isoZoned(now, timezone).slice(0, 10);
  const marker = state.needs_day;

  if (marker === today) return { aged: false, needs: state.needs };
  if (state.needs.length === 0) {
    await store.save({ ...state, needs_day: today });
    return { aged: false, needs: [] };
  }

  const aged = ageNeeds(state.needs, 1) as NeedState[];
  await store.save({ ...state, needs: aged, needs_day: today });

  return { aged: true, needs: aged };
}

/**
 * 太久没人说话 → 她开始想他。
 *
 * 这是"想"这条路的**唯一入口**：以前 `missHim` 在核心里写好了，
 * 但没有任何地方调用它——她有想念的能力，却永远不会想。
 *
 * 关键：念头带着"已经想了多久"出生。静了三天才想到找你，
 * 那不是"刚想到"，是"想了三天"。
 */
export async function missIfQuiet(
  fs: FileSystemPort,
  homeDir: string,
  options: { afterHours?: number; now?: Date } = {},
): Promise<NeedState[]> {
  const afterHours = options.afterHours ?? 8;
  const now = options.now ?? new Date();

  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const lastSeen = Date.parse(state.runtime.last_talk ?? state.runtime.last_wake ?? "");
  if (!Number.isFinite(lastSeen)) return state.needs;

  const quietHours = (now.getTime() - lastSeen) / 3_600_000;
  if (quietHours < afterHours) return state.needs;

  const days = Math.floor(quietHours / 24);
  const added = addNeed(state.needs, missHim(new Date(lastSeen).toISOString()), days);

  // 已经有了这条：让它的"等了多久"跟着静默时长走，而不是停在被创建的那天。
  const next = added.map((need) =>
    need.what === "想跟爸说说话" && need.unmet_days < days
      ? { ...need, unmet_days: days }
      : need,
  );

  const unchanged =
    next.length === state.needs.length &&
    next.every((need, index) => need.unmet_days === state.needs[index]?.unmet_days);
  if (unchanged) return state.needs;

  await store.save({ ...state, needs: next as NeedState[] });
  return next as NeedState[];
}
