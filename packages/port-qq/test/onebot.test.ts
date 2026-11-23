import { describe, expect, it } from "vitest";
import {
  buildReply,
  parseInbound,
  segmentsToText,
  stripCqCodes,
  threadOf,
  type OneBotEvent,
} from "@daughter/port-qq";

const SELF = "99999";

function privateEvent(overrides: Partial<OneBotEvent> = {}): OneBotEvent {
  return {
    post_type: "message",
    message_type: "private",
    self_id: Number(SELF),
    user_id: 700003,
    message_id: 1,
    sender: { nickname: "爸" },
    message: [{ type: "text", data: { text: "在吗" } }],
    ...overrides,
  };
}

describe("消息归一化", () => {
  it("纯文本原样过来", () => {
    expect(
      segmentsToText([{ type: "text", data: { text: "在吗" } }], SELF),
    ).toEqual({ text: "在吗", mentionedSelf: false });
  });

  it("图片表情变成占位符——看不懂就说看不懂", () => {
    const parsed = segmentsToText(
      [
        { type: "text", data: { text: "看这个" } },
        { type: "image", data: { url: "http://x" } },
      ],
      SELF,
    );
    expect(parsed.text).toBe("看这个[图片]");
  });

  it("@她会标记出来", () => {
    const parsed = segmentsToText(
      [
        { type: "at", data: { qq: SELF } },
        { type: "text", data: { text: " 在吗" } },
      ],
      SELF,
    );
    expect(parsed.mentionedSelf).toBe(true);
    expect(parsed.text).toBe("@我 在吗");
  });

  it("未知段类型也留痕，不吞掉", () => {
    expect(segmentsToText([{ type: "weird" }], SELF).text).toBe("[weird]");
  });

  it("QQ 小表情还原成名称，不再只有占位符", () => {
    expect(segmentsToText([{ type: "face", data: { id: 14 } }], SELF).text).toBe("[表情：微笑]");
    expect(segmentsToText([{ type: "face", data: { id: 176 } }], SELF).text).toBe("[表情：小纠结]");
    expect(segmentsToText([{ type: "face", data: { id: 337 } }], SELF).text).toBe("[表情：花朵脸]");
    expect(segmentsToText([{ type: "mface", data: { summary: "猫猫" } }], SELF).text).toBe("[表情：猫猫]");
    expect(
      segmentsToText([{ type: "face", data: { id: 427, raw: { faceText: "/偷感" } } }], SELF).text,
    ).toBe("[表情：偷感]");
    expect(
      segmentsToText([{ type: "mface", data: { url: "https://x/emoji.gif" } }], SELF).text,
    ).toBe("[图片]");
  });

  it("CQ 码兜底能剥干净", () => {
    const parsed = stripCqCodes("[CQ:at,qq=99999] 在吗[CQ:face,id=1]", SELF);
    expect(parsed.mentionedSelf).toBe(true);
    expect(parsed.text).toBe("@我 在吗[表情：撇嘴]");
  });
});

describe("谁能说话", () => {
  it("私聊消息能进来", () => {
    const message = parseInbound(privateEvent(), SELF);
    expect(message?.text).toBe("在吗");
    expect(message?.userId).toBe("700003");
    expect(message?.kind).toBe("private");
  });

  it("她自己发的回显挡掉——否则会自己回答自己", () => {
    expect(parseInbound(privateEvent({ user_id: Number(SELF) }), SELF)).toBeNull();
  });

  it("自己发的（message_sent）挡掉", () => {
    expect(parseInbound(privateEvent({ post_type: "message_sent" }), SELF)).toBeNull();
  });

  it("心跳包之类的不是消息", () => {
    expect(parseInbound({ post_type: "meta_event" }, SELF)).toBeNull();
  });

  it("空消息不处理", () => {
    expect(parseInbound(privateEvent({ message: [] }), SELF)).toBeNull();
  });

  it("记得有几张图——她看不见，但得知道有", () => {
    const message = parseInbound(
      privateEvent({
        message: [
          { type: "text", data: { text: "看这个" } },
          { type: "image", data: { url: "http://x/1.png" } },
          { type: "image", data: { url: "http://x/2.png" } },
        ],
      }),
      SELF,
    );
    expect(message?.images).toBe(2);
  });

  it("群消息认得出来，带群号", () => {
    const message = parseInbound(
      privateEvent({ message_type: "group", group_id: 123, message: [
        { type: "at", data: { qq: SELF } },
        { type: "text", data: { text: " 在吗" } },
      ] }),
      SELF,
    );
    expect(message?.kind).toBe("group");
    expect(message?.groupId).toBe("123");
    expect(message?.mentionedSelf).toBe(true);
  });
});

describe("回复与线程", () => {
  it("私聊回私聊", () => {
    const message = parseInbound(privateEvent(), SELF)!;
    const action = buildReply(message, "在。");
    expect(action.action).toBe("send_private_msg");
    expect(action.params["user_id"]).toBe(700003);
  });

  it("群聊回群里", () => {
    const message = parseInbound(
      privateEvent({ message_type: "group", group_id: 123 }),
      SELF,
    )!;
    expect(buildReply(message, "嗯").action).toBe("send_group_msg");
  });

  it("同一个人=同一个线程", () => {
    const message = parseInbound(privateEvent(), SELF)!;
    expect(threadOf(message)).toBe("qq:700003");
  });
});
