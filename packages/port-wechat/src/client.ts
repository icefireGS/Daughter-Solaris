/**
 * 微信 sidecar 客户端。
 *
 * 是她连出去见 sidecar，不是 sidecar 连进来；DSH 不开入站端口。
 * 传输层可注入，测试不需要真 WebSocket。
 */
import {
  buildFriendRespond,
  buildSend,
  buildSendImage,
  parseFriendRequest,
  parseHistory,
  parseIncoming,
  parseStatus,
  type WechatFrame,
  type WechatFriendRequest,
  type WechatHistory,
  type WechatIncoming,
  type WechatKind,
  type WechatSendResult,
  type WechatStatus,
} from "./protocol.js";

export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: ((error: unknown) => void) | null;
}

export type Transport = (url: string) => WebSocketLike;

export interface ClientOptions {
  url: string;
  token?: string;
  onMessage: (message: WechatIncoming) => Promise<void> | void;
  /** 有人申请加好友。 */
  onFriendRequest?: (request: WechatFriendRequest) => Promise<void> | void;
  /** 停机期间的微信历史，只归档。 */
  onHistory?: (history: WechatHistory) => Promise<void> | void;
  onStatus?: (status: WechatStatus) => void;
  onLog?: (entry: Record<string, unknown>) => void;
  transport?: Transport;
  reconnectMs?: number;
  /** 发送等 ack 的超时。 */
  ackTimeoutMs?: number;
}

export interface ClientHandle {
  stop: () => void;
  connected: () => boolean;
  status: () => WechatStatus;
  sendText: (
    kind: WechatKind,
    receiver: string,
    text: string,
  ) => Promise<WechatSendResult>;
  /** 发一张本机图片。 */
  sendImage: (receiver: string, file: string) => Promise<WechatSendResult>;
  /** 按需扫一次手机「新的朋友」页面；不会常驻扫描。 */
  scanFriends: () => Promise<WechatSendResult>;
  /** 通过或拒绝一个好友请求。 */
  respondFriendRequest: (flag: string, approve: boolean, remark?: string) => Promise<WechatSendResult>;
}

const defaultTransport: Transport = (url) => {
  const Ctor = (globalThis as { WebSocket?: new (url: string) => WebSocketLike }).WebSocket;
  if (Ctor === undefined) throw new Error("这个环境没有 WebSocket");
  return new Ctor(url);
};

