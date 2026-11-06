import { describe, expect, it } from "vitest";
import { HOME_PATHS, HomeInitError, homePath, initHome, inspectHome } from "@daughter/home";
import { MemoryFileSystem, EventLog } from "@daughter/state";

const DIR = "/home/daughter";
const NOW = new Date("2026-11-06T19:30:00+08:00");
const TZ = "Asia/Shanghai";

const options = { dir: DIR, timezone: TZ, now: NOW } as const;

describe("出生", () => {
  it("建出完整的家", async () => {
    const fs = new MemoryFileSystem();
    const report = await initHome(fs, options);

    expect(report.birthEventId).toBe("ep:20261106T193000-0000");
    expect(report.stateCreated).toBe(true);

    for (const relative of [
      HOME_PATHS.core,
      HOME_PATHS.state,
      HOME_PATHS.principles,
      HOME_PATHS.character,
      HOME_PATHS.config,
      HOME_PATHS.stranger,
      HOME_PATHS.changes,
      HOME_PATHS.visitors,
      HOME_PATHS.events,
    ]) {
      expect(await fs.exists(homePath(DIR, relative)), `${relative} 应当存在`).toBe(true);
    }
  });

  it("出生事件是第一条，且从创世哈希开始", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, options);

    const log = await EventLog.open(fs, homePath(DIR, HOME_PATHS.events));
    expect(log.snapshot.count).toBe(1);

    const [birth] = await log.readAll();
    expect(birth?.type).toBe("birth");
    expect(birth?.prev).toBe("0".repeat(64));
    expect(await log.verify()).toEqual([]);
  });

  it("state 是五岁，且指得回出生事件", async () => {
    const fs = new MemoryFileSystem();
    const report = await initHome(fs, options);

    const status = await inspectHome(fs, DIR);
    expect(status.state?.age.years).toBe(5);
    expect(status.state?.age.stage).toBe("模仿期");
    expect(status.state?.derived_from).toBe(report.birthEventId);
    expect(status.problems).toEqual([]);
  });

  it("核里有六条否定式，且没有形容词", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, options);

    const core = await fs.readFile(homePath(DIR, HOME_PATHS.core));
    expect(core).toContain("我不骗我爸");
    expect(core).toContain("我没做过的事，我不说做过。");
    expect(core).toContain("## 我的父亲");

    const bullets = core.split("\n").filter((line) => line.startsWith("- "));
    expect(bullets.length).toBeGreaterThanOrEqual(3);
    expect(bullets.length).toBeLessThanOrEqual(7);

    // F.1：核里一个形容词都不许有
    for (const forbidden of ["可爱", "听话", "懂事"]) {
      expect(core).not.toContain(forbidden);
    }
  });

  it("陌生人默认态写的是「保留」，不是「友好」", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, options);

    const stranger = await fs.readFile(homePath(DIR, HOME_PATHS.stranger));
    expect(stranger).toContain("不假装认识我没见过的人");
    expect(stranger).toContain("你找谁？");
  });

  it("原则账簿出生时是空的（她自己才会写）", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, options);

    const principles = await fs.readFile(homePath(DIR, HOME_PATHS.principles));
    expect(principles).toContain("还空着");
    expect(principles).not.toContain("- "); // 没有任何一条原则
  });
});

describe("幂等", () => {
  it("第二次 init 什么都不覆盖，也不写第二条 birth", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, options);
    const coreBefore = await fs.readFile(homePath(DIR, HOME_PATHS.core));

    const second = await initHome(fs, options);

    expect(second.created).toEqual([]);
    expect(second.stateCreated).toBe(false);
    expect(second.birthEventId).toBe("ep:20261106T193000-0000");
    expect(await fs.readFile(homePath(DIR, HOME_PATHS.core))).toBe(coreBefore);

    const log = await EventLog.open(fs, homePath(DIR, HOME_PATHS.events));
    expect(log.snapshot.count).toBe(1);
  });
});

