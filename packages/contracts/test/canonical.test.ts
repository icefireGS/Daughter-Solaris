import { describe, expect, it } from "vitest";
import { canonicalJson } from "@daughter/contracts";

describe("canonicalJson", () => {
  it("与键顺序无关", () => {
    const a = canonicalJson({ b: 1, a: 2 });
    const b = canonicalJson({ a: 2, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":2,"b":1}');
  });

  it("递归排序嵌套对象，但不打乱数组顺序", () => {
    const left = canonicalJson({ z: [{ y: 1, x: 2 }], a: true });
    const right = canonicalJson({ a: true, z: [{ x: 2, y: 1 }] });
    expect(left).toBe(right);
    expect(canonicalJson([3, 1, 2])).toBe("[3,1,2]");
  });

  it("丢弃 undefined 的键，与 JSON.stringify 一致", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it("保留 null / 布尔 / 字符串", () => {
    expect(canonicalJson({ n: null, t: true, s: "hi" })).toBe('{"n":null,"s":"hi","t":true}');
  });

  it("拒绝 NaN 与 Infinity，而不是悄悄变成 null", () => {
    expect(() => canonicalJson({ x: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalJson({ x: Number.POSITIVE_INFINITY })).toThrow(TypeError);
  });

  it("拒绝函数与 symbol", () => {
    expect(() => canonicalJson({ fn: () => 1 })).toThrow(TypeError);
    expect(() => canonicalJson(Symbol("x"))).toThrow(TypeError);
  });

  it("中文按原样输出（不转义）", () => {
    expect(canonicalJson({ 心情: "有点累" })).toBe('{"心情":"有点累"}');
  });
});
