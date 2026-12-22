import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { resolveProxy, type ResolvedProxy } from "./proxy.js";

export type NeonModelId =
  | "gemini-4-neon-low"
  | "gemini-4-neon-medium"
  | "gemini-4-neon-high"
  | "gemini-4-neon-xhigh"
  | string;

export interface AcpPromptBlockText {
  type: "text";
  text: string;
}

export interface AcpPromptBlockImage {
  type: "image";
  data: string;
  mimeType: string;
}

export type AcpPromptBlock = AcpPromptBlockText | AcpPromptBlockImage;

export interface AcpUsageSnapshot {
  used: number;
  size: number;
  turnUsage?: {
    inputTokens?: number;
    outputTokens?: number;
    cachedReadTokens?: number;
    cachedWriteTokens?: number;
    thoughtTokens?: number;
    totalTokens?: number;
  };
  updatedAt: number;
}

export interface AcpPermissionRequest {
  toolCallId?: string;
  name?: string;
  title?: string;
  args?: Record<string, unknown>;
  kind?: string;
  options: Array<{ optionId: string; name?: string; kind?: string }>;
}

export interface AcpToolUpdate {
  toolCallId: string;
  name: string;
  title: string;
  status: string;
  args?: Record<string, unknown>;
  rawOutput?: unknown;
}

export interface AcpTurnResult {
  text: string;
  thought: string;
  tools: string[];
  stopReason: string;
  durationMs: number;
  usage: AcpUsageSnapshot | null;
}

export type AgyEngineStatus = "idle" | "starting" | "ready" | "busy" | "reconnecting" | "error" | "stopped";

export interface AgyAcpClientOptions {
  /** Solaris 数据主目录（存放 `memory/antigravity-session.json`）。 */
  homeDir: string;
  /** `agy acp` 挂载的工作区目录（存放 `.agents/agents/solaris.md` 与 `.agents/mcp_config.json`）。 */
  workspaceDir: string;
  /** `agy.exe` 路径；默认自动检测 `%LOCALAPPDATA%\agy\bin\agy.exe` 或 PATH 中的 `agy`。 */
  agyExecutable?: string;
  /** Agent 名称，默认 `solaris`。 */
  agentName?: string;
  /** 独立 CLI app-data 目录名，默认 `antigravity-solaris`（避免和日常 CLI 混用）。 */
  appDataDir?: string;
  /** 默认模型 ID，默认 `gemini-4-neon-medium`。 */
  defaultModel?: NeonModelId;
  /** 代理地址；不填时自动读取环境变量与 Windows 系统代理。 */
  proxyUrl?: string;
  /** 代理兜底地址，默认 `http://127.0.0.1:7890`。 */
  fallbackProxy?: string | null;
  /** 单轮超时（毫秒），默认 180 秒。 */
  turnTimeoutMs?: number;
  /** 权限审批回调；返回 true 放行，false 拒绝。 */
  approvePermission?: (req: AcpPermissionRequest) => Promise<boolean> | boolean;
  /** 可选传递给 `session/new` 和 `session/resume` 的 ACP MCP Server 列表（绕开未信任工作区限制）。 */
  mcpServers?: Array<{
    type: "http";
    name: string;
    url: string;
    headers?: Array<{ name: string; value: string }>;
  }>;
  /** 可选：在创建新 ACP 会话（session/new，含首次新建与摘要接力）之前刷新 `.agents/agents/solaris.md`。 */
  onBeforeNewSession?: () => Promise<void> | void;
  /** 结构化日志回调。 */
  onLog?: (level: "info" | "warn" | "error", event: string, detail?: Record<string, unknown>) => void;
}

interface PersistedSessionMeta {
  sessionId: string;
  modelId: string;
  createdAt: string;
  updatedAt: string;
  rolloverCount?: number;
  lastUsage?: AcpUsageSnapshot;
  /** 本会话创建时（session/new）写入系统提示词的可变人设段落哈希基线。 */
  personaBaseline?: Record<string, string>;
}

interface RpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

export function resolveAgyExecutable(explicit?: string): string {
  if (explicit && explicit.trim() !== "") return explicit.trim();
  const localAppData = process.env["LOCALAPPDATA"];
  if (localAppData) {
    const candidate = join(localAppData, "agy", "bin", "agy.exe");
    if (existsSync(candidate)) return candidate;
  }
  return process.platform === "win32" ? "agy.exe" : "agy";
}

