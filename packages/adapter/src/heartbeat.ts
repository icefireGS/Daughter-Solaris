/**
 * 心跳：分两层，省 token。
 *
 *   快 tick（默认 1 分钟）  只更新状态——情绪衰减、饥饿、时间。**不思考**。
 *   慢 wake（阈值触发）     状态到了某个地步，才叫醒她真的想一轮。
 *
 * 平静的时候没有要思考的事，醒来就是浪费。所以她睡着的时候，
 * 心跳只是在"过日子"，不是"在想事情"。
 */

export interface AgentLike {
  session: unknown;
  status?: string;
  followup(message: unknown): void;
}

export interface HeartbeatHost {
  agents?: { roots(): AgentLike[] };
  sessions?: { flush(session: unknown): Promise<boolean> };
  /** 由宿主注入：构造一条 source.kind 为 "schedule" 的用户消息。 */
  makeUserMessage?: (text: string) => unknown;
  logger?: { warn(message: string): void };
}

export interface HeartbeatOptions {
  /** 初次启动时视为'上次唤醒'的时间（重载/重启后冷却不归零）。 */
  initialLastWake?: number;
  /** 状态 tick 间隔，默认 60 秒。**不调模型**。 */
  tickMs?: number;
  /** 两次"叫醒"之间至少隔多久，默认 15 分钟。 */
  wakeCooldownMs?: number;
  /** tick 时做事：推进情绪、身体、时间。不要调模型。 */
  onTick?: () => void | Promise<void>;
  /** 值不值得叫醒她。返回 true 才进入思考。 */
  shouldWake?: () => boolean | Promise<boolean>;
  /** 叫醒时的状态事实。 */
  facts?: () => string | Promise<string>;
  /** 心跳提示语。 */
  prompt?: (facts: string) => string;
  /** 用宿主的定时器（Cordis 的 ctx.interval）而不是全局 setInterval。 */
  arm?: (run: () => void, ms: number) => () => void;
  /** 诊断：每次 wake 判定后回调（成功/跳过原因）。 */
  onWake?: (ok: boolean, reason: string) => void;
  /** 只叫醒这个 agent（按标题挑她的专属会话）。不给就用第一个。 */
  isTarget?: (agent: AgentLike) => boolean | Promise<boolean>;
}

export interface HeartbeatHandle {
  stop(): void;
  /** 只走状态 tick（测试用）。 */
  tick(): Promise<void>;
  /** 走一次"要不要叫醒"的判断（测试用）。 */
  wake(): Promise<boolean>;
}

const DEFAULT_TICK = 60_000;
const DEFAULT_COOLDOWN = 15 * 60_000;

export function defaultPrompt(facts: string): string {
  return [
    "（没有人跟你说话。这是你自己待着的时间。）",
    facts.trim(),
    "",
    "你可以想一想：要不要翻翻以前的事，要不要做点什么，或者就这样待着。",
    "想找他说话，就直接说；不想说也没关系。",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function intervalFromEnv(name: string, fallback: number): number {
  const fromEnv = Number(process.env[name] ?? "");
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : fallback;
}

export function startHeartbeat(host: HeartbeatHost, options: HeartbeatOptions = {}): HeartbeatHandle {
  const tickMs = options.tickMs ?? intervalFromEnv("SOLARIS_HEARTBEAT_MS", DEFAULT_TICK);
  const cooldown = options.wakeCooldownMs ?? intervalFromEnv("SOLARIS_WAKE_MS", DEFAULT_COOLDOWN);
  const prompt = options.prompt ?? defaultPrompt;

  let lastWake = options.initialLastWake ?? 0;
  let running = false;

  const tick = async (): Promise<void> => {
    try {
      await options.onTick?.();
    } catch (error) {
      host.logger?.warn(`heartbeat tick: ${String(error).slice(0, 200)}`);
    }
  };

  const wake = async (): Promise<boolean> => {
    try {
    if (running) return false;
    if (Date.now() - lastWake < cooldown) return false;
    if (host.agents === undefined || host.sessions === undefined || host.makeUserMessage === undefined) {
      return false;
    }

    const worth = options.shouldWake === undefined ? false : await options.shouldWake();
    if (!worth) {
      options.onWake?.(false, "below-threshold");
      return false;
    }

    let agent: AgentLike | undefined;
    if (options.isTarget === undefined) {
      agent = host.agents.roots()[0];
    } else {
      for (const candidate of host.agents.roots()) {
        if (await options.isTarget(candidate)) {
          agent = candidate;
          break;
        }
      }
    }
    if (agent === undefined) {
      options.onWake?.(false, "no-target");
      return false;
    }

    running = true;
    try {
      const facts = options.facts === undefined ? "" : ((await options.facts()) ?? "");
      agent.followup(host.makeUserMessage(prompt(facts)));
      await host.sessions.flush(agent.session).catch(() => false);
      lastWake = Date.now();
      options.onWake?.(true, "sent");
      return true;
    } catch (error) {
      host.logger?.warn(`heartbeat wake: ${String(error).slice(0, 200)}`);
      return false;
    } finally {
      running = false;
    }
    } catch (error) {
      options.onWake?.(false, `threw:${String(error).slice(0, 80)}`);
      return false;
    }
  };

  options.onWake?.(false, `timer-armed:${tickMs}`);

  const runner = (): void => {
    void (async () => {
      try {
        await tick();
      } catch (error) {
        options.onWake?.(false, `tick-threw:${String(error).slice(0, 80)}`);
      }
      try {
        options.onWake?.(false, "tick");
        await wake();
      } catch (error) {
        options.onWake?.(false, `wake-threw:${String(error).slice(0, 80)}`);
      }
    })();
  };
  const stopArming = options.arm === undefined
    ? (() => {
        const t = setInterval(runner, tickMs);
        (t as unknown as { unref?: () => void }).unref?.();
        return () => clearInterval(t);
      })()
    : options.arm(runner, tickMs);

  return {
    stop: () => {
      stopArming();
    },
    tick,
    wake,
  };
}
