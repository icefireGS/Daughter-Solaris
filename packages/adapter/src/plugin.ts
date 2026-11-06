import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import {
  classifyWake,
  decideSummon,
  matchWake,
  renderPersona,
  type PersonaPerson,
} from "@daughter/core";
import type { State } from "@daughter/contracts";
import { registerMind, type HostContextLike } from "./register.js";
import { observePreStep, type PreStepPayload, type PreStepNext } from "./observe.js";
import { createPluginNotice, lastUserText, type HostMessage } from "./messages.js";
import type { Mind } from "./mind.js";

/**
 * Cordis 插件行。
 *
 * 宿主怎么找到它：profile 的 `cordis.patch.yml` 里 `insert: [{ id, name: "dsh-solaris/host" }]`。
 * Cordis 会 import 这个模块，读 `name` / `inject` / `apply`。
 */

export const name = "solaris-mind";

export const inject: string[] = [];

export type WakeMode = "observe" | "inject";

export interface MindPluginConfig {
  /** 她的家。默认 `$DAUGHTER_HOME` 或 `~/daughter`。 */
  homeDir?: string;
  /** 是否往 `log/host.ndjson` 写启动/关闭记录。默认 true。 */
  log?: boolean;
  /**
   * 门铃模式。
   * - `observe`（默认）：只认、只记，**不改任何东西**——用来确认宿主行为。
   * - `inject`：她会在自己的会话里得到人格段。
   */
  wake?: { mode?: WakeMode };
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

/** 一次写入失败不该影响任何人。 */
function appendLog(homeDir: string, file: string, line: unknown): void {
  void mkdir(`${homeDir}/log`, { recursive: true })
    .then(() => appendFile(`${homeDir}/log/${file}`, `${JSON.stringify(line)}\n`, "utf8"))
    .catch(() => undefined);
}

interface SessionRecord {
  wokenAt: string;
  kind: string;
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
  const mode: WakeMode = config.wake?.mode ?? "observe";

  /** 哪些会话是她的。**这是唯一的真相来源**——别的会话永远不在这里面。 */
  const hers = new Map<string, SessionRecord>();

  const writeHostLog = (event: string, mind: Mind): void => {
    if (!shouldLog) return;
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event,
      instanceId: mind.instanceId,
      pid: process.pid,
      homeDir,
    });
  };

  const mind = registerMind(ctx, {
    homeDir,
    onStart: (value) => writeHostLog("host-start", value),
    onDispose: (value) => writeHostLog("host-dispose", value),
  });

  observePreStep(ctx, async (payload: PreStepPayload, next: PreStepNext) => {
    const decision = await next();

    try {
      await handlePreStep(payload, decision);
    } catch (error) {
      appendLog(homeDir, "wake-errors.ndjson", {
        ts: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
      });
    }

    return decision;
  });

  async function handlePreStep(payload: PreStepPayload, decision: unknown): Promise<void> {
    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const text = lastUserText(messages);

    const sessionId = resolveSessionId(payload);
    const mentionsWake = /solaris/i.test(text);

    // 探针：只在有人提到她时记一笔，确认宿主的 payload 长什么样
    if (mentionsWake) {
      appendLog(homeDir, "prestep.ndjson", {
        ts: new Date().toISOString(),
        sessionId,
        turn: payload.turn ?? null,
        step: payload.step ?? null,
        payloadKeys: Object.keys(payload).sort(),
        agentKeys: payload.agent === undefined ? null : Object.keys(payload.agent as object).sort(),
        messages: messages.map((message) => describeMessage(message)),
        textPreview: text.slice(0, 120),
      });
    }

    if (hers.has(sessionId)) {
      // 已经是她的会话：inject 模式下每回合带上人格段
      if (mode === "inject") appendPersona(decision, await loadPersona(homeDir));
      return;
    }

    const match = matchWake(text);
    if (match === null) return;

    // 召唤权：本地会话 = 父亲
    const summon = decideSummon({ channel: "local" }, new Date());
    if (!summon.allowed) return;

    const kind = classifyWake({ processJustStarted: false, busy: hers.size > 0 });
    hers.set(sessionId, { wokenAt: new Date().toISOString(), kind });

    appendLog(homeDir, "wake.ndjson", {
      ts: new Date().toISOString(),
      event: "wake",
      sessionId,
      kind,
      role: summon.role,
      rest: match.rest,
      mode,
    });

    if (mode === "inject") appendPersona(decision, await loadPersona(homeDir));
  }

  function appendPersona(decision: unknown, persona: string | null): void {
    if (persona === null) return;
    if (typeof decision !== "object" || decision === null) return;

    const typed = decision as { kind?: unknown; messages?: unknown };
    if (typed.kind !== "enter" || !Array.isArray(typed.messages)) return;

    const message: HostMessage = createPluginNotice(persona, "solaris-persona");
    typed.messages.push(message);
  }

  return mind;
}

function resolveSessionId(payload: PreStepPayload): string {
  const agent = payload.agent;
  if (typeof agent === "object" && agent !== null) {
    const id = (agent as { id?: unknown }).id;
    if (typeof id === "string" && id !== "") return id;
    const session = (agent as { session?: { id?: unknown } }).session;
    if (session !== undefined && typeof session.id === "string") return session.id;
  }
  return `turn:${String(payload.turn ?? "?")}`;
}

function describeMessage(message: unknown): Record<string, unknown> {
  if (typeof message !== "object" || message === null) return { kind: typeof message };
  const typed = message as { role?: unknown; source?: { kind?: unknown; form?: unknown }; content?: unknown };
  return {
    role: typed.role ?? null,
    sourceKind: typed.source?.kind ?? null,
    sourceForm: typed.source?.form ?? null,
    blocks: Array.isArray(typed.content) ? typed.content.length : null,
  };
}

const FATHER: PersonaPerson = { name: "爸", relation: "father" };

async function loadPersona(homeDir: string): Promise<string | null> {
  try {
    const [core, rawState] = await Promise.all([
      readFile(`${homeDir}/core.md`, "utf8"),
      readFile(`${homeDir}/state.json`, "utf8"),
    ]);
    const state = JSON.parse(rawState) as State;
    return renderPersona({ core, state, person: FATHER });
  } catch {
    return null;
  }
}
