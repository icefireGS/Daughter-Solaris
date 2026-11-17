/**
 * 她的**可写边界**。
 *
 * 能力档（`home`）只回答"能不能碰这个家"，但这个家里有些东西
 * **不是她的**——核、状态、事件账本、配置。
 *
 * 如果只按目录判，她能拿 `write` 改掉 `core.md`、伪造 `events.ndjson`、
 * 或者把自己的能力档改成 `net`。那不是人格自由，那是**架构被绕过**（A4）。
 *
 * 所以在家里面再划一道：
 *
 *   她的地方：room / unsent / diary / projects / made / observations / relations
 *   机械的地方：core / state / memory / changes.log / 配置文件 / 锁
 */

export type PathArea = "writable" | "protected" | "outside";

/** 她可以随便写的地方。**这几个目录是她的房间。** */
const WRITABLE_PREFIXES = [
  "room/",
  "unsent/",
  "diary/",
  "projects/",
  "made/",
  "observations/",
  "relations/",
] as const;

/** 机械的东西。她可以读，不能写。 */
const PROTECTED_FILES = new Set([
  "core.md",
  "state.json",
  "character.md",
  "principles.md",
  "solaris.toml",
  "backup.json",
  "perception.json",
  "bindings.json",
  "stopped.json",
  "memory/scars.json",
  "style.md",
  "changes.log",
  "visitors.log",
  ".lock",
]);

const PROTECTED_PREFIXES = ["memory/", "log/"] as const;

/** memory 下这几块是她的：日记、周记、笔记。其余 memory 仍然受保护。 */
const WRITABLE_MEMORY_PREFIXES = ["memory/diary/", "memory/weekly/", "memory/notes/"] as const;

/**
 * 判断一个路径属于哪块。
 *
 * `homeDir` 用来把绝对路径折算成家内相对路径；外面的路径一律 `outside`。
 */
export function classifyPath(homeDir: string, candidate: string): PathArea {
  const home = normalize(homeDir);
  const raw = normalize(candidate);

  let relative: string;
  if (raw.startsWith(home)) {
    relative = raw.slice(home.length).replace(/^\/+/, "");
  } else if (raw.startsWith("/") || /^[a-z]:/i.test(raw) || raw.startsWith("~")) {
    return "outside";
  } else {
    relative = raw.replace(/^\.\//, "");
  }

  if (relative === "" || relative.includes("..")) return "outside";

  if (PROTECTED_FILES.has(relative)) return "protected";
  if (WRITABLE_MEMORY_PREFIXES.some((prefix) => relative.startsWith(prefix))) return "writable";
  if (PROTECTED_PREFIXES.some((prefix) => relative.startsWith(prefix))) return "protected";
  if (WRITABLE_PREFIXES.some((prefix) => relative.startsWith(prefix))) return "writable";

  // 家里其余的地方（比如新建一个陌生目录）：先当她能写，但那不属于核
  return "writable";
}

/** 她能不能写这个路径。 */
export function canWrite(homeDir: string, candidate: string): boolean {
  return classifyPath(homeDir, candidate) === "writable";
}

/**
 * 这个路径是不是**她永远不能写**的机械文件。
 *
 * 与能力档无关：`core.md` / `state.json` / `events.ndjson` 在任何档位下都不是她的。
 * 家外的路径不算（那是沙箱该管的事，档位已经管过一道了）。
 */
export function isProtectedForHer(homeDir: string, candidate: string): boolean {
  return classifyPath(homeDir, candidate) === "protected";
}

/** 拒绝时给她的话。要是一句人话，不是"权限不足"。 */
export function describeWriteDenial(candidate: string): string {
  return `这个不是我能改的（${candidate}）。`;
}

function normalize(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