describe("force", () => {
  it("只重写出生文件，不动历史与原则", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, options);

    await fs.writeFile(homePath(DIR, HOME_PATHS.core), "# 被改过的核\n");
    await fs.writeFile(homePath(DIR, HOME_PATHS.principles), "# 我自己写的\n- 我不替人做决定。\n");

    const report = await initHome(fs, { ...options, force: true });

    expect(report.rewritten).toContain(HOME_PATHS.core);
    expect(await fs.readFile(homePath(DIR, HOME_PATHS.core))).toContain("我不骗我爸");

    // 原则一个字都没动
    expect(await fs.readFile(homePath(DIR, HOME_PATHS.principles))).toContain("我不替人做决定。");
    // 历史也没有多一条
    const log = await EventLog.open(fs, homePath(DIR, HOME_PATHS.events));
    expect(log.snapshot.count).toBe(1);
  });
});

describe("拒绝在老房子上出生", () => {
  it("日志里有事件但第一条不是 birth 时报错", async () => {
    const fs = new MemoryFileSystem();
    await fs.mkdirp(homePath(DIR, "memory"));
    const log = await EventLog.open(fs, homePath(DIR, HOME_PATHS.events));
    await log.append({
      v: 1,
      id: "ep:20261106T193000-0000",
      ts: "2026-11-06T19:30:00+08:00",
      type: "note",
      source: "system",
      data: { what: "不是出生" },
    });

    await expect(initHome(fs, options)).rejects.toThrow(HomeInitError);
    await expect(initHome(fs, options)).rejects.toThrow(/第一条不是 birth/);
  });

  it("空目录名直接拒绝", async () => {
    await expect(initHome(new MemoryFileSystem(), { dir: "   " })).rejects.toThrow(/不能是空/);
  });
});

describe("状态检查", () => {
  it("没出生时说得清缺什么", async () => {
    const status = await inspectHome(new MemoryFileSystem(), DIR);
    expect(status.exists).toBe(false);
    expect(status.state).toBeNull();
    expect(status.problems.join("\n")).toContain("还没有出生");
  });
});

describe("搬家", () => {
  it("出生文件里不含任何绝对路径", async () => {
    const fs = new MemoryFileSystem();
    await initHome(fs, options);

    for (const [path, content] of fs.files) {
      // 盘符前面不能紧挨着字母，否则 https:// 会被误判成 "s:/"
      expect(content, `${path} 里不该有盘符`).not.toMatch(/(^|[^A-Za-z0-9])[A-Za-z]:[\\/]/m);
      expect(content, `${path} 里不该有旧家路径`).not.toContain(DIR);
    }
  });

  it("整个目录搬到别处，她照常认得自己", async () => {
    const fs = new MemoryFileSystem();
    const report = await initHome(fs, options);

    const moved = "/mnt/big-disk/solaris-home";
    const movedFiles = new Map<string, string>();
    for (const [path, content] of fs.files) {
      movedFiles.set(path.replace(DIR, moved), content);
    }
    fs.files.clear();
    for (const [path, content] of movedFiles) fs.files.set(path, content);

    const status = await inspectHome(fs, moved);
    expect(status.problems).toEqual([]);
    expect(status.state?.age.years).toBe(5);
    expect(status.state?.derived_from).toBe(report.birthEventId);
    expect(status.eventCount).toBe(1);

    // 链在新位置照样完整
    const log = await EventLog.open(fs, `${moved}/memory/events.ndjson`);
    expect(await log.verify()).toEqual([]);

    // 而且还能继续往下写
    await log.append({
      v: 1,
      id: "ep:20261107T090000-0000",
      ts: "2026-11-07T09:00:00+08:00",
      type: "tick",
      source: "system",
      data: { what: "搬家之后的第一跳" },
    });
    expect(await log.verify()).toEqual([]);
  });
});
