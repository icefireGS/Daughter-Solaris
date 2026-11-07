import { describe, expect, it } from "vitest";
import {
  addGap,
  closeUnderstood,
  describeGap,
  extractGapMarkers,
  growGaps,
  mostTense,
  type Gap,
} from "@daughter/core";

const NOW = new Date("2026-11-07T12:00:00+08:00");
const gap = (over: Partial<Gap> = {}): Gap => ({
  what: "QQ 是什么",
  since: "2026-11-07T00:00:00+08:00",
  tension: 0,
  ...over,
});

describe("缺口：想弄明白的事会绷紧", () => {
  it("加一个，不重复加", () => {
    const one = addGap([], "QQ 是什么", NOW.toISOString());
    expect(addGap(one, "QQ 是什么", NOW.toISOString())).toHaveLength(1);
  });

  it("时间过去张力涨", () => {
    const [grown] = growGaps([gap()], 3);
    expect(grown?.tension).toBeGreaterThan(0.3);
  });

  it("涨到头就不涨了", () => {
    const [grown] = growGaps([gap({ tension: 0.95 })], 100);
    expect(grown?.tension).toBe(1);
  });

  it("挑最紧的那个给她看", () => {
    const pool = [gap({ what: "甲", tension: 0.1 }), gap({ what: "乙", tension: 0.9 })];
    expect(mostTense(pool)?.what).toBe("乙");
  });

  it("想明白就闭合", () => {
    const { gaps, closed } = closeUnderstood([gap({ what: "QQ 是什么东西" })], "QQ 就是一个聊天软件");
    expect(closed).toHaveLength(1);
    expect(gaps).toHaveLength(0);
  });

  it("没答上就不闭合——宁可让她再想想", () => {
    const { gaps, closed } = closeUnderstood([gap({ what: "量子纠缠是什么" })], "今天天气不错");
    expect(closed).toHaveLength(0);
    expect(gaps).toHaveLength(1);
  });
});

describe("她可以自己说想知道什么", () => {
  it("抠出标记", () => {
    const out = extractGapMarkers("嗯。<想知道>QQ 是什么</想知道>");
    expect(out.reply).toBe("嗯。");
    expect(out.wants).toEqual(["QQ 是什么"]);
  });

  it("说自己懂了", () => {
    expect(extractGapMarkers("<懂了>原来 QQ 是聊天软件</懂了>").understood).toHaveLength(1);
  });

  it("正文里不留标记", () => {
    expect(extractGapMarkers("<想知道>甲</想知道>在。<懂了>乙</懂了>").reply).toBe("在。");
  });
});

describe("人设里那一句", () => {
  it("今天才想的说\"今天才想着\"", () => {
    expect(describeGap(gap({ since: NOW.toISOString() }), NOW)).toContain("今天才想着");
  });

  it("想了两天就说两天", () => {
    expect(describeGap(gap({ since: "2026-11-05T12:00:00+08:00" }), NOW)).toContain("想了 2 天");
  });

  it("没有缺口就不说", () => {
    expect(describeGap(null, NOW)).toBeNull();
  });
});
