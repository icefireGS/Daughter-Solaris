import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, normalize } from "node:path";
import {
  apply,
  type HostContextLike,
  type MindPluginConfig,
  type PromptSectionDefinition,
} from "@daughter/adapter";
import { SolarisMcpServer, writeAntigravityMcpConfig } from "@daughter/mcp-server";
import {
  AgyAcpClient,
  syncSolarisAgentMarkdown,
  type AcpPermissionRequest,
  type AcpPromptBlock,
  type NeonModelId,
} from "./acp-client.js";
import { createStandaloneArtTeacher } from "./art-teacher-client.js";
import { ChatFeedHub, type ChatFeedItem } from "./chat-page.js";
import { computeMutablePersonaSnapshot, diffMutablePersonaOverlay } from "./persona-sync.js";
import { parseAgyUsageQuota, writeQuotaPoolSnapshot, type QuotaPoolSnapshot } from "./quota-pool.js";
import { createObserveScreenTool, readScreenVisionEnabled, setScreenVisionEnabled } from "./screen-capture.js";

export interface AntigravityHostConfig {
  /** Solaris 数据目录（生产：`C:/Users/USER/daughter`；影子测试用独立目录）。 */
  homeDir: string;
  /** `agy acp` 工作区目录（默认等于 `homeDir`，里面存放 `.agents/agents/solaris.md` 和 `.agents/mcp_config.json`）。 */
  workspaceDir?: string;
  /** 网页控制台端口（生产 `7788`，影子测试默认 `7798`）。 */
  dashboardPort?: number;
  /** 本地 MCP Server 端口（生产 `7789`，影子测试默认 `7799`）。 */
  mcpPort?: number;
  /** 网页访问 token（留空则读取 `<homeDir>/memory/.dashboard-token` 或免密）。 */
  dashboardToken?: string;
  /** 默认 Gemini Neon 模型 ID（默认 `gemini-4-neon-medium`）。 */
  defaultModel?: NeonModelId;
  /** 独立 `agy` CLI app-data 目录名（默认 `antigravity-solaris`）。 */
  appDataDir?: string;
  /** 可选显式代理地址；不填自动读取环境变量和 Windows 系统代理。 */
  proxyUrl?: string;
  /** 自动摘要接力压缩的 Token 阈值（默认 `180_000`）。 */
  compactThresholdTokens?: number;
  /** 独立绘画私教老师（ApiNebula `gpt-6.2-sol`）凭据；不占 Antigravity 订阅池。 */
  artTeacher?: {
    baseUrl: string;
    apiKey: string;
    model?: string;
  };
  /** 透传给 `@daughter/adapter` 的渠道与生活参数（QQ / 微信 / 心跳 / 评估 / 预算等）。 */
  plugin?: Omit<MindPluginConfig, "homeDir" | "hostOverrides">;
}

interface SessionEventRecord {
  seq: number;
  type: string;
  ts: string;
  data: Record<string, unknown>;
}

const SOLARIS_VIRTUAL_SESSION_ID = "solaris-antigravity-main";

function resolveVirtualSessionId(homeDir: string): string {
  const file = join(homeDir, "session-id");
  if (existsSync(file)) {
    try {
      const existing = readFileSync(file, "utf8").trim().replace(/^session-/, "");
      if (existing !== "") return existing;
    } catch {
      // fallback
    }
  }
  return SOLARIS_VIRTUAL_SESSION_ID;
}

function classifySource(rawSource: unknown, text: string, msgId?: string): ChatFeedItem["source"] {
  const s = typeof rawSource === "string" ? rawSource : "";
  const id = typeof msgId === "string" ? msgId : "";
  if (s === "web") return "web";
  if (s === "voice" || text.includes("[语音通话]") || text.includes("（语音通话")) return "voice";
  if (s === "qq" || text.startsWith("[QQ") || text.includes("QQ私聊") || text.includes("QQ群") || text.startsWith("（QQ ")) return "qq";
  if (s === "wechat" || text.startsWith("[微信") || text.includes("微信私聊") || text.includes("微信群") || text.startsWith("（微信")) return "wechat";
  if (
    s === "schedule" ||
    /^(heartbeat|boredom|positive-mood|emotion|fatigue|body-nudge|sleep|wake)-/.test(id) ||
    text.startsWith("（没有人跟你说话") ||
    text.startsWith("（已经 ") ||
    text.startsWith("（状态：") ||
    text.startsWith("（最近 ")
  ) {
    return "heartbeat";
  }
  if (
    s.startsWith("system") ||
    /^(custom-event|memory-audit|art-class|reminder|diary|weekly)-/.test(id) ||
    text.startsWith("（自定义事件") ||
    text.startsWith("（记忆体检")
  ) {
    return "system";
  }
  return "web";
}

