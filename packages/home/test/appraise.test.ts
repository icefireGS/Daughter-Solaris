import { describe, expect, it } from "vitest";
import { parseAppraisal } from "@daughter/home";

describe("评估结果", () => {
  it("群背景摘要会跟着结果一起返回", () => {
    const result = parseAppraisal(
      '{"event":"talked","intensity":0.2,"why":"闲聊","summary":"两个人在聊猫"}',
    );
    expect(result?.event).toBe("talked");
    expect(result?.summary).toBe("两个人在聊猫");
  });

  it("没有摘要字段时不硬塞", () => {
    const result = parseAppraisal('{"event":"talked","intensity":0.2,"why":"闲聊"}');
    expect(result?.summary).toBeUndefined();
  });
});
