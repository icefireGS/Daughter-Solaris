import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * 与 `@daughter/adapter` 的 `tools.ts` (`localDefineTool`) 完全兼容的工具定义形状。
 * 可以直接把 `SolarisMcpServer` 传给 `registerHerTools(mcpServer, homeDir, extras)`，
 * 零拷贝把全部 37+ 个 Solaris 工具暴露为标准 Streamable HTTP MCP Server。
 */
export interface SolarisToolDefinition {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
  output?: {
    schema?: Record<string, unknown>;
    render?: (args: unknown, value: unknown) => unknown;
  };
  execute: (args: Record<string, unknown>, exec?: unknown) => Promise<unknown> | unknown;
}

export interface McpContentText {
  type: "text";
  text: string;
}

export interface McpContentImage {
  type: "image";
  data: string;
  mimeType: string;
}

export type McpContentPart = McpContentText | McpContentImage;

export interface McpToolCallEvent {
  phase: "start" | "done" | "error";
  toolName: string;
  args: Record<string, unknown>;
  durationMs?: number;
  preview?: string;
  error?: string;
}

export interface SolarisMcpServerOptions {
  /** 监听端口，默认 7789（传 0 由操作系统分配空闲端口，便于测试）。 */
  port?: number;
  /** 绑定地址，默认 127.0.0.1（仅本机可访）。 */
  host?: string;
  /** 挂载路径，默认 /mcp。 */
  path?: string;
  /** 可选 Bearer token；设置后必须带 `Authorization: Bearer <token>`。 */
  bearerToken?: string;
  /** MCP Server 名称。 */
  serverName?: string;
  /** 工具调用前守卫（返回 `{ allow: false, reason }` 可拦截）。 */
  guard?: (toolName: string, args: Record<string, unknown>) => Promise<{ allow: boolean; reason?: string }> | { allow: boolean; reason?: string };
  /** 工具执行事件回调（供 Web /chat 与日志观测）。 */
  onToolEvent?: (event: McpToolCallEvent) => void;
}

/** 高频核心工具：默认在 `.agents/mcp_config.json` 中设为 `eager: true`，省去额外读 schema 轮次。 */
export const DEFAULT_EAGER_TOOLS: readonly string[] = [
  "qq_reply",
  "wechat_reply",
  "recall",
  "remember",
  "read_memory",
  "take_rest",
  "feel",
  "observe",
  "observe_screen",
  "custom_event",
  "lookup_person",
  "send_sticker",
  "art_class",
];

function normalizeInputSchema(parameters?: Record<string, unknown>): Record<string, unknown> {
  if (parameters === undefined || parameters === null || typeof parameters !== "object") {
    return { type: "object", properties: {} };
  }
  if (parameters["type"] === "object" && typeof parameters["properties"] === "object") {
    return parameters;
  }
  return { type: "object", properties: parameters };
}

function toMcpContent(rendered: unknown, rawValue: unknown): McpContentPart[] {
  const parts: McpContentPart[] = [];
  const list = Array.isArray(rendered) ? rendered : rendered !== undefined ? [rendered] : [];
  for (const item of list) {
    if (item === null || item === undefined) continue;
    if (typeof item === "string") {
      if (item !== "") parts.push({ type: "text", text: item });
      continue;
    }
    if (typeof item !== "object") {
      parts.push({ type: "text", text: String(item) });
      continue;
    }
    const obj = item as Record<string, unknown>;
    if (obj["type"] === "image" && typeof obj["data"] === "string" && obj["data"] !== "") {
      const mimeType =
        typeof obj["mimeType"] === "string"
          ? obj["mimeType"]
          : typeof obj["mediaType"] === "string"
            ? obj["mediaType"]
            : "image/png";
      parts.push({ type: "image", data: obj["data"], mimeType });
      continue;
    }
    if (obj["type"] === "text" && typeof obj["text"] === "string") {
      parts.push({ type: "text", text: obj["text"] });
      continue;
    }
    parts.push({ type: "text", text: JSON.stringify(obj) });
  }

  if (parts.length === 0) {
    if (rawValue !== null && typeof rawValue === "object" && typeof (rawValue as { text?: unknown }).text === "string") {
      parts.push({ type: "text", text: (rawValue as { text: string }).text });
    } else {
      parts.push({ type: "text", text: typeof rawValue === "string" ? rawValue : JSON.stringify(rawValue ?? "") });
    }
  }
  return parts;
}

