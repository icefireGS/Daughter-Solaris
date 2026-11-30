import { describe, expect, it } from "vitest";
import {
  PRIVATE_BUFFER_MS,
  PRIVATE_SHORT_BUFFER_MS,
  PRIVATE_STEER_DEBOUNCE_MS,
  computePrivateBufferDelayMs,
  extractDreamBody,
  formatInterceptedPrivateNotice,
  formatNightWakeMessage,
  isShortOpener,
} from "../src/private-buffer.js";

describe("private-buffer", () => {
  it("recognizes short non-question openers without attachments", () => {
    expect(isShortOpener([{ text: "早" }], false)).toBe(true);
    expect(isShortOpener([{ text: "在吗" }], false)).toBe(true);
    expect(isShortOpener([{ text: "  嗯嗯  " }], false)).toBe(true);
    // 问句、长句、多条、带附件都不算短开场白
    expect(isShortOpener([{ text: "吃饭没？" }], false)).toBe(false);
    expect(isShortOpener([{ text: "在吗?" }], false)).toBe(false);
    expect(isShortOpener([{ text: "今天还忙一天就忙完了" }], false)).toBe(false);
    expect(isShortOpener([{ text: "早" }, { text: "忙完了" }], false)).toBe(false);
    expect(isShortOpener([{ text: "早" }], true)).toBe(false);
  });

  it("picks steer debounce, short opener delay, or normal buffer delay", () => {
    expect(
      computePrivateBufferDelayMs({
        texts: [{ text: "今天还忙一天就忙完了" }],
        hasAttachment: false,
        canSteerNow: true,
      }),
    ).toBe(PRIVATE_STEER_DEBOUNCE_MS);

    expect(
      computePrivateBufferDelayMs({
        texts: [{ text: "早" }],
        hasAttachment: false,
        canSteerNow: true,
      }),
    ).toBe(PRIVATE_STEER_DEBOUNCE_MS);

    expect(
      computePrivateBufferDelayMs({
        texts: [{ text: "早" }],
        hasAttachment: false,
        canSteerNow: false,
      }),
    ).toBe(PRIVATE_SHORT_BUFFER_MS);

    expect(
      computePrivateBufferDelayMs({
        texts: [{ text: "今天还忙一天就忙完了" }],
        hasAttachment: false,
        canSteerNow: false,
      }),
    ).toBe(PRIVATE_BUFFER_MS);
  });

  it("formats pre-send interception notice factually", () => {
    const notice = formatInterceptedPrivateNotice("（QQ 上姑姑说：今天还忙一天就忙完了）");
    expect(notice).toContain("发出前对方刚又发来新消息：");
    expect(notice).toContain("（QQ 上姑姑说：今天还忙一天就忙完了）");
    expect(notice).toContain("刚才那条还没发出去。");

    const withExtras = formatInterceptedPrivateNotice("（微信上爸说：看图）", ["", "（图片已保存）"]);
    expect(withExtras).toContain("（图片已保存）");
  });

  it("extracts dream body and attaches it to morning wake message", () => {
    const raw = "# 2026-11-30 梦\n\n我站在新屋子中间，每扇门同时开着。";
    const body = extractDreamBody(raw);
    expect(body).toBe("我站在新屋子中间，每扇门同时开着。");

    const msg = formatNightWakeMessage("2026-11-30", body);
    expect(msg).toContain("睡醒了。旁边一个人也没有。");
    expect(msg).toContain("昨晚的梦，记在 memory/dreams/2026-11-30.md：");
    expect(msg).toContain("我站在新屋子中间");

    expect(extractDreamBody("# 2026-11-30 梦\n\n没有。")).toBe("");
    expect(extractDreamBody("")).toBe("");
    expect(formatNightWakeMessage("2026-11-30", "")).toBe("（睡醒了。旁边一个人也没有。）");
  });
});
