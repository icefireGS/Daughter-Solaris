import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveProxy,
  syncSolarisAgentMarkdown,
  ChatFeedHub,
  computeMutablePersonaSnapshot,
  diffMutablePersonaOverlay,
  parseAgyUsageQuota,
} from "../src/index.js";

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

  it("emits zero overlay when mutable persona is unchanged, and live-diffs only changed sections when habits/principles change", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "solaris-persona-sync-"));
    await mkdir(join(tmpDir, "memory"), { recursive: true });
    await writeFile(join(tmpDir, "memory", "principles.md"), "# 原则\n\n- 不骗爸。\n", "utf8");
    await writeFile(join(tmpDir, "memory", "habits.md"), "# 习惯\n\n- 白天小憩不超过九十分钟。\n", "utf8");
    await writeFile(join(tmpDir, "memory", "important.md"), "# 重要\n\n- 生日 2 月 8 日。\n", "utf8");

    const baseline = computeMutablePersonaSnapshot(tmpDir).hashes;

    // 1. 无改动时 0 字节覆盖
    const unchanged = diffMutablePersonaOverlay(tmpDir, baseline);
    expect(unchanged.changedKeys).toEqual([]);
    expect(unchanged.overlayText).toBe("");

    // 2. 改了习惯与原则后，只覆盖发生变化的段落
    await writeFile(
      join(tmpDir, "memory", "habits.md"),
      "# 习惯\n\n- 白天小憩不超过九十分钟。\n- 画完画记得放远看一遍。\n",
      "utf8",
    );
    const changed = diffMutablePersonaOverlay(tmpDir, baseline);
    expect(changed.changedKeys).toEqual(["habits"]);
    expect(changed.overlayText).toContain("人设与规矩实时更新");
    expect(changed.overlayText).toContain("画完画记得放远看一遍");
    expect(changed.overlayText).not.toContain("不骗爸");

    // 3. 新会话接力刷新基线后，覆盖回落为 0
    const afterRollover = diffMutablePersonaOverlay(tmpDir, changed.currentHashes);
    expect(afterRollover.changedKeys).toEqual([]);
    expect(afterRollover.overlayText).toBe("");
  });

  it("parses agy acp /usage markdown into quota pool snapshot and maps tighter limit to fullness", () => {
    const sample = [
      "### Session",
      "- Context: 17802 / 1048576 tokens (2%)",
      "- Total tokens: 120521 (input: 41815, cached read: 76695, output: 2011, incl. 1216 thinking)",
      "",
      "### Quota",
      "- **Gemini Models**",
      "  - Weekly Limit Remaining: 76% (resets 2026-12-28 21:41 CST)",
      "  - Five Hour Limit Remaining: 85% (resets 2026-12-23 00:08 CST)",
      "- **Claude and GPT models**",
      "  - Weekly Limit Remaining: 100%",
      "  - Five Hour Limit Remaining: 100%",
    ].join("\n");

    const snap = parseAgyUsageQuota(sample, "gemini-4-neon-medium");
    expect(snap).not.toBeNull();
    expect(snap!.activePool).toBe("Gemini Models");
    expect(snap!.fiveHourPct).toBe(85);
    expect(snap!.weeklyPct).toBe(76);
    expect(snap!.effectivePct).toBe(76);
    expect(snap!.fullness).toBe(0.76);
    expect(snap!.empty).toBe(false);
    expect(snap!.contextUsed).toBe(17802);
    expect(snap!.cachedReadTokens).toBe(76695);
    expect(snap!.pools).toHaveLength(2);
  });
});
