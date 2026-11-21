import { describe, expect, it, vi } from "vitest";
import {
  connect,
  parseFriendRequest,
  parseIncoming,
  threadOf,
  type WebSocketLike,
} from "@daughter/port-wechat";

function fakeSocket(): { socket: WebSocketLike; sent: string[] } {
  const sent: string[] = [];
  const socket: WebSocketLike = {
    send: (data) => sent.push(data),
    close: () => undefined,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  return { socket, sent };
}

describe("微信协议", () => {
  it("私聊消息归一化", () => {
    const message = parseIncoming({
      id: "m1",
      kind: "private",
      sender: "wxid_abc",
      senderName: "爸",
      content: "在吗",
      timestamp: 1,
      ts: 1234,
    });
    expect(message?.kind).toBe("private");
    expect(message?.text).toBe("在吗");
    expect(message?.senderName).toBe("爸");
    expect(threadOf(message!)).toBe("wechat:wxid_abc");
  });

  it("群消息带 room 和 @ 标记", () => {
    const message = parseIncoming({
      id: "m2",
      kind: "group",
      sender: "wxid_abc",
      senderName: "老王",
      content: "@索拉里斯 在吗",
      mentionedSelf: true,
      roomId: "123@chatroom",
      images: ["C:/tmp/a.png", 42],
    });
    expect(message?.roomId).toBe("123@chatroom");
    expect(message?.mentionedSelf).toBe(true);
    expect(message?.images).toEqual(["C:/tmp/a.png"]);
    expect(threadOf(message!)).toBe("wechat:group:123@chatroom");
  });

  it("认不出的消息返回 null", () => {
    expect(parseIncoming({ kind: "system" })).toBeNull();
    expect(parseIncoming(null)).toBeNull();
  });

  it("好友请求归一化", () => {
    expect(
      parseFriendRequest({
        flag: "wxf-1",
        userId: "wxid_new",
        nickname: "新朋友",
        comment: "我是小明",
      }),
    ).toEqual({ flag: "wxf-1", userId: "wxid_new", nickname: "新朋友", comment: "我是小明" });
    expect(parseFriendRequest({ flag: "" })).toBeNull();
  });
});

describe("微信客户端", () => {
  it("连上后发 hello，收到消息能交出去", async () => {
    const { socket, sent } = fakeSocket();
    const onMessage = vi.fn();
    const handle = connect({
      url: "ws://127.0.0.1:3002",
      token: "t",
      transport: () => socket,
      onMessage,
    });
    socket.onopen?.();
    expect(JSON.parse(sent[0]!).type).toBe("hello");
    expect(handle.connected()).toBe(true);

    socket.onmessage?.({
      data: JSON.stringify({ type: "ready", selfId: "wxid_self", nickname: "小索" }),
    });
    expect(handle.status().selfId).toBe("wxid_self");

    socket.onmessage?.({
      data: JSON.stringify({
        type: "message",
        data: { id: "m1", kind: "private", sender: "wxid_abc", senderName: "爸", content: "在吗", ts: 1 },
      }),
    });
    await Promise.resolve();
    expect(onMessage).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it("发送要等 sidecar 的 ack", async () => {
    const { socket, sent } = fakeSocket();
    const handle = connect({ url: "ws://x", transport: () => socket, onMessage: () => undefined });
    socket.onopen?.();
    const promise = handle.sendText("private", "wxid_abc", "好");
    const frame = JSON.parse(sent[sent.length - 1]!) as { requestId: string; type: string };
    expect(frame.type).toBe("send");
    socket.onmessage?.({
      data: JSON.stringify({ type: "ack", requestId: frame.requestId, ok: true }),
    });
    await expect(promise).resolves.toEqual({ ok: true });
    handle.stop();
  });

  it("好友请求能交出去，审批要等 ack", async () => {
    const { socket, sent } = fakeSocket();
    const onFriendRequest = vi.fn();
    const handle = connect({
      url: "ws://x",
      transport: () => socket,
      onMessage: () => undefined,
      onFriendRequest,
    });
    socket.onopen?.();
    socket.onmessage?.({
      data: JSON.stringify({
        type: "friend_request",
        data: { flag: "wxf-1", userId: "wxid_new", nickname: "新朋友", comment: "加一下" },
      }),
    });
    await Promise.resolve();
    expect(onFriendRequest).toHaveBeenCalledWith({
      flag: "wxf-1",
      userId: "wxid_new",
      nickname: "新朋友",
      comment: "加一下",
    });

    const promise = handle.respondFriendRequest("wxf-1", true);
    const frame = JSON.parse(sent[sent.length - 1]!) as {
      requestId: string;
      type: string;
      flag: string;
      approve: boolean;
    };
    expect(frame.type).toBe("friend_respond");
    expect(frame.flag).toBe("wxf-1");
    expect(frame.approve).toBe(true);
    socket.onmessage?.({
      data: JSON.stringify({ type: "ack", requestId: frame.requestId, ok: true }),
    });
    await expect(promise).resolves.toEqual({ ok: true });
    handle.stop();
  });

  it("没连上时不排队，直接失败", async () => {
    const { socket } = fakeSocket();
    const handle = connect({ url: "ws://x", transport: () => socket, onMessage: () => undefined });
    await expect(handle.sendText("private", "wxid_abc", "好")).resolves.toEqual({
      ok: false,
      reason: "微信没连着",
    });
    handle.stop();
  });
});
