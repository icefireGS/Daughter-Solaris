import {
  MAX_RELATIONS_SUMMARY,
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  isoZoned,
  type State,
} from "@daughter/contracts";
import { bumpWarmth, clampWarmth } from "@daughter/core";
import { readEntities } from "./entities.js";
import { StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 让关系真的动起来。
 *
 * 之前 `relations_summary.father.warmth = 0.7` 是个死数字——
 * 写进档案以后从来不变。那样的"亲近"只是设定，不是关系。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export interface RelationTouch {
  person: string;
  delta: number;
  now?: Date;
  timezone?: string;
}

export interface RelationResult {
  before: number;
  after: number;
  changed: boolean;
}

export async function touchRelation(
  fs: FileSystemPort,
  homeDir: string,
  touch: RelationTouch,
): Promise<RelationResult> {
  const timezone = touch.timezone ?? "Asia/Shanghai";
  const now = touch.now ?? new Date();

  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const existing = state.relations_summary[touch.person];
  const before = clampWarmth(existing?.warmth ?? 0.5);
  const after = bumpWarmth(before, touch.delta);

  if (Math.abs(after - before) < 1e-6) {
    return { before, after, changed: false };
  }

  const nextSummary: State["relations_summary"] = {
    ...state.relations_summary,
    [touch.person]: {
      warmth: after,
      last: isoZoned(now, timezone),
    },
  };
  const keys = Object.keys(nextSummary);
  if (keys.length > MAX_RELATIONS_SUMMARY) {
    const evictable = keys
      .filter((k) => k !== "father" && k !== touch.person)
      .sort((a, b) => {
        const ta = Date.parse(nextSummary[a]?.last ?? "") || 0;
        const tb = Date.parse(nextSummary[b]?.last ?? "") || 0;
        return ta - tb;
      });
    while (Object.keys(nextSummary).length > MAX_RELATIONS_SUMMARY && evictable.length > 0) {
      const victim = evictable.shift();
      if (victim !== undefined) delete nextSummary[victim];
    }
  }
  const next: State = {
    ...state,
    relations_summary: nextSummary,
  };
  await store.save(next);

  return { before, after, changed: true };
}

/**
 * 冷落：超过一天没说话，退一点。
 *
 * 退得很慢（每天 0.02），因为"你一天没理我"不该让她立刻疏远你。
 * 但一直不理，是真的会淡。
 */
export async function decayRelation(
  fs: FileSystemPort,
  homeDir: string,
  person: string,
  delta: number,
  now: Date = new Date(),
  timezone = "Asia/Shanghai",
): Promise<RelationResult> {
  return touchRelation(fs, homeDir, { person, delta, now, timezone });
}

/** 按 QQ 号或微信 ID 找实体的亲密度：找不到就回中性 0.5。 */
export async function warmthForUser(
  fs: FileSystemPort,
  homeDir: string,
  userId: string,
): Promise<number> {
  const entities = await readEntities(fs, homeDir).catch(() => []);
  const target = String(userId);
  const entity = entities.find(
    (item) =>
      String(item.identity?.qq ?? "") === target ||
      (item.accounts ?? []).some((acc) => String(acc.id) === target),
  );
  if (entity === undefined) return 0.5;
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const summary = state.relations_summary;
  const candidateNames = [
    ...(entity.preferred ? [entity.preferred] : []),
    ...entity.names,
  ];
  const keys = candidateNames.some((name) => /爸|父亲/.test(name))
    ? ["father", ...candidateNames]
    : candidateNames;
  for (const key of keys) {
    const warmth = summary[key]?.warmth;
    if (typeof warmth === "number") return clampWarmth(warmth);
  }
  return 0.5;
}

/** 只看不写：她现在跟这个人多近。 */
export async function readWarmth(
  fs: FileSystemPort,
  homeDir: string,
  person: string,
): Promise<number> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  return clampWarmth(state.relations_summary[person]?.warmth ?? 0.5);
}


/** 一天一次的关系衰减：超过 24 小时没联系的人，亲近感才慢慢回到中立。 */
export async function decayRelationsDaily(
  fs: FileSystemPort,
  homeDir: string,
  now: Date = new Date(),
): Promise<{ decayed: string[] }> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();
  const summary = { ...state.relations_summary };
  const decayed: string[] = [];
  const DAY_MS = 24 * 60 * 60 * 1000;

  for (const [person, relation] of Object.entries(summary)) {
    const lastMs = Date.parse(relation.last ?? "");
    if (Number.isFinite(lastMs) && now.getTime() - lastMs < DAY_MS) continue;
    const warmth = clampWarmth(relation.warmth ?? 0.5);
    const delta = (0.5 - warmth) * 0.05;
    if (Math.abs(delta) < 1e-4) continue;
    summary[person] = { ...relation, warmth: clampWarmth(warmth + delta) };
    decayed.push(person);
  }

  if (decayed.length === 0) return { decayed };
  await store.save({ ...state, relations_summary: summary } as State);
  return { decayed };
}
