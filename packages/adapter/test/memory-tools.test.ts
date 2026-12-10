import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildMemoryCatalog,
  extractUserUtterance,
  findMemories,
  flashMemories,
  formatMemoryAuditNotice,
  readMemoryRef,
  runMemoryAudit,
} from "../src/memory-tools.js";

const temps: string[] = [];
afterEach(async () => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function setupHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "mem-tools-"));
  temps.push(home);
  await mkdir(join(home, "memory", "diary"), { recursive: true });
  await mkdir(join(home, "memory", "weekly"), { recursive: true });
  await mkdir(join(home, "memory", "notes"), { recursive: true });
  await mkdir(join(home, "room", "notes"), { recursive: true });

  await writeFile(
    join(home, "memory", "events.ndjson"),
    [
      JSON.stringify({ ts: "2026-11-20T02:00:00Z", type: "turn", source: "qq", data: { role: "user", text: "今天画了小橘猫" } }),
      JSON.stringify({ ts: "2026-11-20T02:01:00Z", type: "turn", source: "qq", data: { role: "assistant", text: "嗯，我给它加了胡须" } }),
      JSON.stringify({ ts: "2026-11-25T03:00:00Z", type: "turn", source: "qq", data: { role: "user", text: "明天去买橘子" } }),
    ].join("\n") + "\n",
    "utf8",
  );
  await writeFile(join(home, "memory", "diary", "2026-11-20.md"), "# 2026-11-20\n今天练了小橘猫的胡须和阴影。", "utf8");
  await writeFile(join(home, "memory", "notes", "学到的东西.md"), "# 绘图笔记\n暖色光影配合冷色阴影更有立体感。", "utf8");
  return home;
}

describe("统一两段式记忆检索（findMemories + readMemoryRef）", () => {
  it("跨聊天、日记、笔记统一命中，并支持 ref 展开上下文", async () => {
    const home = await setupHome();
    const hits = await findMemories(home, { query: "小橘猫" });
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.some((h) => h.kind === "diary")).toBe(true);
    expect(hits.some((h) => h.kind === "events")).toBe(true);

    const evHit = hits.find((h) => h.kind === "events")!;
    const detail = await readMemoryRef(home, evHit.ref);
    expect(detail.ok).toBe(true);
    expect(detail.content).toContain("今天画了小橘猫");
    expect(detail.content).toContain("我给它加了胡须");

    const diaryHit = hits.find((h) => h.kind === "diary")!;
    const diaryDetail = await readMemoryRef(home, diaryHit.ref);
    expect(diaryDetail.ok).toBe(true);
    expect(diaryDetail.content).toContain("胡须和阴影");
  });

  it("支持不带 query 按日期范围 from/to 与 kinds 翻阅", async () => {
    const home = await setupHome();
    const hits = await findMemories(home, {
      kinds: ["events", "diary"],
      from: "2026-11-20",
      to: "2026-11-20",
    });
    expect(hits.length).toBe(3);
    expect(hits.every((h) => h.date === "2026-11-20")).toBe(true);
  });

  it("零命中返回空数组（不塞无关聊天）", async () => {
    const home = await setupHome();
    const hits = await findMemories(home, { query: "完全不存在的火星飞船" });
    expect(hits).toEqual([]);
  });

  it("中文连写短语靠分词/二元组也能召回，且压缩区间缝隙不再形成记忆黑洞", async () => {
    const home = await setupHome();
    await writeFile(
      join(home, "memory", ".dsh-shadowed.json"),
      JSON.stringify([[10, 50], [100, 200]]),
      "utf8",
    );
    await writeFile(
      join(home, "memory", "events.ndjson"),
      [
        JSON.stringify({ ts: "2026-11-20T02:00:00Z", type: "turn", source: "dsh", seq: 75, data: { role: "assistant", text: "福袋 2025-07-10 生，今天正好一岁五个月" } }),
        JSON.stringify({ ts: "2026-12-10T09:00:00Z", type: "turn", source: "dsh", seq: 250, data: { role: "assistant", text: "刚刚聊的一句别的" } }),
      ].join("\n") + "\n",
      "utf8",
    );
    // seq=75 落在 [10,50] 和 [100,200] 的缝隙里，修复后应能被召回；中文连写 "福袋的生日" 也能命中
    const hits = await findMemories(home, { query: "福袋的生日" });
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits.some((h) => h.excerpt.includes("2025-07-10"))).toBe(true);
  });

  it("被动记忆闪回：提取真实说话内容、过滤系统提示与寒暄，高阈值命中旧事", async () => {
    const home = await setupHome();
    expect(extractUserUtterance("（自定义事件到点 · 托儿所早操）")).toBeNull();
    expect(extractUserUtterance("（QQ 上爸说：晚安）")).toBeNull();
    expect(extractUserUtterance("（QQ 上爸说：小橘猫的胡须画好了吗）\n（要回话请调 qq_reply）")).toEqual({
      utterance: "小橘猫的胡须画好了吗",
      isVoiceCall: false,
    });
    expect(extractUserUtterance("（实时语音通话中，爸说：上次画的小橘猫呢）")).toEqual({
      utterance: "上次画的小橘猫呢",
      isVoiceCall: true,
    });

    const flashed = await flashMemories(home, "小橘猫的胡须画好了吗", { allowSemantic: false });
    expect(flashed.length).toBeGreaterThanOrEqual(1);
    expect(flashed.length).toBeLessThanOrEqual(2);
    expect(flashed[0]!.excerpt).toContain("小橘猫");

    const quiet = await flashMemories(home, "今天天气真不错呀", { allowSemantic: false });
    expect(quiet).toEqual([]);
  });
});

