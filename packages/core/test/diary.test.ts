import { describe, expect, it } from "vitest";
import {
  cleanDiary,
  declinedDiary,
  diarySituation,
  summarizeDay,
  worthWriting,
  type DiarySource,
} from "@daughter/core";

const DAY = "2026-11-06";

function source(overrides: Partial<DiarySource> = {}): DiarySource {
  return { ts: `${DAY}T20:00:00+08:00`, type: "turn", role: "user", text: "在吗", ...overrides };
}

describe("当天素材", () => {
  it("说的话按谁说的记下来", () => {
    const text = summarizeDay([
      source({ ts: `${DAY}T20:00:00+08:00`, role: "user", text: "在吗" }),
      source({ ts: `${DAY}T20:01:00+08:00`, role: "assistant", text: "在。" }),
    ]);
    expect(text).toContain("他说：在吗");
    expect(text).toContain("我说：在。");
  });

  it("学到的东西也进素材", () => {
    const text = summarizeDay([source({ type: "teaching", role: undefined, text: "我不抢话。" })]);
    expect(text).toContain("我记下：我不抢话。");
  });

  it("醒来的句子进素材", () => {
    const text = summarizeDay([source({ type: "wake", role: undefined, note: "睡了一阵子" })]);
    expect(text).toContain("我醒过来");
  });

  it("太长的话被截断——素材不是原文", () => {
    const long = "爸".repeat(200);
    const text = summarizeDay([source({ text: long })], { maxChars: 10 });
    expect(text).toContain("…");
    expect(text.length).toBeLessThan(long.length);
  });

  it("空话不留", () => {
    expect(summarizeDay([source({ text: "   " })])).toBe("");
  });

  it("行数有上限，多了她只会抄", () => {
    const many = Array.from({ length: 50 }, (_, index) =>
      source({ ts: `${DAY}T20:${String(index).padStart(2, "0")}:00+08:00`, text: `第${index}句` }),
    );
    expect(summarizeDay(many, { maxLines: 5 }).split("\n")).toHaveLength(5);
  });
});

describe("哪天值得写", () => {
  it("太平淡就不写", () => {
    expect(worthWriting("20:00 他说：在吗")).toBe(false);
  });

  it("够几件事才写", () => {
    const summary = "a\nb\nc";
    expect(worthWriting(summary)).toBe(true);
  });
});

describe("她写的日记", () => {
  it("说「无」就是不想写", () => {
    expect(declinedDiary("无")).toBe(true);
    expect(declinedDiary(" 无。")).toBe(true);
    expect(declinedDiary("")).toBe(true);
    expect(declinedDiary("今天他问我冷不冷。")).toBe(false);
  });

  it("顺手写进去的标记要清掉", () => {
    const text = cleanDiary("# 标题\n\n<记下>我不抢话。</记下>\n\n今天他问我冷不冷。");
    expect(text).not.toContain("记下");
    expect(text).not.toContain("#");
    expect(text).toContain("冷不冷");
  });

  it("场合是告诉她写日记，不是让她交报告", () => {
    const text = diarySituation(DAY, "20:00 他说：在吗");
    expect(text).toContain(DAY);
    expect(text).toContain("不要总结");
    expect(text).toContain("可以不写");
  });
});
