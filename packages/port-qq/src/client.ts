import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildReply,
  parseInbound,
  segmentsToText,
  threadOf,
  type InboundMessage,
  type OneBotEvent,
} from "./onebot.js";

/**
 * OneBot v11 客户端。
 *
 * **方向很重要**：是她连出去见 NapCat，不是 NapCat 连进来。
 * 这样 DSH 不需要开任何入站端口——A5 的"出网白名单"那条路走得更干净。
 *
 * 传输层可注入：测试里不需要真的 WebSocket 服务端。
 */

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
  /** 例：`ws://127.0.0.1:3001` */
  url: string;
  /** NapCat 的 access_token，走 query 参数（浏览器兼容的 WS 设不了头）。 */
  token?: string;
  /** 她自己的 QQ 号。事件里没带 self_id 时用它。 */
  selfId?: string;
  /** 每次连上（含重连）之后喊一声。补历史用。 */
  onConnected?: () => Promise<void>;
  /**
   * 收到一句话，回一句话。
   * 返回 null = 不回复（陌生人 / 被门铃挡掉）。
   */
  onMessage: (message: InboundMessage) => Promise<string | null>;
  /** 有人申请加好友。flag 用来通过/拒绝。 */
  onFriendRequest?: (request: {
    flag: string;
    userId: string;
    nickname: string | null;
    comment: string;
  }) => void | Promise<void>;
  transport?: Transport;
  onLog?: (entry: Record<string, unknown>) => void;
  /** 重连间隔（毫秒），指数退避到 60 秒。 */
  reconnectMs?: number;
}

