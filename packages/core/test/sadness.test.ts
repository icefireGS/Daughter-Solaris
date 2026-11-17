import { describe, expect, it } from "vitest";
import { sadnessOf } from "@daughter/core";

const base = {
  valence: -0.6,
  energy: 0.3,
  anxiety: 0.1,
  irritation: 0.1,
  loneliness: 0.6,
  security: 0.3,
};

describe("伤心派生", () => {
  it("愉悦低、精力低、孤独高：明显", () => {
    expect(sadnessOf(base)).toBeGreaterThan(0.2);
  });

  it("烦躁高时压低（更像生气）", () => {
    expect(sadnessOf({ ...base, irritation: 0.9 })).toBeLessThan(sadnessOf(base));
  });

  it("焦虑高时压低（更像害怕）", () => {
    expect(sadnessOf({ ...base, anxiety: 0.9 })).toBeLessThan(sadnessOf(base));
  });

  it("开心时没有", () => {
    expect(sadnessOf({ ...base, valence: 0.6, energy: 0.8, loneliness: 0, security: 0.8 })).toBe(0);
  });

  it("有精力、不孤独时也弱", () => {
    expect(sadnessOf({ ...base, energy: 0.95, loneliness: 0, security: 0.8 })).toBeLessThan(
      sadnessOf(base),
    );
  });
});
