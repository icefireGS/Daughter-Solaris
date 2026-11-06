import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  dateZoned,
  formatEventId,
  isoZoned,
  zonedParts,
  type CapabilityState,
  type CapabilityTier,
  type State,
} from "@daughter/contracts";
import { evaluatePromotion, nextTier } from "@daughter/core";
import { EventLog, StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 父亲的认可：给她升一档。
 *
 * 这是"两关"里的第二关。第一关是自动的——观察期满 + 零越权（`evaluatePromotion`）。
 * **给手本质上是信任，不是指标**，所以最后这一下必须是人按的。
 *
 * 刻意不做的事：不提供"直接设到 net"的捷径。一次只走一档。
 */

export class GrantError extends Error {
  override readonly name = "GrantError";
}

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export interface GrantOptions {
  homeDir: string;
  tier: CapabilityTier;
  now?: Date;
  timezone?: string;
  /** 观察期长度（天）。默认 7。 */
  watchDays?: number;
}

export interface GrantResult {
  from: CapabilityTier;
  to: CapabilityTier;
  eventId: string;
  watchUntil: string;
}

export async function grantCapability(
  fs: FileSystemPort,
  options: GrantOptions,
): Promise<GrantResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();
  const watchDays = options.watchDays ?? 7;

  const store = new StateStore(fs, homePath(options.homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  const current = state.capability?.tier ?? "none";
  const expected = current === "none" ? "home" : nextTier(current);

  if (options.tier !== expected) {
    throw new GrantError(
      `一次只升一档：现在 ${current}，下一步只能是 ${expected ?? "（已到顶）"}。` +
        "跳级给手，等于跳过了证明。",
    );
  }

  // 第一关：观察期与越权记录（第一档没有观察期，因为那是出生许可）
  if (state.capability !== undefined) {
    const check = evaluatePromotion(state.capability, now);
    if (!check.eligible) {
      throw new GrantError(`还不能升：${check.blockers.join("；")}`);
    }
  }

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  const birth = (await log.readAll())[0];
  const birthId = birth?.id ?? "ep:unknown";

  const id = formatEventId(zonedParts(now, timezone), await nextSeq(log, now, timezone));
  const ts = isoZoned(now, timezone);

  await log.append({
    v: 1,
    id,
    ts,
    type: "state_change",
    source: "father",
    data: {
      path: "capability.tier",
      from: current,
      to: options.tier,
      evidence: [birthId],
      by: "self",
      why: `父亲批准：${current} → ${options.tier}`,
    },
  });

  const watchUntil = dateZoned(
    new Date(now.getTime() + watchDays * 24 * 3600 * 1000),
    timezone,
  );

  const capability: CapabilityState = {
    tier: options.tier,
    since: dateZoned(now, timezone),
    evidence: [id],
    watch_until: watchUntil,
    granted_by: "father",
    violations: 0,
  };

  await store.save({ ...state, capability } as State);

  return { from: current, to: options.tier, eventId: id, watchUntil };
}

/** 同一秒内多条时递增序号。 */
async function nextSeq(log: EventLog, now: Date, timezone: string): Promise<number> {
  const prefix = formatEventId(zonedParts(now, timezone), 0).slice(0, -5);
  const existing = (await log.readAll()).filter((event) => event.id.startsWith(prefix));
  return existing.length;
}
