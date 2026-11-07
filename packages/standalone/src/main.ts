import type { LlmPort } from "@daughter/llm";
import { createHttpLlm } from "@daughter/llm";
import {
  MouthQueue,
  connect,
  filterMissed,
  formatMissed,
  threadOf,
} from "@daughter/port-qq";
import { splitMessage } from "@daughter/core";
import {
  acquireLock,
  closeEyes,
  converse,
  forPrompt,
  lastInboundAt,
  listStickers,
  openEyes,
  pendingDiaryDay,
  pendingDreamDay,
  readBindings,
  readPrinciples,
  refreshLock,
  releaseLock,
  rememberAway,
  tickLife,
  touchInbound,
  writeDiary,
  writeDream,
} from "@daughter/home";
import { nodeFileSystem } from "@daughter/state";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

/**
 * 不开 DSH 也能跑。
 *
 * 她是**她的家 + 一个循环**：心跳、收发、做梦、写日记。
 * DSH 只是其中一个载体——它占三个 G，不该是唯一入口。
 *
 * 这个进程和 DSH 插件共用同一个家，靠单写者锁互斥：
 * 谁先起来谁跑，另一个会被拒绝。**不能同时跑。**
 */

export interface StandaloneConfig {
  homeDir: string;
  llm: { baseUrl: string; apiKey: string; model: string };
  qq: { url: string; token?: string; selfId?: string };
  tickMinutes: number;
  idleSleepHours: number;
  timezone: string;
}

interface RawConfig {
  llm?: { baseUrl?: string; apiKey?: string; model?: string };
  qq?: { url?: string; token?: string; selfId?: string };
  tickMinutes?: number;
  idleSleepHours?: number;
  timezone?: string;
}

export class StandaloneConfigError extends Error {
  override readonly name = "StandaloneConfigError";
}

/** 读 `~/daughter/standalone.json`。没有就直说缺什么。 */
export function loadConfig(homeDir: string): StandaloneConfig {
  const path = `${homeDir}/standalone.json`;
  if (!existsSync(path)) {
    throw new StandaloneConfigError(
      "缺 ~/daughter/standalone.json。独立运行要用你自己的模型凭据——DSH 的 token 不能复用（实测 401）。",
    );
  }

  const parsed = JSON.parse(readFileSync(path, "utf8")) as RawConfig;
  const apiKey = process.env.SOLARIS_LLM_KEY ?? parsed.llm?.apiKey ?? "";
  if (apiKey === "") {
    throw new StandaloneConfigError(
      "standalone.json 里没写 apiKey，也没有环境变量 SOLARIS_LLM_KEY。",
    );
  }

  return {
    homeDir,
    llm: {
      baseUrl: parsed.llm?.baseUrl ?? "https://api.deepseek.com",
      apiKey,
      model: parsed.llm?.model ?? "deepseek-chat",
    },
    qq: {
      url: parsed.qq?.url ?? "ws://127.0.0.1:3001",
      ...(parsed.qq?.token === undefined ? {} : { token: parsed.qq.token }),
      ...(parsed.qq?.selfId === undefined ? {} : { selfId: parsed.qq.selfId }),
    },
    tickMinutes: parsed.tickMinutes ?? 20,
    idleSleepHours: parsed.idleSleepHours ?? 3,
    timezone: parsed.timezone ?? "Asia/Shanghai",
  };
}

export interface ServeHandle {
  stop(): Promise<void>;
}

const log = (homeDir: string, file: string, payload: Record<string, unknown>): void => {
  try {
    appendFileSync(`${homeDir}/log/${file}`, `${JSON.stringify(payload)}\n`);
  } catch {
    // 日志写不进去不该让她停
  }
};

