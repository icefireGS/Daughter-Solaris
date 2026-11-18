import { describe, expect, it } from "vitest";
import { ageAt, initHome, syncAge } from "@daughter/home";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const TZ = "Asia/Shanghai";
const BORN = new Date("2026-11-06T08:00:00+08:00");

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: BORN });
  return fs;
}

describe("年龄按生日长", () => {
  it("按 2 月 8 日算该几岁", () => {
    expect(ageAt(2021, "02-08", new Date("2026-11-18T12:00:00+08:00"), TZ)).toBe(5);
    expect(ageAt(2021, "02-08", new Date("2027-02-07T23:00:00+08:00"), TZ)).toBe(5);
    expect(ageAt(2021, "02-08", new Date("2027-02-08T00:01:00+08:00"), TZ)).toBe(6);
  });

  it("第一次同步补上生日字段，不改年龄", async () => {
    const fs = await born();
    const result = await syncAge(fs, DIR, new Date("2026-11-18T12:00:00+08:00"), TZ);
    expect(result.initialized).toBe(true);
    expect(result.birthday).toBe(false);
    expect(result.to).toBe(5);
    const state = JSON.parse(await fs.readFile(`${DIR}/state.json`));
    expect(state.age.birthday).toBe("02-08");
    expect(state.age.birthYear).toBe(2021);
    expect(state.age.years).toBe(5);
  });

  it("到 2 月 8 日长一岁，并写 birthday 事件", async () => {
    const fs = await born();
    await syncAge(fs, DIR, new Date("2026-11-18T12:00:00+08:00"), TZ);
    const result = await syncAge(fs, DIR, new Date("2027-02-08T00:05:00+08:00"), TZ);
    expect(result.birthday).toBe(true);
    expect(result.from).toBe(5);
    expect(result.to).toBe(6);
    const state = JSON.parse(await fs.readFile(`${DIR}/state.json`));
    expect(state.age.years).toBe(6);
    const events = (await fs.readFile(`${DIR}/memory/events.ndjson`))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const birthday = events.find((event) => event.data?.kind === "birthday");
    expect(birthday).toBeDefined();
    expect(birthday.data.age_years).toBe(6);
  });

  it("生日前一天不会长", async () => {
    const fs = await born();
    await syncAge(fs, DIR, new Date("2026-11-18T12:00:00+08:00"), TZ);
    const result = await syncAge(fs, DIR, new Date("2027-02-06T23:00:00+08:00"), TZ);
    expect(result.birthday).toBe(false);
    expect(result.to).toBe(5);
  });
});
