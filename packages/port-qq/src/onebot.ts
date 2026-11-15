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

/** QQ 经典小表情的 id → 名称；不认识的保留 id，至少知道发的是哪一个。 */
const FACE_NAMES: Record<string, string> = {
  "0": "微笑", "1": "撇嘴", "2": "色", "3": "发呆", "4": "得意", "5": "流泪",
  "6": "害羞", "7": "闭嘴", "8": "睡", "9": "大哭", "10": "尴尬", "11": "发怒",
  "12": "调皮", "13": "呲牙", "14": "惊讶", "15": "难过", "16": "酷", "17": "冷汗",
  "18": "抓狂", "19": "吐", "20": "偷笑", "21": "可爱", "22": "白眼", "23": "傲慢",
  "24": "饥饿", "25": "困", "26": "惊恐", "27": "流汗", "28": "憨笑", "29": "大兵",
  "30": "奋斗", "31": "咒骂", "32": "疑问", "33": "嘘", "34": "晕", "35": "折磨",
  "36": "衰", "37": "骷髅", "38": "敲打", "39": "再见", "40": "擦汗", "41": "抠鼻",
  "42": "鼓掌", "43": "糗大了", "44": "坏笑", "45": "左哼哼", "46": "右哼哼",
  "47": "哈欠", "48": "鄙视", "49": "委屈", "50": "快哭了", "51": "阴险",
  "52": "亲亲", "53": "吓", "54": "可怜", "55": "菜刀", "56": "西瓜", "57": "啤酒",
  "58": "篮球", "59": "乒乓", "60": "咖啡", "61": "饭", "62": "猪头", "63": "玫瑰",
  "64": "凋谢", "65": "示爱", "66": "爱心", "67": "心碎", "68": "蛋糕", "69": "闪电",
  "70": "炸弹", "71": "刀", "72": "足球", "73": "瓢虫", "74": "便便", "75": "月亮",
  "76": "太阳", "77": "礼物", "78": "拥抱", "79": "强", "80": "弱", "81": "握手",
  "82": "胜利", "83": "抱拳", "84": "勾引", "85": "拳头", "86": "差劲", "87": "爱你",
  "88": "NO", "89": "OK", "90": "爱情", "91": "飞吻", "92": "跳跳", "93": "发抖",
  "94": "怄火", "95": "转圈", "96": "磕头", "97": "回头", "98": "跳绳", "99": "挥手",
  "100": "激动", "101": "街舞", "102": "献吻", "103": "左太极", "104": "右太极",
  "105": "双喜", "106": "鞭炮", "107": "灯笼", "108": "K歌", "109": "购物",
  "110": "邮件", "111": "帅", "112": "喝彩", "113": "祈祷", "114": "爆筋",
  "115": "棒棒糖", "116": "喝奶", "117": "下面", "118": "香蕉", "119": "飞机",
  "120": "开车", "121": "高铁", "122": "多云", "123": "下雨", "124": "钞票",
  "125": "熊猫", "126": "灯泡", "127": "风车", "128": "闹钟", "129": "打伞",
  "130": "彩球", "131": "钻戒", "132": "沙发", "133": "纸巾", "134": "药",
  "135": "手枪", "136": "青蛙", "137": "茶", "138": "眨眼睛", "139": "泪奔",
  "140": "无奈", "141": "卖萌", "142": "小纠结", "143": "喷血", "144": "斜眼笑",
  "145": "doge", "146": "惊喜", "147": "骚扰", "148": "笑哭", "149": "我最美",
  "150": "河蟹", "151": "羊驼", "152": "栗子", "153": "幽灵", "154": "蛋", "155": "马赛克",
  "156": "菊花", "157": "肥皂", "158": "红包", "159": "大笑", "160": "不开心", "161": "啊",
  "162": "惶恐", "163": "冷漠", "164": "呃", "165": "好棒", "166": "拜托", "167": "点赞",
  "168": "无聊", "169": "托脸", "170": "吃", "171": "送花", "172": "害怕", "173": "花痴",
  "174": "小样", "175": "脸红", "176": "飙泪", "177": "我看好你", "178": "啵啵",
  "179": "糊脸", "180": "拍头", "181": "扯一扯", "182": "舔一舔", "183": "蹭一蹭",
  "184": "拽炸天", "185": "顶呱呱", "186": "怒", "187": "咯咯", "188": "佛系",
  "189": "喷脸", "190": "甩头", "191": "扔狗", "192": "加油必胜", "193": "加油抱抱",
  "194": "口罩护体", "195": "忙到起飞", "196": "摸鱼", "197": "求求了", "198": "点赞",
  "199": "无聊",
  "337": "花朵脸",
};

/** face/mface 段尽量还原成可读的名称，不再只给一个 [表情]。 */
const faceLabel = (data: Record<string, unknown>): string => {
  const id = String(data["id"] ?? "");
  const known = FACE_NAMES[id];
  if (known !== undefined) return known;
  for (const key of ["summary", "name", "faceText"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return id === "" ? "未知" : "#" + id;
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

    if (type === "face" || type === "mface") {
      parts.push("[表情：" + faceLabel(data) + "]");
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
    .replace(/\[CQ:([a-z_]+)([^\]]*)\]/g, (_match, type: string, params: string) => {
      if (type === "face" || type === "mface") {
        const id = /(?:^|,)id=([^,]+)/.exec(params)?.[1] ?? "";
        return "[表情：" + faceLabel({ id }) + "]";
      }
      return PLACEHOLDER[type] ?? `[${type}]`;
    })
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
    ? event.message.filter(
        (segment) =>
          segment.type === "image" ||
          (segment.type === "mface" && typeof segment.data?.["url"] === "string"),
      )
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
