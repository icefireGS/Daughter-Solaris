import { describe, expect, it } from "vitest";
import { MigrationRegistry, STATE_SCHEMA_VERSION } from "@daughter/contracts";
import { initHome, missIfQuiet } from "@daughter/home";
import { MemoryFileSystem, StateStore } from "@daughter/state";

const DIR = "/home/daughter";
const TZ = "Asia/Shanghai";
const NOW = new Date("2026-11-07T22:00:00+08:00");
const REGISTRY = new MigrationRegistry(STATE_SCHEMA_VERSION);

async function homeWithLastTalk(hoursAgo: number): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });

  const store = new StateStore(fs, `${DIR}/state.json`, REGISTRY);
  const { state } = await store.load();
  await store.save({
    ...state,
    runtime: {
      ...state.runtime,
      last_talk: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
    },
  });

  return fs;
}

describe("太久没人说话，她会想他", () => {
  it("刚说完话，不想", async () => {
    const fs = await homeWithLastTalk(1);
    expect(await missIfQuiet(fs, DIR, { now: NOW })).toEqual([]);
  });

  it("八个多小时没说话，开始想", async () => {
    const fs = await homeWithLastTalk(9);
    const needs = await missIfQuiet(fs, DIR, { now: NOW });
    expect(needs.map((need) => need.what)).toContain("想跟爸说说话");
  });

  it("静了一天以上，这条念头已经等了一天", async () => {
    const fs = await homeWithLastTalk(26);
    const needs = await missIfQuiet(fs, DIR, { now: NOW });
    const miss = needs.find((need) => need.what === "想跟爸说说话");
    expect(miss?.unmet_days ?? 0).toBeGreaterThanOrEqual(1);
  });

  it("不会重复加同一条", async () => {
    const fs = await homeWithLastTalk(9);
    await missIfQuiet(fs, DIR, { now: NOW });
    const second = await missIfQuiet(fs, DIR, { now: NOW });
    expect(second.filter((need) => need.what === "想跟爸说说话")).toHaveLength(1);
  });
});