function appendHostLog(homeDir: string, event: string, detail: Record<string, unknown>): void {
  try {
    const dir = join(homeDir, "log");
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      join(dir, "antigravity-host.ndjson"),
      JSON.stringify({ ts: new Date().toISOString(), event, ...detail }) + "\n",
      "utf8",
    );
  } catch {
    // ignore log failure
  }
}

/**
 * Daughter-Solaris 的 Google Antigravity 完整长驻宿主：
 * 1. 启动本地 Streamable HTTP MCP Server（承载 Solaris 全部 37 个工具 + 按需屏幕截屏）
 * 2. 通过 `AntigravityCordisBridge` 零回归复用 `@daughter/adapter` 的 QQ/微信/心跳/语音/记忆/情绪/Dashboard 引擎
 * 3. 启动长驻 `agy acp --agent solaris`（Gemini Neon + Windows 系统代理 + 订阅池 + `excludeDefaultComponents: true`）
 * 4. 在 Dashboard 挂载 `/chat` 实时会话可视化页面（SSE 推流 + 思考块 + 工具卡片 + 模型切换 + 摘要接力压缩）
 */
function ensurePersistentMcpToken(homeDir: string): string {
  const dir = join(homeDir, "memory");
  const tokenPath = join(dir, ".mcp-token");
  if (existsSync(tokenPath)) {
    try {
      const existing = readFileSync(tokenPath, "utf8").trim();
      if (existing.length >= 16) return existing;
    } catch {
      // regenerate
    }
  }
  const fresh = randomBytes(18).toString("hex");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tokenPath, fresh + "\n", "utf8");
  } catch {
    // fallback to in-memory token
  }
  return fresh;
}

export class AntigravitySolarisHost {
  readonly #config: AntigravityHostConfig;
  readonly #workspaceDir: string;
  readonly #virtualSessionId: string;
  readonly #mcpToken: string;
  readonly #mcpServer: SolarisMcpServer;
  readonly #acp: AgyAcpClient;
  readonly #chatHub: ChatFeedHub;
  readonly #compactThreshold: number;

  #disposers: Array<() => void> = [];
  #promptSections: PromptSectionDefinition[] = [];
  #eventListeners = new Map<string, Array<(...args: unknown[]) => unknown>>();
  #sessionEvents: SessionEventRecord[] = [];
  #seq = 0;
  #compacting = false;
  #started = false;
  #stopping = false;
  #dispatchQueue: Promise<void> = Promise.resolve();
  #quotaTimer: ReturnType<typeof setInterval> | null = null;
  #lastQuotaSyncAt = 0;
  #lastQuotaEmpty = false;
  #turnsSinceQuotaSync = 0;
  #quotaSyncing = false;

