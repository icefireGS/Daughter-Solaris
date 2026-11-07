import { describe, expect, it } from "vitest";
import { renderScars } from "../src/scar.js";

describe("疤和我欠的不是一回事", () => {
  it("分开写：疤是身上的，内疚是欠的", () => {
    const text = renderScars([
      { at: "2026-11-06", what: "那天我饿到说不出话", kind: "scar" },
      { at: "2026-11-07", what: "我抢了别人的话", kind: "guilt" },
    ]);

    expect(text).toContain("我身上留下的：");
    expect(text).toContain("那天我饿到说不出话");
    expect(text).toContain("我欠着的：");
    expect(text).toContain("我抢了别人的话");
  });

  it("老数据没有 kind，按疤算", () => {
    const text = renderScars([{ at: "2026-11-06", what: "旧事" }]);
    expect(text).toContain("我身上留下的：");
    expect(text).not.toContain("我欠着的：");
  });

  it("只有内疚的时候，只出现\"我欠着的\"", () => {
    const text = renderScars([{ at: "2026-11-07", what: "我说重了", kind: "guilt" }]);
    expect(text).toContain("我欠着的：");
    expect(text).not.toContain("我身上留下的：");
  });
});
