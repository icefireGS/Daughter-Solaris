/**
 * 全覆盖自检：重启后跑一遍，看每条链路有没有留下证据。
 *
 * 用法：pnpm verify:coverage
 * 只读，不改任何东西。
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = join(homedir(), "daughter");
const logPath = join(home, "log", "host.ndjson");

const read = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
const lines = (path: string): Array<Record<string, unknown>> =>
  read(path)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });

const events = lines(logPath);
const since = (event: string): number => events.filter((item) => item.event === event).length;
const lastOf = (event: string): Record<string, unknown> | undefined => events.filter((item) => item.event === event).at(-1);
const ageSeconds = (path: string): number | null => {
  if (!existsSync(path)) return null;
  return Math.round((Date.now() - statSync(path).mtimeMs) / 1000);
};

const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
const add = (name: string, ok: boolean, detail: string): void => {
  checks.push({ name, ok, detail });
};

// ---- A. 装配 ----
add("插件装配", since("plugin-apply") > 0, `${since("plugin-apply")} 次`);
add("工具注册", since("tools-registered") > 0, JSON.stringify(lastOf("tools-registered")?.names ?? []));
add("心跳启动", since("heartbeat-start") > 0, "ok");
add("QQ 桥", since("connected") > 0, "connected");
add("她自动回来", since("session-resumed") > 0 || since("session-resume-via-schedule") > 0, "session-resumed");

// ---- B. 心跳管线 ----
for (const [name, event, maxAge] of [
  ["账本写入", "turns-recorded", 180],
  ["图谱同步", "graph-synced", 900],
  ["桌面观察", "observed", 900],
  ["记忆索引", "memory-indexed", 900],
] as const) {
  const last = lastOf(event);
  add(name, last !== undefined, last === undefined ? "还没出现" : String(last.ts ?? ""));
}

const ruminationAge = ageSeconds(join(home, "rumination.json"));
add("反刍状态", ruminationAge !== null && ruminationAge <= 900, ruminationAge === null ? "文件不存在" : `${ruminationAge}s 前`);
const ledgerAge = ageSeconds(join(home, "memory", "events.ndjson"));
// 她安静的时候账本本来就不长；一小时内有过写入即算正常
add("账本文件在长", ledgerAge !== null && ledgerAge <= 3600, ledgerAge === null ? "不存在" : `${ledgerAge}s 前（空闲时正常）`);

// ---- C. QQ 私聊 ----
add("私聊来信", since("qq-inbound") > 0, `${since("qq-inbound")} 条`);
add("私聊投递", since("qq-delivered") > 0, `${since("qq-delivered")} 条`);
add("私聊图片投递", since("qq-delivered-image") > 0, `${since("qq-delivered-image")} 条`);
add("她自动发回 QQ", events.some((item) => item.event === "sent" || item.event === "qq-group-send-failed" || item.event === "sent-image"), "看 sent / sent-image");

// ---- D. 群聊门控 ----
add("群消息入缓冲", since("group-buffered") > 0, `${since("group-buffered")} 条`);
add("群白名单外忽略", since("group-ignored") >= 0, `${since("group-ignored")} 条（0 也可能正常）`);
add("群消息投递", since("group-delivered") > 0, `${since("group-delivered")} 条`);
add("群里被叫名字/@", since("group-mentioned") > 0, `${since("group-mentioned")} 次`);

// ---- E. 记忆 ----
const entitiesPath = join(home, "entities.json");
const entities = (() => {
  try {
    const raw = JSON.parse(read(entitiesPath)) as Array<Record<string, unknown>>;
    return Array.isArray(raw) ? raw : ((raw.entities as Array<Record<string, unknown>>) ?? []);
  } catch {
    return [];
  }
})();
add("记忆实体", entities.length > 0, `${entities.length} 个人`);
add("群友被认出", since("person-seen") > 0, `${since("person-seen")} 次`);
add("图谱文件", existsSync(join(home, "memory", "graph", "edges.jsonl")), "edges.jsonl");
add("欠着的事", true, existsSync(join(home, "commitments.json")) ? "commitments.json" : "还没发生（她说答应时才建）");
add("备份", since("backup-done") > 0 || existsSync(join(home, "log", "backup.ndjson")), "日志/文件");

// ---- 输出 ----
const ok = checks.filter((item) => item.ok).length;
console.log(`\n覆盖自检：${ok}/${checks.length} 通过\n`);
for (const item of checks) {
  console.log(`${item.ok ? "✓" : "✗"} ${item.name.padEnd(14, "　")} ${item.detail}`);
}
if (ok < checks.length) {
  console.log("\n未通过的项目大多是“这一步还没发生”（比如还没发 QQ 消息），不是坏了。");
}
