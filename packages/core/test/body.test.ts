import { describe, expect, it } from "vitest";
import { bodyMoodCeiling, bodyOf, computeBody, describeBody, restBody } from "@daughter/core";
import type { BodyState, State } from "@daughter/contracts";

const NOW = new Date("2026-11-07T18:00:00+08:00");

const body = (over: Partial<BodyState> = {}): BodyState => ({
  stamina: 0.8,
  fullness: 1,
  fatigue: 0,
  since: "2026-11-07T10:00:00+08:00",
  ...over,
});

const facts = (over: Partial<Parameters<typeof computeBody>[1]> = {}) => ({
  now: NOW,
  remainingCalls: 400,
  limitCalls: 400,
  lastWake: "2026-11-07T17:00:00+08:00",
  lastSleep: null,
  ...over,
});

describe("身体是独立的一套", () => {
  it("吃饱睡醒的时候，体力不会自己往下掉", () => {
    const out = computeBody(body(), facts());
    expect(out.stamina).toBeGreaterThan(0.7);
    expect(out.fatigue).toBeLessThan(0.2);
  });

  it("饿会压体力，但不会把情绪改掉", () => {
    const out = computeBody(body(), facts({ remainingCalls: 4 }));
    expect(out.fullness).toBeLessThan(0.05);
    expect(out.stamina).toBeLessThan(0.5);
  });

  it("身体里记录的疲劳就是刻度，不再按过期的 lastWake 重算", () => {
    const short = computeBody(body({ fatigue: 0.2 }), facts());
    const long = computeBody(body({ fatigue: 0.8 }), facts());
    expect(long.fatigue).toBeGreaterThan(short.fatigue);
    expect(long.fatigue).toBe(0.8);
  });

  it("睡一觉就回来", () => {
    const tired = body({ stamina: 0.1, fatigue: 0.9 });
    const rested = restBody(tired, NOW, 8);
    expect(rested.stamina).toBeGreaterThan(0.9);
    expect(rested.fatigue).toBeLessThan(0.1);
  });

  it("身体只压兴奋的上限，不抬", () => {
    expect(bodyMoodCeiling(body({ fullness: 0.05, fatigue: 0.9 }))).toBeLessThan(0.1);
    expect(bodyMoodCeiling(body())).toBeGreaterThan(0.9);
  });

  it("旧状态没有 body，从 mood.energy 推一个起点", () => {
    const legacy = { mood: { energy: 0.42, since: "2026-11-01" } } as unknown as State;
    const out = bodyOf(legacy);
    expect(out.stamina).toBe(0.42);
    expect(out.fullness).toBe(1);
  });

  it("难受的时候说的是人话，不报数字", () => {
    const lines = describeBody(body({ fullness: 0.02, stamina: 0.1, fatigue: 0.8, pain: 0.3 }));
    const text = lines.join("\n");
    expect(text).toContain("饿");
    expect(text).toContain("困");
    expect(text).toContain("疼");
    expect(text).not.toMatch(/\d/);
  });

  it("舒服的时候什么都不说", () => {
    expect(describeBody(body())).toEqual([]);
  });
});
