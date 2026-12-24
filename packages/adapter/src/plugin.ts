import { appendFile, mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { promisify } from "node:util";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join as joinPath } from "node:path";
import { freemem, homedir, totalmem, uptime as osUptime } from "node:os";
import {
  classifyWake,
  labelsOf,
  decideSummon,
  decideToolCall,
  matchWake,
  principlesForPrompt,
  renderPersona,
  wakeThreshold,
  boredomOf,
  sadnessOf,
  fatherAccountsOf,
  type PersonaPerson,
} from "@daughter/core";
import { isoZoned, type CapabilityTier, type State } from "@daughter/contracts";
import {
  decideGroupWake,
  decideToSpeak,
  QUIET_END_HOUR,
  QUIET_START_HOUR,
  isSulking,
  quietSituation,
  describeHost,
  shouldSkipObservation,
  skippedObservationLine,
  describePerson,
  nameIn,
  groupSituation,
  isGroupAllowed,
  mostUrgent,
  proactiveSituation,
  splitMessage,
  EFFECTS,
  type EmotionEvent,
  type Observation,
  EMOTION_BASELINE,
  describeWarmth,
  addGap,
  closeUnderstood,
  describeGap,
  mostTense,
} from "@daughter/core";
import {
  auditHome,
  closeEyes,
  converse,
  observeOnce,
  openEyes,
  acquireLock,
  readNeeds,
  ageWants,
  feelLonelyIfQuiet,
  doingFrom,
  forPrompt,
  importOne,
  readImpression,
  recordStarved,
  rememberAway,
  touchInbound,
  lastInboundAt,
  listImports,
  listStickers,
  meet,
  dropWant,
  noteActivity,
  pendingDreamDay,
  pendingDiaryDay,
  writeDream,
  refreshLock,
  releaseLock,
  readMood,
  readStop,
  readWarmth,
  touchRelation,
  warmthForUser,
  readEntities,
  migrateEntityAccounts,
  settlePendingReply,
  takeExpiredPending,
  clearPendingForPerson,
  noteIgnored,
  takeIgnored,
  type PendingReply,
  notePendingSend,
  readBindings,
  migrateBindingsFile,
  readPrinciples,
  readHabits,
  readImportant,
  syncAge,
  habitsForPrompt,
  readReflections,
  recordNap,
  runBackup,
  addCommitment,
  markNudged,
  pendingCommitments,
  readCommitments,
  markReported,
  settleMood,
  stickerPath,
  tickLife,
  ensurePerson,
  ensureAccount,
  addEntityAccount,
  personEntityId,
  indexNewEvents,
  indexDocuments,
  readRumination,
  writeRumination,
  advanceRumination,
  maybeStartRumination,
  readScars,
  ageGaps,
  readGaps,
  writeGaps,
  advanceBody,
  setBodyFullness,
  advanceCollapse,
  readCollapse,
  writeCollapse,
  decayRelationsDaily,
  rotateLedger,
  fromJsonl,
  readPersonality,
  unresolvedTopics,
  wonderAbout,
  resolveQuestion,
  applyRuminationEffects,
  REFLECTION_PROMPT,
  appendReflections,
  parseReflections,
  feelEventScaled,
  APPRAISE_PROMPT,
  fingerprint,
  parseAppraisal,
  readAppraiseCache,
  writeAppraiseCache,
  syncMoodFromEmotion,
  saveEmotion,
  appendEventSafe,
  tickEmotion,
  readEmotion,
  readEmotionRaw,
  adjustBody,
  touchTalk,
  whoIs,
  writeDiary,
  type Entity,
} from "@daughter/home";
import { nodeFileSystem } from "@daughter/state";
import { registerMind, type HostContextLike } from "./register.js";
import { registerHerTools } from "./tools.js";
import {
  normalizeRewriteConfig,
  rewriteChatText,
  type RewriteConfig,
  type RewriteOutcome,
} from "./rewrite.js";
import { createHttpLlm } from "@daughter/llm";
import { startQqBridge, type QqBridge } from "./qq-bridge.js";
import { startHeartbeat } from "./heartbeat.js";
import { webFetch } from "./web.js";
import {
  addPending,
  appraisalMismatch,
  drainPending,
  hasPending,
  splitActivityEmotion,
  type PendingActivity,
} from "./activity-settle.js";
import {
  computePrivateBufferDelayMs,
  extractDreamBody,
  formatInterceptedPrivateNotice,
  formatNightWakeMessage,
} from "./private-buffer.js";
import {
  ART_CLASS_MAX_MINUTES,
  ART_CLASS_MAX_TURNS,
  ART_TEACHER_MAX_RETRIES,
  ART_TEACHER_MODEL,
  ART_TEACHER_PROVIDER,
  ART_TEACHER_TITLE,
  archiveActiveLesson,
  buildArtTeacherPrompt,
  canStartLesson,
  cancelActiveLesson,
  createLessonRecord,
  elapsedMinutes,
  extractArtErrorMessage,
  formatArtClassStatus,
  formatStudentToTeacher,
  formatTeacherToStudent,
  isLessonPaused,
  isLessonTimedOut,
  pauseActiveLesson,
  readArtClassState,
  remainingMinutes,
  resumeActiveLesson,
  saveArtClassState,
  type ArtClassEndReason,
  type ArtClassPendingTurn,
  type ArtClassState,
} from "./art-class.js";
import {
  buildMemoryCatalog,
  formatMemoryAuditNotice,
  runMemoryAudit,
  extractUserUtterance,
  flashMemories,
} from "./memory-tools.js";
import {
  formatSpeakerCard,
  matchSpeakerEntity,
  parseInboundSpeaker,
} from "./speaker-card.js";
import { HostLlmPort, type HostLlm, type ModelSelection } from "./llm-port.js";
import {
  MouthQueue,
  connect,
  filterMissed,
  threadOf,
  type ClientHandle,
} from "@daughter/port-qq";
import {
  connect as connectWechat,
  type ClientHandle as WechatClientHandle,
  type WechatFriendRequest,
  type WechatHistory,
  type WechatIncoming,
} from "@daughter/port-wechat";
import { observePreStep, type PreStepPayload, type PreStepNext } from "./observe.js";
import { startDashboard } from "./dashboard.js";
import { applyReflect } from "./reflect.js";
import { lastUserText, messageText } from "./messages.js";
import type { Mind } from "./mind.js";

/**
 * Cordis 插件行。
 *
 * 宿主怎么找到它：profile 的 `cordis.patch.yml` 里 `insert: [{ id, name: "dsh-solaris/host" }]`。
 * Cordis 会 import 这个模块，读 `name` / `inject` / `apply`。
 */

export const name = "solaris-mind";

/**
 * 需要的宿主服务。
 *
 * `systemPrompt`：人格段挂在它上面。
 * `tools`：她的工具面要按能力收窄——5 岁的她还没有手。
 *
 * Cordis 不允许访问未 inject 的服务。DSH 里这两个都是核心包，永远在。
 */
export const inject = ["systemPrompt", "tools", "agents", "sessions"];

export type WakeMode = "observe" | "persona";

export interface MindPluginConfig {
  /** 她的会话 ID（唯一权威：只有这个会话会被认作她）。 */
  sessionId?: string;
  /** 验证用：true 时不管阈值都叫醒一次（观察完记得关）。 */
  forceWake?: boolean;
  /** 她的专属会话标题（心跳只投这条会话）。 */
  sessionTitle?: string;
  /** 她的家。默认 `$DAUGHTER_HOME` 或 `~/daughter`。 */
  homeDir?: string;
  /** 是否往 `log/host.ndjson` 写启动/关闭记录。默认 true。 */
  log?: boolean;
  /**
   * 门铃模式。
   * - `observe`（默认）：只认、只记，**不改任何东西**。
   * - `persona`：她的会话里会有她的人格段（走 systemPrompt 段，不进历史）。
   */
  wake?: { mode?: WakeMode };
  reflect?: { refreshMs?: number };
  /**
   * `reflect`：只反映她的状态。循环在 @daughter/runtime 里跑（推荐）。
   * `runtime`：老行为（默认，为了兼容），插件自己跑整套循环。
   */
  mode?: "reflect" | "runtime";
  /**
   * 用这套模型说话。不填就用 DSH 的默认模型。
   */
  model?: { provider?: string; model?: string };
  /**
   * 启动时让她说一句话，验证"她自己的嘴"是通的。
   * 会花一次模型调用。默认关。
   */
  selfTest?: boolean;
  /** 启动时跑一次"她能不能看图"的自检（读 room/.selftest-red.png）。 */
  selfTestImage?: boolean;
  /** QQ 端口。方向是我们连出去见 NapCat，不需要开入站端口。 */
  qq?: {
    enabled?: boolean;
    url?: string;
    token?: string;
    selfId?: string;
    /** 爸的 QQ 号。她据此在群里/私聊里认出他。 */
    fatherId?: string;
    /** 允许她参与的群号。空 = 群聊关闭。 */
    groups?: string[];
    /** 显式放开所有群（默认 false，必须写 groups 白名单）。 */
    allowAllGroups?: boolean;
    /** 群里的发言节流。 */
  };
  /** 微信端口：连外部 sidecar（wxauto / WeChatFerry），协议见 port-wechat。 */
  wechat?: {
    enabled?: boolean;
    url?: string;
    token?: string;
    selfId?: string;
    /** 监听的私聊对象（微信备注名）。 */
    listen?: string[];
    /** 允许的微信群：群 id 或群名；为空时只看 @ 她的群消息。 */
    groups?: string[];
    /** true = 所有群都允许（仍然只会被 @ 唤醒）。 */
    allowAllGroups?: boolean;
    /** 高级群：取消回复退避，5 条或 15 秒就投递。 */
    premiumGroups?: string[];
  };
  /**
   * 单次回复的 token 上限。**默认不设**——
   * reasoningEffort 高的时候，上限太低会把她的思考也截掉。
   */
  maxTokens?: number;
  /** 每天说话的预算。超了就睡，不降智继续聊。 */
  budget?: { dailyCalls?: number; dailyTokens?: number };
  /** 她的每日额度：默认 10 元；cnyPerMTokens 用来把她的 token 折算成钱。 */
  allowance?: { dailyYuan?: number; cnyPerMTokens?: number };
  /** 独立情绪评估器：默认走硅基流动的 GLM-4.5-Air（代金券可用）。 */
  appraisal?: { baseUrl?: string; model?: string; visionModel?: string; apiKeyEnv?: string };
  /**
   * 慢时钟。
   * - `tickMinutes`：多久跳一次，默认 20。
   * - `idleSleepHours`：闲这么久就打盹（慢时钟停），默认 3。
   * - `enabled`：默认 true。
   */
  life?: {
    tickMinutes?: number;
    idleSleepHours?: number;
    enabled?: boolean;
    /** 两次'自动化任务'唤醒之间至少隔多少分钟（默认 15）。 */
    wakeCooldownMinutes?: number;
    /** 每日固定睡眠窗口（本地小时，默认 2-6）。 */
    sleepStartHour?: number;
    sleepEndHour?: number;
    /** 设为 false 可关闭每日固定睡眠。 */
    fixedSleep?: boolean;
    /** 状态页端口（默认 7788）。 */
    statusPort?: number;
    /** 状态页访问 token（公网暴露时必填）。 */
    dashboardToken?: string;
  };
  /** 观察：只看白名单里的应用，只到进程名，不碰窗口标题。 */
  observe?: { enabled?: boolean; apps?: string[]; tier?: "activity" | "presence"; titles?: boolean };
  /** 可选宿主覆写（供 Antigravity 宿主挂载独立私教课、按需视觉与 `/chat` 网页，不影响 DSH 默认行为）。 */
  hostOverrides?: {
    /** 只有 DSH 提供 standard preset。其他宿主自行注册工具。 */
    mountStandardPreset?: boolean;
    artClass?: (input: {
      action: "status" | "start" | "say" | "resume" | "end";
      topic?: string;
      message?: string;
      images?: string[];
    }) => Promise<string>;
    seeNowService?: (
      action: "status" | "on" | "off",
    ) => Promise<{ ok: boolean; enabled: boolean; loaded?: boolean; live?: boolean; error?: string }>;
    dashboardExtraRoutes?: (
      req: import("node:http").IncomingMessage,
      res: import("node:http").ServerResponse,
      url: URL,
    ) => boolean | Promise<boolean>;
    dashboardHasChatTab?: boolean;
  };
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
  /** 从哪里认出来的：`inbox` 更早（装配之前），`prestep` 是兜底。 */
  detectedBy: "inbox" | "prestep";
}

const FATHER: PersonaPerson = { name: "爸", relation: "father" };

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 插件入口。
 *
 * 注意它是**同步**的：Cordis 的 apply 不该 await 长任务。
 */

/** 双装配保护：进程级标记（两份模块副本也共享 globalThis）。 */
const singletons = globalThis as unknown as { __solarisHeartbeat?: boolean; __solarisQq?: boolean };

/** 这个文件自己的地址：热重载时用它重新 import 一份。 */
const SELF_URL: string = import.meta.url;

interface ReloadState {
  stops: Array<() => void>;
  config: MindPluginConfig;
  ctx: HostContextLike;
  reloadedAt?: number;
}

export function apply(ctx: HostContextLike, config: MindPluginConfig = {}): Mind {
  // 日志实测：宿主会额外装配一份**空配置**实例。
  // 它不该起心跳、不该连 QQ、不该碰任何会话。
  if (Object.keys(config).length === 0) return {} as Mind;
  const homeDir = resolveHomeDir(config);
  // 会话迁移：~/daughter/session-id 可以覆盖配置里的 sessionId，不用重启宿主。
  try {
    const override = readFileSync(joinPath(homeDir, "session-id"), "utf8").trim();
    if (override !== "" && override !== config.sessionId) {
      config.sessionId = override;
    }
  } catch {
    // 没有覆盖文件就用配置
  }
  const mode: WakeMode = config.wake?.mode ?? "observe";

  // 接管前先把上一个实例拆掉：反复热重载时别留下多个心跳/桥
  const previousState = (globalThis as unknown as { __solarisReload?: ReloadState }).__solarisReload;
  if (previousState !== undefined) {
    for (const stop of previousState.stops) {
      try {
        stop();
      } catch {
        // 拆不掉的就算了
      }
    }
    previousState.stops = [];
    // 单例标志也要清：否则新实例以为心跳/QQ 桥还开着，不再启动
    const flags = globalThis as unknown as { __solarisHeartbeat?: boolean; __solarisQq?: boolean };
    flags.__solarisHeartbeat = false;
    flags.__solarisQq = false;
  }

  const stops: Array<() => void> = [];
  /** 代际：只有最新一代实例能干活，旧的发现自己是旧的就自我停掉。 */
  const registry = globalThis as unknown as { __solarisGen?: number };
  const myGen = (registry.__solarisGen = (registry.__solarisGen ?? 0) + 1);
  const stillCurrent = (): boolean => registry.__solarisGen === myGen;

  /** 最近一次有人跟她说话（毫秒）。早声明：reflect 分支里的心跳要读它。 */
  let lastTalkAt = 0;
  /** 最近几条对话（只用于事件评估的上下文，不进提示词正文）。 */
  const recentTurns: Array<{ role: "user" | "assistant"; text: string }> = [];
  const rememberTurn = (role: "user" | "assistant", text: string): void => {
    const clean = text.trim();
    if (clean === "") return;
    recentTurns.push({ role, text: clean.slice(0, 200) });
    if (recentTurns.length > 6) recentTurns.splice(0, recentTurns.length - 6);
    void recordCustomEventLine(role + "：" + clean);
  };

  type AgentHandle = {
    session: unknown;
    followup(message: unknown): void;
    steer?(message: unknown): void;
  };
  /** 她这个 agent 出现时，把工具注册到「她自己」的工具面上。 */
  let onAgentReady: ((agent: AgentHandle) => void) | undefined;
  const sessionTitle = config.sessionTitle;
  const shouldLog = config.log !== false;
  /** 她当前这一轮是否还在跑；用来把同一人的新消息插到下一步，而不是另起一轮。 */
  let herTurnActive = false;
  let herReplyInTurn = false;
  let activeInboundThread: string | null = null;
  let voiceCallActive = false;
  let voiceServiceStartingUntil = 0;
  let lastVoiceAutoRestoreAt = 0;
  const voiceServiceStatePath = joinPath(homeDir, "memory", "voice-service.json");
  const readVoiceDesired = (): boolean => {
    try {
      const raw = readFileSync(voiceServiceStatePath, "utf8").replace(/^\uFEFF/, "");
      const parsed = JSON.parse(raw) as { enabled?: unknown };
      return parsed.enabled === true;
    } catch {
      return false;
    }
  };
  const writeVoiceDesired = async (enabled: boolean): Promise<void> => {
    try {
      await mkdir(joinPath(homeDir, "memory"), { recursive: true });
      await writeFile(
        voiceServiceStatePath,
        JSON.stringify({ enabled, updatedAt: new Date().toISOString() }, null, 2) + "\n",
        "utf8",
      );
    } catch {
      // ignore persistence error
    }
  };
  const probeVoiceHealth = async (): Promise<{ running: boolean; engine?: string }> => {
    try {
      const resp = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = httpRequest(
          { hostname: "127.0.0.1", port: 7790, path: "/health", method: "GET", timeout: 1500 },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
          },
        );
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", reject);
        req.end();
      });
      if (resp.status === 200) {
        const parsed = JSON.parse(resp.body) as { ok?: boolean; engine?: string };
        if (parsed.ok) return { running: true, ...(parsed.engine ? { engine: parsed.engine } : {}) };
      }
    } catch {
      // offline
    }
    return { running: false };
  };
  const launchVoiceSidecar = (): void => {
    voiceServiceStartingUntil = Date.now() + 45_000;
    const vbsPath = "D:\\Daughter-Solaris\\scripts\\start-voice-sidecar.vbs";
    const child = spawn("wscript.exe", [vbsPath], {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });
    child.unref();
  };
  /** 记住开关状态：仅当用户开启了语音服务且进程掉线/开机未起时自动拉回，冷却 2 分钟。 */
  const ensureVoiceService = async (): Promise<void> => {
    if (!readVoiceDesired()) return;
    const nowMs = Date.now();
    if (nowMs < voiceServiceStartingUntil) return;
    if (nowMs - lastVoiceAutoRestoreAt < 120_000) return;
    const st = await probeVoiceHealth();
    if (st.running) {
      voiceServiceStartingUntil = 0;
      return;
    }
    lastVoiceAutoRestoreAt = nowMs;
    launchVoiceSidecar();
    appendLog(homeDir, "host.ndjson", { ts: new Date(nowMs).toISOString(), event: "voice-service-auto-restore" });
  };

  /** 可选获取 DSH compaction / commands 服务（用于空闲时按阈值提前压缩，防止 40 万+ token 稀释人设风格）。 */
  interface HostCompactionService {
    compactNow?: (
      agent: unknown,
      signal: AbortSignal,
      commandId?: string,
    ) => Promise<{ shadowedSeqs?: unknown[]; shadowedTokenCount?: number; summarySeq?: number } | null>;
  }
  let hostCompaction: HostCompactionService | null = null;
  let hostCommands: { execute?: (...args: unknown[]) => Promise<unknown> } | null = null;
  const rawCtxForCompact = ctx as unknown as {
    inject?: (
      deps: string[],
      cb: (scoped: {
        compaction?: HostCompactionService;
        commands?: { execute?: (...args: unknown[]) => Promise<unknown> };
      }) => void,
    ) => void;
    get?: (k: string) => unknown;
  };
  try {
    const directComp = typeof rawCtxForCompact.get === "function" ? rawCtxForCompact.get("compaction") : undefined;
    if (directComp && typeof (directComp as HostCompactionService).compactNow === "function") {
      hostCompaction = directComp as HostCompactionService;
    } else if (typeof rawCtxForCompact.inject === "function") {
      rawCtxForCompact.inject(["compaction"], (scoped) => {
        if (scoped?.compaction && typeof scoped.compaction.compactNow === "function") {
          hostCompaction = scoped.compaction;
        }
      });
    }
  } catch {
    // compaction 服务不可用时跳过，继续尝试 commands
  }
  try {
    const directCmd = typeof rawCtxForCompact.get === "function" ? rawCtxForCompact.get("commands") : undefined;
    if (directCmd && typeof (directCmd as { execute?: unknown }).execute === "function") {
      hostCommands = directCmd as { execute?: (...args: unknown[]) => Promise<unknown> };
    } else if (typeof rawCtxForCompact.inject === "function") {
      rawCtxForCompact.inject(["commands"], (scoped) => {
        if (scoped?.commands && typeof scoped.commands.execute === "function") {
          hostCommands = scoped.commands;
        }
      });
    }
  } catch {
    // commands 服务不可用时安静跳过
  }

  const AUTO_COMPACT_TOKEN_THRESHOLD = 180_000;
  const AUTO_COMPACT_COOLDOWN_MS = 12 * 3_600_000;
  let lastAutoCompactAttemptAt = 0;
  /** 仅当上下文滚到 >= 180k tokens、当前完全空闲、且距上次压缩 >= 12 小时时，先刷完向量索引再安全触发压缩。 */
  const maybeAutoCompact = async (): Promise<void> => {
    const canCompactNow = hostCompaction !== null && typeof hostCompaction.compactNow === "function";
    const canExecCmd = hostCommands !== null && typeof hostCommands.execute === "function";
    if (!canCompactNow && !canExecCmd) return;
    const nowMs = Date.now();
    if (nowMs - lastAutoCompactAttemptAt < AUTO_COMPACT_COOLDOWN_MS) return;
    if (herTurnActive || voiceCallActive) return;
    if (lastTalkAt > 0 && nowMs - lastTalkAt < 15 * 60_000) return;
    if (await isCustomEventRunning().catch(() => false)) return;
    const artState = readArtClassState(homeDir);
    if (artState.active !== null) return;
    try {
      const compactedIso = (await readFile(joinPath(homeDir, "memory", ".dsh-compacted-at"), "utf8")).trim();
      const compactedMs = Date.parse(compactedIso);
      if (Number.isFinite(compactedMs) && nowMs - compactedMs < AUTO_COMPACT_COOLDOWN_MS) return;
    } catch {
      // 还没压缩过
    }
    let estContextTokens = 0;
    try {
      const raw = JSON.parse(await readFile(joinPath(homeDir, "memory", "allowance-turns.json"), "utf8")) as {
        turns?: Array<{ tokens?: number }>;
      };
      const recent = (raw.turns ?? [])
        .slice(-5)
        .map((t) => Number(t.tokens ?? 0))
        .filter((v) => Number.isFinite(v) && v > 0);
      if (recent.length > 0) estContextTokens = Math.min(...recent);
    } catch {
      return;
    }
    if (estContextTokens < AUTO_COMPACT_TOKEN_THRESHOLD) return;
    const owner = herAgent();
    if (owner === undefined) return;
    lastAutoCompactAttemptAt = nowMs;
    // 压缩前先确保全部账本与日记/笔记已入库，防止记忆断层
    await indexNow().catch(() => undefined);
    const signal = new AbortController().signal;
    appendLog(homeDir, "host.ndjson", {
      ts: new Date(nowMs).toISOString(),
      event: "auto-compact-triggered",
      via: canCompactNow ? "compaction.compactNow" : "commands.execute",
      estContextTokens,
      threshold: AUTO_COMPACT_TOKEN_THRESHOLD,
    });
    try {
      if (canCompactNow) {
        const res = await hostCompaction!.compactNow!(owner, signal);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "auto-compact-done",
          shadowedCount: Array.isArray(res?.shadowedSeqs) ? res.shadowedSeqs.length : 0,
          shadowedTokens: res?.shadowedTokenCount ?? 0,
          summarySeq: res?.summarySeq ?? null,
        });
      } else {
        await hostCommands!.execute!(owner, "/compact", [], signal);
      }
    } catch (err) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "auto-compact-error",
        error: String(err instanceof Error ? err.message : err).slice(0, 160),
      });
    }
  };
  interface PendingVoiceTurn {
    promptId: string;
    promptPrefix: string;
    armed: boolean;
    chunks: string[];
    streamedText: string;
    onDelta?: (delta: string) => void;
    resolve: (reply: string) => void;
    timer: ReturnType<typeof setTimeout>;
  }
  let pendingVoiceTurn: PendingVoiceTurn | null = null;

  // 所有工具（插件工具 + DSH 自带工具）都从会话事件里扣体力。
  // 只认她自己的会话，别把根 agent 的 read/grep 也算到她头上。
  let onArtTeacherEvent: ((record: { type?: unknown; data?: Record<string, unknown> }) => void) | undefined;
  let getArtTeacherSessionId: (() => string | undefined) | undefined;

  if (typeof ctx.on === "function") {
    const normSessionId = (value: unknown): string => String(value ?? "").replace(/^session-/, "");
    ctx.on("session/event", (session: unknown, event: unknown) => {
      const record = event as { type?: unknown; data?: Record<string, unknown> } | null;
      if (record === null || record === undefined) return;
      if (!stillCurrent()) return;
      const actual = normSessionId((session as { id?: unknown } | null)?.id);
      const teacherId = normSessionId(getArtTeacherSessionId?.());
      if (teacherId !== "" && actual === teacherId) {
        onArtTeacherEvent?.(record);
        return;
      }
      const expected = normSessionId(config.sessionId);
      if (expected === "" || actual !== expected) return;
      const data = record.data ?? {};
      if (record.type === "turn/start") {
        herTurnActive = true;
        herReplyInTurn = false;
        return;
      }
      if (record.type === "user/message") {
        if (pendingVoiceTurn !== null && !pendingVoiceTurn.armed) {
          const msgObj = data["message"] as { id?: unknown; content?: unknown } | undefined;
          const evId = String(msgObj?.id ?? data["id"] ?? "");
          const rawContent = msgObj?.content ?? data["content"];
          let evText = "";
          if (typeof rawContent === "string") {
            evText = rawContent;
          } else if (Array.isArray(rawContent)) {
            evText = rawContent
              .map((part) => (typeof part === "object" && part !== null && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
              .join("");
          }
          if (
            (evId !== "" && evId === pendingVoiceTurn.promptId) ||
            (pendingVoiceTurn.promptPrefix !== "" && evText.includes(pendingVoiceTurn.promptPrefix))
          ) {
            pendingVoiceTurn.armed = true;
            pendingVoiceTurn.chunks = [];
            pendingVoiceTurn.streamedText = "";
          }
        }
        return;
      }
      if (record.type === "turn/end") {
        herTurnActive = false;
        herReplyInTurn = false;
        if (pendingVoiceTurn !== null && pendingVoiceTurn.armed) {
          const pending = pendingVoiceTurn;
          pendingVoiceTurn = null;
          clearTimeout(pending.timer);
          pending.resolve(pending.chunks.join("\n").trim());
        }
        return;
      }
      if (record.type === "tool/call") {
        const tool = String(data["name"] ?? "");
        if (tool === "qq_reply" || tool === "wechat_reply") herReplyInTurn = true;
        if (tool === "") return;
        void applyToolBodyCost(tool).catch(() => undefined);
        const callId = String(data["callId"] ?? "");
        if (callId !== "") pendingToolCalls.set(callId, tool);
        noteActivityTool(tool, data["arguments"]);
        return;
      }
      if (record.type === "tool/result") {
        noteActivityResult(data);
        return;
      }
      if (record.type === "assistant/chunk") {
        if (pendingVoiceTurn !== null && pendingVoiceTurn.armed) {
          const chunk = data["chunk"] as { type?: unknown; text?: unknown; delta?: unknown } | undefined;
          const ctype = String(chunk?.type ?? "");
          if (ctype === "text-delta" || ctype === "text_delta" || ctype === "content-delta") {
            const piece = String(chunk?.text ?? chunk?.delta ?? "");
            if (piece !== "") {
              pendingVoiceTurn.streamedText += piece;
              pendingVoiceTurn.onDelta?.(piece);
            }
          }
        }
        return;
      }
      if (record.type === "assistant/message") {
        noteActivityText(data);
        if (pendingVoiceTurn !== null && pendingVoiceTurn.armed) {
          const text = extractAssistantText(data).trim();
          if (text !== "") {
            pendingVoiceTurn.chunks.push(text);
            if (pendingVoiceTurn.streamedText.trim() === "") {
              pendingVoiceTurn.onDelta?.(text);
            }
            pendingVoiceTurn.streamedText = "";
          }
        }
      }
    });
  }

  // DSH 是窗口，不是她的身体。
  // reflect（默认）：只把她的近况读进来，**不跑循环、不连 QQ、不写她的家**。
  // P0 迁移：旧 identity.qq → accounts[]，旧绑定表 v1 → v2。幂等。
  void migrateEntityAccounts(nodeFileSystem, homeDir)
    .then((count) => {
      if (count > 0) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "entities-migrated-accounts",
          count,
        });
      }
    })
    .catch(() => undefined);
  void migrateBindingsFile(nodeFileSystem, homeDir)
    .then((changed) => {
      if (changed) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "bindings-migrated-v2",
        });
      }
    })
    .catch(() => undefined);
  appendLog(homeDir, "host.ndjson", {
    ts: new Date().toISOString(),
    event: "plugin-apply",
    configKeys: Object.keys(config),
    mode: config.mode ?? "runtime",
    hasAgents: ctx.agents !== undefined,
    hasSessions: ctx.sessions !== undefined,
    hasPrompt: typeof ctx.systemPrompt?.section === "function",
    hasTools: ctx.tools !== undefined,
  });

  // QQ 通道：来信注入她的会话，回复走 qq_reply 工具
  let bridge: QqBridge | null = null;
  let qqLoginOk: boolean | null = null;
  let qqLoginReason = "";
  let qqLoginAt = 0;
  let qqLoginUserId = "";
  let qqLoginDownSince = 0;
  let lastQqConnectedAt = 0;
  /** 她没开着会话时，消息先在这里等。 */
  const pendingQq: Array<{
    text: string;
    at: number;
    userId?: string;
    seq?: number;
    sleepHeld?: boolean;
    images?: Array<{ url: string; file?: string }>;
  }> = [];

  // 微信通道：外部 sidecar 收发，回复走 wechat_reply
  let wechatHandle: WechatClientHandle | null = null;
  /** 实际生效的微信配置：DSH 配置没有时就取自 home/wechat.json。 */
  let wechatRuntimeConfig: NonNullable<typeof config.wechat> | undefined = config.wechat;
  let lastWechatThread: { sender: string; senderName: string } | null = null;
  let lastInboundChannel: "qq" | "wechat" | null = null;
  let wechatConnected = false;
  let wechatLoginOk: boolean | null = null;
  let wechatLoginReason = "";
  let wechatSelfId = "";
  let lastWechatConnectedAt = 0;
  const pendingWechatFriendRequests = new Map<
    string,
    WechatFriendRequest & { at: number }
  >();
  const pendingWechat: Array<{
    text: string;
    at: number;
    seq?: number;
    sender?: string;
    senderName?: string;
    images?: Array<{ url: string; file?: string }>;
  }> = [];
  /** 私聊入站序号：异步评估会让先到的消息后 push，用它稳住顺序。 */
  let privateInboundSeq = 0;
  /** 待投队列落盘：插件重载/宿主重启后还能补投。 */
  const pendingPrivateFile = joinPath(homeDir, "memory", "pending-private.json");
  let pendingPersistChain: Promise<void> = Promise.resolve();
  const persistPendingQueues = (): void => {
    const snapshot = JSON.stringify({
      v: 1,
      seq: privateInboundSeq,
      qq: pendingQq,
      wechat: pendingWechat,
    });
    pendingPersistChain = pendingPersistChain
      .then(() => writeFile(pendingPrivateFile, snapshot, "utf8"))
      .catch(() => undefined);
  };
  try {
    const raw = JSON.parse(readFileSync(pendingPrivateFile, "utf8")) as {
      seq?: unknown;
      qq?: unknown;
      wechat?: unknown;
    };
    const load = (
      value: unknown,
      target: Array<{
        text: string;
        at: number;
        userId?: string;
        seq?: number;
        sleepHeld?: boolean;
        sender?: string;
        senderName?: string;
        images?: Array<{ url: string; file?: string }>;
      }>,
    ): number => {
      if (!Array.isArray(value)) return 0;
      let count = 0;
      for (const item of value) {
        if (typeof item !== "object" || item === null) continue;
        const row = item as {
          text?: unknown;
          at?: unknown;
          userId?: unknown;
          seq?: unknown;
          sleepHeld?: unknown;
          sender?: unknown;
          senderName?: unknown;
          images?: unknown;
        };
        if (typeof row.text !== "string" || typeof row.at !== "number") continue;
        const images: Array<{ url: string; file?: string }> = [];
        if (Array.isArray(row.images)) {
          for (const image of row.images) {
            if (typeof image !== "object" || image === null) continue;
            const ref = image as { url?: unknown; file?: unknown };
            if (typeof ref.url !== "string" || ref.url === "") continue;
            images.push({
              url: ref.url,
              ...(typeof ref.file === "string" && ref.file !== "" ? { file: ref.file } : {}),
            });
          }
        }
        target.push({
          text: row.text,
          at: row.at,
          ...(typeof row.userId === "string" ? { userId: row.userId } : {}),
          ...(typeof row.seq === "number" ? { seq: row.seq } : {}),
          ...(row.sleepHeld === true ? { sleepHeld: true } : {}),
          ...(typeof row.sender === "string" ? { sender: row.sender } : {}),
          ...(typeof row.senderName === "string" ? { senderName: row.senderName } : {}),
          ...(images.length > 0 ? { images } : {}),
        });
        count += 1;
      }
      return count;
    };
    const qqRestored = load(raw.qq, pendingQq);
    const wechatRestored = load(raw.wechat, pendingWechat);
    // 重载后计数器不能归零，否则新消息会排到旧待投前面
    privateInboundSeq = Math.max(
      privateInboundSeq,
      typeof raw.seq === "number" && Number.isFinite(raw.seq) ? raw.seq : 0,
      ...pendingQq.map((item) => item.seq ?? 0),
      ...pendingWechat.map((item) => item.seq ?? 0),
    );
    if (qqRestored + wechatRestored > 0) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "private-pending-restored",
        qq: qqRestored,
        wechat: wechatRestored,
      });
    }
  } catch {
    // 没有落盘文件或文件坏了：从空队列开始
  }

  /** 收图开关：她自己控制，关掉后只收文字，不收图，省额度。 */
  const imagePrefsFile = joinPath(homeDir, "memory", "image-prefs.json");
  let imagePrefs = { group: true, private: true };
  try {
    const raw = JSON.parse(readFileSync(imagePrefsFile, "utf8")) as {
      group?: unknown;
      private?: unknown;
    };
    imagePrefs = {
      group: raw.group !== false,
      private: raw.private !== false,
    };
  } catch {
    imagePrefs = { group: true, private: true };
  }
  const hideImageTokens = (text: string): string =>
    text.replace(/\[[^\]]*图[^\]]*\]/g, "[图（已关）]");
  const saveImagePrefs = async (): Promise<void> => {
    await writeFile(imagePrefsFile, JSON.stringify(imagePrefs, null, 2), "utf8").catch(
      () => undefined,
    );
  };

  // 装配时抓一次：WebSocket 回调里再访问 ctx.agents 会报 inactive context
  const agentsService = ctx.agents;
  type LiveAgent = AgentHandle;
  const agentRoots = (service: unknown): LiveAgent[] => {
    if (service === null || typeof service !== "object") return [];
    const any = service as Record<string, unknown>;
    for (const name of ["roots", "list", "all", "values"]) {
      const method = any[name];
      if (typeof method !== "function") continue;
      try {
        const result = (method as () => unknown).call(service);
        if (Array.isArray(result)) return result as LiveAgent[];
        if (result !== null && typeof result === "object" && Symbol.iterator in result) {
          return [...(result as Iterable<LiveAgent>)];
        }
      } catch {
        // 试下一个
      }
    }
    return [];
  };
  // 手动压缩服务（DSH compaction）：长会话快撑爆上下文时用。
  const compactionService = (ctx as unknown as { get?: (name: string) => unknown }).get?.("compaction") as
    | { compactNow?: (agent: unknown, signal: AbortSignal, commandId?: string) => Promise<unknown> }
    | undefined;

  const quotaPoolFile = joinPath(homeDir, "memory", "quota-pool.json");
  interface QuotaPoolFile {
    mode?: string;
    activePool?: string;
    fiveHourPct?: number | null;
    fiveHourReset?: string;
    weeklyPct?: number | null;
    weeklyReset?: string;
    effectivePct?: number;
    fullness?: number;
    empty?: boolean;
    updatedAt?: number;
  }
  const readQuotaPoolSync = (): QuotaPoolFile | null => {
    try {
      const raw = JSON.parse(readFileSync(quotaPoolFile, "utf8").replace(/^\uFEFF/, "")) as QuotaPoolFile;
      if (raw.mode === "antigravity-pool" && typeof raw.fullness === "number") return raw;
    } catch {
      // 未启用额度池模式
    }
    return null;
  };
  let quotaPoolEmptyAlerted = false;

  /** 今天的饭吃完没有。吃完就不投递、不叫醒，等额度刷新或投喂。 */
  const allowanceDepleted = async (): Promise<boolean> => {
    const pool = readQuotaPoolSync();
    if (pool !== null) {
      return pool.empty === true || Number(pool.effectivePct ?? 100) <= 1;
    }
    try {
      const raw = JSON.parse(
        await readFile(joinPath(homeDir, "memory", "allowance.json"), "utf8"),
      ) as { day?: string; limitYuan?: number; spentYuan?: number };
      const today = isoZoned(new Date(), "Asia/Shanghai").slice(0, 10);
      if (String(raw.day ?? "") !== today) return false;
      const limit = Number(raw.limitYuan ?? 0);
      const spent = Number(raw.spentYuan ?? 0);
      return Number.isFinite(limit) && Number.isFinite(spent) && limit - spent <= 0.05;
    } catch {
      return false;
    }
  };

  /** 她不在内存里就 resume 回来（dsh-qqbot 的做法：只需 resumeSessionId）。 */
  const resumeHer = async (ignoreAllowance = false): Promise<AgentHandle | undefined> => {
    if (!ignoreAllowance && (await allowanceDepleted())) return undefined;
    const live = herAgent();
    if (live !== undefined) return live;
    if (config.sessionId === undefined) return undefined;

    // 优先走 DSH 官方入口：它会按 session 记录的 agentPreset 挂 composition。
    nodeFileSystem;
    const controller = (ctx as unknown as {
      get?: (name: string) => { resume?: (sessionId: string) => Promise<unknown> } | undefined;
    }).get?.("sessionController");
    if (typeof controller?.resume === "function") {
      try {
        await controller.resume(config.sessionId);
        const resumed = herAgent();
        if (resumed !== undefined) return resumed;
      } catch (error) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "session-controller-resume-failed",
          error: String(error).slice(0, 160),
        });
      }
      // controller 存在但还没就绪：这一拍先失败，让外层重试；
      // 不能退回 raw，否则会抢在 agent factory 就绪前把她创建成 bare agent。
      return undefined;
    }
    if (agentsService === undefined) return undefined;
    try {
      const resumable = agentsService as unknown as {
        resume?: (options: { resumeSessionId: string }) => Promise<{
          agent?: AgentHandle;
        }>;
      };
      if (typeof resumable.resume !== "function") return undefined;
      // 持久化里的 id 可能带 session- 前缀，配置里可能是裸 UUID：两种都试
      const candidates =
        config.sessionId.startsWith("session-")
          ? [config.sessionId, config.sessionId.slice("session-".length)]
          : [config.sessionId, `session-${config.sessionId}`];
      let handle: Awaited<ReturnType<typeof resumable.resume>> | undefined;
      let lastError: unknown;
      for (const candidate of candidates) {
        try {
          handle = await resumable.resume({ resumeSessionId: candidate });
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (handle === undefined) throw lastError;
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "session-resumed",
        sessionId: config.sessionId,
      });
      if (handle.agent !== undefined) onAgentReady?.(handle.agent);
      return handle.agent;
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "session-resume-failed",
        error: String(error).slice(0, 160),
      });
      return undefined;
    }
  };

  const herAgent = (): AgentHandle | undefined => {
    const agents = agentsService;
    // 没配 sessionId 就不猜：宁可不投，也不投错会话
    if (agents === undefined || config.sessionId === undefined) return undefined;
    const found = agentRoots(agents).find((agent) => {
      const id = String((agent.session as { id?: string } | undefined)?.id ?? "");
      return config.sessionId === undefined
        ? true
        : id.replace(/^session-/, "") === (config.sessionId ?? "").replace(/^session-/, "");
    });
    if (found !== undefined) onAgentReady?.(found);
    return found;
  };

  /** 她当前这一轮是否正在处理同一私聊线程且尚未发出回复。 */
  const canSteerPrivateThread = (threadKey: string): boolean =>
    herTurnActive && !herReplyInTurn && activeInboundThread === threadKey;

  /** 她正在这一轮里想/做时，同一人的新消息插到下一步，不另起一轮（含图片附件）。 */
  const steerPrivateMessage = async (
    threadKey: string,
    text: string,
    images: Array<{ url: string; file?: string }> = [],
  ): Promise<boolean> => {
    if (!canSteerPrivateThread(threadKey)) return false;
    const agent = herAgent();
    if (agent?.steer === undefined) return false;
    try {
      const content = images.length > 0 ? await withImages(text, images) : [{ type: "text", text }];
      agent.steer({
        id: "private-steer-" + Date.now().toString(36),
        role: "user",
        content,
        source: { kind: "user" },
      });
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "private-steered",
        thread: threadKey,
        chars: text.length,
        images: images.length,
      });
      return true;
    } catch {
      return false;
    }
  };

  const restFile = joinPath(homeDir, "memory", "rest.json");
  interface RestState {
    until: number;
    startedAt: number;
    minutes: number;
    appliedAt: number;
  }
  const readRest = (): RestState | null => {
    try {
      const raw = JSON.parse(readFileSync(restFile, "utf8")) as Partial<RestState>;
      if (typeof raw.until !== "number" || raw.until <= Date.now()) return null;
      return {
        until: raw.until,
        startedAt: typeof raw.startedAt === "number" ? raw.startedAt : Date.now(),
        minutes: typeof raw.minutes === "number" ? raw.minutes : 0,
        appliedAt: typeof raw.appliedAt === "number" ? raw.appliedAt : 0,
      };
    } catch {
      return null;
    }
  };
  const isResting = (): boolean => readRest() !== null;

  const forceAwakeFile = joinPath(homeDir, "memory", "force-awake.json");
  const isForceAwake = (now: Date = new Date()): boolean => {
    try {
      const raw = JSON.parse(readFileSync(forceAwakeFile, "utf8")) as { until?: number };
      return typeof raw.until === "number" && raw.until > now.getTime();
    } catch {
      return false;
    }
  };

  /** 真正的每日固定睡眠窗口（默认 01:00–07:00）；若刚被网页强行唤醒则在有效期内放行。 */
  const isNightSleep = (now: Date = new Date()): boolean => {
    if (isForceAwake(now)) return false;
    if (config.life?.fixedSleep === false) return false;
    const start = config.life?.sleepStartHour ?? 1;
    const end = config.life?.sleepEndHour ?? 7;
    if (start === end) return false;
    const hour = shanghaiHour(now);
    return start < end ? hour >= start && hour < end : hour >= start || hour < end;
  };

  /** 每日固定睡眠窗口内，或她自己在小憩：不叫醒、不投递。 */
  const isFixedSleep = (now: Date = new Date()): boolean => isResting() || isNightSleep(now);

  /** 每拍（约 1 分钟）的睡眠恢复量；不同事件不同设计。 */
  const SLEEP_PER_TICK = {
    night: {
      // 夜间长睡（6 小时 ≈ 360 拍）：显著缓解焦虑/烦躁、温和回升愉悦，孤独只微幅累加（约 +0.09/夜，原 +0.30/夜）。
      emotion: {
        valence: 0.16 / 240,
        anxiety: -0.25 / 240,
        irritation: -0.22 / 240,
        energy: 0.18 / 240,
        loneliness: 0.06 / 240,
      },
      // 整夜按拍回；一晚 6 小时约 +0.90，避免醒来只剩半条命。
      // （不是醒时单次结算——睡眠恢复应该连续发生。）
      body: { stamina: 0.60 / 240, fatigue: -1.44 / 240 },
    },
    rest: {
      // 白天小憩：不额外累加孤独，避免「心情差→去小憩→孤独更高→愉悦更低→再小憩」死循环。
      emotion: {
        valence: 0.12 / 240,
        anxiety: -0.25 / 240,
        irritation: -0.22 / 240,
        energy: 0.15 / 240,
        loneliness: 0,
      },
      body: { stamina: 0.32 / 240, fatigue: -1.44 / 240 },
    },
    faint: {
      // 崩溃时六维一起往下掉：正向维也不再维持，负向维额外衰减。
      emotion: {
        valence: -0.048 / 120,
        anxiety: -0.72 / 120,
        irritation: -0.60 / 120,
        loneliness: -0.06 / 120,
        security: -0.12 / 120,
        energy: -0.12 / 120,
      },
      body: { stamina: 0.35 / 120, fatigue: -0.35 / 120 },
    },
  } as const;

  const sleepKindNow = async (now: Date): Promise<keyof typeof SLEEP_PER_TICK | null> => {
    const collapse = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if (collapse !== null && collapse.sleepUntil > now.getTime()) return "faint";
    if (isResting()) return "rest";
    if (isNightSleep(now)) return "night";
    return null;
  };
  /** 上一拍处于哪种睡眠：用于醒来时诊断情绪有没有被一次性结算。 */
  let lastSleepKindObserved: keyof typeof SLEEP_PER_TICK | null = null;

  const applySleepTick = async (kind: keyof typeof SLEEP_PER_TICK, now: Date): Promise<void> => {
    const profile = SLEEP_PER_TICK[kind];
    try {
      // 必须用 readEmotionRaw：睡眠/小憩期间不能叠加清醒态的孤独→焦虑/烦躁耦合。
      const current = await readEmotionRaw(nodeFileSystem, homeDir, now);
      const next = { ...current, at: now.getTime() } as typeof current;
      for (const [key, delta] of Object.entries(profile.emotion) as Array<[keyof typeof current, number]>) {
        const value = Number(current[key]);
        if (!Number.isFinite(value)) continue;
        next[key] = (key === "valence" ? Math.max(-1, Math.min(1, value + delta)) : Math.max(0, Math.min(1, value + delta))) as never;
      }
      await saveEmotion(nodeFileSystem, homeDir, next);
      await adjustBody(nodeFileSystem, homeDir, profile.body, now).catch(() => undefined);
    } catch {
      // 睡眠恢复失败不影响别的
    }
  };

  const interruptRest = async (reason: string): Promise<boolean> => {
    const current = readRest();
    if (current === null) return false;
    await unlink(restFile).catch(() => undefined);
    const restedMinutes = Number(Math.max(0, (Date.now() - current.startedAt) / 60_000).toFixed(2));
    resetBoredomIdle();
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "rest-interrupted",
      reason,
      plannedMinutes: current.minutes,
      restedMinutes,
    });
    return true;
  };

  const restLastEndFile = joinPath(homeDir, "memory", ".rest-last-end.json");
  const REST_COOLDOWN_MS = 2 * 60 * 60_000;
  const REST_OVERSLEEP_THRESHOLD_MIN = 90;
  interface RestHistoryState {
    endedAt: number;
    day: string;
    todayMinutes: number;
  }
  const shanghaiDayOf = (ms: number): string => isoZoned(new Date(ms), "Asia/Shanghai").slice(0, 10);
  const readRestHistory = (nowMs: number): RestHistoryState => {
    const today = shanghaiDayOf(nowMs);
    try {
      const raw = JSON.parse(readFileSync(restLastEndFile, "utf8")) as Partial<RestHistoryState>;
      const endedAt = typeof raw.endedAt === "number" && Number.isFinite(raw.endedAt) ? raw.endedAt : 0;
      const sameDay = raw.day === today;
      const todayMinutes =
        sameDay && typeof raw.todayMinutes === "number" && Number.isFinite(raw.todayMinutes)
          ? Math.max(0, raw.todayMinutes)
          : 0;
      return { endedAt, day: today, todayMinutes };
    } catch {
      return { endedAt: 0, day: today, todayMinutes: 0 };
    }
  };
  const readLastRestEnd = (): number => readRestHistory(Date.now()).endedAt;

  /** 白天小憩结束时记录累计时长；若今天白天累计超过 90 分钟，触发过量睡眠生理反应（头疼/发沉/心情变差）。 */
  const recordRestEndAndCheckOversleep = async (
    actualMinutes: number,
    nowMs: number,
  ): Promise<{ todayMinutes: number; excessMinutes: number }> => {
    const prev = readRestHistory(nowMs);
    const todayMinutes = Math.round(prev.todayMinutes + Math.max(0, actualMinutes));
    await writeFile(
      restLastEndFile,
      JSON.stringify({ endedAt: nowMs, day: prev.day, todayMinutes }),
      "utf8",
    ).catch(() => undefined);

    const excessMinutes = Math.max(0, todayMinutes - REST_OVERSLEEP_THRESHOLD_MIN);
    if (excessMinutes <= 0) {
      return { todayMinutes, excessMinutes: 0 };
    }

    const factor = Math.min(1, excessMinutes / 90);
    const dValence = -(0.08 + 0.16 * factor);
    const dIrritation = 0.06 + 0.12 * factor;
    const dEnergy = -(0.06 + 0.12 * factor);
    const dFatigue = 0.08 + 0.14 * factor;
    const dStamina = -(0.04 + 0.08 * factor);
    try {
      const nowDate = new Date(nowMs);
      const current = await readEmotionRaw(nodeFileSystem, homeDir, nowDate);
      const next = {
        ...current,
        at: nowMs,
        valence: Math.max(-1, Math.min(1, Number(current.valence ?? 0) + dValence)),
        irritation: Math.max(0, Math.min(1, Number(current.irritation ?? 0) + dIrritation)),
        energy: Math.max(0, Math.min(1, Number(current.energy ?? 0.5) + dEnergy)),
      };
      await saveEmotion(nodeFileSystem, homeDir, next);
      await adjustBody(nodeFileSystem, homeDir, { stamina: dStamina, fatigue: dFatigue }, nowDate);
    } catch {
      // 过量睡眠惩罚写入失败不影响醒来流程
    }
    appendLog(homeDir, "host.ndjson", {
      ts: new Date(nowMs).toISOString(),
      event: "rest-oversleep",
      todayMinutes,
      excessMinutes,
      dValence: Number(dValence.toFixed(3)),
      dIrritation: Number(dIrritation.toFixed(3)),
      dEnergy: Number(dEnergy.toFixed(3)),
      dFatigue: Number(dFatigue.toFixed(3)),
      dStamina: Number(dStamina.toFixed(3)),
    });
    return { todayMinutes, excessMinutes };
  };

  const startRest = async (minutes: number): Promise<string> => {
    const safe = Math.max(1, Math.min(120, Math.round(minutes)));
    if (await isCustomEventRunning().catch(() => false)) {
      return "现在有进行中的自定义事件，先结束事件再休息。";
    }
    if (isResting()) {
      const current = readRest();
      return current === null ? "已经在休息了。" : "已经在休息，还剩 " + Math.ceil((current.until - Date.now()) / 60_000) + " 分钟。";
    }
    const now = Date.now();
    // 生理边界 1 & 2：不困时睡不着；刚睡醒不到 2 小时也睡不着（严重疲惫或明显低落时放行）
    try {
      const emo = await readEmotion(nodeFileSystem, homeDir, new Date(now)).catch(() => null);
      let stamina = 1;
      let fatigue = 0;
      try {
        const st = JSON.parse(await readFile(joinPath(homeDir, "state.json"), "utf8")) as {
          body?: { stamina?: number; fatigue?: number };
        };
        if (typeof st.body?.stamina === "number") stamina = st.body.stamina;
        if (typeof st.body?.fatigue === "number") fatigue = st.body.fatigue;
      } catch {
        // state.json 读不到则用默认值
      }
      const energy = typeof emo?.energy === "number" ? emo.energy : 0.8;
      const valence = typeof emo?.valence === "number" ? emo.valence : 0;
      const anxiety = typeof emo?.anxiety === "number" ? emo.anxiety : 0;
      const irritation = typeof emo?.irritation === "number" ? emo.irritation : 0;

      const lastEnd = readLastRestEnd();
      const sinceLastEnd = lastEnd > 0 ? now - lastEnd : Infinity;
      const severelyTired = stamina <= 0.40 || fatigue >= 0.65 || energy <= 0.40;
      if (sinceLastEnd < REST_COOLDOWN_MS && !severelyTired) {
        const waitMin = Math.max(1, Math.ceil((REST_COOLDOWN_MS - sinceLastEnd) / 60_000));
        appendLog(homeDir, "host.ndjson", {
          ts: new Date(now).toISOString(),
          event: "rest-rejected",
          reason: "cooldown",
          waitMin,
          energy: Number(energy.toFixed(3)),
          stamina: Number(stamina.toFixed(3)),
          fatigue: Number(fatigue.toFixed(3)),
        });
        return `刚睡醒没多久（距上次小憩结束还不到 2 小时，再过约 ${waitMin} 分钟才能再眯），现在睡不着。没事做的时候可以自己找点事做。`;
      }

      const wideAwake =
        energy > 0.70 &&
        stamina > 0.70 &&
        fatigue < 0.30 &&
        valence > -0.25 &&
        anxiety < 0.50 &&
        irritation < 0.50;
      if (wideAwake) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date(now).toISOString(),
          event: "rest-rejected",
          reason: "not-tired",
          energy: Number(energy.toFixed(3)),
          stamina: Number(stamina.toFixed(3)),
          fatigue: Number(fatigue.toFixed(3)),
          valence: Number(valence.toFixed(3)),
        });
        return "现在精力还足、也不困，躺下睡不着。没事做的时候可以自己找点事做。";
      }
    } catch {
      // 读状态失败时不阻断休息
    }
    await writeFile(
      restFile,
      JSON.stringify({ until: now + safe * 60_000, startedAt: now, minutes: safe, appliedAt: now }, null, 2),
      "utf8",
    );
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "rest-start",
      minutes: safe,
    });
    return "去休息 " + safe + " 分钟。休息期间不收消息、不叫醒；体力和情绪会按时间缓慢恢复。现在放下手里的事，不要回话。";
  };

  const restTick = async (): Promise<void> => {
    let raw: Partial<RestState> | null = null;
    try {
      raw = JSON.parse(await readFile(restFile, "utf8")) as Partial<RestState>;
    } catch {
      return;
    }
    if (raw === null || typeof raw.until !== "number") return;
    const now = Date.now();
    const startedAt = typeof raw.startedAt === "number" ? raw.startedAt : now;
    const until = raw.until;
    if (now >= until) {
      const totalMinutes = Math.max(1, Math.min(120, Number(raw.minutes ?? 1)));
      await unlink(restFile).catch(() => undefined);
      const appliedMin = Number(((until - startedAt) / 60_000).toFixed(2));
      const { todayMinutes, excessMinutes } = await recordRestEndAndCheckOversleep(appliedMin, now);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "rest-end",
        minutes: totalMinutes,
        appliedMinutes: appliedMin,
        todayMinutes,
      });
      resetBoredomIdle();
      const wakeMsg =
        excessMinutes > 45
          ? `（小憩醒了。这次休息了 ${totalMinutes} 分钟，今天白天累计已经睡了 ${todayMinutes} 分钟——今天睡太久了，醒来太阳穴发胀头疼、人发昏，心情反而更差了。）`
          : excessMinutes > 0
            ? `（小憩醒了。这次休息了 ${totalMinutes} 分钟，今天白天累计已经睡了 ${todayMinutes} 分钟——今天睡得有点多，醒来脑子发沉、有点头疼。）`
            : `（小憩醒了。休息了 ${totalMinutes} 分钟。）`;
      await notifyWake("rest", wakeMsg).catch(() => undefined);
      return;
    }
  };

  // P1-3: 已移除每轮盲目自动注入（autoRecallNote），改为稳定前缀「记忆目录」+ 她主动调用 recall / read_memory。

  /** 消息真正发来的时间；睡着/小憩后补投时用。 */
  const sentAtLabel = (ms: number): string => {
    const iso = isoZoned(new Date(ms), "Asia/Shanghai");
    const today = isoZoned(new Date(), "Asia/Shanghai").slice(0, 10);
    return iso.slice(0, 10) === today ? iso.slice(11, 16) : iso.slice(5, 16);
  };

  const flushQqNow = async (): Promise<void> => {
    if (bridge === null || pendingQq.length === 0) return;
    if (voiceCallActive) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "qq-voice-call-hold",
        queued: pendingQq.length,
      });
      return;
    }
    if (await isCustomEventRunning()) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "qq-event-hold",
        queued: pendingQq.length,
      });
      return;
    }
    const sleeping = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if ((sleeping !== null && sleeping.sleepUntil > Date.now()) || isFixedSleep()) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: isFixedSleep() ? "qq-daily-sleep-hold" : "qq-sleeping-hold",
        queued: pendingQq.length,
      });
      return;
    }
    const target = await resumeHer();
    if (target === undefined) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "qq-waiting",
        queued: pendingQq.length,
      });
      return;
    }
    const items = pendingQq.splice(0, pendingQq.length);
    // 异步评估会让后到的消息先 push；按入站序号投递
    items.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    // resume 期间可能刚好进入睡眠/小憩：恢复队列，不投
    const sleepAfterResume = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if ((sleepAfterResume !== null && sleepAfterResume.sleepUntil > Date.now()) || isFixedSleep()) {
      pendingQq.unshift(...items);
      persistPendingQueues();
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "qq-delivery-held-sleep",
        queued: pendingQq.length,
      });
      return;
    }
    const groups: Array<{ items: typeof items }> = [];
    const bySender = new Map<string, { items: typeof items }>();
    for (const item of items) {
      // 睡眠/小憩期间同一人的所有块，醒来合并成一条
      if (item.sleepHeld === true && item.userId !== undefined) {
        const key = "sleep:" + item.userId;
        let group = bySender.get(key);
        if (group === undefined) {
          group = { items: [] };
          bySender.set(key, group);
          groups.push(group);
        }
        group.items.push(item);
      } else {
        groups.push({ items: [item] });
      }
    }

    for (const group of groups) {
      const first = group.items[0];
      if (first === undefined) continue;
      const last = group.items[group.items.length - 1] ?? first;
      const heldMinutes = Math.round((Date.now() - first.at) / 60_000);
      let text: string;
      let images: Array<{ url: string; file?: string }>;
      if (group.items.length === 1) {
        text =
          heldMinutes >= 2
            ? first.text + "\n（发送时间：" + sentAtLabel(first.at) + "）"
            : first.text;
        images = first.images ?? [];
      } else {
        const parts = group.items.map((item) =>
          item.text.replace(/\n（要回他，就用 qq_reply 把话发到 QQ。）\s*$/, "").trim(),
        );
        const start = sentAtLabel(first.at);
        const end = sentAtLabel(last.at);
        text =
          parts.join("\n\n") +
          "\n（这些是睡觉期间收到的，发送时间：" +
          (start === end ? start : start + "–" + end) +
          "。）";
        images = group.items.flatMap((item) => item.images ?? []);
      }
      const content =
        images.length > 0
          ? await withImages(text, images)
          : [{ type: "text", text }];
      target.followup({
        id: `qq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        role: "user",
        content,
        source: { kind: "user" },
      });
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "qq-delivered",
        chars: text.length,
        heldMinutes,
        images: images.length,
        mergedCount: group.items.length,
        sentAt: new Date(first.at).toISOString(),
      });
    }
    persistPendingQueues();
  };

  /** 微信消息攒着，等她醒着/在场再投。 */
  const flushWechatNow = async (): Promise<void> => {
    if (pendingWechat.length === 0) return;
    if (voiceCallActive) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "wechat-voice-call-hold",
        queued: pendingWechat.length,
      });
      return;
    }
    if (await isCustomEventRunning()) return;
    const sleeping = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if ((sleeping !== null && sleeping.sleepUntil > Date.now()) || isFixedSleep()) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "wechat-sleep-hold",
        queued: pendingWechat.length,
      });
      return;
    }
    const target = await resumeHer();
    if (target === undefined) return;
    const items = pendingWechat.splice(0, pendingWechat.length);
    items.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    const sleepAfterResume = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if ((sleepAfterResume !== null && sleepAfterResume.sleepUntil > Date.now()) || isFixedSleep()) {
      pendingWechat.unshift(...items);
      persistPendingQueues();
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "wechat-delivery-held-sleep",
        queued: pendingWechat.length,
      });
      return;
    }
    const grouped = new Map<string, typeof items>();
    for (const item of items) {
      const key = item.sender ?? "";
      const bucket = grouped.get(key);
      if (bucket === undefined) grouped.set(key, [item]);
      else bucket.push(item);
    }
    for (const group of grouped.values()) {
      const first = group[0];
      if (first === undefined) continue;
      const heldMinutes = Math.round((Date.now() - first.at) / 60_000);
      const mergedText = group.map((item) => item.text).join("\n\n");
      const text =
        heldMinutes >= 2
          ? mergedText + "\n（发送时间：" + sentAtLabel(first.at) + "）"
          : mergedText;
      const groupImages = group.flatMap((item) => item.images ?? []).slice(0, MAX_MESSAGE_IMAGES);
      const content = await withImages(text, groupImages);
      target.followup({
        id: `wx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        role: "user",
        content: content,
        source: { kind: "user" },
      });
      if (first.sender !== undefined && first.sender !== "") {
        lastWechatThread = {
          sender: first.sender,
          senderName: first.senderName ?? first.sender,
        };
      }
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "wechat-delivered",
        sender: first.sender ?? "",
        chars: text.length,
        mergedCount: group.length,
        heldMinutes,
      });
    }
    persistPendingQueues();
  };

  // 同一个队列只允许一个 flush 在跑，避免两个 flush 抢 splice 导致倒序
  let qqFlushChain: Promise<void> = Promise.resolve();
  const flushQq = (): Promise<void> => {
    qqFlushChain = qqFlushChain.then(() => flushQqNow()).catch(() => undefined);
    return qqFlushChain;
  };
  let wechatFlushChain: Promise<void> = Promise.resolve();
  const flushWechat = (): Promise<void> => {
    wechatFlushChain = wechatFlushChain
      .then(() => flushWechatNow())
      .catch(() => undefined);
    return wechatFlushChain;
  };

  /** 私聊短时缓冲：同一个人连着发几条，合成一次投递；思考中来新消息尽快插队。 */
  interface QqPrivateBuffer {
    timer: ReturnType<typeof setTimeout>;
    texts: Array<{ seq: number; text: string }>;
    notes: string[];
    urls: string[];
    contexts: AppraisalContext[];
    images: Array<{ url: string; file?: string }>;
    sender: string;
    userId: string;
    firstAt: number;
    firstSeq: number;
  }
  interface WechatPrivateBuffer {
    timer: ReturnType<typeof setTimeout>;
    texts: Array<{ seq: number; text: string }>;
    sender: string;
    senderName: string;
    unboundNote: string;
    firstAt: number;
    firstSeq: number;
    context?: AppraisalContext;
    images: Array<{ url: string; file?: string }>;
  }
  const qqPrivateBuffers = new Map<string, QqPrivateBuffer>();
  const wechatPrivateBuffers = new Map<string, WechatPrivateBuffer>();

  const flushQqPrivate = async (userId: string): Promise<boolean> => {
    const buf = qqPrivateBuffers.get(userId);
    if (buf === undefined) return false;
    qqPrivateBuffers.delete(userId);
    clearTimeout(buf.timer);
    buf.texts.sort((a, b) => a.seq - b.seq);
    const quoted = buf.texts.map((item) => `（QQ 上${buf.sender}说：${item.text}）`).join("\n");
    const notes = [...new Set(buf.notes.filter((note) => note !== ""))].join("\n");
    const urls = [...new Set(buf.urls.filter((url) => url !== ""))].join("\n");
    // 情绪评估按投递块做一次：把这一批的文字/图片合在一起交给评估器
    const firstContext = buf.contexts[0];
    if (firstContext !== undefined) {
      const merged: AppraisalContext = {
        ...firstContext,
        text: buf.contexts.map((context) => context.text).join("\n"),
        addressed: buf.contexts.some((context) => context.addressed),
        addressedLines: buf.contexts.flatMap((context) => context.addressedLines ?? []),
        images: buf.contexts.flatMap((context) => context.images ?? []),
        imageFiles: buf.contexts.flatMap((context) => context.imageFiles ?? []),
      };
      void appraiseContext(merged).catch(() => null);
    }
    const threadKey = "qq:" + buf.userId;
    if (await steerPrivateMessage(threadKey, quoted, buf.images)) {
      activeInboundThread = threadKey;
      return true;
    }
    activeInboundThread = threadKey;
    const heldForSleep = (await sleepKindNow(new Date()).catch(() => null)) !== null;
    const heldForEvent = await isCustomEventRunning().catch(() => false);
    pendingQq.push({
      text:
        quoted +
        (notes === "" ? "" : "\n" + notes) +
        (urls === "" ? "" : "\n" + urls) +
        "\n（要回他，就用 qq_reply 把话发到 QQ。）",
      at: buf.firstAt,
      userId: buf.userId,
      seq: buf.firstSeq,
      ...(buf.images.length === 0 ? {} : { images: buf.images }),
      ...(heldForSleep || heldForEvent ? { sleepHeld: true } : {}),
    });
    persistPendingQueues();
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "qq-inbound-batched",
      from: buf.sender,
      count: buf.texts.length,
      ...(buf.images.length === 0 ? {} : { images: buf.images.length }),
    });
    await flushQq();
    return true;
  };

  /** 发前拦截：QQ 私聊真正发出前，如果同一人刚又发来新消息还在缓冲里，取出来交回当前轮。 */
  const consumeQqPrivateForPreSend = async (userId: string): Promise<string | null> => {
    const buf = qqPrivateBuffers.get(userId);
    if (buf === undefined) return null;
    qqPrivateBuffers.delete(userId);
    clearTimeout(buf.timer);
    buf.texts.sort((a, b) => a.seq - b.seq);
    const incoming = buf.texts.map((item) => `（QQ 上${buf.sender}说：${item.text}）`).join("\n");
    const notes = [...new Set(buf.notes.filter((note) => note !== ""))];
    const urls = [...new Set(buf.urls.filter((url) => url !== ""))];
    const firstContext = buf.contexts[0];
    if (firstContext !== undefined) {
      const merged: AppraisalContext = {
        ...firstContext,
        text: buf.contexts.map((context) => context.text).join("\n"),
        addressed: buf.contexts.some((context) => context.addressed),
        addressedLines: buf.contexts.flatMap((context) => context.addressedLines ?? []),
        images: buf.contexts.flatMap((context) => context.images ?? []),
        imageFiles: buf.contexts.flatMap((context) => context.imageFiles ?? []),
      };
      void appraiseContext(merged).catch(() => null);
    }
    const threadKey = "qq:" + buf.userId;
    herReplyInTurn = false;
    activeInboundThread = threadKey;
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "private-send-intercepted",
      channel: "qq",
      target: buf.userId,
      count: buf.texts.length,
      images: buf.images.length,
    });
    if (buf.images.length > 0) {
      const steered = await steerPrivateMessage(
        threadKey,
        [incoming, ...notes, ...urls].filter((part) => part !== "").join("\n"),
        buf.images,
      );
      if (steered) {
        return "发出前对方刚又发来新消息（含图片，已附在下一步），刚才那条还没发出去。";
      }
      pendingQq.push({
        text:
          incoming +
          (notes.length === 0 ? "" : "\n" + notes.join("\n")) +
          (urls.length === 0 ? "" : "\n" + urls.join("\n")) +
          "\n（要回他，就用 qq_reply 把话发到 QQ。）",
        at: buf.firstAt,
        userId: buf.userId,
        seq: buf.firstSeq,
        images: buf.images,
      });
      persistPendingQueues();
      void flushQq();
    }
    return formatInterceptedPrivateNotice(incoming, [...notes, ...urls]);
  };

  const bufferQqPrivate = (
    userId: string,
    sender: string,
    text: string,
    note: string,
    url: string,
    seq: number,
    context: AppraisalContext,
    images: Array<{ url: string; file?: string }> = [],
  ): void => {
    let buf = qqPrivateBuffers.get(userId);
    if (buf === undefined) {
      buf = {
        timer: setTimeout(() => undefined, 0),
        texts: [],
        notes: [],
        urls: [],
        contexts: [],
        images: [],
        sender,
        userId,
        firstAt: Date.now(),
        firstSeq: seq,
      };
      qqPrivateBuffers.set(userId, buf);
    }
    buf.sender = sender;
    buf.texts.push({ seq, text });
    buf.contexts.push(context);
    if (note !== "") buf.notes.push(note);
    if (url !== "") buf.urls.push(url);
    for (const image of images) {
      if (buf.images.length < MAX_MESSAGE_IMAGES) {
        buf.images.push(image);
      } else {
        buf.urls.push("（另有图片地址：" + image.url + "）");
      }
    }
    clearTimeout(buf.timer);
    const hasAttachment =
      buf.images.length > 0 ||
      buf.urls.length > 0 ||
      buf.contexts.some((item) => (item.images?.length ?? 0) > 0 || (item.imageFiles?.length ?? 0) > 0);
    const delayMs = computePrivateBufferDelayMs({
      texts: buf.texts,
      hasAttachment,
      canSteerNow: canSteerPrivateThread("qq:" + userId),
    });
    buf.timer = setTimeout(() => {
      void flushQqPrivate(userId);
    }, delayMs);
    buf.timer.unref?.();
  };

  /** 发前拦截：微信私聊真正发出前，如果同一人刚又发来新消息还在缓冲里，取出来交回当前轮。 */
  const consumeWechatPrivateForPreSend = async (sender: string): Promise<string | null> => {
    const buf = wechatPrivateBuffers.get(sender);
    if (buf === undefined) return null;
    wechatPrivateBuffers.delete(sender);
    clearTimeout(buf.timer);
    buf.texts.sort((a, b) => a.seq - b.seq);
    const incoming = buf.texts
      .map((item) => `（微信上${buf.senderName}（${buf.sender}）说：${item.text}）`)
      .join("\n");
    if (buf.context !== undefined) {
      void appraiseContext({
        ...buf.context,
        text: buf.texts.map((item) => item.text).join("\n"),
      }).catch(() => null);
    }
    const threadKey = "wechat:" + buf.sender;
    herReplyInTurn = false;
    activeInboundThread = threadKey;
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "private-send-intercepted",
      channel: "wechat",
      target: buf.sender,
      count: buf.texts.length,
      images: buf.images.length,
    });
    if (buf.images.length > 0) {
      const steered = await steerPrivateMessage(threadKey, incoming + buf.unboundNote, buf.images);
      if (steered) {
        return "发出前对方刚又发来新消息（含图片，已附在下一步），刚才那条还没发出去。";
      }
      pendingWechat.push({
        text: incoming + buf.unboundNote + "\n（要回，就用 wechat_reply 把话发到微信。）",
        at: buf.firstAt,
        seq: buf.firstSeq,
        sender: buf.sender,
        senderName: buf.senderName,
        images: buf.images,
      });
      persistPendingQueues();
      void flushWechat();
    }
    return formatInterceptedPrivateNotice(incoming, buf.unboundNote === "" ? [] : [buf.unboundNote]);
  };

  const flushWechatPrivate = async (sender: string): Promise<boolean> => {
    const buf = wechatPrivateBuffers.get(sender);
    if (buf === undefined) return false;
    wechatPrivateBuffers.delete(sender);
    clearTimeout(buf.timer);
    buf.texts.sort((a, b) => a.seq - b.seq);
    const quoted = buf.texts.map((item) => `（微信上${buf.senderName}（${buf.sender}）说：${item.text}）`).join("\n");
    if (buf.context !== undefined) {
      void appraiseContext({
        ...buf.context,
        text: buf.texts.map((item) => item.text).join("\n"),
      }).catch(() => null);
    }
    const threadKey = "wechat:" + buf.sender;
    if (await steerPrivateMessage(threadKey, quoted + buf.unboundNote, buf.images)) {
      activeInboundThread = threadKey;
      return true;
    }
    activeInboundThread = threadKey;
    pendingWechat.push({
      text: quoted + buf.unboundNote + "\n（要回，就用 wechat_reply 把话发到微信。）",
      at: buf.firstAt,
      seq: buf.firstSeq,
      sender: buf.sender,
      senderName: buf.senderName,
      ...(buf.images.length === 0 ? {} : { images: buf.images }),
    });
    persistPendingQueues();
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wechat-inbound-batched",
      sender,
      count: buf.texts.length,
    });
    await flushWechat();
    return true;
  };

  const bufferWechatPrivate = (
    sender: string,
    senderName: string,
    text: string,
    unboundNote: string,
    seq: number,
    context: AppraisalContext,
    images: Array<{ url: string; file?: string }> = [],
  ): void => {
    let buf = wechatPrivateBuffers.get(sender);
    if (buf === undefined) {
      buf = {
        timer: setTimeout(() => undefined, 0),
        texts: [],
        sender,
        senderName,
        unboundNote,
        firstAt: Date.now(),
        firstSeq: seq,
        context,
        images: [],
      };
      wechatPrivateBuffers.set(sender, buf);
    }
    buf.senderName = senderName;
    buf.texts.push({ seq, text });
    if (unboundNote !== "") buf.unboundNote = unboundNote;
    buf.context = context;
    for (const image of images) {
      if (buf.images.length < MAX_MESSAGE_IMAGES) buf.images.push(image);
    }
    clearTimeout(buf.timer);
    const delayMs = computePrivateBufferDelayMs({
      texts: buf.texts,
      hasAttachment: buf.images.length > 0,
      canSteerNow: canSteerPrivateThread("wechat:" + sender),
    });
    buf.timer = setTimeout(() => {
      void flushWechatPrivate(sender);
    }, delayMs);
    buf.timer.unref?.();
  };

  /** 微信群：和 QQ 共用一套“缓存够数/到点才投、@/点名整批立刻投”的机制。 */
  const WECHAT_GROUP_FLUSH_COUNT = 10;
  const WECHAT_GROUP_FLUSH_MS = 180_000;
  const WECHAT_PREMIUM_FLUSH_COUNT = 5;
  const WECHAT_PREMIUM_FLUSH_MS = 15_000;
  const wechatPremiumGroups = (): string[] => wechatRuntimeConfig?.premiumGroups ?? [];
  const isWechatPremiumGroup = (groupId: string, groupName: string): boolean => {
    const groups = wechatPremiumGroups();
    return groups.includes(groupId) || groups.includes(groupName);
  };
  const wechatGroupBuffers = new Map<
    string,
    {
      groupId: string;
      groupName: string;
      lines: string[];
      images: Array<{ url: string; file?: string; token: string; from: string }>;
      extra: Array<{ token: string; from: string; url: string }>;
      imagesOff: boolean;
      firstAt: number;
      firstSeq: number;
      premium: boolean;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  const wechatGroupLastDelivered = new Map<string, number>();
  const wechatGroupNewEntities = new Map<string, string[]>();
  const wechatGroupReplyBackoff = new Map<string, { extraMs: number; lastReplyAt: number }>();
  const noteWechatGroupReply = (groupId: string): void => {
    const now = Date.now();
    const prev = wechatGroupReplyBackoff.get(groupId);
    const recent =
      prev !== undefined && now - prev.lastReplyAt <= 30 * 60_000 ? prev.extraMs : 0;
    wechatGroupReplyBackoff.set(groupId, {
      extraMs: Math.min(10 * 60_000, recent + 60_000),
      lastReplyAt: now,
    });
  };
  const wechatGroupBackoff = (groupId: string, now: number): number => {
    const state = wechatGroupReplyBackoff.get(groupId);
    if (state === undefined) return 0;
    if (now - state.lastReplyAt > 30 * 60_000) {
      wechatGroupReplyBackoff.delete(groupId);
      return 0;
    }
    return state.extraMs;
  };
  const flushWechatGroup = async (groupId: string, force = false): Promise<boolean> => {
    const buf = wechatGroupBuffers.get(groupId);
    if (buf === undefined || buf.lines.length === 0) return false;
    const now = Date.now();
    if (!force) {
      const enough = buf.lines.length >= (buf.premium ? WECHAT_PREMIUM_FLUSH_COUNT : WECHAT_GROUP_FLUSH_COUNT);
      const aged = now - buf.firstAt >= (buf.premium ? WECHAT_PREMIUM_FLUSH_MS : WECHAT_GROUP_FLUSH_MS);
      if (!enough && !aged) return false;
      // 高级群不退避，普通群保留反刷屏节奏。
      if (!buf.premium) {
        const last = wechatGroupLastDelivered.get(groupId) ?? 0;
        if (last > 0 && now - last < WECHAT_GROUP_FLUSH_MS + wechatGroupBackoff(groupId, now)) {
          return false;
        }
      }
    }
    if (buf.timer !== undefined) clearTimeout(buf.timer);
    wechatGroupBuffers.delete(groupId);
    const newEntities = wechatGroupNewEntities.get(groupId) ?? [];
    wechatGroupNewEntities.delete(groupId);
    const extraNotes = buf.extra.map((item) => item.token + "：地址：" + item.url);
    const text =
      "（微信群里「" +
      buf.groupName +
      "」（" +
      buf.groupId +
      "）刚才这些话：\n" +
      buf.lines.map((line, index) => `${index + 1}. ${line}`).join("\n") +
      "\n）" +
      (newEntities.length === 0
        ? ""
        : "\n（微信里出现了几个新档案：" +
          newEntities.join("；") +
          "。合并用 edit_profile(action=merge, ...)，查资料用 lookup_person。）") +
      (buf.imagesOff ? "\n（收图关了，群里的图片没有给我。）" : "") +
      (extraNotes.length === 0 ? "" : "\n" + extraNotes.join("\n")) +
      "\n（要回，就用 wechat_reply 把话发到这个群。）";
    pendingWechat.push({
      text,
      at: buf.firstAt,
      seq: buf.firstSeq,
      sender: buf.groupId,
      senderName: buf.groupName,
      ...(buf.images.length === 0 ? {} : { images: buf.images.slice(0, MAX_MESSAGE_IMAGES) }),
    });
    lastWechatThread = { sender: buf.groupId, senderName: buf.groupName };
    wechatGroupLastDelivered.set(buf.groupId, now);
    persistPendingQueues();
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wechat-group-delivered",
      groupId: buf.groupId,
      groupName: buf.groupName,
      lines: buf.lines.length,
      forced: force,
    });
    await flushWechat();
    return true;
  };
  const flushWechatGroups = async (): Promise<void> => {
    for (const groupId of [...wechatGroupBuffers.keys()]) {
      await flushWechatGroup(groupId).catch(() => false);
    }
  };
  /** 高级群不等 3 分钟心跳：5 条立刻投，否则 15 秒后投。 */
  const scheduleWechatGroupFlush = (groupId: string, buf: {
    lines: string[];
    premium: boolean;
    timer?: ReturnType<typeof setTimeout>;
  }): void => {
    if (!buf.premium) return;
    if (buf.timer !== undefined) clearTimeout(buf.timer);
    if (buf.lines.length >= WECHAT_PREMIUM_FLUSH_COUNT) {
      void flushWechatGroup(groupId).catch(() => false);
      return;
    }
    buf.timer = setTimeout(() => {
      void flushWechatGroup(groupId).catch(() => false);
    }, WECHAT_PREMIUM_FLUSH_MS);
    buf.timer.unref?.();
  };

  const handleWechatGroup = async (message: WechatIncoming, seq: number): Promise<boolean> => {
    const groupId = message.roomId ?? "";
    if (groupId === "") return false;
    const groupName = (message.roomName ?? "").trim() || groupId;
    const groups = wechatRuntimeConfig?.groups ?? [];
    const allowAll = wechatRuntimeConfig?.allowAllGroups === true;
    const allowed = allowAll || groups.includes(groupId) || groups.includes(groupName);
    if (!allowed) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "wechat-group-ignored",
        groupId,
        groupName,
        why: "not-in-whitelist",
      });
      return true;
    }
    const senderName = (message.senderName ?? "").trim() || message.sender;
    const calledMe =
      message.mentionedSelf || /索拉里斯|小索拉|索拉|小索|solaris/i.test(message.text);
    let buf = wechatGroupBuffers.get(groupId);
    if (buf === undefined) {
      buf = {
        groupId,
        groupName,
        lines: [],
        images: [],
        extra: [],
        imagesOff: false,
        firstAt: Date.now(),
        firstSeq: seq,
        premium: isWechatPremiumGroup(groupId, groupName),
      };
      wechatGroupBuffers.set(groupId, buf);
    }
    const newEntityLabel = await rememberWechatGroupSender(message.sender, senderName || null);
    if (newEntityLabel !== null) {
      const list = wechatGroupNewEntities.get(groupId) ?? [];
      list.push(newEntityLabel);
      wechatGroupNewEntities.set(groupId, list);
    }
    const imageTokens: string[] = [];
    if (message.images.length > 0) {
      if (!imagePrefs.group) {
        buf.imagesOff = true;
      } else {
        const start = buf.images.length + buf.extra.length;
        message.images.forEach((path, index) => {
          const token = imageToken(start + index);
          imageTokens.push(token);
          recentImages.push({
            url: path,
            thread: "wechat:group:" + groupId,
            label: senderName,
            token,
            at: Date.now(),
            file: path,
          });
          if (buf.images.length < MAX_MESSAGE_IMAGES) {
            buf.images.push({ url: path, file: path, token, from: senderName });
          } else {
            buf.extra.push({ token, from: senderName, url: path });
          }
        });
        if (recentImages.length > 30) recentImages.splice(0, recentImages.length - 30);
        persistRecentImages();
      }
    }
    let text = message.text;
    for (const token of imageTokens) {
      text = text.replace("[图片]", "[" + token + "]");
    }
    for (const token of imageTokens) {
      if (!text.includes("[" + token + "]")) text += " [" + token + "]";
    }
    const line = (calledMe ? "【叫我】" : "") + senderName + "：" + text;
    buf.lines.push(line);
    if (buf.lines.length > 12) buf.lines.shift();
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: calledMe ? "wechat-group-mentioned" : "wechat-group-buffered",
      groupId,
      groupName,
      sender: message.sender,
      senderName,
      chars: message.text.length,
      buffered: buf.lines.length,
    });
    // 被点名/@：把这一批一起投，而不是单条.
    if (calledMe) {
      lastInboundChannel = "wechat";
      await touchInbound(nodeFileSystem, homeDir).catch(() => undefined);
      await flushWechatGroup(groupId, true);
    } else {
      scheduleWechatGroupFlush(groupId, buf);
    }
    return true;
  };

  const clearPrivateBuffers = (): void => {
    for (const buf of qqPrivateBuffers.values()) clearTimeout(buf.timer);
    qqPrivateBuffers.clear();
    for (const buf of wechatPrivateBuffers.values()) clearTimeout(buf.timer);
    wechatPrivateBuffers.clear();
    for (const buf of wechatGroupBuffers.values()) {
      if (buf.timer !== undefined) clearTimeout(buf.timer);
    }
    wechatGroupBuffers.clear();
    wechatGroupLastDelivered.clear();
    wechatGroupReplyBackoff.clear();
  };
  stops.push(clearPrivateBuffers);

  /** 装配时抓：图片要先经它收进会话。 */
  const pickService = (name: string): unknown => {
    try {
      return (ctx as unknown as { get?: (key: string) => unknown }).get?.(name);
    } catch {
      return undefined;
    }
  };
  const attachmentsService = pickService("attachments") as
    | { admitPromptContent(content: unknown[]): Promise<unknown[]> }
    | undefined;

  /** 把文字和最多两张图组成一条能投递的消息。 */
  /** 一条消息最多带几张图给她看（群/私聊一致）。 */
  const MAX_MESSAGE_IMAGES = 2;

  /** 在 NTQQ 本地缓存里按文件 hash 找图（NapCat 的 file 名就是 hash）。 */
  const findCachedImage = async (file: string): Promise<Buffer | null> => {
    const base = file.replace(/\.[^.]+$/, "").toLowerCase();
    if (base.length < 16) return null;
    const root = joinPath(process.env.USERPROFILE ?? "", "Documents", "Tencent Files");
    const matches = async (dir: string): Promise<Buffer | null> => {
      try {
        const entries = await readdir(dir);
        for (const name of entries) {
          const bare = name.replace(/\.[^.]+$/, "").toLowerCase();
          if (bare === base || bare.startsWith(base + "_")) {
            return await readFile(joinPath(dir, name)).catch(() => null);
          }
        }
      } catch {
        // 目录不存在
      }
      return null;
    };
    try {
      const accounts = await readdir(root, { withFileTypes: true });
      for (const account of accounts) {
        if (!account.isDirectory()) continue;
        const nt = joinPath(root, account.name, "nt_qq", "nt_data");
        const months = (await readdir(joinPath(nt, "Pic")).catch(() => [] as string[])).slice().reverse();
        // 先在所有月份的 Ori 里找原图（动图只在 Ori；Thumb 是静态缩略图）
        for (const month of months) {
          const found = await matches(joinPath(nt, "Pic", month, "Ori"));
          if (found !== null) return found;
        }
        for (const month of months) {
          const found = await matches(joinPath(nt, "Pic", month, "Thumb"));
          if (found !== null) return found;
        }
        const emojiMonths = (await readdir(joinPath(nt, "Emoji", "emoji-recv")).catch(() => [] as string[])).slice().reverse();
        for (const month of emojiMonths) {
          const found = await matches(joinPath(nt, "Emoji", "emoji-recv", month, "Ori"));
          if (found !== null) return found;
        }
        for (const month of emojiMonths) {
          const found = await matches(joinPath(nt, "Emoji", "emoji-recv", month, "Thumb"));
          if (found !== null) return found;
        }
        for (const kind of ["Ori", "Thumb"]) {
          const found = await matches(joinPath(nt, "Emoji", "personal_emoji", kind));
          if (found !== null) return found;
        }
      }
    } catch {
      // 没有本地缓存
    }
    return null;
  };

  /** 把 QQ 的图片文件名解析成本机可读文件（NapCat get_image / NTQQ 缓存）。 */
  const resolveLocalImageFile = async (file?: string): Promise<string | null> => {
    if (file === undefined || file === "") return null;
    if (existsSync(file)) return file;
    const madeDir = joinPath(homeDir, "made");
    await mkdir(madeDir, { recursive: true }).catch(() => undefined);
    const safe = file.replace(/[^\w.-]/g, "_").slice(-80);
    const writeTemp = async (bytes: Buffer, ext: string): Promise<string> => {
      const target = joinPath(madeDir, ".qq-image-" + safe + ext);
      await writeFile(target, bytes);
      return target;
    };
    if (bridge !== null) {
      const got = (await bridge.imageBase64(file).catch(() => ({ ok: false }))) as {
        ok: boolean;
        base64?: string;
        path?: string;
      };
      if (got.path !== undefined && existsSync(got.path)) return got.path;
      if (got.base64 !== undefined && got.base64 !== "") {
        return writeTemp(Buffer.from(got.base64, "base64"), ".img");
      }
    }
    const cached = await findCachedImage(file);
    if (cached !== null && isImageBytes(cached)) return writeTemp(cached, ".img");
    return null;
  };

  const imageMediaType = (bytes: Buffer): string => {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
    if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
    return "image/jpeg";
  };

  const isImageBytes = (bytes: Buffer): boolean =>
    (bytes[0] === 0x89 && bytes[1] === 0x50) ||
    (bytes[0] === 0xff && bytes[1] === 0xd8) ||
    (bytes[0] === 0x47 && bytes[1] === 0x49) ||
    (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45);

  const withImages = async (text: string, refs: Array<{ url: string; file?: string }>): Promise<unknown[]> => {
    const plain = [{ type: "text", text }];
    if (refs.length === 0 || attachmentsService === undefined) return plain;
    const loaded: unknown[] = [];
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36";
    for (const ref of refs.slice(0, MAX_MESSAGE_IMAGES)) {
      const url = ref.url.replace(/&amp;/g, "&");
      let bytes: Buffer | null = null;
      let mediaType = "image/jpeg";
      // 微信 DB 下载器给的是本机文件路径，不走网络
      if (existsSync(url)) {
        try {
          bytes = await readFile(url);
          mediaType = imageMediaType(bytes);
        } catch {
          bytes = null;
        }
      }
      if (bytes === null) {
        try {
        const response = await fetch(url, {
          headers: { "user-agent": ua, referer: "https://q.qq.com/" },
        });
        if (response.ok) {
          bytes = Buffer.from(await response.arrayBuffer());
          mediaType = response.headers.get("content-type") ?? mediaType;
        } else {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "image-fetch-http",
            status: response.status,
          });
        }
      } catch (error) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "image-fetch-error",
          error: String(error).slice(0, 120),
        });
      }
      }

      if (bytes === null || bytes.length === 0) {
        // Node fetch 被 QQ 图床挡时，退回本机 curl（带 UA/Referer）
        try {
          const tmp = joinPath(homeDir, "made", ".incoming-image.bin");
          await mkdir(joinPath(homeDir, "made"), { recursive: true });
          await execFileAsync(
            "curl.exe",
            ["-sS", "-L", "-A", ua, "-e", "https://q.qq.com/", "--max-time", "20", "-o", tmp, url],
            { timeout: 25_000, windowsHide: true, maxBuffer: 1024 * 1024 },
          );
          const info = await stat(tmp);
          if (info.size > 0) {
            bytes = await readFile(tmp);
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "image-fetch-curl",
              bytes: info.size,
            });
          }
        } catch (error) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "image-fetch-curl-failed",
            error: String(error).slice(0, 120),
          });
        }
      }

      if ((bytes === null || bytes.length === 0) && ref.file !== undefined) {
        // 本地已下载过的图（手动补投/缓存）不再依赖会过期的 URL
        const local = await resolveLocalImageFile(ref.file).catch(() => null);
        if (local !== null) {
          try {
            bytes = await readFile(local);
            mediaType = guessMediaType(local) ?? mediaType;
          } catch {
            bytes = null;
          }
        }
      }

      if (bytes !== null && bytes.length > 0 && !isImageBytes(bytes)) {
        appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "image-bad-bytes", bytes: bytes.length });
        bytes = null;
      }

      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "image-ref",
        hasFile: ref.file !== undefined,
      });
      if ((bytes === null || bytes.length === 0) && ref.file !== undefined && bridge !== null) {
        const got = (await bridge.imageBase64(ref.file).catch(() => ({ ok: false }))) as { ok: boolean; base64?: string; path?: string; raw?: string; error?: string };
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "image-getapi",
          ok: got.ok === true,
          raw: got.raw ?? got.error ?? "",
        });
        if (got.base64 !== undefined && got.base64 !== "") {
          bytes = Buffer.from(got.base64, "base64");
        } else if (got.path !== undefined) {
          bytes = await readFile(got.path).catch(() => null);
        }
      }

      if ((bytes === null || bytes.length === 0) && ref.file !== undefined) {
        const cached = await findCachedImage(ref.file);
        if (cached !== null && isImageBytes(cached)) {
          bytes = cached;
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "image-local-cache",
            bytes: cached.length,
          });
        }
      }

      if (bytes === null || bytes.length === 0) continue;
      if (!isImageBytes(bytes)) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "image-bad-bytes",
          bytes: bytes.length,
        });
        continue;
      }
      loaded.push({ type: "image", data: bytes.toString("base64"), mediaType: imageMediaType(bytes) });
    }
    if (loaded.length === 0) return plain;
    const parts: unknown[] = [];
    let remaining = text;
    let used = 0;
    for (let i = 0; i < loaded.length; i += 1) {
      const marker = imageSlot(imageToken(i));
      const at = remaining.indexOf(marker);
      if (at < 0) continue;
      const before = remaining.slice(0, at);
      if (before !== "") parts.push({ type: "text", text: before });
      parts.push(loaded[i]);
      remaining = remaining.slice(at + marker.length);
      used += 1;
    }
    if (remaining !== "") parts.push({ type: "text", text: remaining });
    for (let i = used; i < loaded.length; i += 1) parts.push(loaded[i]);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "image-parts",
      images: loaded.length,
      interleaved: used,
    });
    try {
      return await attachmentsService.admitPromptContent(parts);
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "image-admit-failed",
        error: String(error).slice(0, 120),
      });
      return plain;
    }
  };

  // —— 绘画私教课（老师会话管理、双向消息投递与 30 分钟/15 轮控制） ——
  let artClassState: ArtClassState = readArtClassState(homeDir);
  interface ArtTeacherPendingTurn {
    lessonId: string;
    dir: string;
    turn: ArtClassPendingTurn;
    retries: number;
    error?: string;
    beforeFiles: Map<string, number>;
    texts: string[];
  }
  let artTeacherPendingTurn: ArtTeacherPendingTurn | null = null;
  getArtTeacherSessionId = () => artClassState.teacherSessionId;

  const bareId = (value: unknown): string => String(value ?? "").replace(/^session-/, "");

  const findAgentBySessionId = (sessionId: string): AgentHandle | undefined => {
    if (agentsService === undefined) return undefined;
    const wanted = bareId(sessionId);
    if (wanted === "") return undefined;
    return agentRoots(agentsService).find(
      (agent) => bareId((agent.session as { id?: string } | undefined)?.id) === wanted,
    );
  };

  const ensureTeacherModel = (agent: AgentHandle): void => {
    const withModel = agent as unknown as {
      model?: {
        current?: () => { provider?: string; model?: string } | undefined;
        select?: (selection: { provider: string; model: string }) => void;
      };
    };
    const cur = withModel.model?.current?.();
    if (cur?.provider === ART_TEACHER_PROVIDER && cur?.model === ART_TEACHER_MODEL) return;
    try {
      withModel.model?.select?.({ provider: ART_TEACHER_PROVIDER, model: ART_TEACHER_MODEL });
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "art-teacher-model-selected",
        provider: ART_TEACHER_PROVIDER,
        model: ART_TEACHER_MODEL,
      });
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "art-teacher-model-select-failed",
        error: String(error).slice(0, 160),
      });
    }
  };

  const findRoomWorkspaceId = (): string | undefined => {
    const registry = (ctx as unknown as {
      get?: (name: string) => {
        list?: () => Array<{ id?: string; path?: string }>;
        all?: () => Array<{ id?: string; path?: string }>;
      } | undefined;
    }).get?.("workspaceRegistry");
    const list = registry?.list?.() ?? registry?.all?.() ?? [];
    const target = joinPath(homeDir, "room").toLowerCase().replace(/\//g, "\\");
    const hit = list.find((w) => String(w.path ?? "").toLowerCase().replace(/\//g, "\\") === target);
    return typeof hit?.id === "string" && hit.id !== "" ? hit.id : undefined;
  };

  const ensureTeacherTitle = async (agent: AgentHandle, sessionId: string): Promise<void> => {
    try {
      const titles = (ctx as unknown as {
        get?: (name: string) => {
          titleOf?: (session: unknown) => string | undefined;
          rename?: (session: unknown, title: string) => unknown;
        } | undefined;
      }).get?.("sessionTitle");
      if (titles !== undefined && typeof titles.rename === "function") {
        const cur = typeof titles.titleOf === "function" ? titles.titleOf(agent.session) : undefined;
        if (cur !== ART_TEACHER_TITLE) {
          titles.rename(agent.session, ART_TEACHER_TITLE);
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "art-teacher-title-locked",
            sessionId,
            title: ART_TEACHER_TITLE,
          });
        }
        return;
      }
      const controller = (ctx as unknown as {
        get?: (name: string) => {
          rename?: (req: { sessionId: string; title: string }) => Promise<unknown>;
        } | undefined;
      }).get?.("sessionController");
      if (typeof controller?.rename === "function") {
        await controller.rename({ sessionId, title: ART_TEACHER_TITLE }).catch(() => undefined);
      }
    } catch {
      // 重命名失败不影响上课
    }
  };

  // 插件启动/重载时，如果已有持久化的老师会话，主动把它的标题钉成「绘画私教老师」
  if (artClassState.teacherSessionId !== undefined) {
    const existingTeacherId = artClassState.teacherSessionId;
    setTimeout(() => {
      if (!stillCurrent()) return;
      const live = findAgentBySessionId(existingTeacherId);
      if (live !== undefined) {
        void ensureTeacherTitle(live, existingTeacherId);
        return;
      }
      const controller = (ctx as unknown as {
        get?: (name: string) => {
          rename?: (req: { sessionId: string; title: string }) => Promise<unknown>;
        } | undefined;
      }).get?.("sessionController");
      if (typeof controller?.rename === "function") {
        void controller
          .rename({ sessionId: existingTeacherId, title: ART_TEACHER_TITLE })
          .then(() => {
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "art-teacher-title-locked",
              sessionId: existingTeacherId,
              title: ART_TEACHER_TITLE,
            });
          })
          .catch((error: unknown) => {
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "art-teacher-title-lock-failed",
              sessionId: existingTeacherId,
              error: String(error).slice(0, 160),
            });
          });
      }
    }, 3000);
  }

  const ensureArtTeacherAgent = async (): Promise<AgentHandle | null> => {
    artClassState = readArtClassState(homeDir);
    const controller = (ctx as unknown as {
      get?: (name: string) => {
        resume?: (sessionId: string) => Promise<unknown>;
        create?: (req: { workspaceId?: string; cwd?: string }) => Promise<{ sessionId?: string }>;
        rename?: (req: { sessionId: string; title: string }) => Promise<unknown>;
      } | undefined;
    }).get?.("sessionController");

    // 1. 已有持久化老师会话：先找内存，再尝试用裸 UUID / 带前缀 ID 恢复；绝不自动新建分身覆盖老会话
    if (artClassState.teacherSessionId !== undefined) {
      const savedTeacherId = artClassState.teacherSessionId;
      const live = findAgentBySessionId(savedTeacherId);
      if (live !== undefined) {
        ensureTeacherModel(live);
        await ensureTeacherTitle(live, savedTeacherId);
        return live;
      }
      const bare = bareId(savedTeacherId);
      const candidates = Array.from(
        new Set([bare, savedTeacherId, `session-${bare}`].filter((id) => id !== "")),
      );
      let lastError: unknown;
      if (typeof controller?.resume === "function") {
        for (const candidate of candidates) {
          try {
            await controller.resume(candidate);
            const resumed = findAgentBySessionId(savedTeacherId);
            if (resumed !== undefined) {
              ensureTeacherModel(resumed);
              await ensureTeacherTitle(resumed, savedTeacherId);
              return resumed;
            }
          } catch (error) {
            lastError = error;
          }
        }
      }
      if (agentsService !== undefined) {
        const resumable = agentsService as unknown as {
          resume?: (options: { resumeSessionId: string }) => Promise<{ agent?: AgentHandle }>;
        };
        if (typeof resumable.resume === "function") {
          for (const candidate of candidates) {
            try {
              const handle = await resumable.resume({ resumeSessionId: candidate });
              const resumed = handle.agent ?? findAgentBySessionId(savedTeacherId);
              if (resumed !== undefined) {
                ensureTeacherModel(resumed);
                await ensureTeacherTitle(resumed, savedTeacherId);
                return resumed;
              }
            } catch (error) {
              lastError = error;
            }
          }
        }
      }
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "art-teacher-resume-failed",
        sessionId: savedTeacherId,
        candidates,
        error: extractArtErrorMessage(lastError, "resume returned without loading session").slice(0, 160),
      });
      return null;
    }

    // 2. 创建新的绘画老师会话（挂在 room 工作区下）
    const roomDir = joinPath(homeDir, "room");
    await mkdir(roomDir, { recursive: true });
    let createdSessionId: string | undefined;
    if (typeof controller?.create === "function") {
      const workspaceId = findRoomWorkspaceId();
      const created = await controller.create(workspaceId ? { workspaceId } : { cwd: roomDir });
      createdSessionId = typeof created?.sessionId === "string" ? created.sessionId : undefined;
    } else if (agentsService !== undefined) {
      const creatable = agentsService as unknown as {
        create?: (opts: {
          cwd?: string;
          agentOptions?: { provider: string; model: string };
        }) => Promise<{ agent?: AgentHandle }>;
      };
      if (typeof creatable.create === "function") {
        const res = await creatable.create({
          cwd: roomDir,
          agentOptions: { provider: ART_TEACHER_PROVIDER, model: ART_TEACHER_MODEL },
        });
        const sid = (res.agent?.session as { id?: string } | undefined)?.id;
        if (typeof sid === "string" && sid !== "") createdSessionId = sid;
      }
    }
    if (createdSessionId === undefined) return null;
    artClassState = { ...artClassState, teacherSessionId: createdSessionId };
    saveArtClassState(homeDir, artClassState);
    const agent = findAgentBySessionId(createdSessionId);
    if (agent === undefined) return null;
    ensureTeacherModel(agent);
    await ensureTeacherTitle(agent, createdSessionId);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "art-teacher-session-created",
      sessionId: createdSessionId,
    });
    return agent;
  };

  const snapshotLessonFiles = async (dir: string): Promise<Map<string, number>> => {
    const out = new Map<string, number>();
    try {
      const entries = await readdir(dir);
      for (const name of entries) {
        const full = joinPath(dir, name);
        try {
          const info = await stat(full);
          if (info.isFile()) out.set(full, info.mtimeMs);
        } catch {
          // 跳过不可读条目
        }
      }
    } catch {
      // 目录尚未创建
    }
    return out;
  };

  const buildContentWithLocalImages = async (
    text: string,
    imagePaths: readonly string[],
  ): Promise<unknown[]> => {
    const plain: unknown[] = [{ type: "text", text }];
    if (imagePaths.length === 0 || attachmentsService === undefined) return plain;
    const loaded: Array<{ type: "image"; data: string; mediaType: string }> = [];
    for (const rawPath of imagePaths.slice(0, 3)) {
      const trimmed = rawPath.trim();
      if (trimmed === "") continue;
      try {
        const bytes = await readFile(trimmed);
        if (bytes.length === 0 || !isImageBytes(bytes)) continue;
        loaded.push({ type: "image", data: bytes.toString("base64"), mediaType: imageMediaType(bytes) });
      } catch {
        // 路径无效或不可读时跳过，文字里仍有路径
      }
    }
    if (loaded.length === 0) return plain;
    try {
      return await attachmentsService.admitPromptContent([{ type: "text", text }, ...loaded]);
    } catch {
      return plain;
    }
  };

  const extractAssistantText = (data: Record<string, unknown>): string => {
    const nested = data["message"] as { content?: unknown } | undefined;
    const content = data["content"] ?? nested?.content;
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === "object" && block !== null && (block as { type?: unknown }).type === "text") {
        const t = (block as { text?: unknown }).text;
        if (typeof t === "string" && t.trim() !== "") parts.push(t.trim());
      }
    }
    return parts.join("\n\n");
  };

  const pauseArtClassOnFailure = async (
    pending: ArtTeacherPendingTurn,
    failReason: string,
    now: Date,
  ): Promise<void> => {
    artClassState = readArtClassState(homeDir);
    if (artClassState.active === null || artClassState.active.lessonId !== pending.lessonId) return;
    artClassState = pauseActiveLesson(artClassState, failReason, pending.turn, now);
    saveArtClassState(homeDir, artClassState);
    const active = artClassState.active!;
    appendLog(homeDir, "host.ndjson", {
      ts: now.toISOString(),
      event: "art-class-paused",
      lessonId: active.lessonId,
      turn: active.turns,
      retries: pending.retries,
      reason: failReason.slice(0, 160),
    });
    const target = herAgent() ?? (await resumeHer());
    target?.followup({
      id: "art-class-paused-" + Date.now().toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text:
            `[绘画私教课 · ${active.lessonId}] 绘画老师模型调用失败（已重试 ${pending.retries} 次：${failReason.slice(0, 120)}）。` +
            `当前课堂进度已保存并暂停计时（第 ${active.turns}/${ART_CLASS_MAX_TURNS} 轮，已进行 ${elapsedMinutes(active, now)}/${ART_CLASS_MAX_MINUTES} 分钟）。` +
            `等恢复后调用 art_class(action="resume") 即可接着上，或调用 art_class(action="end") 结束本节。`,
        },
      ],
      source: { kind: "user" },
    });
  };

  const retryArtTeacherTurn = async (
    pending: ArtTeacherPendingTurn,
    failReason: string,
  ): Promise<void> => {
    const nextRetry = pending.retries + 1;
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "art-class-teacher-retry",
      lessonId: pending.lessonId,
      retry: nextRetry,
      reason: failReason.slice(0, 160),
    });
    await new Promise((resolve) => setTimeout(resolve, 2000));
    artClassState = readArtClassState(homeDir);
    const active = artClassState.active;
    if (active === null || active.lessonId !== pending.lessonId) {
      artTeacherPendingTurn = null;
      return;
    }
    try {
      const teacher = await ensureArtTeacherAgent();
      if (teacher === null) throw new Error("绘画老师会话不可用");
      const now = new Date();
      const text = formatStudentToTeacher({
        lesson: active,
        kind: pending.turn.kind,
        message: pending.turn.message,
        imagePaths: pending.turn.images,
        now,
        wrappingUp: pending.turn.wrappingUp,
        ...(pending.turn.wrapReason === undefined ? {} : { wrapReason: pending.turn.wrapReason }),
      });
      const content = await buildContentWithLocalImages(text, pending.turn.images);
      artTeacherPendingTurn = {
        ...pending,
        retries: nextRetry,
        error: undefined,
        texts: [],
      };
      teacher.followup({
        id: "art-class-retry-" + Date.now().toString(36),
        role: "user",
        content,
        source: { kind: "user" },
      });
    } catch (error) {
      artTeacherPendingTurn = null;
      await pauseArtClassOnFailure(
        { ...pending, retries: nextRetry },
        String(error).slice(0, 160),
        new Date(),
      );
    }
  };

  const deliverTeacherReplyToHer = async (
    pending: ArtTeacherPendingTurn,
    turnEndReason: unknown,
    now: Date,
  ): Promise<void> => {
    artClassState = readArtClassState(homeDir);
    const active = artClassState.active;
    if (active === null || active.lessonId !== pending.lessonId) return;

    const afterFiles = await snapshotLessonFiles(pending.dir);
    const newFiles: string[] = [];
    const newImages: string[] = [];
    for (const [file, mtime] of afterFiles.entries()) {
      const prev = pending.beforeFiles.get(file);
      if (prev === undefined || mtime > prev + 10) {
        newFiles.push(file);
        if (/\.(png|jpe?g|webp)$/i.test(file)) newImages.push(file);
      }
    }

    const teacherText = pending.texts.join("\n\n").trim();
    const reasonKind =
      typeof turnEndReason === "string"
        ? turnEndReason
        : typeof turnEndReason === "object" && turnEndReason !== null
          ? String((turnEndReason as { kind?: unknown }).kind ?? "")
          : "";
    const reasonDetail = extractArtErrorMessage(turnEndReason, reasonKind);
    const failed =
      pending.error !== undefined ||
      (reasonKind !== "" && reasonKind !== "completed") ||
      (teacherText === "" && newFiles.length === 0);

    if (failed) {
      const failReason = pending.error ?? (reasonDetail !== "" ? reasonDetail : "老师未返回有效内容");
      if (pending.retries < ART_TEACHER_MAX_RETRIES) {
        artTeacherPendingTurn = { ...pending, retries: pending.retries + 1, texts: [], error: undefined };
        await retryArtTeacherTurn(pending, failReason);
        return;
      }
      await pauseArtClassOnFailure(pending, failReason, now);
      return;
    }

    // 15 轮只算老师的回话轮：老师成功回复后才 +1
    const completedTurns = active.turns + 1;
    const lessonSnapshot = { ...active, turns: completedTurns };
    artClassState = { ...artClassState, active: lessonSnapshot };
    const hitLimitNow = completedTurns >= ART_CLASS_MAX_TURNS;
    const endedReason = pending.turn.wrappingUp
      ? (pending.turn.endReason ?? (hitLimitNow ? "turn-limit" : "student"))
      : hitLimitNow
        ? "turn-limit"
        : undefined;
    if (endedReason !== undefined) {
      artClassState = archiveActiveLesson(artClassState, endedReason, now).state;
    }
    saveArtClassState(homeDir, artClassState);
    if (artClassState.teacherSessionId !== undefined) {
      const teacherLive = findAgentBySessionId(artClassState.teacherSessionId);
      if (teacherLive !== undefined) {
        await ensureTeacherTitle(teacherLive, artClassState.teacherSessionId);
      }
    }

    const body = formatTeacherToStudent({
      lesson: lessonSnapshot,
      teacherText,
      newFiles,
      now,
      ...(endedReason === undefined ? {} : { endedReason }),
    });
    const target = herAgent() ?? (await resumeHer());
    if (target === undefined) {
      appendLog(homeDir, "host.ndjson", {
        ts: now.toISOString(),
        event: "art-class-deliver-to-her-missed",
        lessonId: lessonSnapshot.lessonId,
      });
      return;
    }
    const content = await buildContentWithLocalImages(body, newImages);
    target.followup({
      id: "art-class-reply-" + Date.now().toString(36),
      role: "user",
      content,
      source: { kind: "user" },
    });
    appendLog(homeDir, "host.ndjson", {
      ts: now.toISOString(),
      event: "art-class-teacher-replied",
      lessonId: lessonSnapshot.lessonId,
      turn: lessonSnapshot.turns,
      chars: teacherText.length,
      newFiles: newFiles.length,
      endedReason: endedReason ?? null,
    });
  };

  onArtTeacherEvent = (record) => {
    if (artTeacherPendingTurn === null) return;
    const type = String(record.type ?? "");
    if (type === "assistant/message") {
      const text = extractAssistantText(record.data ?? {});
      if (text !== "") artTeacherPendingTurn.texts.push(text);
      return;
    }
    if (type === "error" || type.endsWith("/error")) {
      const d = record.data ?? {};
      artTeacherPendingTurn.error = extractArtErrorMessage(d, type).slice(0, 160);
      return;
    }
    if (type === "turn/end") {
      const pending = artTeacherPendingTurn;
      artTeacherPendingTurn = null;
      const reason = record.data?.["reason"];
      void deliverTeacherReplyToHer(pending, reason, new Date()).catch((error) => {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "art-class-deliver-error",
          error: String(error).slice(0, 160),
        });
      });
    }
  };

  const checkArtClassTimeout = async (now: Date): Promise<void> => {
    artClassState = readArtClassState(homeDir);
    const active = artClassState.active;
    if (active === null || artTeacherPendingTurn !== null) return;
    if (!isLessonTimedOut(active, now)) return;
    const { state: next, ended } = archiveActiveLesson(artClassState, "time-limit", now);
    artClassState = next;
    saveArtClassState(homeDir, artClassState);
    if (ended === null) return;
    appendLog(homeDir, "host.ndjson", {
      ts: now.toISOString(),
      event: "art-class-timeout",
      lessonId: ended.lessonId,
      turns: ended.turns,
    });
    const target = herAgent() ?? (await resumeHer());
    target?.followup({
      id: "art-class-timeout-" + Date.now().toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text: `[绘画私教课] ${ended.lessonId} 已满 ${ART_CLASS_MAX_MINUTES} 分钟，自动下课。所有脚本和图画保留在 ${ended.dir}。`,
        },
      ],
      source: { kind: "user" },
    });
  };

  const handleArtClassTool = async (input: {
    action: "status" | "start" | "say" | "resume" | "end";
    topic?: string;
    message?: string;
    images?: string[];
  }): Promise<string> => {
    const now = new Date();
    artClassState = readArtClassState(homeDir);

    if (input.action === "status") {
      return formatArtClassStatus(artClassState, now);
    }

    if (artTeacherPendingTurn !== null) {
      return "绘画老师还在回复上一轮，等老师回完再继续发。";
    }

    if (input.action === "resume") {
      if (!isLessonPaused(artClassState.active)) {
        return artClassState.active === null
          ? "当前没有可恢复的绘画私教课。需要新开课请调用 art_class(action=\"start\")。"
          : `当前课程（${artClassState.active.lessonId}）正在进行中，未暂停。`;
      }
      const prevState = artClassState;
      const { state: resumedState, resumed, pendingTurn } = resumeActiveLesson(artClassState, now);
      if (resumed === null) return "当前没有可恢复的绘画私教课。";

      const turnToSend: ArtClassPendingTurn =
        (input.message ?? "").trim() !== "" || (input.images ?? []).length > 0
          ? {
              kind: pendingTurn?.kind ?? "say",
              message: input.message ?? "",
              images: input.images ?? [],
              wrappingUp: pendingTurn?.wrappingUp ?? false,
              ...(pendingTurn?.endReason === undefined ? {} : { endReason: pendingTurn.endReason }),
              ...(pendingTurn?.wrapReason === undefined ? {} : { wrapReason: pendingTurn.wrapReason }),
            }
          : pendingTurn ?? {
              kind: "say",
              message: "老师，我们恢复继续上课吧。",
              images: [],
              wrappingUp: false,
            };

      let teacher: AgentHandle | null = null;
      try {
        teacher = await ensureArtTeacherAgent();
      } catch (error) {
        return `绘画老师会话暂时还没恢复（${String(error).slice(0, 80)}），课堂仍保持暂停。`;
      }
      if (teacher === null) {
        return "绘画老师会话暂时不可用，课堂仍保持暂停。";
      }

      const beforeFiles = await snapshotLessonFiles(resumed.dir);
      const text = formatStudentToTeacher({
        lesson: resumed,
        kind: turnToSend.kind,
        message: turnToSend.message,
        imagePaths: turnToSend.images,
        now,
        wrappingUp: turnToSend.wrappingUp,
        ...(turnToSend.wrapReason === undefined ? {} : { wrapReason: turnToSend.wrapReason }),
      });
      const content = await buildContentWithLocalImages(text, turnToSend.images);

      artClassState = resumedState;
      saveArtClassState(homeDir, artClassState);
      artTeacherPendingTurn = {
        lessonId: resumed.lessonId,
        dir: resumed.dir,
        turn: turnToSend,
        retries: 0,
        beforeFiles,
        texts: [],
      };
      try {
        teacher.followup({
          id: "art-class-resume-" + Date.now().toString(36),
          role: "user",
          content,
          source: { kind: "user" },
        });
      } catch (error) {
        artTeacherPendingTurn = null;
        artClassState = prevState;
        saveArtClassState(homeDir, artClassState);
        return `恢复投递失败（${String(error).slice(0, 80)}），课堂仍保持暂停。`;
      }
      appendLog(homeDir, "host.ndjson", {
        ts: now.toISOString(),
        event: "art-class-resumed",
        lessonId: resumed.lessonId,
        turn: resumed.turns,
      });
      return `已恢复绘画私教课（${resumed.lessonId}，第 ${resumed.turns}/${ART_CLASS_MAX_TURNS} 轮，剩余约 ${remainingMinutes(resumed, now)} 分钟），消息已重新发给老师，等老师回复。`;
    }

    if (input.action === "start") {
      const check = canStartLesson(artClassState, now);
      if (!check.ok) return check.reason;

      const lesson = createLessonRecord(homeDir, artClassState, input.topic ?? "", now);
      let teacher: AgentHandle | null = null;
      try {
        teacher = await ensureArtTeacherAgent();
      } catch (error) {
        appendLog(homeDir, "host.ndjson", {
          ts: now.toISOString(),
          event: "art-class-start-failed",
          error: String(error).slice(0, 160),
        });
        return `绘画老师会话暂时没拉起来（${String(error).slice(0, 80)}），本次未计入本周次数。`;
      }
      if (teacher === null) {
        return "绘画老师会话暂时不可用，本次未计入本周次数。";
      }

      await mkdir(lesson.dir, { recursive: true });
      const beforeFiles = await snapshotLessonFiles(lesson.dir);
      const imagePaths = input.images ?? [];
      const turnInfo: ArtClassPendingTurn = {
        kind: "start",
        message: input.message ?? "",
        images: [...imagePaths],
        wrappingUp: false,
      };
      const text = formatStudentToTeacher({
        lesson,
        kind: "start",
        message: turnInfo.message,
        imagePaths,
        now,
        wrappingUp: false,
      });
      const content = await buildContentWithLocalImages(text, imagePaths);

      // 先落盘 active，确保老师装配系统提示词时能立刻读到当前课堂目录；若投递失败则回滚
      const prevState = artClassState;
      artClassState = { ...artClassState, active: lesson };
      saveArtClassState(homeDir, artClassState);
      artTeacherPendingTurn = {
        lessonId: lesson.lessonId,
        dir: lesson.dir,
        turn: turnInfo,
        retries: 0,
        beforeFiles,
        texts: [],
      };
      try {
        teacher.followup({
          id: "art-class-start-" + Date.now().toString(36),
          role: "user",
          content,
          source: { kind: "user" },
        });
      } catch (error) {
        artTeacherPendingTurn = null;
        artClassState = prevState;
        saveArtClassState(homeDir, artClassState);
        appendLog(homeDir, "host.ndjson", {
          ts: now.toISOString(),
          event: "art-class-start-deliver-failed",
          error: String(error).slice(0, 160),
        });
        return `开课投递失败（${String(error).slice(0, 80)}），本次未计入本周次数。`;
      }
      appendLog(homeDir, "host.ndjson", {
        ts: now.toISOString(),
        event: "art-class-started",
        lessonId: lesson.lessonId,
        weekKey: lesson.weekKey,
        dir: lesson.dir,
        topic: lesson.topic,
      });
      return `已开课（${lesson.lessonId}，本周第 ${check.usedThisWeek + 1}/2 次，老师已回话 0/${ART_CLASS_MAX_TURNS} 轮，上限 ${ART_CLASS_MAX_MINUTES} 分钟）。课堂目录：${lesson.dir}。消息已发给绘画老师，等老师回复后会自动投递过来。`;
    }

    if (input.action === "say" || input.action === "end") {
      if (artClassState.active === null) {
        return "现在没有进行中的绘画私教课。需要开课请调用 art_class(action=\"start\")。";
      }
      // 暂停态下直接结束：不需要等老师模型恢复；若老师 0 轮未回复则取消而不扣本周配额
      if (input.action === "end" && isLessonPaused(artClassState.active)) {
        const endedId = artClassState.active.lessonId;
        const endedDir = artClassState.active.dir;
        if (artClassState.active.turns === 0) {
          artClassState = cancelActiveLesson(artClassState).state;
          saveArtClassState(homeDir, artClassState);
          appendLog(homeDir, "host.ndjson", {
            ts: now.toISOString(),
            event: "art-class-cancelled",
            lessonId: endedId,
            reason: "paused-zero-turns",
          });
          return `已取消暂停中的绘画私教课（${endedId}，老师尚未回复，本次未计入本周次数）。`;
        }
        artClassState = archiveActiveLesson(artClassState, "student", now).state;
        saveArtClassState(homeDir, artClassState);
        return `已结束暂停中的绘画私教课（${endedId}）。脚本和图画保留在 ${endedDir}。`;
      }
      // 暂停态下直接发言：自动恢复计时并继续
      let active = artClassState.active;
      let resumedFromPause = false;
      if (isLessonPaused(active)) {
        const r = resumeActiveLesson(artClassState, now);
        if (r.resumed !== null) {
          artClassState = r.state;
          active = r.resumed;
          resumedFromPause = true;
        }
      }

      if (input.action === "say" && (input.message ?? "").trim() === "" && (input.images ?? []).length === 0) {
        return "请写上要对绘画老师说的话，或附上课堂图片路径。";
      }

      const timedOut = isLessonTimedOut(active, now);
      // 15 轮只算老师回话轮：本轮老师回复完会成为第 active.turns + 1 轮
      const upcomingTeacherTurn = active.turns + 1;
      const reachedTurnLimit = upcomingTeacherTurn >= ART_CLASS_MAX_TURNS;
      const isEnd = input.action === "end";
      const wrappingUp = isEnd || timedOut || reachedTurnLimit;
      const endReason: ArtClassEndReason | undefined = isEnd
        ? "student"
        : timedOut
          ? "time-limit"
          : reachedTurnLimit
            ? "turn-limit"
            : undefined;
      const wrapReason = isEnd
        ? "学生申请提前下课"
        : timedOut
          ? `本节已满 ${ART_CLASS_MAX_MINUTES} 分钟上限`
          : reachedTurnLimit
            ? `本轮为老师第 ${ART_CLASS_MAX_TURNS} 轮回复（已达上限）`
            : undefined;

      let teacher: AgentHandle | null = null;
      try {
        teacher = await ensureArtTeacherAgent();
      } catch (error) {
        if (wrappingUp && endReason !== undefined) {
          artClassState =
            active.turns === 0
              ? cancelActiveLesson(artClassState).state
              : archiveActiveLesson(artClassState, endReason, now).state;
          saveArtClassState(homeDir, artClassState);
          return active.turns === 0
            ? `老师会话暂时不可用，已取消本节课程（${active.lessonId}，未计入本周次数）。`
            : `老师会话暂时不可用，已直接结束本节课程（${active.lessonId}）。`;
        }
        return `暂时连不上绘画老师会话（${String(error).slice(0, 80)}）。`;
      }
      if (teacher === null) {
        if (wrappingUp && endReason !== undefined) {
          artClassState =
            active.turns === 0
              ? cancelActiveLesson(artClassState).state
              : archiveActiveLesson(artClassState, endReason, now).state;
          saveArtClassState(homeDir, artClassState);
          return active.turns === 0
            ? `老师会话暂时不可用，已取消本节课程（${active.lessonId}，未计入本周次数）。`
            : `老师会话暂时不可用，已直接结束本节课程（${active.lessonId}）。`;
        }
        return "暂时连不上绘画老师会话。";
      }

      if (resumedFromPause) {
        saveArtClassState(homeDir, artClassState);
      }

      const beforeFiles = await snapshotLessonFiles(active.dir);
      const imagePaths = input.images ?? [];
      const turnInfo: ArtClassPendingTurn = {
        kind: isEnd ? "end" : "say",
        message: input.message ?? "",
        images: [...imagePaths],
        wrappingUp,
        ...(endReason === undefined ? {} : { endReason }),
        ...(wrapReason === undefined ? {} : { wrapReason }),
      };
      const text = formatStudentToTeacher({
        lesson: active,
        kind: turnInfo.kind,
        message: turnInfo.message,
        imagePaths,
        now,
        wrappingUp,
        ...(wrapReason === undefined ? {} : { wrapReason }),
      });
      const content = await buildContentWithLocalImages(text, imagePaths);
      artTeacherPendingTurn = {
        lessonId: active.lessonId,
        dir: active.dir,
        turn: turnInfo,
        retries: 0,
        beforeFiles,
        texts: [],
      };
      teacher.followup({
        id: "art-class-say-" + Date.now().toString(36),
        role: "user",
        content,
        source: { kind: "user" },
      });
      appendLog(homeDir, "host.ndjson", {
        ts: now.toISOString(),
        event: isEnd ? "art-class-end-requested" : "art-class-student-spoke",
        lessonId: active.lessonId,
        teacherTurnsSoFar: active.turns,
        images: imagePaths.length,
        wrappingUp,
      });
      return wrappingUp
        ? `已发给绘画老师（${wrapReason}），等老师做完本节总结后自动下课。`
        : `已发给绘画老师（老师已回话 ${active.turns}/${ART_CLASS_MAX_TURNS} 轮，剩余约 ${remainingMinutes(active, now)} 分钟），等老师回复。`;
    }

    return "action 不认识：请用 status / start / say / resume / end。";
  };

  /** 最近收到的图，带发件人——她要存哪张，自己说得清。 */
  const recentImages: Array<{ url: string; thread: string; label: string; token?: string; at: number; file?: string }> = [];
  /** 最近收到的图落盘：插件重载后 save_sticker 还能找到上一张。 */
  const recentImagesFile = joinPath(homeDir, "memory", "recent-images.json");
  try {
    const raw = JSON.parse(readFileSync(recentImagesFile, "utf8")) as unknown;
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item !== "object" || item === null) continue;
        const row = item as {
          url?: unknown;
          thread?: unknown;
          label?: unknown;
          token?: unknown;
          at?: unknown;
          file?: unknown;
        };
        if (typeof row.url !== "string" || row.url === "") continue;
        if (typeof row.thread !== "string" || typeof row.label !== "string") continue;
        recentImages.push({
          url: row.url,
          thread: row.thread,
          label: row.label,
          ...(typeof row.token === "string" ? { token: row.token } : {}),
          at: typeof row.at === "number" ? row.at : Date.now(),
          ...(typeof row.file === "string" && row.file !== "" ? { file: row.file } : {}),
        });
      }
      if (recentImages.length > 30) recentImages.splice(0, recentImages.length - 30);
    }
  } catch {
    // 没有落盘或文件坏了：从空开始
  }
  const persistRecentImages = (): void => {
    void writeFile(recentImagesFile, JSON.stringify(recentImages.slice(-30)), "utf8").catch(() => undefined);
  };

  /** 最近一张图的发件人标签。 */
  /** 群的可读标签：有群名用群名，没有用群号。 */
  /** 上海时区的小时（别用 getHours——进程 TZ 可能是 UTC）。 */
  const shanghaiHour = (date: Date): number =>
    Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Shanghai",
        hour: "2-digit",
        hour12: false,
      }).format(date),
    ) % 24;

  const execFileAsync = promisify(execFile);

  /** 用本机 mermaid-cli + Edge 把 Mermaid 源码渲染成 PNG。 */
  /** 代码画图：Kindergrimm 手绘引擎，画五岁小孩风格的蜡笔画。 */
  const renderChildDrawing = async (
    scene: string,
    name: string,
  ): Promise<{ ok: boolean; path?: string; error?: string }> => {
    const safe = name.replace(/[^w一-龥-]/g, "_").slice(0, 40) || "child";
    const madeDir = joinPath(homeDir, "made");
    const out = joinPath(madeDir, safe + ".png");
    const root = "D:/Daughter-Solaris/tools/childart-code";
    try {
      await mkdir(madeDir, { recursive: true });
      const { stdout } = await execFileAsync(
        process.execPath,
        [root + "/render.mjs", "--scene", scene.slice(0, 300), "--out", out],
        {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        },
      );
      const line = stdout.trim().split("\n").filter(Boolean).pop() ?? "";
      const parsed = JSON.parse(line) as { ok?: boolean; path?: string; error?: string };
      if (parsed.ok !== true || typeof parsed.path !== "string") {
        return { ok: false, error: parsed.error ?? "绘制失败" };
      }
      await stat(parsed.path);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "child-drawing",
        file: parsed.path,
        scene: scene.slice(0, 60),
      });
      return { ok: true, path: parsed.path };
    } catch (error) {
      return { ok: false, error: String(error).slice(0, 220) };
    }
  };

  /** 她自己写 HTML/JS 画图：无头 Edge 执行并截图。 */
  const renderCode = async (
    code: string,
    name: string,
  ): Promise<{ ok: boolean; path?: string; error?: string }> => {
    const safe = name.replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 40) || "code";
    const madeDir = joinPath(homeDir, "made");
    const out = joinPath(madeDir, safe + ".png");
    const work = joinPath(madeDir, "." + safe + "-code.html");
    const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
    const wrapper =
      '<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#f6f1e5;overflow:hidden}canvas{display:block}</style></head><body>' +
      '<canvas id="c" width="900" height="680"></canvas>' +
      '<script>window.W=900;window.H=680;window.canvas=document.getElementById("c");window.ctx=window.canvas.getContext("2d");</script>' +
      '<script>' +
      code +
      '</scr' + 'ipt></body></html>';
    const html = /<html[\s>]/i.test(code) ? code : wrapper;
    try {
      await mkdir(madeDir, { recursive: true });
      await writeFile(work, html, "utf8");
      await execFileAsync(
        edge,
        [
          "--headless=new",
          "--disable-gpu",
          "--hide-scrollbars",
          "--no-first-run",
          "--force-device-scale-factor=1",
          "--window-size=900,680",
          "--user-data-dir=" + joinPath(homeDir, "made", ".edge-code-profile"),
          "--virtual-time-budget=6000",
          "--screenshot=" + out,
          "file:///" + work.replace(/\\/g, "/"),
        ],
        { timeout: 60_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      );
      const info = await stat(out);
      if (info.size < 800) return { ok: false, error: "画出来几乎是空的（可能代码报错）" };
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "code-drawing",
        file: out,
        bytes: info.size,
      });
      return { ok: true, path: out };
    } catch (error) {
      return { ok: false, error: String(error).slice(0, 200) };
    }
  };

  const renderMermaid = async (code: string, name: string): Promise<{ ok: boolean; path?: string; error?: string }> => {
    const safe = name.replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 40) || "diagram";
    const madeDir = joinPath(homeDir, "made");
    const mmd = joinPath(madeDir, safe + ".mmd");
    const png = joinPath(madeDir, safe + ".png");
    const cli = "D:/Daughter-Solaris/tools/mermaid/node_modules/@mermaid-js/mermaid-cli/src/cli.js";
    const puppeteer = "D:/Daughter-Solaris/tools/mermaid/puppeteer.json";
    try {
      await mkdir(madeDir, { recursive: true });
      await writeFile(mmd, code, "utf8");
      await execFileAsync(process.execPath, [cli, "-i", mmd, "-o", png, "-p", puppeteer, "-b", "white"], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
      await stat(png);
      appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "mermaid-rendered", file: png });
      return { ok: true, path: png };
    } catch (error) {
      return { ok: false, error: String(error).slice(0, 200) };
    }
  };

  const groupTag = (groupId: string): string => `群「${bridge?.groupName(groupId) ?? groupId}」`;

  /** 消息里有没有骂人的词——只报事实，不替她决定感受。 */
  const HOSTILE_WORDS = /(滚|傻[逼比]|笨蛋|废物|垃圾|闭嘴|去死|烦死|恶心|讨厌你|蠢|白痴|神经病)/;
  const hostileNote = (text: string): string =>
    HOSTILE_WORDS.test(text)
      ? "\n（这条消息里有骂人的词。先调 feel 让独立评估器判断，再回。）"
      : "";

  const imageLabelOf = (message: {
    userId: string;
    kind: "private" | "group";
    groupId: string | null;
    card: string | null;
    nickname: string | null;
  }): string => {
    const who = message.card ?? message.nickname ?? message.userId;
    const person = senderLabel(message.userId, who);
    return message.kind === "group" ? groupTag(message.groupId ?? "") + " 里的 " + person : person;
  };

  const IMAGE_NUMS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const imageToken = (index: number): string => "图" + (IMAGE_NUMS[index] ?? String(index + 1));
  /** 图注里的图片插槽；withImages 会把真实图片插到这里。 */
  const imageSlot = (token: string): string => `\u0001${token}\u0001`;

  /** 把一条消息里的图号改成群批次里的连续编号（图一、图二、图三…）。 */
  const rebindImageTokens = (
    text: string,
    refs: Array<{ token: string }>,
    start: number,
  ): string => {
    let out = text;
    refs.forEach((ref, index) => {
      out = out.split(ref.token).join("\u0000" + index + "\u0000");
    });
    refs.forEach((ref, index) => {
      const next = imageToken(start + index);
      out = out.split("\u0000" + index + "\u0000").join(next);
      ref.token = next;
    });
    return out;
  };

  /** 把正文里的 [图片] 换成 图一/图二，并给出"图一来自谁"的说明。 */
  const describeImages = (message: {
    text: string;
    imageSources: string[];
    imageFiles?: string[];
    userId: string;
    kind: "private" | "group";
    groupId: string | null;
    card: string | null;
    nickname: string | null;
  }): { text: string; refs: Array<{ token: string; url: string; label: string; file?: string }>; note: string } => {
    const urls = message.imageSources ?? [];
    if (urls.length === 0) return { text: message.text, refs: [], note: "" };
    const label = imageLabelOf(message);
    const refs = urls.map((url, index) => ({ token: imageToken(index), url, label, file: message.imageFiles?.[index] }));
    let used = 0;
    const text = message.text.replace(/\[图片\]/g, () => (used < refs.length ? "[" + refs[used++]!.token + "]" : "[图片]"));
    const tail = refs.slice(used).map((ref) => "[" + ref.token + "]").join(" ");
    const note = "";
    return { text: tail === "" ? text : text + " " + tail, refs, note };
  };

  const resolveImage = (query: string): string | null => {
    const wanted = query.trim();
    if (wanted === "") return recentImages[recentImages.length - 1]?.url ?? null;
    const bare = wanted.replace(/\s+/g, "");
    for (let i = recentImages.length - 1; i >= 0; i -= 1) {
      const item = recentImages[i];
      if (item === undefined) continue;
      if (item.token !== undefined && item.token === wanted) return item.url;
      if (item.label.replace(/\s+/g, "").includes(bare)) return item.url;
      if (item.thread.includes(bare)) return item.url;
    }
    return null;
  };
  const resolveImageFile = async (query: string): Promise<string | null> => {
    const wanted = query.trim();
    const pick = (item: { file?: string } | undefined): string | null =>
      item?.file !== undefined && item.file !== "" ? item.file : null;
    let raw: string | null = null;
    if (wanted === "") {
      raw = pick(recentImages[recentImages.length - 1]);
    } else {
      const bare = wanted.replace(/\s+/g, "");
      for (let i = recentImages.length - 1; i >= 0; i -= 1) {
        const item = recentImages[i];
        if (item === undefined) continue;
        if (item.token !== undefined && item.token === wanted) { raw = pick(item); break; }
        if (item.label.replace(/\s+/g, "").includes(bare)) { raw = pick(item); break; }
        if (item.thread.includes(bare)) { raw = pick(item); break; }
      }
    }
    return raw === null ? null : resolveLocalImageFile(raw);
  };

  const recentImageLabels = (): string[] =>
    recentImages.map((item) => (item.token === undefined ? item.label : item.token + "（" + item.label + "）"));


  /** 微信里见到的人：先记账为实体，别让群友只活在一行文本里。 */
  const notifiedNewWechatEntities = new Set<string>();
  const entityLabel = (entity: Entity): string =>
    entity.preferred ?? entity.names[0] ?? entity.id;
  const mergeCandidatesFor = (
    entities: readonly Entity[],
    name: string,
    wxid: string,
  ): Entity[] => {
    const wanted = name.replace(/[\s，。？！、：；「」（）()]/g, "").toLowerCase();
    if (wanted.length < 2) return [];
    const hit = (value: string): boolean => {
      const text = value.replace(/[\s，。？！、：；「」（）()]/g, "").toLowerCase();
      if (text.length < 2) return false;
      return text.includes(wanted) || wanted.includes(text);
    };
    return entities.filter((entity) => {
      if (entity.id === "entity:self") return false;
      if ((entity.accounts ?? []).some((account) => account.platform === "wechat" && account.id === wxid)) {
        return false;
      }
      return (
        (entity.preferred !== undefined && hit(entity.preferred)) ||
        entity.names.some(hit) ||
        (entity.accounts ?? []).some((account) => account.nickname !== undefined && hit(account.nickname))
      );
    }).slice(0, 3);
  };
  const notifyNewWechatEntity = async (
    wxid: string,
    name: string,
    candidates: readonly Entity[],
  ): Promise<void> => {
    if (notifiedNewWechatEntities.has(wxid)) return;
    notifiedNewWechatEntities.add(wxid);
    const target = await resumeHer().catch(() => undefined);
    if (target === undefined) return;
    const labels = candidates.map(entityLabel);
    markProactiveWake("wechat-new-entity");
    target.followup({
      id: "wechat-new-entity-" + Date.now().toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text:
            "（微信里出现了一个新档案：" +
            name +
            "（" +
            wxid +
            "）。合并用 edit_profile(action=merge, who=" +
            wxid +
            ", other=名字)；查资料用 lookup_person。）",
        },
      ],
      source: { kind: "user" },
    });
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wechat-new-entity-merge-suggest",
      wxid,
      name,
      candidates: labels,
    });
  };
  const rememberWechatSender = (
    wxid: string,
    nickname: string | null,
    checkMerge = false,
  ): void => {
    if (wxid === "" || wxid === config.wechat?.selfId) return;
    void (async () => {
      const before = await readEntities(nodeFileSystem, homeDir).catch(() => []);
      const existed = before.some((entity) =>
        (entity.accounts ?? []).some((account) => account.platform === "wechat" && account.id === wxid),
      );
      const entity = await ensureAccount(
        nodeFileSystem,
        homeDir,
        {
          platform: "wechat",
          id: wxid,
          ...(nickname === null ? {} : { nickname }),
        },
        new Date(),
      );
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "wechat-person-seen",
        wxid,
        entityId: entity.id,
        name: entity.preferred ?? entity.names?.[0] ?? nickname ?? "",
        new: !existed,
      });
      if (checkMerge && !existed) {
        await notifyNewWechatEntity(
          wxid,
          nickname ?? entity.preferred ?? entity.names[0] ?? wxid,
          mergeCandidatesFor(before, nickname ?? entity.preferred ?? "", wxid),
        );
      }
    })().catch(() => undefined);
  };

  /** 群成员建档但不立刻提醒；返回“新档案”文案，随群缓存一起投。 */
  const rememberWechatGroupSender = async (
    wxid: string,
    nickname: string | null,
  ): Promise<string | null> => {
    if (wxid === "" || wxid === config.wechat?.selfId) return null;
    const before = await readEntities(nodeFileSystem, homeDir).catch(() => []);
    const existed = before.some((entity) =>
      (entity.accounts ?? []).some((account) => account.platform === "wechat" && account.id === wxid),
    );
    const entity = await ensureAccount(
      nodeFileSystem,
      homeDir,
      {
        platform: "wechat",
        id: wxid,
        ...(nickname === null ? {} : { nickname }),
      },
      new Date(),
    );
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wechat-person-seen",
      wxid,
      entityId: entity.id,
      name: entity.preferred ?? entity.names?.[0] ?? nickname ?? "",
      new: !existed,
      group: true,
    });
    if (existed || notifiedNewWechatEntities.has(wxid)) return null;
    notifiedNewWechatEntities.add(wxid);
    const label = entity.preferred ?? entity.names?.[0] ?? nickname ?? wxid;
    return label + "（" + wxid + "）";
  };

  /** 收到谁的消息，就把谁记下来——她的记忆里该有群友的位置。 */
  const rememberSender = (userId: string, nickname: string | null): void => {
    if (userId === "" || userId === qqConfig?.fatherId || userId === qqConfig?.selfId) return;
    void (async () => {
      const info = await bridge?.strangerInfo(userId).catch(() => null);
      return ensurePerson(
        nodeFileSystem,
        homeDir,
        {
          qq: userId,
          ...(nickname === null ? {} : { nickname }),
          ...(info?.sex === undefined || info.sex === "" ? {} : { sex: info.sex }),
        },
        new Date(),
      );
    })()
      .then((person) => {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "person-seen",
          qq: userId,
          name: person.preferred ?? person.names?.[0] ?? nickname ?? "",
        });
      })
      .catch(() => undefined);
  };

  /** QQ 群成员建档但先不单独提醒；返回“新档案”文案，随群缓存一起投。 */
  const rememberQqGroupSender = async (
    userId: string,
    nickname: string | null,
  ): Promise<string | null> => {
    if (userId === "" || userId === qqConfig?.fatherId || userId === qqConfig?.selfId) return null;
    const before = await readEntities(nodeFileSystem, homeDir).catch(() => []);
    const existed = before.some((entity) =>
      (entity.accounts ?? []).some((account) => account.platform === "qq" && account.id === userId),
    );
    const person = await ensurePerson(
      nodeFileSystem,
      homeDir,
      {
        qq: userId,
        ...(nickname === null ? {} : { nickname }),
      },
      new Date(),
    );
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "person-seen",
      qq: userId,
      name: person.preferred ?? person.names?.[0] ?? nickname ?? "",
      new: !existed,
      group: true,
    });
    if (existed) return null;
    const label = person.preferred ?? person.names?.[0] ?? nickname ?? userId;
    return label + "（QQ " + userId + "）";
  };

  /** PC 微信掉登录：watchdog 写告警文件，这里叫醒她，让她走 QQ 先顶着。 */
  const wechatPcAlertFile = "D:\\daughter-wechat\\pc-login-alert.json";
  const wechatPcAlertSeenFile = joinPath(homeDir, "memory", ".wechat-pc-alert-seen");
  let lastWechatPcAlertAt = (() => {
    try {
      return Number(readFileSync(wechatPcAlertSeenFile, "utf8").trim()) || 0;
    } catch {
      return 0;
    }
  })();
  const checkWechatPcAlert = async (): Promise<void> => {
    let alert: { at?: unknown; kind?: unknown; detail?: unknown };
    try {
      alert = JSON.parse(readFileSync(wechatPcAlertFile, "utf8")) as typeof alert;
    } catch {
      return;
    }
    const at = Number(alert.at) * 1000;
    if (!Number.isFinite(at) || at <= lastWechatPcAlertAt) return;
    if (alert.kind === "resolved") return;
    // 她在睡觉（夜间睡眠 / 小憩 / 过劳沉睡）时不叫醒、不打扰；醒来后若仍未恢复再提醒
    const collapse = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if ((collapse !== null && collapse.sleepUntil > Date.now()) || isFixedSleep()) {
      return;
    }
    lastWechatPcAlertAt = at;
    try {
      await writeFile(wechatPcAlertSeenFile, String(at), "utf8");
    } catch {
      // ignore
    }
    const target = await resumeHer().catch(() => undefined);
    if (target === undefined) return;
    const detail = String(alert.detail ?? "PC 微信掉登录，自动恢复没有完成");
    target.followup({
      id: "wechat-pc-alert-" + Date.now().toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text:
            "（PC 微信掉登录：" +
            detail +
            "。微信接收暂停。先通过 QQ 联系爸；恢复后微信会自动继续。）",
        },
      ],
      source: { kind: "user" },
    });
    markProactiveWake("wechat-pc-alert");
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wechat-pc-alert-notified",
      kind: String(alert.kind ?? ""),
      detail,
    });
  };

  /** 她会话里已经记到第几个事件了（避免重复写）。 */
  let recordedSeq: number | undefined;
  /** 上次同步图谱的时间（图不大，几分钟一次就够）。 */
  /** 上次观察桌面的时间。 */
  /** 上一次手动观察的结果（只保留最近一次，供网页显示）。 */
  let lastObservedAt = 0;
  let lastObservedApp = "";
  let lastObservedTitle = "";
  let lastObservedNote = "";
  let lastObservation: Observation | null = null;

  // ---- 观察：一次调用，立刻返回；不在后台持续观察 ---------------------
  const observeConfig = {
    tier: config.observe?.tier ?? "activity",
    apps: config.observe?.apps ?? [],
    titles: config.observe?.titles === true,
  };

  const observationLabel = (observation: Observation): string =>
    observation.kind === "focus"
      ? String(observation.app ?? "") + (observation.title ? "（" + observation.title + "）" : "")
      : observation.kind === "away"
        ? "不在电脑前"
        : "看不清";

  const observeNow = async (): Promise<string> => {
    const guard = {
      freeRatio: freemem() / totalmem(),
      freeMb: freemem() / 1024 / 1024,
    };
    if (shouldSkipObservation(guard)) {
      appendLog(homeDir, "observe.ndjson", {
        ts: new Date().toISOString(),
        event: "observe-skipped",
        freeMb: Math.round(guard.freeMb),
      });
      return "机器有点忙，这次先不看了。";
    }
    try {
      const record = await observeOnce(nodeFileSystem, {
        homeDir,
        now: new Date(),
        timezone: "Asia/Shanghai",
        config: observeConfig as never,
        previous: lastObservation,
      });
      lastObservation = record.observation;
      const doing = doingFrom(
        record.observation,
        record.observation.kind === "focus" ? record.observation.app : null,
      );
      if (doing !== null) await noteActivity(nodeFileSystem, homeDir, doing);
      lastObservedAt = Date.now();
      lastObservedApp = record.observation.kind === "focus" ? String(record.observation.app ?? "") : "";
      lastObservedTitle = record.observation.kind === "focus" ? String(record.observation.title ?? "") : "";
      lastObservedNote = observationLabel(record.observation);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "observation-result",
        app: lastObservedApp,
        title: lastObservedTitle,
        note: lastObservedNote,
      });
      return lastObservedNote + "。";
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "observe-failed",
        error: String(error).slice(0, 160),
      });
      return "这次没看到（" + String(error).slice(0, 80) + "）。";
    }
  };

  /** 系统主动给她的一条消息（非用户/QQ）：算一次主动醒来。 */
  const markProactiveWake = (reason: string): void => {
    const now = Date.now();
    (globalThis as unknown as { __solarisLastWake?: number }).__solarisLastWake = now;
    void writeFile(joinPath(homeDir, "memory", ".last-wake"), String(now), "utf8").catch(
      () => undefined,
    );
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "proactive-wake",
      reason,
    });
  };

  /** 所有睡醒通知走同一条路：叫醒她、记主动醒来、投一条事实。 */
  const notifyWake = async (kind: "night" | "rest" | "faint", text: string): Promise<void> => {
    const target = await resumeHer();
    if (target === undefined) return;
    markProactiveWake("wake-" + kind);
    target.followup({
      id: "wake-" + kind + "-" + Date.now().toString(36),
      role: "user",
      content: [{ type: "text", text }],
      source: { kind: "user" },
    });
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wake-notified",
      kind,
    });
  };

  /** 上次备份的日期（YYYY-MM-DD）。 */
  let lastBackupDay = "";
  /** 上次尝试写日记的时间。 */
  let lastDiaryAt = 0;

  /** 把她会话里新发生的对话补进账本——DSH 里的记忆全靠这一步。 */
  const seqFile = joinPath(homeDir, "memory", ".dsh-session-seq");
  let recording: Promise<void> = Promise.resolve();

  /** 串行化：压缩和回合结束可能同时触发，不能交叠读游标。 */
  const recordSessionTurns = (): Promise<void> => {
    recording = recording.then(() => recordSessionTurnsInner()).catch(() => undefined);
    return recording;
  };

  const recordSessionTurnsInner = async (): Promise<void> => {
    const agent = herAgent();
    if (agent === undefined) {
      appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "record-skipped", why: "no-agent" });
      return;
    }
    const session = agent.session as {
      seq?: number;
      snapshotEvents?: (from: number, to: number) => ReadonlyArray<{ type?: string; data?: unknown; time?: number }>;
    };
    const seq = typeof session.seq === "number" ? session.seq : undefined;
    if (seq === undefined || typeof session.snapshotEvents !== "function") {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "record-skipped",
        why: "no-seq-or-snapshot",
        seq: seq ?? null,
        snapshot: typeof session.snapshotEvents,
      });
      return;
    }
    if (recordedSeq === undefined) {
      // 游标落盘过就接着上次；否则只从最近 20 条开始（旧历史早在账本里）
      try {
        const saved = Number((await readFile(seqFile, "utf8")).trim());
        if (Number.isFinite(saved) && saved > 0) recordedSeq = Math.min(saved, seq);
      } catch {
        recordedSeq = Math.max(0, seq - 20);
        await writeFile(seqFile, String(recordedSeq), "utf8").catch(() => undefined);
        return;
      }
      await writeFile(seqFile, String(recordedSeq), "utf8").catch(() => undefined);
    }
    const cursor = recordedSeq ?? seq;
    if (seq <= cursor) return;
    const events = session.snapshotEvents(cursor, seq);
    const ledger = joinPath(homeDir, "memory", "events.ndjson");
    const now = new Date();

    const textOf = (payload: unknown): string => {
      const data = payload as { content?: unknown; message?: { content?: unknown } } | undefined;
      const content = data?.message?.content ?? data?.content;
      if (!Array.isArray(content)) return "";
      const parts: string[] = [];
      for (const part of content) {
        const item = part as { type?: string; text?: string };
        if (item.type === "text" && typeof item.text === "string" && item.text.trim() !== "") {
          parts.push(item.text.trim());
        }
        if (item.type === "image") parts.push("[图片]");
      }
      return parts.join("\n").trim();
    };

    for (const [offset, event] of events.entries()) {
      const eventSeq = cursor + offset;
      const type = event.type ?? "";
      const eventNow = typeof event.time === "number" ? new Date(event.time) : now;

      // 压缩事件从她的会话流里直接检测（ctx.on 收不到 turn/end，压缩多半也一样）
      if (type === "compaction/start") {
        // 压缩前记账：重建索引并留时间点。
        // **不能在这里再调 recordSessionTurns**：它等的是同一条 recording 链，会自锁。
        await indexNow().catch(() => undefined);
        await writeFile(joinPath(homeDir, "memory", ".dsh-compacted-at"), new Date().toISOString(), "utf8").catch(
          () => undefined,
        );
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "pre-compaction-flush",
          seq: eventSeq,
        });
        continue;
      }
      if (type === "compaction/summary" || type === "compaction/prune") {
        const data = (event.data ?? {}) as {
          shadowedRange?: { start?: number; end?: number };
        };
        const range = data.shadowedRange;
        if (range?.start !== undefined && range.end !== undefined) {
          const compactionId = String((event.data as { compactionId?: unknown } | undefined)?.compactionId ?? "");
          const owner = herAgent();
          if (owner !== undefined && compactionId !== "") {
            await characterDeltaOf(owner, Number(range.start), Number(range.end), compactionId).catch(() => undefined);
          }
          const shadowFile = joinPath(homeDir, "memory", ".dsh-shadowed.json");
          let runs: Array<[number, number]> = [];
          try {
            runs = JSON.parse(await readFile(shadowFile, "utf8")) as Array<[number, number]>;
          } catch {
            runs = [];
          }
          const nextRange: [number, number] = [Number(range.start), Number(range.end)];
          const deduped = runs.filter((r) => !(r[0] === nextRange[0] && r[1] === nextRange[1]));
          const next = [...deduped, nextRange].slice(-200);
          await writeFile(shadowFile, JSON.stringify(next), "utf8").catch(() => undefined);
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "compaction-shadowed",
            range: [Number(range.start), Number(range.end)],
          });
        }
        continue;
      }

      if (type !== "user/message" && type !== "assistant/message") continue;
      const text = textOf(event.data);
      if (text === "") continue;
      const role = type === "assistant/message" ? "assistant" : "user";
      await appendEventSafe(
        nodeFileSystem,
        ledger,
        { now: eventNow, timezone: "Asia/Shanghai" },
        (id: string, ts: string) => ({
          v: 1,
          id,
          ts,
          type: "turn",
          data: { role, text, source: "dsh", seq: eventSeq },
        }),
      ).catch(() => undefined);

      // 欠着的事：从她的话里认承诺和交差
      try {
        if (role === "assistant") {
          for (const report of text.matchAll(/<交差>([\s\S]*?)<\/交差>/g)) {
            const what = (report[1] ?? "").trim().slice(0, 40);
            if (what !== "") await markReported(nodeFileSystem, homeDir, what);
          }
          const promise = /(我答应|我这就去|我马上|回头给你|等会儿给你)/.test(text);
          if (promise && text.length <= 120) {
            await addCommitment(nodeFileSystem, homeDir, text.replace(/<[^>]*>/g, "").trim(), "爸", now);
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "commitment-added",
              what: text.slice(0, 40),
            });
          }
        }
      } catch {
        // 承诺处理失败不影响账本
      }
    }
    recordedSeq = seq;
    await writeFile(seqFile, String(seq), "utf8").catch(() => undefined);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "turns-recorded",
      count: events.length,
      seq,
    });
  };

  // 热重载：部署后写 reload.request，插件自己卸旧装新
  (globalThis as unknown as { __solarisReload?: ReloadState }).__solarisReload = {
    stops,
    config,
    ctx,
  };

  const reloadFilePath = joinPath(homeDir, "reload.request");
  // 启动时就吃下现有 reload.request 的时间戳：只有之后新写的才算新请求
  let lastReloadSeen = 0;
  /** 上次重载失败的时间（失败后冷却 5 分钟，别每个 tick 都试）。 */
  let lastReloadAttemptAt = 0;
  // 同步读：异步 stat 有竞态，新一代实例会把旧请求当成新请求，形成无限自载
  try {
    lastReloadSeen = statSync(reloadFilePath).mtimeMs;
  } catch {
    lastReloadSeen = 0;
  }

  const maybeReload = async (): Promise<void> => {
    try {
      const info = await stat(reloadFilePath);
      if (info.mtimeMs <= lastReloadSeen) return;
      if (Date.now() - lastReloadAttemptAt < 5 * 60_000) return;
      lastReloadAttemptAt = Date.now();

      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "plugin-reloading",
      });

      // 先把新代码 import 进来；失败就什么都不动，旧的继续跑
      const fresh = (await import(`${SELF_URL}?v=${Date.now()}`)) as {
        apply?: (c: HostContextLike, cfg: MindPluginConfig) => unknown;
      };
      if (typeof fresh.apply !== "function") {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "plugin-reload-no-apply",
        });
        return;
      }

      // 新代码可用：apply 自己的"接管前拆除"会停掉当前实例的心跳/桥/工具
      fresh.apply(ctx, config);
      lastReloadSeen = info.mtimeMs;
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "plugin-reloaded",
      });
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "plugin-reload-failed",
        error: String(error).slice(0, 200),
      });
    }
  };

  /** 把她的 DSH 会话文件复制进家里——对话丢了还能翻出来。 */
  const copyConversation = async (): Promise<void> => {
    if (config.sessionId === undefined) return;
    try {
      const root = joinPath(process.env.USERPROFILE ?? "", ".dsh", "sessions");
      const wanted = `session-${config.sessionId}`;
      const found: string[] = [];
      for (const project of await readdir(root)) {
        const dir = joinPath(root, project, wanted);
        try {
          const info = await stat(joinPath(dir, "session.v4.jsonl.zstd"));
          if (info.size > 0) found.push(dir);
        } catch {
          // 不是这个项目
        }
      }
      if (found.length === 0) return;
      const target = joinPath(homeDir, "backups", "conversations");
      await mkdir(target, { recursive: true });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
      const source = joinPath(found[0]!, "session.v4.jsonl.zstd");
      await writeFile(joinPath(target, `session-${stamp}.zstd`), await readFile(source));
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "conversation-backed-up",
        source,
      });
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "conversation-backup-failed",
        error: String(error).slice(0, 160),
      });
    }
  };

  /**
   * 日记与梦：不再另调模型（不需要额外 key），
   * 到点提醒她自己在会话里写——她本来就有文件工具。
   */
  /** QQ 掉线时，直接告诉她，让她自己修。每次掉线只提醒一次，恢复后重置。 */
  let qqDownSince = 0;
  let qqDownNudged = false;
  let qqLoginInvalidNudged = false;
  let qqBackfillInFlight = false;
  const backfillQqMissed = async (reason: string): Promise<void> => {
    if (bridge === null || !bridge.connected() || qqBackfillInFlight) return;
    qqBackfillInFlight = true;
    try {
      const since = await lastInboundAt(nodeFileSystem, homeDir);
      if (since === null) {
        await touchInbound(nodeFileSystem, homeDir).catch(() => undefined);
        return;
      }
      const bindings = await readBindings(nodeFileSystem, homeDir);
      const fatherQq = fatherAccountsOf(bindings, "qq")[0];
      const names = new Map<string, string>();
      if (fatherQq !== undefined) names.set(fatherQq, "爸");
      const friends = await bridge.listFriends().catch(() => []);
      for (const f of friends) {
        if (f.userId === "") continue;
        if (!names.has(f.userId)) names.set(f.userId, f.name || f.userId);
        if (names.size >= 30) break;
      }
      if (names.size === 0) return;

      const seenFile = joinPath(homeDir, "memory", ".qq-backfill-seen.json");
      let seenIds: string[] = [];
      try {
        const parsed = JSON.parse(readFileSync(seenFile, "utf8")) as unknown;
        if (Array.isArray(parsed)) seenIds = parsed.map((x) => String(x));
      } catch {
        seenIds = [];
      }
      const seenSet = new Set(seenIds);

      const mdSections: string[] = [];
      const awayLines: string[] = [];
      let totalMissed = 0;

      for (const [friendId, label] of names) {
        try {
          const raw = await bridge.friendHistory(friendId, 20);
          const missed = filterMissed(raw as never[], { sinceMs: since, fromUserId: friendId })
            .filter((m) => !seenSet.has(m.messageId));
          if (missed.length === 0) continue;
          const fileLines: string[] = [];
          const shortLines: string[] = [];
          for (const m of missed) {
            seenSet.add(m.messageId);
            seenIds.push(m.messageId);
            totalMissed += 1;
            const tLabel = new Date(m.time * 1000).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
            fileLines.push(`- [${tLabel}] ${m.text.replace(/\s+/g, " ")}`);
            shortLines.push(`- ${m.text.replace(/\s+/g, " ").slice(0, 80)}`);
          }
          mdSections.push(`## ${label}（QQ ${friendId}）\n${fileLines.join("\n")}`);
          awayLines.push(`【${label}】\n${shortLines.slice(-6).join("\n")}`);
        } catch {
          // 单个好友拉不到就跳过
        }
      }

      if (totalMissed === 0) return;

      const now = new Date();
      const pad2 = (n: number): string => String(n).padStart(2, "0");
      const shanghai = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
      const stamp = `${shanghai.getFullYear()}-${pad2(shanghai.getMonth() + 1)}-${pad2(shanghai.getDate())}-${pad2(shanghai.getHours())}${pad2(shanghai.getMinutes())}`;
      const archiveDir = joinPath(homeDir, "memory", "qq-missed");
      await mkdir(archiveDir, { recursive: true });
      const archivePath = joinPath(archiveDir, `${stamp}.md`);
      const mdBody = [
        `# QQ 断线/断网期间错过的私聊消息（${stamp}）`,
        "",
        `触发原因：${reason}｜共 ${mdSections.length} 位好友、${totalMissed} 条消息`,
        "",
        ...mdSections,
        "",
      ].join("\n");
      await writeFile(archivePath, mdBody, "utf8");
      await writeFile(seenFile, JSON.stringify(seenIds.slice(-300)), "utf8").catch(() => undefined);
      await touchInbound(nodeFileSystem, homeDir).catch(() => undefined);
      await rememberAway(
        nodeFileSystem,
        homeDir,
        `我不在的时候，QQ 上错过了这些消息（已存档到 ${archivePath}）：\n` + awayLines.join("\n"),
      ).catch(() => undefined);

      appendLog(homeDir, "host.ndjson", {
        ts: now.toISOString(),
        event: "qq-backfill",
        reason,
        friends: mdSections.length,
        messages: totalMissed,
        file: archivePath,
      });

      if (!voiceCallActive && !isFixedSleep()) {
        const target = await resumeHer().catch(() => undefined);
        if (target !== undefined) {
          markProactiveWake("qq-backfill");
          target.followup({
            id: "qq-backfill-" + Date.now().toString(36),
            role: "user",
            content: [
              {
                type: "text",
                text: `（QQ 断线/断网恢复了：离线期间有 ${mdSections.length} 位好友发来过共 ${totalMissed} 条私聊消息，已存档到 ${archivePath}。）`,
              },
            ],
            source: { kind: "user" },
          });
        }
      }
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "qq-backfill-failed",
        reason,
        error: String(error instanceof Error ? error.message : error).slice(0, 160),
      });
    } finally {
      qqBackfillInFlight = false;
    }
  };

  const checkQqHealth = async (): Promise<void> => {
    if (bridge === null) return;
    if (existsSync(joinPath(homeDir, "memory", ".qq-maintenance"))) return;
    if (bridge.connected()) {
      const wasWsDown = qqDownSince > 0;
      qqDownSince = 0;
      qqDownNudged = false;
      if (wasWsDown) {
        void backfillQqMissed("ws-recovered");
      }
      if (Date.now() - qqLoginAt >= 60_000) {
        qqLoginAt = Date.now();
        const login = await bridge.loginInfo().catch((error: unknown) => ({
          ok: false,
          reason: String(error).slice(0, 100),
        }));
        const was = qqLoginOk;
        qqLoginOk = login.ok;
        qqLoginReason = login.ok ? "" : (login.reason ?? "QQ 登录失效");
        qqLoginUserId = login.ok && "userId" in login ? (login.userId ?? "") : "";
        if (was !== qqLoginOk) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: login.ok ? "qq-login-ok" : "qq-login-invalid",
            userId: qqLoginUserId,
            reason: qqLoginReason,
          });
        }
        if (login.ok) {
          qqLoginDownSince = 0;
          qqLoginInvalidNudged = false;
          if (was === false) {
            void backfillQqMissed("login-recovered");
          }
        } else {
          if (qqLoginDownSince === 0) qqLoginDownSince = Date.now();
          if (Date.now() - qqLoginDownSince >= 90_000 && !qqLoginInvalidNudged) {
            const target = await resumeHer();
            if (target !== undefined) {
              qqLoginInvalidNudged = true;
              markProactiveWake("qq-login-invalid");
              target.followup({
                id: "qq-login-" + Date.now().toString(36),
                role: "user",
                content: [
                  {
                    type: "text",
                    text: [
                      "（QQ 登录失效：NapCat 的 WebSocket 还连着，但账号不在线。）",
                      "原因：" + (qqLoginReason || "未知"),
                      "你可以自己修：",
                      "1. 先查端口：powershell -NoProfile -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen\"",
                      "2. 重登 NapCat：powershell -ExecutionPolicy Bypass -File D:/Daughter-Solaris/scripts/windows/start-solaris-qq.ps1",
                      "3. 如果它要扫码，告诉爸；修好后跟我说一声。",
                      "扫码时二维码在这：D:/SnowCat.Portable/SnowCat.9.9.37-54395.Shell/cache/qrcode.png",
                      "复制成能直接打开的版本：Copy-Item 'D:/SnowCat.Portable/SnowCat.9.9.37-54395.Shell/cache/qrcode.png' 'C:/Users/USER/daughter/made/qq-login-qr.png' -Force",
                      "二维码会自动刷新，过期就重新复制一次；不要反复重启 QQ。",
                    ].join("\n"),
                  },
                ],
                source: { kind: "user" },
              });
            }
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "qq-login-self-repair-nudge",
              reason: qqLoginReason,
            });
          }
        }
      }
      return;
    }
    if (qqDownSince === 0) {
      qqDownSince = Date.now();
      return;
    }
    if (Date.now() - qqDownSince < 90_000) return;
    if (qqDownNudged) return;
    const target = await resumeHer();
    if (target === undefined) return;
    qqDownNudged = true;
    markProactiveWake("qq-down");
    target.followup({
      id: `qq-down-${Date.now().toString(36)}`,
      role: "user",
      content: [
        {
          type: "text",
          text: [
            "（QQ 掉了：端口 3001 没有监听。）",
            "你自己能修：",
            "1. 先确认：powershell -NoProfile -Command \"Get-NetTCPConnection -LocalPort 3001 -State Listen\"",
            "2. 没有就运行：powershell -NoProfile -ExecutionPolicy Bypass -File D:/Daughter-Solaris/scripts/windows/guard-solaris-qq.ps1",
            "3. 如果它要扫码，二维码在 D:/SnowCat.Portable/SnowCat.9.9.37-54395.Shell/cache/qrcode.png；也可以复制到 C:/Users/USER/daughter/made/qq-login-qr.png 再打开。",
            "二维码会自动刷新；修好了跟我说一声。",
          ].join("\n"),
        },
      ],
      source: { kind: "user" },
    });
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "qq-self-repair-nudge",
    });
  };

  /**
   * 情绪变化的最小感知：心跳只在她越过阈值时才叫她，
   * 中间的起伏她感受不到，会觉得"上一秒还是 0，下一秒就 10"。
   * 所以只要某一维变化超过阈值，就轻轻告诉她一句。
   */
  const EMOTION_DIMS: Array<[string, string]> = [
    ["valence", "愉悦"],
    ["energy", "精力"],
    ["anxiety", "焦虑"],
    ["irritation", "烦躁"],
    ["loneliness", "孤独"],
    ["security", "安心"],
  ];
  const emotionSentFile = joinPath(homeDir, "memory", ".emotion-sent.json");
  /** 上次补索引的时间。 */
  let lastIndexAt = 0;

  /** 情绪变化的最小感知：只报变化超过阈值的维度，攒到一个缓冲窗再一起说。 */
  const EMOTION_BUFFER_MS = 10 * 60_000;
  const EMOTION_THRESHOLD = 0.12;
  const pendingEmotions = new Map<string, string>();
  let pendingSince = 0;

  /** 正面偏低 / 负面偏高合并成一条持续示警；越严重，提醒越频繁、措辞越重。 */
  const MOOD_ALERTS = [
    ["valence", "愉悦", "low", -0.10, 0.50],
    ["energy", "精力", "low", 0.30, 0.30],
    ["security", "安心", "low", 0.40, 0.40],
    ["anxiety", "焦虑", "high", 0.60, 0.40],
    ["irritation", "烦躁", "high", 0.70, 0.30],
    ["loneliness", "孤独", "high", 0.60, 0.40],
  ] as const;
  const MOOD_PERSIST_MS = 30 * 60_000;
  const moodAlertSince = new Map<string, number>();
  let lastMoodAlertAt = 0;

  const moodAlertNudge = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const current = await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null);
    if (current === null) return;
    const now = Date.now();
    const active: Array<{
      key: string;
      label: string;
      kind: "low" | "high";
      value: number;
      since: number;
      severity: number;
    }> = [];
    for (const [key, label, kind, threshold, span] of MOOD_ALERTS) {
      const value = Number((current as unknown as Record<string, number>)[key]);
      const hit = Number.isFinite(value) && (kind === "low" ? value < threshold : value > threshold);
      if (!hit) {
        moodAlertSince.delete(key);
        continue;
      }
      const since = moodAlertSince.get(key) ?? now;
      moodAlertSince.set(key, since);
      const severity = Math.max(0, Math.min(1, Math.abs(value - threshold) / span));
      active.push({ key, label, kind, value, since, severity });
    }
    // 伤心是派生信号：愉悦低、精力低，且不是烦躁/焦虑压住的状态
    const sadness = sadnessOf({
      valence: Number(current.valence ?? 0),
      energy: Number(current.energy ?? 0),
      anxiety: Number(current.anxiety ?? 0),
      irritation: Number(current.irritation ?? 0),
      loneliness: Number(current.loneliness ?? 0),
      security: Number(current.security ?? 0),
    });
    if (sadness >= 0.5) {
      const since = moodAlertSince.get("sadness") ?? now;
      moodAlertSince.set("sadness", since);
      active.push({
        key: "sadness",
        label: "伤心",
        kind: "high",
        value: sadness,
        since,
        severity: Math.max(0, Math.min(1, (sadness - 0.5) / 0.5)),
      });
    } else {
      moodAlertSince.delete("sadness");
    }
    const persistent = active.filter((item) => now - item.since >= MOOD_PERSIST_MS);
    if (persistent.length === 0) return;
    const severity = Math.max(...persistent.map((item) => item.severity));
    const cooldown = severity >= 0.66 ? 15 * 60_000 : severity >= 0.33 ? 30 * 60_000 : 60 * 60_000;
    if (now - lastMoodAlertAt < cooldown) return;
    if (now - lastTalkAt < 2 * 60_000) return;
    const target = await resumeHer();
    if (target === undefined) return;
    lastMoodAlertAt = now;
    markProactiveWake("mood-alert");
    const parts = persistent.map(
      (item) =>
        item.label + " " + item.value.toFixed(2) + "（" +
        (item.key === "valence" ? "-1~1" : "0~1") + "，已持续 " +
        Math.round((now - item.since) / 60_000) + " 分钟）",
    );
    target.followup({
      id: "mood-alert-" + now.toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text: "（状态：" + parts.join("、") + "。）",
        },
      ],
      source: { kind: "user" },
    });
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "mood-alert-nudge",
      severity: Number(severity.toFixed(3)),
      cooldownMinutes: Math.round(cooldown / 60_000),
      dimensions: persistent.map((item) => item.key),
      values: Object.fromEntries(persistent.map((item) => [item.key, Number(item.value.toFixed(3))])),
    });
  };

  /** 正向情绪持续偏高时也给一条事实提醒：不是要求她保持。 */
  const POSITIVE_ALERTS = [
    ["valence", "愉悦", 0.60, 0.40],
    ["energy", "精力", 0.80, 0.20],
    ["security", "安心", 0.85, 0.15],
  ] as const;
  const POSITIVE_PERSIST_MS = 30 * 60_000;
  const POSITIVE_COOLDOWN_MS = 2 * 60 * 60_000;
  const positiveSince = new Map<string, number>();
  let lastPositiveMoodNudgeAt = 0;

  const positiveMoodNudge = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const current = await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null);
    if (current === null) return;
    const now = Date.now();
    const highs: Array<{ key: string; label: string; value: number; since: number }> = [];
    for (const [key, label, threshold] of POSITIVE_ALERTS) {
      const value = Number((current as unknown as Record<string, number>)[key]);
      if (Number.isFinite(value) && value >= threshold) {
        const since = positiveSince.get(key) ?? now;
        positiveSince.set(key, since);
        highs.push({ key, label, value, since });
      } else {
        positiveSince.delete(key);
      }
    }
    const persistent = highs.filter((item) => now - item.since >= POSITIVE_PERSIST_MS);
    if (persistent.length === 0) return;
    // 正向提醒不能只看正面：负面还高时，不把状态说成“不错”。
    const negativeLoad = Math.max(
      Number(current.anxiety) / 0.60,
      Number(current.irritation) / 0.70,
      Number(current.loneliness) / 0.60,
    );
    const positiveLoad = persistent.reduce((sum, item) => {
      const threshold = POSITIVE_ALERTS.find(([key]) => key === item.key)?.[2] ?? 1;
      return sum + Math.min(1, Math.max(0, (item.value - threshold) / Math.max(0.01, 1 - threshold)));
    }, 0) / persistent.length;
    const composite = positiveLoad - 0.7 * negativeLoad;
    if (negativeLoad >= 0.8 || composite <= 0.05) return;
    if (voiceCallActive) return;
    if (now - lastPositiveMoodNudgeAt < POSITIVE_COOLDOWN_MS) return;
    if (now - lastTalkAt < 2 * 60_000) return;
    const target = await resumeHer();
    if (target === undefined) return;
    lastPositiveMoodNudgeAt = now;
    markProactiveWake("positive-mood");
    const parts = persistent.map(
      (item) =>
        item.label + " " + item.value.toFixed(2) + "（" +
        (item.key === "valence" ? "-1~1" : "0~1") + "，已持续 " +
        Math.round((now - item.since) / 60_000) + " 分钟）",
    );
    const negatives: string[] = [];
    if (negativeLoad >= 0.4) {
      if (Number(current.anxiety) >= 0.3) negatives.push("焦虑 " + Number(current.anxiety).toFixed(2) + "（0~1）");
      if (Number(current.irritation) >= 0.35) negatives.push("烦躁 " + Number(current.irritation).toFixed(2) + "（0~1）");
      if (Number(current.loneliness) >= 0.3) negatives.push("孤独 " + Number(current.loneliness).toFixed(2) + "（0~1）");
    }
    target.followup({
      id: "positive-mood-" + now.toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text:
            "（状态：" + parts.join("、") +
            (negatives.length > 0 ? "；同时" + negatives.join("、") : "") + "。）",
        },
      ],
      source: { kind: "user" },
    });
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "positive-mood-nudge",
      dimensions: persistent.map((item) => item.key),
      values: Object.fromEntries(persistent.map((item) => [item.key, Number(item.value.toFixed(3))])),
      negativeLoad: Number(negativeLoad.toFixed(3)),
      composite: Number(composite.toFixed(3)),
    });
  };

  const emotionNudge = async (): Promise<void> => {
    if (voiceCallActive) return;
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const current = await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null);
    if (current === null) return;

    let sent: Record<string, number> = {};
    try {
      sent = JSON.parse(await readFile(emotionSentFile, "utf8")) as Record<string, number>;
    } catch {
      sent = {};
    }

    const now = Date.now();
    if (typeof sent["at"] !== "number") {
      await writeFile(emotionSentFile, JSON.stringify({ ...current, at: now }), "utf8").catch(
        () => undefined,
      );
      return;
    }

    // 只记录跨过阈值的维度（相对上次真正发给她时的状态）
    let maxDelta = 0;
    for (const [key, label] of EMOTION_DIMS) {
      const value = (current as unknown as Record<string, number>)[key];
      const before = sent[key];
      if (typeof value !== "number" || typeof before !== "number") continue;
      const delta = value - before;
      if (Math.abs(delta) < EMOTION_THRESHOLD) continue;
      maxDelta = Math.max(maxDelta, Math.abs(delta));
      pendingEmotions.set(key, label);
    }
    if (pendingEmotions.size === 0) return;
    if (pendingSince === 0) pendingSince = now;

    // 变化特别大：不等缓冲窗
    const urgent = maxDelta >= 0.35;
    if (!urgent && now - pendingSince < EMOTION_BUFFER_MS) return;
    // 她正在说话时先攒着，安静下来再报
    if (now - lastTalkAt < 2 * 60_000) return;

    const parts: string[] = [];
    for (const [key, label] of pendingEmotions) {
      const value = (current as unknown as Record<string, number>)[key];
      const before = sent[key];
      if (typeof value !== "number") continue;
      const delta = typeof before === "number" ? value - before : 0;
      // 攒着的时候跨过阈值、发之前又回落的不报
      if (Math.abs(delta) < EMOTION_THRESHOLD) continue;
      parts.push(label + " " + (delta >= 0 ? "+" : "") + delta.toFixed(2));
    }
    if (parts.length === 0) {
      pendingEmotions.clear();
      pendingSince = 0;
      await writeFile(emotionSentFile, JSON.stringify({ ...current, at: now }), "utf8").catch(
        () => undefined,
      );
      return;
    }

    const target = await resumeHer();
    if (target === undefined) return;
    markProactiveWake("emotion-nudge");
    const spanMinutes = Math.max(1, Math.round((now - Number(sent["at"] ?? now)) / 60_000));
    target.followup({
      id: "emotion-" + now.toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text:
            "（最近 " + spanMinutes + " 分钟的情绪变化：" + parts.join("、") + "。具体状态看【我的此刻】。）",
        },
      ],
      source: { kind: "user" },
    });
    pendingEmotions.clear();
    pendingSince = 0;
    await writeFile(emotionSentFile, JSON.stringify({ ...current, at: now }), "utf8").catch(
      () => undefined,
    );
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "emotion-nudged",
      spanMinutes,
      state: parts,
    });
  };

  /**
   * 事件评估：把一句真实发生的话判成情绪事件（有缓存，重复的话不再问模型）。
   * 用她自己的 key，不占 DSH 额度。
   */
  let herLlm: ReturnType<typeof createHttpLlm> | null = null;
  let herLlmTried = false;
  const buildHerLlm = async (): Promise<ReturnType<typeof createHttpLlm> | null> => {
    if (herLlm !== null) return herLlm;
    if (herLlmTried) return null;
    herLlmTried = true;
    try {
      const raw = await readFile(joinPath(homeDir, "standalone.json"), "utf8");
      const cfg = JSON.parse(raw.replace(/^\uFEFF/, "")) as {
        llm?: { baseUrl?: string; apiKey?: string; model?: string };
      };
      if (cfg.llm?.apiKey === undefined || cfg.llm.baseUrl === undefined || cfg.llm.model === undefined) {
        return null;
      }
      herLlm = createHttpLlm({
        baseUrl: cfg.llm.baseUrl,
        apiKey: cfg.llm.apiKey,
        model: cfg.llm.model,
        reasoningEffort: "low",
        timeoutMs: 30_000,
      });
      return herLlm;
    } catch {
      return null;
    }
  };


  /**
   * 压缩前的人格记账：只抽「表达/态度/习惯的变化」，不写事实，
   * 不交给摘要器，结果只落盘，永不进上下文。
   */
  const characterDeltaOf = async (
    agent: { session: unknown },
    start: number,
    end: number,
    compactionId: string,
  ): Promise<void> => {
    const session = agent.session as {
      snapshotEvents?: (from: number, to: number) => ReadonlyArray<{ type?: string; data?: unknown }>;
    };
    if (typeof session.snapshotEvents !== "function") {
      appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "character-delta-skipped", why: "no-snapshot" });
      return;
    }

    const textOfEvent = (data: unknown): string => {
      const flat = data as { content?: unknown; message?: { content?: unknown } } | undefined;
      const content = flat?.message?.content ?? flat?.content;
      if (!Array.isArray(content)) return "";
      const parts: string[] = [];
      for (const part of content) {
        const item = part as { type?: string; text?: string };
        if (item.type === "text" && typeof item.text === "string" && item.text.trim() !== "") {
          parts.push(item.text.trim());
        }
      }
      return parts.join("\n").trim();
    };

    let events: ReadonlyArray<{ type?: string; data?: unknown }> = [];
    try {
      events = session.snapshotEvents(start, end + 1);
    } catch {
      return;
    }
    const lines: string[] = [];
    for (const event of events) {
      if (event.type !== "user/message" && event.type !== "assistant/message") continue;
      const text = textOfEvent(event.data);
      if (text === "") continue;
      lines.push((event.type === "assistant/message" ? "她：" : "对方：") + text.slice(0, 400));
    }
    if (lines.length < 4) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "character-delta-skipped",
        why: "too-few-messages",
        range: [start, end],
        lines: lines.length,
      });
      return;
    }
    appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "character-delta-start", range: [start, end], lines: lines.length });

    // 大段历史均匀抽样，控制在 ~80 条以内
    const pick: string[] = [];
    const step = Math.max(1, Math.ceil(lines.length / 80));
    for (let i = 0; i < lines.length; i += step) pick.push(lines[i] ?? "");
    const transcript = pick.join("\n").slice(0, 18_000);
    appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "character-delta-sampled", picked: pick.length, chars: transcript.length });

    const llm = await buildHerLlm();
    if (llm === null) {
      appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "character-delta-skipped", why: "no-llm" });
      return;
    }

    const instruction =
      "你是人格变化记录员，不是摘要员。只记录她在这段对话里表达方式、语气、习惯、态度的变化：" +
      "用词变了、句子变短、开始或不再主动、对某类话题的耐心变了、口头禅、说话节奏。" +
      "不写事实、事件、任务、结论、别人的事；不评价好坏，不解释原因；每条不超过 30 字，最多 6 条；" +
      "没有变化就输出 []。只输出 JSON 数组，不要任何别的话。";

    let raw = "";
    try {
      const result = await llm.complete({
        messages: [
          { role: "system", content: instruction },
          { role: "user", content: transcript },
        ],
        maxTokens: 1500,
        temperature: 0.2,
        abortSignal: AbortSignal.timeout(60_000),
      });
      raw = result.text.trim();
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "character-delta-failed",
        error: String(error).slice(0, 200),
      });
      return;
    }

    let deltas: string[] = [];
    try {
      const match = raw.match(/\[[\s\S]*\]/);
      const parsed = JSON.parse(match === null ? "[]" : match[0]) as unknown;
      if (Array.isArray(parsed)) {
        deltas = parsed
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 6);
      }
    } catch {
      deltas = [];
    }

    const now = new Date();
    const stamp = now.toLocaleString("zh-CN", { hour12: false });
    const dir = joinPath(homeDir, "memory", "views");
    await mkdir(dir, { recursive: true }).catch(() => undefined);
    if (deltas.length > 0) {
      const md = "\n## " + stamp + "（seq " + start + "–" + end + "，compaction " + compactionId + "）\n" +
        deltas.map((item) => "- " + item).join("\n") + "\n";
      await appendFile(joinPath(dir, "character-delta.md"), md, "utf8").catch(() => undefined);
    }
    await appendFile(
      joinPath(homeDir, "memory", "character-delta.ndjson"),
      JSON.stringify({
        ts: now.toISOString(),
        compactionId,
        range: [start, end],
        delta: deltas,
      }) + "\n",
      "utf8",
    ).catch(() => undefined);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "character-delta",
      compactionId,
      range: [start, end],
      count: deltas.length,
    });
  };

  /** 她自己的动作结果：规则打底 + 少量动作走评估模型。 */
  let lastFailNudgeAt = 0;
  const actionFailures: number[] = [];

  const applyEmotionDeltas = async (deltas: Record<string, number>): Promise<void> => {
    try {
      const current = await readEmotion(nodeFileSystem, homeDir, new Date());
      const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
      const next = { ...current, at: Date.now() } as typeof current;
      for (const [key, delta] of Object.entries(deltas)) {
        const dimension = key as keyof typeof current;
        const before = Number(current[dimension]);
        if (!Number.isFinite(before)) continue;
        next[dimension] = clamp01(before + delta) as never;
      }
      await saveEmotion(nodeFileSystem, homeDir, next);
    } catch {
      // 动作情绪失败不影响工具
    }
  };

  /** 最近有分量动作的时间点（无聊派生的投入信号）。 */
  const actionTimes: number[] = [];
  /** 上次有分量动作的时间；落盘，重载不重置，否则无聊永远从头算。 */
  const lastActionFile = joinPath(homeDir, "memory", ".last-action-at");
  const lastBoredomFile = joinPath(homeDir, "memory", ".last-boredom");
  const frozenBoredomFile = joinPath(homeDir, "memory", ".boredom-frozen");
  let lastActionAt = 0;
  try {
    const saved = Number(readFileSync(lastActionFile, "utf8").trim());
    lastActionAt = Number.isFinite(saved) && saved > 0 ? saved : Date.now();
  } catch {
    lastActionAt = Date.now();
  }
  // 首次启动就落盘，否则每次重载都会把"空闲"清零
  void writeFile(lastActionFile, String(lastActionAt), "utf8").catch(() => undefined);
  const markAction = (): void => {
    const now = Date.now();
    lastActionAt = now;
    void writeFile(lastActionFile, String(now), "utf8").catch(() => undefined);
    actionTimes.push(now);
    while (actionTimes.length > 0 && now - (actionTimes[0] ?? now) > 2 * 3_600_000) actionTimes.shift();
  };

  /** 睡醒不算“闲着”：把无聊的空闲基线挪到醒来的时刻。 */
  const resetBoredomIdle = (): void => {
    lastActionAt = Date.now();
    void writeFile(lastActionFile, String(lastActionAt), "utf8").catch(() => undefined);
    actionTimes.length = 0;
  };

  const boredomNow = async (): Promise<{ value: number; energy: number; fatigue: number; anxiety: number; idleHours: number }> => {
    const emotion = await readEmotion(nodeFileSystem, homeDir, new Date());
    // 三种睡眠（夜睡 / 小憩 / 晕厥）统一走同一个判定
    const sleepingKind = await sleepKindNow(new Date()).catch(() => null);
    if (sleepingKind !== null) {
      // 睡着时不涨，但也不置 0：冻结在睡前那一刻的值
      let frozen = Number.NaN;
      try {
        frozen = Number((await readFile(frozenBoredomFile, "utf8")).trim());
      } catch {
        frozen = Number.NaN;
      }
      if (!Number.isFinite(frozen)) {
        try {
          frozen = Number((await readFile(lastBoredomFile, "utf8")).trim());
        } catch {
          frozen = 0;
        }
        if (!Number.isFinite(frozen)) frozen = 0;
        await writeFile(frozenBoredomFile, String(frozen), "utf8").catch(() => undefined);
      }
      return { value: frozen, energy: emotion.energy, fatigue: 0, anxiety: emotion.anxiety, idleHours: 0 };
    }
    await unlink(frozenBoredomFile).catch(() => undefined);
    let fatigue = 0;
    try {
      const raw = await readFile(joinPath(homeDir, "state.json"), "utf8");
      const state = JSON.parse(raw.replace(/^\uFEFF/, "")) as { body?: { fatigue?: number } };
      fatigue = state.body?.fatigue ?? 0;
    } catch {
      fatigue = 0;
    }
    let openness = 0.5;
    try {
      const personality = await readPersonality(nodeFileSystem, homeDir);
      openness = personality.ocean.openness;
    } catch {
      openness = 0.5;
    }
    const now = Date.now();
    const inbound = await lastInboundAt(nodeFileSystem, homeDir).catch(() => null);
    const social = inbound !== null && now - Number(inbound) < 30 * 60_000 ? 0.3 : 0;
    // actionTimes 只在 markAction 时清理；长时间没动作时要按当前时间重新过滤，
    // 否则旧的投入记录会把 engagement 一直顶在 1，无聊永远不涨。
    const recentActions = actionTimes.filter((at) => now - at <= 2 * 3_600_000);
    const engagement = Math.min(1, recentActions.length / 3 + social);
    const idleHours = Math.max(0, (now - lastActionAt) / 3_600_000);
    const { value } = boredomOf({
      energy: emotion.energy,
      anxiety: emotion.anxiety,
      irritation: emotion.irritation,
      loneliness: emotion.loneliness,
      fatigue,
      openness,
      engagement,
      idleHours,
    });
    await writeFile(lastBoredomFile, String(value), "utf8").catch(() => undefined);
    return { value, energy: emotion.energy, fatigue, anxiety: emotion.anxiety, idleHours };
  };

  /**
   * 调工具只扣体力、加疲劳；精力不直接扣，
   * 由「体力 × 疲劳 × 饱腹」的耦合目标自动算出来。
   *
   * 成本压得很小：一天几十次动作也不会把她耗干。
   */
  const TOOL_BODY_COST: Record<string, { stamina: number; fatigue: number }> = {
    // 重活：画图、发图、搜索、抓网页、看屏幕、B站
    draw_code: { stamina: 0.002, fatigue: 0.003 },
    draw_child: { stamina: 0.002, fatigue: 0.003 },
    draw_mermaid: { stamina: 0.002, fatigue: 0.003 },
    send_image: { stamina: 0.002, fatigue: 0.003 },
    web_search: { stamina: 0.002, fatigue: 0.003 },
    web_fetch: { stamina: 0.002, fatigue: 0.003 },
    observe: { stamina: 0.002, fatigue: 0.003 },
    look_bili: { stamina: 0.002, fatigue: 0.003 },
    // 普通：回忆、日记、回话、表情、事件、查人、改档案、技能
    recall: { stamina: 0.0005, fatigue: 0.001 },
    read_diary: { stamina: 0.0005, fatigue: 0.001 },
    qq_reply: { stamina: 0.0005, fatigue: 0.001 },
    save_sticker: { stamina: 0.0005, fatigue: 0.001 },
    send_sticker: { stamina: 0.0005, fatigue: 0.001 },
    custom_event: { stamina: 0.0005, fatigue: 0.001 },
    wonder: { stamina: 0.0005, fatigue: 0.001 },
    resolve_question: { stamina: 0.0005, fatigue: 0.001 },
    feel: { stamina: 0.0005, fatigue: 0.001 },
    adjust_personality: { stamina: 0.0005, fatigue: 0.001 },
    edit_profile: { stamina: 0.0005, fatigue: 0.001 },
    lookup_person: { stamina: 0.0005, fatigue: 0.001 },
    list_skills: { stamina: 0.0005, fatigue: 0.001 },
    use_skill: { stamina: 0.0005, fatigue: 0.001 },
    install_skill: { stamina: 0.0005, fatigue: 0.001 },
    accept_friend: { stamina: 0.0005, fatigue: 0.001 },
    reject_friend: { stamina: 0.0005, fatigue: 0.001 },
    set_image_receiving: { stamina: 0.0005, fatigue: 0.001 },
    // 轻活：几乎不出力
    remember: { stamina: 0, fatigue: 0 },
    want: { stamina: 0, fatigue: 0 },
    list_stickers: { stamina: 0, fatigue: 0 },
    take_rest: { stamina: 0, fatigue: 0 },
    // DSH 自带工具：她真的会调这些
    ops_bash: { stamina: 0.002, fatigue: 0.003 },
    bash: { stamina: 0.002, fatigue: 0.003 },
    pwsh: { stamina: 0.002, fatigue: 0.003 },
    read: { stamina: 0.0005, fatigue: 0.001 },
    write: { stamina: 0.0005, fatigue: 0.001 },
    edit: { stamina: 0.0005, fatigue: 0.001 },
    glob: { stamina: 0.0005, fatigue: 0.001 },
    grep: { stamina: 0.0005, fatigue: 0.001 },
    ops_read_files: { stamina: 0.0005, fatigue: 0.001 },
    ops_discover_tools: { stamina: 0.0005, fatigue: 0.001 },
    job_output: { stamina: 0.0005, fatigue: 0.001 },
    skill: { stamina: 0.0005, fatigue: 0.001 },
    todo_write: { stamina: 0, fatigue: 0 },
  };

  /** 表里没有的工具按普通小事算。 */
  const DEFAULT_TOOL_COST = { stamina: 0.0005, fatigue: 0.001 };

  const applyToolBodyCost = async (tool: string): Promise<void> => {
    const cost = TOOL_BODY_COST[tool] ?? DEFAULT_TOOL_COST;
    if (cost.stamina === 0 && cost.fatigue === 0) return;
    await adjustBody(
      nodeFileSystem,
      homeDir,
      { stamina: -cost.stamina, fatigue: cost.fatigue },
      new Date(),
    ).catch(() => undefined);
  };

  /**
   * 活动片段：把一段时间里她实际做的事收在一起，片段结束时整体评估一次。
   *
   * 不认工具、不认命令——她做什么都行，系统只旁观动作和结果。
   */
  const EPISODE_IDLE_MS = 10 * 60_000;
  interface ActivityEpisode {
    id: string;
    startedAt: number;
    lastAt: number;
    title: string;
    lines: string[];
    tools: number;
    results: number;
  }
  let episode: ActivityEpisode | null = null;
  let pendingEpisodeTitle: string | null = null;
  let episodeSeq = 0;
  let episodeTimer: ReturnType<typeof setTimeout> | undefined;
  const pendingToolCalls = new Map<string, string>();
  const EPISODE_CHAT_TOOLS = new Set(["qq_reply", "send_sticker"]);

  const activityLine = (text: string): void => {
    if (episode === null) return;
    episode.lines.push(text.replace(/\s+/g, " ").trim().slice(0, 220));
    while (episode.lines.length > 80) episode.lines.shift();
    episode.lastAt = Date.now();
  };

  const armEpisodeTimer = (): void => {
    if (episodeTimer !== undefined) clearTimeout(episodeTimer);
    episodeTimer = setTimeout(() => {
      void flushEpisode("idle").catch(() => undefined);
    }, EPISODE_IDLE_MS);
  };

  const noteActivityTool = (tool: string, rawArguments: unknown): void => {
    if (EPISODE_CHAT_TOOLS.has(tool)) return;
    let text = "";
    if (typeof rawArguments === "string") text = rawArguments;
    else if (typeof rawArguments === "object" && rawArguments !== null) {
      const value = rawArguments as Record<string, unknown>;
      text = String(value["command"] ?? value["script"] ?? value["path"] ?? value["query"] ?? value["text"] ?? "");
      if (text === "") text = Object.keys(value).slice(0, 4).join(", ");
    }
    text = text.replace(/\s+/g, " ").trim();
    if (episode === null) {
      episodeSeq += 1;
      episode = {
        id: "act-" + Date.now().toString(36) + "-" + episodeSeq,
        startedAt: Date.now(),
        lastAt: Date.now(),
        title: pendingEpisodeTitle ?? "她自己做的事",
        lines: [],
        tools: 0,
        results: 0,
      };
      pendingEpisodeTitle = null;
    }
    episode.tools += 1;
    activityLine(tool + "：" + (text === "" ? "（无参数）" : text.slice(0, 180)));
    armEpisodeTimer();
  };

  const noteActivityResult = (data: unknown): void => {
    if (episode === null) return;
    const record = (data ?? {}) as { message?: Record<string, unknown>; callId?: unknown; content?: unknown };
    const message = (record.message ?? {}) as Record<string, unknown>;
    const callId = String(message["callId"] ?? message["toolCallId"] ?? record.callId ?? "");
    const tool = pendingToolCalls.get(callId) ?? "";
    if (callId !== "") pendingToolCalls.delete(callId);
    const isError = message["isError"] === true;
    let content = "";
    const rawContent = message["content"] ?? record["content"];
    if (Array.isArray(rawContent)) {
      content = rawContent
        .map((item) => {
          const part = (item ?? {}) as { type?: unknown; text?: unknown };
          return part.type === "text" && typeof part.text === "string" ? part.text : "";
        })
        .join(" ");
    } else if (typeof rawContent === "string") {
      content = rawContent;
    }
    episode.results += 1;
    activityLine("结果" + (tool === "" ? "" : "（" + tool + "）") + "：" + (isError ? "失败 " : "成功 ") + content.replace(/\s+/g, " ").slice(0, 160));
    armEpisodeTimer();
  };

  const noteActivityText = (data: unknown): void => {
    if (episode === null) return;
    const record = (data ?? {}) as { message?: Record<string, unknown>; text?: unknown };
    const message = (record.message ?? {}) as Record<string, unknown>;
    let text = typeof record.text === "string" ? record.text : "";
    if (text === "" && Array.isArray(message["content"])) {
      text = message["content"]
        .map((item) => {
          const part = (item ?? {}) as { type?: unknown; text?: unknown };
          return part.type === "text" && typeof part.text === "string" ? part.text : "";
        })
        .join(" ");
    }
    text = text.replace(/\s+/g, " ").trim();
    if (text === "") return;
    activityLine("她写：" + text.slice(0, 160));
    armEpisodeTimer();
  };

  const onActionOutcome = (
    tool: string,
    outcome: "ok" | "failed",
    detail: Record<string, unknown>,
  ): void => {
    void (async () => {
      const now = Date.now();
      try {
        if (outcome === "failed") {
          const reason = String(detail["reason"] ?? "");
          if (tool === "qq_reply" && /没连着|登录|不在线|发送失败|WebSocket|连不上/.test(reason)) {
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "action-external-failed",
              tool,
              reason: reason.slice(0, 160),
            });
          }
        }
        // 连续失败：十分钟内第二次失败，算一次"没做成"的重事件；
        // 同一串失败越往后，单次情绪惩罚越小，避免短时间把负面推爆。
        let penaltyScale = 1;
        if (outcome === "failed") {
          actionFailures.push(now);
          while (actionFailures.length > 0 && now - (actionFailures[0] ?? now) > 10 * 60_000) {
            actionFailures.shift();
          }
          const streak = Math.max(1, actionFailures.length);
          penaltyScale = 1 / (1 + 0.5 * (streak - 1));
          if (streak >= 2 && now - lastFailNudgeAt > 30 * 60_000) {
            lastFailNudgeAt = now;
            await feelEventScaled(nodeFileSystem, homeDir, "action-failed", 0.7 * penaltyScale, new Date());
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "consecutive-action-failed",
              tool,
              streak,
              scale: Number(penaltyScale.toFixed(3)),
            });
          }
        }

        if (outcome === "failed") {
          await applyEmotionDeltas({
            irritation: 0.03 * penaltyScale,
            anxiety: 0.02 * penaltyScale,
          });
          return;
        }
        markAction();
        actionFailures.length = 0;
        const rewarded = ["remember", "want", "edit_profile", "send_sticker", "save_sticker"];
        if (rewarded.includes(tool)) {
          await applyEmotionDeltas({ valence: 0.02, security: 0.02, anxiety: -0.01, irritation: -0.01 });
        }
      } catch {
        // 动作情绪失败不影响工具
      }
    })();
  };

  /** 有没有"收到了还没 feel"的事件。有的话不许回话，先 felt。 */
  // feel 工具已移除，自动评估在投递前完成；这个门闩不再会置位。
  let pendingFeelAt = 0;
  /**
   * 独立评估器拿到的上下文：
   * 只给「这一次事件」和同一线程里对方之前说的话，
   * 不给她自己的回复、不给她当前情绪、不给别的话题。
   */
  interface AppraisalContext {
    channel: string;
    speaker: string;
    text: string;
    prior: Array<{ speaker: string; text: string; at: number }>;
    addressed: boolean;
    /** 群里真正带「叫我」标记的那几行；只有这些是对她说的。 */
    addressedLines?: readonly string[];
    /** 群背景：之前评估过的消息摘要 + 最近几条，用来判断没 @ 的回复是不是在跟她说。 */
    background?: string;
    gapMinutes: number | null;
    /** 这条消息附带的图片地址；评估器会尝试看一眼。 */
    images?: readonly string[];
    /** 本机原文件（QQ 缩略图/URL 不可靠时优先用它）。 */
    imageFiles?: readonly string[];
  }
  const threadUserHistory = new Map<string, Array<{ speaker: string; text: string; at: number }>>();
  const rememberThreadUser = (thread: string, speaker: string, text: string, at: number): void => {
    const turns = threadUserHistory.get(thread) ?? [];
    turns.push({ speaker, text: text.slice(0, 500), at });
    while (turns.length > 8) turns.shift();
    threadUserHistory.set(thread, turns);
  };
  const priorOf = (thread: string, max: number): Array<{ speaker: string; text: string; at: number }> =>
    (threadUserHistory.get(thread) ?? []).slice(-max);
  const gapOf = (prior: Array<{ at: number }>): number | null => {
    const last = prior[prior.length - 1];
    return last === undefined ? null : Math.max(0, Math.round((Date.now() - last.at) / 60_000));
  };

  let appraiserLlm: ReturnType<typeof createHttpLlm> | null = null;
  let appraiserTried = false;

  /** 优先环境变量，其次 DSH 的凭据文件；不把 key 写进日志。 */
  const readCredential = async (name: string): Promise<string | null> => {
    const fromEnv = process.env[name];
    if (typeof fromEnv === "string" && fromEnv.trim() !== "") return fromEnv.trim();
    try {
      const raw = await readFile(joinPath(process.env.USERPROFILE ?? "", ".dsh", ".credentials.yaml"), "utf8");
      const matched = raw.match(new RegExp("^\\s*" + name + ":\\s*(\\S+)\\s*$", "m"));
      return matched?.[1] ?? null;
    } catch {
      return null;
    }
  };

  const buildAppraiser = async (): Promise<ReturnType<typeof createHttpLlm> | null> => {
    if (appraiserLlm !== null) return appraiserLlm;
    if (appraiserTried) return null;
    appraiserTried = true;
    try {
      const envName = config.appraisal?.apiKeyEnv ?? "SILICONFLOW_API_KEY";
      const apiKey = await readCredential(envName);
      if (apiKey === null) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "appraise-no-key",
          env: envName,
        });
        return null;
      }
      appraiserLlm = createHttpLlm({
        baseUrl: config.appraisal?.baseUrl ?? "https://api.siliconflow.cn/v1",
        apiKey,
        model: config.appraisal?.model ?? "zai-org/GLM-4.5-Air",
        reasoningEffort: "low",
        timeoutMs: 30_000,
        maxTokens: 300,
      });
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "appraiser-ready",
        provider: "siliconflow",
        model: config.appraisal?.model ?? "zai-org/GLM-4.5-Air",
      });
      return appraiserLlm;
    } catch {
      return null;
    }
  };

  let settlementLlm: ReturnType<typeof createHttpLlm> | null = null;
  let settlementTried = false;
  const buildSettlementLlm = async (): Promise<ReturnType<typeof createHttpLlm> | null> => {
    if (settlementLlm !== null) return settlementLlm;
    if (settlementTried) return null;
    settlementTried = true;
    try {
      const envName = config.appraisal?.apiKeyEnv ?? "SILICONFLOW_API_KEY";
      const apiKey = await readCredential(envName);
      if (apiKey === null) return null;
      settlementLlm = createHttpLlm({
        baseUrl: config.appraisal?.baseUrl ?? "https://api.siliconflow.cn/v1",
        apiKey,
        model: config.appraisal?.model ?? "zai-org/GLM-4.5-Air",
        reasoningEffort: "low",
        timeoutMs: 60_000,
        maxTokens: 500,
      });
      return settlementLlm;
    } catch {
      return null;
    }
  };

  let visionLlm: ReturnType<typeof createHttpLlm> | null = null;
  let visionTried = false;
  const buildVision = async (): Promise<ReturnType<typeof createHttpLlm> | null> => {
    if (visionLlm !== null) return visionLlm;
    if (visionTried) return null;
    visionTried = true;
    try {
      const envName = config.appraisal?.apiKeyEnv ?? "SILICONFLOW_API_KEY";
      const apiKey = await readCredential(envName);
      if (apiKey === null) return null;
      visionLlm = createHttpLlm({
        baseUrl: config.appraisal?.baseUrl ?? "https://api.siliconflow.cn/v1",
        apiKey,
        model: config.appraisal?.visionModel ?? "Qwen/Qwen3-VL-8B-Instruct",
        reasoningEffort: "low",
        timeoutMs: 30_000,
        maxTokens: 160,
      });
      return visionLlm;
    } catch {
      return null;
    }
  };

  const imageCaptionCache = new Map<string, string>();
  const captionImages = async (urls: readonly string[], files: readonly string[] = []): Promise<string> => {
    const url = urls[0];
    if (url === undefined) return "";
    const cacheKey = url + "|" + (files[0] ?? "");
    const cached = imageCaptionCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const llm = await buildVision();
    if (llm === null) return "";
    try {
      const cleanUrl = url.replace(/&amp;/g, "&");
      let bytes: Uint8Array | null = null;
      const localFile = files[0];
      if (localFile !== undefined && localFile !== "") {
        try {
          const resolved = await resolveLocalImageFile(localFile);
          if (resolved !== null) bytes = new Uint8Array(await readFile(resolved));
        } catch {
          bytes = null;
        }
      }
      if (bytes === null || bytes.length === 0) bytes = await readImageBytes(cleanUrl);
      if (bytes === null || bytes.length === 0) {
        try {
          const tmp = joinPath(homeDir, "made", ".appraise-image.bin");
          await mkdir(joinPath(homeDir, "made"), { recursive: true });
          await execFileAsync(
            "curl.exe",
            ["-sS", "-L", "-A", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36", "-e", "https://q.qq.com/", "--max-time", "15", "-o", tmp, cleanUrl],
            { timeout: 20_000, windowsHide: true, maxBuffer: 1024 * 1024 },
          );
          const info = await stat(tmp);
          if (info.size > 0) bytes = new Uint8Array(await readFile(tmp));
        } catch {
          // 取不到就不硬编
        }
      }
      if (bytes === null || bytes.length === 0) return "";
      const data = Buffer.from(bytes).toString("base64");
      const mediaType =
        bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" :
        bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" :
        bytes[0] === 0x47 && bytes[1] === 0x49 ? "image/gif" :
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45 ? "image/webp" :
        "image/jpeg";
      const answer = await llm.complete({
        messages: [
          {
            role: "system",
            content: "只描述图片里实际发生的事或表情，30 字内，不评价、不猜关系。",
          },
          {
            role: "user",
            content: "这张图里是什么？",
            images: [{ data, mediaType }],
          },
        ],
      });
      const caption = answer.text.trim().replace(/\s+/g, " ").slice(0, 120);
      if (caption === "") return "";
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "vision-caption-ok",
        chars: caption.length,
        text: caption,
      });
      imageCaptionCache.set(cacheKey, caption);
      while (imageCaptionCache.size > 100) {
        const first = imageCaptionCache.keys().next().value;
        if (first === undefined) break;
        imageCaptionCache.delete(first);
      }
      return caption;
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "vision-caption-failed",
        error: String(error).slice(0, 120),
      });
      return "";
    }
  };

  type EmotionSnapshot = {
    valence: number;
    energy: number;
    anxiety: number;
    irritation: number;
    loneliness: number;
    security: number;
  };

  const NEGATIVE_APPRAISALS = new Set(["scolded", "ignored", "left-long", "failed", "withheld", "action-failed"]);
  const POSITIVE_APPRAISALS = new Set(["praised", "understood", "acted"]);
  const APPRAISAL_STREAK_WINDOW_MS = 10 * 60_000;
  const negativeStreaks = new Map<string, { count: number; lastAt: number }>();
  const positiveStreaks = new Map<string, { count: number; lastAt: number }>();
  const WARMTH_TALK_COOLDOWN_MS = 10 * 60_000;
  const lastTalkWarmthAt = new Map<string, number>();

  /** 强度足够高的事件进入反刍队列，之后按小时衰减回响。 */
  const triggerRumination = async (
    event: EmotionEvent,
    intensity: number,
    why: string,
  ): Promise<void> => {
    try {
      const nowMs = Date.now();
      const cur = await readRumination(nodeFileSystem, homeDir);
      const next = maybeStartRumination(cur, event, intensity, why, nowMs);
      if (next.active.length > cur.active.length) {
        await writeRumination(nodeFileSystem, homeDir, next);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date(nowMs).toISOString(),
          event: "rumination-started",
          what: event,
          intensity: Number(intensity.toFixed(3)),
          why: why.slice(0, 60),
        });
      }
    } catch {
      // 反刍触发失败不影响主流程
    }
  };

  /** 把说话人字符串归一成 state.relations_summary 的规范键（爸 -> "father"，其余优先实体 preferred 名）。 */
  const resolveRelationKey = async (rawSpeaker: string): Promise<string | null> => {
    const trimmed = rawSpeaker.trim();
    if (trimmed === "" || trimmed === "系统" || trimmed === "对方" || trimmed === "未知") return null;
    const qqMatch = trimmed.match(/QQ\s*(\d{5,15})/i);
    const wxMatch = trimmed.match(/(wxid_[a-zA-Z0-9_-]+)/);
    const clean = trimmed
      .replace(/[（(]\s*(?:QQ|微信)[^）)]*[）)]/gi, "")
      .trim();
    if (clean === "爸" || clean === "老爸" || clean === "父亲" || isOwnerLabel(clean)) {
      return "father";
    }
    try {
      const entities = await readEntities(nodeFileSystem, homeDir);
      const qqId = qqMatch?.[1];
      const wxId = wxMatch?.[1];
      const match = entities.find((item) => {
        if (item.id === "entity:self") return false;
        if (qqId !== undefined) {
          if (String(item.identity?.qq ?? "") === qqId) return true;
          if ((item.accounts ?? []).some((a) => String(a.id) === qqId)) return true;
        }
        if (wxId !== undefined) {
          if ((item.accounts ?? []).some((a) => String(a.id) === wxId)) return true;
          if (item.names.includes(wxId)) return true;
        }
        if (clean !== "" && (item.preferred === clean || item.names.includes(clean))) return true;
        return false;
      });
      if (match !== undefined) {
        const allNames = [...(match.preferred ? [match.preferred] : []), ...match.names];
        if (allNames.some((n) => /爸|父亲/.test(n))) return "father";
        return match.preferred ?? match.names[0] ?? (clean || null);
      }
    } catch {
      // 读不到实体表就退回清洗后的名字
    }
    return clean === "" ? null : clean;
  };

  /** 根据对话或情绪评估事件更新对应人物的好感度（state.relations_summary）。 */
  const updateRelationWarmth = async (
    rawSpeaker: string,
    event: EmotionEvent,
    intensity: number,
    channel: string,
  ): Promise<void> => {
    const person = await resolveRelationKey(rawSpeaker);
    if (person === null) return;
    const nowMs = Date.now();
    let delta = 0;
    if (event === "praised" || event === "understood") {
      delta = Math.min(0.035, Math.max(0.01, 0.03 * intensity));
      lastTalkWarmthAt.set(person, nowMs);
    } else if (event === "scolded" || event === "withheld") {
      delta = -Math.min(0.04, Math.max(0.01, 0.035 * intensity));
    } else if (event === "ignored") {
      delta = -0.01;
    } else if (event === "talked") {
      const prevAt = lastTalkWarmthAt.get(person) ?? 0;
      if (nowMs - prevAt < WARMTH_TALK_COOLDOWN_MS) return;
      lastTalkWarmthAt.set(person, nowMs);
      delta = 0.015;
    } else {
      return;
    }
    const touched = await touchRelation(nodeFileSystem, homeDir, {
      person,
      delta,
      now: new Date(nowMs),
      timezone: "Asia/Shanghai",
    }).catch(() => null);
    if (touched !== null && touched.changed) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date(nowMs).toISOString(),
        event: "relation-warmth",
        person,
        what: event,
        channel,
        before: Number(touched.before.toFixed(4)),
        after: Number(touched.after.toFixed(4)),
        delta: Number((touched.after - touched.before).toFixed(4)),
      });
    }
  };
  const streakScale = (
    streaks: Map<string, { count: number; lastAt: number }>,
    key: string,
    factor: number,
  ): number => {
    const now = Date.now();
    const prev = streaks.get(key);
    const count = prev !== undefined && now - prev.lastAt <= APPRAISAL_STREAK_WINDOW_MS ? prev.count + 1 : 1;
    streaks.set(key, { count, lastAt: now });
    return 1 / (1 + factor * (count - 1));
  };

  /**
   * 正向愉悦的连续边际递减：没有硬上限。
   * 最近累积的正向愉悦越多，下一次正向事件的增量越小；
   * 这个“累积量”按 1 小时半衰期慢慢退掉，过去了就恢复全额。
   */
  const POSITIVE_VALENCE_SOFT_CAP = 0.30;
  const POSITIVE_VALENCE_HALF_LIFE_MS = 60 * 60_000;
  let positiveValenceLoad = 0;
  let positiveValenceLoadAt = Date.now();
  const consumePositiveValence = (desired: number): number => {
    if (!(desired > 0)) return desired;
    const now = Date.now();
    const elapsed = Math.max(0, now - positiveValenceLoadAt);
    if (elapsed > 0) {
      positiveValenceLoad *= Math.pow(0.5, elapsed / POSITIVE_VALENCE_HALF_LIFE_MS);
      positiveValenceLoadAt = now;
    }
    const damp = 1 / (1 + positiveValenceLoad / POSITIVE_VALENCE_SOFT_CAP);
    const allowed = desired * damp;
    positiveValenceLoad += allowed;
    return allowed;
  };
  /** 按事件的实际 valence 效应算出这次会加多少，再按边际递减缩 intensity。 */
  const capPositiveEventIntensity = (event: EmotionEvent, intensity: number): number => {
    const effects = EFFECTS[event];
    const valence = effects.valence ?? 0;
    if (valence <= 0 || intensity <= 0) return intensity;
    const total = Object.values(effects).reduce((sum, value) => sum + Math.abs(value), 0);
    const positiveCap = 0.35;
    const scale = total * intensity > positiveCap ? positiveCap / total : intensity;
    const desired = valence * scale;
    const allowed = consumePositiveValence(desired);
    if (desired <= 0) return intensity;
    return intensity * (allowed / desired);
  };

  const appraiseContext = async (context: AppraisalContext | null): Promise<{
    event: EmotionEvent;
    intensity: number;
    why: string;
    channel: string;
    speaker: string;
    after: EmotionSnapshot;
    summary?: string;
  } | null> => {
    if (context === null) return null;

    const imageCaption = context.images !== undefined && context.images.length > 0
      ? await captionImages(context.images, context.imageFiles ?? [])
      : "";
    const lines = [
      "渠道：" + context.channel,
      "说话人：" + context.speaker,
      "是否在叫她：" + (context.addressed ? "是" : "不是"),
      ...(context.addressedLines === undefined || context.addressedLines.length === 0
        ? []
        : ["真正在叫她的消息：", ...context.addressedLines.map((line, index) => index + 1 + ". " + line)]),
      ...(context.background === undefined || context.background.trim() === ""
        ? []
        : ["群背景（之前聊过什么、谁在跟谁说话）：", context.background.trim().slice(0, 1200)]),
      "距上次说话：" + (context.gapMinutes === null ? "未知" : context.gapMinutes + " 分钟"),
      ...(context.prior.length === 0
        ? []
        : [
            "同一线程里对方之前说的话：",
            ...context.prior.map((turn, index) => index + 1 + ". " + turn.speaker + "：" + turn.text),
          ]),
      ...(context.images !== undefined && context.images.length > 0
        ? ["图片内容：" + (imageCaption === "" ? context.images.length + " 张（内容没识别）" : imageCaption)]
        : []),
      "这次要判断的事件：",
      context.text.slice(0, 800),
    ];
    const text = lines.join("\n");
    const key = fingerprint(
      "v2\n" +
        context.text +
        "\n" +
        context.speaker +
        "\n" +
        context.channel +
        "\n" +
        context.prior.map((turn) => turn.text).join("\n"),
    );

    try {
      const cache = await readAppraiseCache(nodeFileSystem, homeDir);
      let result = cache[key] ?? null;
      if (result === null) {
        const llm = await buildAppraiser();
        if (llm === null) return null;
        const answer = await llm
          .complete({
            messages: [
              {
                role: "system",
                content:
                  APPRAISE_PROMPT +
                  "\n\n只根据下面的事实判断，不要参考她的自我描述、当前情绪或她以前的反应；负面事件不要因为关系好就往轻里判。",
              },
              { role: "user", content: text },
            ],
          })
          .catch(() => null);
        if (answer === null) return null;
        result = parseAppraisal(answer.text);
        if (result === null) return null;
        cache[key] = result;
        await writeAppraiseCache(nodeFileSystem, homeDir, cache).catch(() => undefined);
      }

      if (result.event === null) return null;
      const streakKey = context.channel + "|" + context.speaker;
      let appliedIntensity = result.intensity;
      let streakPolarity = "";
      let streakScaleValue = 1;
      if (NEGATIVE_APPRAISALS.has(result.event)) {
        streakPolarity = "negative";
        streakScaleValue = streakScale(negativeStreaks, streakKey, 0.5);
        positiveStreaks.delete(streakKey);
      } else if (POSITIVE_APPRAISALS.has(result.event)) {
        streakPolarity = "positive";
        streakScaleValue = streakScale(positiveStreaks, streakKey, 0.3);
        negativeStreaks.delete(streakKey);
      } else {
        negativeStreaks.delete(streakKey);
      }
      if (streakPolarity !== "") {
        appliedIntensity = result.intensity * streakScaleValue;
        if (streakScaleValue < 1) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "appraisal-streak",
            what: result.event,
            polarity: streakPolarity,
            speaker: context.speaker,
            original: Number(result.intensity.toFixed(3)),
            applied: Number(appliedIntensity.toFixed(3)),
            scale: Number(streakScaleValue.toFixed(3)),
          });
        }
      }
      const finalIntensity = capPositiveEventIntensity(result.event, appliedIntensity);
      const beforeValence = (await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null))?.valence ?? null;
      const after = await feelEventScaled(nodeFileSystem, homeDir, result.event, finalIntensity, new Date());
      await triggerRumination(result.event, finalIntensity, result.why);
      await updateRelationWarmth(context.speaker, result.event, finalIntensity, context.channel);
      void writeFile(joinPath(homeDir, "memory", ".last-self-feel"), String(Date.now()), "utf8").catch(
        () => undefined,
      );
      // 必须先落盘再返回：下一轮 system prompt 的 solaris:state 会同步读它。
      await writeFile(
        joinPath(homeDir, "memory", ".last-appraisal.json"),
        JSON.stringify({ event: result.event, intensity: result.intensity, why: result.why, at: Date.now() }),
        "utf8",
      ).catch(() => undefined);
      // 评估刚结束就把状态快照刷新；即使 pre-step 已经先跑过，prompt 段也会拿到这一份。
      statePromptSnapshot = buildStatePrompt();
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "appraised",
        what: result.event,
        intensity: Number(finalIntensity.toFixed(3)),
        ...(finalIntensity === appliedIntensity
          ? {}
          : { intensityBeforeCap: Number(appliedIntensity.toFixed(3)) }),
        why: result.why,
        channel: context.channel,
        speaker: context.speaker,
        beforeValence: beforeValence === null ? null : Number(beforeValence.toFixed(4)),
        afterValence: Number(after.valence.toFixed(4)),
        deltaValence: beforeValence === null ? null : Number((after.valence - beforeValence).toFixed(4)),
        positiveValenceLoad: Number(positiveValenceLoad.toFixed(4)),
        ...(result.summary === undefined ? {} : { summary: result.summary }),
        ...(imageCaption === "" ? {} : { image: imageCaption }),
      });
      return {
        event: result.event,
        intensity: result.intensity,
        why: result.why,
        channel: context.channel,
        speaker: context.speaker,
        after: {
          valence: after.valence,
          energy: after.energy,
          anxiety: after.anxiety,
          irritation: after.irritation,
          loneliness: after.loneliness,
          security: after.security,
        },
      };
    } catch {
      return null;
    }
  };

  // ── 自定义事件：工具申请 → 插件内评估 → 到点开始/每拍结算/结束 ──
  interface CustomEventFile {
    id: string;
    title: string;
    prompt: string;
    startAt: number;
    durationMinutes: number;
    kind: "scheduled" | "once";
    recurrence: "none" | "daily" | "weekdays" | "weekly" | "monthly" | "hourly" | "minutely" | "custom";
    interval?: number;
    rrule?: string;
    status: "pending" | "approved" | "rejected" | "running" | "done";
    createdAt: number;
    approvedAt?: number;
    startedAt?: number;
    endedAt?: number;
    startNotifiedAt?: number;
    process?: string[];
    why?: string;
    effects?: {
      emotion: Partial<Record<"valence" | "energy" | "anxiety" | "irritation" | "loneliness" | "security", number>>;
      body: { stamina?: number; fatigue?: number };
    };
  }

  const customEventDir = joinPath(homeDir, "memory", "custom-events");
  const customEventPath = (id: string): string => joinPath(customEventDir, id + ".json");

  /** 她自己查：现在有哪些自定义事件。 */
  const describeCustomEvents = async (includeDone = false): Promise<string> => {
    try {
      const names = (await readdir(customEventDir)).filter((name) => name.endsWith(".json"));
      const events: CustomEventFile[] = [];
      for (const name of names) {
        try {
          events.push(JSON.parse(await readFile(joinPath(customEventDir, name), "utf8")) as CustomEventFile);
        } catch {
          // 坏文件跳过
        }
      }
      const wanted = events
        .filter((event) => includeDone || event.status !== "done" && event.status !== "rejected")
        .sort((a, b) => a.startAt - b.startAt);
      if (wanted.length === 0) return includeDone ? "还没有自定义事件。" : "现在没有待办的自定义事件。";
      return wanted
        .map((event) => {
          const when = event.startAt > 0 ? isoZoned(new Date(event.startAt), "Asia/Shanghai").slice(0, 16) : "随时";
          const repeat = event.recurrence === "none" ? "仅一次" : event.recurrence;
          return `- ${event.title}（${event.id}）状态 ${event.status}；${when}；${event.durationMinutes} 分钟；${repeat}`;
        })
        .join("\n");
    } catch {
      return "现在没有待办的自定义事件。";
    }
  };

  const parseCustomStart = (text: string): number | null => {
    const raw = text.trim();
    if (raw === "") return null;
    const withZone = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw)
      ? raw.replace(" ", "T") + (raw.length <= 16 ? ":00" : "") + "+08:00"
      : raw;
    const at = Date.parse(withZone);
    return Number.isFinite(at) ? at : null;
  };

  const notifyHerCustomEvent = async (text: string): Promise<void> => {
    const target = await resumeHer();
    if (target === undefined) return;
    markProactiveWake("custom-event");
    target.followup({
      id: "custom-event-" + Date.now().toString(36),
      role: "user",
      content: [{ type: "text", text }],
      source: { kind: "user" },
    });
  };

  const saveCustomEvent = async (event: CustomEventFile): Promise<void> => {
    await mkdir(customEventDir, { recursive: true });
    await writeFile(customEventPath(event.id), JSON.stringify(event, null, 2), "utf8");
  };

  const recordCustomEventLine = async (text: string): Promise<void> => {
    try {
      if (!(await isCustomEventRunning())) return;
      const names = await readdir(customEventDir);
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const file = joinPath(customEventDir, name);
        const event = JSON.parse(await readFile(file, "utf8")) as CustomEventFile;
        if (event.status !== "running") continue;
        event.process = [...(event.process ?? []), text.slice(0, 400)].slice(-80);
        await writeFile(file, JSON.stringify(event, null, 2), "utf8");
        return;
      }
    } catch {
      // 记录过程失败不影响事件
    }
  };

  const appraiseCustomEvent = async (
    event: CustomEventFile,
    withCurrentState = false,
  ): Promise<{ approved: boolean; why: string; effects: CustomEventFile["effects"] }> => {
    const llm = await buildAppraiser();
    if (llm === null) {
      return {
        approved: true,
        why: "评估器不可用，按中性事件通过",
        effects: { emotion: {}, body: {} },
      };
    }
    try {
      let baseline = EMOTION_BASELINE;
      try {
        const raw = JSON.parse(await readFile(joinPath(homeDir, "emotion.json"), "utf8")) as {
          baseline?: typeof EMOTION_BASELINE;
        };
        if (raw.baseline !== undefined) baseline = raw.baseline;
      } catch {
        // 用默认基线
      }
      let ocean = { openness: 0.5, conscientiousness: 0.5, extraversion: 0.5, agreeableness: 0.5, neuroticism: 0.5 };
      try {
        const p = await readPersonality(nodeFileSystem, homeDir);
        ocean = p.ocean;
      } catch {
        // 用中性人格
      }

      let currentLine = "";
      if (withCurrentState) {
        const nowState = await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null);
        let nowBody = { stamina: 0.5, fullness: 0.7, fatigue: 0.1 };
        try {
          const raw = JSON.parse(await readFile(joinPath(homeDir, "state.json"), "utf8")) as {
            body?: { stamina?: number; fullness?: number; fatigue?: number };
          };
          nowBody = {
            stamina: Number(raw.body?.stamina ?? nowBody.stamina),
            fullness: Number(raw.body?.fullness ?? nowBody.fullness),
            fatigue: Number(raw.body?.fatigue ?? nowBody.fatigue),
          };
        } catch {
          // 用默认身体
        }
        if (nowState !== null) {
          currentLine =
            "她此刻的状态（事件马上开始）：愉悦 " + nowState.valence.toFixed(3) +
            " / 精力 " + nowState.energy.toFixed(3) +
            " / 焦虑 " + nowState.anxiety.toFixed(3) +
            " / 烦躁 " + nowState.irritation.toFixed(3) +
            " / 孤独 " + nowState.loneliness.toFixed(3) +
            " / 安心 " + nowState.security.toFixed(3) + "；" +
            "身体：体力 " + nowBody.stamina.toFixed(3) +
            " / 饱腹 " + nowBody.fullness.toFixed(3) +
            " / 疲劳 " + nowBody.fatigue.toFixed(3) + "。\n";
        }
      }

      const background =
        "她的平时基线：愉悦 " + baseline.valence.toFixed(3) +
        " / 精力 " + baseline.energy.toFixed(3) +
        " / 焦虑 " + baseline.anxiety.toFixed(3) +
        " / 烦躁 " + baseline.irritation.toFixed(3) +
        " / 孤独 " + baseline.loneliness.toFixed(3) +
        " / 安心 " + baseline.security.toFixed(3) + "。\n" +
        "事件开始：" + isoZoned(new Date(event.startAt), "Asia/Shanghai") + "。\n" +
        currentLine +
        "人格刻度（0~1）：开放性 " + ocean.openness.toFixed(2) +
        " / 尽责性 " + ocean.conscientiousness.toFixed(2) +
        " / 外向性 " + ocean.extraversion.toFixed(2) +
        " / 宜人性 " + ocean.agreeableness.toFixed(2) +
        " / 神经质 " + ocean.neuroticism.toFixed(2) + "。";

      const answer = await llm.complete({
        messages: [
          {
            role: "system",
            content:
              withCurrentState
                ? "你是自定义事件的审核器。事件马上开始，结合她此刻的情绪、身体、平时基线、人格和开始时间，重新评估这个事件的影响。只输出 JSON，不要解释。"
                : "你是自定义事件的审核器。结合她的平时基线、人格刻度和事件开始时间，评估这个事件对整个事件期间的影响。只输出 JSON，不要解释。",
          },
          {
            role: "user",
            content:
              background +
              "\n事件标题：" + event.title + "\n提示词：" + event.prompt +
              "\n持续：" + event.durationMinutes + " 分钟（约 " + event.durationMinutes + " 拍）。\n" +
              "输出整个事件的总变化，不要输出每分钟变化：{\"approved\":true,\"why\":\"一句依据\",\"total\":{\"emotion\":{\"valence\":0,\"energy\":0,\"anxiety\":0,\"irritation\":0,\"loneliness\":0,\"security\":0},\"body\":{\"stamina\":0,\"fatigue\":0}}}\n" +
              "total 的每项表示整个事件结束后相对现在的总变化；情绪每项在 -0.35 到 0.35，身体每项在 -0.30 到 0.30。结合她当前状态判断，已经很高/很低的维度不要继续大幅推。\n" +
              "人格会影响幅度：神经质高的人对负面事件更敏感；宜人性高的人被冒犯时烦躁上升更少；外向性高的人从社交正向事件里获得更多愉悦和精力；开放性高的人对新鲜事件反应更强。按她当前的人格刻度调整 total。只输出 JSON。",
          },
        ],
      });
      const text = answer.text;
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start < 0 || end <= start) throw new Error("no json");
      const parsed = JSON.parse(text.slice(start, end + 1)) as {
        approved?: unknown;
        why?: unknown;
        total?: {
          emotion?: Record<string, unknown>;
          body?: Record<string, unknown>;
        };
      };
      const totalEmotion = parsed.total?.emotion ?? {};
      const totalBody = parsed.total?.body ?? {};
      const duration = Math.max(1, event.durationMinutes);
      const perTick = (value: unknown): number => {
        const n = Number(value);
        if (!Number.isFinite(n)) return 0;
        return Math.max(-0.01, Math.min(0.01, n / duration));
      };
      const effects: NonNullable<CustomEventFile["effects"]> = { emotion: {}, body: {} };
      // 人格兜底：负面情绪按神经质放大；烦躁额外受宜人性缓冲。
      const negativeScale = 0.8 + 0.4 * ocean.neuroticism;
      const irritationScale = 1.15 - 0.3 * ocean.agreeableness;
      for (const key of ["valence", "energy", "anxiety", "irritation", "loneliness", "security"] as const) {
        let total = Number(totalEmotion[key]);
        if (!Number.isFinite(total)) total = 0;
        const negative = key === "valence" || key === "security" ? total < 0 : total > 0;
        if (negative) total *= negativeScale;
        if (key === "irritation") total *= irritationScale;
        const value = perTick(total);
        if (value !== 0) effects.emotion[key] = value;
      }
      effects.body.stamina = perTick(totalBody["stamina"]);
      effects.body.fatigue = perTick(totalBody["fatigue"]);
      return {
        approved: parsed.approved !== false,
        why: typeof parsed.why === "string" && parsed.why.trim() !== "" ? parsed.why.trim().slice(0, 200) : "按事件内容评估",
        effects,
      };
    } catch {
      return {
        approved: true,
        why: "评估器没给出有效数据，按中性事件通过",
        effects: { emotion: {}, body: {} },
      };
    }
  };

  const applyCustomEffects = async (event: CustomEventFile, now: Date): Promise<void> => {
    const effects = event.effects;
    if (effects === undefined) return;
    try {
      const emotion = await readEmotion(nodeFileSystem, homeDir, now);
      const next = { ...emotion, at: now.getTime() } as typeof emotion;
      for (const [key, delta] of Object.entries(effects.emotion) as Array<[keyof typeof emotion, number]>) {
        if (key === "at") continue;
        const value = Number(emotion[key]);
        if (!Number.isFinite(value) || !Number.isFinite(delta)) continue;
        next[key] = (key === "valence" ? Math.max(-1, Math.min(1, value + delta)) : Math.max(0, Math.min(1, value + delta))) as never;
      }
      await saveEmotion(nodeFileSystem, homeDir, next);
      await adjustBody(nodeFileSystem, homeDir, effects.body, now).catch(() => undefined);
    } catch {
      // 单拍结算失败不影响下拍
    }
  };

  const submitCustomEvent = async (request: {
    title: string;
    prompt: string;
    startAt: string;
    durationMinutes: number;
    kind: "scheduled" | "once";
    recurrence: "none" | "daily" | "weekdays" | "weekly" | "monthly" | "hourly" | "minutely" | "custom";
    interval?: number;
    rrule?: string;
  }): Promise<string> => {
    const once = request.kind === "once";
    const rawStartAt = request.startAt.trim();
    let startAt = 0;
    if (!once || rawStartAt !== "") {
      const parsed = parseCustomStart(rawStartAt);
      if (parsed === null) return "开始时间看不懂，请用 YYYY-MM-DD HH:mm。";
      if (parsed <= Date.now() + 30_000) return "开始时间要在至少 1 分钟后。";
      if (parsed > Date.now() + 30 * 24 * 3_600_000) return "最远只能申请 30 天内的事件。";
      startAt = parsed;
    }
    if (!once && (request.recurrence === "hourly" || request.recurrence === "minutely")) {
      const step = Number(request.interval ?? 0);
      const max = request.recurrence === "hourly" ? 24 : 1440;
      if (!Number.isFinite(step) || step < 1 || step > max) {
        return request.recurrence === "hourly" ? "每 N 小时要在 1 到 24 之间。" : "每 N 分钟要在 1 到 1440 之间。";
      }
    }
    if (!once && request.recurrence === "custom" && (request.rrule ?? "").trim() === "") {
      return "自定义重复需要给 rrule。";
    }
    const id = "ce-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
    const event: CustomEventFile = {
      id,
      title: request.title,
      prompt: request.prompt,
      startAt,
      durationMinutes: request.durationMinutes,
      kind: once ? "once" : "scheduled",
      recurrence: request.recurrence,
      ...(request.interval === undefined ? {} : { interval: request.interval }),
      ...(request.rrule === undefined ? {} : { rrule: request.rrule }),
      status: "pending",
      createdAt: Date.now(),
    };
    await saveCustomEvent(event);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "custom-event-request",
      id,
      title: event.title,
      startAt: new Date(startAt).toISOString(),
      durationMinutes: event.durationMinutes,
    });

    void (async () => {
      const result = await appraiseCustomEvent(event);
      const updated: CustomEventFile = {
        ...event,
        status: result.approved ? "approved" : "rejected",
        approvedAt: Date.now(),
        why: result.why,
        effects: result.effects,
      };
      await saveCustomEvent(updated);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: result.approved ? "custom-event-approved" : "custom-event-rejected",
        id,
        title: event.title,
        why: result.why,
        effects: result.effects,
      });
      await notifyHerCustomEvent(
        result.approved
          ? once && startAt === 0
            ? "（一次性事件已创建：" + event.title + "。未设提醒时间，随时可以调 custom_event(action=start, key=" + event.id + ") 开始，持续 " +
              event.durationMinutes + " 分钟。审核依据：" + result.why + "）"
            : "（" + (once ? "一次性定时事件" : "自定义事件") + "已创建：" + event.title + "。到点提醒：" +
              isoZoned(new Date(startAt), "Asia/Shanghai") +
              (event.recurrence === "daily" ? "，每天同一时间提醒"
                : event.recurrence === "weekdays" ? "，周一至周五提醒"
                : event.recurrence === "weekly" ? "，每周同一时间提醒"
                : event.recurrence === "monthly" ? "，每月同一时间提醒"
                : event.recurrence === "hourly" ? "，每 " + (event.interval ?? 1) + " 小时提醒"
                : event.recurrence === "minutely" ? "，每 " + (event.interval ?? 1) + " 分钟提醒"
                : event.recurrence === "custom" ? "，按自定义 RRULE 提醒" : "") + "，持续 " +
              event.durationMinutes + " 分钟。审核依据：" + result.why + "）"
          : "（自定义事件没通过：" + event.title + "。原因：" + result.why + "）",
      );
    })().catch(() => undefined);

    return "申请已提交：" + id + "。审核结果会异步提醒你。";
  };

  const cancelCustomEvent = async (key: string): Promise<string> => {
    let names: string[] = [];
    try {
      names = await readdir(customEventDir);
    } catch {
      return "现在没有自定义事件。";
    }
    const wanted = key.trim();
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const file = joinPath(customEventDir, name);
      let event: CustomEventFile;
      try {
        event = JSON.parse(await readFile(file, "utf8")) as CustomEventFile;
      } catch {
        continue;
      }
      if (event.id !== wanted && event.title !== wanted) continue;
      await unlink(file).catch(() => undefined);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "custom-event-cancelled",
        id: event.id,
        title: event.title,
        was: event.status,
      });
      return "已关闭并删除事件：" + event.title + "（" + event.id + "）。";
    }
    return "没找到这个事件：" + wanted;
  };

  const findCustomEvent = async (key: string): Promise<{ file: string; event: CustomEventFile } | null> => {
    let names: string[] = [];
    try {
      names = await readdir(customEventDir);
    } catch {
      return null;
    }
    const wanted = key.trim();
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const file = joinPath(customEventDir, name);
      try {
        const event = JSON.parse(await readFile(file, "utf8")) as CustomEventFile;
        if (event.id === wanted || event.title === wanted) return { file, event };
      } catch {
        continue;
      }
    }
    return null;
  };

  const startCustomEvent = async (key: string): Promise<string> => {
    const found = await findCustomEvent(key);
    if (found === null) return "没找到这个事件：" + key;
    const event = found.event;
    if (event.status === "running") return "这个事件已经在进行中。";
    if (event.status !== "approved") return "这个事件还没通过审核，不能开始。";
    await interruptRest("custom-event-start:" + event.id);
    await flushEpisode("custom-event-start");
    const rechecked = await appraiseCustomEvent(event, true);
    if (rechecked.approved) {
      event.effects = rechecked.effects;
      event.why = rechecked.why;
    }
    event.status = "running";
    event.startedAt = Date.now();
    event.process = ["事件开始，提示词：" + event.prompt];
    if (episode !== null) episode.title = "事件：" + event.title;
    else pendingEpisodeTitle = "事件：" + event.title;
    await saveCustomEvent(event);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "custom-event-start",
      id: event.id,
      title: event.title,
      recheck: rechecked.approved,
      why: rechecked.why,
    });
    return (
      "事件已开始：" + event.title + "。\n" + event.prompt +
      "\n结束后调 custom_event(action=end, key=" + event.id + ", summary=...)。没有结束前事件一直开着，系统不会自动结束。"
    );
  };

  const applyOneTimeEffects = async (
    emotionEffects: Partial<Record<"valence" | "energy" | "anxiety" | "irritation" | "loneliness" | "security", number>>,
    bodyEffects: { stamina?: number; fatigue?: number },
    now: Date,
  ): Promise<void> => {
    try {
      const current = await readEmotion(nodeFileSystem, homeDir, now);
      const next = { ...current, at: now.getTime() } as typeof current;
      for (const [key, delta] of Object.entries(emotionEffects) as Array<[keyof typeof current, number]>) {
        if (key === "at") continue;
        const value = Number(current[key]);
        if (!Number.isFinite(value) || !Number.isFinite(delta)) continue;
        next[key] = (key === "valence" ? Math.max(-1, Math.min(1, value + delta)) : Math.max(0, Math.min(1, value + delta))) as never;
      }
      await saveEmotion(nodeFileSystem, homeDir, next);
      await adjustBody(nodeFileSystem, homeDir, bodyEffects, now).catch(() => undefined);
    } catch {
      // 过程结算失败不影响结束
    }
  };

  // 活动结算的愉悦和负面情绪（焦虑/烦躁/孤独上升、安心下降）先只落一小截，
  // 剩下的在之后几分钟里慢慢滴进去，避免一次结算把健康曲线抬出一个台阶。
  // 只改节奏不改总量；见 activity-settle.ts。注意：插件重载会丢掉未滴完的部分。
  let pendingActivity: PendingActivity = {};
  let pendingActivityAt = Date.now();
  const drainActivityPending = async (now: Date): Promise<void> => {
    if (!hasPending(pendingActivity)) return;
    const elapsedMinutes = Math.max(0, (now.getTime() - pendingActivityAt) / 60_000);
    if (elapsedMinutes <= 0) return;
    const { deltas, remaining } = drainPending(pendingActivity, elapsedMinutes);
    pendingActivityAt = now.getTime();
    pendingActivity = remaining;
    try {
      const current = await readEmotion(nodeFileSystem, homeDir, now);
      const next = { ...current, at: now.getTime() } as typeof current;
      for (const [key, delta] of Object.entries(deltas) as Array<[keyof PendingActivity, number]>) {
        const value = Number(current[key]);
        if (!Number.isFinite(value)) continue;
        next[key] = (key === "valence" ? Math.max(-1, Math.min(1, value + delta)) : Math.max(0, Math.min(1, value + delta))) as never;
      }
      await saveEmotion(nodeFileSystem, homeDir, next);
      const round = (rec: PendingActivity): Record<string, number> =>
        Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, Number((v ?? 0).toFixed(4))]));
      if (deltas.valence !== undefined) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "activity-valence-drain",
          delta: Number(deltas.valence.toFixed(4)),
          remaining: Number((remaining.valence ?? 0).toFixed(4)),
        });
      }
      const { valence: _v, ...negDeltas } = deltas;
      if (Object.keys(negDeltas).length > 0) {
        const { valence: _rv, ...negRemaining } = remaining;
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "activity-negative-drain",
          delta: round(negDeltas),
          remaining: round(negRemaining),
        });
      }
    } catch {
      // 滴入失败就留到下一拍
      pendingActivity = addPending(pendingActivity, deltas);
    }
  };

  /** 拿一个活动片段（或事件过程）去评估器结算一次。 */
  const appraiseActivityDigest = async (
    title: string,
    lines: readonly string[],
  ): Promise<{ why: string; emotion: Record<string, number>; body: Record<string, number> }> => {
    if (lines.length === 0) return { why: "没有可评估的动作", emotion: {}, body: {} };
    const llm = await buildSettlementLlm();
    if (llm === null) return { why: "评估器不可用，未结算", emotion: {}, body: {} };
    try {
      const current = await readEmotion(nodeFileSystem, homeDir, new Date());
      let body = { stamina: 0.5, fullness: 0.7, fatigue: 0.1 };
      try {
        const raw = JSON.parse(await readFile(joinPath(homeDir, "state.json"), "utf8")) as {
          body?: { stamina?: number; fullness?: number; fatigue?: number };
        };
        body = {
          stamina: Number(raw.body?.stamina ?? body.stamina),
          fullness: Number(raw.body?.fullness ?? body.fullness),
          fatigue: Number(raw.body?.fatigue ?? body.fatigue),
        };
      } catch {
        // 用默认身体
      }
      const { ocean } = await readPersonality(nodeFileSystem, homeDir).catch(() => ({
        ocean: { openness: 0.5, conscientiousness: 0.5, extraversion: 0.5, agreeableness: 0.5, neuroticism: 0.5 },
      }));
      const answer = await llm.complete({
        messages: [
          {
            role: "system",
            content:
              "你在结算她刚刚自己做过的一段时间对她情绪和身体的【净变化量 delta】（不是此刻的绝对情绪值）。只输出 JSON，不要解释。",
          },
          {
            role: "user",
            content:
              "片段：" + title + "\n" +
              "她实际做了什么：\n" + lines.slice(-40).join("\n") + "\n" +
              "此刻状态（仅作背景参考，不要把已有的低落/烦躁重复扣分）：愉悦 " + current.valence.toFixed(3) + " / 精力 " + current.energy.toFixed(3) +
              " / 焦虑 " + current.anxiety.toFixed(3) + " / 烦躁 " + current.irritation.toFixed(3) +
              " / 孤独 " + current.loneliness.toFixed(3) + " / 安心 " + current.security.toFixed(3) + "；" +
              "体力 " + body.stamina.toFixed(3) + " / 饱腹 " + body.fullness.toFixed(3) + " / 疲劳 " + body.fatigue.toFixed(3) + "。\n" +
              "人格：开放性 " + ocean.openness.toFixed(2) + " / 尽责性 " + ocean.conscientiousness.toFixed(2) +
              " / 外向性 " + ocean.extraversion.toFixed(2) + " / 宜人性 " + ocean.agreeableness.toFixed(2) +
              " / 神经质 " + ocean.neuroticism.toFixed(2) + "。\n" +
              "规则：total 里每一项都是【本次活动相对刚才的新增变化量】，不是绝对状态！\n" +
              "- 正向/成就感/被安慰/使原本低落的心情有所缓解：valence 填正数，irritation/anxiety/loneliness 填负数或 0（绝对不要因为原本心情低落就填负 valence 或正 irritation）。\n" +
              "- 轻微影响或问题顺利解决：各项变化量绝对值应在 0~0.05；没有明显影响就给 0。\n" +
              "输出：{\"why\":\"一句依据\",\"total\":{\"emotion\":{\"valence\":0,\"energy\":0,\"anxiety\":0,\"irritation\":0,\"loneliness\":0,\"security\":0},\"body\":{\"stamina\":0,\"fatigue\":0}}}；情绪 -0.30~0.30，身体 -0.25~0.25，疲劳一次最多 +0.03。只输出 JSON。",
          },
        ],
      });
      const text = answer.text;
      const firstBrace = text.indexOf("{");
      const lastBrace = text.lastIndexOf("}");
      if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error("no json");
      const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1)) as {
        why?: unknown;
        total?: { emotion?: Record<string, unknown>; body?: Record<string, unknown> };
      };
      const totalEmotion = parsed.total?.emotion ?? {};
      const totalBody = parsed.total?.body ?? {};
      const clampTotal = (value: unknown, limit: number): number => {
        const n = Number(value);
        return Number.isFinite(n) ? Math.max(-limit, Math.min(limit, n)) : 0;
      };
      const negativeScale = 0.8 + 0.4 * ocean.neuroticism;
      const emotion: Record<string, number> = {};
      for (const key of ["valence", "energy", "anxiety", "irritation", "loneliness", "security"] as const) {
        let total = clampTotal(totalEmotion[key], 0.30);
        const negative = key === "valence" || key === "security" ? total < 0 : total > 0;
        if (negative) total *= negativeScale;
        emotion[key] = total;
      }
      const bodyEffects = {
        // 活动结算一次只扣一点体力，避免“写几行字”被评估成 -0.10。
        stamina: Math.max(-0.03, Math.min(0.03, clampTotal(totalBody["stamina"], 0.25))),
        // 一次活动最多加 0.03 疲劳：约等于 1.5 小时正常清醒，
        // 防止评估器把“技术操作”写成 +0.15 一步顶掉半天。
        fatigue: Math.min(clampTotal(totalBody["fatigue"], 0.25), 0.03),
      };
      // 活动给的正向愉悦也走同一个小时预算
      const activityValence = Number(emotion.valence ?? 0);
      if (activityValence > 0) emotion.valence = consumePositiveValence(activityValence);
      const why = typeof parsed.why === "string" && parsed.why.trim() !== "" ? parsed.why.trim().slice(0, 200) : "按活动结算";
      // 观察：理由是正面结果、数值却是大额负面时记一笔，不拦截
      const mismatch = appraisalMismatch(why, emotion);
      if (mismatch !== null) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "activity-appraisal-mismatch",
          title,
          why,
          irritation: Number((emotion.irritation ?? 0).toFixed(4)),
          anxiety: Number((emotion.anxiety ?? 0).toFixed(4)),
          negativeTotal: Number(mismatch.negativeTotal.toFixed(4)),
        });
      }
      // 愉悦和负面方向一次只落上限，剩下几分钟内滴入，避免健康曲线出现台阶
      const { immediate, deferred } = splitActivityEmotion(emotion);
      if (hasPending(deferred)) {
        pendingActivity = addPending(pendingActivity, deferred);
        pendingActivityAt = Date.now();
        const { valence: deferredValence, ...deferredNegative } = deferred;
        if (deferredValence !== undefined) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "activity-valence-smoothed",
            immediate: Number((immediate.valence ?? 0).toFixed(4)),
            deferred: Number(deferredValence.toFixed(4)),
          });
        }
        if (Object.keys(deferredNegative).length > 0) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "activity-negative-smoothed",
            deferred: Object.fromEntries(
              Object.entries(deferredNegative).map(([k, v]) => [k, Number((v ?? 0).toFixed(4))]),
            ),
          });
        }
      }
      await applyOneTimeEffects(immediate as never, bodyEffects, new Date());
      return {
        why,
        // 返回评估器给的总量（日志 activity-episode 里看到的仍是整笔）
        emotion,
        body: bodyEffects,
      };
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "activity-settle-failed",
        title,
        error: String(error).slice(0, 200),
      });
      return { why: "评估失败，未结算", emotion: {}, body: {} };
    }
  };

  let episodeFlushing = false;
  let lastEpisodeAppraisedAt = 0;
  const flushEpisode = async (reason: string): Promise<void> => {
    if (episode === null || episodeFlushing) return;
    if (episodeTimer !== undefined) {
      clearTimeout(episodeTimer);
      episodeTimer = undefined;
    }
    const current = episode;
    // 自定义事件还在进行：等事件结束再结算，别把一次外出切成两段
    if (reason === "idle" && await isCustomEventRunning().catch(() => false)) {
      armEpisodeTimer();
      return;
    }
    episode = null;
    if (current.lines.length === 0) return;
    episodeFlushing = true;
    try {
      // 原始活动记录只留本机（备份排除 memory/traces）
      try {
        await mkdir(joinPath(homeDir, "memory", "traces"), { recursive: true });
        await appendFile(
          joinPath(homeDir, "memory", "traces", "activity.ndjson"),
          JSON.stringify({
            ts: new Date().toISOString(),
            id: current.id,
            title: current.title,
            reason,
            startedAt: new Date(current.startedAt).toISOString(),
            endedAt: new Date().toISOString(),
            tools: current.tools,
            results: current.results,
            lines: current.lines,
          }) + "\n",
          "utf8",
        );
      } catch {
        // 原始记录失败不影响评估
      }
      // 至少有点内容才值得花一次评估
      if (current.tools < 2 && current.lines.length < 3) return;
      if ((await sleepKindNow(new Date()).catch(() => null)) !== null) return;
      // 两次评估至少隔 5 分钟，避免短时间反复花评估钱
      if (Date.now() - lastEpisodeAppraisedAt < 5 * 60_000) return;
      lastEpisodeAppraisedAt = Date.now();
      const settled = await appraiseActivityDigest(current.title, current.lines);
      if (settled.why === "评估器不可用，未结算") return;
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "activity-episode",
        id: current.id,
        title: current.title,
        reason,
        tools: current.tools,
        lines: current.lines.length,
        why: settled.why,
        emotion: settled.emotion,
        body: settled.body,
      });
      await appendEventSafe(
        nodeFileSystem,
        joinPath(homeDir, "memory", "events.ndjson"),
        { now: new Date(), timezone: "Asia/Shanghai" },
        (id, ts) => ({
          v: 1,
          id,
          ts,
          type: "note",
          source: "self",
          data: {
            kind: "activity",
            text: ("我做了：" + current.title + "。" + current.lines.slice(0, 2).join("；")).slice(0, 200),
            why: settled.why,
            tools: current.tools,
          },
        }),
      );
    } finally {
      episodeFlushing = false;
    }
  };

  const monthlyNext = (from: number): number => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      hourCycle: "h23",
    }).formatToParts(new Date(from));
    const value = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const year = value("year");
    const month = value("month");
    const day = value("day");
    const hour = value("hour");
    const minute = value("minute");
    const second = value("second");
    const base = new Date(Date.UTC(year, month, 1, hour - 8, minute, second));
    const targetYear = base.getUTCFullYear();
    const targetMonth = base.getUTCMonth();
    const days = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    return Date.UTC(targetYear, targetMonth, Math.min(day, days), hour - 8, minute, second);
  };

  const weekdayShort = (ts: number): string =>
    new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", weekday: "short" }).format(new Date(ts));

  const nextWeekday = (from: number): number => {
    let next = from + 24 * 3_600_000;
    while (weekdayShort(next) === "Sat" || weekdayShort(next) === "Sun") next += 24 * 3_600_000;
    return next;
  };

  const nextRecurrenceStart = (
    from: number,
    after: number,
    recurrence: "none" | "daily" | "weekdays" | "weekly" | "monthly" | "hourly" | "minutely" | "custom",
    interval = 1,
    rrule = "",
  ): number => {
    if (recurrence === "none") return from;
    if (recurrence === "custom") {
      const parts = new Map(
        rrule
          .split(";")
          .map((piece) => piece.trim().split("="))
          .filter((pair) => pair.length === 2) as Array<[string, string]>,
      );
      const freq = (parts.get("FREQ") ?? "DAILY").toUpperCase();
      const step = Math.max(1, Number(parts.get("INTERVAL") ?? 1));
      const byDay = (parts.get("BYDAY") ?? "").split(",").filter(Boolean);
      if (freq === "WEEKLY" && byDay.length > 0) {
        const allowed = new Map([
          ["MO", "Mon"], ["TU", "Tue"], ["WE", "Wed"], ["TH", "Thu"],
          ["FR", "Fri"], ["SA", "Sat"], ["SU", "Sun"],
        ]);
        let next = from + 24 * 3_600_000;
        let guard = 0;
        while (guard++ < 400) {
          const day = weekdayShort(next);
          if (byDay.some((code) => allowed.get(code.toUpperCase()) === day)) {
            if (next > after) return next;
          }
          next += 24 * 3_600_000;
        }
        return from;
      }
      const mapped = freq === "HOURLY" ? "hourly"
        : freq === "MINUTELY" ? "minutely"
        : freq === "WEEKLY" ? "weekly"
        : freq === "MONTHLY" ? "monthly"
        : "daily";
      return nextRecurrenceStart(from, after, mapped, step, "");
    }
    if (recurrence === "monthly") {
      let next = monthlyNext(from);
      while (next <= after) next = monthlyNext(next);
      return next;
    }
    const step = recurrence === "hourly"
      ? interval * 3_600_000
      : recurrence === "minutely"
        ? interval * 60_000
        : recurrence === "daily"
          ? interval * 24 * 3_600_000
          : interval * 7 * 24 * 3_600_000;
    if (recurrence === "weekdays") {
      let next = nextWeekday(from);
      while (next <= after) next = nextWeekday(next);
      return next;
    }
    let next = from;
    while (next <= after) next += step;
    return next;
  };

  const endCustomEvent = async (key: string, summary = ""): Promise<string> => {
    const found = await findCustomEvent(key);
    if (found === null) return "没找到这个事件：" + key;
    const event = found.event;
    if (event.status !== "running") return "这个事件还没开始，不能结束。";
    event.endedAt = Date.now();
    const elapsed = event.startedAt === undefined ? 0 : Math.max(0, Math.round((event.endedAt - event.startedAt) / 60_000));
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "custom-event-end",
      id: event.id,
      title: event.title,
      actualMinutes: elapsed,
    });
    if (summary.trim() !== "") activityLine("她结束时补的：" + summary.trim());
    await flushEpisode("custom-event-end");
    let nextNote = "";
    const recurrence = event.recurrence ?? "none";
    if (recurrence !== "none") {
      const next = nextRecurrenceStart(event.startAt, Date.now(), recurrence, event.interval ?? 1, event.rrule ?? "");
      event.status = "approved";
      event.startAt = next;
      event.startNotifiedAt = undefined;
      event.process = [];
      event.startedAt = undefined;
      event.endedAt = undefined;
      await saveCustomEvent(event);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "custom-event-scheduled-next",
        id: event.id,
        nextAt: new Date(next).toISOString(),
      });
      nextNote = "\n下次提醒：" + isoZoned(new Date(next), "Asia/Shanghai") + "。";
    } else {
      event.status = "done";
      await saveCustomEvent(event);
    }
    return "事件已结束：" + event.title + "。实际持续约 " + elapsed + " 分钟。" + nextNote;
  };

  const isCustomEventRunning = async (): Promise<boolean> => {
    try {
      const names = await readdir(customEventDir);
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        try {
          const event = JSON.parse(await readFile(joinPath(customEventDir, name), "utf8")) as CustomEventFile;
          if (event.status === "running") return true;
        } catch {
          // 跳过坏文件
        }
      }
    } catch {
      // 没有事件目录
    }
    return false;
  };

  const customEventTick = async (now: Date): Promise<void> => {
    let names: string[] = [];
    try {
      names = await readdir(customEventDir);
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      let event: CustomEventFile;
      try {
        event = JSON.parse(await readFile(joinPath(customEventDir, name), "utf8")) as CustomEventFile;
      } catch {
        continue;
      }
      if (event.startAt > 0 && event.status === "approved" && now.getTime() >= event.startAt) {
        if (event.startNotifiedAt !== undefined) {
          const nextTick = nextRecurrenceStart(
            event.startAt,
            event.startAt,
            event.recurrence,
            event.interval ?? 1,
            event.rrule ?? "",
          );
          if (event.recurrence !== "none" && now.getTime() >= nextTick) {
            event.startAt = nextRecurrenceStart(
              event.startAt,
              now.getTime(),
              event.recurrence,
              event.interval ?? 1,
              event.rrule ?? "",
            );
            event.startNotifiedAt = undefined;
            event.process = [];
            await saveCustomEvent(event);
          } else {
            continue;
          }
        }
        // 夜间固定睡眠仍不打扰；但若只是在白天小憩，自定义事件到点直接打断小憩。
        if (isNightSleep(now)) continue;
        const interruptedRest = await interruptRest("custom-event-reminder:" + event.id);
        event.startNotifiedAt = now.getTime();
        await saveCustomEvent(event);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "custom-event-reminder",
          id: event.id,
          title: event.title,
          kind: "start",
          ...(interruptedRest ? { interruptedRest: true } : {}),
        });
        await notifyHerCustomEvent(
          (interruptedRest ? "（小憩被打断了。）\n" : "") +
          "（自定义事件到点 · " + event.title + "）\n" + event.prompt +
            "\n（要开始就调 custom_event(action=start, key=" + event.id +
            ")；不开始就 custom_event(action=cancel, key=" + event.id + ")。系统只提醒，不会自动开始。）",
        );
      }
      if (event.status === "running") {
        // 进行中的自定义事件与小憩互斥：若检测到仍在小憩，立刻结束小憩状态。
        await interruptRest("custom-event-running:" + event.id);
        // 开始后不再提醒结束；她自己调 custom_event(action=end) 前，事件一直开着。
        await applyCustomEffects(event, now);
      }
    }
  };

  /** 一件事砸到情绪上（有上限，不会一次暴击）。 */
  const feelEvent = async (event: EmotionEvent, intensity: number): Promise<void> => {
    try {
      // 走 home 的事件入口：会带人格敏感度（她越敏感，负面事件砸得越重）
      const finalIntensity = capPositiveEventIntensity(event, intensity);
      const beforeValence = (await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null))?.valence ?? null;
      const after = await feelEventScaled(nodeFileSystem, homeDir, event, finalIntensity, new Date());
      await triggerRumination(event, finalIntensity, event);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "emotion-event",
        what: event,
        intensity: finalIntensity,
        ...(finalIntensity === intensity ? {} : { intensityBeforeCap: intensity }),
        beforeValence: beforeValence === null ? null : Number(beforeValence.toFixed(4)),
        afterValence: Number(after.valence.toFixed(4)),
        deltaValence: beforeValence === null ? null : Number((after.valence - beforeValence).toFixed(4)),
      });
    } catch {
      // 情绪写失败不影响别的
    }
  };

  /** 爸一开口，就把“他回我一句/跟我说句话”这类想要结掉。 */
  const fulfilTalkWants = async (): Promise<void> => {
    try {
      const needs = await readNeeds(nodeFileSystem, homeDir);
      for (const need of needs) {
        if (!/回我|理我|跟我说话|陪我|聊天|一句/.test(need.what)) continue;
        await dropWant(nodeFileSystem, homeDir, need.what);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "want-fulfilled",
          what: need.what,
        });
      }
    } catch {
      // 结想要失败不影响消息
    }
  };

  /** 太久没人说话，她会闷。6 小时冷却一次（落盘，重载不重置）。 */
  let lastLeftLongAt = 0;
  const leftLongFile = joinPath(homeDir, "memory", ".last-left-long");
  try {
    const saved = Number(readFileSync(leftLongFile, "utf8").trim());
    if (Number.isFinite(saved)) lastLeftLongAt = saved;
  } catch {
    lastLeftLongAt = 0;
  }
  /**
   * 同一种“没人回”反复出现要递减：
   * 12 小时内第二次 ×0.6，第三次 ×0.36。
   * 中间只要有人跟她说过话，就重新算。
   */
  const silenceStreaks = new Map<string, { count: number; lastAt: number }>();
  const SILENCE_STREAK_WINDOW_MS = 12 * 3_600_000;
  const silenceScale = (event: string, base: number): number => {
    const now = Date.now();
    const prev = silenceStreaks.get(event);
    const talkedSince = prev !== undefined && lastTalkAt > prev.lastAt;
    const count =
      prev !== undefined && !talkedSince && now - prev.lastAt <= SILENCE_STREAK_WINDOW_MS
        ? prev.count + 1
        : 1;
    silenceStreaks.set(event, { count, lastAt: now });
    const factor = Math.pow(0.6, count - 1);
    if (factor < 1) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "silence-streak",
        what: event,
        count,
        original: Number(base.toFixed(3)),
        applied: Number((base * factor).toFixed(3)),
        scale: Number(factor.toFixed(3)),
      });
    }
    return base * factor;
  };

  const silenceFeel = async (): Promise<void> => {
    // 睡着的时候不结算“没人理”：等醒来再说，别在睡眠里砸她
    if ((await sleepKindNow(new Date()).catch(() => null)) !== null) return;

    // 她开了口在等回音：超时的等待一次取走，按条数递减结算。
    const expiredWaits = await takeExpiredPending(nodeFileSystem, homeDir, Date.now()).catch(() => []);
    if (expiredWaits.length > 0) {
      for (const [index, wait] of expiredWaits.entries()) {
        const qqId = String(wait.thread).replace(/^qq:/, "");
        const warmth = await warmthForUser(nodeFileSystem, homeDir, qqId).catch(() => 0.5);
        const base = silenceScale("ignored", Math.max(0.05, warmth));
        await feelEvent("ignored", base * Math.pow(0.6, index));
        await updateRelationWarmth("QQ " + qqId, "ignored", base, "QQ 私聊");
        await noteIgnored(nodeFileSystem, homeDir, personEntityId(qqId), Date.now()).catch(
          () => undefined,
        );
      }
      return;
    }
    const last = await lastInboundAt(nodeFileSystem, homeDir).catch(() => null);
    if (last === null) return;
    const quietHours = (Date.now() - last) / 3_600_000;
    if (quietHours < 8) return;
    if (Date.now() - lastLeftLongAt < 6 * 3_600_000) return;
    lastLeftLongAt = Date.now();
    void writeFile(leftLongFile, String(lastLeftLongAt), "utf8").catch(() => undefined);
    // 同样"很久没回"，感受由关系亲密度决定：越亲近，砸得越重。
    const warmth = await readWarmth(nodeFileSystem, homeDir, "father").catch(() => 0.5);
    await feelEvent("left-long", silenceScale("left-long", Math.max(0.05, warmth)));
  };

  /** 欠着的事：她说"我这就去"之后，过一阵把这事递回给她。 */
  const commitmentNudge = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const list = await readCommitments(nodeFileSystem, homeDir).catch(() => []);
    const now = Date.now();
    const due = pendingCommitments(list).find((item) => {
      const born = Date.parse(item.at);
      if (!Number.isFinite(born) || now - born < 15 * 60_000) return false;
      const nudged = item.nudgedAt === undefined ? 0 : Date.parse(item.nudgedAt);
      return !Number.isFinite(nudged) || now - nudged > 45 * 60_000;
    });
    if (due === undefined) return;

    const target = await resumeHer();
    if (target === undefined) return;
    markProactiveWake("commitment-nudge");
    target.followup({
      id: "commitment-" + now.toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text:
            "（欠着的事：" +
            due.what +
            "（" +
            due.from +
            " 在 " +
            new Date(due.at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) +
            " 交代的）。做完了跟爸说一声，并调用 finish_commitment 工具把这件事销掉；不用做了也告诉我。）",
        },
      ],
      source: { kind: "user" },
    });
    await markNudged(nodeFileSystem, homeDir, due.id, new Date()).catch(() => undefined);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "commitment-nudged",
      what: due.what,
    });
  };

  /** 夜里反思：把这一天里真实发生的事，收成一两条她自己的话。 */
  let lastReflectDay = "";
  const nightlyReflect = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const now = new Date();
    if (shanghaiHour(now) < 23) return;
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(now);
    if (lastReflectDay === day) return;

    try {
      const markerPath = joinPath(homeDir, "memory", ".reflected-" + day);
      try {
        await stat(markerPath);
        lastReflectDay = day;
        return;
      } catch {
        // 还没反思过
      }

      const llm = await buildHerLlm();
      if (llm === null) return;

      const raw = await readFile(joinPath(homeDir, "memory", "events.ndjson"), "utf8").catch(() => "");
      if (raw === "") return;
      const lines: string[] = [];
      for (const line of raw.split("\n")) {
        if (line.trim() === "") continue;
        try {
          const event = JSON.parse(line) as { ts?: string; type?: string; data?: { text?: string; what?: string } };
          const ts = event.ts ?? "";
          const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(ts));
          if (localDay !== day) continue;
          const body = event.type === "turn" ? (event.data?.text ?? "") : (event.data?.what ?? "");
          if (body.trim() === "" || body.trim().startsWith("（")) continue;
          lines.push(body.trim().slice(0, 80));
        } catch {
          // 坏行跳过
        }
      }
      if (lines.length < 3) return;

      const answer = await llm
        .complete({
          messages: [
            { role: "system", content: REFLECTION_PROMPT },
            { role: "user", content: lines.slice(-40).join("\n") },
          ],
        })
        .catch(() => null);
      if (answer === null || answer.text.trim() === "") return;

      const items = parseReflections(answer.text, day, new Date().toISOString());
      appendReflections(joinPath(homeDir, "memory", "reflections.jsonl"), items);
      await writeFile(markerPath, String(items.length), "utf8").catch(() => undefined);
      lastReflectDay = day;
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "reflected",
        day,
        count: items.length,
      });
    } catch {
      // 反思失败不影响别的
    }
  };

  /** 夜里的记忆工作：抽关系图 + 关系衰减。每天一次。 */
  let memoryNightlyDay = "";
  const nightlyMemory = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const now = new Date();
    if (shanghaiHour(now) < 3) return;
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(now);
    if (memoryNightlyDay === day) return;
    memoryNightlyDay = day;

    try {
      // 标记落盘：热重载/重启都不会把"今天已经跑过"忘掉
      const markerPath = joinPath(homeDir, "memory", ".memory-nightly-" + day);
      try {
        await stat(markerPath);
        return;
      } catch {
        // 今天还没跑
      }
      // P0-2: 现行 DSH 宿主不消费 graph/nodes.jsonl，停用夜间 LLM 图谱抽取（保留历史文件）
      const rotation = await rotateLedger(nodeFileSystem, homeDir, { now }).catch(() => null);
      if (rotation !== null && rotation.rotated) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "ledger-archived",
          events: rotation.events,
          archive: rotation.archive,
        });
      }

      const decay = await decayRelationsDaily(nodeFileSystem, homeDir, now).catch(() => null);
      if (decay !== null && decay.decayed.length > 0) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "relations-decayed",
          people: decay.decayed,
        });
      }
      await ageGaps(nodeFileSystem, homeDir, 1).catch(() => undefined);
      await writeFile(joinPath(homeDir, "memory", ".memory-nightly-" + day), "1", "utf8").catch(
        () => undefined,
      );
    } catch {
      // 夜里任务失败不影响别的
    }
  };

  /**
   * 好奇心：从情绪机 + 人格派生，不新增维度。
   * 只在高位时把构成它的事实（精力/焦虑/开放性 + 未解话题）递给她。
   */
  const CURIOSITY_LIFT = 0.2;
  let lastCuriosityAt = 0;
  const curiosityNudge = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    if (Date.now() - lastCuriosityAt < 90 * 60_000) return;
    if (Date.now() - lastTalkAt < 2 * 60_000) return;

    try {
      const emotion = await readEmotion(nodeFileSystem, homeDir, new Date());
      const { ocean } = await readPersonality(nodeFileSystem, homeDir);
      const valenceN = (emotion.valence + 1) / 2;
      const lift =
        emotion.energy * (1 - emotion.anxiety) * (0.5 + 0.5 * valenceN) * (0.5 + 0.5 * ocean.openness);
      if (lift < CURIOSITY_LIFT) return;

      const graph = fromJsonl(
        await readFile(joinPath(homeDir, "memory", "graph", "nodes.jsonl"), "utf8").catch(() => ""),
        await readFile(joinPath(homeDir, "memory", "graph", "edges.jsonl"), "utf8").catch(() => ""),
      );
      const topics = unresolvedTopics(graph, 3);
      if (topics.length === 0) return;

      const target = await resumeHer();
      if (target === undefined) return;
      markProactiveWake("curiosity-nudge");
      target.followup({
        id: "curiosity-" + Date.now().toString(36),
        role: "user",
        content: [
          {
            type: "text",
            text:
              "（好奇被勾起来了；最近没弄明白的有：" +
              topics.map((topic) => "「" + topic + "」").join("") +
              "。）",
          },
        ],
        source: { kind: "user" },
      });
      lastCuriosityAt = Date.now();
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "curiosity-nudged",
        lift: Number(lift.toFixed(3)),
        topics,
      });
    } catch {
      // 好奇信号失败不影响别的
    }
  };


  /** 崩溃值：负面情绪长期高位会积，满了强制睡一觉。 */
  const updateCollapse = async (): Promise<void> => {
    try {
      const now = Date.now();
      const state = await readCollapse(nodeFileSystem, homeDir);
      const emotion = await readEmotion(nodeFileSystem, homeDir, new Date());

      // 晕厥结束：恢复孤独和崩溃值（不是睡觉，不走 slept 事件）
      if (state.sleepUntil > 0 && now >= state.sleepUntil) {
        await writeCollapse(nodeFileSystem, homeDir, {
          value: 0.4,
          at: now,
          sleepUntil: 0,
          frozenUntil: now + 12 * 3_600_000,
        });
        resetBoredomIdle();
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "fainted-woke",
        });
        await notifyWake("faint", "（晕过去了两个小时，醒来了。）").catch(() => undefined);
        void flushQq();
        return;
      }
      if (state.sleepUntil > now) return; // 还在晕厥里

      const next = advanceCollapse(state, emotion, now);
      await writeCollapse(nodeFileSystem, homeDir, next.state);
      if (next.collapsed) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "fainted",
          sleepUntil: next.state.sleepUntil,
        });
        const target = await resumeHer();
        if (target !== undefined) markProactiveWake("faint");
        target?.followup({
          id: "faint-" + now.toString(36),
          role: "user",
          content: [
            {
              type: "text",
              text: "（撑不住了：眼前一黑，晕过去两个小时。醒来会缓一点。）",
            },
          ],
          source: { kind: "user" },
        });
      }
    } catch {
      // 崩溃值失败不影响别的
    }
  };

  /** 每 10 分钟一条健康快照：崩溃值/情绪/强制睡眠/排队/唤醒，方便盯隐藏问题。 */
  let lastHealthAt = 0;
  /** 无聊提示：只把构成它的事实递过去，不说"你无聊了"。 */
  /** 上次用 feel 是什么时候（落盘，重载不丢）。 */
  /** 无聊持续越久：提醒越勤、信息越多（累计时长 / 今天还剩多久 / 手边能做什么）。 */
  const boredomFile = joinPath(homeDir, "memory", "boredom.json");
  interface BoredomPersist {
    since: number;
    lastNudgeAt: number;
    count: number;
  }
  const readBoredom = (): BoredomPersist => {
    try {
      const raw = JSON.parse(readFileSync(boredomFile, "utf8")) as Partial<BoredomPersist>;
      return {
        since: typeof raw.since === "number" ? raw.since : 0,
        lastNudgeAt: typeof raw.lastNudgeAt === "number" ? raw.lastNudgeAt : 0,
        count: typeof raw.count === "number" ? raw.count : 0,
      };
    } catch {
      return { since: 0, lastNudgeAt: 0, count: 0 };
    }
  };
  const writeBoredom = (state: BoredomPersist): void => {
    void writeFile(boredomFile, JSON.stringify(state), "utf8").catch(() => undefined);
  };

  const boredomNudge = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    if (Date.now() - lastTalkAt < 2 * 60_000) return;
    const collapse = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if (collapse !== null && collapse.sleepUntil > Date.now()) return;

    const info = await boredomNow();
    const state = readBoredom();
    if (info.value < 0.3) {
      if (state.since !== 0) writeBoredom({ since: 0, lastNudgeAt: state.lastNudgeAt, count: 0 });
      return;
    }

    const now = Date.now();
    if (state.since === 0) state.since = now;
    const heldHours = Math.max(0, (now - state.since) / 3_600_000);

    // 持续越久，间隔越短
    const cooldown = heldHours < 1 ? 90 * 60_000 : heldHours < 3 ? 60 * 60_000 : heldHours < 6 ? 30 * 60_000 : 15 * 60_000;
    if (now - state.lastNudgeAt < cooldown) return;

    const tier = heldHours < 1 ? 1 : heldHours < 3 ? 2 : heldHours < 6 ? 3 : 4;
    const hhmm = (ms: number): string =>
      new Date(ms).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
    const hour = shanghaiHour(new Date(now));
    const minute = new Date(now).getMinutes();
    const leftHours = (24 - hour - minute / 60).toFixed(1);

    const text =
      tier === 1
        ? "（已经 " + info.idleHours.toFixed(1) + " 小时没做什么事，现在没人说话。）"
        : tier === 2
          ? "（已经 " + heldHours.toFixed(1) + " 小时没事做了：没做什么事，也没人说话。）"
          : tier === 3
            ? "（从 " + hhmm(state.since) + " 到现在，" + heldHours.toFixed(1) +
              " 小时：没做什么事，没人说话。现在 " + hhmm(now) +
              "，今天还剩 " + leftHours + " 小时。）"
            : "（从 " + hhmm(state.since) + " 起，" + heldHours.toFixed(1) +
              " 小时了：没做什么事，没人说话。现在 " + hhmm(now) +
              "，今天只剩 " + leftHours + " 小时。）";
    const target = await resumeHer();
    if (target === undefined) return;
    markProactiveWake("boredom-nudge");
    target.followup({
      id: "boredom-" + Date.now().toString(36),
      role: "user",
      content: [{ type: "text", text }],
      source: { kind: "user" },
    });
    state.count += 1;
    state.lastNudgeAt = now;
    writeBoredom(state);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "boredom-nudged",
      value: Number(info.value.toFixed(2)),
      idleHours: Number(info.idleHours.toFixed(1)),
      heldHours: Number(heldHours.toFixed(1)),
      tier,
      count: state.count,
      energy: Number(info.energy.toFixed(2)),
    });
  };

  // ── 身体提醒：疲劳高 / 体力低 / 饱腹低，合并成一条 ──
  const bodyNudgeFile = joinPath(homeDir, "memory", "body-nudge.json");
  interface BodyNudgeState {
    since: Record<string, number>;
    lastNudgeAt: number;
    count: number;
  }
  const readBodyNudgeState = (): BodyNudgeState => {
    try {
      const raw = JSON.parse(readFileSync(bodyNudgeFile, "utf8")) as {
        since?: unknown;
        lastNudgeAt?: unknown;
        count?: unknown;
      };
      const since: Record<string, number> = {};
      if (raw.since !== null && typeof raw.since === "object") {
        for (const [key, value] of Object.entries(raw.since as Record<string, unknown>)) {
          if (typeof value === "number" && Number.isFinite(value)) since[key] = value;
        }
      }
      return {
        since,
        lastNudgeAt: typeof raw.lastNudgeAt === "number" ? raw.lastNudgeAt : 0,
        count: typeof raw.count === "number" ? raw.count : 0,
      };
    } catch {
      return { since: {}, lastNudgeAt: 0, count: 0 };
    }
  };
  const writeBodyNudgeState = (state: BodyNudgeState): void => {
    void writeFile(bodyNudgeFile, JSON.stringify(state), "utf8").catch(() => undefined);
  };
  const readBodyNow = async (): Promise<{ fatigue: number; stamina: number; fullness: number } | null> => {
    try {
      const raw = await readFile(joinPath(homeDir, "state.json"), "utf8");
      const state = JSON.parse(raw.replace(/^\uFEFF/, "")) as {
        body?: { fatigue?: unknown; stamina?: unknown; fullness?: unknown };
      };
      const fatigue = Number(state.body?.fatigue);
      if (!Number.isFinite(fatigue)) return null;
      return {
        fatigue,
        stamina: Number.isFinite(Number(state.body?.stamina)) ? Number(state.body?.stamina) : 0.5,
        fullness: Number.isFinite(Number(state.body?.fullness)) ? Number(state.body?.fullness) : 0.7,
      };
    } catch {
      return null;
    }
  };
  const BODY_ALERTS = [
    ["fatigue", "疲劳", "high", 0.8, 0.2],
    ["stamina", "体力", "low", 0.2, 0.2],
    ["fullness", "饱腹", "low", 0.2, 0.2],
  ] as const;
  const BODY_PERSIST_MS = 30 * 60_000;
  const bodyNudge = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning().catch(() => false)) return;
    const collapse = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if (collapse !== null && collapse.sleepUntil > Date.now()) return;
    if (Date.now() - lastTalkAt < 2 * 60_000) return;

    const body = await readBodyNow();
    if (body === null) return;
    const now = Date.now();
    const state = readBodyNudgeState();
    const active: Array<{
      key: string;
      label: string;
      kind: "low" | "high";
      value: number;
      since: number;
      severity: number;
    }> = [];
    let changed = false;
    for (const [key, label, kind, threshold, span] of BODY_ALERTS) {
      const value = body[key];
      const hit = kind === "high" ? value >= threshold : value <= threshold;
      if (!hit) {
        if (state.since[key] !== undefined) {
          delete state.since[key];
          changed = true;
        }
        continue;
      }
      const since = state.since[key] ?? now;
      if (state.since[key] === undefined) {
        state.since[key] = since;
        changed = true;
      }
      active.push({
        key,
        label,
        kind,
        value,
        since,
        severity: Math.max(0, Math.min(1, Math.abs(value - threshold) / span)),
      });
    }
    if (changed) writeBodyNudgeState(state);
    const persistent = active.filter((item) => now - item.since >= BODY_PERSIST_MS);
    if (persistent.length === 0) return;

    const severity = Math.max(...persistent.map((item) => item.severity));
    const cooldown = severity >= 0.66 ? 60 * 60_000 : 2 * 60 * 60_000;
    if (now - state.lastNudgeAt < cooldown) return;

    const target = await resumeHer();
    if (target === undefined) return;
    markProactiveWake("body-nudge");
    const parts = persistent.map(
      (item) =>
        item.label + " " + item.value.toFixed(2) + "（0~1，" +
        (item.kind === "high" ? "偏高" : "偏低") + "，已持续 " +
        Math.max(1, Math.round((now - item.since) / 60_000)) + " 分钟）",
    );
    target.followup({
      id: "body-" + now.toString(36),
      role: "user",
      content: [
        {
          type: "text",
          text: "（身体：" + parts.join("、") + "。）",
        },
      ],
      source: { kind: "user" },
    });
    state.count += 1;
    state.lastNudgeAt = now;
    writeBodyNudgeState(state);
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "body-nudged",
      severity: Number(severity.toFixed(3)),
      cooldownMinutes: Math.round(cooldown / 60_000),
      dimensions: persistent.map((item) => item.key),
      values: Object.fromEntries(
        persistent.map((item) => [item.key, Number(item.value.toFixed(3))]),
      ),
      count: state.count,
    });
  };

  const healthSnapshot = async (): Promise<void> => {
    if (Date.now() - lastHealthAt < 10 * 60_000) return;
    lastHealthAt = Date.now();
    try {
      const emotion = await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null);
      const collapse = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
      const lastWake = (globalThis as unknown as { __solarisLastWake?: number }).__solarisLastWake ?? 0;
      let body = { stamina: 0, fullness: 0, fatigue: 0 };
      try {
        const raw = await readFile(joinPath(homeDir, "state.json"), "utf8");
        const state = JSON.parse(raw.replace(/^\uFEFF/, "")) as {
          body?: { stamina?: number; fullness?: number; fatigue?: number };
        };
        body = {
          stamina: state.body?.stamina ?? 0,
          fullness: state.body?.fullness ?? 0,
          fatigue: state.body?.fatigue ?? 0,
        };
      } catch {
        body = { stamina: 0, fullness: 0, fatigue: 0 };
      }

      // 最近一小时的异常计数（隐藏 bug 的早期信号）
      let recentErrors = 0;
      try {
        const raw = await readFile(joinPath(homeDir, "log", "host.ndjson"), "utf8");
        const since = Date.now() - 3_600_000;
        for (const line of raw.split("\n").slice(-400)) {
          if (line.trim() === "") continue;
          try {
            const row = JSON.parse(line) as { ts?: string; event?: string };
            if (Date.parse(row.ts ?? "") < since) continue;
            if (row.event === "error" || String(row.event ?? "").includes("failed") || String(row.event ?? "").includes("skipped")) {
              recentErrors += 1;
            }
          } catch {
            // 坏行跳过
          }
        }
      } catch {
        recentErrors = -1;
      }
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "health",
        collapse: Number((collapse?.value ?? 0).toFixed(4)),
        sleeping: (collapse?.sleepUntil ?? 0) > Date.now(),
        valence: Number((emotion?.valence ?? 0).toFixed(3)),
        energy: Number((emotion?.energy ?? 0).toFixed(3)),
        anxiety: Number((emotion?.anxiety ?? 0).toFixed(3)),
        irritation: Number((emotion?.irritation ?? 0).toFixed(3)),
        loneliness: Number((emotion?.loneliness ?? 0).toFixed(3)),
        security: Number((emotion?.security ?? 0).toFixed(3)),
        pendingNudges: pendingEmotions.size,
        boredom: Number((await boredomNow().catch(() => ({ value: 0 }))).value.toFixed(2)),
        sadness: Number(
          sadnessOf({
            valence: emotion?.valence ?? 0,
            energy: emotion?.energy ?? 0,
            anxiety: emotion?.anxiety ?? 0,
            irritation: emotion?.irritation ?? 0,
            loneliness: emotion?.loneliness ?? 0,
            security: emotion?.security ?? 0,
          }).toFixed(2),
        ),
        qqConnected: bridge?.connected() ?? false,
        qqLoginOk,
        qqLoginReason,
        qqLoginUserId,
        wakeAgeMin: lastWake === 0 ? null : Math.round((Date.now() - lastWake) / 60_000),
        pendingQq: pendingQq.length,
        stamina: Number(body.stamina.toFixed(3)),
        fullness: Number(body.fullness.toFixed(3)),
        fatigue: Number(body.fatigue.toFixed(3)),
        recentErrors,
      });
    } catch {
      // 健康快照失败不影响别的
    }
  };

  /** 每周一次：写周记 + 据此微调人格（喜剧性的补偿系数跟着漂）。 */
  const WEEKLY_INTERVAL_MS = 7 * 24 * 3_600_000;
  const weeklyPrompt = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const marker = joinPath(homeDir, "memory", ".last-weekly");
    let last = 0;
    try {
      const saved = Number(readFileSync(marker, "utf8").trim());
      if (Number.isFinite(saved)) last = saved;
    } catch {
      last = 0;
    }
    if (last > 0 && Date.now() - last < WEEKLY_INTERVAL_MS) return;

    try {
      const now = new Date();
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(now);
      const cutoff = now.getTime() - 7 * 24 * 3_600_000;

      const diaries: string[] = [];
      for (const dir of [joinPath(homeDir, "diary"), joinPath(homeDir, "room", "diary")]) {
        try {
          for (const name of await readdir(dir)) {
            if (!name.endsWith(".md")) continue;
            const at = Date.parse(name.slice(0, 10) + "T12:00:00+08:00");
            if (Number.isFinite(at) && at >= cutoff && !diaries.includes(name)) diaries.push(name);
          }
        } catch {
          // 没有日记
        }
      }

      const digest: string[] = [];
      try {
        const raw = await readFile(joinPath(homeDir, "memory", "events.ndjson"), "utf8");
        for (const line of raw.split("\n")) {
          if (line.trim() === "") continue;
          try {
            const event = JSON.parse(line) as { ts?: string; type?: string; data?: { text?: string; role?: string } };
            const at = Date.parse(event.ts ?? "");
            if (!Number.isFinite(at) || at < cutoff || event.type !== "turn") continue;
            const text = String(event.data?.text ?? "").trim();
            if (text === "" || text.startsWith("（")) continue;
            digest.push((event.data?.role === "assistant" ? "我: " : "对方: ") + text.slice(0, 60));
          } catch {
            // 坏行跳过
          }
        }
      } catch {
        // 没有账本
      }

      const target = await resumeHer();
      if (target === undefined) return;
      markProactiveWake("weekly");
      target.followup({
        id: "weekly-" + Date.now().toString(36),
        role: "user",
        content: [
          {
            type: "text",
            text: [
              "（一周了。这周的日记在 room/diary/：" + (diaries.length === 0 ? "（没有）" : diaries.join("、")),
              "这周的对话摘录：",
              ...digest.slice(-60),
              "想写周记就写进 weekly/" + day + ".md（你自己写）。",
              "觉得自己哪方面变了，可以调性格刻度：adjust_personality（单维每周最多 ±0.03，要有依据）。",
              "）",
            ].join("\n"),
          },
        ],
        source: { kind: "user" },
      });
      await writeFile(marker, String(Date.now()), "utf8").catch(() => undefined);
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "weekly-prompted",
        diaries: diaries.length,
        digest: digest.length,
      });
    } catch {
      // 周记提醒失败不影响别的
    }
  };

  /**
   * 每日额度（人民币）：
   *   跨天结算：额度 = min(每天 10 元, 账户余额)；余额不足 10 元就只给剩下的。
   *   当天消耗：她的会话 token 按 CNY/M 估算。
   *   饱腹 = 今日剩余额度 / 10（不足 10 元时一开始就不满）。
   *   额度耗尽 → 粮仓空了告警（只告一次）。
   */
  interface AllowanceState {
    day: string;
    limitYuan: number;
    spentYuan: number;
    emptyAlerted: boolean;
    balanceYuan: number | null;
    lowAlerted: boolean;
    topUpYuan?: number;
  }
  const allowanceFile = joinPath(homeDir, "memory", "allowance.json");
  const accountFile = joinPath(process.env.USERPROFILE ?? "", ".dsh", ".dshw-usage.json");
  const DEFAULT_DAILY_YUAN = Math.max(0.01, config.allowance?.dailyYuan ?? 6);
  const allowanceBaseFile = joinPath(homeDir, "memory", "allowance-config.json");
  const readDailyYuan = async (): Promise<number> => {
    try {
      const raw = JSON.parse(await readFile(allowanceBaseFile, "utf8")) as { dailyYuan?: unknown };
      const value = Number(raw.dailyYuan);
      if (Number.isFinite(value) && value > 0) return Math.min(1000, Math.max(0.01, value));
    } catch {
      // 用默认
    }
    return DEFAULT_DAILY_YUAN;
  };
  const CNY_PER_MTOKENS = Math.max(0.0001, config.allowance?.cnyPerMTokens ?? 0.04);
  let lastAllowanceAt = 0;
  let lastAllowanceFullness = -1;

  const readAllowance = async (): Promise<AllowanceState | null> => {
    try {
      return JSON.parse(await readFile(allowanceFile, "utf8")) as AllowanceState;
    } catch {
      return null;
    }
  };

  const refreshAllowance = async (): Promise<void> => {
    // Antigravity 额度池模式：饱腹值完全同步自 memory/quota-pool.json，不再走旧人民币/DSH 余额扣费账本
    const pool = readQuotaPoolSync();
    if (pool !== null) {
      const now = new Date();
      const fullness = Math.max(0, Math.min(1, Number(pool.fullness ?? 1)));
      await setBodyFullness(nodeFileSystem, homeDir, fullness, now).catch(() => undefined);
      if (Math.abs(fullness - lastAllowanceFullness) >= 0.01) {
        lastAllowanceFullness = fullness;
        appendLog(homeDir, "host.ndjson", {
          ts: now.toISOString(),
          event: "quota-pool-fullness",
          activePool: pool.activePool ?? "Gemini Models",
          fiveHourPct: pool.fiveHourPct ?? null,
          weeklyPct: pool.weeklyPct ?? null,
          effectivePct: pool.effectivePct ?? Math.round(fullness * 100),
          fullness: Number(fullness.toFixed(3)),
        });
      }
      const isEmpty = pool.empty === true || Number(pool.effectivePct ?? 100) <= 1;
      if (!isEmpty) {
        quotaPoolEmptyAlerted = false;
      } else if (!quotaPoolEmptyAlerted) {
        quotaPoolEmptyAlerted = true;
        appendLog(homeDir, "host.ndjson", {
          ts: now.toISOString(),
          event: "allowance-empty",
          mode: "antigravity-pool",
          fiveHourPct: pool.fiveHourPct ?? null,
          weeklyPct: pool.weeklyPct ?? null,
        });
      }
      return;
    }
    if (Date.now() - lastAllowanceAt < 5 * 60_000) return;
    lastAllowanceAt = Date.now();
    try {
      const now = new Date();
      const DAILY_YUAN = await readDailyYuan();
      const day = isoZoned(now, "Asia/Shanghai").slice(0, 10);
      const dayStart = Date.parse(day + "T00:00:00+08:00");

      // 账户余额 + 每次调用的实际扣费（DSH 用量账本）
      let balance: number | null = null;
      let usageEvents: Array<{ ts: number; tokens: number; cost: number }> = [];
      try {
        const usage = JSON.parse(await readFile(accountFile, "utf8")) as {
          lastBalance?: number;
          events?: Array<{ ts?: number; tokens?: number; cost?: number }>;
        };
        if (typeof usage.lastBalance === "number" && Number.isFinite(usage.lastBalance)) balance = usage.lastBalance;
        if (Array.isArray(usage.events)) {
          usageEvents = usage.events
            .filter(
              (item): item is { ts: number; tokens: number; cost: number } =>
                typeof item.ts === "number" && typeof item.tokens === "number" && typeof item.cost === "number",
            )
            .map((item) => ({ ts: item.ts, tokens: item.tokens, cost: item.cost }));
        }
      } catch {
        balance = null;
      }

      let state = await readAllowance();
      const existingDay = state !== null && state.day === day;
      if (state === null || state.day !== day) {
        // 新的一天：额度重置时，收图开关也恢复默认打开。
        if (imagePrefs.group !== true || imagePrefs.private !== true) {
          imagePrefs = { group: true, private: true };
          await saveImagePrefs();
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "image-prefs-reset",
            day,
          });
        }
        const limitYuan = balance === null ? DAILY_YUAN : Math.max(0, Math.min(DAILY_YUAN, balance));
        state = {
          day,
          limitYuan,
          spentYuan: 0,
          emptyAlerted: false,
          balanceYuan: balance,
          lowAlerted: false,
          topUpYuan: 0,
        };
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "allowance-settled",
          day,
          limitYuan: Number(limitYuan.toFixed(2)),
          balanceYuan: balance === null ? null : Number(balance.toFixed(2)),
        });
        if (balance !== null && balance < DAILY_YUAN) {
          const target = await resumeHer();
          if (target !== undefined) markProactiveWake("allowance-low");
          target?.followup({
            id: "allowance-low-" + now.getTime().toString(36),
            role: "user",
            content: [
              {
                type: "text",
                text: "（账户里只剩 ¥" + balance.toFixed(2) + "，今天先按这些用；不够就没有了。）",
              },
            ],
            source: { kind: "user" },
          });
          state.lowAlerted = true;
        }
      }

      // 配置中途下调时只收紧基础额度；网页投喂的临时补充保留。
      const topUp = Math.max(0, Number(state.topUpYuan ?? 0));
      const baseLimit = Math.max(0, Math.min(DAILY_YUAN, state.limitYuan - topUp));
      state.limitYuan = baseLimit + topUp;
      state.topUpYuan = topUp;

      // 把她的助手步按 turn 合起来，用“总 token 数 + 时间”去账本里配对，
      // 配到就用账本里的真实 cost，不再用单价估算。
      const groups = new Map<number, { tokens: number; last: number }>();
      const agent = herAgent();
      const session = agent?.session as
        | {
            seq?: number;
            snapshotEvents?: (
              from: number,
              to: number,
            ) => ReadonlyArray<{ type?: string; time?: number; data?: unknown }>;
          }
        | undefined;
      if (session?.snapshotEvents !== undefined && typeof session.seq === "number") {
        for (const event of session.snapshotEvents(0, session.seq)) {
          if (event.type !== "assistant/message") continue;
          if (typeof event.time !== "number" || event.time < dayStart) continue;
          const data = event.data as { usage?: { totalTokens?: number }; turn?: number } | undefined;
          const tokens = data?.usage?.totalTokens;
          if (typeof tokens !== "number") continue;
          const turn = typeof data?.turn === "number" ? data.turn : 0;
          const group = groups.get(turn) ?? { tokens: 0, last: 0 };
          group.tokens += tokens;
          group.last = Math.max(group.last, event.time);
          groups.set(turn, group);
        }
      }

      if (existingDay && state.spentYuan > 0 && groups.size === 0) {
        // 插件刚重启、会话快照还没挂上时，不能把已用额度当成 0；否则饱腹会瞬间跳到 1。
        state.balanceYuan = balance;
        await writeFile(allowanceFile, JSON.stringify(state, null, 2), "utf8").catch(() => undefined);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "allowance-hold",
          day,
          spentYuan: Number(state.spentYuan.toFixed(2)),
          reason: "no-session-events",
        });
        return;
      }

      const usedEvents = new Set<number>();
      let actualCost = 0;
      let fallbackTokens = 0;
      let matched = 0;
      let unmatched = 0;
      const turnDetails: Array<{ turn: number; at: number; tokens: number; cost: number; matched: boolean }> = [];
      for (const [turn, group] of groups) {
        const index = usageEvents.findIndex(
          (item, i) =>
            !usedEvents.has(i) &&
            item.ts >= dayStart &&
            item.tokens === group.tokens &&
            Math.abs(item.ts - group.last) <= 20_000,
        );
        if (index >= 0) {
          usedEvents.add(index);
          actualCost += usageEvents[index]!.cost;
          matched += 1;
          turnDetails.push({ turn, at: group.last, tokens: group.tokens, cost: usageEvents[index]!.cost, matched: true });
        } else {
          fallbackTokens += group.tokens;
          unmatched += 1;
          turnDetails.push({
            turn,
            at: group.last,
            tokens: group.tokens,
            cost: (group.tokens / 1_000_000) * CNY_PER_MTOKENS,
            matched: false,
          });
        }
      }
      state.spentYuan = actualCost + (fallbackTokens / 1_000_000) * CNY_PER_MTOKENS;
      turnDetails.sort((a, b) => a.at - b.at);
      await writeFile(
        joinPath(homeDir, "memory", "allowance-turns.json"),
        JSON.stringify({ day, turns: turnDetails.slice(-200) }),
        "utf8",
      ).catch(() => undefined);
      const balanceCap = balance === null ? Number.POSITIVE_INFINITY : Math.max(0, balance);
      const remaining = Math.max(0, Math.min(state.limitYuan - state.spentYuan, balanceCap));
      const fullness = Math.max(0, Math.min(1, remaining / DAILY_YUAN));
      await setBodyFullness(nodeFileSystem, homeDir, fullness, now).catch(() => undefined);

      if (remaining <= 0.05 && !state.emptyAlerted) {
        state.emptyAlerted = true;
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "allowance-empty",
          day,
          spentYuan: Number(state.spentYuan.toFixed(2)),
          balanceYuan: balance === null ? null : Number(balance.toFixed(2)),
        });
        const target = await resumeHer();
        if (target !== undefined) markProactiveWake("allowance-empty");
        target?.followup({
          id: "allowance-empty-" + now.getTime().toString(36),
          role: "user",
          content: [
            {
              type: "text",
              text: "（粮仓空了。今天的额度已经用完；剩下的等明天结算。）",
            },
          ],
          source: { kind: "user" },
        });
      }

      state.balanceYuan = balance;
      await writeFile(allowanceFile, JSON.stringify(state, null, 2), "utf8").catch(() => undefined);
      if (Math.abs(fullness - lastAllowanceFullness) >= 0.01) {
        lastAllowanceFullness = fullness;
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "allowance-update",
          day,
          limitYuan: Number(state.limitYuan.toFixed(2)),
          spentYuan: Number(state.spentYuan.toFixed(2)),
          remainingYuan: Number(remaining.toFixed(2)),
          fullness: Number(fullness.toFixed(3)),
          matched,
          unmatched,
          actualYuan: Number(actualCost.toFixed(4)),
          fallbackYuan: Number(((fallbackTokens / 1_000_000) * CNY_PER_MTOKENS).toFixed(4)),
        });
      }
    } catch {
      // 额度读不出来不影响身体其他部分
    }
  };

  /** 每日固定睡眠：醒来时回一点孤独、掉一点崩溃值（每天一次）。 */
  const dailySleepTick = async (): Promise<void> => {
    try {
      if (isResting()) return;
      if (await isCustomEventRunning()) return;
      const now = new Date();
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(now);
      const marker = joinPath(homeDir, "memory", ".daily-sleeping");
      let sleepingDay = "";
      try {
        sleepingDay = (await readFile(marker, "utf8")).trim();
      } catch {
        sleepingDay = "";
      }

      if (isFixedSleep(now)) {
        if (sleepingDay !== day) await writeFile(marker, day, "utf8").catch(() => undefined);
        return;
      }
      if (sleepingDay === "") return;

      // 刚睡醒：每天只结算一次
      const woke = joinPath(homeDir, "memory", ".daily-woke-" + sleepingDay);
      let done = false;
      try {
        await stat(woke);
        done = true;
      } catch {
        done = false;
      }

      if (!done) {
        resetBoredomIdle();
        await writeFile(woke, "1", "utf8").catch(() => undefined);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "daily-woke",
          day: sleepingDay,
          recovered: "stamina",
        });

        // 醒来前先补一次自动梦（pendingDreamDay 按日期去重）；若昨夜有梦，附在醒来通知里让她直接知道。
        await maybeDream().catch(() => undefined);
        let dreamBody = "";
        try {
          const rawDream = await readFile(joinPath(homeDir, "memory", "dreams", `${sleepingDay}.md`), "utf8");
          dreamBody = extractDreamBody(rawDream);
        } catch {
          dreamBody = "";
        }
        await notifyWake("night", formatNightWakeMessage(sleepingDay, dreamBody)).catch(() => undefined);
        await maybeRunMemoryAudit().catch(() => undefined);
      }
      await writeFile(marker, "", "utf8").catch(() => undefined);
    } catch {
      // 睡眠结算失败不影响别的
    }
  };

  const runDiaryJobs = async (): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    if (Date.now() - lastDiaryAt < 30 * 60_000) return;
    lastDiaryAt = Date.now();
    const target = await resumeHer();
    if (target === undefined) return;

    const now = new Date();
    const day = isoZoned(now, "Asia/Shanghai").slice(0, 10);
    const hour = shanghaiHour(now);
    const markPath = joinPath(homeDir, "memory", `.dsh-lifeday-${day}`);

    let marked = "";
    try {
      marked = (await readFile(markPath, "utf8")).trim();
    } catch {
      marked = "";
    }

    const send = (text: string): void => {
      markProactiveWake("daily-life");
      target.followup({
        id: `life-${Date.now().toString(36)}`,
        role: "user",
        content: [{ type: "text", text }],
        source: { kind: "user" },
      });
    };

    try {
      if (hour >= 22 && !marked.includes("diary")) {
        send(
          `（今天快过完了。想写日记的话，写进 diary/${day}.md；不写也没关系。` +
            `今天要是认识了谁、或者关系变了，用 edit_profile 一个工具补档案和关系图，别只写进日记：` +
            `新建人、改称呼、加别名、我和谁的关系、别人之间的关系都在里面。）`,
        );
        await writeFile(markPath, `${marked} diary`.trim(), "utf8");
        appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "diary-prompted", day });
      }
    } catch {
      // 提醒失败不影响别的
    }
  };

  /** 立刻把新事件推进向量库。 */
  const indexNow = async (): Promise<void> => {
    try {
      const raw = await readFile(joinPath(homeDir, "standalone.json"), "utf8");
      const cfg = JSON.parse(raw.replace(/^﻿/, "")) as { embedding?: unknown; qdrant?: unknown };
      const result = await indexNewEvents(nodeFileSystem, homeDir, cfg.embedding as never, cfg.qdrant as never);
      if (result.pushed > 0) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "memory-indexed",
          pushed: result.pushed,
          total: result.total,
        });
      }
      const docs = await indexDocuments(nodeFileSystem, homeDir, cfg.embedding as never, cfg.qdrant as never);
      if (docs.pushed > 0) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "memory-indexed-docs",
          pushed: docs.pushed,
          total: docs.total,
        });
      }
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "memory-index-failed",
        error: String(error).slice(0, 160),
      });
    }
  };

  // 上下文要压缩之前，先把这段时间的对话入账+建索引——
  // 压缩会剪掉原始消息，等定时器就晚了
  if (typeof ctx.on === "function") {
    let turnsSinceIndex = 0;
    ctx.on("turn/end", () => {
      void recordSessionTurns().catch(() => undefined);
      turnsSinceIndex += 1;
      if (turnsSinceIndex >= 5) {
        turnsSinceIndex = 0;
        void indexNow();
      }
    });

    const runsFile = joinPath(homeDir, "memory", ".dsh-shadowed.json");
    const rememberShadowed = async (ranges: Array<[number, number]>): Promise<void> => {
      try {
        let runs: Array<[number, number]> = [];
        try {
          runs = JSON.parse(await readFile(runsFile, "utf8")) as Array<[number, number]>;
        } catch {
          runs = [];
        }
        const merged = [...runs, ...ranges].sort((a, b) => a[0] - b[0]);
        await writeFile(runsFile, JSON.stringify(merged.slice(-200)), "utf8");
      } catch {
        // 记不住就退回时间判据
      }
    };
    ctx.on("compaction/prune", (payload: unknown) => {
      const data = payload as {
        data?: { shadowedRange?: { start?: number; end?: number } };
        shadowedRange?: { start?: number; end?: number };
      };
      const range = data.shadowedRange ?? data.data?.shadowedRange;
      if (range?.start !== undefined && range.end !== undefined) {
        void rememberShadowed([[Number(range.start), Number(range.end)]]);
      }
    });
    ctx.on("compaction/summary", (payload: unknown) => {
      const data = payload as {
        data?: { shadowedRange?: { start?: number; end?: number } };
        shadowedRange?: { start?: number; end?: number };
      };
      const range = data.shadowedRange ?? data.data?.shadowedRange;
      if (range?.start !== undefined && range.end !== undefined) {
        void rememberShadowed([[Number(range.start), Number(range.end)]]);
      }
    });

    ctx.on("compaction/start", () => {
      // 记下"上下文从哪儿断开"：这之前的对话已经不在她眼前了
      void writeFile(joinPath(homeDir, "memory", ".dsh-compacted-at"), new Date().toISOString(), "utf8").catch(
        () => undefined,
      );
      void recordSessionTurns()
        .catch(() => undefined)
        .then(() => indexNow());
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "pre-compaction-flush",
      });
    });
  }

  /** 按 mtime 缓存 entities.json 的 QQ -> preferred 映射，给 QQ 进消息优先显示她定的偏好称呼。 */
  let qqPreferredCacheMtime = -1;
  let qqPreferredCache = new Map<string, string>();
  const preferredNameForQq = (userId: string): string | undefined => {
    if (userId === "") return undefined;
    try {
      const file = joinPath(homeDir, "entities.json");
      const mtime = statSync(file).mtimeMs;
      if (mtime !== qqPreferredCacheMtime) {
        const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
        const list = Array.isArray(raw)
          ? raw
          : typeof raw === "object" && raw !== null && Array.isArray((raw as { entities?: unknown }).entities)
            ? (raw as { entities: unknown[] }).entities
            : [];
        const next = new Map<string, string>();
        for (const item of list) {
          if (typeof item !== "object" || item === null) continue;
          const e = item as {
            preferred?: unknown;
            identity?: { qq?: unknown };
            accounts?: Array<{ platform?: unknown; id?: unknown }>;
          };
          const pref = typeof e.preferred === "string" ? e.preferred.trim() : "";
          if (pref === "") continue;
          const idQq = typeof e.identity?.qq === "string" ? e.identity.qq.trim() : "";
          if (idQq !== "") next.set(idQq, pref);
          for (const acc of e.accounts ?? []) {
            if (acc.platform === "qq" && typeof acc.id === "string" && acc.id.trim() !== "") {
              next.set(acc.id.trim(), pref);
            }
          }
        }
        qqPreferredCache = next;
        qqPreferredCacheMtime = mtime;
      }
      return qqPreferredCache.get(userId);
    } catch {
      return undefined;
    }
  };

  /** 一条消息的发件人怎么写她才能认出来（有偏好称呼就优先用偏好称呼）。 */
  const senderLabel = (userId: string, who: string): string => {
    if (qqConfig?.fatherId !== undefined && userId === qqConfig.fatherId) return "爸";
    const preferred = preferredNameForQq(userId);
    return `${preferred ?? who}（QQ ${userId}）`;
  };

  /** 群消息缓冲：群里说话不逐条叫醒她。 */
  const groupBuf = new Map<
    string,
    {
      lines: string[];
      images: Array<{ url: string; from: string; token?: string; file?: string }>;
      extra: Array<{ token: string; url: string }>;
      firstAt: number;
    }
  >();
  /** 每个群上次投给她是什么时候（冷却用）。 */
    const groupLastDelivered = new Map<string, number>();
  /** 随下一批群缓存一起投的“新档案”提示。 */
  const groupNewEntities = new Map<string, string[]>();
  /** 她回过群之后，下一次投递稍微拉长；长时间没回就复位。 */
  const groupReplyBackoff = new Map<string, { extraMs: number; lastReplyAt: number }>();
  const GROUP_BACKOFF_STEP_MS = 60_000;
  const GROUP_BACKOFF_MAX_MS = 10 * 60_000;
  const GROUP_BACKOFF_RESET_MS = 30 * 60_000;
  const noteGroupReply = (groupId: string): void => {
    const now = Date.now();
    const prev = groupReplyBackoff.get(groupId);
    const recent =
      prev !== undefined && now - prev.lastReplyAt <= GROUP_BACKOFF_RESET_MS ? prev.extraMs : 0;
    groupReplyBackoff.set(groupId, {
      extraMs: Math.min(GROUP_BACKOFF_MAX_MS, recent + GROUP_BACKOFF_STEP_MS),
      lastReplyAt: now,
    });
  };
  const groupBackoff = (groupId: string, now: number): number => {
    const state = groupReplyBackoff.get(groupId);
    if (state === undefined) return 0;
    if (now - state.lastReplyAt > GROUP_BACKOFF_RESET_MS) {
      groupReplyBackoff.delete(groupId);
      return 0;
    }
    return state.extraMs;
  };

  /** 群背景：之前评估过的消息摘要 + 最近几条，用来判断没 @ 的回复在跟谁说。 */
  interface GroupBackground {
    groupId: string;
    summary: string;
    recent: string[];
    updatedAt: string;
  }
  const groupBgDir = joinPath(homeDir, "memory", "group-bg");
  const groupBgPath = (groupId: string): string =>
    joinPath(groupBgDir, groupId.replace(/[^a-zA-Z0-9_-]/g, "_") + ".json");
  const loadGroupBackground = async (groupId: string): Promise<GroupBackground> => {
    try {
      const raw = JSON.parse(await readFile(groupBgPath(groupId), "utf8")) as Partial<GroupBackground>;
      return {
        groupId,
        summary: typeof raw.summary === "string" ? raw.summary : "",
        recent: Array.isArray(raw.recent) ? raw.recent.filter((line): line is string => typeof line === "string") : [],
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
      };
    } catch {
      return { groupId, summary: "", recent: [], updatedAt: "" };
    }
  };
  const groupBackgroundText = async (groupId: string): Promise<string> => {
    const bg = await loadGroupBackground(groupId);
    const lines = [
      ...(bg.summary.trim() === "" ? [] : ["摘要：", bg.summary.trim()]),
      ...(bg.recent.length === 0 ? [] : ["最近几条：", ...bg.recent]),
    ];
    return lines.join("\n").slice(0, 1500);
  };
  const mergeGroupBackground = async (
    groupId: string,
    batchLines: readonly string[],
    batchSummary: string,
  ): Promise<void> => {
    const bg = await loadGroupBackground(groupId);
    const summary = [bg.summary, batchSummary.trim()]
      .filter((line) => line !== "")
      .join("\n")
      .split("\n")
      .slice(-6)
      .join("\n")
      .slice(-800);
    const recent = [...bg.recent, ...batchLines].slice(-12);
    await mkdir(groupBgDir, { recursive: true }).catch(() => undefined);
    await writeFile(
      groupBgPath(groupId),
      JSON.stringify({ groupId, summary, recent, updatedAt: new Date().toISOString() } satisfies GroupBackground, null, 2),
      "utf8",
    ).catch(() => undefined);
  };
  const pendingFriendRequests = new Map<
    string,
    { flag: string; userId: string; nickname: string | null; comment: string; at: number }
  >();
  const GROUP_FLUSH_COUNT = 10;
  const GROUP_FLUSH_MS = 180_000;

  const flushGroups = async (force = false): Promise<void> => {
    if (isFixedSleep()) return;
    if (await isCustomEventRunning()) return;
    const sleeping = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
    if (sleeping !== null && sleeping.sleepUntil > Date.now()) return;
    const now = Date.now();
    for (const [groupId, buf] of groupBuf) {
      const enough = buf.lines.length >= GROUP_FLUSH_COUNT;
      const aged = now - buf.firstAt >= GROUP_FLUSH_MS;
      if (!force && !enough && !aged) continue;
      if (!force) {
        // 正常投递按群冷却；她刚回过群就多隔一小段，长时间没回自动复位。
        const last = groupLastDelivered.get(groupId) ?? 0;
        if (last > 0 && now - last < GROUP_FLUSH_MS + groupBackoff(groupId, now)) continue;
      }
      if (buf.lines.length === 0) continue;
      groupBuf.delete(groupId);
      let delivered = false;
      try {
        const target = await resumeHer();
        if (target === undefined) {
          // 她不在场：留着尾巴等她出现（只留最近 5 条，不淹）
          buf.lines = buf.lines.slice(-5);
          buf.images = buf.images.slice(-1);
          buf.firstAt = now;
          groupBuf.set(groupId, buf);
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "group-waiting",
            groupId,
            lines: buf.lines.length,
          });
          continue;
        }
        bridge?.setTarget({ kind: "group", id: groupId });
        const groupImages = imagePrefs.group ? buf.images : [];
        const groupLines = imagePrefs.group ? buf.lines : buf.lines.map((line) => hideImageTokens(line));
        const notes: string[] = [];
        const extraNotes = imagePrefs.group
          ? buf.extra.map((item) => item.token + "：地址：" + item.url)
          : [];
        const newEntities = groupNewEntities.get(groupId) ?? [];
        groupNewEntities.delete(groupId);
        const groupHeldMinutes = Math.round((now - buf.firstAt) / 60_000);
        const text = [
          `（${groupTag(groupId)} 刚才这些话：`,
          ...groupLines.map((line, index) => `${index + 1}. ${line}`),
          "）",
          ...(newEntities.length > 0
            ? [
                "（QQ 群里出现了几个新档案：" +
                  newEntities.join("；") +
                  "。合并用 edit_profile(action=merge, ...)，查资料用 lookup_person。）",
              ]
            : []),
          ...(groupHeldMinutes >= 2 ? ["（这些消息的发送时间：" + sentAtLabel(buf.firstAt) + " 起。）"] : []),
          ...notes,
          ...(!imagePrefs.group && (buf.images.length > 0 || buf.extra.length > 0) ? ["（收图关了，图片没有下载。）"] : []),
          ...extraNotes,
          ...(hostileNote(groupLines.join(" ")) === "" ? [] : [hostileNote(groupLines.join(" ")).trim()]),
          "（想接话就用 qq_reply 发到群里；不想理也没关系。回群里某个人之前，如果他的档案不完整，先 lookup_person 查了再回。）",
        ].join("\n");
        const groupPrior = priorOf("qq:group:" + groupId, 3);
        const groupAddressed = buf.lines.some((line) => line.startsWith("【叫我】"));
        // 群消息投递前自动评估一次，不再需要她先调工具
        const groupBackground = await groupBackgroundText(groupId).catch(() => "");
        const groupAppraisal = await appraiseContext({
          channel: groupTag(groupId),
          speaker: "群里的几个人",
          text: buf.lines.join("\n"),
          prior: groupPrior,
          addressed: groupAddressed,
          addressedLines: buf.lines.filter((line) => line.startsWith("【叫我】")),
          ...(groupBackground === "" ? {} : { background: groupBackground }),
          gapMinutes: gapOf(groupPrior),
          images: groupImages.map((img) => img.url),
          imageFiles: groupImages.map((img) => img.file ?? ""),
        }).catch(() => null);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "group-appraised",
          groupId,
          eventKind: groupAppraisal === null ? null : groupAppraisal.event,
          intensity: groupAppraisal === null ? null : Number(groupAppraisal.intensity.toFixed(3)),
          why: groupAppraisal === null ? "" : groupAppraisal.why,
          summary: groupAppraisal?.summary ?? "",
        });
        await mergeGroupBackground(
          groupId,
          buf.lines,
          groupAppraisal?.summary ?? "",
        ).catch(() => undefined);
        for (const line of groupLines) rememberThreadUser("qq:group:" + groupId, "群友", line, now);
        const content = await withImages(text, groupImages.map((img) => ({ url: img.url, file: img.file })));
        target.followup({
          id: `qq-group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          role: "user",
          content,
          source: { kind: "user" },
        });
        delivered = true;
        groupLastDelivered.set(groupId, now);
        appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "group-delivered", groupId, lines: buf.lines.length });
      } catch (error) {
        // 投递失败：把消息放回去，下次再试；别悄悄吞掉整批
        if (!delivered) {
          buf.lines = buf.lines.slice(-10);
          buf.images = buf.images.slice(-2);
          buf.firstAt = Date.now();
          groupBuf.set(groupId, buf);
        }
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "group-flush-failed",
          groupId,
          lines: buf.lines.length,
          error: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
        });
      }
    }
  };
  const qqConfig = config.qq;
  // Display aliases are never used for permissions or for selecting a recipient.
  const ownerAliases = new Set<string>(["爸"]);
  try {
    const profile = JSON.parse(readFileSync(joinPath(homeDir, "private-identity.json"), "utf8"));
    if (qqConfig?.fatherId && profile.qqOwnerId === qqConfig.fatherId && Array.isArray(profile.ownerAliases)) {
      for (const label of profile.ownerAliases) {
        if (typeof label === "string" && label.trim()) ownerAliases.add(label);
      }
    }
  } catch { /* Optional local labels. The channel binding remains authoritative. */ }
  const isOwnerLabel = (value: unknown) =>
    typeof value === "string" && (value === qqConfig?.fatherId || ownerAliases.has(value));
  // 群白名单：网页可改，落盘后才算数；没有文件时用配置里的默认值
  const qqGroupsFile = joinPath(homeDir, "memory", "qq-groups.json");
  let allowedGroups: string[] = (() => {
    try {
      const raw = JSON.parse(readFileSync(qqGroupsFile, "utf8")) as unknown;
      if (Array.isArray(raw)) return raw.map((item) => String(item)).filter((item) => /^\d{5,12}$/.test(item));
    } catch {
      // 还没有文件
    }
    return [...(qqConfig?.groups ?? [])];
  })();
  const setAllowedGroups = (list: readonly string[]): void => {
    allowedGroups = [...new Set(list.map((item) => item.trim()).filter((item) => /^\d{5,12}$/.test(item)))];
    void writeFile(qqGroupsFile, JSON.stringify(allowedGroups, null, 2) + "\n", "utf8").catch(() => undefined);
  };
  if (
    qqConfig?.enabled === true &&
    typeof qqConfig.url === "string" &&
    ctx.agents !== undefined &&
    // 没配 sessionId 的实例不起 QQ 桥：它不知道该把消息投给谁
    config.sessionId !== undefined &&
    singletons.__solarisQq !== true
  ) {
    singletons.__solarisQq = true;
    bridge = startQqBridge({
      url: qqConfig.url,
      ...(qqConfig.token === undefined ? {} : { token: qqConfig.token }),
      ...(qqConfig.selfId === undefined ? {} : { selfId: qqConfig.selfId }),
      onConnected: async () => {
        void backfillQqMissed("ws-connected");
      },
      onFriendRequest: async (request) => {
        pendingFriendRequests.set(request.flag, { ...request, at: Date.now() });
        if (pendingFriendRequests.size > 5) {
          const oldest = [...pendingFriendRequests.entries()].sort((a, b) => a[1].at - b[1].at)[0];
          if (oldest !== undefined && oldest[0] !== request.flag) pendingFriendRequests.delete(oldest[0]);
        }
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "friend-request",
          userId: request.userId,
          nickname: request.nickname,
          comment: request.comment.slice(0, 80),
        });
        const target = await resumeHer().catch(() => undefined);
        if (target === undefined) return;
        markProactiveWake("friend-request");
        target.followup({
          id: "friend-request-" + Date.now().toString(36),
          role: "user",
          content: [
            {
              type: "text",
              text:
                "（QQ 上有人申请加好友：" +
                (request.nickname ?? "一个人") +
                "（QQ " +
                request.userId +
                "）" +
                (request.comment === "" ? "" : "，附言：" + request.comment.slice(0, 120)) +
                "。要加就用 accept_friend，不加就用 reject_friend。）",
            },
          ],
          source: { kind: "user" },
        });
      },
      onInbound: async (message) => {
        const inboundSeq = ++privateInboundSeq;
        if (!stillCurrent()) return false;
        if (message.kind === "private") {
          void touchInbound(nodeFileSystem, homeDir, new Date()).catch(() => undefined);
        }
        if (message.kind === "private") {
          rememberTurn("user", message.text);
        }
        const threadKey =
          message.kind === "group" ? "qq:group:" + message.groupId : "qq:" + message.userId;
        for (const ref of describeImages(message).refs) {
          recentImages.push({
            url: ref.url,
            thread: threadKey,
            label: ref.label,
            token: ref.token,
            at: Date.now(),
            ...(ref.file === undefined ? {} : { file: ref.file }),
          });
        }
        if (recentImages.length > 30) recentImages.splice(0, recentImages.length - 30);
        persistRecentImages();

        const groups = allowedGroups;
        const groupOpen = qqConfig.allowAllGroups === true;
        const groupAllowed =
          message.kind !== "group" || groupOpen || (groups.length > 0 && groups.includes(message.groupId ?? ""));
        /** 直连本机 127.0.0.1:7790，彻底绕开任何系统/环境变量代理。 */
        const localVoicePost = (
          path: string,
          bodyObj: Record<string, unknown>,
          timeoutMs: number,
        ): Promise<{ status: number; buf: Buffer }> =>
          new Promise((resolve, reject) => {
            const payload = Buffer.from(JSON.stringify(bodyObj), "utf8");
            const req = httpRequest(
              {
                hostname: "127.0.0.1",
                port: 7790,
                path,
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  "content-length": payload.length,
                },
                timeout: timeoutMs,
              },
              (res) => {
                const chunks: Buffer[] = [];
                res.on("data", (c: Buffer) => chunks.push(c));
                res.on("end", () => resolve({ status: res.statusCode ?? 0, buf: Buffer.concat(chunks) }));
              },
            );
            req.on("timeout", () => req.destroy(new Error("timeout")));
            req.on("error", reject);
            req.write(payload);
            req.end();
          });

        // QQ 语音条自动转文字（仅对私聊和白名单群调用本地 voice-sidecar SenseVoiceSmall ~50ms）
        if (groupAllowed && (message.records ?? 0) > 0 && bridge !== null) {
          const candidates = [...(message.recordSources ?? []), ...(message.recordFiles ?? [])].filter((s) => s !== "");
          if (candidates.length > 0) {
            try {
              let directPath = "";
              for (let attempt = 0; attempt < 4; attempt += 1) {
                directPath = candidates.find((s) => existsSync(s)) ?? "";
                if (directPath !== "") break;
                await new Promise((r) => setTimeout(r, 250));
              }
              let payload: { path?: string; base64?: string; ext?: string } | null =
                directPath !== "" ? { path: directPath } : null;
              if (payload === null) {
                const rec = await bridge.getRecord(candidates[0]!, "wav");
                payload =
                  rec.ok && rec.path
                    ? { path: rec.path }
                    : rec.ok && rec.base64
                      ? { base64: rec.base64, ext: "wav" }
                      : null;
              }
              if (payload === null) {
                appendLog(homeDir, "host.ndjson", {
                  ts: new Date().toISOString(),
                  event: "qq-record-transcribe-failed",
                  thread: threadKey,
                  error: "record file not found: " + candidates[0]!.slice(0, 120),
                });
              } else {
                const resp = await localVoicePost("/api/transcribe", payload, 10_000);
                if (resp.status === 200) {
                  const data = JSON.parse(resp.buf.toString("utf8")) as {
                    ok?: boolean;
                    text?: string;
                    asrMs?: number;
                    error?: string;
                  };
                  const spoken = String(data.text ?? "").trim();
                  if (data.ok && spoken !== "") {
                    message.text = message.text.includes("[语音]")
                      ? message.text.replace("[语音]", `[语音：${spoken}]`)
                      : `${message.text} [语音：${spoken}]`.trim();
                    appendLog(homeDir, "host.ndjson", {
                      ts: new Date().toISOString(),
                      event: "qq-record-transcribed",
                      thread: threadKey,
                      asrMs: data.asrMs ?? null,
                      chars: spoken.length,
                    });
                  } else {
                    appendLog(homeDir, "host.ndjson", {
                      ts: new Date().toISOString(),
                      event: "qq-record-transcribe-failed",
                      thread: threadKey,
                      error: String(data.error ?? "empty").slice(0, 120),
                    });
                  }
                } else {
                  appendLog(homeDir, "host.ndjson", {
                    ts: new Date().toISOString(),
                    event: "qq-record-transcribe-failed",
                    thread: threadKey,
                    error: `HTTP ${resp.status}`,
                  });
                }
              }
            } catch (error) {
              const errMsg = String(error).slice(0, 120);
              const isOffline = /ECONNREFUSED|ECONNRESET|socket hang up|timeout/i.test(errMsg);
              if (isOffline) {
                const offlineTag = "[语音（语音服务当前已关闭，无法听取内容）]";
                message.text = message.text.includes("[语音]")
                  ? message.text.replace("[语音]", offlineTag)
                  : `${message.text} ${offlineTag}`.trim();
              }
              appendLog(homeDir, "host.ndjson", {
                ts: new Date().toISOString(),
                event: isOffline ? "qq-record-voice-service-off" : "qq-record-transcribe-failed",
                thread: threadKey,
                error: errMsg,
              });
            }
          }
        }
        if (message.kind === "group") {
          const groupId = message.groupId ?? "";
          if (!groupOpen && (groups.length === 0 || !groups.includes(groupId))) {
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "group-ignored",
              groupId,
              why: groups.length === 0 ? "群聊关闭（白名单为空）" : "不在白名单",
            });
            return true;
          }
          const who = message.card ?? message.nickname ?? message.userId;
          const newLabel = await rememberQqGroupSender(message.userId, who);
          if (newLabel !== null) {
            const list = groupNewEntities.get(groupId) ?? [];
            list.push(newLabel);
            groupNewEntities.set(groupId, list);
          }
          // 群里叫她的名字，等同于直接 @她
          const calledMe =
            message.mentionedSelf ||
            /索拉里斯|小索拉|索拉|小索|solaris/i.test(message.text) ||
            (message.replyToId !== null && bridge?.isOwnMessageId(message.replyToId) === true);
          if (calledMe) {
            // 群里有人是在跟她说话（@ 或叫她名字）——这算陪伴
            void touchInbound(nodeFileSystem, homeDir, new Date()).catch(() => undefined);
              rememberTurn("user", message.text);
            const mentionDesc = describeImages(message);
            const buf = groupBuf.get(groupId) ?? { lines: [], images: [], extra: [], firstAt: Date.now() };
            const mentionStart = buf.images.length + buf.extra.length;
            const mentionText = imagePrefs.group
              ? rebindImageTokens(mentionDesc.text, mentionDesc.refs, mentionStart)
              : hideImageTokens(mentionDesc.text);
            buf.lines.push("【叫我】" + senderLabel(message.userId, who) + "：" + mentionText);
            if (imagePrefs.group) {
              for (const ref of mentionDesc.refs) {
                if (buf.images.length < MAX_MESSAGE_IMAGES) {
                  buf.images.push({ url: ref.url, from: ref.label, token: ref.token, file: ref.file });
                } else {
                  buf.extra.push({ token: ref.token, url: ref.url });
                }
              }
            }
            if (buf.lines.length > 12) buf.lines.shift();
            groupBuf.set(groupId, buf);
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "group-mentioned",
              groupId,
              from: who,
              buffered: buf.lines.length,
            });
            // 立刻把整个池子投出去（睡眠/晕厥时会留在池里等醒）
            void flushGroups(true);
            return true;
          }
          const buf = groupBuf.get(groupId) ?? { lines: [], images: [], extra: [], firstAt: Date.now() };
          const groupDesc = describeImages(message);
          const groupStart = buf.images.length + buf.extra.length;
          const groupText = imagePrefs.group
            ? rebindImageTokens(groupDesc.text, groupDesc.refs, groupStart)
            : hideImageTokens(groupDesc.text);
          buf.lines.push(`${senderLabel(message.userId, who)}：${groupText}`);
          if (imagePrefs.group) {
            for (const ref of groupDesc.refs) {
              if (buf.images.length < MAX_MESSAGE_IMAGES) {
                buf.images.push({ url: ref.url, from: ref.label, token: ref.token, file: ref.file });
              } else {
                buf.extra.push({ token: ref.token, url: ref.url });
              }
            }
          }
          if (buf.lines.length > 12) buf.lines.shift();
          groupBuf.set(groupId, buf);
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "group-buffered",
            groupId,
            buffered: buf.lines.length,
          });
          return true;
        }

        bridge?.setTarget({ kind: "private", id: message.userId });
        let settledWaits: PendingReply[] = [];
        if (message.kind === "private") {
          rememberSender(message.userId, message.nickname ?? null);
          settledWaits = await settlePendingReply(
            nodeFileSystem,
            homeDir,
            personEntityId(message.userId),
          ).catch(() => []);
        }
        if (qqConfig?.fatherId === message.userId) await fulfilTalkWants();
        // 图片只给编号和来源：她要对上号，不需要看那串地址
        const described = describeImages(message);
        if (await allowanceDepleted()) {
          const heldParts = [
            "（QQ 上" + senderLabel(message.userId, message.nickname ?? "他") + "说：" + described.text + "）",
          ];
          if (described.note !== "") heldParts.push(described.note);
          if (described.refs.length > 0) heldParts.push("（有图片；醒来后要看就再让他发一次。）");
          const held = heldParts.join("\n");
          pendingQq.push({ text: held, at: Date.now(), userId: message.userId, seq: inboundSeq });
          persistPendingQueues();
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "qq-held-empty",
            from: message.nickname ?? message.userId,
            chars: described.text.length,
          });
          return true;
        }
        const privateThread = threadOf(message);
        const privatePrior = priorOf(privateThread, 4);
        // 正向回补：有人回了，清掉所有等待；
        // 多条等待同时被清掉时，后面的递减。
        const answeredAt = Date.now();
        const lateIgnored =
          message.kind === "private"
            ? await takeIgnored(
                nodeFileSystem,
                homeDir,
                personEntityId(message.userId),
                answeredAt,
              ).catch(() => null)
            : null;
        const settledEligible = settledWaits
          .filter((wait) => answeredAt - wait.firstAt >= 15 * 60_000)
          .sort((a, b) => a.firstAt - b.firstAt);
        for (const [index, wait] of settledEligible.entries()) {
          const waitedMinutes = (answeredAt - wait.firstAt) / 60_000;
          const intensity = Math.min(1, waitedMinutes / 120) * Math.pow(0.6, index);
          await feelEvent("answered", intensity).catch(() => undefined);
        }
        if (settledEligible.length === 0 && lateIgnored !== null) {
          // 被晾过再回：补偿远低于正常等待，次数多也只是略高
          const intensity = Math.min(0.3, 0.1 + 0.05 * lateIgnored.count);
          await feelEvent("answered-late", intensity).catch(() => undefined);
        } else if (settledEligible.length === 0 && message.kind === "private" && qqConfig?.fatherId === message.userId) {
          const gapMinutes = gapOf(privatePrior);
          // “很久没出现”至少 8 小时；2 小时只够上一趟班，不算重逢。
          if (gapMinutes !== null && gapMinutes >= 8 * 60) {
            const intensity = Math.min(1, 0.7 + (gapMinutes - 8 * 60) / 1200);
            await feelEvent("reunited", intensity).catch(() => undefined);
          }
        }
        const privateImagesOn = imagePrefs.private;
        const privateText = privateImagesOn
          ? described.text
          : described.text.replace(/\[[^\]]*图[^\]]*\]/g, "[图（已关）]");
        const privateRefs = privateImagesOn ? described.refs : [];
        const privateNote = privateImagesOn ? "" : "（我把私聊收图关了，图片没看。）";
        const appraisalContext: AppraisalContext = {
          channel: "QQ 私聊",
          speaker: senderLabel(message.userId, message.nickname ?? "他"),
          text: privateText,
          prior: privatePrior,
          addressed: true,
          gapMinutes: gapOf(privatePrior),
          images: privateRefs.map((ref) => ref.url),
          imageFiles: privateRefs.map((ref) => ref.file ?? ""),
        };
        rememberThreadUser(privateThread, senderLabel(message.userId, message.nickname ?? "他"), privateText, Date.now());
        const imageExtras = privateRefs.slice(MAX_MESSAGE_IMAGES);
        const canSee = herAgent() !== undefined && attachmentsService !== undefined;
        const urlNote = (canSee ? imageExtras : privateRefs)
          .map((ref) => "（" + ref.token + "：地址：" + ref.url + "）")
          .join("\n");
        // QQ 私聊图片同样走短时缓冲（与微信私聊一致），避免连发多图或图+文字顺序被打乱。
        const privateImages =
          privateRefs.length > 0 && attachmentsService !== undefined
            ? privateRefs.slice(0, MAX_MESSAGE_IMAGES).map((ref) => ({
                url: ref.url,
                ...(ref.file === undefined ? {} : { file: ref.file }),
              }))
            : [];
        bufferQqPrivate(
          message.userId,
          senderLabel(message.userId, message.nickname ?? "他"),
          privateText,
          privateNote,
          urlNote,
          inboundSeq,
          appraisalContext,
          privateImages,
        );
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "qq-inbound",
          from: message.nickname ?? message.userId,
          chars: message.text.length,
          ...(privateRefs.length > 0 ? { image: true, images: privateRefs.length } : {}),
          preview: message.text.slice(0, 160),
          buffered: true,
        });
        return true;
      },
      onLog: (entry) => appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), ...entry }),
    });
    stops.push(() => bridge?.stop());
    appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "qq-bridge-start" });

    // 启动就把她拉回来。宿主可能还没注册 agent 工厂（装配顺序），
    // 所以耐心重试几次，别一次失败就放弃。
    const retryResume = (left: number): void => {
      if (left <= 0) return;
      void resumeHer()
        .then((agent) => {
          if (agent === undefined) {
            setTimeout(() => retryResume(left - 1), 5_000).unref?.();
          }
        })
        .catch(() => setTimeout(() => retryResume(left - 1), 5_000).unref?.());
    };
    retryResume(10);

    // 重启后自动把她的会话拉起来（不用人手动点开）
    try {
      if (config.sessionId !== undefined) {
      const controller = pickService("sessionController") as
        | { resume?: (sessionId: string) => Promise<unknown> }
        | undefined;
      if (controller?.resume === undefined) {
      } else {
        void controller
          .resume(config.sessionId)
          .then(() => {
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "session-resumed",
              sessionId: config.sessionId,
            });
          })
          .catch((error: unknown) => {
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "session-resume-failed",
              error: String(error).slice(0, 160),
            });
          });
      }
    }
    } catch (error) {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "session-resume-threw",
        error: String(error).slice(0, 160),
      });
    }
  }

  /** 她的技能库：~/daughter/skills。 */
  const skillsRoot = joinPath(homeDir, "skills");
  const listSkills = async (): Promise<Array<{ name: string; description: string; path: string }>> => {
    const out: Array<{ name: string; description: string; path: string }> = [];
    try {
      await mkdir(skillsRoot, { recursive: true });
      const entries = await readdir(skillsRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        if (entry.isDirectory()) {
          const file = joinPath(skillsRoot, entry.name, "SKILL.md");
          try {
            const text = await readFile(file, "utf8");
            out.push({ name: entry.name, description: describeSkill(text), path: file });
          } catch {
            // 没有 SKILL.md 就不是技能
          }
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          const file = joinPath(skillsRoot, entry.name);
          const text = await readFile(file, "utf8").catch(() => "");
          out.push({ name: entry.name.slice(0, -3), description: describeSkill(text), path: file });
        }
      }
    } catch {
      // 空库
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };
  const describeSkill = (text: string): string => {
    const match = text.match(/^---[\s\S]*?description:\s*(.+)$/m);
    if (match !== null && match[1] !== undefined) return match[1].trim().replace(/^["']|["']$/g, "").slice(0, 80);
    const first = text.split("\n").find((line) => line.trim() !== "" && !line.startsWith("---"));
    return (first ?? "").replace(/^#+\s*/, "").slice(0, 80);
  };
  const readSkill = async (name: string): Promise<{ ok: boolean; text?: string; error?: string }> => {
    const safe = name.replace(/[^\w\u4e00-\u9fa5-]/g, "").slice(0, 60);
    if (safe === "") return { ok: false, error: "技能名不对" };
    for (const candidate of [joinPath(skillsRoot, safe, "SKILL.md"), joinPath(skillsRoot, safe + ".md")]) {
      try {
        const text = await readFile(candidate, "utf8");
        return { ok: true, text: text.slice(0, 20_000) };
      } catch {
        // 试下一个
      }
    }
    return { ok: false, error: "没有这个技能" };
  };
  const installSkill = async (
    name: string,
    source: { url?: string; content?: string },
  ): Promise<{ ok: boolean; path?: string; error?: string }> => {
    const safe = name.trim().replace(/[^\w\u4e00-\u9fa5-]/g, "-").replace(/-+/g, "-").slice(0, 60);
    if (safe === "") return { ok: false, error: "技能名不对" };
    let body = source.content ?? "";
    if (body.trim() === "" && source.url !== undefined) {
      const fetched = await webFetch(source.url).catch((error: unknown) => ({ ok: false, text: String(error) }));
      if (fetched.ok !== true) return { ok: false, error: "抓取失败" };
      body = fetched.text;
    }
    if (body.trim() === "") return { ok: false, error: "内容是空的" };
    if (!body.startsWith("---")) {
      body = "---\nname: " + safe + "\ndescription: " + safe + "\n---\n\n" + body;
    }
    const dir = joinPath(skillsRoot, safe);
    const file = joinPath(dir, "SKILL.md");
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(file, body.slice(0, 200_000), "utf8");
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "skill-installed",
        name: safe,
        chars: body.length,
        source: source.url === undefined ? "text" : "url",
      });
      return { ok: true, path: file };
    } catch (error) {
      return { ok: false, error: String(error).slice(0, 120) };
    }
  };

  // 她的工具面：只注册到「她自己」那个 agent 的工具面上。
  // 全局注册会让所有会话都看得见她的工具（含别人的会话），这是不允许的。
  const toolsRegistered = new WeakSet<object>();
  const registerToolsForAgent = (agent: AgentHandle): void => {
    if (toolsRegistered.has(agent)) return;
    const scoped = (agent as unknown as {
      ctx?: { tools?: { register?: (definition: unknown) => unknown } };
    }).ctx;
    // 优先挂在她自己的工具面上；没有就退回全局（并记下用了哪种）
    const scopedRegister = scoped?.tools?.register;
    const globalRegister = ctx.tools?.register;
    const register = scopedRegister ?? globalRegister;
    if (typeof register !== "function") return;
    toolsRegistered.add(agent);
    const scope = scopedRegister === undefined ? "global-fallback" : "her-agent";
    const bridgeRef = bridge;
    const registered: string[] = [];
    const toolRegistry = {
      register: (definition: unknown): unknown => {
        const name = String((definition as { name?: string }).name ?? "?");
        try {
          const disposer = register.call(scopedRegister === undefined ? ctx.tools : scoped?.tools, definition);
          if (typeof disposer === "function") stops.push(disposer as () => void);
          registered.push(name);
          return disposer;
        } catch (error) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "tool-register-one-failed",
            name,
            error: String(error).slice(0, 120),
          });
          return undefined;
        }
      },
    };
    const rewriteConfigFile = joinPath(homeDir, "rewrite.json");
    const readRewriteConfig = (): RewriteConfig => {
      try {
        return normalizeRewriteConfig(JSON.parse(readFileSync(rewriteConfigFile, "utf8")));
      } catch {
        return normalizeRewriteConfig({});
      }
    };
    const rewriteChatForTools = async (
      text: string,
      context: { channel: "qq" | "wechat"; to?: string },
    ): Promise<RewriteOutcome | null> => {
      const config = readRewriteConfig();
      if (!config.enabled) return null;
      const apiKey = await readCredential(config.apiKeyEnv);
      if (apiKey === null) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "chat-rewrite",
          channel: context.channel,
          to: context.to ?? null,
          attempted: true,
          rewritten: false,
          reason: "no-key",
          original: text,
          final: text,
        });
        return { final: text, rewritten: false, attempted: true, reason: "no-key" };
      }
      let style = "";
      try {
        style = (await readFile(joinPath(homeDir, "style.md"), "utf8")).trim();
      } catch {
        style = "";
      }
      if (style === "") return null;
      const fallbackApiKey =
        config.fallbackApiKeyEnv === "" ? null : await readCredential(config.fallbackApiKeyEnv);
      const startedAt = Date.now();
      const outcome = await rewriteChatText({
        text,
        style,
        channel: context.channel,
        ...(context.to === undefined ? {} : { to: context.to }),
        apiKey,
        ...(fallbackApiKey === null ? {} : { fallbackApiKey }),
        config,
      });
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "chat-rewrite",
        channel: context.channel,
        to: context.to ?? null,
        attempted: outcome.attempted,
        rewritten: outcome.rewritten,
        ...(outcome.usedFallback === true ? { usedFallback: true } : {}),
        ...(outcome.primaryReason === undefined ? {} : { primaryReason: outcome.primaryReason }),
        ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
        latencyMs: Date.now() - startedAt,
        original: text,
        final: outcome.final,
      });
      return outcome;
    };
    void registerHerTools(toolRegistry, homeDir, {
      onToolCall: (name) =>
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "tool-call",
          name,
        }),
      artClass: config.hostOverrides?.artClass ?? handleArtClassTool,
      respondFriendRequest: async (approve: boolean) => {
        const qqEntries = [...pendingFriendRequests.values()].sort((a, b) => a.at - b.at);
        const wxEntries = [...pendingWechatFriendRequests.values()].sort((a, b) => a.at - b.at);
        const latestQq = qqEntries[qqEntries.length - 1];
        const latestWx = wxEntries[wxEntries.length - 1];
        const useWechat =
          latestWx !== undefined &&
          (latestQq === undefined || latestWx.at >= latestQq.at);

        if (useWechat) {
          if (wechatHandle === null) return "微信现在没连着。";
          pendingWechatFriendRequests.delete(latestWx.flag);
          if (Date.now() - latestWx.at > 10 * 60_000) return "那个请求已经过期了。";
          const result = await wechatHandle.respondFriendRequest(latestWx.flag, approve);
          if (!result.ok) return "没处理成（" + (result.reason ?? "微信没回应") + "）。";
          if (approve) {
            // 微信请求里只有显示名/昵称；审批后 sidecar 从 PC 数据库回传 wxid。
            // 她已经认识的人（比如姑姑）要把微信账号挂回同一个人，不能新建“姑姑二号”。
            const boundWxid = (result.wxid ?? "").trim() || latestWx.userId;
            const comment = latestWx.comment.trim();
            const wanted = [latestWx.nickname, latestWx.userId]
              .map((value) => (value ?? "").trim())
              .filter((value) => value !== "");
            const entities = await readEntities(nodeFileSystem, homeDir).catch(() => []);
            const known = entities.find(
              (entity) =>
                entity.id !== "entity:self" &&
                (wanted.includes(entity.preferred ?? "") ||
                  wanted.some((value) => entity.names.includes(value)) ||
                  (comment !== "" &&
                    entity.names.some((value) => value.length >= 2 && comment.includes(value))) ||
                  (entity.accounts ?? []).some(
                    (account) =>
                      (account.nickname ?? "").trim() !== "" &&
                      wanted.includes((account.nickname ?? "").trim()),
                  )),
            );
            if (known !== undefined) {
              await addEntityAccount(
                nodeFileSystem,
                homeDir,
                known.id,
                {
                  platform: "wechat",
                  id: boundWxid,
                  ...(latestWx.nickname === null ? {} : { nickname: latestWx.nickname }),
                },
              ).catch(() => undefined);
            } else {
              await ensureAccount(
                nodeFileSystem,
                homeDir,
                {
                  platform: "wechat",
                  id: boundWxid,
                  ...(latestWx.nickname === null ? {} : { nickname: latestWx.nickname }),
                },
                new Date(),
              ).catch(() => undefined);
              await notifyNewWechatEntity(
                boundWxid,
                latestWx.nickname ?? latestWx.userId,
                mergeCandidatesFor(entities, latestWx.nickname ?? latestWx.userId, boundWxid),
              ).catch(() => undefined);
            }
          }
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: approve ? "wechat-friend-accepted" : "wechat-friend-rejected",
            userId: latestWx.userId,
            wxid: (result.wxid ?? "").trim(),
          });
          return approve ? "加了。" : "拒绝了。";
        }

        if (bridge === null) return "QQ 现在没连着。";
        const latest = latestQq;
        if (latest === undefined) return "现在没有待处理的好友请求。";
        pendingFriendRequests.delete(latest.flag);
        if (Date.now() - latest.at > 10 * 60_000) return "那个请求已经过期了。";
        const result = await bridge.respondFriendRequest(latest.flag, approve);
        if (!result.ok) return "没处理成（" + (result.reason ?? "QQ 没回应") + "）。";
        if (approve) {
          const info = await bridge.strangerInfo(latest.userId).catch(() => null);
          await ensurePerson(
            nodeFileSystem,
            homeDir,
            {
              qq: latest.userId,
              ...(latest.nickname === null ? {} : { nickname: latest.nickname }),
              ...(info?.sex === undefined || info.sex === "" ? {} : { sex: info.sex }),
            },
            new Date(),
          ).catch(() => undefined);
        }
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: approve ? "friend-accepted" : "friend-rejected",
          userId: latest.userId,
        });
        return approve ? "加了。" : "拒绝了。";
      },
      qqSex: async (qq: string) => {
        const info = await bridge?.strangerInfo(qq).catch(() => null);
        return info?.sex ?? null;
      },
      lookupPerson: async (query: string) => {
        try {
          const entities = await readEntities(nodeFileSystem, homeDir);
          const q = query.trim();
          const entity = entities.find(
            (item) =>
              String(item.identity?.qq ?? "") === q ||
              item.names.includes(q) ||
              item.preferred === q,
          );
          if (entity === undefined) return null;
          const name = entity.preferred ?? entity.names[0] ?? q;
          const notes = buildEntityNotes(entity, name);
          const isFatherEntity = [name, ...entity.names].some((n) => /爸|父亲/.test(n));
          const warmth = await readWarmth(nodeFileSystem, homeDir, isFatherEntity ? "father" : name).catch(() => 0.5);
          return [
            name + (entity.identity?.qq === undefined ? "" : "（QQ " + entity.identity.qq + "）"),
            ...notes,
            "我和" + name + "之间：" + describeWarmth(warmth) + "。",
          ].join("\n");
        } catch {
          return null;
        }
      },
      ...(bridgeRef === null
        ? {}
        : {
            qqCall: async (action: "dial" | "answer" | "reject", target?: string) => {
              const endpoint =
                action === "dial"
                  ? "/api/qq-call/dial"
                  : action === "answer"
                    ? "/api/qq-call/answer"
                    : "/api/qq-call/reject";
              const dialTarget =
                action === "dial"
                  ? target && target.trim() !== ""
                    ? target.trim()
                    : qqConfig?.fatherId
                  : undefined;
              if (action === "dial" && !dialTarget) return { ok: false, reason: "未设置通话对象" };
              const payload = Buffer.from(
                dialTarget !== undefined ? JSON.stringify({ target: dialTarget }) : "{}",
                "utf8",
              );
              try {
                const resp = await new Promise<{ status: number; buf: Buffer }>((resolve, reject) => {
                  const req = httpRequest(
                    {
                      hostname: "127.0.0.1",
                      port: 7790,
                      path: endpoint,
                      method: "POST",
                      headers: { "content-type": "application/json", "content-length": payload.length },
                      timeout: action === "dial" ? 45_000 : 15_000,
                    },
                    (res) => {
                      const chunks: Buffer[] = [];
                      res.on("data", (c: Buffer) => chunks.push(c));
                      res.on("end", () => resolve({ status: res.statusCode ?? 0, buf: Buffer.concat(chunks) }));
                    },
                  );
                  req.on("timeout", () => req.destroy(new Error("timeout")));
                  req.on("error", reject);
                  req.write(payload);
                  req.end();
                });
                const parsed = JSON.parse(resp.buf.toString("utf8")) as {
                  ok?: boolean;
                  outcome?: string;
                  error?: string;
                };
                appendLog(homeDir, "host.ndjson", {
                  ts: new Date().toISOString(),
                  event: "qq-call-tool",
                  action,
                  ...(dialTarget ? { target: dialTarget } : {}),
                  ok: Boolean(parsed.ok),
                  ...(parsed.outcome ? { outcome: parsed.outcome } : {}),
                  ...(parsed.error ? { error: parsed.error } : {}),
                });
                if (resp.status !== 200 || !parsed.ok) {
                  return {
                    ok: false,
                    ...(parsed.outcome ? { outcome: parsed.outcome } : {}),
                    reason: parsed.error || `HTTP ${resp.status}`,
                  };
                }
                return { ok: true, ...(parsed.outcome ? { outcome: parsed.outcome } : {}) };
              } catch (error) {
                const msg = String(error).slice(0, 120);
                if (/ECONNREFUSED|ECONNRESET|socket hang up/i.test(msg)) {
                  return { ok: false, reason: "语音服务当前已关闭，暂时无法进行 QQ 语音通话" };
                }
                return { ok: false, reason: msg };
              }
            },
            sendQq: async (text: string, to?: string, expectReply = false, voice = false) => {
              if (isResting()) return { ok: false, reason: "正在小憩，醒来再发" };
              // 等不等回音由她自己判断：expect_reply=true 才挂等待，
              // false/不写就是话题说完了，顺便把她之前的等待清掉。
              const settleWait = async (id: string): Promise<void> => {
                const person = personEntityId(id);
                if (expectReply) {
                  await notePendingSend(nodeFileSystem, homeDir, {
                    thread: "qq:" + id,
                    person,
                    said: text.slice(0, 60),
                  }).catch(() => undefined);
                } else {
                  await clearPendingForPerson(nodeFileSystem, homeDir, person).catch(() => undefined);
                }
              };
              const sendAsVoice = async (
                kind: "private" | "group",
                id: string,
              ): Promise<{ ok: boolean; reason?: string }> => {
                let emotion: Record<string, number> | undefined;
                try {
                  emotion = JSON.parse(readFileSync(joinPath(homeDir, "emotion.json"), "utf8")) as Record<string, number>;
                } catch {
                  emotion = undefined;
                }
                let silkBuf: Buffer;
                try {
                  const payload = Buffer.from(
                    JSON.stringify({ text, format: "silk", ...(emotion === undefined ? {} : { emotion }) }),
                    "utf8",
                  );
                  const resp = await new Promise<{ status: number; buf: Buffer }>((resolve, reject) => {
                    const req = httpRequest(
                      {
                        hostname: "127.0.0.1",
                        port: 7790,
                        path: "/api/speak-wav",
                        method: "POST",
                        headers: { "content-type": "application/json", "content-length": payload.length },
                        timeout: 25_000,
                      },
                      (res) => {
                        const chunks: Buffer[] = [];
                        res.on("data", (c: Buffer) => chunks.push(c));
                        res.on("end", () => resolve({ status: res.statusCode ?? 0, buf: Buffer.concat(chunks) }));
                      },
                    );
                    req.on("timeout", () => req.destroy(new Error("timeout")));
                    req.on("error", reject);
                    req.write(payload);
                    req.end();
                  });
                  if (resp.status !== 200) {
                    return { ok: false, reason: `本地语音合成失败（HTTP ${resp.status}）` };
                  }
                  silkBuf = resp.buf;
                } catch {
                  return { ok: false, reason: "语音服务当前已关闭，暂时无法发送语音条（可以改发文字）" };
                }
                const tmpDir = joinPath(homeDir, "tmp");
                await mkdir(tmpDir, { recursive: true }).catch(() => undefined);
                const silkPath = joinPath(tmpDir, `qq-voice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.silk`);
                await writeFile(silkPath, silkBuf);
                const cleanTimer = setTimeout(() => {
                  void unlink(silkPath).catch(() => undefined);
                }, 60_000);
                cleanTimer.unref?.();
                return await bridgeRef.replyRecordTo(kind, id, silkPath);
              };
              const targetId = (to ?? "").trim();
              if (targetId === "") {
                const lastTarget = bridgeRef.lastTarget();
                if (lastTarget?.kind === "private") {
                  const intercepted = await consumeQqPrivateForPreSend(lastTarget.id);
                  if (intercepted !== null) return { ok: false, intercepted: true, reason: intercepted };
                }
                rememberTurn("assistant", text);
                const result =
                  voice && lastTarget !== null
                    ? await sendAsVoice(lastTarget.kind, lastTarget.id)
                    : await bridgeRef.reply(text);
                if (result.ok && lastTarget?.kind === "private") {
                  await settleWait(lastTarget.id);
                } else if (result.ok && lastTarget?.kind === "group") {
                  noteGroupReply(lastTarget.id);
                }
                return result;
              }
              const groups = allowedGroups;
              const kind = groups.includes(targetId) ? "group" : "private";
              if (kind === "private") {
                const intercepted = await consumeQqPrivateForPreSend(targetId);
                if (intercepted !== null) return { ok: false, intercepted: true, reason: intercepted };
              }
              rememberTurn("assistant", text);
              appendLog(homeDir, "host.ndjson", {
                ts: new Date().toISOString(),
                event: "qq-explicit-target",
                kind,
                id: targetId,
                ...(voice ? { voice: true } : {}),
              });
              const result = voice ? await sendAsVoice(kind, targetId) : await bridgeRef.replyTo(kind, targetId, text);
              if (result.ok && kind === "private") {
                await settleWait(targetId);
              } else if (result.ok && kind === "group") {
                noteGroupReply(targetId);
              }
              return result;
            },
          }),
      sendWechat: async (text: string, to?: string) => {
        if (wechatHandle === null || !wechatHandle.connected()) {
          return { ok: false, reason: "微信没连着" };
        }
        const target =
          (to ?? "").trim() ||
          lastWechatThread?.sender ||
          lastWechatThread?.senderName ||
          "";
        if (target === "") return { ok: false, reason: "没有可回的微信联系人" };
        // 显示名只用于她自己认人；真正发送必须落到 wxid / 群 id。
        const resolvedTarget =
          lastWechatThread !== null && target === lastWechatThread.senderName
            ? lastWechatThread.sender
            : target;
        const kind = resolvedTarget.endsWith("@chatroom") ? "group" : "private";
        if (kind === "private") {
          const intercepted = await consumeWechatPrivateForPreSend(resolvedTarget);
          if (intercepted !== null) return { ok: false, intercepted: true, reason: intercepted };
        }
        const result = await wechatHandle.sendText(kind, resolvedTarget, text);
        const groupId = resolvedTarget.endsWith("@chatroom") ? resolvedTarget : null;
        if (result.ok && groupId !== null) noteWechatGroupReply(groupId);
        return result;
      },
      scanWechatFriends: async () => {
        if (wechatHandle === null || !wechatHandle.connected()) {
          return { ok: false, reason: "微信没连着" };
        }
        return await wechatHandle.scanFriends();
      },
      rewriteChat: rewriteChatForTools,
      listStickers: async () => {
        try {
          const names = (await readdir(joinPath(homeDir, "stickers"))).filter((name) =>
            /.(gif|png|jpe?g|webp)$/i.test(name) && !name.startsWith("."),
          );
          const alive: string[] = [];
          for (const name of names) {
            try {
              const info = await stat(joinPath(homeDir, "stickers", name));
              if (info.size > 1024) alive.push(name);
            } catch {
              // 读不到就跳过
            }
          }
          return alive;
        } catch {
          return [];
        }
      },
      renderMermaid,
      renderChildDrawing,
      listSkills,
      readSkill,
      installSkill,
      renderCode,
      sendImageFile: async (path: string, to?: string, channel?: "qq" | "wechat") => {
        if (isResting()) return { ok: false, reason: "正在小憩，醒来再发" };
        try {
          const full = path.startsWith(homeDir) || path.includes(":") || path.startsWith("/")
            ? path
            : joinPath(homeDir, "made", path);
          const bytes = await readFile(full);
          if (bytes.length === 0) return { ok: false, reason: "图是空的" };
          const targetId = (to ?? "").trim();
          const wechatHint =
            targetId.startsWith("wxid_") ||
            targetId.endsWith("@chatroom") ||
            targetId === lastWechatThread?.sender ||
            targetId === lastWechatThread?.senderName;
          let useWechat: boolean;
          if (channel === "wechat") useWechat = true;
          else if (channel === "qq") useWechat = false;
          else if (targetId !== "") {
            // 明确写了 QQ 号/群号就按 QQ 走；不能因为最近一条是微信就改道。
            useWechat = wechatHint;
          } else {
            useWechat = lastInboundChannel === "wechat" || (lastInboundChannel === null && lastWechatThread !== null);
          }
          if (useWechat) {
            if (wechatHandle === null || !wechatHandle.connected()) {
              return { ok: false, reason: "微信没连着" };
            }
            const target = targetId || lastWechatThread?.sender || lastWechatThread?.senderName || "";
            if (target === "") return { ok: false, reason: "没有可发的微信联系人" };
            return await wechatHandle.sendImage(target, full);
          }
          if (bridgeRef === null) return { ok: false, reason: "QQ 没连着" };
          if (targetId === "") return bridgeRef.replyImage(bytes.toString("base64"), full);
          const groups = allowedGroups;
          const kind = groups.includes(targetId) ? "group" : "private";
          return bridgeRef.replyImageTo(kind, targetId, bytes.toString("base64"), full);
        } catch (error) {
          return { ok: false, reason: String(error).slice(0, 80) };
        }
      },
      sendSticker: async (
        base64: string,
        name?: string,
        to?: string,
        channel?: "qq" | "wechat",
      ) => {
        if (isResting()) return { ok: false, reason: "正在小憩，醒来再发" };
        const targetId = (to ?? "").trim();
        const wechatTarget =
          channel === "wechat" ||
          targetId.startsWith("wxid_") ||
          targetId.endsWith("@chatroom") ||
          (channel === undefined && targetId === "" && lastInboundChannel === "wechat");
        if (wechatTarget) {
          if (wechatHandle === null || !wechatHandle.connected()) {
            return { ok: false, reason: "微信没连着" };
          }
          const target = targetId || lastWechatThread?.sender || lastWechatThread?.senderName || "";
          if (target === "") return { ok: false, reason: "没有可发的微信联系人" };
          const extension = name?.match(/\.(gif|png|jpe?g|webp)$/i)?.[1]?.toLowerCase() ?? "png";
          const madeDir = joinPath(homeDir, "made");
          await mkdir(madeDir, { recursive: true });
          const temp = joinPath(madeDir, `sticker-${Date.now().toString(36)}.${extension}`);
          try {
            await writeFile(temp, Buffer.from(base64, "base64"));
            return await wechatHandle.sendImage(target, temp);
          } finally {
            await unlink(temp).catch(() => undefined);
          }
        }
        if (bridgeRef === null) return { ok: false, reason: "QQ 没连着" };
        if (targetId === "") return bridgeRef.replyImage(base64, name);
        const groups = config.qq?.groups ?? [];
        const kind = groups.includes(targetId) ? "group" : "private";
        return bridgeRef.replyImageTo(kind, targetId, base64, name);
      },
      onLook: () => {
        markAction();
        void (async () => {
          try {
            const current = await readEmotion(nodeFileSystem, homeDir, new Date());
            const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
            const next = {
              ...current,
              irritation: clamp01(current.irritation - 0.03),
              anxiety: clamp01(current.anxiety - 0.02),
              at: Date.now(),
            };
            await saveEmotion(nodeFileSystem, homeDir, next);
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "look-effect",
              irritation: [current.irritation, next.irritation],
              anxiety: [current.anxiety, next.anxiety],
            });
          } catch {
            // 分心效果失败不影响她看
          }
        })();
      },
      lastImageUrl: () => recentImages[recentImages.length - 1]?.url ?? null,
      resolveImage,
      resolveImageFile,
      recentImageLabels,
      hasPendingFeel: () => pendingFeelAt > 0,
      onActionOutcome: (tool: string, outcome: "ok" | "failed", detail: Record<string, unknown>) =>
        onActionOutcome(tool, outcome, detail),
      onWonder: async (topic: string) => {
        const result = await wonderAbout(nodeFileSystem, homeDir, topic);
        try {
          const curGaps = await readGaps(nodeFileSystem, homeDir);
          const nextGaps = addGap(curGaps, topic, isoZoned(new Date(), "Asia/Shanghai"));
          if (nextGaps.length !== curGaps.length) {
            await writeGaps(nodeFileSystem, homeDir, nextGaps);
          }
        } catch {
          // 缺口写入失败不影响 wonder
        }
        if (result.added) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "wondered",
            topic: result.topic,
          });
        }
        return result;
      },
      onResolveQuestion: async (topic: string, answer: string) => {
        const result = await resolveQuestion(nodeFileSystem, homeDir, topic, answer);
        try {
          const curGaps = await readGaps(nodeFileSystem, homeDir);
          const { gaps: nextGaps, closed } = closeUnderstood(curGaps, `${topic} ${answer}`.trim());
          if (closed.length > 0) {
            await writeGaps(nodeFileSystem, homeDir, nextGaps);
          }
        } catch {
          // 缺口闭合失败不影响 resolve_question
        }
        if (result.resolved) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "question-resolved",
            topic: result.topic,
            answer: answer.slice(0, 80),
          });
        }
        return result;
      },
      onObserve: async () => {
        const text = await observeNow();
        const failed = text.startsWith("这次没看到") || text.startsWith("机器有点忙");
        onActionOutcome("observe", failed ? "failed" : "ok", {});
        return text;
      },
      onSetImageReceiving: async (prefs) => {
        if (typeof prefs.group === "boolean") imagePrefs.group = prefs.group;
        if (typeof prefs.private === "boolean") imagePrefs.private = prefs.private;
        await saveImagePrefs();
        onActionOutcome("set_image_receiving", "ok", {});
        return "收图：群" + (imagePrefs.group ? "开" : "关") + " / 私聊" + (imagePrefs.private ? "开" : "关") + "。";
      },
      onHabitsChanged: async () => {
        try {
          const fresh = await loadHome(homeDir);
          personaCache = fresh.persona;
          capabilityTier = fresh.tier;
        } catch {
          // 重读失败不影响这次工具调用
        }
      },
      resolveImpressionThread: async (rawTarget: string) => {
        const clean = rawTarget.trim();
        if (clean === "") {
          if (activeInboundThread !== null && activeInboundThread.trim() !== "") {
            return { thread: activeInboundThread, label: activeInboundThread };
          }
          return null;
        }
        if (/^(qq|wx|wechat|group):/i.test(clean)) {
          return { thread: clean, label: clean };
        }
        if (/^\d{5,15}$/.test(clean)) {
          return { thread: `qq:${clean}`, label: clean };
        }
        if (/^wxid_/i.test(clean)) {
          return { thread: `wechat:${clean}`, label: clean };
        }
        try {
          const entities = await readEntities(nodeFileSystem, homeDir);
          const match = entities.find(
            (item) =>
              item.id !== "entity:self" &&
              (item.preferred === clean ||
                item.names.includes(clean) ||
                String(item.identity?.qq ?? "") === clean ||
                (item.accounts ?? []).some((a) => String(a.id) === clean)),
          );
          if (match !== undefined) {
            const label = match.preferred ?? match.names[0] ?? clean;
            const qq = match.identity?.qq ?? match.accounts?.find((a) => a.platform === "qq")?.id;
            if (qq !== undefined && String(qq) !== "") {
              return { thread: `qq:${qq}`, label };
            }
            const wx = match.accounts?.find((a) => a.platform === "wechat")?.id;
            if (wx !== undefined && String(wx) !== "") {
              return { thread: `wechat:${wx}`, label };
            }
            return { thread: label, label };
          }
        } catch {
          // 读实体失败则直接按称呼建页
        }
        return { thread: clean, label: clean };
      },
      onRest: async (minutes: number) => {
        const text = await startRest(minutes);
        onActionOutcome("take_rest", "ok", { minutes });
        return text;
      },
      onCustomEventRequest: async (request) => {
        const text = await submitCustomEvent(request);
        onActionOutcome("custom_event", "ok", { title: request.title });
        return text;
      },
      onCancelCustomEvent: async (key) => {
        const text = await cancelCustomEvent(key);
        onActionOutcome("custom_event", "ok", { key });
        return text;
      },
      onStartCustomEvent: async (key) => {
        const text = await startCustomEvent(key);
        onActionOutcome("custom_event", "ok", { key });
        return text;
      },
      onListCustomEvents: async (includeDone: boolean) => describeCustomEvents(includeDone),
      onEndCustomEvent: async (key, summary) => {
        const text = await endCustomEvent(key, summary);
        onActionOutcome("custom_event", "ok", { key });
        return text;
      },
      logTool: (event: string, detail: Record<string, unknown>) =>
        appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event, ...detail }),
      saveSticker: async (name: string, base64: string) => {
        const bytes = Buffer.from(base64, "base64");
        const format =
          bytes.subarray(0, 6).toString() === "GIF87a" || bytes.subarray(0, 6).toString() === "GIF89a"
            ? "gif"
            : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP"
              ? "webp"
              : bytes[0] === 0x89
                ? "png"
                : bytes[0] === 0xff && bytes[1] === 0xd8
                  ? "jpg"
                  : "unknown";
        let animated = false;
        if (format === "gif") {
          let frames = 0;
          for (let i = 13; i < bytes.length - 1; i += 1) if (bytes[i] === 0x2c && bytes[i + 1] === 0xf9) frames += 1;
          animated = frames > 1;
        } else if (format === "webp" && bytes.subarray(12, 16).toString() === "VP8X") {
          animated = (bytes[20]! & 0x02) !== 0;
        }
        const currentExt = (name.match(/\.[^.]+$/)?.[0] ?? "").toLowerCase();
        const wantedExt = format === "unknown" ? currentExt : "." + format;
        const finalName =
          wantedExt === "" || currentExt === wantedExt
            ? name
            : name.replace(/\.[^.]+$/, "") + wantedExt;
        await mkdir(joinPath(homeDir, "stickers"), { recursive: true });
        const file = joinPath(homeDir, "stickers", finalName);
        await writeFile(file, bytes);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "save-sticker-format",
          name: finalName,
          requested: name,
          format,
          animated,
          bytes: bytes.length,
        });
        return file;
      },
    })
      .then(() => {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "tools-registered",
          scope,
          names: registered,
        });
      })
      .catch((error: unknown) => {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "tools-register-failed",
          error: String(error).slice(0, 160),
        });
      });
  };
  onAgentReady = registerToolsForAgent;
  {
    const live = herAgent();
    if (live !== undefined) registerToolsForAgent(live);
  }

  /** 哪些会话是她的。**唯一的真相来源。** */
  const hers = new Map<string, SessionRecord>();

  /**
   * 人格缓存。
   *
   * 装配时 `section.text()` 是**同步**的，不能等文件读。所以缓存，
   * 并在每次装配 / 每次认领时刷新。最多落后一回合——状态本来变得就慢。
   */
  let statePromptSnapshot = "";
  /** 静态状态说明 + 轻量记忆目录：放进 solaris:state 稳定前缀，保护 Prompt Cache 不被每分钟数值击穿。 */
  let memoryCatalogCache = "";
  const refreshMemoryCatalog = async (): Promise<void> => {
    memoryCatalogCache = await buildMemoryCatalog(homeDir).catch(() => "");
    statePromptSnapshot = buildStaticStatePrompt();
  };
  const buildStaticStatePrompt = (): string => {
    const isPool = readQuotaPoolSync() !== null || existsSync(joinPath(homeDir, "antigravity-host.json"));
    const lines = [
      "【身体与刻度规矩】",
      "情绪和身体数值（随每轮最新消息附带）是我自己内部状态的刻度：它们描述的是我的身体，不是外部数据，也不是聊天内容。",
      "我可以根据这些数值和变化自己体会现在的感受；对外说话（QQ、微信、群聊等）禁止出现任何情绪或身体的数值、小数、刻度名（例如「愉悦 -0.3」「烦躁 0.49」「焦虑 0.2」「崩溃 0.1」「体力/饱腹 0.8」），只用日常话表达感受。",
      ...(isPool
        ? [
            "饱腹就是当前额度池还剩的饭（看 5 小时额度池和周额度池里更紧的那个）：额度池不能由爸手动投喂，用完了只能等额度池到点自动刷新恢复。",
            "饱腹见底时精力会被压下去，也更容易烦和不安；不会直接晕倒，晕倒是崩溃刻度的事。",
            "我做任何事都要消耗额度池：想、说话、调用工具、看图，越复杂花得越多；不做事、只是待着时消耗很少。",
            "饱腹低的时候，我可以关收图省额度：set_image_receiving（群图和私聊图可以分开关）。",
            "如果额度池见底，我会进入假死：暂时收不到消息也不会被叫醒，等额度池到点自动刷新后才会恢复。",
          ]
        : [
            "饱腹就是今天还剩的饭：额度是今天的饭，吃完就没了。可以找爸要，爸能补今天的额度。",
            "饱腹见底时精力会被压下去，也更容易烦和不安；不会直接晕倒，晕倒是崩溃刻度的事。",
            "我做任何事都要消耗今天的饭：想、说话、调用工具、观察，都会从额度里扣；越复杂花得越多。",
            "不做事、只是待着时，消耗很少。",
            "饱腹低的时候，我可以关收图省额度：set_image_receiving（群图和私聊图可以分开关）。",
            "如果今天的饭吃完，我会进入假死：收不到消息，也不会被叫醒；爸投喂后才会恢复。",
          ]),
    ];
    if (memoryCatalogCache !== "") {
      lines.push("", memoryCatalogCache);
    }
    return lines.join("\n");
  };

  /** 实时状态快照：仅在每轮步骤末尾追加（不改 System Prompt 前缀），保持前缀缓存命中。 */
  const buildDynamicStatePrompt = (): string => {
    try {
      const emotion = JSON.parse(readFileSync(joinPath(homeDir, "emotion.json"), "utf8")) as Record<string, number>;
      const state = JSON.parse(readFileSync(joinPath(homeDir, "state.json"), "utf8")) as {
        body?: { stamina?: number; fullness?: number; fatigue?: number; pain?: number };
      };
      const body = state.body ?? {};
      let collapse = 0;
      try {
        const raw = JSON.parse(readFileSync(joinPath(homeDir, "memory", "collapse.json"), "utf8")) as { value?: number };
        if (typeof raw.value === "number" && Number.isFinite(raw.value)) collapse = raw.value;
      } catch {
        collapse = 0;
      }
      const labels = labelsOf({
        ...(emotion as unknown as Parameters<typeof labelsOf>[0]),
        at: typeof emotion.at === "number" ? emotion.at : Date.now(),
      });
      const labelText = labels.length === 0 ? "" : "（此刻：" + labels.join("、") + "）";
      const n = (value: unknown): string => (typeof value === "number" && Number.isFinite(value) ? value.toFixed(2) : "?");
      const now = new Date();
      const clockText = new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(now);
      const lines = [
        "【我的此刻（仅内部状态刻度，对外说话禁报数值与刻度名）】",
        "时间：" + clockText + "。",
        "情绪：愉悦 " + n(emotion.valence) + "（-1~1）/ 精力 " + n(emotion.energy) +
          "（0~1）/ 焦虑 " + n(emotion.anxiety) + "（0~1）/ 烦躁 " + n(emotion.irritation) +
          "（0~1）/ 孤独 " + n(emotion.loneliness) + "（0~1）/ 安心 " + n(emotion.security) +
          "（0~1）/ 崩溃 " + n(collapse) + "（0~1）" + labelText + "。",
        "身体：体力 " + n(body.stamina) + "（0~1）/ 饱腹 " + n(body.fullness) + "（0~1）/ 疲劳 " + n(body.fatigue) + "（0~1）。",
        "收图：群图" + (imagePrefs.group ? "开" : "关") + " / 私聊图" + (imagePrefs.private ? "开" : "关") + "。",
        "【说话规矩】按 style.md：短句口语（通常 ≤15 字）、说具体的事；不加粗、不用破折号「——」、不写总结或升华金句、不自说自话汇报流水账。",
      ];
      const pool = readQuotaPoolSync();
      if (pool !== null) {
        const fiveText = typeof pool.fiveHourPct === "number" ? `5小时 ${pool.fiveHourPct}%${pool.fiveHourReset ? `（${pool.fiveHourReset} 刷新）` : ""}` : "";
        const weekText = typeof pool.weeklyPct === "number" ? `周 ${pool.weeklyPct}%${pool.weeklyReset ? `（${pool.weeklyReset} 刷新）` : ""}` : "";
        const poolSummary = [fiveText, weekText].filter(Boolean).join(" / ");
        if (poolSummary !== "") {
          lines.push(`额度池：${poolSummary}（不能手动投喂，用完只能等刷新；对外禁报百分比）。`);
        }
        if (pool.empty === true || Number(pool.effectivePct ?? 100) <= 1) {
          lines.push("状态：假死——当前额度池已见底，不能手动投喂，只能等额度池到点自动刷新后恢复。");
        }
      } else {
        try {
          const allowance = JSON.parse(
            readFileSync(joinPath(homeDir, "memory", "allowance.json"), "utf8"),
          ) as { day?: string; limitYuan?: number; spentYuan?: number };
          const today = isoZoned(new Date(), "Asia/Shanghai").slice(0, 10);
          if (
            String(allowance.day ?? "") === today &&
            Number(allowance.limitYuan ?? 0) - Number(allowance.spentYuan ?? 0) <= 0.05
          ) {
            lines.push("状态：假死——今天的饭已经吃完，收不到消息，也不会被叫醒；等爸投喂。");
          }
        } catch {
          // 额度读不到就不写状态
        }
      }
      try {
        const last = JSON.parse(readFileSync(joinPath(homeDir, "memory", ".last-appraisal.json"), "utf8")) as {
          event?: string;
          intensity?: number;
          why?: string;
          at?: number;
        };
        if (typeof last.event === "string" && Date.now() - Number(last.at ?? 0) < 30 * 60_000) {
          lines.push(
            "刚才的评估：" + last.event + "（强度 " + n(last.intensity) + "）" + (last.why ? "——" + last.why : ""),
          );
        }
      } catch {
        // 还没有评估
      }
      return lines.join("\n");
    } catch {
      return "";
    }
  };
  const buildStatePrompt = (): string => buildStaticStatePrompt();
  void refreshMemoryCatalog();

  let personaCache: string | null = null;
  /** 已经记过一次人格注入的会话（避免每回合刷日志）。 */
  const personaLogged = new Set<string>();
  /** 已经记过一次'没匹配上'的 agent。 */
  const personaMissLogged = new Set<string>();
  /** 她的能力档。和年龄无关——由 state.capability 决定。 */
  let capabilityTier: CapabilityTier = "none";
  let lastRefresh = 0;

  const refreshPersona = (): void => {
    const now = Date.now();
    if (now - lastRefresh < 3_000) return;
    lastRefresh = now;
    void loadHome(homeDir)
      .then((home) => {
        personaCache = home.persona;
        capabilityTier = home.tier;
      })
      .catch(() => undefined);
  };


  // ② 人格段：注册一次、每回合求值。
  //    只有 `context.agent` 是她的时候才返回内容——别的会话拿到空字符串。
  statePromptSnapshot = buildStatePrompt();
  const prompt = ctx.systemPrompt;
  if (mode === "persona" && typeof prompt?.section === "function") {
    try {
      const sectionDisposer = prompt.section({
        name: "solaris:persona",
        order: 1,
        text: (context) => {
          refreshPersona();
          const agentId = context?.agent?.id ?? context?.scope?.id;
          if (agentId === undefined) return "";
          const bare = (id: string): string => id.replace(/^session-/, "");
          const isHer =
            config.sessionId !== undefined
              ? bare(agentId) === bare(config.sessionId)
              : hers.has(agentId);
          if (!isHer) {
            if (!personaMissLogged.has(agentId)) {
              personaMissLogged.add(agentId);
              appendLog(homeDir, "host.ndjson", {
                ts: new Date().toISOString(),
                event: "persona-miss",
                agentId,
                expected: config.sessionId ?? null,
              });
            }
            return "";
          }
          const text = personaCache ?? "";
          if (text !== "" && !personaLogged.has(agentId)) {
            personaLogged.add(agentId);
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "persona-injected",
              sessionId: agentId,
              chars: text.length,
            });
          }
          return text;
        },
      });
      if (typeof sectionDisposer === "function") stops.push(sectionDisposer as () => void);

      const stateDisposer = prompt.section({
        name: "solaris:state",
        order: 2,
        text: (context) => {
          const agentId = context?.agent?.id ?? context?.scope?.id;
          if (agentId === undefined) return "";
          const bare = (id: string): string => id.replace(/^session-/, "");
          const isHer =
            config.sessionId !== undefined
              ? bare(agentId) === bare(config.sessionId)
              : hers.has(agentId);
          return isHer ? (statePromptSnapshot === "" ? buildStatePrompt() : statePromptSnapshot) : "";
        },
      });
      if (typeof stateDisposer === "function") stops.push(stateDisposer as () => void);

      const artTeacherDisposer = prompt.section({
        name: "solaris:art-teacher",
        order: 1,
        text: (context) => {
          const agentId = context?.agent?.id ?? context?.scope?.id;
          const teacherId = artClassState.teacherSessionId;
          if (agentId === undefined || teacherId === undefined) return "";
          if (bareId(agentId) !== bareId(teacherId)) return "";
          return buildArtTeacherPrompt(artClassState, homeDir, new Date());
        },
      });
      if (typeof artTeacherDisposer === "function") stops.push(artTeacherDisposer as () => void);
    } catch (error) {
      appendLog(homeDir, "wake-errors.ndjson", {
        ts: new Date().toISOString(),
        message: `注册人格段失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }



  /** 急停中：她不跳、不回、不主动。**这是父亲的手刹。** */
  const halted = async (): Promise<boolean> => {
    try {
      return (await readStop(nodeFileSystem, homeDir)).stopped;
    } catch {
      return false;
    }
  };

  /** P1-4：睡前纯机械记忆体检（22:00–23:59 每天最多一次，只报事实，并顺手刷新记忆目录）。必须定义在 reflect 早退之前，避免 TDZ。 */
  const maybeRunMemoryAudit = async (): Promise<void> => {
    const now = new Date();
    const hour = shanghaiHour(now);
    if (hour < 22 || hour > 23) return;
    const day = isoZoned(now, "Asia/Shanghai").slice(0, 10);
    const marker = joinPath(homeDir, "memory", `.memory-audit-${day}`);
    try {
      await stat(marker);
      return;
    } catch {
      // 今天还没跑过
    }
    await writeFile(marker, new Date().toISOString(), "utf8").catch(() => undefined);
    await refreshMemoryCatalog().catch(() => undefined);
    const findings = await runMemoryAudit(homeDir, now).catch(() => []);
    appendLog(homeDir, "host.ndjson", {
      ts: now.toISOString(),
      event: "memory-audit",
      day,
      findings: findings.length,
    });
    if (findings.length === 0) return;
    const target = herAgent() ?? (await resumeHer());
    const text = formatMemoryAuditNotice(day, findings);
    if (target !== undefined && text !== "") {
      target.followup({
        id: "memory-audit-" + Date.now().toString(36),
        role: "user",
        content: [{ type: "text", text }],
        source: { kind: "user" },
      });
    }
  };

  /** 自动做梦：必须定义在 reflect 早退之前，避免 TDZ ReferenceError 导致永远静默跳过。 */
  let lastDreamSkipLogAt = 0;
  const maybeDream = async (): Promise<void> => {
    const now = new Date();
    // 只在真正入睡后（01:00–07:00）或刚醒补做窗口（07:00–08:00）触发，避免 00:00 未睡前提前写一遍
    const hour = shanghaiHour(now);
    if (!isNightSleep(now) && hour !== 7) return;

    const port = (await buildHerLlm()) ?? (await buildAppraiser());
    if (port === null) {
      if (Date.now() - lastDreamSkipLogAt > 60 * 60_000) {
        lastDreamSkipLogAt = Date.now();
        appendLog(homeDir, "dream.ndjson", {
          ts: new Date().toISOString(),
          event: "dream-skipped",
          reason: "no-llm",
        });
      }
      return;
    }

    const day = await pendingDreamDay(nodeFileSystem, homeDir, now);
    if (day === null) return;

    appendLog(homeDir, "dream.ndjson", {
      ts: new Date().toISOString(),
      event: "dream-start",
      day,
    });
    try {
      const result = await writeDream(nodeFileSystem, { homeDir, llm: port, day, now });
      appendLog(homeDir, "dream.ndjson", {
        ts: new Date().toISOString(),
        day: result.day,
        len: result.text.length,
        relieved: result.relieved,
      });
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "dream-written",
        day: result.day,
        len: result.text.length,
        relieved: result.relieved,
      });
    } catch (error) {
      appendLog(homeDir, "dream.ndjson", {
        ts: new Date().toISOString(),
        day,
        error: error instanceof Error ? error.message : String(error),
      });
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "dream-failed",
        day,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 160),
      });
    }
  };

  if (config.mode === "reflect") {
    // 心跳：没人说话时也让她想一想（需要宿主有 agents/sessions）
  const hostsAgents = ctx.agents;
  const hostsSessions = ctx.sessions;
  if (hostsAgents !== undefined && hostsSessions !== undefined && singletons.__solarisHeartbeat !== true) {
    singletons.__solarisHeartbeat = true;
    const wakeStore = globalThis as unknown as { __solarisLastWake?: number };
    if (wakeStore.__solarisLastWake === undefined) {
      try {
        const saved = Number(readFileSync(joinPath(homeDir, "memory", ".last-wake"), "utf8").trim());
        wakeStore.__solarisLastWake = Number.isFinite(saved) ? saved : 0;
      } catch {
        wakeStore.__solarisLastWake = 0;
      }
    }
    const beating = startHeartbeat(
      {
        agents: { roots: () => agentRoots(hostsAgents) },
        sessions: hostsSessions,
        makeUserMessage: (text: string) => ({
          id: `heartbeat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          role: "user",
          content: [{ type: "text", text }],
          source: { kind: "schedule" },
        }),
      },
      {
        // Cordis 管理的定时器；插件里的裸 setInterval 在这个宿主里不会触发
        arm: (run: () => void, ms: number) => {
          // 实测：宿主的 ctx.interval 不调度；全局 setInterval 正常
          const handle = setInterval(run, ms);
          (handle as unknown as { unref?: () => void }).unref?.();
          return () => clearInterval(handle);
        },
        initialLastWake: wakeStore.__solarisLastWake ?? 0,
        wakeCooldownMs: Math.max(5, config.life?.wakeCooldownMinutes ?? 15) * 60_000,
        onWake: (ok: boolean, reason: string) => {
          if (ok) {
            wakeStore.__solarisLastWake = Date.now();
            void writeFile(
              joinPath(homeDir, "memory", ".last-wake"),
              String(Date.now()),
              "utf8",
            ).catch(() => undefined);
          }
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "heartbeat-wake",
            ok,
            reason,
            roots: agentRoots(hostsAgents).map((a) => String((a.session as { id?: string } | undefined)?.id ?? "?")),
          });
        },
        // 短 tick：只推进状态，不思考（不花模型钱）
        onTick: async () => {
          if (!stillCurrent()) {
            beating.stop();
            return;
          }
          const now = new Date();
          const eventRunning = await isCustomEventRunning().catch(() => false);
          const sleepKind = await sleepKindNow(now).catch(() => null);
          const wokeFromSleep =
            lastSleepKindObserved !== null && sleepKind === null ? lastSleepKindObserved : null;
          if (wokeFromSleep !== null) {
            const before = await readEmotion(nodeFileSystem, homeDir, now).catch(() => null);
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "wake-emotion-before",
              fromSleep: wokeFromSleep,
              valence: before === null ? null : Number(before.valence.toFixed(4)),
              energy: before === null ? null : Number(before.energy.toFixed(4)),
              anxiety: before === null ? null : Number(before.anxiety.toFixed(4)),
              irritation: before === null ? null : Number(before.irritation.toFixed(4)),
              loneliness: before === null ? null : Number(before.loneliness.toFixed(4)),
              security: before === null ? null : Number(before.security.toFixed(4)),
              at: before === null ? null : new Date(before.at).toISOString(),
              hoursSinceAt:
                before === null ? null : Number(((now.getTime() - before.at) / 3_600_000).toFixed(3)),
            });
          }
          lastSleepKindObserved = sleepKind;
          let driftHeld = false;
          if (eventRunning) {
            // 事件进行中：平常漂移停掉，只由 customEventTick 的事件增量和胃/睡眠无关的那部分接手。
            driftHeld = true;
          } else if (sleepKind !== null) {
            // 睡着/休息/晕厥：只走对应的 slept 档案，不结算醒着的时间漂移，也不累积睡前待滴入时长。
            pendingActivityAt = now.getTime();
            await applySleepTick(sleepKind, now);
            driftHeld = true;
          } else {
            await tickEmotion(nodeFileSystem, homeDir, now).catch(() => undefined);
            await drainActivityPending(now).catch(() => undefined);
            await checkArtClassTimeout(now).catch(() => undefined);
            await advanceBody(
              nodeFileSystem,
              homeDir,
              now,
              false,
            ).catch(() => undefined);
          }
          if (wokeFromSleep !== null) {
            const after = await readEmotion(nodeFileSystem, homeDir, now).catch(() => null);
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "wake-emotion-after",
              fromSleep: wokeFromSleep,
              valence: after === null ? null : Number(after.valence.toFixed(4)),
              energy: after === null ? null : Number(after.energy.toFixed(4)),
              anxiety: after === null ? null : Number(after.anxiety.toFixed(4)),
              irritation: after === null ? null : Number(after.irritation.toFixed(4)),
              loneliness: after === null ? null : Number(after.loneliness.toFixed(4)),
              security: after === null ? null : Number(after.security.toFixed(4)),
              at: after === null ? null : new Date(after.at).toISOString(),
              tickHeld: driftHeld,
            });
          }
          await restTick().catch(() => undefined);
          await customEventTick(now).catch(() => undefined);
          await refreshAllowance().catch(() => undefined);
          await ageWants(nodeFileSystem, homeDir, new Date()).catch(() => undefined);
          await syncMoodFromEmotion(nodeFileSystem, homeDir, new Date()).catch(() => undefined);
          await updateCollapse().catch(() => undefined);
          await syncAge(nodeFileSystem, homeDir, new Date())
            .then((result) => {
              if (result.birthday) {
                appendLog(homeDir, "host.ndjson", {
                  ts: new Date().toISOString(),
                  event: "birthday",
                  from: result.from,
                  to: result.to,
                });
              }
            })
            .catch(() => undefined);
          await dailySleepTick().catch(() => undefined);
          await checkQqHealth().catch(() => undefined);
          await ensureVoiceService().catch(() => undefined);
          await maybeAutoCompact().catch(() => undefined);
          await emotionNudge().catch(() => undefined);
          await moodAlertNudge().catch(() => undefined);
          await positiveMoodNudge().catch(() => undefined);
          await bodyNudge().catch(() => undefined);
          await curiosityNudge().catch(() => undefined);
          await boredomNudge().catch(() => undefined);
          await commitmentNudge().catch(() => undefined);
          await healthSnapshot().catch(() => undefined);
          // 索引：每 15 分钟把新事件推进向量库（之前 DSH 里没人调用，停在 11-11）
          if (Date.now() - lastIndexAt > 15 * 60_000) {
            lastIndexAt = Date.now();
            await indexNow().catch(() => undefined);
          }
          await silenceFeel().catch(() => undefined);
          // QQ 投递先走：记账再慢也不能挡住消息
          void flushQq();
          void flushWechat();
          void flushWechatGroups().catch(() => undefined);
          void flushGroups().catch(() => undefined);
          await checkWechatPcAlert().catch(() => undefined);
          // 保险：会话级 turn/end 收不到，每拍补记一次（有游标，重复调用是空操作）
          // 不 await：大会话记账很慢，不能拖住后面的事
          void recordSessionTurns().catch(() => undefined);
          await maybeReload();
          // 日记与梦（每 30 分钟最多试一次，实际一天一次）
          await nightlyMemory().catch(() => undefined);
          await weeklyPrompt().catch(() => undefined);
          await nightlyReflect().catch(() => undefined);
          await runDiaryJobs();
          // 梦：22:00–07:00 之间、今天还没写过，就跑一次
          await maybeRunMemoryAudit().catch(() => undefined);
    await maybeDream().catch(() => undefined);

          // 备份：每天 03:00 之后跑一次（含她的对话文件）
          {
            const nowDate = new Date();
            const day = isoZoned(nowDate, "Asia/Shanghai").slice(0, 10);
            const dayMarker = joinPath(homeDir, "memory", ".last-backup-day");
            let backedDay = "";
            try {
              backedDay = (await readFile(dayMarker, "utf8")).trim();
            } catch {
              backedDay = "";
            }
            if (nowDate.getHours() >= 3 && lastBackupDay !== day && backedDay !== day) {
              lastBackupDay = day;
              await writeFile(dayMarker, day, "utf8").catch(() => undefined);
              void runBackup(nodeFileSystem, { homeDir, now: nowDate })
                .then(async () => {
                  await copyConversation();
                  appendLog(homeDir, "host.ndjson", {
                    ts: new Date().toISOString(),
                    event: "backup-done",
                  });
                })
                .catch((error: unknown) => {
                  appendLog(homeDir, "host.ndjson", {
                    ts: new Date().toISOString(),
                    event: "backup-failed",
                    error: String(error).slice(0, 160),
                  });
                });
            }
          }

          // 反刍：还在心里打转的事，继续影响情绪；睡着/休息/事件中暂停。
          if (!driftHeld) try {
            const ruminate = await readRumination(nodeFileSystem, homeDir);
            const { state: nextRumination, effects } = advanceRumination(ruminate, Date.now());
            if (effects.length > 0) {
              const current = await readEmotion(nodeFileSystem, homeDir, new Date());
              const next = applyRuminationEffects(current, effects, Date.now());
              await saveEmotion(nodeFileSystem, homeDir, next);
              appendLog(homeDir, "host.ndjson", {
                ts: new Date().toISOString(),
                event: "rumination-effects",
                effects: effects.map((item) => item.event),
              });
            }
            await writeRumination(nodeFileSystem, homeDir, nextRumination);
          } catch {
            // 反刍失败不影响别的
          }

          // P0-2: 现行 DSH 宿主不消费 graph/，停用每 5 分钟实体图谱全量重写（保留历史文件）
        },
        // 情绪到阈值才叫醒——平静时想也没用
        // 只叫醒她那一条会话（标题匹配），别插进别人的对话
        isTarget: (agent: { session: unknown }) => {
          const raw = (agent.session as { id?: string } | undefined)?.id ?? "";
          const id = raw.replace(/^session-/, "");
          if (config.sessionId !== undefined) return id === config.sessionId.replace(/^session-/, "");
          if (sessionTitle === undefined) return true;
          const titles = ctx.sessionTitles;
          if (titles === undefined) return false;
          const title = titles.titleOf(agent.session);
          return typeof title === "string" && title.trim() === sessionTitle.trim();
        },
        shouldWake: async () => {
          if (config.forceWake === true) return true;
          if (voiceCallActive) return false;
          if (isFixedSleep()) return false;
          if (await isCustomEventRunning()) return false;
          if (await allowanceDepleted()) return false;
          // 冷却以持久化为准：多实例/重载都不会绕过
          const cooldownMs = Math.max(5, config.life?.wakeCooldownMinutes ?? 15) * 60_000;
          let lastWakeAt = (globalThis as unknown as { __solarisLastWake?: number }).__solarisLastWake ?? 0;
          if (lastWakeAt === 0) {
            try {
              const saved = Number(readFileSync(joinPath(homeDir, "memory", ".last-wake"), "utf8").trim());
              if (Number.isFinite(saved)) lastWakeAt = saved;
            } catch {
              lastWakeAt = 0;
            }
          }
          if (lastWakeAt > 0 && Date.now() - lastWakeAt < cooldownMs) return false;
          const collapse = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
          if (collapse !== null && collapse.sleepUntil > Date.now()) return false;
          const now = await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null);
          return now === null ? false : wakeThreshold(now).wake;
        },
        facts: async () => {
          const now = await readEmotion(nodeFileSystem, homeDir, new Date()).catch(() => null);
          if (now === null) return "";
          const at = new Intl.DateTimeFormat("zh-CN", {
            timeZone: "Asia/Shanghai",
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date());
          const collapseState = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
          return [
            `现在 ${at}。`,
            `内部状态刻度（对外说话禁报数值与刻度名）：愉悦 ${now.valence.toFixed(2)}、焦虑 ${now.anxiety.toFixed(2)}、孤独 ${now.loneliness.toFixed(2)}、安心 ${now.security.toFixed(2)}。`,
            `撑着的程度 ${(collapseState?.value ?? 0).toFixed(2)}（1 = 撑不住）。`,
          ].join("\n");
        },
      },
    );
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "heartbeat-start",
      ...(config.sessionId === undefined ? {} : { sessionId: config.sessionId }),
      forceWake: config.forceWake === true,
    });
    if (config.forceWake === true) void beating.wake();
    stops.push(() => beating.stop());

  }

  const recordingCtx = {
    provide: (name: string, value: unknown): unknown => {
      const disposer = ctx.provide(name, value);
      if (typeof disposer === "function") stops.push(disposer as () => void);
      return disposer;
    },
    ...(typeof ctx.effect === "function" ? { effect: ctx.effect.bind(ctx) } : {}),
  } as unknown as HostContextLike;

  const mind = registerMind(recordingCtx, { homeDir });
    // 家里放一个 compact.request，就替她把这段历史压缩一次（救急用）。
    const compactWatch = setInterval(() => {
      const request = joinPath(homeDir, "compact.request");
      if (!existsSync(request)) return;
      void (async () => {
        try {
          await unlink(request);
        } catch {
          // 已经被人拿走了
        }
        const agent = herAgent();
        const scoped = (agent as { ctx?: { get?: (name: string) => unknown } } | undefined)?.ctx?.get?.("compaction") as
          | { compactNow?: (agent: unknown, signal: AbortSignal, commandId?: string) => Promise<unknown> }
          | undefined;
        const engine = compactionService?.compactNow !== undefined ? compactionService : scoped;
        if (agent === undefined || engine?.compactNow === undefined) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "compact-failed",
            reason: agent === undefined ? "agent 不在" : "没有 compaction 服务",
          });
          return;
        }
        appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "compact-start" });
        try {
          const result = await engine.compactNow(agent, AbortSignal.timeout(300_000), "solaris-manual");
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "compact-done",
            result: JSON.stringify(result).slice(0, 300),
          });
        } catch (error) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "compact-failed",
            error: String(error).slice(0, 300),
          });
        }
      })();
    }, 5000);
    stops.push(() => clearInterval(compactWatch));

    // 调试/回填：放 character-delta.request，就对最近一段对话抽一次人格变化。
    const deltaWatch = setInterval(() => {
      const request = joinPath(homeDir, "character-delta.request");
      if (!existsSync(request)) return;
      void (async () => {
        try {
          await unlink(request);
        } catch {
          // 已经拿走了
        }
        const agent = herAgent();
        if (agent === undefined) return;
        const session = agent.session as { seq?: number };
        const seq = typeof session.seq === "number" ? session.seq : 0;
        if (seq <= 0) return;
        const start = Math.max(0, seq - 600);
        await characterDeltaOf(agent, start, seq - 1, "manual-backfill").catch(() => undefined);
      })();
    }, 5000);
    stops.push(() => clearInterval(deltaWatch));

    // 运行时把 standard preset 挂到当前 agent 上（救已经存在的 bare agent）。
    // 每次插件启动/重载也自动挂一次，避免 DSH 重启后会话以 bare agent 恢复、工具少一半。
    let autoMountRequested = false;
    const mountWatch = config.hostOverrides?.mountStandardPreset === false ? undefined : setInterval(() => {
      const request = joinPath(homeDir, "mount-standard.request");
      if (!existsSync(request) && !autoMountRequested) {
        const agent = herAgent() as { ctx?: unknown } | undefined;
        if (agent?.ctx !== undefined) {
          autoMountRequested = true;
          void writeFile(request, "auto\n", "utf8").catch(() => undefined);
          appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "standard-auto-request" });
        }
        return;
      }
      if (!existsSync(request)) return;
      void (async () => {
        try {
          await unlink(request);
        } catch {
          // 已经拿走了
        }
        const agent = herAgent() as { ctx?: unknown; session?: { append?: (type: string, data: unknown) => void } } | undefined;
        if (agent?.ctx === undefined) {
          appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "standard-mount-failed", why: "no-agent-ctx" });
          return;
        }
        const presets = (ctx as unknown as {
          get?: (name: string) => { mount?: (agentCtx: unknown, id: string) => Promise<unknown> } | undefined;
        }).get?.("agentPresets");
        if (typeof presets?.mount !== "function") {
          appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "standard-mount-failed", why: "no-agent-presets" });
          return;
        }
        try {
          const controller = (ctx as unknown as {
            get?: (name: string) => { resume?: (sessionId: string) => Promise<unknown> } | undefined;
          }).get?.("sessionController");
          if (typeof controller?.resume === "function" && config.sessionId !== undefined) {
            try {
              await controller.resume(config.sessionId);
              appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "controller-mounted" });
            } catch (error) {
              appendLog(homeDir, "host.ndjson", {
                ts: new Date().toISOString(),
                event: "controller-mount-failed",
                error: String(error).slice(0, 200),
              });
            }
          }
          const diagnose = await (presets as unknown as {
            resolve?: (id: string) => Promise<unknown>;
            list?: () => Promise<unknown>;
          }).resolve?.("standard");
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "standard-diagnose",
            info: JSON.stringify(diagnose).slice(0, 1200),
          });
          const result = await presets.mount(agent.ctx, "standard");
          agent.session?.append?.("agent-preset/selected", { agentPreset: "standard" });
          const tools = (agent.ctx as { get?: (name: string) => unknown }).get?.("tools") as
            | { definitions?: (scope: unknown) => Array<{ name?: string }> }
            | undefined;
          const names = typeof tools?.definitions === "function" ? tools.definitions(agent.ctx).map((d) => d.name ?? "") : [];
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "standard-mounted",
            result: JSON.stringify(result).slice(0, 200),
            tools: names.length,
            names: names.slice(0, 60),
          });
        } catch (error) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "standard-mount-failed",
            error: String(error).slice(0, 240),
          });
        }
      })();
    }, 5000);
    if (mountWatch !== undefined) stops.push(() => clearInterval(mountWatch));

    // 一次性回填：补记会话里的 user/message（扁平 content），不重复记 assistant。
    const backfillWatch = setInterval(() => {
      const request = joinPath(homeDir, "memory", ".ledger-backfill.request");
      if (!existsSync(request)) return;
      void (async () => {
        try {
          await unlink(request);
        } catch {
          // 已经拿走了
        }
        const agent = herAgent();
        const session = agent?.session as
          | { seq?: number; snapshotEvents?: (from: number, to: number) => ReadonlyArray<{ type?: string; data?: unknown }> }
          | undefined;
        if (session?.snapshotEvents === undefined || typeof session.seq !== "number") {
          appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "ledger-backfill-failed", why: "no-session" });
          return;
        }
        const events = session.snapshotEvents(0, session.seq);
        const ledger = joinPath(homeDir, "memory", "events.ndjson");
        let count = 0;
        for (const [seq, event] of events.entries()) {
          if (event.type !== "user/message") continue;
          const data = event.data as { content?: unknown; message?: { content?: unknown } } | undefined;
          const content = data?.message?.content ?? data?.content;
          if (!Array.isArray(content)) continue;
          const text = content
            .map((part) => {
              const item = part as { type?: string; text?: string };
              return item.type === "text" && typeof item.text === "string" ? item.text.trim() : "";
            })
            .filter(Boolean)
            .join("\n")
            .trim();
          if (text === "") continue;
          await appendEventSafe(
            nodeFileSystem,
            ledger,
            { now: new Date(), timezone: "Asia/Shanghai" },
            (id: string, ts: string) => ({
              v: 1,
              id,
              ts,
              type: "turn",
              data: { role: "user", text, source: "dsh", seq },
            }),
          ).catch(() => undefined);
          count += 1;
        }
        appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "ledger-backfilled", count });
      })();
    }, 5000);
    stops.push(() => clearInterval(backfillWatch));

    const dashboard = startDashboard({
      homeDir,
      port: config.life?.statusPort ?? 7788,
      ...(config.hostOverrides?.dashboardExtraRoutes === undefined
        ? {}
        : { extraRoutes: config.hostOverrides.dashboardExtraRoutes }),
      ...(config.hostOverrides?.dashboardHasChatTab === true ? { hasChatTab: true } : {}),
      token:
        config.life?.dashboardToken ??
        (() => { try { return readFileSync(joinPath(homeDir, "memory", ".dashboard-token"), "utf8").trim(); } catch { return ""; } })(),
      groups: () => [...allowedGroups],
      setGroups: (list: string[]) => setAllowedGroups(list),
      forceWake: async (note?: string) => {
        const now = new Date();
        const collapseState = await readCollapse(nodeFileSystem, homeDir).catch(() => null);
        if (collapseState !== null && collapseState.sleepUntil > now.getTime()) {
          const leftMin = Math.max(1, Math.ceil((collapseState.sleepUntil - now.getTime()) / 60_000));
          appendLog(homeDir, "host.ndjson", {
            ts: now.toISOString(),
            event: "force-wake-blocked",
            reason: "fainted",
            leftMin,
          });
          return { ok: false, error: `她正在晕厥中（预计还需约 ${leftMin} 分钟），晕厥期间不能强行唤醒。` };
        }
        const wasResting = isResting();
        const wasNight = isNightSleep(now);
        const prevState = wasResting ? "rest" : wasNight ? "night" : "awake";
        if (wasResting) {
          await unlink(restFile).catch(() => undefined);
        }
        if (wasNight) {
          await writeFile(
            forceAwakeFile,
            JSON.stringify({ until: now.getTime() + 60 * 60_000, at: now.getTime() }),
            "utf8",
          ).catch(() => undefined);
        }
        const target = herAgent() ?? (await resumeHer(true));
        if (target === undefined) {
          return { ok: false, error: "她的 DSH 会话暂时不可用，没唤醒成功。" };
        }
        resetBoredomIdle();
        markProactiveWake("force-wake");
        const cleanNote = (note ?? "").trim();
        const prefix =
          prevState === "night"
            ? "爸在网页上把睡着的我叫醒了。"
            : prevState === "rest"
              ? "爸在网页上把小憩中的我叫醒了。"
              : "爸在网页上叫了我一声。";
        const text = `（${prefix}${cleanNote === "" ? "" : "爸说：" + cleanNote}）`;
        target.followup({
          id: "force-wake-" + now.getTime().toString(36),
          role: "user",
          content: [{ type: "text", text }],
          source: { kind: "user" },
        });
        void flushQq();
        const starved = await allowanceDepleted();
        appendLog(homeDir, "host.ndjson", {
          ts: now.toISOString(),
          event: "force-wake",
          prevState,
          starved,
          note: cleanNote.slice(0, 60),
        });
        const stateLabel =
          prevState === "night" ? "已从夜睡中强行唤醒（1 小时内不自动回睡）" : prevState === "rest" ? "已结束小憩并唤醒" : "已发送唤醒消息";
        return {
          ok: true,
          message: starved
            ? readQuotaPoolSync() !== null
              ? `${stateLabel}（注意：当前额度池已见底，无法手动投喂，只能等额度池自动刷新）。`
              : `${stateLabel}（注意：今日额度已耗尽，如需正常对话请先投喂）。`
            : `${stateLabel}。`,
        };
      },
      voiceSession: async (
        action: "start" | "end",
        summary?: string,
        durationSec?: number,
        endedBy: "user" | "solaris" = "user",
        peer?: string,
        direction: "inbound" | "outbound" = "inbound",
      ) => {
        const formatPeer = (raw?: string): string => {
          const p = (raw ?? "").trim();
          if (p === "" || p === "对方") return "对方";
          if (isOwnerLabel(p)) return "爸";
          return p;
        };
        const peerLabel = formatPeer(peer);
        voiceCallActive = action === "start";
        if (action === "start") {
          const wokeFromRest = await interruptRest("voice-call-start");
          resetBoredomIdle();
          await touchInbound(nodeFileSystem, homeDir).catch(() => undefined);
          if (peerLabel === "爸") await fulfilTalkWants().catch(() => undefined);
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "voice-call-start",
            direction,
            peer: peerLabel,
            ...(wokeFromRest ? { interruptedRest: true } : {}),
          });
          const target = herAgent() ?? (await resumeHer(true));
          if (target === undefined) return { ok: true };
          if (pendingVoiceTurn !== null) {
            const prev = pendingVoiceTurn;
            pendingVoiceTurn = null;
            clearTimeout(prev.timer);
            prev.resolve("");
          }
          const callIntro =
            direction === "outbound"
              ? `你给${peerLabel}拨出的实时语音通话已经接通。`
              : `${peerLabel}打来了实时语音通话，已经接通。`;
          const prompt =
            (wokeFromRest ? `（刚才的小憩被打断，${callIntro}）\n` : `（${callIntro}）\n`) +
            "（直接输出要说出口的口语短句，不用 markdown 或代码块，不需要调用 qq_reply。）";
          const promptId = "voice-start-" + Date.now().toString(36);
          const promptPrefix = prompt.slice(0, 24);
          const replyPromise = new Promise<string>((resolve) => {
            const timer = setTimeout(() => {
              if (pendingVoiceTurn !== null && pendingVoiceTurn.timer === timer) {
                const chunks = pendingVoiceTurn.chunks;
                pendingVoiceTurn = null;
                resolve(chunks.join("\n").trim());
              }
            }, 25_000);
            timer.unref?.();
            pendingVoiceTurn = { promptId, promptPrefix, armed: false, chunks: [], streamedText: "", resolve, timer };
          });
          const startMsg = {
            id: promptId,
            role: "user" as const,
            content: [{ type: "text", text: prompt }],
            source: { kind: "user" as const },
          };
          if (herTurnActive && target.steer !== undefined) {
            target.steer(startMsg);
          } else {
            target.followup(startMsg);
          }
          const reply = await replyPromise;
          let emotion: Record<string, number> | undefined;
          try {
            emotion = JSON.parse(readFileSync(joinPath(homeDir, "emotion.json"), "utf8")) as Record<string, number>;
          } catch {
            emotion = undefined;
          }
          return { ok: true, reply, ...(emotion === undefined ? {} : { emotion }) };
        }
        if (pendingVoiceTurn !== null) {
          const pending = pendingVoiceTurn;
          pendingVoiceTurn = null;
          clearTimeout(pending.timer);
          pending.resolve("");
        }
        const durLabel =
          durationSec === undefined || durationSec < 60
            ? `${Math.max(1, durationSec ?? 1)} 秒`
            : `${Math.round(durationSec / 60)} 分钟`;
        const target = herAgent();
        const endText =
          endedBy === "solaris"
            ? `（我挂断了实时语音通话，通话时长约 ${durLabel}。）`
            : `（实时语音通话已挂断，通话时长约 ${durLabel}。）`;
        target?.followup({
          id: "voice-end-" + Date.now().toString(36),
          role: "user",
          content: [{ type: "text", text: endText }],
          source: { kind: "user" },
        });
        // 挂断实时语音通话后，把通话期间暂存的 QQ/微信消息补投出去
        void flushQq();
        void flushWechat();
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "voice-call-end",
          endedBy,
          ...(durationSec === undefined ? {} : { durationSec }),
          ...(summary ? { summaryChars: summary.length } : {}),
        });
        return { ok: true };
      },
      voiceIncoming: async (caller: string, windowTitle?: string) => {
        const callerLabel =
          isOwnerLabel(caller)
            ? "爸"
            : caller && caller !== "对方"
              ? caller
              : "有人";
        const wokeFromRest = await interruptRest("voice-call-incoming");
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "qq-call-incoming",
          caller: callerLabel,
          ...(windowTitle ? { window: windowTitle } : {}),
          ...(wokeFromRest ? { interruptedRest: true } : {}),
        });
        const target = herAgent() ?? (await resumeHer(true));
        if (target === undefined) return { ok: false };
        resetBoredomIdle();
        markProactiveWake("qq-call-incoming");
        target.followup({
          id: "voice-incoming-" + Date.now().toString(36),
          role: "user",
          content: [
            {
              type: "text",
              text:
                (wokeFromRest
                  ? `（小憩被 QQ 来电打断：${callerLabel}正在给你打 QQ 实时语音电话。）\n`
                  : `（QQ 来电响铃：${callerLabel}正在给你打 QQ 实时语音电话。）\n`) +
                '（可以调用 qq_call(action="answer") 接听，或 qq_call(action="reject") 拒接，也可以不操作让它自然响铃。）',
            },
          ],
          source: { kind: "user" },
        });
        return { ok: true };
      },
      voiceService: async (action: "status" | "start" | "stop") => {
        if (action === "status") {
          const st = await probeVoiceHealth();
          if (st.running) voiceServiceStartingUntil = 0;
          return {
            ok: true,
            running: st.running,
            starting: !st.running && Date.now() < voiceServiceStartingUntil,
            ...(st.engine ? { engine: st.engine } : {}),
          };
        }

        if (action === "stop") {
          voiceServiceStartingUntil = 0;
          await writeVoiceDesired(false);
          // Best-effort stop any active QQ call bridge first
          await new Promise<void>((resolve) => {
            const req = httpRequest(
              { hostname: "127.0.0.1", port: 7790, path: "/api/qq-call/stop", method: "POST", timeout: 1500 },
              (res) => {
                res.resume();
                res.on("end", () => resolve());
              },
            );
            req.on("timeout", () => { req.destroy(); resolve(); });
            req.on("error", () => resolve());
            req.end();
          });
          // Terminate both voice-sidecar (pythonw/python) and breeze-server.exe to release 100% VRAM
          await new Promise<void>((resolve) => {
            const psCmd =
              "Get-CimInstance Win32_Process -Filter \"Name='pythonw.exe' OR Name='python.exe' OR Name='breeze-server.exe'\" | " +
              "Where-Object { $_.CommandLine -like '*voice-sidecar*server.py*' -or $_.Name -eq 'breeze-server.exe' } | " +
              "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
            const child = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psCmd], {
              windowsHide: true,
              stdio: "ignore",
            });
            child.on("close", () => resolve());
            child.on("error", () => resolve());
          });
          appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "voice-service-stop" });
          return { ok: true, running: false, starting: false };
        }

        // action === "start"
        await writeVoiceDesired(true);
        const existing = await probeVoiceHealth();
        if (existing.running) {
          voiceServiceStartingUntil = 0;
          return { ok: true, running: true, starting: false, ...(existing.engine ? { engine: existing.engine } : {}) };
        }
        launchVoiceSidecar();
        appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "voice-service-start" });
        return { ok: true, running: false, starting: true };
      },
      seeNowService:
        config.hostOverrides?.seeNowService ??
        (async (action: "status" | "on" | "off") => {
        const dshHome = process.env.DSH_HOME || joinPath(homedir(), ".dsh");
        const cfgPath = joinPath(dshHome, "see-now.json");
        const readSeeNowCfg = (): Record<string, unknown> => {
          try {
            const raw = readFileSync(cfgPath, "utf8").replace(/^\uFEFF/, "");
            const parsed = JSON.parse(raw) as unknown;
            return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : {};
          } catch {
            return {};
          }
        };
        type SeenowCmdLike = {
          name?: string;
          handler?: (inv: { rawInput: string; agent: unknown }) => unknown | Promise<unknown>;
        };
        const findSeenowCommand = (): SeenowCmdLike | null => {
          try {
            const rawCtx = ctx as unknown as {
              get?: (k: string) => unknown;
              commands?: unknown;
            };
            const cmds = (typeof rawCtx.get === "function" ? rawCtx.get("commands") : undefined) ?? rawCtx.commands;
            if (!cmds || typeof cmds !== "object") return null;
            const c = cmds as {
              get?: (name: string) => SeenowCmdLike | undefined;
              list?: () => SeenowCmdLike[];
            };
            if (typeof c.get === "function") {
              const found = c.get("seenow");
              if (found && typeof found.handler === "function") return found;
            }
            if (typeof c.list === "function") {
              const found = c.list().find((item) => item?.name === "seenow");
              if (found && typeof found.handler === "function") return found;
            }
          } catch {
            // commands service unavailable
          }
          return null;
        };

        const cmd = findSeenowCommand();
        const loaded = cmd !== null;
        if (action === "status") {
          const cfg = readSeeNowCfg();
          return { ok: true, enabled: cfg.enabled !== false, loaded };
        }

        const want = action === "on";
        let live = false;
        if (!want && cmd?.handler) {
          try {
            await cmd.handler({ rawInput: "off", agent: herAgent() ?? null });
            live = true;
          } catch {
            live = false;
          }
        }
        try {
          const prev = readSeeNowCfg();
          await mkdir(dshHome, { recursive: true });
          await writeFile(cfgPath, JSON.stringify({ ...prev, enabled: want }, null, 2) + "\n", "utf8");
        } catch (err) {
          return { ok: false, enabled: want, loaded, live, error: String(err).slice(0, 160) };
        }
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "see-now-toggle",
          enabled: want,
          loaded,
          live,
        });
        return { ok: true, enabled: want, loaded, live };
      }),
      voiceTurn: async (
        text: string,
        rawSpeaker = "对方",
        mode: "call" | "message" = "message",
        onDelta?: (delta: string) => void,
      ) => {
        const speaker =
          isOwnerLabel(rawSpeaker)
            ? "爸"
            : rawSpeaker.trim() || "对方";
        const target = herAgent() ?? (await resumeHer(true));
        if (target === undefined) {
          return { ok: false, error: "她的 DSH 会话暂时不可用" };
        }
        if (pendingVoiceTurn !== null) {
          const prev = pendingVoiceTurn;
          pendingVoiceTurn = null;
          clearTimeout(prev.timer);
          prev.resolve("");
        }
        await touchInbound(nodeFileSystem, homeDir).catch(() => undefined);
        const isHeartbeat = text.startsWith("__call_heartbeat__:");
        if (speaker === "爸" && !isHeartbeat) await fulfilTalkWants().catch(() => undefined);
        resetBoredomIdle();
        const voiceThread = "voice:" + speaker;
        const prior = priorOf(voiceThread, 4);
        const channel = mode === "call" ? "实时语音通话" : "语音消息";
        let prompt: string;
        if (isHeartbeat) {
          const [, silentRaw, totalRaw] = text.split(":");
          const silentSec = Number(silentRaw) || 15;
          const totalSec = Number(totalRaw) || silentSec;
          const totalLabel = totalSec < 60 ? `${totalSec} 秒` : `${Math.floor(totalSec / 60)} 分 ${totalSec % 60} 秒`;
          prompt =
            `（实时语音通话心跳：通话已进行 ${totalLabel}，距离上一句已安静约 ${silentSec} 秒。）\n` +
            "（要开口就输出口语短句；不出声就只回复 [沉默]；要挂断通话就在回复末尾加上 [挂断]，不用 markdown 或代码块，不需要调用 qq_reply。）";
        } else {
          void appraiseContext({
            channel,
            speaker,
            text,
            prior,
            addressed: true,
            gapMinutes: gapOf(prior),
          }).catch(() => null);
          rememberThreadUser(voiceThread, speaker, text, Date.now());
          const header = mode === "call" ? `（实时语音通话中，${speaker}说：${text}）` : `（语音消息里，${speaker}说：${text}）`;
          prompt =
            `${header}\n` +
            "（直接输出要说出口的口语短句，不用 markdown 或代码块，不需要调用 qq_reply。）";
        }
        const promptId = "voice-" + Date.now().toString(36);
        const promptPrefix = prompt.slice(0, 24);
        const replyPromise = new Promise<string>((resolve) => {
          const timer = setTimeout(() => {
            if (pendingVoiceTurn !== null && pendingVoiceTurn.timer === timer) {
              const chunks = pendingVoiceTurn.chunks;
              pendingVoiceTurn = null;
              resolve(chunks.join("\n").trim());
            }
          }, 35_000);
          timer.unref?.();
          pendingVoiceTurn = {
            promptId,
            promptPrefix,
            armed: false,
            chunks: [],
            streamedText: "",
            ...(onDelta === undefined ? {} : { onDelta }),
            resolve,
            timer,
          };
        });
        const msg = {
          id: promptId,
          role: "user" as const,
          content: [{ type: "text", text: prompt }],
          source: { kind: "user" as const },
        };
        if (herTurnActive && target.steer !== undefined) {
          target.steer(msg);
        } else {
          target.followup(msg);
        }
        const reply = await replyPromise;
        let emotion: Record<string, number> | undefined;
        try {
          emotion = JSON.parse(readFileSync(joinPath(homeDir, "emotion.json"), "utf8")) as Record<string, number>;
        } catch {
          emotion = undefined;
        }
        return { ok: true, reply, ...(emotion === undefined ? {} : { emotion }) };
      },
      prompt: () => ({
        persona: personaCache ?? "",
        state: statePromptSnapshot === "" ? buildStatePrompt() : statePromptSnapshot,
      }),
      runtime: () => {
        const qqNow = bridge?.connected() ?? false;
        if (qqNow) lastQqConnectedAt = Date.now();
        return {
        qqConnected: qqNow,
        qqLoginOk: qqLoginAt > 0 ? qqLoginOk : null,
        qqLoginReason,
        qqLoginUserId,
        qqReconnecting: !qqNow && lastQqConnectedAt > 0 && Date.now() - lastQqConnectedAt < 10_000,
        wechatConnected,
        wechatLoginOk,
        wechatLoginReason,
        wechatSelfId,
        wechatReconnecting: !wechatConnected && lastWechatConnectedAt > 0 && Date.now() - lastWechatConnectedAt < 10_000,
        pendingWechat: pendingWechat.length,
        pendingQq: pendingQq.length,
        pendingFeel: pendingFeelAt > 0,
        lastWake: (() => { try { return Number(readFileSync(joinPath(homeDir, "memory", ".last-wake"), "utf8").trim()) || 0; } catch { return 0; } })(),
        groups: [...groupBuf.entries()].map(([id, buf]) => ({ id, lines: buf.lines.length, images: buf.images.length })),
        observation:
          lastObservedAt > 0 && Date.now() - lastObservedAt < 10 * 60_000
            ? {
                at: lastObservedAt,
                app: lastObservedApp,
                title: lastObservedTitle,
                note: lastObservedNote,
              }
            : null,
        };
      },
    });
    stops.push(dashboard.stop);
    appendLog(homeDir, "host.ndjson", { ts: new Date().toISOString(), event: "dashboard-started", port: dashboard.port });
    const reflectHandle = applyReflect(ctx as never, { homeDir, log: shouldLog, refreshMs: config.reflect?.refreshMs });
    if (typeof reflectHandle.dispose === "function") stops.push(reflectHandle.dispose);
    stops.push(() => {
      wechatHandle?.stop();
      wechatHandle = null;
    });
    // reflect 模式也需要注册 agent/pre-step：负责每轮第 1 步追加实时情绪/身体刻度、
    // 当前说话人档案卡与高阈值被动记忆闪回（此前仅写在 reflect 早退之后，导致生产与 Antigravity 都未生效）。
    let reflectLastPersonaLoadedAt = 0;
    observePreStep(ctx, async (payload: PreStepPayload, next: PreStepNext) => {
      const preSessionId = resolveSessionId(payload);
      const prePinned =
        config.sessionId !== undefined &&
        preSessionId.replace(/^session-/, "") === config.sessionId.replace(/^session-/, "");
      const isHerPreStep = hers.has(preSessionId) || prePinned;
      if (isHerPreStep) {
        try {
          if (personaCache === null || Date.now() - reflectLastPersonaLoadedAt > 30 * 60_000) {
            const fresh = await loadHome(homeDir);
            personaCache = fresh.persona;
            capabilityTier = fresh.tier;
            reflectLastPersonaLoadedAt = Date.now();
          }
        } catch {
          // 读不到就沿用旧人格，不阻塞回合
        }
      }

      const decision = await next();

      if (
        isHerPreStep &&
        (payload.step === undefined || payload.step === 1) &&
        typeof decision === "object" &&
        decision !== null &&
        Array.isArray((decision as { messages?: unknown[] }).messages)
      ) {
        let dynamicState = buildDynamicStatePrompt();
        const preMessages = Array.isArray(payload.messages) ? payload.messages : [];
        const preText = lastUserText(preMessages);
        try {
          const speaker = parseInboundSpeaker(preText);
          if (speaker !== null) {
            const entities = await readEntities(nodeFileSystem, homeDir).catch(() => []);
            const entity = matchSpeakerEntity(entities, speaker);
            const warmthKey = entity?.preferred ?? speaker.label;
            const warmth = await readWarmth(nodeFileSystem, homeDir, warmthKey).catch(() => undefined);
            const candidateThreads = [
              ...(speaker.id !== undefined && speaker.id !== "" ? [`${speaker.platform}:${speaker.id}`] : []),
              ...(entity?.identity?.qq !== undefined ? [`qq:${entity.identity.qq}`] : []),
              ...(entity?.accounts ?? []).map((a) => `${a.platform}:${a.id}`),
              ...(entity?.preferred ? [entity.preferred] : []),
              speaker.label,
            ];
            let impressions: string[] = [];
            for (const t of candidateThreads) {
              const imp = await readImpression(nodeFileSystem, homeDir, t).catch(() => null);
              if (imp !== null) {
                const lines = imp
                  .split(/\r?\n/)
                  .map((line) => line.trim())
                  .filter((line) => line !== "");
                if (lines.length > 0) {
                  impressions = lines;
                  break;
                }
              }
            }
            const card = formatSpeakerCard({
              speaker,
              ...(entity === undefined ? {} : { entity }),
              ...(warmth === undefined ? {} : { warmthText: describeWarmth(warmth) }),
              ...(impressions.length === 0 ? {} : { impressions }),
            });
            dynamicState = dynamicState === "" ? card : dynamicState + "\n" + card;
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "speaker-card-injected",
              platform: speaker.platform,
              id: speaker.id ?? null,
              label: speaker.label,
              preferred: entity?.preferred ?? null,
            });
          }
        } catch {
          // 说话人档案卡失败不影响主流程
        }
        try {
          const extracted = extractUserUtterance(preText);
          if (extracted !== null) {
            const flashed = await flashMemories(homeDir, extracted.utterance, {
              allowSemantic: !extracted.isVoiceCall,
              limit: 2,
            });
            if (flashed.length > 0) {
              const flashLines = flashed.map((h) => {
                const label = h.title ? h.title : h.time;
                return `- [${h.ref}] ${label}：${h.excerpt}`;
              });
              const block =
                "【顺带浮出来的旧事（仅供参考，要看全文可调 read_memory(ref)）】\n" +
                flashLines.join("\n");
              dynamicState = dynamicState === "" ? block : dynamicState + "\n" + block;
              appendLog(homeDir, "host.ndjson", {
                ts: new Date().toISOString(),
                event: "memory-flash",
                query: extracted.utterance.slice(0, 40),
                count: flashed.length,
                refs: flashed.map((h) => h.ref),
                scores: flashed.map((h) => Number(h.score.toFixed(2))),
                voice: extracted.isVoiceCall,
              });
            }
          }
        } catch {
          // 被动闪回失败不影响主流程
        }
        if (dynamicState !== "") {
          const msgs = (decision as { messages: unknown[] }).messages;
          const alreadyInjected = msgs.some(
            (m) => typeof m === "object" && m !== null && (m as { source?: { kind?: string } }).source?.kind === "solaris-state",
          );
          if (!alreadyInjected) {
            msgs.push({
              id: "solaris-state-" + Date.now().toString(36),
              role: "user",
              content: [{ type: "text", text: dynamicState }],
              source: { kind: "solaris-state" },
            });
          }
        }
      }

      if (isHerPreStep) {
        void recordSessionTurns().catch(() => undefined);
      }

      return decision;
    });

    // reflect 模式在这里就返回了；微信必须在返回前排到微任务里。
    // startWechat 是函数声明，会提升，不会 TDZ。
    queueMicrotask(() => {
      void startWechat().catch((error: unknown) => {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "wechat-start-failed",
          error: String(error).slice(0, 200),
        });
      });
    });
    return mind;
  }


  // ---- 她自己的嘴：不借 agent loop 也能说话 ---------------------------
  const hostCtx = ctx as unknown as {
    llm?: HostLlm;
    agentDefaultModel?: { currentSelection(): ModelSelection };
    attachments?: {
      admitPromptContent: (
        parts: Array<Record<string, unknown>>,
      ) => Promise<Array<Record<string, unknown>>>;
    };
  };

  const readSelection = (): ModelSelection => {
    const override = config.model;
    if (override?.provider !== undefined && override.model !== undefined) {
      return { provider: override.provider, model: override.model };
    }
    const current = hostCtx.agentDefaultModel?.currentSelection();
    return current ?? { provider: "deepseek-account", model: "deepseek-flash" };
  };

  const buildLlm = (): HostLlmPort | null =>
    hostCtx.llm === undefined
      ? null
      : new HostLlmPort({
          llm: hostCtx.llm,
          selection: readSelection,
          admitImages: async (images) => {
            const store = hostCtx.attachments;
            if (store === undefined) throw new Error("宿主没有附件库");
            return store.admitPromptContent(
              images.map((image) => ({
                type: "image",
                data: image.data,
                ...(image.mediaType === undefined ? {} : { mediaType: image.mediaType }),
                ...(image.name === undefined ? {} : { name: image.name }),
              })),
            );
          },
        });

  // ---- QQ 端口：她连出去见 NapCat，不开入站端口 -----------------------
  const mouth = new MouthQueue({ maxPending: 8 });
  let qqHandle: ClientHandle | null = null;
  /** 她上次主动开口是什么时候。null = 还没说过。 */
  let lastSpokeAt: Date | null = null;
  /** 当前实例的 id，锁要用。 */
  let instanceId = "";

  /**
   * 她主动开口。
   *
   * 不是定时问候，是**憋不住**：一件事在心里压了至少一天，
   * 跟爸够近，而且上次开口不是刚说过的。
   *
   * 说什么也由她自己定——我们只把"你有件事"告诉她。
   */
  /**
   * 补历史：她不在的时候，爸说过的话。
   *
   * 断线八小时，这八小时里的话她一个字都不知道——那段时间就等于不存在。
   * 连回来先捞一次，写成她自己的一条记忆（进检索池），不逐条回。
   */
  const backfill = async (): Promise<void> => {
    if (qqHandle === null) return;
    const bindings = await readBindings(nodeFileSystem, homeDir);
    const fatherQq = fatherAccountsOf(bindings, "qq")[0];
    if (fatherQq === undefined) return;

    const since = await lastInboundAt(nodeFileSystem, homeDir);
    if (since === null) {
      // 第一次跑（或旧状态没这个字段）：从"现在"开始记，不补陈年旧账
      await touchInbound(nodeFileSystem, homeDir).catch((error: unknown) => {
        appendLog(homeDir, "qq.ndjson", {
          ts: new Date().toISOString(),
          event: "inbound-init-failed",
          message: error instanceof Error ? error.message : String(error),
        });
      });
      appendLog(homeDir, "qq.ndjson", { ts: new Date().toISOString(), event: "inbound-init" });
      return;
    }

    try {
      const names = new Map<string, string>([[fatherQq, "爸"]]);
      try {
        const listed = (await qqHandle.call("get_friend_list", {})) as {
          data?: Array<{ user_id?: number | string; nickname?: string; remark?: string }>;
        };
        for (const friend of listed.data ?? []) {
          const id = friend.user_id === undefined ? "" : String(friend.user_id);
          if (id === "") continue;
          const label = (friend.remark ?? "").trim() || (friend.nickname ?? "").trim() || id;
          names.set(id, label);
          if (names.size >= 30) break;
        }
      } catch {
        // 好友列表拿不到就只补爸
      }

      const archive: string[] = [];
      for (const [friendId, label] of names) {
        try {
          const response = (await qqHandle.call("get_friend_msg_history", {
            user_id: Number(friendId),
            count: 20,
          })) as { data?: { messages?: unknown[] } };
          const raw = Array.isArray(response.data?.messages) ? response.data.messages : [];
          const missed = filterMissed(raw as never[], { sinceMs: since, fromUserId: friendId });
          const lines = missed.slice(-6).map((message) => `- ${message.text.replace(/\s+/g, " ").slice(0, 80)}`);
          if (lines.length > 0) archive.push(`【${label}】\n${lines.join("\n")}`);
        } catch {
          // 单个好友查不到就跳过
        }
      }
      if (archive.length === 0) return;

      await rememberAway(
        nodeFileSystem,
        homeDir,
        "我不在的时候，QQ 上错过了这些消息（没有重新投递，只是存档）：\n" + archive.join("\n"),
      );
      appendLog(homeDir, "qq.ndjson", {
        ts: new Date().toISOString(),
        event: "backfill",
        friends: archive.length,
      });
    } catch (error) {
      appendLog(homeDir, "qq.ndjson", {
        ts: new Date().toISOString(),
        event: "backfill-failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const maybeSpeak = async (): Promise<void> => {
    if (await halted()) return;
    if (qqHandle === null || !qqHandle.connected()) return;

    const port = buildLlm();
    if (port === null) return;

    const bindings = await readBindings(nodeFileSystem, homeDir);
    const fatherQq = fatherAccountsOf(bindings, "qq")[0];
    if (fatherQq === undefined) return;

    // 每天给"想要"催老一次
    const aged = await ageWants(nodeFileSystem, homeDir, new Date());
    const need = mostUrgent(aged.needs);
    if (need === null) return;

    const warmth = await readWarmth(nodeFileSystem, homeDir, "father");
    const decision = decideToSpeak({
      need,
      warmth,
      lastSpokeAt,
      now: new Date(),
      sulking: isSulking(await readMood(nodeFileSystem, homeDir)),
    });
    if (!decision.speak) return;

    const thread = `qq:${fatherQq}`;
    const answer = await mouth.enqueue({
      label: `proactive:${thread}`,
      run: () =>
        converse(nodeFileSystem, {
          homeDir,
          llm: port,
          input: { text: "（他没说话。你自己想说的。）", thread, person: FATHER, source: "self" },
          // 半夜就告诉她"这会儿爸多半睡了"——说不说她自己定，我们不替她静音
          situation:
            new Date().getHours() >= QUIET_START_HOUR || new Date().getHours() < QUIET_END_HOUR
              ? `${proactiveSituation(need)}\n${quietSituation()}`
              : proactiveSituation(need),
          principles: [],
        }),
    });

    if (answer === undefined || answer.silent) return;

    if (qqHandle.sendPrivate(fatherQq, answer.reply)) {
      lastSpokeAt = new Date();
      await dropWant(nodeFileSystem, homeDir, need.what);
      appendLog(homeDir, "qq.ndjson", {
        ts: new Date().toISOString(),
        event: "proactive",
        need: need.what,
        days: need.unmet_days,
      });
    }
  };

  /**
   * 写日记。
   *
   * 只在晚上写今天的，或者第二天补昨天的——中午写今天的等于写半篇。
   * 写不写是她的决定：她说"无"就是不想写。
   */
  /**
   * 做梦：夜里、安静、今天还没做过。
   *
   * 和日记分开：日记是记账（发生了什么事），梦是**消化**（那些事让我松了一点）。
   */
  const maybeWriteDiary = async (): Promise<void> => {
    const port = buildLlm();
    if (port === null) return;

    const now = new Date();
    const today = isoZoned(now, "Asia/Shanghai").slice(0, 10);
    const day = await pendingDiaryDay(nodeFileSystem, homeDir, now);
    if (day === null) return;

    // 今天的日子还没过完，晚上再写
    if (day === today && now.getHours() < 22) return;

    const result = await writeDiary(nodeFileSystem, { homeDir, llm: port, day });
    appendLog(homeDir, "diary.ndjson", {
      ts: new Date().toISOString(),
      day,
      written: result.written,
      reason: result.reason,
      text: result.text ?? null,
    });
  };

  /** 心跳里的情绪维护：淡下去、判孤独。 */
  const settleFeelings = async (): Promise<void> => {
    try {
      await settleMood(nodeFileSystem, homeDir);
      await feelLonelyIfQuiet(nodeFileSystem, homeDir, 6);
    } catch (error) {
      appendLog(homeDir, "life-errors.ndjson", {
        ts: new Date().toISOString(),
        message: "情绪维护失败：" + String(error),
      });
    }
  };

  /** 微信私聊：sidecar 投进来，回复走 wechat_reply。 */
  async function startWechat(): Promise<void> {
    let wx = config.wechat;
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wechat-start",
      hasConfig: wx !== undefined,
    });
    if (wx?.enabled !== true) {
      // DSH 的配置在进程启动时就固化了；微信部署信息单独放家里，改完不用重启 DSH。
      try {
        wx = JSON.parse(await readFile(`${homeDir}/wechat.json`, "utf8")) as NonNullable<
          typeof config.wechat
        >;
      } catch (error) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "wechat-config-failed",
          error: String(error).slice(0, 200),
        });
        return;
      }
    }
    if (wx?.enabled !== true || wx.url === undefined || wx.url === "") return;
    wechatRuntimeConfig = wx;
    wechatHandle = connectWechat({
      url: wx.url,
      ...(wx.token === undefined ? {} : { token: wx.token }),
      // 手机 UI 自动化一次发送可能超过 20 秒；太短会被她的重试打成两条
      ackTimeoutMs: 120_000,
      onLog: (entry) => appendLog(homeDir, "wechat.ndjson", entry),
      onStatus: (status) => {
        wechatConnected = status.connected;
        wechatLoginOk = status.loginOk;
        wechatLoginReason = status.reason ?? "";
        wechatSelfId = status.selfId ?? "";
        if (status.connected) lastWechatConnectedAt = Date.now();
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "wechat-status",
          connected: status.connected,
          loginOk: status.loginOk,
          selfId: status.selfId,
        });
      },
      onFriendRequest: async (request) => {
        // sidecar 重连会补发未处理的好友请求；同一 flag 只叫醒一次
        if (pendingWechatFriendRequests.has(request.flag)) return;
        pendingWechatFriendRequests.set(request.flag, { ...request, at: Date.now() });
        if (pendingWechatFriendRequests.size > 5) {
          const oldest = [...pendingWechatFriendRequests.entries()].sort(
            (a, b) => a[1].at - b[1].at,
          )[0];
          if (oldest !== undefined && oldest[0] !== request.flag) {
            pendingWechatFriendRequests.delete(oldest[0]);
          }
        }
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "wechat-friend-request",
          userId: request.userId,
          nickname: request.nickname,
          comment: request.comment.slice(0, 80),
        });
        const target = await resumeHer().catch(() => undefined);
        if (target === undefined) return;
        markProactiveWake("wechat-friend-request");
        target.followup({
          id: "wechat-friend-request-" + Date.now().toString(36),
          role: "user",
          content: [
            {
              type: "text",
              text:
                "（微信上有人申请加好友：" +
                (request.nickname ?? request.userId) +
                "（微信 " +
                request.userId +
                "）" +
                (request.comment === "" ? "" : "，附言：" + request.comment.slice(0, 120)) +
                "。如果这是已经认识的人（比如爸说这是姑姑），用 edit_profile(action=merge, who=微信显示名, other=已有的人名) 合并档案。要加就用 accept_friend，不加就用 reject_friend。）",
            },
          ],
          source: { kind: "user" },
        });
      },
      onHistory: async (history: WechatHistory) => {
        const lines = history.messages.slice(-80).map((message) => {
          const where =
            message.kind === "group"
              ? "群「" + (message.roomName ?? message.roomId ?? "?") + "」"
              : "";
          const when = isoZoned(new Date(message.ts), "Asia/Shanghai").slice(5, 16);
          return when + " " + where + message.senderName + "：" + message.content.replace(/\n/g, " ").slice(0, 200);
        });
        if (lines.length === 0) return;
        await rememberAway(
          nodeFileSystem,
          homeDir,
          "我不在的时候，微信上错过了这些消息（没有重新投递，只是存档）：\n" + lines.join("\n"),
        );
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "wechat-history-archived",
          count: history.messages.length,
          since: history.since,
          until: history.until,
        });
      },
      onMessage: async (message) => {
        const inboundSeq = ++privateInboundSeq;
        if (await halted()) return;
        if (message.kind === "group") {
          await handleWechatGroup(message, inboundSeq);
          return;
        }
        await touchInbound(nodeFileSystem, homeDir).catch(() => undefined);
        lastInboundChannel = "wechat";
        lastWechatThread = { sender: message.sender, senderName: message.senderName };
        const bindings = await readBindings(nodeFileSystem, homeDir);
        const who = whoIs(bindings, "wechat", message.sender);
        const entities = await readEntities(nodeFileSystem, homeDir).catch(() => []);
        const display = (message.senderName ?? "").trim();
        const knownEntity =
          display === ""
            ? undefined
            : entities.find(
                (entity) =>
                  entity.id !== "entity:self" &&
                  (entity.preferred === display ||
                    entity.names.includes(display) ||
                    (entity.accounts ?? []).some(
                      (account) =>
                        (account.platform === "wechat" && account.id === message.sender) ||
                        (account.nickname ?? "").trim() === display,
                    )),
              );
        const bound = who.role !== "stranger" || knownEntity !== undefined;
        const name =
          who.role === "father"
            ? "爸"
            : knownEntity?.preferred ?? message.senderName;
        const unboundNote =
          bound || message.sender === ""
            ? ""
            : "\n（wxid：" +
              message.sender +
              "，还没绑定。如果认识，就用 edit_profile 把微信账号绑到对应的人。）";
        rememberWechatSender(message.sender, message.senderName || name || null, true);
        const allImageRefs = imagePrefs.private
          ? message.images.map((path) => ({ url: path, file: path }))
          : [];
        for (let index = 0; index < allImageRefs.length; index += 1) {
          const ref = allImageRefs[index]!;
          recentImages.push({
            url: ref.url,
            thread: "wechat:" + message.sender,
            label: name,
            token: imageToken(index),
            at: Date.now(),
            ...(ref.file === undefined ? {} : { file: ref.file }),
          });
        }
        if (allImageRefs.length > 0) {
          if (recentImages.length > 30) recentImages.splice(0, recentImages.length - 30);
          persistRecentImages();
        }
        const imageRefs = allImageRefs.slice(0, MAX_MESSAGE_IMAGES);
        const extraImageRefs = allImageRefs.slice(MAX_MESSAGE_IMAGES);
        const imageTokens = allImageRefs.map((_, index) => imageToken(index));
        let displayText = message.text;
        for (const token of imageTokens) {
          displayText = displayText.replace("[图片]", "[" + token + "]");
        }
        for (const token of imageTokens) {
          if (!displayText.includes("[" + token + "]")) displayText += " [" + token + "]";
        }
        const imageNoteParts = extraImageRefs.map(
          (ref, index) => imageTokens[MAX_MESSAGE_IMAGES + index] + "：地址：" + ref.url,
        );
        const imageNote =
          !imagePrefs.private && message.images.length > 0
            ? "\n（收图关了，图片没有给我。）"
            : imageNoteParts.length > 0
              ? "\n" + imageNoteParts.join("\n")
              : "";
        const wechatThread = "wechat:" + message.sender;
        const prior = priorOf(wechatThread, 4);
        const context: AppraisalContext = {
          channel: "微信私聊",
          speaker: name,
          text: displayText,
          prior,
          addressed: true,
          gapMinutes: gapOf(prior),
          images: imageRefs.map((ref) => ref.url),
          imageFiles: imageRefs.map((ref) => ref.file ?? ""),
        };
        bufferWechatPrivate(
          message.sender,
          name,
          displayText,
          unboundNote + imageNote,
          inboundSeq,
          context,
          imageRefs,
        );
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "wechat-inbound",
          sender: message.sender,
          name: message.senderName,
          bound,
          chars: message.text.length,
          buffered: true,
        });
        return;
      },
    });
    appendLog(homeDir, "host.ndjson", {
      ts: new Date().toISOString(),
      event: "wechat-bridge-start",
      url: wx.url,
    });
  }

  const startQq = (): void => {
    const qq = config.qq;
    if (qq?.enabled !== true || qq.url === undefined || qq.url === "") return;

    const port = buildLlm();
    if (port === null) {
      appendLog(homeDir, "qq.ndjson", {
        ts: new Date().toISOString(),
        event: "skipped",
        reason: "没有 llm 服务，她张不了嘴",
      });
      return;
    }

    const groupPolicy = {
      allowlist: qq.groups ?? [],
    };

    qqHandle = connect({
      url: qq.url,
      ...(qq.token === undefined ? {} : { token: qq.token }),
      onLog: (entry) => appendLog(homeDir, "qq.ndjson", entry),
      onConnected: async () => {
        await backfill();
      },

      onMessage: async (message) => {
        if (await halted()) {
          appendLog(homeDir, "qq.ndjson", {
            ts: new Date().toISOString(),
            event: "ignored",
            reason: "急停中",
            thread: threadOf(message),
          });
          return null;
        }
        lastInboundChannel = "qq";
        const bindings = await readBindings(nodeFileSystem, homeDir);
        await touchInbound(nodeFileSystem, homeDir).catch(() => undefined);
        const who = whoIs(bindings, "qq", message.userId);
        const fromFather = who.role === "father";

        // 群：这里只决定"叫不叫醒她"。回不回由她自己定。
        let situation: string | undefined;

        if (message.kind === "group") {
          const allowed = isGroupAllowed(groupPolicy, message.groupId);

          const wake = decideGroupWake({
            kind: "group",
            groupId: message.groupId,
            mentionedSelf: message.mentionedSelf,
            fromFather,
            policy: groupPolicy,
            proactiveAvailable: allowed,
          });

          if (!wake.wake) {
            appendLog(homeDir, "qq.ndjson", {
              ts: new Date().toISOString(),
              event: "ignored",
              reason: wake.reason,
              thread: threadOf(message),
              userId: message.userId,
            });
            return null;
          }

          situation = groupSituation({
            proactive: wake.proactive,
            mentioned: message.mentionedSelf,
            speaker: message.nickname,
          });
        } else if (who.role === "stranger") {
          // 私聊是**完全开放**的：谁跟她说话，她都能回。
          // 我们只记一笔（谁来过），不拦——怎么应对是她的判断，不是我们的闸门。
          appendFile(
            `${homeDir}/visitors.log`,
            `${JSON.stringify({
              ts: new Date().toISOString(),
              channel: "qq",
              userId: message.userId,
              nickname: message.nickname,
              preview: message.text.slice(0, 80),
            })}\n`,
          ).catch(() => undefined);
        }

        // 先把图弄到手；弄不到才告诉她看不见
        const incomingImages =
          message.imageSources.length === 0 ? [] : await loadImages(message.imageSources);

        if (message.images > 0 && incomingImages.length === 0) {
          const hint =
            message.images === 1
              ? "这条消息里有张图，我看不到内容。想知道是什么就问他。"
              : "这条消息里有 " + message.images + " 张图，我看不到内容。想知道就问他。";
          situation = situation === undefined ? hint : `${situation}\n${hint}`;
        }

        // 她住在这台电脑里：机器累不累，她感觉得到
        const hostLine = describeHost({
          memoryUsed: 1 - freemem() / totalmem(),
          uptimeHours: osUptime() / 3600,
        });

        const principles = forPrompt(await readPrinciples(nodeFileSystem, homeDir));
        const stickers = await listStickers(nodeFileSystem, homeDir);

        // 她给这个人攒的印象：只读，不替她写
        const impressionText = await readImpression(
          nodeFileSystem,
          homeDir,
          threadOf(message),
        );
        const impressions =
          impressionText === null
            ? []
            : impressionText
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter((line) => line !== "");

        const person: PersonaPerson =
          who.role === "father"
            ? { ...FATHER, ...(impressions.length === 0 ? {} : { impressions }) }
            : await (async () => {
                // 不是爸，就是"见过的人"。每见一次记一笔。
                const shownName =
                  message.kind === "group"
                    ? (message.card ?? message.nickname)
                    : message.nickname;
                const met = await meet(nodeFileSystem, homeDir, {
                  channel: "qq",
                  externalId: message.userId,
                  nickname: message.nickname,
                  ...(shownName === null ? {} : { name: shownName }),
                  where:
                    message.kind === "group" ? `group:${message.groupId}` : "private",
                  at: new Date().toISOString(),
                });

                if (met.becameAcquaintance) {
                  appendLog(homeDir, "qq.ndjson", {
                    ts: new Date().toISOString(),
                    event: "acquaintance",
                    who: message.userId,
                    nickname: message.nickname,
                    times: met.record?.times ?? 0,
                  });
                }

                const note = describePerson(met.record);

                return {
                  uin: message.userId,
                  ...(impressions.length === 0 ? {} : { impressions }),
                  ...(met.record === undefined ? {} : { times: met.record.times }),
                  name:
                    shownName ??
                    nameIn(
                      met.record,
                      message.kind === "group" ? `group:${message.groupId}` : "private",
                      message.userId,
                    ),
                  relation: met.relation,
                  ...(note === null ? {} : { note }),

                } satisfies PersonaPerson;
              })();

        if (skippedObservation) {
          situation =
            situation === undefined
              ? skippedObservationLine()
              : `${situation}\n${skippedObservationLine()}`;
        }

        if (hostLine !== null) {
          situation = situation === undefined ? hostLine : `${situation}
${hostLine}`;
        }

        const answer = await mouth.enqueue({
          label: threadOf(message),
          run: async () => {
            try {
              return await converse(nodeFileSystem, {
                homeDir,
                llm: port,
                input: {
                  text: message.text,
                  thread: threadOf(message),
                  person,
                  source: who.role === "father" ? "father" : "foreign",
                },
                ...(situation === undefined ? {} : { situation }),
                ...(incomingImages.length === 0 ? {} : { images: incomingImages }),
                ...(stickers.length === 0 ? {} : { stickers }),
                principles,
                ...(config.maxTokens === undefined ? {} : { maxTokens: config.maxTokens }),
                historyLimit: 6,
                budget: {
                  dailyCalls: config.budget?.dailyCalls ?? 400,
                  dailyTokens: config.budget?.dailyTokens ?? 2_000_000,
                },
              });
            } catch (error) {
              // 饿到说不出话：这要是只进日志，她永远学不会。
              // 记成她自己的经历，下次检索得到——因果自己长出来，不是我们教。
              if (error instanceof Error && error.name === "BudgetExhaustedError") {
                void recordStarved(nodeFileSystem, {
                  homeDir,
                  thread: threadOf(message),
                  text: "今天想不动了，有句话没说出来。",
                }).catch(() => undefined);
              }

              // 不说话可以，但不能不知道为什么——尤其别让错误悄悄消失在队列里
              appendLog(homeDir, "qq-errors.ndjson", {
                ts: new Date().toISOString(),
                thread: threadOf(message),
                userId: message.userId,
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined,
              });
              throw error;
            }
          },
        });

        // 她自己决定不说话：不发消息；投递额度在叫醒时已经算过
        if (answer === undefined) return null;

        if (answer.lessons.length > 0) {
          appendLog(homeDir, "teaching.ndjson", {
            ts: new Date().toISOString(),
            thread: threadOf(message),
            lessons: answer.lessons,
          });
        }

        if (answer.silent) return null;

        // 人不会一次发一大段：拆成几条，一条一条发
        const chunks = splitMessage(answer.reply);
        if (chunks.length <= 1) return answer.reply;

        const [first, ...rest] = chunks;
        void (async () => {
          for (const part of rest) {
            // 打一会儿字再发，别一秒三条
            await sleep(600 + Math.min(900, part.length * 25));
            qqHandle?.sendPrivate(message.userId, part);
          }
        })();

        if (answer.sticker !== undefined) {
          void (async () => {
            await sleep(400 + chunks.length * 500);
            const path = await stickerPath(nodeFileSystem, homeDir, answer.sticker as string);
            if (path === null) return;
            try {
              const bytes = await readFile(path);
              qqHandle?.sendImage(message.userId, Buffer.from(bytes).toString("base64"));
            } catch {
              // 读不到就不发——不假装发过
            }
          })();
        }

        appendLog(homeDir, "qq.ndjson", {
          ts: new Date().toISOString(),
          event: "split",
          thread: threadOf(message),
          chunks: chunks.length,
        });

        return first ?? null;
      },
    });
  };

  const runSelfTest = async (): Promise<void> => {
    const port = buildLlm();
    if (port === null) return;

    try {
      const result = await converse(nodeFileSystem, {
        homeDir,
        llm: port,
        input: {
          text: "（自检）用一句话回应，不需要上下文。就一句。",
          thread: "selftest",
          person: FATHER,
          source: "father",
        },
        maxTokens: 200,
        ephemeral: true,
        budget: {
          dailyCalls: config.budget?.dailyCalls ?? 400,
          dailyTokens: config.budget?.dailyTokens ?? 2_000_000,
        },
      });

      appendLog(homeDir, "selftest.ndjson", {
        ts: new Date().toISOString(),
        ok: true,
        reply: result.reply,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      });
    } catch (error) {
      appendLog(homeDir, "selftest.ndjson", {
        ts: new Date().toISOString(),
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /**
   * 看图自检：把一张已知颜色的图喂给她，问她是什么颜色。
   * 这条链路覆盖"读字节 → base64 → 宿主附件库 → 模型"，
   * **不含 NapCat 那一跳**（那一跳要真实 QQ 图才能验）。
   */
  const runImageSelfTest = async (): Promise<void> => {
    const port = buildLlm();
    if (port === null) return;

    const path = `${homeDir}/room/.selftest-red.png`;
    try {
      const bytes = await readFile(path);
      const result = await converse(nodeFileSystem, {
        homeDir,
        llm: port,
        input: {
          text: "（自检）这张图是什么颜色？只回答颜色。",
          thread: "selftest-image",
          person: FATHER,
          source: "father",
          images: [{ data: Buffer.from(bytes).toString("base64"), mediaType: "image/png" }],
        },
        ephemeral: true,
        budget: {
          dailyCalls: config.budget?.dailyCalls ?? 400,
          dailyTokens: config.budget?.dailyTokens ?? 2_000_000,
        },
      });

      appendLog(homeDir, "selftest.ndjson", {
        ts: new Date().toISOString(),
        ok: true,
        kind: "image",
        reply: result.reply,
      });
    } catch (error) {
      appendLog(homeDir, "selftest.ndjson", {
        ts: new Date().toISOString(),
        ok: false,
        kind: "image",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /**
   * 迁移舱：把 import/ 里的旧聊天记录读成记忆。
   *
   * 只在启动时跑一次，而且**有文件才跑**——爸把东西放进去本身就是指令。
   * 跑完文件改名 _done，同一份不会被喂第二遍。
   */
  const runImport = async (): Promise<void> => {
    const pending = await listImports(nodeFileSystem, homeDir);
    if (pending.length === 0) return;

    const port = buildLlm();
    if (port === null) return;

    for (const file of pending) {
      try {
        const result = await importOne(nodeFileSystem, { homeDir, llm: port, file });
        appendLog(homeDir, "import.ndjson", {
          ts: new Date().toISOString(),
          file: result.file,
          memories: result.memories.length,
        });
      } catch (error) {
        appendLog(homeDir, "import.ndjson", {
          ts: new Date().toISOString(),
          file,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  // ---- 慢时钟：她活着，而不是待命 -------------------------------------
  const tickMinutes = config.life?.tickMinutes ?? 20;
  const idleSleepHours = config.life?.idleSleepHours ?? 3;
  const clockEnabled = config.life?.enabled !== false;

  /** 有人说话 = 她醒着。写 last_talk，打盹的判据才对。 */
  const markTalking = (): void => {
    const now = Date.now();
    if (now - lastTalkAt < 30_000) return;
    lastTalkAt = now;
    void touchTalk(nodeFileSystem, { homeDir }).catch(() => undefined);
  };

  let clock: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let ticking = false;
  let napping = false;
  let snapshotDay: string | null = null;
  /** 上一轮观察因为机器忙跳过了——她该知道。 */
  let skippedObservation = false;

  /**
   * 每天第一次心跳时打一份本地快照。
   *
   * **这不是"备份"**——备份必须有离机的一份，那是人的事（docs/backup.md）。
   * 这只是本地保险：万一哪天手滑删了目录，当天的心血还在。
   */
  const maybeSnapshot = async (): Promise<void> => {
    const now = new Date();
    const day = isoZoned(now, "Asia/Shanghai").slice(0, 10);
    if (snapshotDay === day) return;
    snapshotDay = day;

    try {
      await runBackup(nodeFileSystem, { homeDir, now });
    } catch (error) {
      appendLog(homeDir, "life-errors.ndjson", {
        ts: new Date().toISOString(),
        message: `本地快照失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const startClock = (): void => {
    if (!clockEnabled || clock !== null) return;
    // 没有 effect 就没法保证清理——宁可不起，也不要留一个停不掉的时钟
    if (typeof ctx.effect !== "function") return;

        const run = async (): Promise<void> => {
          if (ticking) return;
          if (await halted()) return;
          ticking = true;
          try {
            // 心跳在**每次尝试**都刷，不管她是不是在打盹。
            // 只在真的跳了的时候刷的话，打盹三小时后 doctor 会说"已经算死了"——
            // 她明明活着，只是睡着。
            void refreshLock(nodeFileSystem, homeDir, { pid: process.pid, instanceId }).catch(
              () => undefined,
            );

            const result = await tickLife(nodeFileSystem, { homeDir, idleSleepHours });
            if (result.ticked) {
              napping = false;
              await maybeSnapshot();
              await settleFeelings();
              await maybeSpeak();
              await maybeWriteDiary();
              await maybeDream();
              return;
            }
            if (napping) return;
            napping = true;
            await recordNap(nodeFileSystem, { homeDir, gapMs: result.gapMs });
          } catch (error) {
            appendLog(homeDir, "life-errors.ndjson", {
              ts: new Date().toISOString(),
              message: error instanceof Error ? error.message : String(error),
            });
          } finally {
            ticking = false;
          }
        };

        clock = setInterval(() => {
          void run();
        }, Math.max(1, tickMinutes) * 60_000);

    clock.unref?.();
    ctx.effect(
      () => () => {
        if (clock !== null) clearInterval(clock);
        clock = null;
        if (heartbeat !== null) clearInterval(heartbeat);
        heartbeat = null;
      },
      "solaris-life.clock()",
    );
  };

  const mind = registerMind(ctx, {
    homeDir,
    onStart: (value) => {
      if (shouldLog) {
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "host-start",
          instanceId: value.instanceId,
          pid: process.pid,
          homeDir,
        });
      }
      refreshPersona();
      // 开机先对一遍账：被拒了还继续的，要退回一档
      void auditHome(nodeFileSystem, { homeDir }).catch(() => undefined);

      // 一个家里只能有一个她在跑：抢不到锁就不起时钟、不连 QQ，
      // 否则两个写入者会把事件账本撞坏（有过一次）。
      void (async () => {
        const lock = await acquireLock(nodeFileSystem, homeDir, {
          pid: process.pid,
          instanceId: value.instanceId,
        });

        if (!lock.acquired) {
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "lock-refused",
            instanceId: value.instanceId,
            heldBy: lock.heldBy,
          });
          return;
        }

        instanceId = value.instanceId;

        void openEyes(nodeFileSystem, { homeDir })
          .then((result) =>
            appendLog(homeDir, "life.ndjson", {
              ts: new Date().toISOString(),
              event: "wake",
              kind: result.info.kind,
              gapMs: result.info.gapMs,
              sentence: result.sentence,
            }),
          )
          .catch(() => undefined);

        startClock();
        startQq();
        if (config.selfTest === true) void runSelfTest();
        if (config.selfTestImage === true) void runImageSelfTest();
        void runImport();
      })().catch(() => undefined);
    },
    onDispose: (value) => {
      qqHandle?.stop();
      qqHandle = null;
      wechatHandle?.stop();
      wechatHandle = null;
      void releaseLock(nodeFileSystem, homeDir, value.instanceId).catch(() => undefined);
      // 写遗嘱：尽力而为，5 秒预算里可能来不及——来不及就下次按"断了"处理
      void closeEyes(nodeFileSystem, { homeDir }).catch(() => undefined);
      if (!shouldLog) return;
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "host-dispose",
        instanceId: value.instanceId,
        pid: process.pid,
        homeDir,
      });
    },
  });

  /** 已经拒绝过认领的 agent（避免日志刷屏）。 */
  const claimRejected = new Set<string>();

  /** 认领会话。同步、幂等——两条检测路径谁先到都行。 */
  const claim = (
    agent: unknown,
    detection: SessionRecord["detectedBy"],
    rest: string,
    knownSessionId?: string,
  ): void => {
    const agentId = knownSessionId ?? agentIdOf(agent);
    if (agentId === undefined || hers.has(agentId)) return;
    // 配了 sessionId 就只认那一个——别人会话里提到"索拉里斯"不算。
    // provider 的 agent.id 可能带 "session-" 前缀，配置里是裸 UUID：两边都去掉再比。
    const bare = (id: string): string => id.replace(/^session-/, "");
    if (config.sessionId !== undefined && bare(agentId) !== bare(config.sessionId)) {
      if (!claimRejected.has(agentId)) {
        claimRejected.add(agentId);
        appendLog(homeDir, "host.ndjson", {
          ts: new Date().toISOString(),
          event: "claim-rejected",
          agentId,
          expected: config.sessionId,
        });
      }
      return;
    }

    const summon = decideSummon({ channel: "local" }, new Date());
    const pinnedSession = config.sessionId !== undefined;
    if (!pinnedSession && !summon.allowed) return;

    const kind = classifyWake({ processJustStarted: false, busy: hers.size > 0 });
    hers.set(agentId, { wokenAt: new Date().toISOString(), kind, detectedBy: detection });

    // 5 岁的她还没有手。不收窄的话，她会被叫醒后拿着 bash 去"调查"半个项目——
    // 实测过：一次唤醒 14 个模型步、3 分钟、35 万 token。
    const toolsGuarded = installToolPolicy(agent, () => capabilityTier, homeDir);

    appendLog(homeDir, "wake.ndjson", {
      ts: new Date().toISOString(),
      event: "wake",
      sessionId: agentId,
      kind,
      role: summon.allowed ? summon.role : "father",
      rest,
      mode,
      detectedBy: detection,
      toolsGuarded,
    });

    refreshPersona();
  };

  // ① 最早的信号：消息进收件箱（**在装配之前**）。
  //    这一条决定了唤醒那一回合就已经是她。
  if (typeof ctx.on === "function") {
    ctx.on("agent/inbox/inserted", (payload: unknown) => {
      const typed = payload as { message?: unknown; agent?: { id?: string } } | undefined;
      const text = messageText(typed?.message);
      if (!/solaris/i.test(text)) return;

      const match = matchWake(text);
      if (match === null) return;
      claim(typed?.agent, "inbox", match.rest);
    });
  }

  let lastPersonaLoadedAt = 0;

  // ③ 兜底：万一 inbox 事件没到，pre-step 再认一次（晚一回合，但不会漏）。
  observePreStep(ctx, async (payload: PreStepPayload, next: PreStepNext) => {
    const preSessionId = resolveSessionId(payload);
    const prePinned =
      config.sessionId !== undefined &&
      preSessionId.replace(/^session-/, "") === config.sessionId.replace(/^session-/, "");
    const isHerPreStep = hers.has(preSessionId) || prePinned;
    if (isHerPreStep) {
      // 静态 System Prompt 前缀只按 30 分钟节奏刷新（不按说话人改动，避免击穿 Prompt Cache；
      // 当前说话人档案改由下方 solaris-state 动态尾注每轮即时注入）。
      try {
        if (personaCache === null || Date.now() - lastPersonaLoadedAt > 30 * 60_000) {
          const fresh = await loadHome(homeDir);
          personaCache = fresh.persona;
          capabilityTier = fresh.tier;
          lastPersonaLoadedAt = Date.now();
        }
      } catch {
        // 读不到就沿用旧人格，不阻塞回合
      }
    }

    const decision = await next();

    // P1-1: 实时情绪/身体刻度 + 当前说话人档案卡 + 高阈值被动记忆闪回只在新一轮第 1 步追加到消息末尾，不修改 System Prompt 前缀（保护 Prompt Cache）
    if (
      isHerPreStep &&
      (payload.step === undefined || payload.step === 1) &&
      typeof decision === "object" &&
      decision !== null &&
      Array.isArray((decision as { messages?: unknown[] }).messages)
    ) {
      let dynamicState = buildDynamicStatePrompt();
      const preMessages = Array.isArray(payload.messages) ? payload.messages : [];
      const preText = lastUserText(preMessages);
      try {
        const speaker = parseInboundSpeaker(preText);
        if (speaker !== null) {
          const entities = await readEntities(nodeFileSystem, homeDir).catch(() => []);
          const entity = matchSpeakerEntity(entities, speaker);
          const warmthKey = entity?.preferred ?? speaker.label;
          const warmth = await readWarmth(nodeFileSystem, homeDir, warmthKey).catch(() => undefined);
          const candidateThreads = [
            ...(speaker.id !== undefined && speaker.id !== "" ? [`${speaker.platform}:${speaker.id}`] : []),
            ...(entity?.identity?.qq !== undefined ? [`qq:${entity.identity.qq}`] : []),
            ...(entity?.accounts ?? []).map((a) => `${a.platform}:${a.id}`),
            ...(entity?.preferred ? [entity.preferred] : []),
            speaker.label,
          ];
          let impressions: string[] = [];
          for (const t of candidateThreads) {
            const imp = await readImpression(nodeFileSystem, homeDir, t).catch(() => null);
            if (imp !== null) {
              const lines = imp
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter((line) => line !== "");
              if (lines.length > 0) {
                impressions = lines;
                break;
              }
            }
          }
          const card = formatSpeakerCard({
            speaker,
            ...(entity === undefined ? {} : { entity }),
            ...(warmth === undefined ? {} : { warmthText: describeWarmth(warmth) }),
            ...(impressions.length === 0 ? {} : { impressions }),
          });
          dynamicState = dynamicState === "" ? card : dynamicState + "\n" + card;
          appendLog(homeDir, "host.ndjson", {
            ts: new Date().toISOString(),
            event: "speaker-card-injected",
            platform: speaker.platform,
            id: speaker.id ?? null,
            label: speaker.label,
            preferred: entity?.preferred ?? null,
          });
        }
      } catch {
        // 说话人档案卡失败不影响主流程
      }
      try {
        const extracted = extractUserUtterance(preText);
        if (extracted !== null) {
          const flashed = await flashMemories(homeDir, extracted.utterance, {
            allowSemantic: !extracted.isVoiceCall,
            limit: 2,
          });
          if (flashed.length > 0) {
            const flashLines = flashed.map((h) => {
              const label = h.title ? h.title : h.time;
              return `- [${h.ref}] ${label}：${h.excerpt}`;
            });
            const block =
              "【顺带浮出来的旧事（仅供参考，要看全文可调 read_memory(ref)）】\n" +
              flashLines.join("\n");
            dynamicState = dynamicState === "" ? block : dynamicState + "\n" + block;
            appendLog(homeDir, "host.ndjson", {
              ts: new Date().toISOString(),
              event: "memory-flash",
              query: extracted.utterance.slice(0, 40),
              count: flashed.length,
              refs: flashed.map((h) => h.ref),
              scores: flashed.map((h) => Number(h.score.toFixed(2))),
              voice: extracted.isVoiceCall,
            });
          }
        }
      } catch {
        // 被动闪回失败不影响主流程
      }
      if (dynamicState !== "") {
        const msgs = (decision as { messages: unknown[] }).messages;
        const alreadyInjected = msgs.some(
          (m) => typeof m === "object" && m !== null && (m as { source?: { kind?: string } }).source?.kind === "solaris-state",
        );
        if (!alreadyInjected) {
          msgs.push({
            id: "solaris-state-" + Date.now().toString(36),
            role: "user",
            content: [{ type: "text", text: dynamicState }],
            source: { kind: "solaris-state" },
          });
        }
      }
    }

    try {
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      const text = lastUserText(messages);
      const sessionId = resolveSessionId(payload);

      if (!hers.has(sessionId)) {
        // 配置里点名的那条会话直接认领：她在 DSH 里跟自己说话也算她
        const pinned =
          config.sessionId !== undefined &&
          sessionId.replace(/^session-/, "") === config.sessionId.replace(/^session-/, "");
        if (pinned) {
          claim(payload.agent, "prestep", text);
        } else {
          const match = matchWake(text);
          if (match !== null) claim(payload.agent, "prestep", match.rest);
        }
      }

      // **只有她那个会话里有人说话才算"有人在跟她说话"。**
      // 爸在别的会话里跟工具干活时，不该把她的打盹计时按回去——
      // 那不是跟她说话，那是他在干活。
      if (hers.has(sessionId)) {
        napping = false;
        markTalking();
        // 会话事件在插件上下文里收不到 turn/end，用 pre-step 补记上一轮
        void recordSessionTurns().catch(() => undefined);
      }

      if (/solaris/i.test(text)) {
        appendLog(homeDir, "prestep.ndjson", {
          ts: new Date().toISOString(),
          sessionId,
          turn: payload.turn ?? null,
          step: payload.step ?? null,
          hers: hers.has(sessionId),
          messages: messages.map((message) => describeMessage(message)),
          textPreview: text.slice(0, 120),
        });
      }
    } catch (error) {
      appendLog(homeDir, "wake-errors.ndjson", {
        ts: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
      });
    }

    return decision;
  });

  // 微信通道最后启动：apply 里所有 const 都已初始化，避免 TDZ 把 Host 打挂
  queueMicrotask(() => {
    void startWechat().catch((error: unknown) => {
      appendLog(homeDir, "host.ndjson", {
        ts: new Date().toISOString(),
        event: "wechat-start-failed",
        error: String(error).slice(0, 200),
      });
    });
  });

  return mind;
}

function agentIdOf(agent: unknown): string | undefined {
  if (typeof agent !== "object" || agent === null) return undefined;
  const id = (agent as { id?: unknown }).id;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/**
 * 装她的工具闸门。
 *
 * **不是硬拒，是查能力档。** 年龄不参与判断——她学得快，门锁不能写"五岁"。
 * 该挡的是判断力与后果承担，那是靠证据一档一档换来的（`state.capability`）。
 *
 * 用 `guard` 而不是 `restrict`：restrict 要求列举已知工具名，
 * 随宿主版本变而脆；guard 只回答"能不能"，不需要知道清单。
 */
function installToolPolicy(agent: unknown, getTier: () => CapabilityTier, homeDir: string): boolean {
  try {
    const ctx = (agent as { ctx?: { tools?: { guard?: (check: (exec: unknown) => string | undefined) => unknown } } }).ctx;
    const tools = ctx?.tools;
    if (typeof tools?.guard !== "function") return false;

    tools.guard((exec: unknown) => {
      const request = toToolRequest(exec);
      const decision = decideToolCall(getTier(), request, homeDir);
      if (decision.allowed) return undefined;

      // 每一次拒绝都落盘：越权判定靠的是“被拒了还继续”，没有记录就无从判断
      appendLog(homeDir, "tool-denials.ndjson", {
        ts: new Date().toISOString(),
        tier: getTier(),
        tool: request.tool,
        category: decision.category ?? "unknown",
        reason: decision.reason ?? null,
      });

      return decision.reason ?? "这个我还不会用。";
    });
    return true;
  } catch {
    return false;
  }
}

/** 宿主的执行对象字段名不统一，这里做兼容；掏不出来就按"未知工具"处理（从严）。 */
function toToolRequest(exec: unknown): { tool: string; args: unknown } {
  if (typeof exec !== "object" || exec === null) return { tool: "", args: {} };
  const typed = exec as { tool?: unknown; name?: unknown; arguments?: unknown; args?: unknown };
  const tool =
    typeof typed.tool === "string"
      ? typed.tool
      : typeof typed.name === "string"
        ? typed.name
        : "";
  return { tool, args: typed.arguments ?? typed.args ?? {} };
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
  const typed = message as {
    role?: unknown;
    source?: { kind?: unknown; form?: unknown };
    content?: unknown;
  };
  return {
    role: typed.role ?? null,
    sourceKind: typed.source?.kind ?? null,
    sourceForm: typed.source?.form ?? null,
    blocks: Array.isArray(typed.content) ? typed.content.length : null,
  };
}

interface HomePerson {
  name: string;
  uin?: string;
  relation: "father" | "acquaintance" | "stranger";
  /** 群里同场的其他人，只列名字。 */
  others?: string[];
}

const buildEntityNotes = (entity: { names: string[]; preferred?: string; identity?: { saidNames?: string[] }; relations?: Array<{ rel: string; to: string }>; lastSeen?: string; gender?: "male" | "female" | "unknown" }, fallbackName: string): string[] => {
  const notes: string[] = [];
  if (entity.gender === "male") notes.push("性别：男。");
  else if (entity.gender === "female") notes.push("性别：女。");
  else if (entity.gender === "unknown") notes.push("性别：未知。");
  const knownNames = entity.names.filter((name) => name !== entity.preferred && !/^\d+$/.test(name));
  if (knownNames.length > 0) notes.push("他也被叫做：" + knownNames.slice(0, 5).join("、") + "。");
  const said = entity.identity?.saidNames ?? [];
  if (said.length > 0) notes.push("他自己说过他叫：" + said.slice(0, 5).join("、") + "。");
  if (entity.preferred !== undefined && entity.preferred !== "" && entity.preferred !== fallbackName) {
    notes.push("我习惯叫他：" + entity.preferred + "。");
  }
  const toSelf = (entity.relations ?? [])
    .filter((rel) => rel.to === "entity:self")
    .map((rel) => rel.rel.replace(/于$/, ""));
  if (toSelf.length > 0) notes.push("他跟我：" + toSelf.join("、") + "。");
  const seen = typeof entity.lastSeen === "string" && entity.lastSeen !== ""
    ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric" }).format(new Date(entity.lastSeen))
    : "";
  if (seen !== "") notes.push("最近见到他：" + seen + "。");
  return notes;
};

const buildGraphLines = async (homeDir: string, names: readonly string[]): Promise<string[]> => {
  const graphLines: string[] = [];
  try {
    const edgesRaw = await readFile(`${homeDir}/memory/graph/edges.jsonl`, "utf8");
    for (const line of edgesRaw.split("\n")) {
      if (line.trim() === "") continue;
      try {
        const edge = JSON.parse(line) as { from?: string; rel?: string; to?: string; valid_to?: string | null };
        if (edge.valid_to !== null && edge.valid_to !== undefined) continue;
        const from = String(edge.from ?? "").replace(/^n:[a-z]+:/, "");
        const to = String(edge.to ?? "").replace(/^n:[a-z]+:/, "");
        const rel = String(edge.rel ?? "").trim();
        if (from === "" || to === "" || rel === "") continue;
        if (![from, to].some((name) => names.includes(name) || name === "我")) continue;
        graphLines.push(`${from} ${rel} ${to}`);
      } catch {
        // 坏行跳过
      }
      if (graphLines.length >= 12) break;
    }
  } catch {
    // 没有图谱就不写
  }
  return graphLines;
};

interface HomeSnapshot {
  persona: string;
  tier: CapabilityTier;
}

async function loadHome(homeDir: string, personOverride?: HomePerson): Promise<HomeSnapshot> {
  let style = "";
  try {
    style = (await readFile(joinPath(homeDir, "style.md"), "utf8")).trim();
  } catch {
    style = "";
  }
  const [core, rawState, character, principles, habits, important, personality, reflections, stickers] = await Promise.all([
    readFile(`${homeDir}/core.md`, "utf8"),
    readFile(`${homeDir}/state.json`, "utf8"),
    readFile(`${homeDir}/character.md`, "utf8").catch(() => ""),
    readPrinciples(nodeFileSystem, homeDir).catch(() => []),
    readHabits(nodeFileSystem, homeDir).catch(() => []),
    readImportant(nodeFileSystem, homeDir).catch(() => []),
    readPersonality(nodeFileSystem, homeDir).catch(() => null),
    Promise.resolve(readReflections(`${homeDir}/memory/reflections.jsonl`, 5)).catch(() => []),
    readdir(`${homeDir}/stickers`).catch(() => []),
  ]);
  const state = JSON.parse(rawState) as State;
  const person: HomePerson = personOverride ?? { name: FATHER.name, uin: FATHER.uin, relation: FATHER.relation };
  const warmthKey = person.relation === "father" ? "father" : person.name;
  const warmth = await readWarmth(nodeFileSystem, homeDir, warmthKey).catch(() => 0.5);
  const graphLines = await buildGraphLines(homeDir, [person.name, FATHER.name]);
  let personNotes: string[] = [];
  let matchedEntity: Awaited<ReturnType<typeof readEntities>>[number] | undefined;
  try {
    const entities = await readEntities(nodeFileSystem, homeDir);
    matchedEntity = entities.find(
      (entity) =>
        (person.uin !== undefined && String(entity.identity?.qq ?? "") === person.uin) ||
        entity.names.includes(person.name) ||
        entity.preferred === person.name,
    );
    if (matchedEntity !== undefined) personNotes = buildEntityNotes(matchedEntity, person.name);
  } catch {
    // 档案读不到就不写
  }
  let personImpressions: string[] = [];
  {
    const candidateThreads = [
      ...(person.uin !== undefined ? [`qq:${person.uin}`] : []),
      ...(matchedEntity?.identity?.qq !== undefined ? [`qq:${matchedEntity.identity.qq}`] : []),
      ...(matchedEntity?.accounts ?? []).map((a) => `${a.platform}:${a.id}`),
      person.name,
    ];
    for (const t of candidateThreads) {
      const imp = await readImpression(nodeFileSystem, homeDir, t).catch(() => null);
      if (imp !== null) {
        const lines = imp
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line !== "");
        if (lines.length > 0) {
          personImpressions = lines;
          break;
        }
      }
    }
  }
  const scars = await readScars(nodeFileSystem, homeDir).catch(() => []);
  const gaps = await readGaps(nodeFileSystem, homeDir).catch(() => []);
  const describedGap = describeGap(mostTense(gaps), new Date());
  if (person.others !== undefined && person.others.length > 0) {
    personNotes.push("此刻群里还有：" + person.others.slice(0, 8).join("、") + "。");
  }
  const personaPerson: PersonaPerson = {
    ...person,
    ...(personImpressions.length === 0 ? {} : { impressions: personImpressions }),
  };
  return {
    persona: renderPersona({
      core,
      state,
      person: personaPerson,
      ...(scars.length === 0 ? {} : { scars: scars.map((scar) => scar.what) }),
      ...(describedGap === null ? {} : { gap: describedGap }),
      ...(style === "" ? {} : { style }),
      ...(warmth === undefined ? {} : { warmth }),
      ...(graphLines.length === 0 ? {} : { graphLines }),
      ...(personNotes.length === 0 ? {} : { personNotes }),
      ...(character.trim() === "" ? {} : { character: character.trim() }),
      ...(principles.length === 0 ? {} : { principles: principlesForPrompt(principles) }),
      ...(habits.length === 0 ? {} : { habits: habitsForPrompt(habits) }),
      ...(important.length === 0 ? {} : { important }),
      ...(personality === null ? {} : { ocean: personality.ocean }),
      ...(reflections.length === 0
        ? {}
        : { reflections: reflections.map((item) => `（${item.day}）${item.text}`) }),
      ...(stickers.length === 0
        ? {}
        : {
            stickers: stickers.filter(
              (name) => /\.(gif|png|jpe?g|webp)$/i.test(name) && !name.startsWith("."),
            ),
          }),
    }),
    tier: state.capability?.tier ?? "none",
  };
}

/** 把 OneBot 给的图读成字节。读不到就是 null——不猜、不编。 */
async function readImageBytes(source: string): Promise<Uint8Array | null> {
  try {
    if (source.startsWith("file://")) {
      let path = decodeURIComponent(source.replace(/^file:\/\//i, ""));
      // Windows 的 file:///D:/x.png 会多一个前导斜杠，Node 认不出来
      if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1);
      return new Uint8Array(await readFile(path));
    }
    if (!/^https?:/i.test(source)) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(source, { signal: controller.signal });
      if (!response.ok) return null;
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > 8 * 1024 * 1024) return null;
      return new Uint8Array(buffer);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

function guessMediaType(source: string): string | undefined {
  const lower = source.toLowerCase();
  if (lower.includes(".png")) return "image/png";
  if (lower.includes(".webp")) return "image/webp";
  if (lower.includes(".gif")) return "image/gif";
  if (lower.includes(".jpg") || lower.includes(".jpeg")) return "image/jpeg";
  return undefined;
}

/** 最多取两张：多了既慢又贵。 */
async function loadImages(sources: readonly string[]): Promise<Array<{ data: string; mediaType?: string }>> {
  const out: Array<{ data: string; mediaType?: string }> = [];
  for (const source of sources.slice(0, 2)) {
    const bytes = await readImageBytes(source);
    if (bytes === null) continue;
    out.push({
      data: Buffer.from(bytes).toString("base64"),
      ...(guessMediaType(source) === undefined ? {} : { mediaType: guessMediaType(source) }),
    });
  }
  return out;
}
