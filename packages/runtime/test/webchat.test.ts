import { describe, expect, it } from "vitest";
import { initHome } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";
import { startWebChat } from "@daughter/runtime";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-07T22:00:00+08:00");
const TZ = "Asia/Shanghai";

class FakeLlm {
  readonly calls: unknown[] = [];
  constructor(private readonly reply: string) {}
  async complete(request: unknown): Promise<{ text: string; model?: string }> {
    this.calls.push(request);
    return { text: this.reply };
  }
}

async function start(
  reply = "在。",
): Promise<{ port: number; close(): Promise<void>; llm: FakeLlm }> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  const llm = new FakeLlm(reply);

  const handle = await startWebChat({
    homeDir: DIR,
    llm: llm as never,
    fs,
    port: 0,
    timezone: TZ,
  });

  return { port: handle.port, close: handle.close, llm };
}

describe("网页窗：她自己的一个说话的地方", () => {
  it("打开首页能看到她", async () => {
    const server = await start();
    try {
      const html = await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
      expect(html).toContain("索拉里斯");
    } finally {
      await server.close();
    }
  });

  it("说一句，她回一句", async () => {
    const server = await start("嗯。");
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/say`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "在吗" }),
      });
      const data = (await response.json()) as { reply?: string };
      expect(data.reply).toBe("嗯。");
      expect(server.llm.calls).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it("空话不叫她", async () => {
    const server = await start();
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/say`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "   " }),
      });
      expect(response.status).toBe(400);
      expect(server.llm.calls).toHaveLength(0);
    } finally {
      await server.close();
    }
  });
});
