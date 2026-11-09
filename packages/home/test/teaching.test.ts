import { describe, expect, it } from "vitest";
import { HOME_PATHS, converse, homePath, initHome, readPrinciples } from "@daughter/home";
import { FakeLlm } from "@daughter/llm";
import { MemoryFileSystem } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T23:30:00+08:00");
const TZ = "Asia/Shanghai";
const DAD = { name: "爸", relation: "father" as const };

async function born(): Promise<MemoryFileSystem> {
  const fs = new MemoryFileSystem();
  await initHome(fs, { dir: DIR, timezone: TZ, now: NOW });
  return fs;
}

describe("教学：她自己决定记什么", () => {
  it("她说记下，就真的写进 principles.md", async () => {
    const fs = await born();
    const llm = new FakeLlm(["知道了。<记下>我不在别人没点我的时候插嘴。</记下>"]);

    const result = await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: { text: "刚才那样不对", thread: "qq:1", person: DAD, source: "father" },
    });

    expect(result.lessons).toEqual(["我不在别人没点我的时候插嘴。"]);
    expect(result.reply).toBe("知道了。");
    expect(await readPrinciples(fs, DIR)).toEqual(["我不在别人没点我的时候插嘴。"]);
  });

  it("落一条 teaching 事件，能追溯是哪次学会的", async () => {
    const fs = await born();
    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["<记下>我不骗我爸。</记下>"]),
      now: NOW,
      timezone: TZ,
      input: { text: "你说谎了", thread: "qq:1", person: DAD, source: "father" },
    });

    const events = (await fs.readFile(homePath(DIR, HOME_PATHS.events)))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    const teaching = events.filter((event) => event["type"] === "teaching");
    expect(teaching).toHaveLength(1);
    expect(teaching[0]?.["data"]).toMatchObject({ text: "我不骗我爸。" });
    expect(teaching[0]?.["turn_id"]).toBeTruthy();
  });

  it("下次谈话就带上这条原则", async () => {
    const fs = await born();
    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["<记下>我不抢话。</记下>"]),
      now: NOW,
      timezone: TZ,
      input: { text: "别打断我", thread: "qq:1", person: DAD, source: "father" },
    });

    const llm = new FakeLlm(["嗯。"]);
    await converse(fs, {
      homeDir: DIR,
      llm,
      now: new Date(NOW.getTime() + 60_000),
      timezone: TZ,
      principles: await readPrinciples(fs, DIR),
      input: { text: "在吗", thread: "qq:1", person: DAD, source: "father" },
    });

    expect(llm.requests[0]?.messages[0]?.content).toContain("我不抢话。");
  });

  it("她不说记下，就一条也不加", async () => {
    const fs = await born();
    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["嗯，我知道了。"]),
      now: NOW,
      timezone: TZ,
      input: { text: "刚才那样不对", thread: "qq:1", person: DAD, source: "father" },
    });

    expect(await readPrinciples(fs, DIR)).toEqual([]);
  });

  it("陌生人那条路上，人设里没有教学提示", async () => {
    const fs = await born();
    const llm = new FakeLlm(["你找谁？"]);

    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: {
        text: "你好",
        thread: "qq:999",
        person: { name: "陌生人", relation: "stranger" },
        source: "foreign",
      },
    });

    expect(llm.requests[0]?.messages[0]?.content).not.toContain("<记下>");
  });
});

describe("她记得刚才说过什么", () => {
  it("第二句话带上了第一轮的上下文", async () => {
    const fs = await born();
    const first = new FakeLlm(["在。"]);

    await converse(fs, {
      homeDir: DIR,
      llm: first,
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:1", person: DAD, source: "father" },
    });

    const second = new FakeLlm(["嗯。"]);
    await converse(fs, {
      homeDir: DIR,
      llm: second,
      now: new Date(NOW.getTime() + 60_000),
      timezone: TZ,
      input: { text: "刚才说啥了", thread: "qq:1", person: DAD, source: "father" },
    });

    const messages = second.requests[0]?.messages ?? [];
    // 历史走人设，不走 assistant 消息（DSH provider 要 replayState）
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(messages[0]?.content).toContain("刚才说过");
    expect(messages[0]?.content).toContain("他：在吗");
    expect(messages[0]?.content).toContain("我：在。");
  });

  it("别的线程不会串进来", async () => {
    const fs = await born();
    await converse(fs, {
      homeDir: DIR,
      llm: new FakeLlm(["嗯。"]),
      now: NOW,
      timezone: TZ,
      input: { text: "私密的话", thread: "qq:1", person: DAD, source: "father" },
    });

    const llm = new FakeLlm(["谁？"]);
    await converse(fs, {
      homeDir: DIR,
      llm,
      now: new Date(NOW.getTime() + 60_000),
      timezone: TZ,
      input: {
        text: "你好",
        thread: "qq:2",
        person: { name: "陌生人", relation: "stranger" },
        source: "foreign",
      },
    });

    const text = (llm.requests[0]?.messages ?? []).map((m) => m.content).join("\n");
    expect(text).not.toContain("私密的话");
  });
});

describe("说话的样子", () => {
  it("她自己写的那份进人设（原始样本不再注入）", async () => {
    const fsx = await born();
    await fsx.writeFile(
      `${DIR}/style-learned.md`,
      "我会这么说：\n- 「在。」\n- 句子短，一次说一件事。",
    );
    await fsx.writeFile(`${DIR}/style.md`, "# 我怎么说话\n原始样本：\n- 「嗯。」\n- 「……爸？」\n");

    const llm = new FakeLlm(["在。"]);
    await converse(fsx, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:1", person: DAD, source: "father" },
    });

    const text = (llm.requests[0]?.messages ?? []).map((message) => message.content).join("\n");

    // 她自己写的那份在里面
    expect(text).toContain("句子短，一次说一件事");
    // 原始样本不再整块塞进来
    expect(text).not.toContain("原始样本");
  });

  it("没有 style-learned.md 就不带——不编一个默认人格", async () => {
    const fs = await born();
    await fs.remove(`${DIR}/style-learned.md`);

    const llm = new FakeLlm(["嗯。"]);
    await converse(fs, {
      homeDir: DIR,
      llm,
      now: NOW,
      timezone: TZ,
      input: { text: "在吗", thread: "qq:1", person: DAD, source: "father" },
    });

    const system = llm.requests[0]?.messages[0]?.content ?? "";
    expect(system).not.toContain("句子短，一次说一件事");
  });
});
