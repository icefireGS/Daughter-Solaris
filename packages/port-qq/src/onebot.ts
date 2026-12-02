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
  /** 加好友/加群请求。 */
  request_type?: string;
  flag?: string;
  comment?: string;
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
  /** 有几条语音（OneBot record 段）。 */
  records: number;
  /** 语音来源（file:// 或 http(s):// 或文件名）。 */
  recordSources: string[];
  /** NapCat 的语音文件名，用来走 get_record 取回本地音频。 */
  recordFiles: string[];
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
  "0": "惊讶",
  "1": "撇嘴",
  "2": "色",
  "3": "发呆",
  "4": "得意",
  "5": "流泪",
  "6": "害羞",
  "7": "闭嘴",
  "8": "睡",
  "9": "大哭",
  "10": "尴尬",
  "11": "发怒",
  "12": "调皮",
  "13": "呲牙",
  "14": "微笑",
  "15": "难过",
  "16": "酷",
  "18": "抓狂",
  "19": "吐",
  "20": "偷笑",
  "21": "可爱",
  "22": "白眼",
  "23": "傲慢",
  "24": "饥饿",
  "25": "困",
  "26": "惊恐",
  "27": "流汗",
  "28": "憨笑",
  "29": "悠闲",
  "30": "奋斗",
  "31": "咒骂",
  "32": "疑问",
  "33": "嘘",
  "34": "晕",
  "35": "折磨",
  "36": "衰",
  "37": "骷髅",
  "38": "敲打",
  "39": "再见",
  "41": "发抖",
  "42": "爱情",
  "43": "跳跳",
  "46": "猪头",
  "49": "拥抱",
  "53": "蛋糕",
  "54": "闪电",
  "55": "炸弹",
  "56": "刀",
  "57": "足球",
  "59": "便便",
  "60": "咖啡",
  "61": "饭",
  "63": "玫瑰",
  "64": "凋谢",
  "66": "爱心",
  "67": "心碎",
  "69": "礼物",
  "74": "太阳",
  "75": "月亮",
  "76": "赞",
  "77": "踩",
  "78": "握手",
  "79": "胜利",
  "85": "飞吻",
  "86": "怄火",
  "89": "西瓜",
  "96": "冷汗",
  "97": "擦汗",
  "98": "抠鼻",
  "99": "鼓掌",
  "100": "糗大了",
  "101": "坏笑",
  "102": "左哼哼",
  "103": "右哼哼",
  "104": "哈欠",
  "105": "鄙视",
  "106": "委屈",
  "107": "快哭了",
  "108": "阴险",
  "109": "左亲亲",
  "110": "吓",
  "111": "可怜",
  "112": "菜刀",
  "113": "啤酒",
  "114": "篮球",
  "115": "乒乓",
  "116": "示爱",
  "117": "瓢虫",
  "118": "抱拳",
  "119": "勾引",
  "120": "拳头",
  "121": "差劲",
  "122": "爱你",
  "123": "NO",
  "124": "OK",
  "125": "转圈",
  "126": "磕头",
  "127": "回头",
  "128": "跳绳",
  "129": "挥手",
  "130": "激动",
  "131": "街舞",
  "132": "献吻",
  "133": "左太极",
  "134": "右太极",
  "136": "双喜",
  "137": "鞭炮",
  "138": "灯笼",
  "140": "K歌",
  "144": "喝彩",
  "145": "祈祷",
  "146": "爆筋",
  "147": "棒棒糖",
  "148": "喝奶",
  "151": "飞机",
  "158": "钞票",
  "168": "药",
  "169": "手枪",
  "171": "茶",
  "172": "眨眼睛",
  "173": "泪奔",
  "174": "无奈",
  "175": "卖萌",
  "176": "小纠结",
  "177": "喷血",
  "178": "斜眼笑",
  "179": "doge",
  "180": "惊喜",
  "181": "骚扰",
  "182": "笑哭",
  "183": "我最美",
  "184": "河蟹",
  "185": "羊驼",
  "187": "幽灵",
  "188": "蛋",
  "190": "菊花",
  "192": "红包",
  "193": "大笑",
  "194": "不开心",
  "197": "冷漠",
  "198": "呃",
  "199": "好棒",
  "200": "拜托",
  "201": "点赞",
  "202": "无聊",
  "203": "托脸",
  "204": "吃",
  "205": "送花",
  "206": "害怕",
  "207": "花痴",
  "208": "小样儿",
  "210": "飙泪",
  "211": "我不看",
  "212": "托腮",
  "214": "啵啵",
  "215": "糊脸",
  "216": "拍头",
  "217": "扯一扯",
  "218": "舔一舔",
  "219": "蹭一蹭",
  "220": "拽炸天",
  "221": "顶呱呱",
  "222": "抱抱",
  "223": "暴击",
  "224": "开枪",
  "225": "撩一撩",
  "226": "拍桌",
  "227": "拍手",
  "228": "恭喜",
  "229": "干杯",
  "230": "嘲讽",
  "231": "哼",
  "232": "佛系",
  "233": "掐一掐",
  "234": "惊呆",
  "235": "颤抖",
  "236": "啃头",
  "237": "偷看",
  "238": "扇脸",
  "239": "原谅",
  "240": "喷脸",
  "241": "生日快乐",
  "242": "头撞击",
  "243": "甩头",
  "244": "扔狗",
  "245": "加油必胜",
  "246": "加油抱抱",
  "247": "口罩护体",
  "260": "搬砖中",
  "261": "忙到飞起",
  "262": "脑阔疼",
  "263": "沧桑",
  "264": "捂脸",
  "265": "辣眼睛",
  "266": "哦哟",
  "267": "头秃",
  "268": "问号脸",
  "269": "暗中观察",
  "270": "emm",
  "271": "吃瓜",
  "272": "呵呵哒",
  "273": "我酸了",
  "274": "太南了",
  "276": "辣椒酱",
  "277": "汪汪",
  "278": "汗",
  "279": "打脸",
  "280": "击掌",
  "281": "无眼笑",
  "282": "敬礼",
  "283": "狂笑",
  "284": "面无表情",
  "285": "摸鱼",
  "286": "魔鬼笑",
  "287": "哦",
  "288": "请",
  "289": "睁眼",
  "290": "敲开心",
  "291": "震惊",
  "292": "让我康康",
  "293": "摸锦鲤",
  "294": "期待",
  "295": "拿到红包",
  "296": "真好",
  "297": "拜谢",
  "298": "元宝",
  "299": "牛啊",
  "300": "胖三斤",
  "301": "好闪",
  "302": "左拜年",
  "303": "右拜年",
  "304": "红包包",
  "305": "右亲亲",
  "306": "牛气冲天",
  "307": "喵喵",
  "308": "求红包",
  "309": "谢红包",
  "310": "新年烟花",
  "311": "打call",
  "312": "变形",
  "313": "嗑到了",
  "314": "仔细分析",
  "315": "加油",
  "316": "我没事",
  "317": "菜狗",
  "318": "崇拜",
  "319": "比心",
  "320": "庆祝",
  "321": "老色痞",
  "322": "拒绝",
  "323": "嫌弃",
  "324": "吃糖",
  "325": "惊吓",
  "326": "生气",
  "327": "加一",
  "328": "错号",
  "329": "对号",
  "330": "完成",
  "331": "明白",
  "332": "举牌牌",
  "333": "烟花",
  "334": "虎虎生威",
  "336": "豹富",
  "337": "花朵脸",
  "338": "我想开了",
  "339": "舔屏",
  "340": "热化了",
  "341": "打招呼",
  "342": "酸Q",
  "343": "我方了",
  "344": "大怨种",
  "345": "红包多多",
  "346": "你真棒棒",
  "347": "大展宏兔",
  "348": "福萝卜",
};