export function connect(options: ClientOptions): ClientHandle {
  const transport = options.transport ?? defaultTransport;
  const reconnectBase = options.reconnectMs ?? 3_000;
  const ackTimeout = options.ackTimeoutMs ?? 20_000;
  let socket: WebSocketLike | null = null;
  let stopped = false;
  let attempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let status: WechatStatus = {
    connected: false,
    loginOk: false,
    selfId: "",
    selfName: "",
    reason: "",
    version: "",
  };
  const pending = new Map<
    string,
    { resolve: (result: WechatSendResult) => void; timer: ReturnType<typeof setTimeout> }
  >();

  const log = (entry: Record<string, unknown>): void => options.onLog?.(entry);

  const setStatus = (patch: Partial<WechatStatus>): void => {
    status = { ...status, ...patch };
    options.onStatus?.(status);
  };

  const settle = (requestId: string, result: WechatSendResult): void => {
    const entry = pending.get(requestId);
    if (entry === undefined) return;
    pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.resolve(result);
  };

  const stopPing = (): void => {
    if (pingTimer !== undefined) clearInterval(pingTimer);
    pingTimer = undefined;
  };

  const handleFrame = (raw: unknown): void => {
    let text = "";
    if (typeof raw === "string") text = raw;
    else if (typeof raw === "object" && raw !== null && "data" in raw) {
      const data = (raw as { data?: unknown }).data;
      text = typeof data === "string" ? data : "";
    }
    if (text === "") return;
    let frame: WechatFrame;
    try {
      frame = JSON.parse(text) as WechatFrame;
    } catch {
      return;
    }
    if (frame.type === "message") {
      const incoming = parseIncoming(frame.data);
      if (incoming !== null) {
        void Promise.resolve(options.onMessage(incoming)).catch((error: unknown) => {
          log({ event: "wechat-handler-failed", error: String(error).slice(0, 200) });
        });
      }
      return;
    }
    if (frame.type === "friend_request") {
      const request = parseFriendRequest(frame.data);
      if (request !== null) {
        void Promise.resolve(options.onFriendRequest?.(request)).catch((error: unknown) => {
          log({ event: "wechat-friend-handler-failed", error: String(error).slice(0, 200) });
        });
      }
      return;
    }
    if (frame.type === "history") {
      const history = parseHistory(frame.data);
      if (history !== null && history.messages.length > 0) {
        void Promise.resolve(options.onHistory?.(history)).catch((error: unknown) => {
          log({ event: "wechat-history-handler-failed", error: String(error).slice(0, 200) });
        });
      }
      return;
    }
    if (frame.type === "ack") {
      const requestId = typeof frame.requestId === "string" ? frame.requestId : "";
      settle(requestId, {
        ok: frame.ok === true,
        ...(typeof frame.reason === "string" ? { reason: frame.reason } : {}),
        ...(typeof frame.wxid === "string" && frame.wxid !== "" ? { wxid: frame.wxid } : {}),
      });
      return;
    }
    const patch = parseStatus(frame);
    if (Object.keys(patch).length > 0) setStatus(patch);
    if (frame.type === "pong") return;
  };

  const scheduleReconnect = (): void => {
    if (stopped) return;
    attempts += 1;
    const delay = Math.min(60_000, reconnectBase * Math.pow(2, Math.min(attempts, 6)));
    log({ event: "wechat-reconnecting", attempt: attempts, delayMs: delay });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      open();
    }, delay);
    reconnectTimer.unref?.();
  };

  const open = (): void => {
    if (stopped) return;
    try {
      socket = transport(options.url);
    } catch (error) {
      log({ event: "wechat-connect-failed", error: String(error).slice(0, 200) });
      scheduleReconnect();
      return;
    }
    socket.onopen = () => {
      attempts = 0;
      setStatus({ connected: true, reason: "" });
      log({ event: "wechat-connected" });
      socket?.send(JSON.stringify({ type: "hello", ...(options.token === undefined ? {} : { token: options.token }) }));
      stopPing();
      pingTimer = setInterval(() => {
        try {
          socket?.send(JSON.stringify({ type: "ping" }));
        } catch {
          // 下一拍会重连
        }
      }, 30_000);
      pingTimer.unref?.();
    };
    socket.onmessage = (event) => handleFrame(event);
    socket.onclose = () => {
      stopPing();
      setStatus({ connected: false });
      log({ event: "wechat-disconnected" });
      for (const [requestId] of pending) settle(requestId, { ok: false, reason: "微信 sidecar 断开了" });
      scheduleReconnect();
    };
    socket.onerror = (error) => {
      log({ event: "wechat-socket-error", error: String(error).slice(0, 200) });
    };
  };

  open();

  return {
    stop: () => {
      stopped = true;
      stopPing();
      if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
      for (const [requestId] of pending) settle(requestId, { ok: false, reason: "主动停止" });
      try {
        socket?.close();
      } catch {
        // 已关
      }
      socket = null;
      setStatus({ connected: false });
    },
    connected: () => status.connected,
    status: () => status,
    sendText: (kind, receiver, text) =>
      new Promise<WechatSendResult>((resolve) => {
        if (!status.connected || socket === null) {
          resolve({ ok: false, reason: "微信没连着" });
          return;
        }
        const requestId = "wx-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        const timer = setTimeout(() => {
          pending.delete(requestId);
          resolve({ ok: false, reason: "微信没回应" });
        }, ackTimeout);
        timer.unref?.();
        pending.set(requestId, { resolve, timer });
        try {
          socket.send(JSON.stringify(buildSend(kind, receiver, text, requestId)));
        } catch (error) {
          pending.delete(requestId);
          clearTimeout(timer);
          resolve({ ok: false, reason: String(error).slice(0, 120) });
        }
      }),
    sendImage: (receiver, file) =>
      new Promise<WechatSendResult>((resolve) => {
        if (!status.connected || socket === null) {
          resolve({ ok: false, reason: "微信没连着" });
          return;
        }
        const requestId = "wxi-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        const timer = setTimeout(() => {
          pending.delete(requestId);
          resolve({ ok: false, reason: "微信没回应" });
        }, ackTimeout);
        timer.unref?.();
        pending.set(requestId, { resolve, timer });
        try {
          socket.send(JSON.stringify(buildSendImage(receiver, file, requestId)));
        } catch (error) {
          pending.delete(requestId);
          clearTimeout(timer);
          resolve({ ok: false, reason: String(error).slice(0, 120) });
        }
      }),
    scanFriends: () =>
      new Promise<WechatSendResult>((resolve) => {
        if (!status.connected || socket === null) {
          resolve({ ok: false, reason: "微信没连着" });
          return;
        }
        const requestId = "wxs-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        const timer = setTimeout(() => {
          pending.delete(requestId);
          resolve({ ok: false, reason: "微信没回应" });
        }, ackTimeout);
        timer.unref?.();
        pending.set(requestId, { resolve, timer });
        try {
          socket.send(JSON.stringify({ type: "scan_friends", requestId }));
        } catch (error) {
          pending.delete(requestId);
          clearTimeout(timer);
          resolve({ ok: false, reason: String(error).slice(0, 120) });
        }
      }),
    respondFriendRequest: (flag, approve, remark) =>
      new Promise<WechatSendResult>((resolve) => {
        if (!status.connected || socket === null) {
          resolve({ ok: false, reason: "微信没连着" });
          return;
        }
        const requestId = "wxf-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
        const timer = setTimeout(() => {
          pending.delete(requestId);
          resolve({ ok: false, reason: "微信没回应" });
        }, ackTimeout);
        timer.unref?.();
        pending.set(requestId, { resolve, timer });
        try {
          socket.send(JSON.stringify(buildFriendRespond(flag, approve, requestId, remark)));
        } catch (error) {
          pending.delete(requestId);
          clearTimeout(timer);
          resolve({ ok: false, reason: String(error).slice(0, 120) });
        }
      }),
  };
}