function previewContent(parts: readonly McpContentPart[]): string {
  const texts = parts
    .map((p) => (p.type === "text" ? p.text : `[image ${p.mimeType}]`))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return texts.slice(0, 180);
}

export class SolarisMcpServer {
  readonly #tools = new Map<string, SolarisToolDefinition>();
  readonly #options: Required<Pick<SolarisMcpServerOptions, "port" | "host" | "path" | "serverName">> &
    Omit<SolarisMcpServerOptions, "port" | "host" | "path" | "serverName">;
  #server: Server | null = null;
  #boundPort = 0;

  constructor(options: SolarisMcpServerOptions = {}) {
    this.#options = {
      ...options,
      port: options.port ?? 7789,
      host: options.host ?? "127.0.0.1",
      path: options.path ?? "/mcp",
      serverName: options.serverName ?? "solaris-mcp",
    };
  }

  /** 注册一个 Solaris 工具（兼容 `ToolHost.register`）。返回取消注册函数。 */
  register(definition: unknown): () => void {
    const def = definition as Partial<SolarisToolDefinition> | null | undefined;
    if (def === null || def === undefined || typeof def.name !== "string" || def.name.trim() === "") {
      throw new Error("MCP 工具定义缺少有效 name");
    }
    if (typeof def.execute !== "function") {
      throw new Error(`MCP 工具 ${def.name} 缺少 execute 函数`);
    }
    const name = def.name.trim();
    const normalized: SolarisToolDefinition = {
      name,
      description: typeof def.description === "string" ? def.description : name,
      ...(def.parameters === undefined ? {} : { parameters: def.parameters }),
      ...(def.output === undefined ? {} : { output: def.output }),
      execute: def.execute,
    };
    this.#tools.set(name, normalized);
    return () => {
      if (this.#tools.get(name) === normalized) {
        this.#tools.delete(name);
      }
    };
  }

  listToolNames(): string[] {
    return [...this.#tools.keys()];
  }

  /** 生成精简的 MCP 工具参数速查表（注入 `solaris.md` 静态前缀，命中 Prompt Cache，消除懒加载猜参）。 */
  renderToolCheatSheet(serverName = this.#options.serverName): string {
    if (this.#tools.size === 0) return "";
    const lines = [
      `## Solaris 专属工具（通过 call_mcp_tool 调用，ServerName 固定为 "${serverName}"）`,
    ];
    for (const tool of this.#tools.values()) {
      const schema = normalizeInputSchema(tool.parameters);
      const props = (schema["properties"] ?? {}) as Record<string, { type?: string }>;
      const req = new Set(Array.isArray(schema["required"]) ? (schema["required"] as string[]) : []);
      const paramStr = Object.entries(props)
        .map(([k, v]) => `${k}${req.has(k) ? "*" : ""}:${v?.type ?? "any"}`)
        .join(", ");
      const brief = tool.description.replace(/\s+/g, " ").slice(0, 72);
      lines.push(`- ${tool.name}(${paramStr}): ${brief}`);
    }
    return lines.join("\n");
  }

  hasTool(name: string): boolean {
    return this.#tools.has(name);
  }

  get url(): string {
    const port = this.#boundPort || this.#options.port;
    return `http://${this.#options.host}:${port}${this.#options.path}`;
  }

  get port(): number {
    return this.#boundPort;
  }

  async start(): Promise<{ url: string; port: number }> {
    if (this.#server !== null) {
      return { url: this.url, port: this.#boundPort };
    }
    const server = createServer((req, res) => {
      void this.#handleHttp(req, res);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.#options.port, this.#options.host, () => {
        server.off("error", reject);
        resolve();
      });
    });
    const addr = server.address();
    this.#boundPort = typeof addr === "object" && addr !== null ? addr.port : this.#options.port;
    this.#server = server;
    return { url: this.url, port: this.#boundPort };
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    if (server === null) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  async #handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reqUrl = new URL(req.url ?? "/", `http://${this.#options.host}`);
    if (reqUrl.pathname !== this.#options.path) {
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }

    const expectedToken = this.#options.bearerToken?.trim() ?? "";
    if (expectedToken !== "") {
      const auth = req.headers.authorization ?? "";
      if (auth !== `Bearer ${expectedToken}`) {
        res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
    }

    if (req.method === "GET" || req.method === "DELETE") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, server: this.#options.serverName, tools: this.#tools.size }));
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }

    let raw = "";
    try {
      raw = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        req.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > 10 * 1024 * 1024) {
            reject(new Error("payload_too_large"));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
      });
    } catch (err) {
      res.writeHead(413, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: String(err) }));
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
      return;
    }

    const msg = payload as { id?: string | number | null; method?: string; params?: Record<string, unknown> };
    if (msg.id === undefined) {
      // JSON-RPC notification (e.g. notifications/initialized, notifications/roots/list_changed)
      res.writeHead(202);
      res.end();
      return;
    }

    const response = await this.#dispatchRpc(msg.id, String(msg.method ?? ""), msg.params ?? {});
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(response));
  }

  async #dispatchRpc(
    id: string | number | null,
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (method === "initialize") {
      const protocolVersion =
        typeof params["protocolVersion"] === "string" ? params["protocolVersion"] : "2025-03-26";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.#options.serverName, version: "0.1.0" },
        },
      };
    }

    if (method === "server/discover" || method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      const tools = [...this.#tools.values()].map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: normalizeInputSchema(tool.parameters),
      }));
      return { jsonrpc: "2.0", id, result: { tools } };
    }

    if (method === "tools/call") {
      const toolName = typeof params["name"] === "string" ? params["name"].trim() : "";
      const args =
        params["arguments"] !== null && typeof params["arguments"] === "object" && !Array.isArray(params["arguments"])
          ? (params["arguments"] as Record<string, unknown>)
          : {};
      const tool = this.#tools.get(toolName);
      if (tool === undefined) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `未知工具：${toolName}` }],
            isError: true,
          },
        };
      }

      if (this.#options.guard !== undefined) {
        const verdict = await this.#options.guard(toolName, args);
        if (!verdict.allow) {
          const reason = verdict.reason?.trim() || `当前不允许调用工具 ${toolName}。`;
          this.#options.onToolEvent?.({ phase: "error", toolName, args, error: reason });
          return {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: reason }],
              isError: true,
            },
          };
        }
      }

      const started = Date.now();
      this.#options.onToolEvent?.({ phase: "start", toolName, args });
      try {
        const rawValue = await tool.execute(args, { source: "mcp" });
        const rendered =
          typeof tool.output?.render === "function" ? tool.output.render(args, rawValue) : undefined;
        const content = toMcpContent(rendered, rawValue);
        const durationMs = Date.now() - started;
        this.#options.onToolEvent?.({
          phase: "done",
          toolName,
          args,
          durationMs,
          preview: previewContent(content),
        });
        return { jsonrpc: "2.0", id, result: { content } };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const durationMs = Date.now() - started;
        this.#options.onToolEvent?.({ phase: "error", toolName, args, durationMs, error: message });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `工具 ${toolName} 执行失败：${message}` }],
            isError: true,
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }
}

