import { describe, expect, it } from "vitest";
import { startHeartbeat, defaultPrompt } from "../src/heartbeat.js";

const fakeHost = (sent: unknown[], flushed: { n: number }) => ({
  agents: {
    roots: () => [
      {
        session: { id: "s1" },
        followup: (message: unknown) => {
          sent.push(message);
        },
      },
    ],
  },
  sessions: {
    flush: async () => {
      flushed.n += 1;
      return true;
    },
  },
  makeUserMessage: (text: string) => ({ id: "m1", role: "user", content: [{ type: "text", text }] }),
});

describe("心跳", () => {
  it("tick 只更新状态，不叫醒", async () => {
    const sent: unknown[] = [];
    const flushed = { n: 0 };
    let ticks = 0;

    const handle = startHeartbeat(fakeHost(sent, flushed), {
      onTick: () => {
        ticks += 1;
      },
      shouldWake: () => true,
    });

    await handle.tick();
    handle.stop();

    expect(ticks).toBe(1);
    expect(sent).toHaveLength(0);
  });

  it("阈值到了才叫醒，叫醒后冷却", async () => {
    const sent: unknown[] = [];
    const flushed = { n: 0 };

    const handle = startHeartbeat(fakeHost(sent, flushed), {
      shouldWake: () => true,
      facts: () => "孤独 0.7",
    });

    expect(await handle.wake()).toBe(true);
    const message = sent[0] as { content: Array<{ text: string }> };
    expect(message.content[0]?.text).toContain("孤独 0.7");

    // 冷却期内不会再叫醒
    expect(await handle.wake()).toBe(false);
    expect(sent).toHaveLength(1);
    handle.stop();
  });

  it("没到阈值就不叫醒", async () => {
    const sent: unknown[] = [];
    const flushed = { n: 0 };
    const handle = startHeartbeat(fakeHost(sent, flushed), { shouldWake: () => false });

    expect(await handle.wake()).toBe(false);
    expect(sent).toHaveLength(0);
    handle.stop();
  });

  it("心跳只报告事件和事实", () => {
    const prompt = defaultPrompt("现在 16:00。");
    expect(prompt).toBe("（心跳事件）\n现在 16:00。");
    expect(defaultPrompt("")).toBe("（心跳事件）");
  });
});
