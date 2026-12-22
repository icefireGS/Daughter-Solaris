import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createObserveScreenTool, readScreenVisionEnabled, setScreenVisionEnabled } from "../src/screen-capture.js";
import { createStandaloneArtTeacher } from "../src/art-teacher-client.js";
import { readArtClassState } from "@daughter/adapter";

describe("Phase 1: screen-capture & standalone art-teacher", () => {
  let tmpDir: string | null = null;

  afterEach(async () => {
    if (tmpDir !== null) {
      await rm(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("respects screen vision on/off switch and returns image when enabled", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "solaris-p1-"));
    expect(readScreenVisionEnabled(tmpDir)).toBe(true);

    const tool = createObserveScreenTool(tmpDir, {
      capture: async () => ({ ok: true, width: 1280, height: 720, bytes: 1234, mediaType: "image/jpeg", data: "FAKEB64" }),
    });

    const onRes = (await tool.execute({})) as { text: string; data?: string };
    expect(onRes.data).toBe("FAKEB64");
    expect(onRes.text).toContain("1280x720");

    await setScreenVisionEnabled(tmpDir, false);
    expect(readScreenVisionEnabled(tmpDir)).toBe(false);

    const offRes = (await tool.execute({})) as { text: string; data?: string };
    expect(offRes.data).toBeUndefined();
    expect(offRes.text).toContain("已关闭");
  });

  it("runs standalone ApiNebula art class lifecycle, handles failure without quota loss, and resumes cleanly", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "solaris-art-"));
    let callNum = 0;

    const mockFetch: typeof fetch = async () => {
      callNum += 1;
      if (callNum === 1) {
        // First start attempt fails -> must cancel without counting weekly quota!
        return new Response(JSON.stringify({ error: { message: "upstream 503" } }), { status: 503 });
      }
      if (callNum === 3) {
        // Mid-lesson say fails -> must pause lesson and preserve pendingTurn
        return new Response(JSON.stringify({ error: { message: "network reset" } }), { status: 502 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: `老师第 ${callNum} 次回复：画得很好，我们试试改一下光影。` } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const artClass = createStandaloneArtTeacher({
      homeDir: tmpDir,
      baseUrl: "https://api.apinebula.test/v1",
      apiKey: "test-key",
      fetchImpl: mockFetch,
    });

    // 1. Start fails on turn 0 -> cancelled, 0 quota used
    const r1 = await artClass({ action: "start", topic: "水彩小猫" });
    expect(r1).toContain("未计入本周上课次数");
    expect(readArtClassState(tmpDir).active).toBeNull();
    expect(readArtClassState(tmpDir).history).toHaveLength(0);

    // 2. Retry start succeeds -> turn 1
    const r2 = await artClass({ action: "start", topic: "水彩小猫", message: "老师好，我想画小猫" });
    expect(r2).toContain("老师第 2 次回复");
    expect(readArtClassState(tmpDir).active?.turns).toBe(1);

    // 3. Mid-lesson say fails -> paused with pendingTurn
    const r3 = await artClass({ action: "say", message: "我画好了草稿" });
    expect(r3).toContain("暂停计时");
    expect(readArtClassState(tmpDir).active?.pausedAt).toBeTypeOf("number");

    // 4. Resume succeeds -> replays pendingTurn -> turn 2
    const r4 = await artClass({ action: "resume" });
    expect(r4).toContain("老师第 4 次回复");
    expect(readArtClassState(tmpDir).active?.pausedAt).toBeUndefined();
    expect(readArtClassState(tmpDir).active?.turns).toBe(2);

    // 5. End archives lesson cleanly
    const r5 = await artClass({ action: "end" });
    expect(r5).toContain("本节绘画私教课已结束");
    expect(readArtClassState(tmpDir).active).toBeNull();
    expect(readArtClassState(tmpDir).history).toHaveLength(1);
  });
});
