import { describe, expect, it } from "vitest";
import { extractHands } from "../src/hands.js";
import { extractWish } from "../src/wish.js";
import { extractToldName } from "../src/name.js";

describe("手是按租期租来的", () => {
  it("她不写租期就按默认五分钟", () => {
    const { tasks } = extractHands("<动手>列一下目录</动手>");
    expect(tasks[0]?.leaseMinutes).toBe(5);
  });

  it("写了租期就用她的", () => {
    expect(extractHands("<动手 10分>做事</动手>").tasks[0]?.leaseMinutes).toBe(10);
    expect(extractHands("<动手 20分钟>做事</动手>").tasks[0]?.leaseMinutes).toBe(20);
    expect(extractHands("<动手 2min>做事</动手>").tasks[0]?.leaseMinutes).toBe(2);
  });

  it("秒也能读", () => {
    expect(extractHands("<动手 120秒>做事</动手>").tasks[0]?.leaseMinutes).toBe(2);
  });

  it("最长一小时，超了按一小时算", () => {
    expect(extractHands("<动手 999分>做事</动手>").tasks[0]?.leaseMinutes).toBe(60);
  });

  it("租期写坏了也不拦她动手", () => {
    const { tasks } = extractHands("<动手 很久>做事</动手>");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.leaseMinutes).toBe(5);
  });

  it("标记本身不进她的话", () => {
    expect(extractHands("<动手 10分>做事</动手>").reply).toBe("");
  });
});

describe("标记里的中文要能匹配上", () => {
  it("<想> 里的中文能取出来——模板串里的 \s 会被吞成 s", () => {
    const out = extractWish("<想>轮椅是什么东西</想>\n\n我想知道轮椅。");
    expect(out.wishes).toEqual(["轮椅是什么东西"]);
    expect(out.reply).toBe("我想知道轮椅。");
  });

  it("<名字> 里的中文也能取出来", () => {
    const out = extractToldName("<名字>老王</名字>");
    expect(out.name).toBe("老王");
  });
});
