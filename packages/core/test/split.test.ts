import { describe, expect, it } from "vitest";
import { SPLIT_MAX_CHUNKS, splitMessage } from "@daughter/core";

describe("一段话拆成几条", () => {
  it("短话不拆——一句「嗯」也拆就刻意了", () => {
    expect(splitMessage("嗯。")).toEqual(["嗯。"]);
    expect(splitMessage("在看爸用 chrome。")).toHaveLength(1);
  });

  it("长一点的按句子拆", () => {
    const text = "在看这台电脑里的东西。字很多，我看得慢。你叫我，我就停了。";
    const chunks = splitMessage(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).toBe(text);
  });

  it("最多三条，多了就是刷屏", () => {
    const text = Array.from({ length: 10 }, (_, i) => `第${i}句很长的话。`).join("");
    expect(splitMessage(text).length).toBeLessThanOrEqual(SPLIT_MAX_CHUNKS);
  });

  it("拆开之后拼起来还是原话", () => {
    const text = "我看到了。图里是一张桌子。上面有个杯子。杯子旁边有一本书。";
    expect(splitMessage(text).join("")).toBe(text);
  });

  it("段落也当断点", () => {
    const text = "第一段话比较长一些足够触发拆分逻辑。\n第二段也够长的样子。";
    const chunks = splitMessage(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).not.toContain("\n");
  });

  it("空话就是空的", () => {
    expect(splitMessage("   ")).toEqual([]);
  });

  it("一条不超过上限（除非本来就只有一句超长）", () => {
    const text = "短句一。短句二。短句三。短句四。短句五。短句六。短句七。短句八。";
    for (const chunk of splitMessage(text)) {
      expect(chunk.length).toBeLessThanOrEqual(120);
    }
  });
});
