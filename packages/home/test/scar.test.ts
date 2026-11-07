import { describe, expect, it } from "vitest";
import { extractScar, renderPersona } from "@daughter/core";
import { addScar, initHome, readScars } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-07T12:00:00+08:00");
const TZ = "Asia/Shanghai";

describe("疤只从标记里来", () => {
  it("抠出来，正文里不留标记", () => {
    const out = extractScar("嗯。<疤>那天我饿到说不出话</疤>");
    expect(out.reply).toBe("嗯。");
    expect(out.scars).toEqual(["那天我饿到说不出话"]);
  });

  it("内疚单独认", () => {
    const out = extractScar("<内疚>我答应了不说谎，今天说了</内疚>");
    expect(out.guilt).toEqual(["我答应了不说谎，今天说了"]);
    expect(out.scars).toEqual([]);
  });

  it("没有标记就什么都不动", () => {
    expect(extractScar("在。").scars).toEqual([]);
  });
});

describe("疤攒着，不删", () => {
  it("写进去读得回来", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await addScar(fs, DIR, "那天我饿到说不出话", { now: NOW });

    expect((await readScars(fs, DIR)).map((scar) => scar.what)).toEqual(["那天我饿到说不出话"]);
  });

  it("同一件事不会留两道", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
    await addScar(fs, DIR, "一样的事", { now: NOW });
    await addScar(fs, DIR, "一样的事", { now: NOW });
    expect(await readScars(fs, DIR)).toHaveLength(1);
  });

  it("疤排在人设最前面，紧跟核心", () => {
    const text = renderPersona({
      core: "我是索拉里斯。",
      scars: ["那天我饿到说不出话"],
      state: {
        v: 1 as const,
        age: { years: 5, stage: "模仿期" as const, phase: "", since: "2026-11-06" },
        mood: { valence: 0, energy: 0.5, labels: [], since: "2026-11-06T00:00:00+08:00" },
        doing: { current: "在", since: "2026-11-06T00:00:00+08:00" },
        dispositions: {},
        needs: [],
        relations_summary: {},
        runtime: {
          last_slept: null,
          last_wake: "2026-11-06T00:00:00+08:00",
          last_tick: "2026-11-06T00:00:00+08:00",
          last_turn_id: null,
          budget: { day: "2026-11-06", tokens: 0, calls: 0 },
        },
      } as never,
      person: { name: "爸", relation: "father" },
    });

    expect(text.indexOf("我是索拉里斯")).toBeLessThan(text.indexOf("我身上留下的"));
    expect(text).toContain("饿到说不出话");
  });
});
