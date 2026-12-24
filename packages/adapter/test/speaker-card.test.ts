import { describe, expect, it } from "vitest";
import {
  formatSpeakerCard,
  matchSpeakerEntity,
  parseInboundSpeaker,
  type SpeakerEntityLike,
} from "../src/speaker-card.js";

const ENTITIES: SpeakerEntityLike[] = [
  {
    id: "entity:person:700001",
    names: ["700001", "示例联系人F", "示例联系人E", "示例联系人C"],
    preferred: "示例联系人C",
    gender: "female",
    identity: { qq: "700001", saidNames: ["示例联系人E"] },
    accounts: [{ platform: "qq", id: "700001", nickname: "示例联系人F" }],
    relations: [{ rel: "是朋友于", to: "entity:self" }],
  },
  {
    id: "entity:person:wx-gugu",
    names: ["姑姑", "张姐"],
    preferred: "姑姑",
    gender: "female",
    accounts: [{ platform: "wechat", id: "wxid_gugu123", nickname: "张姐" }],
    relations: [{ rel: "是亲戚于", to: "entity:self" }],
  },
];

describe("实时说话人档案卡（speaker-card）", () => {
  it("识别 QQ 私聊说话人并匹配偏好称呼", () => {
    const speaker = parseInboundSpeaker("（QQ 上示例联系人F（QQ 700001）说：早）\n（要回他，就用 qq_reply 把话发到 QQ。）");
    expect(speaker).toEqual({ platform: "qq", id: "700001", label: "示例联系人F" });

    const entity = matchSpeakerEntity(ENTITIES, speaker!);
    expect(entity?.preferred).toBe("示例联系人C");

    const card = formatSpeakerCard({
      speaker: speaker!,
      entity,
      warmthText: "还行",
      impressions: ["爱开玩笑"],
    });
    expect(card).toContain("【此刻在说话的人】");
    expect(card).toContain("我习惯叫他：示例联系人C（QQ 700001）。");
    expect(card).toContain("性别：女");
    expect(card).toContain("也被叫做：示例联系人F、示例联系人E");
    expect(card).toContain("跟我：是朋友");
    expect(card).toContain("我们之间：还行");
    expect(card).toContain("印象：爱开玩笑");
  });

  it("识别微信私聊说话人并按 wxid 匹配档案", () => {
    const speaker = parseInboundSpeaker("（微信上张姐（wxid_gugu123）说：吃饭了吗）");
    expect(speaker).toEqual({ platform: "wechat", id: "wxid_gugu123", label: "张姐" });
    const entity = matchSpeakerEntity(ENTITIES, speaker!);
    expect(entity?.preferred).toBe("姑姑");

    const card = formatSpeakerCard({ speaker: speaker!, entity });
    expect(card).toContain("我习惯叫他：姑姑（wxid_gugu123）。");
  });

  it("识别 QQ 群聊中的被叫说话人及同场群友", () => {
    const text = [
      "（QQ 群里刚才这些话：",
      "1. 小猪（QQ 700028）：哈哈",
      "2. 【叫我】示例联系人F（QQ 700001）：索拉里斯早",
      "）",
    ].join("\n");
    const speaker = parseInboundSpeaker(text);
    expect(speaker).toEqual({
      platform: "qq",
      id: "700001",
      label: "示例联系人F",
      others: ["小猪"],
    });
  });

  it("爸说话和内部提醒不生成外部说话人卡片", () => {
    expect(parseInboundSpeaker("（QQ 上爸说：吃饭没）")).toBeNull();
    expect(parseInboundSpeaker("（微信上爸（wxid_dad）说：早）")).toBeNull();
    expect(parseInboundSpeaker("（系统提醒：该吃午饭了）")).toBeNull();
  });
});
