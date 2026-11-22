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
  /** 群名；私聊为 null。 */
  roomName: string | null;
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
  /** 好友审批成功后，sidecar 从 PC 数据库解析出的微信账号。 */
  wxid?: string;
}

/** 有人申请加好友。flag 由 sidecar 生成，审批时原样带回。 */
export interface WechatFriendRequest {
  flag: string;
  /** 微信显示名或 wxid；页面拿不到 wxid 时就是显示名。 */
  userId: string;
  nickname: string | null;
  comment: string;
}

/** 停机期间收到、只归档不重投的历史消息。 */
export interface WechatHistoryMessage {
  id: string;
  kind: WechatKind;
  sender: string;
  senderName: string;
  content: string;
  roomId: string | null;
  roomName?: string | null;
  ts: number;
}

export interface WechatHistory {
  since: number;
  until: number;
  messages: WechatHistoryMessage[];
}

type Json = Record<string, unknown>;

/** sidecar → DSH 的一条原始帧。 */
export type WechatFrame =
  | { type: "ready"; selfId?: unknown; nickname?: unknown; version?: unknown }
  | { type: "login"; ok?: unknown; selfId?: unknown; name?: unknown; reason?: unknown }
  | { type: "message"; data?: unknown }
  | { type: "friend_request"; data?: unknown }
  | { type: "history"; data?: unknown }
  | { type: "scan_friends"; requestId?: unknown }
  | { type: "ack"; requestId?: unknown; ok?: unknown; reason?: unknown; wxid?: unknown }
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
    roomName: kind === "group" ? asText(data["roomName"]) || null : null,
    replyToId: asText(data["replyToId"]) || null,
    ts: Number.isFinite(tsRaw) && tsRaw > 0 ? tsRaw : Date.now(),
    images: asImages(data["images"]),
  };
}

/** 内部线程 id：和 QQ 的 `qq:` 平行。 */
export function parseFriendRequest(raw: unknown): WechatFriendRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const data = raw as Json;
  const flag = asText(data["flag"]);
  const userId = asText(data["userId"]);
  if (flag === "" || userId === "") return null;
  const nicknameRaw = data["nickname"];
  return {
    flag,
    userId,
    nickname: typeof nicknameRaw === "string" && nicknameRaw.trim() !== "" ? nicknameRaw.trim() : null,
    comment: asText(data["comment"]),
  };
}

/** 停机历史：只归档，不投递。 */
export function parseHistory(raw: unknown): WechatHistory | null {
  if (typeof raw !== "object" || raw === null) return null;
  const data = raw as Json;
  const rawMessages = data["messages"];
  if (!Array.isArray(rawMessages)) return null;
  const messages: WechatHistoryMessage[] = [];
  for (const item of rawMessages) {
    if (typeof item !== "object" || item === null) continue;
    const row = item as Json;
    const kind = row["kind"];
    if (kind !== "private" && kind !== "group") continue;
    const sender = asText(row["sender"]);
    const content = asText(row["content"]);
    if (sender === "" || content === "") continue;
    const tsRaw = Number(row["ts"]);
    messages.push({
      id: asText(row["id"]) || `${kind}:${sender}:${asText(row["ts"])}`,
      kind,
      sender,
      senderName: asText(row["senderName"]) || sender,
      content,
      roomId: kind === "group" ? asText(row["roomId"]) || null : null,
      roomName: kind === "group" ? asText(row["roomName"]) || null : null,
      ts: Number.isFinite(tsRaw) && tsRaw > 0 ? tsRaw : Date.now(),
    });
  }
  return {
    since: Number(data["since"]) || 0,
    until: Number(data["until"]) || 0,
    messages,
  };
}

/** 审批好友请求。flag 用 sidecar 发来的原值。 */
export function buildFriendRespond(
  flag: string,
  approve: boolean,
  requestId: string,
  remark?: string,
): Json {
  return {
    type: "friend_respond",
    requestId,
    flag,
    approve,
    ...(remark === undefined || remark.trim() === "" ? {} : { remark: remark.trim().slice(0, 120) }),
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

/** 发一张本机图片：sidecar 自己 push 到手机再走相册发送。 */
export function buildSendImage(receiver: string, file: string, requestId: string): Json {
  return {
    type: "send_image",
    requestId,
    receiver,
    file,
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