/** face/mface 段尽量还原成可读的名称，不再只给一个 [表情] 或 #id。 */
const faceLabel = (data: Record<string, unknown>): string => {
  const id = String(data["id"] ?? "");
  const known = FACE_NAMES[id];
  if (known !== undefined) return known;
  const raw = data["raw"];
  if (typeof raw === "object" && raw !== null) {
    const nested = raw as Record<string, unknown>;
    for (const key of ["faceText", "summary", "name", "faceName"]) {
      const value = nested[key];
      if (typeof value === "string" && value.trim() !== "") {
        return value.trim().replace(/^\//, "");
      }
    }
  }
  for (const key of ["summary", "name", "faceText"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim().replace(/^\//, "");
    }
  }
  return id === "" ? "未知表情" : "表情";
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
      const label = faceLabel(data);
      if (type === "mface" && typeof data["url"] === "string" && data["url"] !== "") {
        // 动画表情本身有图：留 [图片]，交给 describeImages 换成图号并附真图
        parts.push("[图片]");
      } else {
        parts.push("[表情：" + label + "]");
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

  const recordSegments = Array.isArray(event.message)
    ? event.message.filter((segment) => segment.type === "record")
    : [];
  const records = Array.isArray(event.message)
    ? recordSegments.length
    : (event.raw_message ?? "").includes("[CQ:record") ? 1 : 0;
  const recordSources = recordSegments
    .map((segment) => segment.data?.["url"] ?? segment.data?.["path"] ?? segment.data?.["file"])
    .filter((value): value is string => typeof value === "string" && value !== "");
  const recordFiles = recordSegments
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
    records,
    recordSources,
    recordFiles,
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
