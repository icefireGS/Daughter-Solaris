import { describe, expect, it } from "vitest";
import { MigrationError, MigrationRegistry, type Migration } from "@daughter/contracts";

const oneToTwo: Migration = {
  from: 1,
  to: 2,
  describe: "给 state 增加 derived_from",
  migrate: (doc) => ({ ...doc, v: 2, derived_from: null }),
};

const twoToThree: Migration = {
  from: 2,
  to: 3,
  describe: "mood.labels 改成数组",
  migrate: (doc) => ({ ...doc, v: 3, mood: { labels: [] } }),
};

describe("迁移", () => {
  it("逐版本升级", () => {
    const registry = new MigrationRegistry(3, [oneToTwo, twoToThree]);
    const result = registry.upgrade({ v: 1, age: { years: 5 } });
    expect(result.v).toBe(3);
    expect(result.derived_from).toBeNull();
    expect(result.age).toEqual({ years: 5 });
  });

  it("已经是目标版本时原样返回（同一个引用）", () => {
    const registry = new MigrationRegistry(3, [oneToTwo, twoToThree]);
    const doc = { v: 3, x: 1 };
    expect(registry.upgrade(doc)).toBe(doc);
  });

  it("缺一档迁移就明确失败，而不是猜", () => {
    const registry = new MigrationRegistry(3, [oneToTwo]);
    expect(() => registry.upgrade({ v: 1 })).toThrow(MigrationError);
    expect(() => registry.upgrade({ v: 1 })).toThrow(/v2 → v3/);
  });

  it("数据比代码新时拒绝启动", () => {
    const registry = new MigrationRegistry(2, [oneToTwo]);
    expect(() => registry.upgrade({ v: 9 })).toThrow(/高于代码支持的/);
  });

  it("注册跳版迁移直接报错", () => {
    expect(
      () => new MigrationRegistry(3, [{ from: 1, to: 3, describe: "跳版", migrate: (d) => d }]),
    ).toThrow(/跳版/);
  });

  it("重复注册同一个 from 直接报错", () => {
    expect(() => new MigrationRegistry(3, [oneToTwo, oneToTwo])).toThrow(/已有迁移/);
  });

  it("迁移函数忘记改 v 会被抓住", () => {
    const registry = new MigrationRegistry(2, [
      { from: 1, to: 2, describe: "忘了改版本", migrate: (doc) => doc },
    ]);
    expect(() => registry.upgrade({ v: 1 })).toThrow(/没有把 v 改成 2/);
  });

  it("文档不是对象 / 没有 v 时给出人话", () => {
    const registry = new MigrationRegistry(1);
    expect(() => registry.upgrade([])).toThrow(/不是一个对象/);
    expect(() => registry.upgrade({})).toThrow(/缺少合法的版本号/);
  });

  it("needsUpgrade 只回答该不该升", () => {
    const registry = new MigrationRegistry(2, [oneToTwo]);
    expect(registry.needsUpgrade({ v: 1 })).toBe(true);
    expect(registry.needsUpgrade({ v: 2 })).toBe(false);
  });
});
