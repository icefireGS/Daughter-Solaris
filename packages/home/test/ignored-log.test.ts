import { describe, expect, it } from "vitest";
import { noteIgnored, takeIgnored } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";

describe("被晾记录", () => {
  it("同一人被晾多次会累加", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp(`${DIR}/memory`);
    await noteIgnored(fs, DIR, "entity:person:1", 1_000);
    await noteIgnored(fs, DIR, "entity:person:1", 2_000);
    const record = await takeIgnored(fs, DIR, "entity:person:1", 3_000);
    expect(record?.count).toBe(2);
    expect(record?.at).toBe(2_000);
  });

  it("取出后就清掉", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp(`${DIR}/memory`);
    await noteIgnored(fs, DIR, "entity:person:1", 1_000);
    await takeIgnored(fs, DIR, "entity:person:1", 2_000);
    expect(await takeIgnored(fs, DIR, "entity:person:1", 3_000)).toBeNull();
  });

  it("超过 6 小时不再算补偿依据", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp(`${DIR}/memory`);
    await noteIgnored(fs, DIR, "entity:person:1", 1_000);
    expect(await takeIgnored(fs, DIR, "entity:person:1", 1_000 + 6 * 3_600_000 + 1)).toBeNull();
  });
});