describe("轻量记忆目录与睡前机械体检", () => {
  it("记忆目录优先展示她自己写的 room/notes/目录.md，并自动补出漏列的新笔记", async () => {
    const home = await setupHome();
    // 未写目录.md 前：自动列笔记名，体检提醒还没建目录
    const before = await buildMemoryCatalog(home);
    expect(before).toContain("日记（1 篇");
    expect(before).toContain("学到的东西.md");
    expect(before).not.toContain("暖色光影配合冷色阴影");
    const auditBefore = await runMemoryAudit(home, new Date("2026-11-26T22:30:00+08:00"));
    expect(auditBefore.some((f) => f.kind === "catalog-gap")).toBe(true);

    // 她自己写了目录.md 并新增一份未列进目录的笔记
    await writeFile(
      join(home, "room", "notes", "目录.md"),
      "- 学到的东西.md：暖冷光影与绘画技巧总结",
      "utf8",
    );
    await writeFile(join(home, "room", "notes", "新笔记.md"), "测试内容", "utf8");
    const after = await buildMemoryCatalog(home);
    expect(after).toContain("暖冷光影与绘画技巧总结");
    expect(after).toContain("尚未写进目录的新笔记：新笔记.md");
    const auditAfter = await runMemoryAudit(home, new Date("2026-11-26T22:30:00+08:00"));
    expect(auditAfter.some((f) => f.kind === "catalog-gap" && f.fact.includes("新笔记.md"))).toBe(true);
  });

  it("睡前机械体检能检出同名档案与超期承诺并只输出事实", async () => {
    const home = await setupHome();
    await writeFile(
      join(home, "entities.json"),
      JSON.stringify([
        { id: "entity:1", preferred: "姑姑", names: ["姑姑"] },
        { id: "entity:2", preferred: "姑姑", names: ["姑姑"] },
      ]),
      "utf8",
    );
    await writeFile(
      join(home, "commitments.json"),
      JSON.stringify([{ what: "画一幅全家福", at: "2026-11-01T00:00:00Z", done: false }]),
      "utf8",
    );
    const findings = await runMemoryAudit(home, new Date("2026-11-26T22:30:00+08:00"));
    expect(findings.some((f) => f.kind === "duplicate-entity-name")).toBe(true);
    expect(findings.some((f) => f.kind === "overdue-commitment")).toBe(true);
    const notice = formatMemoryAuditNotice("2026-11-26", findings);
    expect(notice).toContain("[睡前记忆体检 · 2026-11-26]");
    expect(notice).toContain("姑姑");
  });
});
