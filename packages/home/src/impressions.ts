import { MAX_IMPRESSIONS } from "@daughter/core";
import { isoZoned } from "@daughter/contracts";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 每个人一页：`relations/qq-700012.md`。
 *
 * 这一页是**她的**——只有她自己写（<印象> 标记），我们不替她总结。
 * 下次这个人说话，这一页会读给她；她不写就是空着。
 *
 * 为什么单独一页而不是塞进 people.json：
 * 印象是长出来的散文，不是字段。而且她会越长越多，需要能删行、能重读。
 */

/** 线程 key 变成文件名：`qq:123` → `qq-123`（Windows 不许冒号）。 */
export function impressionFile(thread: string): string {
  return `${thread.replace(/[:\/\\*?"<>|]/g, "-")}.md`;
}

function pathOf(homeDir: string, thread: string): string {
  // people.json 在 relations/ 下，印象页跟它放一起
  const dir = HOME_PATHS.people.slice(0, HOME_PATHS.people.lastIndexOf("/"));
  return homePath(homeDir, `${dir}/${impressionFile(thread)}`);
}

export async function readImpression(
  fs: FileSystemPort,
  homeDir: string,
  thread: string,
): Promise<string | null> {
  const path = pathOf(homeDir, thread);
  if (!(await fs.exists(path))) return null;

  try {
    const text = (await fs.readFile(path)).trim();
    return text === "" ? null : text;
  } catch {
    return null;
  }
}

/** 追加一条印象。只保留最近的 N 条——长了没人读。 */
export async function appendImpression(
  fs: FileSystemPort,
  homeDir: string,
  thread: string,
  text: string,
  now: Date = new Date(),
  timezone = "Asia/Shanghai",
): Promise<void> {
  const path = pathOf(homeDir, thread);
  const existing = (await readImpression(fs, homeDir, thread)) ?? "";

  const lines = existing
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));

  lines.push(`- ${isoZoned(now, timezone).slice(0, 10)}　${text.trim()}`);

  const kept = lines.slice(-MAX_IMPRESSIONS);
  await atomicWriteText(fs, path, `${kept.join("\n")}\n`);
}