  constructor(config: AntigravityHostConfig) {
    this.#config = config;
    this.#workspaceDir = config.workspaceDir ?? config.homeDir;
    this.#virtualSessionId = resolveVirtualSessionId(config.homeDir);
    this.#compactThreshold = config.compactThresholdTokens ?? 180_000;
    this.#mcpToken = ensurePersistentMcpToken(config.homeDir);
    this.#chatHub = new ChatFeedHub(config.homeDir);

    this.#mcpServer = new SolarisMcpServer({
      port: config.mcpPort ?? 7789,
      host: "127.0.0.1",
      path: "/mcp",
      bearerToken: this.#mcpToken,
      serverName: "solaris",
      onToolEvent: (ev) => {
        appendHostLog(config.homeDir, `mcp-tool-${ev.phase}`, {
          toolName: ev.toolName,
          durationMs: ev.durationMs,
          preview: ev.preview,
          error: ev.error,
        });
      },
    });

    this.#acp = new AgyAcpClient({
      homeDir: config.homeDir,
      workspaceDir: this.#workspaceDir,
      agentName: "solaris",
      ...(config.appDataDir === undefined ? {} : { appDataDir: config.appDataDir }),
      defaultModel: config.defaultModel ?? "gemini-4-neon-medium",
      ...(config.proxyUrl === undefined ? {} : { proxyUrl: config.proxyUrl }),
      mcpServers: [
        {
          type: "http",
          name: "solaris",
          url: `http://127.0.0.1:${config.mcpPort ?? 7789}/mcp`,
          headers: [{ name: "Authorization", value: `Bearer ${this.#mcpToken}` }],
        },
      ],
      approvePermission: (req) => this.#decidePermission(req),
      onBeforeNewSession: async () => {
        await this.#syncAgentFiles();
      },
      onLog: (level, event, detail) => appendHostLog(config.homeDir, event, { level, ...(detail ?? {}) }),
    });
  }

  get acp(): AgyAcpClient {
    return this.#acp;
  }

  get mcpServer(): SolarisMcpServer {
    return this.#mcpServer;
  }

  get chatHub(): ChatFeedHub {
    return this.#chatHub;
  }

  #decidePermission(req: AcpPermissionRequest): boolean {
    const name = (req.name ?? req.title ?? "").toLowerCase();
    // 1. Solaris 自有 MCP 工具：直接放行（具体业务守卫由工具自身与 MCP Server 控制）
    if (name.startsWith("mcp_solaris_") || name.includes("solaris")) return true;
    // 2. 文件读写：限制在 Solaris 主目录或工作区内，保护外部敏感路径
    if (name === "read_file" || name === "write_file" || name === "edit_file") {
      const target = String(req.args?.["Path"] ?? req.args?.["path"] ?? req.args?.["AbsolutePath"] ?? "");
      if (target === "") return true;
      const normTarget = normalize(target).toLowerCase();
      const allowedRoots = [normalize(this.#config.homeDir).toLowerCase(), normalize(this.#workspaceDir).toLowerCase()];
      if (allowedRoots.some((root) => normTarget.startsWith(root))) return true;
      // 读项目图片或临时文件放行，外部写操作拒绝
      return name === "read_file" && !normTarget.includes(".env");
    }
    // 3. 命令行：拒绝明显危险的破坏性指令，其余（如本地渲染画画脚本）放行
    if (name === "run_command") {
      const cmd = String(req.args?.["CommandLine"] ?? req.args?.["command"] ?? "").toLowerCase();
      if (/\b(format|shutdown|restart-computer|rm\s+-rf\s+\/|del\s+\/s\s+\/q\s+c:\\)\b/.test(cmd)) {
        return false;
      }
      return true;
    }
    return true;
  }

  #emitBridgeEvent(name: string, ...args: unknown[]): void {
    const list = this.#eventListeners.get(name);
    if (!list) return;
    for (const fn of list) {
      try {
        fn(...args);
      } catch {
        // 单个监听器错误不阻断主链路
      }
    }
  }

  #pushSessionEvent(type: string, data: Record<string, unknown>, sessionObj: Record<string, unknown>): void {
    this.#seq += 1;
    sessionObj["seq"] = this.#seq;
    const rec: SessionEventRecord = { seq: this.#seq, type, ts: new Date().toISOString(), data };
    this.#sessionEvents.push(rec);
    if (this.#sessionEvents.length > 400) {
      this.#sessionEvents.splice(0, this.#sessionEvents.length - 400);
    }
    this.#emitBridgeEvent("session/event", sessionObj, rec);
  }

  /** 调用注册在 `agent/pre-step` 上的 Solaris 监听器，异步提取每回合动态状态（情绪/身体/说话规矩/人物档案卡/被动闪回）。 */
  async #collectPreStepDynamicContext(userText: string, virtualAgent: unknown): Promise<string> {
    const listeners = this.#eventListeners.get("agent/pre-step") ?? [];
    if (listeners.length === 0) return "";
    const initialMessages: Array<{
      role: string;
      content: Array<{ type: string; text: string }>;
      source?: { kind?: string };
    }> = [{ role: "user", content: [{ type: "text", text: userText }] }];
    const payload = {
      messages: initialMessages,
      turn: this.#seq + 1,
      step: 1,
      agent: virtualAgent,
    };
    let idx = 0;
    const runNext = async (): Promise<unknown> => {
      if (idx >= listeners.length) {
        return { messages: [...initialMessages] };
      }
      const fn = listeners[idx++]!;
      try {
        return await fn(payload, runNext);
      } catch {
        return await runNext();
      }
    };
    const decision = (await runNext()) as
      | { messages?: Array<{ role?: string; content?: Array<{ type?: string; text?: string }>; source?: { kind?: string } }> }
      | undefined;
    const finalMessages = Array.isArray(decision?.messages) ? decision.messages : payload.messages;
    const extraParts: string[] = [];
    for (const msg of finalMessages) {
      if (msg.role === "user" && msg.source?.kind !== "solaris-state" && msg.content?.[0]?.text === userText) {
        continue;
      }
      const text = Array.isArray(msg.content)
        ? msg.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n").trim()
        : "";
      if (text !== "") extraParts.push(text);
    }
    return extraParts.join("\n\n").trim();
  }

  #renderStaticPersona(): string {
    const sorted = [...this.#promptSections].sort((a, b) => a.order - b.order);
    const parts: string[] = [];
    for (const sec of sorted) {
      try {
        const text = sec.text({ agent: { id: this.#virtualSessionId }, scope: { id: this.#virtualSessionId } });
        if (text && text.trim() !== "") {
          parts.push(text.trim());
        }
      } catch {
        // ignore section error
      }
    }
    if (parts.length > 0) return parts.join("\n\n---\n\n");
    // 兜底：直接读 core.md
    const corePath = join(this.#config.homeDir, "core.md");
    return existsSync(corePath) ? readFileSync(corePath, "utf8") : "你是 Solaris。";
  }

  async #syncAgentFiles(): Promise<void> {
    const basePersona = this.#renderStaticPersona();
    const cheatSheet = this.#mcpServer.renderToolCheatSheet("solaris");
    const hostNote = "（注：实时看爸屏幕在本宿主中对应工具 observe_screen，即开即关、不常驻。）";
    const persona = cheatSheet ? `${basePersona}\n\n---\n\n${cheatSheet}\n${hostNote}` : basePersona;
    const { changed } = await syncSolarisAgentMarkdown(this.#workspaceDir, persona, {
      agentName: "solaris",
      builtinTools: ["read_file", "write_file", "edit_file", "run_command"],
    });
    if (changed) {
      appendHostLog(this.#config.homeDir, "solaris-md-synced", { chars: persona.length });
    }
  }

  async start(): Promise<{ mcpUrl: string; sessionId: string; modelId: string; dashboardPort: number }> {
    if (this.#started) {
      return {
        mcpUrl: this.#mcpServer.url,
        sessionId: this.#acp.sessionId ?? "",
        modelId: this.#acp.modelId,
        dashboardPort: this.#config.dashboardPort ?? 7788,
      };
    }

    // 1. 注册按需屏幕截屏 MCP 工具（替代 dsh-see-now）并启动 MCP Server
    this.#mcpServer.register(
      createObserveScreenTool(this.#config.homeDir, {
        onCaptured: (snap) =>
          appendHostLog(this.#config.homeDir, "screen-capture", {
            ok: snap.ok,
            width: snap.width,
            height: snap.height,
            bytes: snap.bytes,
          }),
      }),
    );
    const { url: mcpUrl } = await this.#mcpServer.start();
    await writeAntigravityMcpConfig(this.#workspaceDir, mcpUrl, {
      serverId: "solaris",
      bearerToken: this.#mcpToken,
    });
    appendHostLog(this.#config.homeDir, "mcp-started", { mcpUrl });

    // 2. 构建虚拟 Session 与 Virtual Agent（承接 plugin.ts 的 followup / steer / session/event）
    const virtualSession: Record<string, unknown> = {
      id: this.#virtualSessionId,
      seq: 0,
      snapshotEvents: () => [...this.#sessionEvents],
    };

    const services = new Map<string, unknown>();
    const executeInbound = async (rawMsg: unknown, steer: boolean, explicitSource?: ChatFeedItem["source"]): Promise<void> => {
      if (this.#stopping) return;
      const msg = (rawMsg ?? {}) as {
        id?: string;
        content?: unknown;
        text?: string;
        source?: { kind?: string } | string;
      };
      const parts = Array.isArray(msg.content)
        ? (msg.content as Array<Record<string, unknown>>)
        : typeof msg.content === "string"
          ? [{ type: "text", text: msg.content }]
          : typeof msg.text === "string"
            ? [{ type: "text", text: msg.text }]
            : [];

      const textPieces: string[] = [];
      const images: Array<{ data: string; mimeType: string }> = [];
      for (const p of parts) {
        if (p["type"] === "text" && typeof p["text"] === "string") {
          textPieces.push(p["text"]);
        } else if (p["type"] === "image" && typeof p["data"] === "string") {
          images.push({
            data: p["data"],
            mimeType: typeof p["mimeType"] === "string" ? p["mimeType"] : typeof p["mediaType"] === "string" ? p["mediaType"] : "image/jpeg",
          });
        }
      }
      const userText = textPieces.join("\n").trim();
      if (userText === "" && images.length === 0) return;

      const rawSourceKind = typeof msg.source === "string" ? msg.source : msg.source?.kind;
      const source = explicitSource ?? classifySource(rawSourceKind, userText, msg.id);

      // 触发 user/message 事件（使 plugin.ts 里的 pendingVoiceTurn 进入 armed 状态！）
      this.#pushSessionEvent(
        "user/message",
        {
          id: msg.id ?? `u-${Date.now().toString(36)}`,
          text: userText,
          content: [{ type: "text", text: userText }],
          source: { kind: rawSourceKind ?? source },
        },
        virtualSession,
      );

      // 跑 Solaris 的 pre-step 监听器拿到当下动态状态/人物档案卡/被动闪回
      const preStepDynamic = await this.#collectPreStepDynamicContext(userText, virtualAgent);
      await this.#syncAgentFiles();

      // 若原则/习惯/重要的事/性格/说话习惯/笔记目录自本会话创建后被修改过，
      // 立刻注入增量覆盖块（0 延迟生效、不打断会话、不击穿静态前缀缓存；下次接力压缩自动吸收进 solaris.md）
      const personaDiff = diffMutablePersonaOverlay(this.#config.homeDir, this.#acp.personaBaseline);
      if (personaDiff.changedKeys.length > 0) {
        appendHostLog(this.#config.homeDir, "persona-delta-injected", {
          changedKeys: personaDiff.changedKeys,
          chars: personaDiff.overlayText.length,
        });
      }
      const dynamicPrefix = [preStepDynamic, personaDiff.overlayText].filter((s) => s !== "").join("\n\n");

      const acpBlocks: AcpPromptBlock[] = [];
      if (userText !== "") {
        acpBlocks.push({ type: "text", text: userText });
      }
      for (const img of images) {
        acpBlocks.push({ type: "image", data: img.data, mimeType: img.mimeType });
      }
      if (dynamicPrefix !== "") {
        // 与 DSH pre-step 保持一致：每轮实时状态/说话人档案卡/被动闪回紧跟在当前用户消息之后
        acpBlocks.push({ type: "text", text: dynamicPrefix });
      }

      // 写入网页实时会话流（折叠动态状态前缀，主体清爽展示）
      await this.#chatHub.appendItem({
        id: msg.id ?? `u-${Date.now().toString(36)}`,
        ts: new Date().toISOString(),
        role: "user",
        source,
        text: userText || "（发送了图片）",
        ...(dynamicPrefix !== "" ? { metaPrefix: dynamicPrefix } : {}),
        ...(images.length > 0 ? { imageCount: images.length } : {}),
      });

      this.#chatHub.beginAssistantDraft(source);
      try {
        const result = await this.#acp.sendPrompt(acpBlocks, {
          source,
          steer,
          onThought: (delta) => this.#chatHub.pushThoughtDelta(delta),
          onDelta: (delta) => {
            // 实时同时推给网页 /chat SSE 和 plugin.ts（驱动 Breeze TTS 流式语音！）
            this.#chatHub.pushTextDelta(delta);
            this.#pushSessionEvent("assistant/chunk", { chunk: { type: "text-delta", text: delta } }, virtualSession);
          },
        });

        await this.#chatHub.finishAssistantDraft({
          modelId: this.#acp.modelId,
          durationMs: result.durationMs,
          fallbackText: result.text,
        });

        if (result.text.trim() !== "") {
          this.#pushSessionEvent(
            "assistant/message",
            { content: [{ type: "text", text: result.text }], text: result.text },
            virtualSession,
          );
        }
        this.#pushSessionEvent("turn/end", { stopReason: result.stopReason }, virtualSession);
        this.#emitBridgeEvent("turn/end");

        // 检查是否达到自动摘要接力压缩阈值
        void this.#maybeAutoCompact();
        // 每累计 4 轮且距上次同步超 2 分钟，顺手后台刷新一次 Antigravity 额度池与饱腹值
        this.#turnsSinceQuotaSync += 1;
        if (this.#turnsSinceQuotaSync >= 4 && Date.now() - this.#lastQuotaSyncAt >= 2 * 60_000) {
          this.#turnsSinceQuotaSync = 0;
          void this.#syncQuotaPool("turns");
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await this.#chatHub.finishAssistantDraft({ fallbackText: `（模型响应异常：${message}）` });
        this.#pushSessionEvent("turn/end", { error: message }, virtualSession);
        appendHostLog(this.#config.homeDir, "turn-dispatch-error", { source, message });
      }
    };

    const dispatchInbound = (rawMsg: unknown, steer: boolean, explicitSource?: ChatFeedItem["source"]): Promise<void> => {
      if (steer) {
        return executeInbound(rawMsg, true, explicitSource);
      }
      const next = this.#dispatchQueue.then(
        () => executeInbound(rawMsg, false, explicitSource),
        () => executeInbound(rawMsg, false, explicitSource),
      );
      this.#dispatchQueue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    };

    const virtualAgent = {
      id: this.#virtualSessionId,
      session: virtualSession,
      ctx: {
        tools: {
          register: (def: unknown) => this.#mcpServer.register(def),
        },
      },
      followup: (message: unknown) => {
        void dispatchInbound(message, false);
      },
      steer: (message: unknown) => {
        void dispatchInbound(message, true);
      },
    };

    // 转发 ACP 事件到 ChatFeedHub 与 plugin.ts
    this.#acp.on("tool", (ev) => {
      this.#chatHub.pushToolUpdate(ev);
      if (ev.status === "pending" || ev.status === "in_progress") {
        this.#pushSessionEvent("tool/call", { callId: ev.toolCallId, name: ev.name, arguments: ev.args ?? {} }, virtualSession);
      } else if (ev.status === "completed") {
        this.#pushSessionEvent("tool/result", { callId: ev.toolCallId, name: ev.name }, virtualSession);
      }
    });
    this.#acp.on("usage", (u) => this.#chatHub.broadcast("usage", u));
    this.#acp.on("status", (s) => this.#chatHub.broadcast("status", s));
    this.#acp.on("modelChanged", (m) => this.#chatHub.broadcast("status", { status: this.#acp.status, ...m }));
    this.#acp.on("sessionCreated", () => {
      const snap = computeMutablePersonaSnapshot(this.#config.homeDir);
      void this.#acp.setPersonaBaseline(snap.hashes).catch(() => undefined);
    });

    // 注册模拟的 Cordis 服务：attachments（透传 base64 图块）与 compaction（对接摘要接力）
    services.set("attachments", {
      admitPromptContent: async (parts: unknown[]) => parts,
    });
    services.set("compaction", {
      compactNow: async () => await this.#runCompact("plugin-auto"),
    });
    services.set("sessionController", {
      resume: async () => virtualAgent,
      create: async () => virtualAgent,
      rename: async () => undefined,
      abort: async () => {
        await this.#acp.cancelTurn();
      },
    });

    const bridgeCtx: HostContextLike & Record<string, unknown> = {
      provide: (name: string, value: unknown) => {
        services.set(name, value);
        return () => services.delete(name);
      },
      get: (name: string) => services.get(name),
      effect: (execute: () => unknown) => {
        const res = execute();
        if (typeof res === "function") this.#disposers.push(res as () => void);
        return res;
      },
      on: (name: string, listener: (...args: unknown[]) => unknown) => {
        const list = this.#eventListeners.get(name) ?? [];
        list.push(listener);
        this.#eventListeners.set(name, list);
        return () => {
          const idx = list.indexOf(listener);
          if (idx >= 0) list.splice(idx, 1);
        };
      },
      systemPrompt: {
        section: (def: PromptSectionDefinition) => {
          this.#promptSections.push(def);
          return () => {
            const idx = this.#promptSections.indexOf(def);
            if (idx >= 0) this.#promptSections.splice(idx, 1);
          };
        },
      },
      tools: {
        register: (def: unknown) => this.#mcpServer.register(def),
      },
      agents: {
        roots: () => [virtualAgent],
      },
      sessions: {
        flush: async () => true,
      },
      sessionTitles: {
        titleOf: () => "solaris",
      },
    };

    // 3. 准备独立绘画私教课、按需截屏开关与网页 `/chat` 路由
    const artTeacherHandler =
      this.#config.artTeacher !== undefined
        ? createStandaloneArtTeacher({
            homeDir: this.#config.homeDir,
            baseUrl: this.#config.artTeacher.baseUrl,
            apiKey: this.#config.artTeacher.apiKey,
            ...(this.#config.artTeacher.model === undefined ? {} : { model: this.#config.artTeacher.model }),
            onLog: (event, detail) => appendHostLog(this.#config.homeDir, event, detail),
          })
        : undefined;

    const seeNowOverride = async (action: "status" | "on" | "off") => {
      if (action === "status") {
        return { ok: true, enabled: readScreenVisionEnabled(this.#config.homeDir), loaded: true };
      }
      const want = action === "on";
      await setScreenVisionEnabled(this.#config.homeDir, want);
      return { ok: true, enabled: want, loaded: true, live: true };
    };

    const chatRouteHandler = this.#chatHub.createRouteHandler({
      getEngineState: () => ({
        status: this.#acp.status,
        sessionId: this.#acp.sessionId,
        modelId: this.#acp.modelId,
        availableModels: this.#acp.availableModels,
        usage: this.#acp.usage,
        proxyUrl: this.#acp.proxyInfo.url,
      }),
      sendWebMessage: async (text, images) => {
        const content: Array<Record<string, unknown>> = [];
        if (text !== "") content.push({ type: "text", text });
        for (const img of images) {
          content.push({ type: "image", data: img.data, mimeType: img.mimeType });
        }
        await dispatchInbound({ id: `web-${Date.now().toString(36)}`, content, source: { kind: "web" } }, false, "web");
      },
      setModel: async (modelId) => {
        await this.#acp.setModel(modelId);
      },
      compactNow: async () => await this.#runCompact("manual-web"),
      cancelTurn: async () => {
        await this.#acp.cancelTurn();
      },
      queryUsage: async () => await this.#syncQuotaPool("manual"),
    });

    const dashboardPort = this.#config.dashboardPort ?? this.#config.plugin?.life?.statusPort ?? 7788;
    const pluginConfig: MindPluginConfig = {
      ...(this.#config.plugin ?? {}),
      homeDir: this.#config.homeDir,
      mode: this.#config.plugin?.mode ?? "reflect",
      sessionId: this.#virtualSessionId,
      sessionTitle: this.#config.plugin?.sessionTitle ?? "solaris",
      wake: { mode: "persona", ...(this.#config.plugin?.wake ?? {}) },
      life: {
        ...(this.#config.plugin?.life ?? {}),
        statusPort: dashboardPort,
        ...(this.#config.dashboardToken === undefined ? {} : { dashboardToken: this.#config.dashboardToken }),
      },
      hostOverrides: {
        mountStandardPreset: false,
        ...(artTeacherHandler === undefined ? {} : { artClass: artTeacherHandler }),
        seeNowService: seeNowOverride,
        dashboardExtraRoutes: chatRouteHandler,
        dashboardHasChatTab: true,
      },
    };

    // 4. 装配 Solaris 核心插件（注册全部 37 个工具、心跳、QQ/微信桥、语音、Dashboard）
    this.#stopping = false;
    apply(bridgeCtx, pluginConfig);
    // 轮询等待异步 `loadHome` 与 `refreshMemoryCatalog` 载入完整人格（最多 5 秒）后再拉起 `agy acp`
    const waitStart = Date.now();
    while (Date.now() - waitStart < 5_000) {
      const rendered = this.#renderStaticPersona();
      if (rendered.includes("<人设>") && rendered.length >= 1500 && this.#mcpServer.listToolNames().length > 1) {
        // 额外等 200ms 让异步记忆目录（room/notes/目录.md）也刷新进 statePromptSnapshot
        await new Promise((r) => setTimeout(r, 200));
        break;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    await this.#syncAgentFiles();

    // 5. 启动长驻 `agy acp --agent solaris`（Gemini Neon + 系统代理）
    const { sessionId, modelId } = await this.#acp.start();
    if (this.#acp.personaBaseline === null) {
      const snap = computeMutablePersonaSnapshot(this.#config.homeDir);
      await this.#acp.setPersonaBaseline(snap.hashes);
    }
    this.#started = true;
    appendHostLog(this.#config.homeDir, "host-ready", {
      sessionId,
      modelId,
      mcpUrl,
      dashboardPort,
      toolsCount: this.#mcpServer.listToolNames().length,
      proxy: this.#acp.proxyInfo.url,
      proxySource: this.#acp.proxyInfo.source,
    });

    // 启动后立即同步一次 Antigravity 额度池与饱腹值；
    // 平时每 10 分钟空闲自动刷新，若额度池已见底（假死）则每 2 分钟巡检一次以便池子一刷新就立刻苏醒
    void this.#syncQuotaPool("boot");
    if (this.#quotaTimer !== null) clearInterval(this.#quotaTimer);
    this.#quotaTimer = setInterval(() => {
      if (this.#stopping || this.#acp.isBusy) return;
      const minIntervalMs = this.#lastQuotaEmpty ? 2 * 60_000 : 8 * 60_000;
      if (Date.now() - this.#lastQuotaSyncAt < minIntervalMs) return;
      void this.#syncQuotaPool(this.#lastQuotaEmpty ? "recovery-poll" : "periodic");
    }, 2 * 60_000);
    this.#quotaTimer.unref?.();

    return { mcpUrl, sessionId, modelId, dashboardPort };
  }

  async #syncQuotaPool(reason: string): Promise<string> {
    if (this.#stopping) return "";
    if (this.#quotaSyncing && reason !== "manual") return "";
    this.#quotaSyncing = true;
    try {
      const text = await this.#acp.queryUsage();
      const snap: QuotaPoolSnapshot | null = parseAgyUsageQuota(text, this.#acp.modelId);
      if (snap !== null) {
        writeQuotaPoolSnapshot(this.#config.homeDir, snap);
        this.#lastQuotaSyncAt = Date.now();
        this.#lastQuotaEmpty = snap.empty;
        this.#turnsSinceQuotaSync = 0;
        appendHostLog(this.#config.homeDir, "quota-pool-sync", {
          reason,
          activePool: snap.activePool,
          fiveHourPct: snap.fiveHourPct,
          weeklyPct: snap.weeklyPct,
          effectivePct: snap.effectivePct,
          fullness: snap.fullness,
          empty: snap.empty,
        });
      }
      return text;
    } catch (err) {
      if (reason === "manual") throw err;
      appendHostLog(this.#config.homeDir, "quota-pool-sync-error", {
        reason,
        message: err instanceof Error ? err.message : String(err),
      });
      return "";
    } finally {
      this.#quotaSyncing = false;
    }
  }

  async #runCompact(reason: string): Promise<{ oldSessionId: string; newSessionId: string; summary: string }> {
    if (this.#compacting) throw new Error("上下文整理正在进行中");
    this.#compacting = true;
    try {
      this.#emitBridgeEvent("compaction/start");
      const res = await this.#acp.compactByHandoff(reason);
      await this.#chatHub.appendItem({
        id: `cmp-${Date.now().toString(36)}`,
        ts: new Date().toISOString(),
        role: "system",
        source: "system",
        text: `上下文已整理接力（原因：${reason}，新会话 ${res.newSessionId.slice(0, 8)}）。\n\n${res.summary}`,
      });
      this.#emitBridgeEvent("compaction/summary", { summary: res.summary });
      return res;
    } finally {
      this.#compacting = false;
    }
  }

  async #maybeAutoCompact(): Promise<void> {
    if (this.#compacting || this.#acp.isBusy) return;
    const used = this.#acp.usage?.used ?? 0;
    if (used < this.#compactThreshold) return;
    try {
      await this.#runCompact(`auto-threshold-${used}`);
    } catch (err) {
      appendHostLog(this.#config.homeDir, "auto-compact-failed", {
        used,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    this.#started = false;
    if (this.#quotaTimer !== null) {
      clearInterval(this.#quotaTimer);
      this.#quotaTimer = null;
    }
    const reloadState = (globalThis as unknown as { __solarisReload?: { stops?: Array<() => void> } }).__solarisReload;
    if (reloadState?.stops) {
      for (const fn of reloadState.stops) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
      reloadState.stops = [];
    }
    for (const stop of this.#disposers) {
      try {
        stop();
      } catch {
        // ignore
      }
    }
    this.#disposers = [];
    await this.#acp.stop();
    await this.#mcpServer.stop();
  }
}
