import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SolarisMcpServer, writeAntigravityMcpConfig } from "../src/index.js";

async function rpc(url: string, body: unknown, token?: string): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

describe("SolarisMcpServer", () => {
  let server: SolarisMcpServer | null = null;
  let tmpDir: string | null = null;

  afterEach(async () => {
    if (server !== null) {
      await server.stop();
      server = null;
    }
    if (tmpDir !== null) {
      await rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("exposes registered Solaris tools over Streamable HTTP MCP with text & image content", async () => {
    const events: string[] = [];
    server = new SolarisMcpServer({
      port: 0,
      bearerToken: "secret-123",
      onToolEvent: (ev) => events.push(`${ev.phase}:${ev.toolName}`),
    });

    server.register({
      name: "echo_text",
      description: "返回文本",
      parameters: { type: "object", properties: { msg: { type: "string" } }, required: ["msg"] },
      output: { render: (_a: unknown, v: unknown) => [{ type: "text", text: (v as { text: string }).text }] },
      execute: async (args: Record<string, unknown>) => ({ text: `收到:${String(args.msg)}` }),
    });

    server.register({
      name: "show_pic",
      description: "返回图片",
      parameters: { type: "object", properties: {} },
      output: {
        render: () => [
          { type: "text", text: "这是一张图" },
          { type: "image", data: "AAAA", mediaType: "image/jpeg" },
        ],
      },
      execute: async () => ({ ok: true }),
    });

    const { url } = await server.start();

    // Missing token -> 401
    const unauth = await rpc(url, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(unauth.status).toBe(401);

    // Initialize
    const init = await rpc(url, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, "secret-123");
    expect(init.status).toBe(200);
    expect((init.json as { result: { serverInfo: { name: string } } }).result.serverInfo.name).toBe("solaris-mcp");

    // List tools
    const list = await rpc(url, { jsonrpc: "2.0", id: 2, method: "tools/list" }, "secret-123");
    const tools = (list.json as { result: { tools: Array<{ name: string }> } }).result.tools;
    expect(tools.map((t) => t.name)).toEqual(["echo_text", "show_pic"]);

    // Call text tool
    const call1 = await rpc(
      url,
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo_text", arguments: { msg: "早安" } } },
      "secret-123",
    );
    expect((call1.json as { result: { content: Array<{ type: string; text: string }> } }).result.content).toEqual([
      { type: "text", text: "收到:早安" },
    ]);

    // Call image tool (mediaType -> mimeType)
    const call2 = await rpc(
      url,
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "show_pic", arguments: {} } },
      "secret-123",
    );
    expect((call2.json as { result: { content: unknown[] } }).result.content).toEqual([
      { type: "text", text: "这是一张图" },
      { type: "image", data: "AAAA", mimeType: "image/jpeg" },
    ]);

    expect(events).toEqual(["start:echo_text", "done:echo_text", "start:show_pic", "done:show_pic"]);
  });

  it("enforces guard denials cleanly without throwing", async () => {
    server = new SolarisMcpServer({
      port: 0,
      guard: (name) => (name === "blocked" ? { allow: false, reason: "能力档不足" } : { allow: true }),
    });
    server.register({ name: "blocked", description: "受限", execute: () => ({ text: "不应执行" }) });
    const { url } = await server.start();

    const res = await rpc(url, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "blocked", arguments: {} } });
    const result = (res.json as { result: { isError?: boolean; content: Array<{ text: string }> } }).result;
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe("能力档不足");
  });

  it("writes valid .agents/mcp_config.json with eager tool flags", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "solaris-mcp-test-"));
    const cfgPath = await writeAntigravityMcpConfig(tmpDir, "http://127.0.0.1:7789/mcp", {
      bearerToken: "tok",
      eagerTools: ["qq_reply", "recall"],
    });
    const parsed = JSON.parse(await readFile(cfgPath, "utf8")) as {
      mcpServers: { solaris: { serverUrl: string; headers: { Authorization: string }; tools: Record<string, { eager: boolean }> } };
    };
    expect(parsed.mcpServers.solaris.serverUrl).toBe("http://127.0.0.1:7789/mcp");
    expect(parsed.mcpServers.solaris.headers.Authorization).toBe("Bearer tok");
    expect(parsed.mcpServers.solaris.tools["qq_reply"]?.eager).toBe(true);
  });
});
