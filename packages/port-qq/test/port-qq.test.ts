import { describe, expect, it } from "vitest";
import { MouthQueue, connect, withToken, type WebSocketLike } from "@daughter/port-qq";

class FakeSocket implements WebSocketLike {
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }
}

function privateEvent(text: string, userId = 700003): string {
  return JSON.stringify({
    post_type: "message",
    message_type: "private",
    self_id: 99999,
    user_id: userId,
    message_id: 1,
    sender: { nickname: "爸" },
    message: [{ type: "text", data: { text } }],
  });
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("单嘴队列", () => {
  it("排队跑，按顺序", async () => {
    const queue = new MouthQueue();
    const order: number[] = [];

    queue.enqueue({ label: "a", run: async () => { await tick(); order.push(1); } });
    queue.enqueue({ label: "b", run: async () => { order.push(2); } });
    await queue.drain();

    expect(order).toEqual([1, 2]);
  });

  it("一个任务失败不堵住嘴", async () => {
    const queue = new MouthQueue();
    const order: string[] = [];

    await queue.enqueue({ label: "boom", run: async () => { throw new Error("坏了"); } });
    await queue.enqueue({ label: "ok", run: async () => { order.push("ok"); } });
    await queue.drain();

    expect(order).toEqual(["ok"]);
  });

  it("排太多就不接了——跟不上别假装跟得上", async () => {
    const queue = new MouthQueue({ maxPending: 2 });
    const slow = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

    queue.enqueue({ label: "1", run: slow });
    queue.enqueue({ label: "2", run: slow });
    const dropped = await queue.enqueue({ label: "3", run: slow });

    expect(dropped).toBeUndefined();
    await queue.drain();
  });
});

describe("OneBot 客户端", () => {
  it("token 走 query 参数", () => {
    expect(withToken("ws://127.0.0.1:3001", "abc")).toBe(
      "ws://127.0.0.1:3001?access_token=abc",
    );
    expect(withToken("ws://x/ws?self_id=1", "abc")).toContain("&access_token=abc");
    expect(withToken("ws://x", undefined)).toBe("ws://x");
  });

  it("收到消息 → 问她 → 把回答发回去", async () => {
    const socket = new FakeSocket();
    const heard: string[] = [];

    const handle = connect({
      url: "ws://test",
      onMessage: async (message) => {
        heard.push(message.text);
        return "在。";
      },
      transport: () => socket,
    });

    socket.onmessage?.({ data: privateEvent("在吗") });
    await tick();

    expect(heard).toEqual(["在吗"]);
    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0] ?? "{}").action).toBe("send_private_msg");

    handle.stop();
  });

  it("她自己发的回显不会绕回来", async () => {
    const socket = new FakeSocket();
    const heard: string[] = [];

    connect({
      url: "ws://test",
      selfId: "99999",
      onMessage: async (message) => {
        heard.push(message.text);
        return "嗯";
      },
      transport: () => socket,
    });

    socket.onmessage?.({ data: privateEvent("我说的话", 99999) });
    await tick();

    expect(heard).toEqual([]);
    expect(socket.sent).toHaveLength(0);
  });

  it("她选择不说话时就不发", async () => {
    const socket = new FakeSocket();

    connect({
      url: "ws://test",
      onMessage: async () => null,
      transport: () => socket,
    });

    socket.onmessage?.({ data: privateEvent("在吗") });
    await tick();

    expect(socket.sent).toHaveLength(0);
  });

  it("坏帧不会把她弄崩", async () => {
    const socket = new FakeSocket();

    const handle = connect({
      url: "ws://test",
      onMessage: async () => "嗯",
      transport: () => socket,
    });

    socket.onmessage?.({ data: "不是 json" });
    await tick();
    expect(socket.sent).toHaveLength(0);

    handle.stop();
  });
});