export interface ClientHandle {
  stop: () => void;
  /** 现在连着没有。 */
  connected: () => boolean;
  /** 主动发一条私聊。没连上就返回 false，不排队。 */
  sendPrivate: (userId: string, text: string) => boolean;
  /** 主动发私聊并等 OneBot 回应；身份失效等失败会返回 ok:false。 */
  sendPrivateConfirmed: (userId: string, text: string) => Promise<{ ok: boolean; reason?: string }>;
  /** 发一张图（base64，不带 data: 前缀）。没连上就 false。 */
  sendImage: (userId: string, base64: string, name?: string) => boolean;
  /** 往群里发一张图（base64，不带 data: 前缀）。返回是否成功。 */
  sendGroupImage: (
    groupId: string,
    base64: string,
    name?: string,
  ) => Promise<{ ok: boolean; reason?: string }>;
  /** 发一条语音（WAV 本地文件路径）。 */
  sendRecord: (userId: string, filePath: string) => Promise<{ ok: boolean; reason?: string }>;
  /** 往群里发一条语音（WAV 本地文件路径）。 */
  sendGroupRecord: (groupId: string, filePath: string) => Promise<{ ok: boolean; reason?: string }>;
  listFriends: () => Promise<Array<{ userId: string; name: string }>>;
  /** 发一个 OneBot 请求并等回应。 */
  call: (action: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
}

export function withToken(url: string, token?: string): string {
  if (token === undefined || token === "") return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}access_token=${encodeURIComponent(token)}`;
}

/** 默认传输：Node 22+ 的全局 WebSocket。 */
const defaultTransport: Transport = (url) => new WebSocket(url) as unknown as WebSocketLike;

/** 按文件头判断真实格式：QQ 只认对扩展名/格式，动图存成 .jpg 会被当静图。 */
function imageExtOf(bytes: Buffer): string {
  if (bytes.subarray(0, 6).toString() === "GIF87a" || bytes.subarray(0, 6).toString() === "GIF89a") return "gif";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "webp";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  return "img";
}

/** 优先用临时文件（保留扩展名与动图），失败才退回 base64。 */
function imageSegment(base64: string): { type: "image"; data: { file: string } } {
  try {
    const bytes = Buffer.from(base64, "base64");
    const ext = imageExtOf(bytes);
    if (ext !== "img" && bytes.length > 0) {
      const file = join(
        tmpdir(),
        "solaris-sticker-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6) + "." + ext,
      );
      writeFileSync(file, bytes);
      setTimeout(() => {
        try {
          unlinkSync(file);
        } catch {
          // 已经删了
        }
      }, 60_000).unref?.();
      return { type: "image", data: { file: "file:///" + file.replace(/\\/g, "/") } };
    }
  } catch {
    // 退回 base64
  }
  return { type: "image", data: { file: "base64://" + base64 } };
}

export function connect(options: ClientOptions): ClientHandle {
  const transport = options.transport ?? defaultTransport;
  const baseDelay = options.reconnectMs ?? 5_000;

  let socket: WebSocketLike | null = null;
  let stopped = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const log = (entry: Record<string, unknown>): void => options.onLog?.(entry);

  const scheduleReconnect = (): void => {
    if (stopped || timer !== null) return;
    attempt += 1;
    const delay = Math.min(60_000, baseDelay * 2 ** Math.min(attempt, 4));
    timer = setTimeout(() => {
      timer = null;
      open();
    }, delay);
    // 不让它拖住进程退出
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  const pendingCalls = new Map<string, (payload: unknown) => void>();

  const open = (): void => {
    if (stopped) return;

    let ws: WebSocketLike;
    try {
      ws = transport(withToken(options.url, options.token));
    } catch (error) {
      log({ ts: new Date().toISOString(), event: "connect-failed", message: String(error) });
      scheduleReconnect();
      return;
    }

    socket = ws;

    ws.onopen = () => {
      attempt = 0;
      log({ ts: new Date().toISOString(), event: "connected", url: options.url });
      void options.onConnected?.().catch(() => undefined);
    };

    ws.onclose = () => {
      socket = null;
      log({ ts: new Date().toISOString(), event: "closed" });
      scheduleReconnect();
    };

    ws.onerror = (error) => {
      log({ ts: new Date().toISOString(), event: "error", message: String(error) });
    };

    ws.onmessage = (frame) => {
      void handleFrame(ws, frame.data);
    };
  };

  /** 发一个请求，等它的回应（靠 echo 对上）。断线就超时。 */
  const call = (action: string, params: Record<string, unknown>, timeoutMs = 8000): Promise<unknown> => {
    return new Promise((resolve, reject) => {
      if (socket === null) {
        reject(new Error("没连上"));
        return;
      }
      const echo = `${action}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        pendingCalls.delete(echo);
        reject(new Error("等不到回应"));
      }, timeoutMs);
      (timer as unknown as { unref?: () => void }).unref?.();
      pendingCalls.set(echo, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
      try {
        socket.send(JSON.stringify({ action, params, echo }));
      } catch (error) {
        clearTimeout(timer);
        pendingCalls.delete(echo);
        reject(error);
      }
    });
  };

  const handleFrame = async (ws: WebSocketLike, data: unknown): Promise<void> => {
    let event: OneBotEvent;
    try {
      event = JSON.parse(typeof data === "string" ? data : String(data)) as OneBotEvent;
    } catch {
      return;
    }

    const echo = (event as { echo?: unknown }).echo;
    if (typeof echo === "string" && pendingCalls.has(echo)) {
      pendingCalls.get(echo)?.(event);
      pendingCalls.delete(echo);
      return;
    }

    // 心跳包之类：记一笔就走
    if (event.post_type === "meta_event") return;
    if (event.post_type === "request") {
      if (event.request_type === "friend" && typeof event.flag === "string" && event.flag !== "") {
        const flag = event.flag;
        const userId = String(event.user_id ?? "");
        const nickname = event.sender?.nickname ?? null;
        const comment = String(event.comment ?? "");
        log({ ts: new Date().toISOString(), event: "friend-request", userId, nickname, comment: comment.slice(0, 80) });
        void options.onFriendRequest?.({ flag, userId, nickname, comment });
      }
      return;
    }
    if (event.post_type !== "message") return;

    // 调试：带图的消息把原始事件形状记下来（NapCat 的 image 段字段各家不同）
    const raw = JSON.stringify(event);
    if (raw.includes('"image"')) {
      log({ ts: new Date().toISOString(), event: "raw-image", raw: raw.slice(0, 900) });
    }
    if (raw.includes('"record"')) {
      log({ ts: new Date().toISOString(), event: "raw-record", raw: raw.slice(0, 900) });
    }
    if (raw.includes('"mface"')) {
      log({ ts: new Date().toISOString(), event: "raw-mface", raw: raw.slice(0, 1400) });
    }
    if (raw.includes('"face"')) {
      log({ ts: new Date().toISOString(), event: "raw-face", raw: raw.slice(0, 900) });
    }

    const message = parseInbound(event, options.selfId ?? "");
    if (message === null) return;

    log({
      ts: new Date().toISOString(),
      event: "inbound",
      thread: threadOf(message),
      userId: message.userId,
      kind: message.kind,
      mentionedSelf: message.mentionedSelf,
      length: message.text.length,
    });

    // 合并转发：NapCat 只给一个 id，内容要另取
    if (message.forwardIds.length > 0) {
      const chunks: string[] = [];
      for (const id of message.forwardIds.slice(0, 2)) {
        try {
          const response = (await call("get_forward_msg", { id }, 8000)) as {
            data?: { messages?: Array<{ sender?: { nickname?: string }; message?: unknown }> };
          };
          for (const item of (response.data?.messages ?? []).slice(0, 10)) {
            const who = item.sender?.nickname ?? "某人";
            const body = Array.isArray(item.message)
              ? segmentsToText(item.message as never, options.selfId ?? "").text
              : String(item.message ?? "");
            if (body.trim() !== "") chunks.push(`${who}：${body.slice(0, 80)}`);
          }
        } catch {
          // 取不到就保留占位
        }
      }
      if (chunks.length > 0) {
        message.text = message.text.replace("[聊天记录]", `[聊天记录]${chunks.join(" / ")}`);
      }
    }

    let reply: string | null = null;
    try {
      reply = await options.onMessage(message);
    } catch (error) {
      log({ ts: new Date().toISOString(), event: "handle-failed", message: String(error) });
      return;
    }

    if (reply === null) {
      log({ ts: new Date().toISOString(), event: "ignored", thread: threadOf(message) });
      return;
    }

    const action = buildReply(message, reply);
    try {
      ws.send(JSON.stringify(action));
      log({
        ts: new Date().toISOString(),
        event: "sent",
        thread: threadOf(message),
        length: reply.length,
      });
    } catch (error) {
      log({ ts: new Date().toISOString(), event: "send-failed", message: String(error) });
    }
  };

  open();

  return {
    stop: () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      socket?.close();
      socket = null;
    },
    connected: () => socket !== null,
    call,
    sendImage: (userId, base64, name) => {
      if (socket === null || base64 === "") return false;
      try {
        socket.send(
          JSON.stringify({
            action: "send_private_msg",
            params: { user_id: Number(userId), message: [imageSegment(base64)] },
          }),
        );
        log({ ts: new Date().toISOString(), event: "sent-image", userId, ...(name === undefined ? {} : { name }) });
        return true;
      } catch (error) {
        log({ ts: new Date().toISOString(), event: "send-failed", message: String(error) });
        return false;
      }
    },
    sendGroupImage: async (groupId, base64, name) => {
      if (socket === null || base64 === "") return { ok: false, reason: "QQ 没连着" };
      try {
        const response = (await call("send_group_msg", {
          group_id: Number(groupId),
          message: [imageSegment(base64)],
        })) as { status?: string; retcode?: number; message?: string; wording?: string } | null;
        const ok = response?.status === "ok";
        log({
          ts: new Date().toISOString(),
          event: ok ? "sent-group-image" : "group-image-failed",
          groupId,
          ...(name === undefined ? {} : { name }),
          ...(ok ? {} : { retcode: response?.retcode ?? null, message: String(response?.message ?? "").slice(0, 160) }),
        });
        return ok
          ? { ok: true }
          : { ok: false, reason: "群发送失败" + (response?.retcode === undefined ? "" : "（" + response.retcode + "）") };
      } catch (error) {
        log({ ts: new Date().toISOString(), event: "group-image-failed", message: String(error).slice(0, 160) });
        return { ok: false, reason: String(error).slice(0, 80) };
      }
    },
    sendRecord: async (userId, filePath) => {
      if (socket === null || filePath.trim() === "") return { ok: false, reason: "QQ 没连着" };
      const uri = filePath.startsWith("file://") ? filePath : "file:///" + filePath.replace(/\\/g, "/");
      try {
        const response = (await call("send_private_msg", {
          user_id: Number(userId),
          message: [{ type: "record", data: { file: uri } }],
        }, 15_000)) as { status?: string; retcode?: number; message?: string; wording?: string } | null;
        const ok = response?.status === "ok";
        log({
          ts: new Date().toISOString(),
          event: ok ? "sent-record" : "record-send-failed",
          userId,
          ...(ok ? {} : { retcode: response?.retcode ?? null, message: String(response?.message ?? response?.wording ?? "").slice(0, 160) }),
        });
        return ok
          ? { ok: true }
          : { ok: false, reason: "语音发送失败" + (response?.retcode === undefined ? "" : "（" + response.retcode + "）") };
      } catch (error) {
        log({ ts: new Date().toISOString(), event: "record-send-failed", userId, message: String(error).slice(0, 160) });
        return { ok: false, reason: String(error).slice(0, 100) };
      }
    },
    sendGroupRecord: async (groupId, filePath) => {
      if (socket === null || filePath.trim() === "") return { ok: false, reason: "QQ 没连着" };
      const uri = filePath.startsWith("file://") ? filePath : "file:///" + filePath.replace(/\\/g, "/");
      try {
        const response = (await call("send_group_msg", {
          group_id: Number(groupId),
          message: [{ type: "record", data: { file: uri } }],
        }, 15_000)) as { status?: string; retcode?: number; message?: string; wording?: string } | null;
        const ok = response?.status === "ok";
        log({
          ts: new Date().toISOString(),
          event: ok ? "sent-group-record" : "group-record-failed",
          groupId,
          ...(ok ? {} : { retcode: response?.retcode ?? null, message: String(response?.message ?? response?.wording ?? "").slice(0, 160) }),
        });
        return ok
          ? { ok: true }
          : { ok: false, reason: "群语音发送失败" + (response?.retcode === undefined ? "" : "（" + response.retcode + "）") };
      } catch (error) {
        log({ ts: new Date().toISOString(), event: "group-record-failed", groupId, message: String(error).slice(0, 160) });
        return { ok: false, reason: String(error).slice(0, 100) };
      }
    },
    /** 好友列表：她"知道有谁"的来源（不知道存在的人，她不会想起）。 */
    listFriends: async () => {
      try {
        const result = (await call("get_friend_list", {})) as {
          status?: string;
          data?: Array<{ user_id?: number | string; nickname?: string; remark?: string }>;
        };
        if (result?.status !== "ok" || !Array.isArray(result.data)) return [];
        return result.data.flatMap((item) => {
          if (item.user_id === undefined) return [];
          return [{ userId: String(item.user_id), name: String(item.remark ?? item.nickname ?? item.user_id) }];
        });
      } catch {
        return [];
      }
    },
    sendPrivateConfirmed: async (userId, text) => {
      if (socket === null || text.trim() === "") return { ok: false, reason: "QQ 没连着" };
      try {
        const response = (await call("send_private_msg", {
          user_id: Number(userId),
          message: [{ type: "text", data: { text } }],
        })) as { status?: string; retcode?: number; message?: string; wording?: string } | null;
        const ok = response?.status === "ok";
        log({
          ts: new Date().toISOString(),
          event: ok ? "sent-private" : "private-send-failed",
          userId,
          length: text.length,
          ...(ok ? {} : {
            retcode: response?.retcode ?? null,
            message: String(response?.message ?? response?.wording ?? "").slice(0, 160),
          }),
        });
        return ok
          ? { ok: true }
          : {
              ok: false,
              reason: "私聊发送失败" + (response?.retcode === undefined ? "" : "（" + response.retcode + "）") +
                (response?.message === undefined ? "" : "：" + String(response.message).slice(0, 80)),
            };
      } catch (error) {
        return { ok: false, reason: String(error).slice(0, 100) };
      }
    },
    sendPrivate: (userId, text) => {
      if (socket === null || text.trim() === "") return false;
      try {
        socket.send(
          JSON.stringify({
            action: "send_private_msg",
            params: { user_id: Number(userId), message: [{ type: "text", data: { text } }] },
          }),
        );
        log({ ts: new Date().toISOString(), event: "proactive", userId, length: text.length, delivered: false });
        return true;
      } catch (error) {
        log({ ts: new Date().toISOString(), event: "send-failed", message: String(error) });
        return false;
      }
    },
  };
}