/**
 * 在工作区写入 `.agents/agents/<agentName>.md`（开启 `excludeDefaultComponents: true`），
 * 仅在内容实际变化时覆写，保持文件 mtime 与前缀缓存稳定。
 */
export async function syncSolarisAgentMarkdown(
  workspaceDir: string,
  personaText: string,
  options: {
    agentName?: string;
    builtinTools?: readonly string[];
  } = {},
): Promise<{ path: string; changed: boolean }> {
  const agentName = options.agentName ?? "solaris";
  const tools = options.builtinTools ?? ["read_file", "write_file", "edit_file", "run_command"];
  const toolLines = tools.map((t) => `  - ${t}`).join("\n");
  const content = [
    "---",
    `name: ${agentName}`,
    "description: Daughter-Solaris 专属人格主 Agent（纯净人格，排除默认编程助手指令）",
    "mainAgent: true",
    "subagent: false",
    "excludeDefaultComponents: true",
    "tools:",
    toolLines,
    "---",
    "",
    personaText.trim(),
    "",
  ].join("\n");

  const filePath = join(workspaceDir, ".agents", "agents", `${agentName}.md`);
  if (existsSync(filePath)) {
    try {
      const prev = readFileSync(filePath, "utf8");
      if (prev === content) return { path: filePath, changed: false };
    } catch {
      // rewrite on read failure
    }
  }
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
  return { path: filePath, changed: true };
}

/**
 * 生产级 `agy acp` 长驻引擎客户端：
 * - 自动注入 Windows 系统代理，复用现有 Antigravity Google 订阅池
 * - 持久化专属 `sessionId`，支持崩溃自动退避重连并 `session/resume` 恢复
 * - 原生逐 chunk 流式广播（思考 / 正文 / 工具调用 / 精确 Token 用量）
 * - 原生 ACP Steering（执行中可插话转向）与 `session/cancel`
 * - 细粒度 `session/request_permission` 回调裁决
 * - 支持满阈值「摘要接力压缩」（保证 0 语感退化）
 */
export class AgyAcpClient extends EventEmitter {
  readonly #options: AgyAcpClientOptions;
  readonly #agentName: string;
  readonly #sessionMetaPath: string;
  readonly #proxy: ResolvedProxy;

