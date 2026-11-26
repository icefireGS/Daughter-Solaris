#!/usr/bin/env node
/**
 * Solaris 记忆与运行健康只读诊断脚本。
 *
 * 用法：
 *   node scripts/memory-diag.mjs                 # 打印当前诊断快照（Markdown）
 *   node scripts/memory-diag.mjs --append        # 追加到 docs/reports/memory-diagnostics-log.md
 *   node scripts/memory-diag.mjs --home <dir>    # 指定家目录（默认 C:\Users\USER\daughter）
 */

import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const homeIdx = args.indexOf("--home");
const homeDir = homeIdx >= 0 && args[homeIdx + 1] ? resolve(args[homeIdx + 1]) : join(homedir(), "daughter");
const shouldAppend = args.includes("--append");
const logDocPath = resolve("docs/reports/memory-diagnostics-log.md");

function fileSizeMB(path) {
  try {
    return (statSync(path).size / (1024 * 1024)).toFixed(2);
  } catch {
    return null;
  }
}

function lineCount(path) {
  try {
    const raw = readFileSync(path, "utf8");
    return raw === "" ? 0 : raw.split("\n").filter((l) => l.trim() !== "").length;
  } catch {
    return 0;
  }
}

function listFiles(dir, ext) {
  try {
    return readdirSync(dir).filter((f) => !ext || ext.some((e) => f.endsWith(e)));
  } catch {
    return [];
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

function shanghaiNow(date = new Date()) {
  const sh = new Date(date.getTime() + 8 * 3_600_000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${sh.getUTCFullYear()}-${pad(sh.getUTCMonth() + 1)}-${pad(sh.getUTCDate())} ${pad(sh.getUTCHours())}:${pad(sh.getUTCMinutes())}`;
}

const now = new Date();
const today = shanghaiNow(now).slice(0, 10);

// 1. 记忆文件体量
const eventsPath = join(homeDir, "memory", "events.ndjson");
const embOldPath = join(homeDir, "memory", "embeddings.ndjson");
const embCachePath = join(homeDir, "memory", "embedding-cache.json");
const diaries = listFiles(join(homeDir, "memory", "diary"), [".md"]).sort();
const weeklies = listFiles(join(homeDir, "memory", "weekly"), [".md"]).sort();
const memNotes = listFiles(join(homeDir, "memory", "notes"), [".md", ".txt"]);
const roomNotes = listFiles(join(homeDir, "room", "notes"), [".md", ".txt"]);
const ownCatalogPath = existsSync(join(homeDir, "room", "notes", "目录.md"))
  ? join(homeDir, "room", "notes", "目录.md")
  : existsSync(join(homeDir, "memory", "notes", "目录.md"))
    ? join(homeDir, "memory", "notes", "目录.md")
    : null;
const ownCatalogChars = ownCatalogPath ? readFileSync(ownCatalogPath, "utf8").trim().length : 0;

// 2. 备份体积
let lastBackup = "无记录";
try {
  const lines = readFileSync(join(homeDir, "log", "backup.ndjson"), "utf8").trim().split("\n");
  const last = JSON.parse(lines[lines.length - 1]);
  lastBackup = `${last.ts} | ${(Number(last.size ?? 0) / (1024 * 1024)).toFixed(2)} MB | ok=${last.ok}`;
} catch {
  // ignore
}

// 3. 工具调用与事件统计（全量 + 今日）
const toolCountsAll = new Map();
const toolCountsToday = new Map();
const eventCountsToday = new Map();
try {
  const raw = readFileSync(join(homeDir, "log", "host.ndjson"), "utf8");
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = typeof j.ts === "string" ? j.ts : "";
    const isToday = ts && shanghaiNow(new Date(ts)).startsWith(today);
    if (j.event === "tool-call" && typeof j.name === "string") {
      toolCountsAll.set(j.name, (toolCountsAll.get(j.name) ?? 0) + 1);
      if (isToday) toolCountsToday.set(j.name, (toolCountsToday.get(j.name) ?? 0) + 1);
    }
    if (
      isToday &&
      ["memory-audit", "graph-synced", "graph-extracted", "activity-appraisal-mismatch", "art-class-started"].includes(
        j.event,
      )
    ) {
      eventCountsToday.set(j.event, (eventCountsToday.get(j.event) ?? 0) + 1);
    }
  }
} catch {
  // ignore
}

// 4. 做梦状态
const dreamFiles = listFiles(join(homeDir, "memory", "dreams"), [".md"]).sort();
let latestDreamInfo = "无";
if (dreamFiles.length > 0) {
  const latest = dreamFiles[dreamFiles.length - 1];
  const body = readFileSync(join(homeDir, "memory", "dreams", latest), "utf8").replace(/^#[^\n]*\n?/, "").trim();
  latestDreamInfo = `${latest}（${body.length} 字：${body.slice(0, 24).replace(/\s+/g, " ")}${body.length > 24 ? "…" : ""}）`;
}

// 5. 花费与单位 token 成本（间接反映 Prompt Cache 命中率）
const allowanceTurns = readJson(join(homeDir, "memory", "allowance-turns.json"));
let costSummary = "无数据";
if (allowanceTurns && Array.isArray(allowanceTurns.turns) && allowanceTurns.turns.length > 0) {
  const turns = allowanceTurns.turns;
  const totalTokens = turns.reduce((s, t) => s + Number(t.tokens ?? 0), 0);
  const totalCost = turns.reduce((s, t) => s + Number(t.cost ?? 0), 0);
  const perMillion = totalTokens > 0 ? (totalCost / (totalTokens / 1_000_000)).toFixed(4) : "0";
  const last10 = turns.slice(-10);
  const l10Tokens = last10.reduce((s, t) => s + Number(t.tokens ?? 0), 0);
  const l10Cost = last10.reduce((s, t) => s + Number(t.cost ?? 0), 0);
  const l10PerM = l10Tokens > 0 ? (l10Cost / (l10Tokens / 1_000_000)).toFixed(4) : "0";
  costSummary = `${allowanceTurns.day} 共 ${turns.length} 轮，总计 ${(totalTokens / 1_000_000).toFixed(2)}M tokens / ¥${totalCost.toFixed(2)}（均价 ¥${perMillion}/M；近 10 轮 ¥${l10PerM}/M）`;
}

// 6. 绘画私教课
const art = readJson(join(homeDir, "memory", "art-class.json"));
const artSummary = art
  ? `已完结 ${Array.isArray(art.history) ? art.history.length : 0} 节，进行中 ${art.active ? art.active.lessonId : "无"}`
  : "尚未开课";

const trackedTools = ["recall", "read_memory", "read_diary", "remember", "art_class"];
const toolRow = trackedTools
  .map((t) => `\`${t}\`: 今日 ${toolCountsToday.get(t) ?? 0} / 累计 ${toolCountsAll.get(t) ?? 0}`)
  .join("；");

const report = [
  `## 快照 ${shanghaiNow(now)}`,
  "",
  "| 维度 | 实测值 |",
  "|---|---|",
  `| 账本 \`events.ndjson\` | ${lineCount(eventsPath)} 行 / ${fileSizeMB(eventsPath) ?? "0"} MB |`,
  `| 向量缓存 | \`embedding-cache.json\` ${fileSizeMB(embCachePath) ?? "无"} MB；旧 \`embeddings.ndjson\` ${fileSizeMB(embOldPath) ?? "已清理"} |`,
  `| 日记 / 周记 / 笔记 | 日记 ${diaries.length} 篇 / 周记 ${weeklies.length} 篇 / 笔记 ${new Set([...memNotes, ...roomNotes]).size} 份 |`,
  `| 自维护 \`目录.md\` | ${ownCatalogPath ? `已建（${ownCatalogChars} 字）` : "未建"} |`,
  `| 最新梦境 | ${latestDreamInfo} |`,
  `| 记忆工具调用 | ${toolRow} |`,
  `| 今日关键事件 | audit=${eventCountsToday.get("memory-audit") ?? 0}，graph-synced=${eventCountsToday.get("graph-synced") ?? 0}，mismatch=${eventCountsToday.get("activity-appraisal-mismatch") ?? 0} |`,
  `| 花费与缓存效率 | ${costSummary} |`,
  `| 绘画私教课 | ${artSummary} |`,
  `| 最近远程备份 | ${lastBackup} |`,
  "",
].join("\n");

console.log(report);
if (shouldAppend) {
  appendFileSync(logDocPath, "\n" + report, "utf8");
  console.error(`Appended to ${logDocPath}`);
}
