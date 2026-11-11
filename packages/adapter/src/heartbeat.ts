/**
 * 心跳：没人跟她说话时，也让她自己想一想。
 *
 * 以前这件事在 standalone 的 runtime 里做，但那里**只更新数值、不进入思考**。
 * 接进 DSH 之后，心跳变成真的"发起一轮"：
 *
 *   定时器 → 把一条"此刻的事实"塞进她的会话 → agent loop think
 *
 * 她可以借此：翻记忆、看东西、主动找爸说话——或者什么都不做。
 * 我们只提供状态事实，不替她决定。
 *
 * 依赖宿主的三样东西（都由 DSH 提供，形状见 HeartbeatHost）：
 *   agents.roots()            拿到她的 agent
 *   sessions.flush(session)   持久化确认
 *   createUserMessage(text)   构造一条用户消息（带 source 标记）
 */

export interface AgentLike {
  session: unknown;
  status?: string;
  followup(message: unknown): void;
}

export interface HeartbeatHost {
  agents?: {
    roots(): AgentLike[];
  };
  sessions?: {
    flush(session: unknown): Promise<boolean>;
  };
  /** 由宿主注入：构造一条 source.kind 为 "schedule" 的用户消息。 */
  makeUserMessage?: (text: string) => unknown;
  logger?: { warn(message: string): void };
  /** 每轮心跳时取一次"此刻的事实"（情绪、时间、他在做什么）。 */
  facts?: () => string | Promise<string>;
}

export interface HeartbeatOptions {
  /** 间隔，默认 15 分钟。太密烧钱。 */
  intervalMs?: number;
  /** 心跳提示语。不给就用默认。 */
  prompt?: (facts: string) => string;
}

export interface HeartbeatHandle {
  stop(): void;
  /** 手动触发一次（测试用）。 */
  tick(): Promise<void>;
}

const DEFAULT_INTERVAL = 15 * 60_000;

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

/**
 * 起一个心跳。宿主缺 agents/sessions/makeUserMessage 就静默不跑——
 * 宁可不跳，也不要半死不活地报错。
 */
export function startHeartbeat(host: HeartbeatHost, options: HeartbeatOptions = {}): HeartbeatHandle {
  // 测试时用 SOLARIS_HEARTBEAT_MS 缩短间隔，不然要等 15 分钟
  const fromEnv = Number(process.env.SOLARIS_HEARTBEAT_MS ?? "");
  const interval = options.intervalMs ?? (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_INTERVAL);
  const prompt = options.prompt ?? defaultPrompt;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  const runOnce = async (): Promise<void> => {
    if (running) return;
    if (host.agents === undefined || host.sessions === undefined || host.makeUserMessage === undefined) return;

    const agent = host.agents.roots()[0];
    if (agent === undefined) return;

    running = true;
    try {
      const facts = host.facts === undefined ? "" : ((await host.facts()) ?? "");
      const message = host.makeUserMessage(prompt(facts));
      agent.followup(message);
      await host.sessions.flush(agent.session).catch(() => false);
    } catch (error) {
      host.logger?.warn(`heartbeat: ${String(error).slice(0, 200)}`);
    } finally {
      running = false;
    }
  };

  timer = setInterval(() => {
    void runOnce();
  }, interval);
  (timer as unknown as { unref?: () => void }).unref?.();

  return {
    stop: () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
    tick: runOnce,
  };
}