export interface WriteMcpConfigOptions {
  serverId?: string;
  bearerToken?: string;
  eagerTools?: readonly string[];
  timeoutSeconds?: number;
}

/**
 * 在目标工作区生成 `.agents/mcp_config.json`，让 `agy acp` 自动连接本地 Solaris MCP Server。
 */
export async function writeAntigravityMcpConfig(
  workspaceDir: string,
  serverUrl: string,
  options: WriteMcpConfigOptions = {},
): Promise<string> {
  const serverId = options.serverId ?? "solaris";
  const eagerList = options.eagerTools ?? DEFAULT_EAGER_TOOLS;
  const toolsConfig: Record<string, { eager: boolean }> = {};
  for (const name of eagerList) {
    toolsConfig[name] = { eager: true };
  }
  const serverEntry: Record<string, unknown> = {
    serverUrl,
    timeoutSeconds: options.timeoutSeconds ?? 180,
    tools: toolsConfig,
  };
  if (options.bearerToken !== undefined && options.bearerToken.trim() !== "") {
    serverEntry["headers"] = { Authorization: `Bearer ${options.bearerToken.trim()}` };
  }
  const agentsDir = join(workspaceDir, ".agents");
  await mkdir(agentsDir, { recursive: true });
  const filePath = join(agentsDir, "mcp_config.json");
  await writeFile(
    filePath,
    JSON.stringify({ mcpServers: { [serverId]: serverEntry } }, null, 2) + "\n",
    "utf8",
  );
  return filePath;
}
