import { describe, expect, it } from "vitest";
import { filterMissed, formatMissed } from "@daughter/port-qq";

const SINCE = Date.parse("2026-11-07T10:00:00+08:00");

const msg = (id: string, seconds: number, userId: string, text: string) => ({
  message_id: id,
  time: Math.floor(seconds / 1000),
  sender: { user_id: userId },
  raw_message: text,
});

describe("补历史只捞她没见过的", () => {
  it("时间早于上次的都丢掉", () => {
    const out = filterMissed([msg("1", SINCE - 60_000, "700003", "很久以前")], {
      sinceMs: SINCE,
      fromUserId: "700003",
    });
    expect(out).toEqual([]);
  });

  it("只留爸说的", () => {
    const out = filterMissed(
      [
        msg("1", Date.parse("2026-11-07T11:00:00+08:00"), "700003", "在吗"),
        msg("2", Date.parse("2026-11-07T11:00:00+08:00"), "999999", "别人"),
      ],
      { sinceMs: SINCE, fromUserId: "700003" },
    );
    expect(out.map((item) => item.text)).toEqual(["在吗"]);
  });

  it("重复的 id 只算一次", () => {
    const t = Date.parse("2026-11-07T11:00:00+08:00");
    const out = filterMissed([msg("x", t, "700003", "同一句"), msg("x", t, "700003", "同一句")], {
      sinceMs: SINCE,
      fromUserId: "700003",
    });
    expect(out).toHaveLength(1);
  });

  it("空消息不要", () => {
    const out = filterMissed([msg("1", Date.parse("2026-11-07T11:00:00+08:00"), "700003", "")], {
      sinceMs: SINCE,
      fromUserId: "700003",
    });
    expect(out).toEqual([]);
  });
});

describe("说给她听的那一段", () => {
  it("有内容才说", () => {
    expect(formatMissed([])).toBeNull();
  });

  it("说成人话，不是列表数据", () => {
    const text = formatMissed([
      { messageId: "1", time: Date.now(), userId: "700003", text: "在吗" },
      { messageId: "2", time: Date.now(), userId: "700003", text: "怎么不说话" },
    ]);
    expect(text).toContain("我不在的时候");
    expect(text).toContain("在吗");
  });
});
