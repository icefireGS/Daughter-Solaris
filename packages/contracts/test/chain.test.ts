import { describe, expect, it } from "vitest";
import {
  GENESIS_HASH,
  computeRecordHash,
  formatEventId,
  parseEventId,
  sealRecord,
  verifyChain,
} from "@daughter/contracts";

function chain(count: number): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  let prev = GENESIS_HASH;
  for (let index = 0; index < count; index += 1) {
    const sealed = sealRecord({ id: `ep:20261106T193000-000${index}`, index }, prev);
    records.push(sealed);
    prev = sealed.hash;
  }
  return records;
}

describe("哈希链", () => {
  it("封口后带 prev 与 hash", () => {
    const sealed = sealRecord({ a: 1 }, GENESIS_HASH);
    expect(sealed.prev).toBe(GENESIS_HASH);
    expect(sealed.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(computeRecordHash(sealed)).toBe(sealed.hash);
  });

  it("三条干净的链没有 problem", () => {
    expect(verifyChain(chain(3))).toEqual([]);
  });

  it("改任何一个字段都会被发现", () => {
    const records = chain(3);
    const second = records[1];
    if (second === undefined) throw new Error("测试构造失败");
    second.index = 999;

    const problems = verifyChain(records);
    expect(problems).toEqual([{ index: 1, kind: "hash" }]);
  });

  it("断开链接会被单独指出来", () => {
    const records = chain(3);
    const third = records[2];
    if (third === undefined) throw new Error("测试构造失败");
    third.prev = GENESIS_HASH;

    const kinds = verifyChain(records).map((problem) => problem.kind);
    expect(kinds).toContain("link");
  });

  it("第一条 prev 不是创世哈希时报告 genesis", () => {
    const records = [sealRecord({ a: 1 }, "f".repeat(64))];
    expect(verifyChain(records)).toEqual([{ index: 0, kind: "genesis" }]);
  });

  it("缺字段直接报出来，而不是崩掉", () => {
    expect(verifyChain([{ prev: GENESIS_HASH }])).toEqual([
      { index: 0, kind: "missing-fields" },
    ]);
  });
});

describe("事件 id", () => {
  it("格式化与解析能往返", () => {
    const id = formatEventId(
      { year: 2026, month: 11, day: 6, hour: 19, minute: 30, second: 5 },
      7,
    );
    expect(id).toBe("ep:20261106T193005-0007");
    expect(parseEventId(id)).toEqual({
      year: 2026,
      month: 11,
      day: 6,
      hour: 19,
      minute: 30,
      second: 5,
      seq: 7,
    });
  });

  it("非法 id 返回 null", () => {
    expect(parseEventId("ep:2026-11-06")).toBeNull();
    expect(parseEventId("ch:20261106T193005-0007")).toBeNull();
  });

  it("越界的分量抛错", () => {
    expect(() =>
      formatEventId({ year: 2026, month: 13, day: 1, hour: 0, minute: 0, second: 0 }, 0),
    ).toThrow(RangeError);
    expect(() =>
      formatEventId({ year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 0 }, 10000),
    ).toThrow(RangeError);
  });

  it("id 按字典序即时间序（补零的意义）", () => {
    const parts = { year: 2026, month: 11, day: 6, hour: 9, minute: 0, second: 0 };
    const early = formatEventId(parts, 9);
    const late = formatEventId(parts, 10);
    expect(early < late).toBe(true);
  });
});
