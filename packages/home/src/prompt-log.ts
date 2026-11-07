import { dirname } from "node:path";
import type { FileSystemPort } from "@daughter/state";

/**
 * 提示词留档。
 *
 * 每轮把她真正看到的 system 消息落一行（NDJSON，按天分文件）。
 * 出事的时候，"她当时到底看到了什么"往往就是答案——
 * 今晚光是"hunger 没换掉"这一个 bug，就是靠打出真实提示词才发现的。
 *
 * 只写不读，不参与任何逻辑。
 */

export interface PromptRecord {
  ts: string;
  thread: string;
  source: string;
  person: string;
  chars: number;
  prompt: string;
}

export async function recordPrompt(
  fs: FileSystemPort,
  homeDir: string,
  record: PromptRecord,
): Promise<void> {
  const day = record.ts.slice(0, 10);
  const path = `${homeDir}/log/prompts-${day}.ndjson`;

  await fs.mkdirp(dirname(path));
  await fs.appendFile(path, `${JSON.stringify(record)}\n`);
}
