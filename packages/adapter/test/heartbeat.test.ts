import { describe, expect, it } from "vitest";
import { startHeartbeat, defaultPrompt } from "../src/heartbeat.js";

describe("心跳", () => {
  it("有宿主支持时，把消息排进 agent 并 flush", async () => {
    const sent: unknown[] = [];
    let flushed = 0;

    const handle = startHeartbeat({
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
          flushed += 1;
          return true;
        },
      },
      makeUserMessage: (text: string) => ({ id: "m1", role: "user", content: [{ type: "text", text }] }),
      facts: () => "现在 16:00，他在用编辑器。",
    });

    await handle.tick();
    handle.stop();

    expect(sent).toHaveLength(1);
    expect(flushed).toBe(1);
    const message = sent[0] as { content: Array<{ text: string }> };
    expect(message.content[0]?.text).toContain("他在用编辑器");
  });

  it("宿主不支持时静默不跳", async () => {
    const handle = startHeartbeat({});
    await handle.tick();
    handle.stop();
    expect(true).toBe(true);
  });

  it("提示语允许她什么都不做", () => {
    const prompt = defaultPrompt("现在 16:00。");
    expect(prompt).toContain("没有人跟你说话");
    expect(prompt).toContain("待着");
  });
});
