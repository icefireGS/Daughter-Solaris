/**
 * OneBot v11 的消息解析。
 *
 * 这一层的唯一职责：把 QQ 那边吐出来的东西，变成她看得懂的**一句话 + 谁说的**。
 *
 * 刻意不做的：不解析 CQ 码（那是 v11 的字符串形态，NapCat 默认发数组），
 * 不下载图片，不猜测表情的含义。看不懂的就留个占位符——**不知道就说不知道**。
 */

export interface Segment {
  type?: string;
  data?: Record<string, unknown>;
}

export interface OneBotEvent {
  post_type?: string;
  message_type?: string;
  sub_type?: string;
  self_id?: number | string;
  user_id?: number | string;
  group_id?: number | string;
  message_id?: number | string;
  raw_message?: string;
  message?: string | Segment[];
  sender?: { nickname?: string; card?: string };
  time?: number;
}

export interface InboundMessage {
  /** 纯文本。图片、表情、文件都变成占位符。 */
  text: string;
  /** 发送者的 QQ 号（字符串）。 */
  userId: string;
  /** 她自己的号，用来判断"是不是我发的"。 */
  selfId: string;
  messageId: string;
  kind: "private" | "group";
  groupId: string | null;
  nickname: string | null;
  /** 群里显示的名片（私聊为 null）。群里大家看到的就是它。 */
  card: string | null;
  /** 这条消息里有没有 @她。 */
  mentionedSelf: boolean;
  /** 这条消息回复的是哪条消息（OneBot reply 段）。 */
  replyToId: string | null;
  /** 被回复消息的原发送者（NapCat 若提供）。 */
  replyToUserId: string | null;
  /** 合并转发的 id（NapCat 的 forward 段）。 */
  forwardIds: string[];
  /** 有几张图。她看不见图，但得知道有。 */
  images: number;
  /** 图在哪（file:// 或 http(s)://）。取不到的为空。 */
  imageSources: string[];
  /** NapCat 的图片文件名，用来走 get_image 取回本地图。 */
  imageFiles: string[];
}

const PLACEHOLDER: Record<string, string> = {
  image: "[图片]",
  face: "[表情]",
  mface: "[表情]",
  record: "[语音]",
  video: "[视频]",
  file: "[文件]",
  forward: "[聊天记录]",
  json: "[卡片]",
  xml: "[卡片]",
  poke: "[戳一戳]",
  dice: "[骰子]",
  rps: "[猜拳]",
};

/** 把消息段拼成一句话。 */
export function segmentsToText(segments: readonly Segment[], selfId: string): {
  text: string;
  mentionedSelf: boolean;
} {
  const parts: string[] = [];
  let mentionedSelf = false;

  for (const segment of segments) {
    const type = segment.type ?? "";
    const data = segment.data ?? {};

    if (type === "text") {
      const text = typeof data["text"] === "string" ? data["text"] : "";
      parts.push(text);
      continue;
    }

    if (type === "at") {
      const qq = String(data["qq"] ?? "");
      if (qq === selfId) {
        mentionedSelf = true;
        parts.push(`@${data["name"] !== undefined ? String(data["name"]) : "我"}`);
      } else if (qq === "all") {
        parts.push("@所有人");
      } else {
        parts.push(`@${qq}`);
      }
      continue;
    }

    parts.push(PLACEHOLDER[type] ?? `[${type || "未知"}]`);
  }

  return { text: parts.join("").trim(), mentionedSelf };
}

