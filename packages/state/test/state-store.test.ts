import { describe, expect, it } from "vitest";
import { MigrationRegistry, type Migration, type State } from "@daughter/contracts";
import { MemoryFileSystem, StateStore, StateStoreError } from "@daughter/state";

const PATH = "/home/state.json";

function baseline(): State {
  return {
    v: 1,
    age: { years: 5, stage: "模仿期", phase: "恐龙期", since: "2026-11-06" },
    mood: {
      valence: 0.5,
      energy: 0.4,
      labels: ["有点累"],
      since: "2026-11-06T09:12:00+08:00",
    },
    doing: { current: "在弄那张图", since: "2026-11-06T14:00:00+08:00" },
    dispositions: {
      caution: { v: 0.7, as_of: "2026-11-06", evidence: ["ep:20261106T193000-0001"] },
    },
    needs: [{ what: "想让你看看那个东西", since: "2026-11-05", unmet_days: 1 }],
    relations_summary: { father: { warmth: 0.9, last: "2026-11-06" } },
    runtime: {
      last_slept: null,
      last_wake: "2026-11-06T19:30:00+08:00",
      last_tick: "2026-11-06T19:30:00+08:00",
      last_turn_id: null,
      budget: { day: "2026-11-06", tokens: 0, calls: 0 },
    },
    derived_from: "ep:20261106T193000-0001",
  };
}

const v1 = new MigrationRegistry(1);

describe("有界状态", () => {
  it("存了能读回来", async () => {
    const fs = new MemoryFileSystem();
    const store = new StateStore(fs, PATH, v1);
    const state = baseline();

    expect(await store.exists()).toBe(false);
    await store.save(state);
    expect(await store.exists()).toBe(true);

    const { state: loaded, migrated } = await store.load();
    expect(migrated).toBe(false);
    expect(loaded).toEqual(state);
  });

  it("文件不存在时说的是人话", async () => {
    const store = new StateStore(new MemoryFileSystem(), PATH, v1);
    await expect(store.load()).rejects.toThrow(StateStoreError);
    await expect(store.load()).rejects.toThrow(/还没有出生/);
  });

  it("JSON 坏了不许猜", async () => {
    const fs = MemoryFileSystem.withFiles({ [PATH]: "{ 这不是 json" });
    const store = new StateStore(fs, PATH, v1);
    await expect(store.load()).rejects.toThrow(/不是合法 JSON/);
  });

  it("没有 evidence 的 disposition 拒绝落盘（不可归因 = 损坏）", async () => {
    const fs = new MemoryFileSystem();
    const store = new StateStore(fs, PATH, v1);
    const state = baseline();
    state.dispositions.caution = { v: 0.2, as_of: "2026-11-06", evidence: [] };

    await expect(store.save(state)).rejects.toThrow(/不可归因/);
    expect(fs.files.has(PATH)).toBe(false);
  });

  it("超量的 needs 拒绝落盘", async () => {
    const fs = new MemoryFileSystem();
    const store = new StateStore(fs, PATH, v1);
    const state = baseline();
    state.needs = Array.from({ length: 6 }, (_, index) => ({
      what: `想要 ${index}`,
      since: "2026-11-06",
      unmet_days: 0,
    }));

    await expect(store.save(state)).rejects.toThrow(/上限 5/);
  });

  it("旧版本会被迁移，并告诉调用方发生过迁移", async () => {
    const addDerivedFrom: Migration = {
      from: 1,
      to: 2,
      describe: "给 state 增加 derived_from",
      migrate: (doc) => ({ ...doc, v: 2, derived_from: "ep:20261106T193000-0001" }),
    };
    const registry = new MigrationRegistry(2, [addDerivedFrom]);

    const fs = MemoryFileSystem.withFiles({ [PATH]: JSON.stringify(baseline()) });
    const store = new StateStore(fs, PATH, registry);

    const result = await store.load();
    expect(result.migrated).toBe(true);
    expect(result.fromVersion).toBe(1);
    expect(result.state.v).toBe(2);
  });

  it("写的时候是格式化过的 JSON（她房间里要能读）", async () => {
    const fs = new MemoryFileSystem();
    const store = new StateStore(fs, PATH, v1);
    await store.save(baseline());

    const content = fs.files.get(PATH) ?? "";
    expect(content.endsWith("\n")).toBe(true);
    expect(content).toContain('\n  "age": {');
  });
});
