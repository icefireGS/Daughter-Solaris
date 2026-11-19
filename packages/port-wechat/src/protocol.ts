/**
 * 微信 sidecar 的线上协议。
 *
 * 方向：DSH 主动连 sidecar，sidecar 把微信事件翻译成 JSON。
 * 协议尽量小，不把 WeChatFerry 的细节漏进 DSH。
 */

export type WechatKind = "private" | "group";

export interface WechatIncoming {
  id: string;
  kind: WechatKind;
  /** 发送人 wxid。 */
  sender: string;
  /** 微信里显示的名字（备注/昵称）。 */
  senderName: string;
  text: string;
  /** 群里有没有 @ 她。 */
  mentionedSelf: boolean;
  /** 群 id；私聊为 null。 */
  roomId: string | null;
  /** 引用的消息 id（回复链）；没有为 null。 */
  replyToId: string | null;
  /** 消息时间戳（毫秒）。 */
  ts: number;
  /** 图片地址（sidecar 下载到本地时会带路径/URL）。 */
  images: string[];
}

export interface WechatStatus {
  connected: boolean;
  loginOk: boolean;
  selfId: string;
  selfName: string;
  reason: string;
  version: string;
}

export interface WechatSendResult {
  ok: boolean;
  reason?: string;
}

type Json = Record<string, unknown>;

/** sidecar → DSH 的一条原始帧。 */
export type WechatFrame =
  | { type: "ready"; selfId?: unknown; nickname?: unknown; version?: unknown }
  | { type: "login"; ok?: unknown; selfId?: unknown; name?: unknown; reason?: unknown }
  | { type: "message"; data?: unknown }
  | { type: "ack"; requestId?: unknown; ok?: unknown; reason?: unknown }
  | { type: "pong" }
  | { type: "error"; message?: unknown };

const asText = (value: unknown): string => (typeof value === "string" ? value : "");

const asImages = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** 把 sidecar 的 message.data 归一化成内部消息。认不出就返回 null。 */
export function parseIncoming(raw: unknown): WechatIncoming | null {
  if (typeof raw !== "object" || raw === null) return null;
  const data = raw as Json;
  const kind = data["kind"];
  if (kind !== "private" && kind !== "group") return null;
  const sender = asText(data["sender"]);
  if (sender === "") return null;
  const id = asText(data["id"]) || `${kind}:${sender}:${asText(data["ts"])}`;
  const tsRaw = Number(data["ts"]);
  return {
    id,
    kind,
    sender,
    senderName: asText(data["senderName"]) || sender,
    text: asText(data["content"]),
    mentionedSelf: data["mentionedSelf"] === true,
    roomId: kind === "group" ? asText(data["roomId"]) || null : null,
    replyToId: asText(data["replyToId"]) || null,
    ts: Number.isFinite(tsRaw) && tsRaw > 0 ? tsRaw : Date.now(),
    images: asImages(data["images"]),
  };
}

/** 内部线程 id：和 QQ 的 `qq:` 平行。 */
export const threadOf = (message: WechatIncoming): string =>
  message.kind === "group" ? `wechat:group:${message.roomId ?? ""}` : `wechat:${message.sender}`;

/** 发出去的动作。 */
export function buildSend(
  kind: WechatKind,
  receiver: string,
  text: string,
  requestId: string,
): Json {
  return {
    type: "send",
    requestId,
    kind,
    receiver,
    text: text.slice(0, 2000),
  };
}

/** 把各种奇怪的值变成状态。 */
export function parseStatus(frame: WechatFrame): Partial<WechatStatus> {
  if (frame.type === "ready") {
    return {
      connected: true,
      selfId: asText(frame.selfId),
      selfName: asText(frame.nickname),
      version: asText(frame.version),
      loginOk: asText(frame.selfId) !== "",
    };
  }
  if (frame.type === "login") {
    return {
      loginOk: frame.ok === true,
      selfId: asText(frame.selfId),
      selfName: asText(frame.name),
      reason: asText(frame.reason),
    };
  }
  return {};
}
