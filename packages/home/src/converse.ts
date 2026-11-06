import {
  MigrationRegistry,
  STATE_SCHEMA_VERSION,
  formatEventId,
  isoZoned,
  zonedParts,
  type EventSource,
  type State,
} from "@daughter/contracts";
import { renderPersona, type PersonaPerson } from "@daughter/core";
import type { ChatMessage, LlmPort } from "@daughter/llm";
import { EventLog, StateStore, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * Mind 的对话回路。
 *
 * **这是她自己的嘴。** 之前她只能借 DSH 的 agent loop 说话（人格段注入），
 * 那条路只对 DSH 会话有效。有了这个回路，她才能：
 *   - 在 QQ 上说话（消息不在任何 DSH 会话里）
 *   - 主动开口（没有人在说话的时候）
 *
 * 三步：装配 → 调模型 → 落事件。人格走 system 消息，**不进历史**。
 */

const STATE_REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

export interface ConverseInput {
  text: string;
  /** 线程标识，如 `qq:700003`、`dsh:session-xxx`。 */
  thread: string;
  person: PersonaPerson;
  /** 这话是谁说的。她的回答永远是 `self`。 */
  source: EventSource;
}

export interface ConverseOptions {
  homeDir: string;
  llm: LlmPort;
  input: ConverseInput;
  now?: Date;
  timezone?: string;
  maxTokens?: number;
  /** 日预算。超了就睡，不降智继续聊。 */
  budget?: { dailyCalls: number; dailyTokens: number };
  /** 额外注入的原则与记忆（可选）。 */
  principles?: readonly string[];
  memories?: ReadonlyArray<{ id: string; when: string; text: string }>;
}

export class BudgetExhaustedError extends Error {
  override readonly name = "BudgetExhaustedError";
}

export interface ConverseResult {
  reply: string;
  turnId: string;
  events: string[];
  tokensIn: number;
  tokensOut: number;
}

export async function converse(
  fs: FileSystemPort,
  options: ConverseOptions,
): Promise<ConverseResult> {
  const timezone = options.timezone ?? "Asia/Shanghai";
  const now = options.now ?? new Date();

  const statePath = homePath(options.homeDir, HOME_PATHS.state);
  const store = new StateStore(fs, statePath, STATE_REGISTRY);
  const { state } = await store.load();

  const budget = checkBudget(state, options.budget, now, timezone);

  const core = await fs.readFile(homePath(options.homeDir, HOME_PATHS.core));
  const persona = renderPersona({
    core,
    state,
    person: options.input.person,
    ...(options.principles === undefined ? {} : { principles: options.principles }),
    ...(options.memories === undefined ? {} : { memories: options.memories }),
  });

  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));
  const ts = isoZoned(now, timezone);

  const userEventId = await appendTurn(log, now, timezone, {
    role: "user",
    text: options.input.text,
    source: options.input.source,
    thread: options.input.thread,
  });

  const messages: ChatMessage[] = [
    { role: "system", content: persona },
    { role: "user", content: options.input.text },
  ];

  const result = await options.llm.complete({
    messages,
    ...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
  });

  const assistantEventId = await appendTurn(log, now, timezone, {
    role: "assistant",
    text: result.text,
    source: "self",
    thread: options.input.thread,
    turnId: userEventId,
    model: result.model,
    tokensIn: result.usage?.inputTokens,
    tokensOut: result.usage?.outputTokens,
  });

  const tokensIn = result.usage?.inputTokens ?? 0;
  const tokensOut = result.usage?.outputTokens ?? 0;

  const next: State = {
    ...state,
    runtime: {
      ...state.runtime,
      last_talk: ts,
      last_turn_id: assistantEventId,
      budget: {
        day: budget.day,
        calls: budget.calls + 1,
        tokens: budget.tokens + tokensIn + tokensOut,
      },
    },
  };
  await store.save(next);

  return {
    reply: result.text,
    turnId: userEventId,
    events: [userEventId, assistantEventId],
    tokensIn,
    tokensOut,
  };
}

interface BudgetSnapshot {
  day: string;
  calls: number;
  tokens: number;
}

/** 跨天了就清零。超了就**拒绝说话**——不降智、不假装。 */
function checkBudget(
  state: State,
  limit: { dailyCalls: number; dailyTokens: number } | undefined,
  now: Date,
  timezone: string,
): BudgetSnapshot {
  const day = isoZoned(now, timezone).slice(0, 10);
  const current = state.runtime.budget;

  const snapshot: BudgetSnapshot =
    current.day === day
      ? { day, calls: current.calls, tokens: current.tokens }
      : { day, calls: 0, tokens: 0 };

  if (limit === undefined) return snapshot;

  if (snapshot.calls >= limit.dailyCalls) {
    throw new BudgetExhaustedError("今天说过的话够多了，我先睡。");
  }
  if (snapshot.tokens >= limit.dailyTokens) {
    throw new BudgetExhaustedError("今天用掉的够了，我先睡。");
  }

  return snapshot;
}

async function appendTurn(
  log: EventLog,
  now: Date,
  timezone: string,
  data: {
    role: "user" | "assistant";
    text: string;
    source: EventSource;
    thread: string;
    turnId?: string;
    model?: string;
    tokensIn?: number;
    tokensOut?: number;
  },
): Promise<string> {
  const prefix = formatEventId(zonedParts(now, timezone), 0).slice(0, -5);
  const seq = (await log.readAll()).filter((event) => event.id.startsWith(prefix)).length;
  const id = formatEventId(zonedParts(now, timezone), seq);

  await log.append({
    v: 1,
    id,
    ts: isoZoned(now, timezone),
    type: "turn",
    source: data.source,
    thread: data.thread,
    turn_id: data.turnId ?? null,
    data: {
      role: data.role,
      text: data.text,
      ...(data.model === undefined ? {} : { model: data.model }),
      ...(data.tokensIn === undefined ? {} : { tokens_in: data.tokensIn }),
      ...(data.tokensOut === undefined ? {} : { tokens_out: data.tokensOut }),
    },
  } as unknown as Parameters<EventLog["append"]>[0]);

  return id;
}
