import { describe, expect, it } from "vitest";
import { HOME_PATHS, converse, homePath, initHome, pendingDiaryDay, readDiaries, writeDiary } from "@daughter/home";
import { FakeLlm } from "@daughter/llm";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const DAY = "2026-11-06";
const NOW = new Date(`${DAY}T23:30:00+08:00`);
const BORN = new Date(`${DAY}T08:00:00+08:00`);
const TZ = "Asia/Shanghai";

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: BORN });
  return fs;
}

/** 造一天的真实对话。 */
async function aBusyDay(fs: MemoryFileSystem): Promise<void> {
  for (const [index, text] of ["在吗", "你冷不冷", "刚才那个是什么"].entries()) {
    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["在。"]),
      now: new Date(`${DAY}T20:0${index}:00+08:00`),
      timezone: TZ,
      input: { text, thread: "qq:1", person: { name: "爸", relation: "father" }, source: "father" },
    });
  }
}

describe("她写日记", () => {
  it("有素材就写，落进 diary/那天.md", async () => {
    const fs = await born();
    await aBusyDay(fs);

    const result = await writeDiary(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["今天他问我冷不冷。"]),
      day: DAY,
      now: NOW,
      timezone: TZ,
    });

    expect(result.written).toBe(true);
    expect(await fs.exists(homePath(DIR, `${HOME_PATHS.diary}/${DAY}.md`))).toBe(true);

    const body = await fs.readFile(homePath(DIR, `${HOME_PATHS.diary}/${DAY}.md`));
    expect(body).toContain("今天他问我冷不冷。");
  });

  it("素材里只放当天的事", async () => {
    const fs = await born();
    await aBusyDay(fs);

    const llm = new FakeLlm(["嗯。"]);
    await writeDiary(fs, { homeDir: DIR, llm, day: DAY, now: NOW, timezone: TZ });

    const prompt = llm.requests[0]?.messages[1]?.content ?? "";
    expect(prompt).toContain("在吗");
    expect(prompt).not.toContain("出生");
  });

  it("这一天平淡就不写", async () => {
    const fs = await born();
    const result = await writeDiary(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["不该被调用"]),
      day: "2026-01-01",
      now: NOW,
      timezone: TZ,
    });
    expect(result.written).toBe(false);
  });

  it("她说「无」就不写", async () => {
    const fs = await born();
    await aBusyDay(fs);

    const result = await writeDiary(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["无"]),
      day: DAY,
      now: NOW,
      timezone: TZ,
    });

    expect(result.written).toBe(false);
    expect(await fs.exists(homePath(DIR, `${HOME_PATHS.diary}/${DAY}.md`))).toBe(false);
  });

  it("同一天不会写两遍", async () => {
    const fs = await born();
    await aBusyDay(fs);
    await writeDiary(fs, { homeDir: DIR, llm: new FakeLlm(["今天他问我冷不冷。"]), day: DAY, now: NOW, timezone: TZ });

    const second = await writeDiary(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["又一次"]),
      day: DAY,
      now: NOW,
      timezone: TZ,
    });
    expect(second.written).toBe(false);
  });

  it("日记能读回来，给检索用", async () => {
    const fs = await born();
    await aBusyDay(fs);
    await writeDiary(fs, { homeDir: DIR, llm: new FakeLlm(["今天他问我冷不冷。"]), day: DAY, now: NOW, timezone: TZ });

    const entries = await readDiaries(fs, DIR);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.day).toBe(DAY);
    expect(entries[0]?.text).toContain("冷不冷");
  });

  it("能找到哪天还没写", async () => {
    const fs = await born();
    await aBusyDay(fs);
    expect(await pendingDiaryDay(fs, DIR, NOW, TZ)).toBe(DAY);

    await writeDiary(fs, { homeDir: DIR, llm: new FakeLlm(["今天他问我冷不冷。"]), day: DAY, now: NOW, timezone: TZ });
    expect(await pendingDiaryDay(fs, DIR, NOW, TZ)).toBeNull();
  });
});
