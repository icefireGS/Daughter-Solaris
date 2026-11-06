import { homedir } from "node:os";
import { appendFile, mkdir } from "node:fs/promises";
import { registerMind, type HostContextLike } from "./register.js";
import type { Mind } from "./mind.js";

/**
 * Cordis 插件行。
 *
 * 宿主怎么找到它：profile 的 `cordis.patch.yml` 里 `insert: [{ id, name: "dsh-solaris/host" }]`。
 * Cordis 会 import 这个模块，读 `name` / `inject` / `apply`。
 */

export const name = "solaris-mind";

/** 暂时不注入任何服务：M0.5 只验证"能不能挂成宿主级单例"。 */
export const inject: string[] = [];

export interface MindPluginConfig {
  /** 她的家。默认 `$DAUGHTER_HOME` 或 `~/daughter`。 */
  homeDir?: string;
  /** 是否往 `log/host.ndjson` 写启动/关闭记录。默认 true。 */
  log?: boolean;
}

export function resolveHomeDir(config: MindPluginConfig): string {
  const fromConfig = config.homeDir?.trim();
  if (fromConfig !== undefined && fromConfig !== "") {
    return fromConfig.replace(/\\/g, "/").replace(/\/+$/, "");
  }
  const fromEnv = process.env["DAUGHTER_HOME"]?.trim();
  if (fromEnv !== undefined && fromEnv !== "") {
    return fromEnv.replace(/\\/g, "/").replace(/\/+$/, "");
  }
  return `${homedir().replace(/\\/g, "/").replace(/\/+$/, "")}/daughter`;
}

/**
 * 插件入口。
 *
 * 注意它是**同步**的：Cordis 的 apply 不该 await 长任务。
 * 日志写盘是 fire-and-forget，失败也不能让宿主起不来。
 */
export function apply(ctx: HostContextLike, config: MindPluginConfig = {}): Mind {
  const homeDir = resolveHomeDir(config);
  const shouldLog = config.log !== false;

  const writeHostLog = (event: string, mind: Mind): void => {
    if (!shouldLog) return;
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      event,
      instanceId: mind.instanceId,
      pid: process.pid,
      homeDir,
    });
    void mkdir(`${homeDir}/log`, { recursive: true })
      .then(() => appendFile(`${homeDir}/log/host.ndjson`, `${line}\n`, "utf8"))
      .catch(() => undefined);
  };

  return registerMind(ctx, {
    homeDir,
    onStart: (mind) => writeHostLog("host-start", mind),
    onDispose: (mind) => writeHostLog("host-dispose", mind),
  });
}