/** 跑起来。 */
export async function serve(config: StandaloneConfig): Promise<ServeHandle> {
  const fs = nodeFileSystem;
  const { homeDir } = config;
  const instanceId = `standalone-${process.pid}`;

  const lock = await acquireLock(fs, homeDir, { pid: process.pid, instanceId });
  if (!lock.acquired) {
    throw new Error(
      `她已经在一个进程里跑着了（pid ${lock.heldBy?.pid ?? "?"}）。两个同时跑会把家写坏。`,
    );
  }

  const llm: LlmPort = createHttpLlm({
    baseUrl: config.llm.baseUrl,
    apiKey: config.llm.apiKey,
    model: config.llm.model,
  });

  const mouth = new MouthQueue({ maxPending: 8 });
  const stickers = await listStickers(fs, homeDir);
  await openEyes(fs, { homeDir, timezone: config.timezone });

  const bindings = await readBindings(fs, homeDir);
  const fatherQq = bindings.father.qq[0];

  let stopping = false;

  const handle = connect({
    url: config.qq.url,
    ...(config.qq.token === undefined ? {} : { token: config.qq.token }),
    ...(config.qq.selfId === undefined ? {} : { selfId: config.qq.selfId }),
    onLog: (entry) => log(homeDir, "qq.ndjson", entry as Record<string, unknown>),
    onConnected: async () => {
      if (fatherQq === undefined) return;
      const since = await lastInboundAt(fs, homeDir);
      if (since === null) {
        await touchInbound(fs, homeDir).catch(() => undefined);
        return;
      }
      try {
        const response = (await handle.call("get_friend_msg_history", {
          user_id: Number(fatherQq),
          count: 20,
        })) as { data?: { messages?: unknown[] } };
        const raw = Array.isArray(response.data?.messages) ? response.data.messages : [];
        const missed = filterMissed(raw as never[], { sinceMs: since, fromUserId: fatherQq });
        const line = formatMissed(missed);
        if (line !== null) await rememberAway(fs, homeDir, line);
      } catch {
        // 补不到就算了，别挡着说话
      }
    },
    onMessage: async (message) => {
      if (stopping) return null;
      await touchInbound(fs, homeDir).catch(() => undefined);

      const principles = forPrompt(await readPrinciples(fs, homeDir));
      const fromFather = fatherQq !== undefined && message.userId === fatherQq;

      const answer = await mouth.enqueue({
        label: threadOf(message),
        run: () =>
          converse(fs, {
            homeDir,
            llm,
            input: {
              text: message.text,
              thread: threadOf(message),
              person: fromFather
                ? { name: "爸", relation: "father" as const }
                : { name: message.nickname ?? "一个不认识的人", relation: "stranger" as const },
              source: fromFather ? ("father" as const) : ("foreign" as const),
            },
            principles,
            ...(stickers.length === 0 ? {} : { stickers }),
          }),
      });

      if (answer === undefined || answer.silent) return null;

      const chunks = splitMessage(answer.reply);
      if (chunks.length > 1) {
        const [first, ...rest] = chunks;
        setTimeout(() => {
          for (const part of rest) handle.sendPrivate(message.userId, part);
        }, 800);
        return first ?? null;
      }
      return answer.reply;
    },
  });

  const tick = async (): Promise<void> => {
    if (stopping) return;
    await refreshLock(fs, homeDir, { pid: process.pid, instanceId }).catch(() => undefined);

    try {
      const result = await tickLife(fs, { homeDir, idleSleepHours: config.idleSleepHours });
      if (!result.ticked) return;

      const day = await pendingDiaryDay(fs, homeDir, new Date(), config.timezone);
      if (day !== null) await writeDiary(fs, { homeDir, llm, day, timezone: config.timezone });

      const dreamDay = await pendingDreamDay(fs, homeDir, new Date(), config.timezone);
      if (dreamDay !== null) {
        await writeDream(fs, {
          homeDir,
          llm,
          day: dreamDay,
          now: new Date(),
          timezone: config.timezone,
        });
      }
    } catch (error) {
      log(homeDir, "life-errors.ndjson", {
        ts: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const timer = setInterval(() => void tick(), Math.max(1, config.tickMinutes) * 60_000);
  timer.unref?.();

  log(homeDir, "host.ndjson", {
    ts: new Date().toISOString(),
    event: "standalone-start",
    pid: process.pid,
    model: config.llm.model,
  });

  return {
    async stop(): Promise<void> {
      stopping = true;
      clearInterval(timer);
      handle.stop();
      await closeEyes(fs, { homeDir, timezone: config.timezone }).catch(() => undefined);
      await releaseLock(fs, homeDir, instanceId).catch(() => undefined);
      log(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "standalone-stop" });
    },
  };
}