/** 字符串形态（CQ 码）的兜底：只把 CQ 码剥掉，别的一律保留。 */
export function stripCqCodes(raw: string, selfId: string): { text: string; mentionedSelf: boolean } {
  let mentionedSelf = false;

  const text = raw
    .replace(/\[CQ:at,qq=([^,\]]+)[^\]]*\]/g, (_match, qq: string) => {
      if (qq === selfId) {
        mentionedSelf = true;
        return "@我";
      }
      return `@${qq}`;
    })
    .replace(/\[CQ:([a-z_]+)[^\]]*\]/g, (_match, type: string) => PLACEHOLDER[type] ?? `[${type}]`)
    .replace(/&amp;/g, "&")
    .replace(/&#91;/g, "[")
    .replace(/&#93;/g, "]")
    .replace(/&#44;/g, ",")
    .trim();

  return { text, mentionedSelf };
}

/**
 * 这条事件是不是"有人跟她说话"。
 *
 * - `post_type === "message"`：别人发的
 * - `post_type === "message_sent"`：她自己发的回显 —— **要挡掉**，
 *   否则她会回答自己，无限循环。
 */
export function parseInbound(event: OneBotEvent, selfId: string): InboundMessage | null {
  if (event.post_type !== "message") return null;

  const kind = event.message_type === "group" ? "group" : "private";
  const userId = String(event.user_id ?? "");
  if (userId === "") return null;

  const ownId = String(event.self_id ?? selfId);

  // 自己发的消息不能喂回给她
  if (userId === ownId) return null;

  const imageSegments = Array.isArray(event.message)
    ? event.message.filter((segment) => segment.type === "image")
    : [];
  const replySegments = Array.isArray(event.message)
    ? event.message.filter((segment) => segment.type === "reply")
    : [];
  const replyData = replySegments[0]?.data ?? {};
  const replyToId =
    typeof replyData["id"] === "string" || typeof replyData["id"] === "number"
      ? String(replyData["id"])
      : null;
  const replySender =
    replyData["user_id"] ?? replyData["sender_id"] ?? (replyData["sender"] as { user_id?: unknown } | undefined)?.user_id;
  const replyToUserId =
    typeof replySender === "string" || typeof replySender === "number" ? String(replySender) : null;

  const images = Array.isArray(event.message)
    ? imageSegments.length
    : (event.raw_message ?? "").includes("[CQ:image") ? 1 : 0;
  const forwardIds = (Array.isArray(event.message) ? event.message : [])
    .filter((segment) => segment.type === "forward")
    .map((segment) => segment.data?.["id"] ?? segment.data?.["res_id"])
    .filter((value): value is string => typeof value === "string" && value !== "");

  const imageSources = imageSegments
    .map((segment) => segment.data?.["url"] ?? segment.data?.["file"])
    .filter((value): value is string => typeof value === "string" && value !== "");

  const imageFiles = imageSegments
    .map((segment) => segment.data?.["file"])
    .filter((value): value is string => typeof value === "string" && value !== "");

  const parsed = Array.isArray(event.message)
    ? segmentsToText(event.message, ownId)
    : stripCqCodes(event.raw_message ?? (typeof event.message === "string" ? event.message : ""), ownId);

  if (parsed.text === "") return null;

  return {
    text: parsed.text,
    userId,
    selfId: ownId,
    messageId: String(event.message_id ?? ""),
    kind,
    groupId: kind === "group" ? String(event.group_id ?? "") : null,
    nickname: event.sender?.nickname ?? null,
    card: typeof event.sender?.card === "string" && event.sender.card.trim() !== "" ? event.sender.card.trim() : null,
    mentionedSelf: parsed.mentionedSelf || replyToUserId === ownId,
    replyToId,
    replyToUserId,
    forwardIds,
    images,
    imageSources,
    imageFiles,
  };
}

export interface SendAction {
  action: "send_private_msg" | "send_group_msg";
  params: Record<string, unknown>;
}

/** 组装回复动作。 */
export function buildReply(message: InboundMessage, reply: string): SendAction {
  const segments = [{ type: "text", data: { text: reply } }];

  if (message.kind === "group" && message.groupId !== null) {
    return { action: "send_group_msg", params: { group_id: Number(message.groupId), message: segments } };
  }

  return { action: "send_private_msg", params: { user_id: Number(message.userId), message: segments } };
}

/** 线程标识：同一个人 / 同一个群，是同一个线程。 */
export function threadOf(message: InboundMessage): string {
  return message.kind === "group" ? `qq:group:${message.groupId}` : `qq:${message.userId}`;
}