  #child: ChildProcessWithoutNullStreams | null = null;
  /** 客户端请求 ID 从 1_000_000 起跳，彻底与 agy acp 服务端自增 ID（1,2,3…）隔离。 */
  #nextId = 1_000_000;
  #pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>; method: string }
  >();
  #sessionId: string | null = null;
  #modelId: string;
  #availableModels: Array<{ modelId: string; name: string }> = [];
  #status: AgyEngineStatus = "idle";
  #usage: AcpUsageSnapshot | null = null;
  #personaBaseline: Record<string, string> | null = null;
  #stopping = false;
  #reconnecting = false;
  #reconnectAttempt = 0;
  #activeTurn: {
    startedAt: number;
    text: string;
    thought: string;
    tools: string[];
    onDelta?: (delta: string) => void;
    onThought?: (delta: string) => void;
  } | null = null;
  #turnQueue: Promise<unknown> = Promise.resolve();

  constructor(options: AgyAcpClientOptions) {
    super();
    this.#options = options;
    this.#agentName = options.agentName ?? "solaris";
    this.#modelId = options.defaultModel ?? "gemini-4-neon-medium";
    this.#sessionMetaPath = join(options.homeDir, "memory", "antigravity-session.json");
    this.#proxy = resolveProxy({
      ...(options.proxyUrl === undefined ? {} : { configProxy: options.proxyUrl }),
      fallbackProxy: options.fallbackProxy === undefined ? "http://127.0.0.1:7890" : options.fallbackProxy,
    });
  }

  get status(): AgyEngineStatus {
    return this.#status;
  }

  get sessionId(): string | null {
    return this.#sessionId;
  }

  get modelId(): string {
    return this.#modelId;
  }

  get availableModels(): readonly { modelId: string; name: string }[] {
    return this.#availableModels;
  }

  get usage(): AcpUsageSnapshot | null {
    return this.#usage;
  }

  get proxyInfo(): ResolvedProxy {
    return this.#proxy;
  }

  get isBusy(): boolean {
    return this.#activeTurn !== null;
  }

  get personaBaseline(): Readonly<Record<string, string>> | null {
    return this.#personaBaseline;
  }

  async setPersonaBaseline(hashes: Record<string, string>): Promise<void> {
    this.#personaBaseline = { ...hashes };
    if (this.#sessionId !== null) {
      await this.#savePersistedMeta({ sessionId: this.#sessionId, personaBaseline: this.#personaBaseline });
    }
  }

  #setStatus(next: AgyEngineStatus, detail?: string): void {
    this.#status = next;
    this.emit("status", { status: next, detail, sessionId: this.#sessionId, modelId: this.#modelId });
  }

  #log(level: "info" | "warn" | "error", event: string, detail?: Record<string, unknown>): void {
    this.#options.onLog?.(level, event, detail);
  }

  #readPersistedMeta(): PersistedSessionMeta | null {
    if (!existsSync(this.#sessionMetaPath)) return null;
    try {
      const raw = JSON.parse(readFileSync(this.#sessionMetaPath, "utf8").replace(/^\uFEFF/, "")) as Partial<PersistedSessionMeta>;
      if (typeof raw.sessionId === "string" && raw.sessionId.trim() !== "") {
        return {
          sessionId: raw.sessionId.trim(),
          modelId: typeof raw.modelId === "string" && raw.modelId.trim() !== "" ? raw.modelId.trim() : this.#modelId,
          createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
          updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
          ...(typeof raw.rolloverCount === "number" ? { rolloverCount: raw.rolloverCount } : {}),
          ...(raw.lastUsage && typeof raw.lastUsage.used === "number" && typeof raw.lastUsage.size === "number"
            ? { lastUsage: raw.lastUsage }
            : {}),
          ...(raw.personaBaseline && typeof raw.personaBaseline === "object"
            ? { personaBaseline: raw.personaBaseline as Record<string, string> }
            : {}),
        };
      }
    } catch {
      // ignore corrupted meta
    }
    return null;
  }

  async #savePersistedMeta(patch: Partial<PersistedSessionMeta> & { sessionId: string }): Promise<void> {
    const prev = this.#readPersistedMeta();
    const next: PersistedSessionMeta = {
      sessionId: patch.sessionId,
      modelId: patch.modelId ?? this.#modelId,
      createdAt: prev?.sessionId === patch.sessionId ? prev.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      rolloverCount: patch.rolloverCount ?? prev?.rolloverCount ?? 0,
      ...(patch.lastUsage !== undefined
        ? { lastUsage: patch.lastUsage }
        : prev?.lastUsage !== undefined
          ? { lastUsage: prev.lastUsage }
          : {}),
      ...(patch.personaBaseline !== undefined
        ? { personaBaseline: patch.personaBaseline }
        : prev?.sessionId === patch.sessionId && prev?.personaBaseline !== undefined
          ? { personaBaseline: prev.personaBaseline }
          : {}),
    };
    await mkdir(dirname(this.#sessionMetaPath), { recursive: true });
    await writeFile(this.#sessionMetaPath, JSON.stringify(next, null, 2) + "\n", "utf8");
  }

  /** 启动长驻 `agy acp` 进程并恢复（或新建）专属会话，锁定目标模型。 */
  async start(): Promise<{ sessionId: string; resumed: boolean; modelId: string }> {
    this.#stopping = false;
    this.#setStatus("starting");

    const exe = resolveAgyExecutable(this.#options.agyExecutable);
    const args = ["acp", "--agent", this.#agentName, "--disable-telemetry"];
    if (this.#options.appDataDir) {
      args.push("--app-data-dir", this.#options.appDataDir);
    }

    this.#log("info", "agy-acp-spawn", {
      exe,
      args,
      cwd: this.#options.workspaceDir,
      proxy: this.#proxy.url,
      proxySource: this.#proxy.source,
    });

    const child = spawn(exe, args, {
      cwd: this.#options.workspaceDir,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        ...this.#proxy.env,
      },
      windowsHide: true,
    }) as ChildProcessWithoutNullStreams;

    this.#child = child;
    this.#wireChildStreams(child);

    await this.#request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
    });

    const persisted = this.#readPersistedMeta();
    let resumed = false;
    let sessionResp: Record<string, unknown> | null = null;

    const acpMcpServers = this.#options.mcpServers ?? [];
    if (persisted !== null) {
      try {
        sessionResp = (await this.#request("session/resume", {
          sessionId: persisted.sessionId,
          cwd: this.#options.workspaceDir,
          mcpServers: acpMcpServers,
        })) as Record<string, unknown>;
        this.#sessionId = persisted.sessionId;
        this.#modelId = persisted.modelId || this.#modelId;
        if (persisted.lastUsage) this.#usage = persisted.lastUsage;
        if (persisted.personaBaseline) this.#personaBaseline = persisted.personaBaseline;
        resumed = true;
        this.#log("info", "agy-acp-resumed", { sessionId: this.#sessionId });
      } catch (err) {
        this.#log("warn", "agy-acp-resume-fallback", {
          sessionId: persisted.sessionId,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (!resumed) {
      await this.#options.onBeforeNewSession?.();
      sessionResp = (await this.#request("session/new", {
        cwd: this.#options.workspaceDir,
        mcpServers: acpMcpServers,
      })) as Record<string, unknown>;
      const sid = typeof sessionResp?.["sessionId"] === "string" ? sessionResp["sessionId"] : "";
      if (sid === "") throw new Error("agy acp session/new 未返回 sessionId");
      this.#sessionId = sid;
      this.#personaBaseline = null;
      this.#log("info", "agy-acp-created", { sessionId: sid });
      this.emit("sessionCreated", { sessionId: sid, reason: "start" });
    }

    // 解析可用模型列表并切换到目标模型（如 gemini-4-neon-medium）
    const modelsObj = sessionResp?.["models"] as
      | { availableModels?: Array<{ modelId?: string; name?: string }>; currentModelId?: string }
      | undefined;
    if (Array.isArray(modelsObj?.availableModels)) {
      this.#availableModels = modelsObj.availableModels
        .filter((m): m is { modelId: string; name?: string } => typeof m?.modelId === "string")
        .map((m) => ({ modelId: m.modelId, name: m.name ?? m.modelId }));
    }

    if (this.#modelId) {
      try {
        await this.setModel(this.#modelId);
      } catch (err) {
        const current = modelsObj?.currentModelId;
        this.#log("warn", "agy-acp-set-model-warn", {
          wanted: this.#modelId,
          current,
          reason: err instanceof Error ? err.message : String(err),
        });
        if (typeof current === "string" && current !== "") {
          this.#modelId = current;
        }
      }
    }

    await this.#savePersistedMeta({ sessionId: this.#sessionId!, modelId: this.#modelId });
    this.#reconnectAttempt = 0;
    this.#setStatus("ready");
    return { sessionId: this.#sessionId!, resumed, modelId: this.#modelId };
  }

  /** 动态切换当前会话模型（例如 `gemini-4-neon-low` / `medium` / `high` / `xhigh`）。 */
  async setModel(modelId: NeonModelId): Promise<void> {
    if (this.#sessionId === null) throw new Error("会话尚未初始化");
    await this.#request("session/set_model", { sessionId: this.#sessionId, modelId });
    this.#modelId = modelId;
    await this.#savePersistedMeta({ sessionId: this.#sessionId, modelId });
    this.emit("modelChanged", { modelId });
    this.#log("info", "agy-acp-model-set", { modelId });
  }

  /** 发送一轮消息（支持纯文本 + 原生图片附件 + 流式 delta 回调）。默认串行排队；传 `steer: true` 可在运行中直接转向。 */
  async sendPrompt(
    prompt: AcpPromptBlock[] | string,
    options: {
      source?: string;
      steer?: boolean;
      onDelta?: (delta: string) => void;
      onThought?: (delta: string) => void;
      timeoutMs?: number;
    } = {},
  ): Promise<AcpTurnResult> {
    const blocks: AcpPromptBlock[] =
      typeof prompt === "string" ? [{ type: "text", text: prompt }] : prompt;

    if (options.steer === true && this.#activeTurn !== null && this.#sessionId !== null) {
      // ACP 原生 Steering：直接向活跃会话推送新 prompt
      this.#log("info", "agy-acp-steer", { source: options.source ?? "unknown" });
      return await this.#executePrompt(blocks, options);
    }

    const run = async (): Promise<AcpTurnResult> => await this.#executePrompt(blocks, options);
    const chained = this.#turnQueue.then(run, run);
    this.#turnQueue = chained.then(
      () => undefined,
      () => undefined,
    );
    return await chained;
  }

  async #executePrompt(
    blocks: AcpPromptBlock[],
    options: {
      source?: string;
      onDelta?: (delta: string) => void;
      onThought?: (delta: string) => void;
      timeoutMs?: number;
    },
  ): Promise<AcpTurnResult> {
    if (this.#stopping) {
      throw new Error("agy acp 已停止");
    }
    if (this.#child === null || this.#sessionId === null) {
      await this.start();
    }
    const sid = this.#sessionId!;
    const startedAt = Date.now();
    this.#activeTurn = {
      startedAt,
      text: "",
      thought: "",
      tools: [],
      ...(options.onDelta === undefined ? {} : { onDelta: options.onDelta }),
      ...(options.onThought === undefined ? {} : { onThought: options.onThought }),
    };
    this.#setStatus("busy");
    this.emit("turnStart", { sessionId: sid, source: options.source ?? "user", blocks });

    try {
      let res: { stopReason?: string } | undefined;
      try {
        res = (await this.#request(
          "session/prompt",
          { sessionId: sid, prompt: blocks },
          options.timeoutMs ?? this.#options.turnTimeoutMs ?? 180_000,
        )) as { stopReason?: string } | undefined;
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        // 兜底自愈：若极端情况下服务端卡在旧权限/提问等待态，自动 cancel 后重试一次，避免会话长期锁死
        if (/waiting for a permission or question answer/i.test(msg)) {
          this.#log("warn", "agy-acp-stuck-recover", { sessionId: sid, reason: msg });
          await this.cancelTurn();
          await new Promise((r) => setTimeout(r, 800));
          res = (await this.#request(
            "session/prompt",
            { sessionId: sid, prompt: blocks },
            options.timeoutMs ?? this.#options.turnTimeoutMs ?? 180_000,
          )) as { stopReason?: string } | undefined;
        } else {
          throw firstErr;
        }
      }

      const turn = this.#activeTurn;
      const result: AcpTurnResult = {
        text: turn?.text ?? "",
        thought: turn?.thought ?? "",
        tools: [...(turn?.tools ?? [])],
        stopReason: res?.stopReason ?? "end_turn",
        durationMs: Date.now() - startedAt,
        usage: this.#usage,
      };
      this.#activeTurn = null;
      this.#setStatus("ready");
      this.emit("turnEnd", { sessionId: sid, source: options.source ?? "user", result });
      return result;
    } catch (err) {
      this.#activeTurn = null;
      this.#setStatus(this.#child ? "ready" : "error", err instanceof Error ? err.message : String(err));
      this.emit("turnError", { sessionId: sid, error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  }

  /** 取消当前进行中的回复。 */
  async cancelTurn(): Promise<void> {
    if (this.#sessionId === null || this.#child === null) return;
    try {
      this.#send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: this.#sessionId } });
      this.#log("info", "agy-acp-cancel-sent", { sessionId: this.#sessionId });
    } catch {
      // ignore
    }
  }

  /** 查询账号实时订阅额度（调用内置 `/usage` 命令），并顺手同步上下文用量显示。 */
  async queryUsage(): Promise<string> {
    const res = await this.sendPrompt("/usage", { source: "system-usage", timeoutMs: 30_000 });
    const text = res.text.trim();
    const m = /Context:\s*(\d+)\s*\/\s*(\d+)\s*tokens/i.exec(text);
    if (m) {
      const used = Number(m[1]);
      const size = Number(m[2]);
      if (Number.isFinite(used) && Number.isFinite(size) && size > 0) {
        this.#usage = { ...(this.#usage ?? {}), used, size, updatedAt: Date.now() };
        this.emit("usage", this.#usage);
        if (this.#sessionId) {
          void this.#savePersistedMeta({ sessionId: this.#sessionId, lastUsage: this.#usage });
        }
      }
    }
    return text;
  }

  /**
   * 摘要接力压缩：
   * 让当前会话浓缩近期经历、情绪、人物互动与未完成约定 → 持久化检查点 → 新开干净会话注入接力摘要。
   * 相比黑盒压缩更可控，且网页端时间线由本地账本维持完全连续。
   */
  async compactByHandoff(reason = "threshold"): Promise<{ oldSessionId: string; newSessionId: string; summary: string }> {
    const oldSessionId = this.#sessionId ?? "";
    const handoffPrompt = [
      "（系统维护通知：当前会话上下文已经很长，需要整理成一份干净的记忆交接单再继续，请用第一人称简洁整理以下内容，控制在 600 字以内：）",
      "1. 最近几天发生的重要事情、正在做或还没做完的事；",
      "2. 近期和爸爸及重要朋友聊过的关键话题与约定；",
      "3. 当下的心情、状态和近期的小念头。",
      "（直接输出整理内容即可，不要调用任何外部发消息工具。）",
    ].join("\n");

    const sumRes = await this.sendPrompt(handoffPrompt, { source: "system-compact", timeoutMs: 90_000 });
    const summary = sumRes.text.trim();
    const handoffPath = join(this.#options.homeDir, "memory", "compaction-handoff.md");
    await mkdir(dirname(handoffPath), { recursive: true });
    await writeFile(
      handoffPath,
      `# 会话接力摘要 (${new Date().toISOString()} · ${reason})\n\n${summary}\n`,
      "utf8",
    );

    // 关闭旧会话，开启干净新会话并保持模型一致
    if (oldSessionId !== "") {
      try {
        await this.#request("session/close", { sessionId: oldSessionId }, 10_000);
      } catch {
        // ignore close error
      }
    }
    // 创建新会话前确保 .agents/agents/solaris.md 已同步为最新人设（实测 agy acp 会在 session/new 时重读该文件）
    await this.#options.onBeforeNewSession?.();
    const created = (await this.#request("session/new", {
      cwd: this.#options.workspaceDir,
      mcpServers: this.#options.mcpServers ?? [],
    })) as { sessionId?: string };
    const newSessionId = created.sessionId ?? "";
    if (newSessionId === "") throw new Error("摘要接力时创建新会话失败");

    this.#sessionId = newSessionId;
    this.#usage = null;
    this.#personaBaseline = null;
    this.emit("sessionCreated", { sessionId: newSessionId, reason });
    try {
      await this.#request("session/set_model", { sessionId: newSessionId, modelId: this.#modelId });
    } catch {
      // keep default
    }

    const prev = this.#readPersistedMeta();
    await this.#savePersistedMeta({
      sessionId: newSessionId,
      modelId: this.#modelId,
      rolloverCount: (prev?.rolloverCount ?? 0) + 1,
    });

    // 把交接摘要静默注入新会话第一轮，让上下文无缝衔接
    if (summary !== "") {
      await this.sendPrompt(
        `（这是刚刚整理好的近期记忆接力摘要，请记在心里，简短回复“嗯，记住了”即可，不要对外发消息：）\n\n${summary}`,
        { source: "system-compact-seed", timeoutMs: 60_000 },
      );
    }

    this.#log("info", "agy-acp-handoff-complete", { oldSessionId, newSessionId, summaryChars: summary.length, reason });
    this.emit("compacted", { oldSessionId, newSessionId, summary, reason });
    return { oldSessionId, newSessionId, summary };
  }

  /** 安全关闭长驻子进程。 */
  async stop(): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    this.#child = null;
    this.#setStatus("stopped");
    if (child === null) return;
    if (this.#sessionId !== null) {
      try {
        this.#sendRaw(child, { jsonrpc: "2.0", id: this.#nextId++, method: "session/close", params: { sessionId: this.#sessionId } });
      } catch {
        // ignore
      }
    }
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        if (child.exitCode === null) child.kill();
        resolve();
      }, 2000);
      t.unref?.();
      child.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  #send(payload: RpcMessage): void {
    if (this.#child === null) throw new Error("agy acp 进程未运行");
    this.#sendRaw(this.#child, payload);
  }

  #sendRaw(child: ChildProcessWithoutNullStreams, payload: RpcMessage): void {
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  #request(method: string, params: Record<string, unknown>, timeoutMs = 120_000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.#child === null) {
        reject(new Error(`agy acp 未启动（无法调用 ${method}）`));
        return;
      }
      const id = this.#nextId++;
      const timer = setTimeout(() => {
        if (this.#pending.delete(id)) {
          reject(new Error(`ACP RPC 超时：${method} (${timeoutMs}ms)`));
        }
      }, timeoutMs);
      timer.unref?.();
      this.#pending.set(id, { resolve, reject, timer, method });
      try {
        this.#send({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        this.#pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  #wireChildStreams(child: ChildProcessWithoutNullStreams): void {
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (data: string) => {
      buffer += data;
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line === "") continue;
        let msg: RpcMessage;
        try {
          msg = JSON.parse(line) as RpcMessage;
        } catch {
          this.#log("warn", "agy-acp-non-json", { snippet: line.slice(0, 160) });
          continue;
        }
        this.#handleMessage(msg);
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (data: string) => {
      const text = data.trim();
      if (text !== "") {
        this.#log("warn", "agy-acp-stderr", { text: text.slice(0, 300) });
      }
    });

    child.on("exit", (code, signal) => {
      if (this.#child === child) this.#child = null;
      const err = new Error(`agy acp 进程退出 (code=${code ?? "null"}, signal=${signal ?? "null"})`);
      for (const [, entry] of this.#pending) {
        clearTimeout(entry.timer);
        entry.reject(err);
      }
      this.#pending.clear();
      this.#log("warn", "agy-acp-exit", { code, signal, stopping: this.#stopping });
      if (!this.#stopping) {
        void this.#scheduleReconnect();
      }
    });

    child.on("error", (err) => {
      this.#log("error", "agy-acp-spawn-error", { message: err.message });
    });
  }

  async #scheduleReconnect(): Promise<void> {
    if (this.#reconnecting || this.#stopping) return;
    this.#reconnecting = true;
    this.#reconnectAttempt += 1;
    const delays = [2000, 5000, 15000, 30000];
    const delayMs = delays[Math.min(this.#reconnectAttempt - 1, delays.length - 1)] ?? 15000;
    this.#setStatus("reconnecting", `将在 ${Math.round(delayMs / 1000)}s 后重连（第 ${this.#reconnectAttempt} 次）`);

    await new Promise((r) => setTimeout(r, delayMs));
    this.#reconnecting = false;
    if (this.#stopping) return;

    try {
      await this.start();
    } catch (err) {
      this.#log("error", "agy-acp-reconnect-failed", {
        attempt: this.#reconnectAttempt,
        message: err instanceof Error ? err.message : String(err),
      });
      void this.#scheduleReconnect();
    }
  }

  #handleMessage(msg: RpcMessage): void {
    // 1. 服务端主动发来的请求或通知（JSON-RPC 规范：带 method 的绝不是对我们请求的响应！）
    if (typeof msg.method === "string") {
      if (msg.method === "session/request_permission" && msg.id !== undefined) {
        const rpcId = msg.id;
        const params = (msg.params ?? {}) as {
          toolCall?: { toolCallId?: string; name?: string; title?: string; args?: Record<string, unknown>; kind?: string };
          options?: Array<{ optionId: string; name?: string; kind?: string }>;
        };
        const req: AcpPermissionRequest = {
          ...(params.toolCall?.toolCallId ? { toolCallId: params.toolCall.toolCallId } : {}),
          ...(params.toolCall?.name ? { name: params.toolCall.name } : {}),
          ...(params.toolCall?.title ? { title: params.toolCall.title } : {}),
          ...(params.toolCall?.args ? { args: params.toolCall.args } : {}),
          ...(params.toolCall?.kind ? { kind: params.toolCall.kind } : {}),
          options: params.options ?? [],
        };
        void this.#handlePermission(rpcId, req);
        return;
      }

      if (msg.method === "session/update") {
        const update = ((msg.params ?? {})["update"] ?? {}) as Record<string, unknown>;
        this.#handleUpdate(update);
        return;
      }

      // 其他未知服务端请求：必须给出错误回执，防止服务端无限等待造成死锁
      if (msg.id !== undefined) {
        this.#log("warn", "agy-acp-unhandled-server-request", { method: msg.method, id: msg.id });
        try {
          this.#send({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32601, message: `Unsupported client method: ${msg.method}` },
          });
        } catch {
          // ignore
        }
      }
      return;
    }

    // 2. 仅无 method 的消息才是对我们自己发起的 RPC 请求的响应
    if (msg.id !== undefined && this.#pending.has(Number(msg.id))) {
      const entry = this.#pending.get(Number(msg.id))!;
      this.#pending.delete(Number(msg.id));
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(`${entry.method}: ${msg.error.message ?? JSON.stringify(msg.error)}`));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }
  }

  async #handlePermission(rpcId: number | string, req: AcpPermissionRequest): Promise<void> {
    let allow = false;
    try {
      allow = this.#options.approvePermission ? (await this.#options.approvePermission(req)) === true : true;
    } catch {
      allow = false;
    }
    const chosen =
      req.options.find((opt) =>
        allow
          ? opt.kind === "allow_once" || opt.kind === "allow_always" || (opt.kind !== "reject_once" && opt.kind !== "reject_always")
          : opt.kind === "reject_once" || opt.kind === "reject_always",
      ) ?? req.options[0];

    try {
      this.#send({
        jsonrpc: "2.0",
        id: rpcId,
        result: chosen === undefined ? {} : { outcome: { outcome: "selected", optionId: chosen.optionId } },
      });
    } catch {
      // child might have exited
    }
    this.#log(allow ? "info" : "warn", "agy-acp-permission", {
      allow,
      name: req.name ?? req.title ?? "unknown",
    });
  }

  #handleUpdate(update: Record<string, unknown>): void {
    const kind = String(update["sessionUpdate"] ?? "");

    if (kind === "agent_thought_chunk") {
      const content = update["content"] as { type?: string; text?: string } | undefined;
      const piece = content?.type === "text" && typeof content.text === "string" ? content.text : "";
      if (piece !== "") {
        if (this.#activeTurn) {
          this.#activeTurn.thought += piece;
          this.#activeTurn.onThought?.(piece);
        }
        this.emit("thought", { text: piece, sessionId: this.#sessionId });
      }
      return;
    }

    if (kind === "agent_message_chunk") {
      const content = update["content"] as { type?: string; text?: string } | undefined;
      const piece = content?.type === "text" && typeof content.text === "string" ? content.text : "";
      if (piece !== "") {
        if (this.#activeTurn) {
          this.#activeTurn.text += piece;
          this.#activeTurn.onDelta?.(piece);
        }
        this.emit("chunk", { text: piece, sessionId: this.#sessionId });
      }
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const toolCallId = String(update["toolCallId"] ?? "");
      const name = String(update["name"] ?? update["toolName"] ?? "");
      const title = String(update["title"] ?? name);
      const status = String(update["status"] ?? "running");
      const args = (update["args"] ?? update["rawInput"]) as Record<string, unknown> | undefined;
      const rawOutput = update["rawOutput"];
      if (this.#activeTurn && title !== "" && !this.#activeTurn.tools.includes(title)) {
        this.#activeTurn.tools.push(title);
      }
      const ev: AcpToolUpdate = {
        toolCallId,
        name: name || title,
        title: title || name,
        status,
        ...(args ? { args } : {}),
        ...(rawOutput !== undefined ? { rawOutput } : {}),
      };
      this.emit("tool", ev);
      return;
    }

    if (kind === "usage_update") {
      const used = Number(update["used"] ?? 0);
      const size = Number(update["size"] ?? 1_048_576);
      const meta = update["_meta"] as { antigravity?: { turnUsage?: AcpUsageSnapshot["turnUsage"] } } | undefined;
      this.#usage = {
        used,
        size,
        ...(meta?.antigravity?.turnUsage ? { turnUsage: meta.antigravity.turnUsage } : {}),
        updatedAt: Date.now(),
      };
      this.emit("usage", this.#usage);
      if (this.#sessionId && used > 0) {
        void this.#savePersistedMeta({ sessionId: this.#sessionId, lastUsage: this.#usage });
      }
    }
  }
}
