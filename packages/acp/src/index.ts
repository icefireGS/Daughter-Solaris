import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

/**
 * 工具窗口。
 *
 * 她自己是一个人，但**手是借的**——DSH 的 agent 有完整的工具（读文件、
 * 跑命令、上网），而我们的 runtime 没有。所以：需要动手的时候，
 * 起一个 DSH 的 ACP 进程，把活交给它，用完就关。
 *
 * 协议是 ACP v1（JSON-RPC over stdio），官方入口：
 *
 *   ELECTRON_RUN_AS_NODE=1 "<DSH exe>" "<asar>/…/dsh/lib/bin.js" --profile acp
 *
 * 两件事必须守住：
 *   1. **用她自己的 key**（DEEPSEEK_API_KEY 从她的配置里读）——DSH 只是工具，
 *      不该花 DSH 的额度。
 *   2. **权限要过她的能力档**：DSH 会发 session/request_permission，
 *      答不答应由我们按策略决定，不是全放行。
 */

export interface ToolWindowOptions {
  /** DSH 的可执行文件（Electron）。 */
  executable: string;
  /** asar 里的 dsh CLI 入口。 */
  cliScript: string;
  /** 用她自己的 key。 */
  apiKey: string;
  /** 她能在哪个工作目录里动手。 */
  cwd: string;
  /** 单次任务最长多久（毫秒）。默认 3 分钟。 */
  timeoutMs?: number;
  /**
   * 权限策略：收到 DSH 的请求时怎么答。
   * 返回 true = 允许，false = 拒绝，undefined = 用默认（拒绝）。
   */
  approve?: (request: PermissionRequest) => boolean;
  onLog?: (level: "info" | "warn", message: string) => void;
}

export interface PermissionRequest {
  toolName?: string;
  title?: string;
  options: Array<{ optionId: string; name: string; kind?: string }>;
}

export interface ToolRunResult {
  /** 她这次真正做成了什么（助手最后说的话）。 */
  text: string;
  /** 用过哪些工具。 */
  tools: string[];
  /** 被拒了几次权限。 */
  denied: number;
  stopReason?: string;
}

export interface ToolWindow {
  run(prompt: string): Promise<ToolRunResult>;
  close(): Promise<void>;
}

interface RpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string };
}

const DEFAULT_TIMEOUT_MS = 3 * 60_000;

/** 起一个工具窗口，握手完就绪。 */
export async function openToolWindow(options: ToolWindowOptions): Promise<ToolWindow> {
  const child = spawn(options.executable, [options.cliScript, "--profile", "acp"], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", DEEPSEEK_API_KEY: options.apiKey },
    windowsHide: true,
  }) as ChildProcessWithoutNullStreams;

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; method: string }
  >();

  let exited: Error | null = null;
  const chunks: string[] = [];
  const tools: string[] = [];
  let denied = 0;
  let stopReason: string | undefined;

  const send = (payload: RpcMessage): void => {
    if (exited !== null) return;
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  };

  const request = (method: string, params: Record<string, unknown>): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (exited !== null) {
        reject(exited);
        return;
      }

      const id = nextId++;
      pending.set(id, { resolve, reject, method });
      send({ jsonrpc: "2.0", id, method, params });

      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`${method} 超时`));
      }, timeoutMs);
      timer.unref?.();
    });

  const handle = (message: RpcMessage): void => {
    // 我们的请求有回音了
    if (message.id !== undefined && pending.has(Number(message.id))) {
      const entry = pending.get(Number(message.id))!;
      pending.delete(Number(message.id));

      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message ?? "失败"}`));
      else entry.resolve(message.result);
      return;
    }

    // 服务端反过来问我们：要不要允许这个工具调用
    if (message.method === "session/request_permission" && message.id !== undefined) {
      const params = (message.params ?? {}) as {
        toolCall?: { title?: string; toolName?: string };
        options?: Array<{ optionId: string; name: string; kind?: string }>;
      };
      const request: PermissionRequest = {
        ...(params.toolCall?.title === undefined ? {} : { title: params.toolCall.title }),
        ...(params.toolCall?.toolName === undefined ? {} : { toolName: params.toolCall.toolName }),
        options: params.options ?? [],
      };

      const allow = options.approve?.(request) === true;

      if (!allow) denied += 1;

      const chosen =
        request.options.find((option) =>
          allow ? option.kind !== "reject_once" && option.kind !== "reject_always" : option.kind === "reject_once",
        ) ?? request.options[0];

      send({
        jsonrpc: "2.0",
        id: message.id,
        result: chosen === undefined ? {} : { outcome: { outcome: "selected", optionId: chosen.optionId } },
      });

      options.onLog?.(
        allow ? "info" : "warn",
        `${allow ? "允许" : "拒绝"}了工具调用：${request.title ?? request.toolName ?? "?"}`,
      );
      return;
    }

    // 她说了什么 / 用了什么工具
    if (message.method === "session/update") {
      const params = (message.params ?? {}) as { update?: Record<string, unknown> };
      const update = params.update ?? {};
      const kind = String(update["sessionUpdate"] ?? "");

      if (kind === "agent_message_chunk") {
        const content = update["content"] as { type?: string; text?: string } | undefined;
        if (content?.type === "text" && typeof content.text === "string") chunks.push(content.text);
        return;
      }

      if (kind === "tool_call" || kind === "tool_call_update") {
        const title = String(update["title"] ?? update["toolName"] ?? "");
        if (title !== "" && !tools.includes(title)) tools.push(title);
      }
    }
  };

  child.stdout.setEncoding("utf8");
  let buffer = "";
  child.stdout.on("data", (data: string) => {
    buffer += data;
    let index: number;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line === "") continue;

      // stdout 只留给 JSON-RPC；混进来的东西记一笔，不当协议
      try {
        handle(JSON.parse(line) as RpcMessage);
      } catch {
        options.onLog?.("warn", `工具窗口输出了非协议内容：${line.slice(0, 120)}`);
      }
    }
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (data: string) => {
    const text = data.trim();
    if (text !== "") options.onLog?.("warn", `工具窗口 stderr：${text.slice(0, 200)}`);
  });

  const onExit = (code: number | null): void => {
    exited = new Error(`工具窗口退出了（code=${code ?? "?"}）`);
    for (const [, entry] of pending) entry.reject(exited);
    pending.clear();
  };
  child.on("exit", onExit);
  child.on("error", (error) => onExit(null) ?? options.onLog?.("warn", error.message));

  // 握手
  await request("initialize", { protocolVersion: 1, clientCapabilities: {} });
  const session = (await request("session/new", {
    cwd: options.cwd,
    mcpServers: [],
  })) as { sessionId?: string };

  const sessionId = session.sessionId;
  if (sessionId === undefined) throw new Error("工具窗口没给 sessionId");

  return {
    async run(prompt: string): Promise<ToolRunResult> {
      chunks.length = 0;
      tools.length = 0;
      denied = 0;
      stopReason = undefined;

      const result = (await request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: prompt }],
      })) as { stopReason?: string } | undefined;

      stopReason = result?.stopReason;

      return {
        text: chunks.join("").trim(),
        tools: [...tools],
        denied,
        ...(stopReason === undefined ? {} : { stopReason }),
      };
    },

    async close(): Promise<void> {
      try {
        await request("session/close", { sessionId });
      } catch {
        // 关不掉就直接杀，工具窗口没有需要体面的地方
      }
      child.stdin.end();
      setTimeout(() => {
        if (child.exitCode === null) child.kill();
      }, 3_000).unref?.();
    },
  };
}
