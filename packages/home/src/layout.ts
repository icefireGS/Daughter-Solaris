/**
 * 目录即身体（设计文档 §4.4）。
 *
 * 这个文件是唯一的"她住在哪"的真相来源。**不要**在别处拼路径字符串。
 */

export const HOME_DIRECTORIES = [
  "room", // 她的桌面，乱放东西
  "diary",
  "import", // 旧聊天记录放这儿，她自己读 // 日记：存在，但不在 UI 展示
  "unsent", // 写了但没发出去的话
  "unsent/archive",
  "projects", // 她自己的项目，跟你的活无关
  "made", // 她做出来给你看的东西
  "observations", // 她观察到的「爸怎么办事」
  "stickers", // 她的表情库：文件名就是名字
  "relations", // 每人一份，第一人称文本
  "disclosures", // 对每个人说过什么（隐私账本）
  "memory", // 事件日志与派生视图
  "memory/views",
  "memory/traces", // 每回合的装配快照：回答「她为什么这么说」
  "memory/embeddings", // 向量缓存（可删，删了重嵌）
  "log", // 她的生活日志
] as const;

export type HomeDirectory = (typeof HOME_DIRECTORIES)[number];

/** 她家内部的相对路径。全部通过这个表取，避免手写拼接。 */
export const HOME_PATHS = {
  core: "core.md",
  state: "state.json",
  principles: "memory/principles.md",
  habits: "memory/habits.md",
  character: "character.md",
  config: "solaris.toml",
  backupSettings: "backup.json",
  bindings: "bindings.json",
  people: "relations/people.json",
  scars: "memory/scars.json",
  gaps: "memory/gaps.json",
  dreams: "memory/dreams",
  style: "style.md",
  diary: "memory/diary",
  important: "memory/important.md",
  stopped: "stopped.json",
  backupLedger: "log/backup.ndjson",
  toolDenials: "log/tool-denials.ndjson",
  auditCursor: "log/audit.json",
  stranger: "relations/_stranger.md",
  events: "memory/events.ndjson",
  changes: "changes.log",
  visitors: "visitors.log",
  lock: ".lock",
} as const;

export type HomeFilePath = (typeof HOME_PATHS)[keyof typeof HOME_PATHS];

/** 出生时必须存在、但她会读写的空文件。 */
export const HOME_EMPTY_FILES = ["changes.log", "visitors.log"] as const;

/** 把家目录下的相对路径转成绝对路径。 */
export function homePath(homeDir: string, relative: string): string {
  const base = homeDir.replace(/[\\/]+$/, "");
  return `${base}/${relative}`;
}
