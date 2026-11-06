import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  isoZoned,
  type NeedState,
} from "@daughter/contracts";
import { addNeed, ageNeeds, fulfilNeed, type NeedSeed } from "@daughter/core";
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
