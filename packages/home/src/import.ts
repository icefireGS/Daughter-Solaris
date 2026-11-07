import type { LlmPort } from "@daughter/llm";
import { extractImported, importPrompt } from "@daughter/core";
import { EventLog, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";
import { appendEventSafe } from "./event-id.js";

/**
 * 迁移舱。
 *
 * 你把旧聊天记录丢进 `~/daughter/import/`，她自己读一遍、挑出记得的事，
 * 然后文件改名成 `_done`（防止重复处理）。
 *
 * **只在她被明确要求时才跑**：一次一份文件、一次模型调用。
 * 不做后台自动扫——费钱，而且你不知道她学到了什么。
 */

const DONE_SUFFIX = "_done";
const MAX_FILE_CHARS = 200_000;

export async function listImports(fs: FileSystemPort, homeDir: string): Promise<string[]> {
  const dir = homePath(homeDir, "import");
  if (!(await fs.exists(dir))) return [];

  try {
    return (await fs.list(dir))
      .map((entry) => entry.name)
      .filter((name) => !name.endsWith(DONE_SUFFIX))
      .filter((name) => /\.(txt|md|json|log)$/i.test(name))
      .sort();
  } catch {
    return [];
  }
}

export interface ImportResult {
  file: string;
  memories: string[];
  /** 她一条都没挑（模型按规矩返回空，或材料里确实没有）。 */
  empty: boolean;
}

export async function importOne(
  fs: FileSystemPort,
  options: {
    homeDir: string;
    llm: LlmPort;
    file: string;
    now?: Date;
    timezone?: string;
  },
): Promise<ImportResult> {
  const now = options.now ?? new Date();
  const timezone = options.timezone ?? "Asia/Shanghai";
  const dir = homePath(options.homeDir, "import");
  const full = `${dir}/${options.file}`;

  const raw = await fs.readFile(full);
  const text = raw.slice(0, MAX_FILE_CHARS);

  const result = await options.llm.complete({
    messages: [
      { role: "system", content: importPrompt("") },
      { role: "user", content: text },
    ],
  });

  const memories = extractImported(result.text).map((item) => item.text);
  const log = await EventLog.open(fs, homePath(options.homeDir, HOME_PATHS.events));

  for (const memory of memories) {
    await appendEventSafe(fs, log.path, { now, timezone }, (id, ts) => ({
      v: 1,
      id,
      ts,
      type: "note",
      source: "father",
      data: { kind: "import", text: memory, from: options.file },
    }));
  }

  // 处理过就改名：同一份记录不会被喂第二次
  await fs.rename(full, `${full}.${DONE_SUFFIX}`).catch(() => undefined);

  return { file: options.file, memories, empty: memories.length === 0 };
}

/** 把 import/ 里还没处理的都过一遍。 */
export async function importAll(
  fs: FileSystemPort,
  options: { homeDir: string; llm: LlmPort; now?: Date; timezone?: string },
): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  for (const file of await listImports(fs, options.homeDir)) {
    results.push(await importOne(fs, { ...options, file }));
  }
  return results;
}
