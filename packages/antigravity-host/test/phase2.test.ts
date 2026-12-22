import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveProxy, syncSolarisAgentMarkdown, ChatFeedHub } from "../src/index.js";

describe("Phase 2: proxy, solaris.md sync, and Web ChatFeedHub", () => {
  let tmpDir: string | null = null;
  let httpSrv: Server | null = null;

  afterEach(async () => {
    if (httpSrv !== null) {
      await new Promise<void>((r) => httpSrv!.close(() => r()));
      httpSrv = null;
    }
    if (tmpDir !== null) {
      await rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("resolves proxy cleanly with NO_PROXY and NODE_USE_ENV_PROXY=1", () => {
    const p = resolveProxy({ configProxy: "127.0.0.1:7890" });
    expect(p.url).toBe("http://127.0.0.1:7890");
    expect(p.source).toBe("config");
    expect(p.env["HTTPS_PROXY"]).toBe("http://127.0.0.1:7890");
    expect(p.env["NO_PROXY"]).toContain("127.0.0.1");
    expect(p.env["NODE_USE_ENV_PROXY"]).toBe("1");
  });

  it("syncs .agents/agents/solaris.md with excludeDefaultComponents: true and avoids unnecessary rewrites", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "solaris-md-"));
    const first = await syncSolarisAgentMarkdown(tmpDir, "你是 Solaris。");
    expect(first.changed).toBe(true);
    const body = await readFile(first.path, "utf8");
    expect(body).toContain("excludeDefaultComponents: true");
    expect(body).toContain("mainAgent: true");
    expect(body).toContain("你是 Solaris。");

    const second = await syncSolarisAgentMarkdown(tmpDir, "你是 Solaris。");
    expect(second.changed).toBe(false);
  });

  it("serves /chat HTML and handles /api/chat/state & /api/chat/send routes", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "solaris-chat-"));
    const hub = new ChatFeedHub(tmpDir);
    const sent: string[] = [];
    const route = hub.createRouteHandler({
      getEngineState: () => ({
        status: "ready",
        sessionId: "sess-12345678",
        modelId: "gemini-4-neon-medium",
        availableModels: [{ modelId: "gemini-4-neon-medium", name: "Gemini Neon (Medium)" }],
        usage: { used: 12000, size: 1048576, updatedAt: Date.now() },
        proxyUrl: "http://127.0.0.1:7890",
      }),
      sendWebMessage: async (text) => {
        sent.push(text);
      },
      setModel: async () => undefined,
      compactNow: async () => ({ oldSessionId: "a", newSessionId: "b", summary: "ok" }),
      cancelTurn: async () => undefined,
      queryUsage: async () => "quota ok",
    });

    httpSrv = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      void route(req, res, url).then((handled) => {
        if (!handled) {
          res.writeHead(404).end();
        }
      });
    });
    await new Promise<void>((r) => httpSrv!.listen(0, "127.0.0.1", r));
    const addr = httpSrv.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    const htmlRes = await fetch(`${base}/chat`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain("Solaris · 专属会话");

    const stRes = await fetch(`${base}/api/chat/state`);
    const stJson = (await stRes.json()) as { ok: boolean; engine: { modelId: string } };
    expect(stJson.ok).toBe(true);
    expect(stJson.engine.modelId).toBe("gemini-4-neon-medium");

    const sendRes = await fetch(`${base}/api/chat/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "早安女儿" }),
    });
    expect(sendRes.status).toBe(200);
    expect(sent).toEqual(["早安女儿"]);
  });
});
