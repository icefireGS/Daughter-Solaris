import { MigrationRegistry, STATE_SCHEMA_VERSION, isoZoned, type State } from "@daughter/contracts";
import type { Observation } from "@daughter/core";
import { StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 她手头在做什么。
 *
 * 出生时写的是"刚到这里，还在看"——那句话不能一直用到地老天荒。
 * 她看见了什么，就该在做什么；做过的事变了，说出来才不像背台词。
 *
 * **只写真的**：观察到了才改，没观察到就保持原样。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

/** 观察 → 她手头在做的事。返回 null = 这次不用改。 */
export function doingFrom(observation: Observation, app: string | null): string | null {
  const clip = (text: string): string =>
    // doing.current 上限 80 字符，超一个字整次观察都会被拒掉——
    // 那就等于她瞎了。宁可截断。
    text.length <= 78 ? text : `${text.slice(0, 78)}…`;

  switch (observation.kind) {
    case "focus": {
      if (app === null) return "在看这台电脑";

      // 有标题的时候，她知道得具体一点：不只是"在用 chrome"，而是"在看什么"。
      const title = observation.title?.trim() ?? "";
      return clip(title === "" ? `在看爸用 ${app}` : `在看爸用 ${app}（${title}）`);
    }
    case "away":
      return "爸不在，我在发呆";
    case "other":
      return "爸在做别的事";
    default:
      return null;
  }
}

export interface NoteActivityResult {
  changed: boolean;
  doing: string;
}

/** 更新 `doing.current`。**只在真的变了的时候写盘。** */
export async function noteActivity(
  fs: FileSystemPort,
  homeDir: string,
  doing: string,
  now: Date = new Date(),
  timezone = "Asia/Shanghai",
): Promise<NoteActivityResult> {
  const store = new StateStore(fs, homePath(homeDir, HOME_PATHS.state), STATE_REGISTRY);
  const { state } = await store.load();

  if (state.doing.current.trim() === doing.trim()) {
    return { changed: false, doing: state.doing.current };
  }

  const next: State = {
    ...state,
    doing: { current: doing, since: isoZoned(now, timezone) },
  };
  await store.save(next);

  return { changed: true, doing };
}
