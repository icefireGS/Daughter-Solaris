import { isoZoned } from "@daughter/contracts";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * 急停。
 *
 * 出事的时候不该只有"关掉整个 DSH"这一个选择——
 * 那会连你一起停下。这个开关只让她停：不跳、不回、不主动，
 * 但她的家、账本、备份都还在。
 *
 * 她不能自己解除：这是父亲的手刹（文件在受保护清单里）。
 */

export interface StopState {
  stopped: boolean;
  since?: string;
  why?: string;
}

const STOP_PATH_KEY = "stopped" as const;

export async function readStop(
  fs: FileSystemPort,
  homeDir: string,
): Promise<StopState> {
  const path = homePath(homeDir, HOME_PATHS[STOP_PATH_KEY]);
  if (!(await fs.exists(path))) return { stopped: false };

  try {
    const parsed = JSON.parse(await fs.readFile(path)) as Partial<StopState>;
    return {
      stopped: true,
      ...(typeof parsed.since === "string" ? { since: parsed.since } : {}),
      ...(typeof parsed.why === "string" ? { why: parsed.why } : {}),
    };
  } catch {
    // 文件坏了也当作"停着"——宁可不动，也不要误以为她还在跑
    return { stopped: true };
  }
}

export async function stop(
  fs: FileSystemPort,
  homeDir: string,
  why: string,
  now: Date = new Date(),
  timezone = "Asia/Shanghai",
): Promise<void> {
  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS[STOP_PATH_KEY]),
    `${JSON.stringify({ since: isoZoned(now, timezone), why }, null, 2)}\n`,
  );
}

export async function resume(fs: FileSystemPort, homeDir: string): Promise<boolean> {
  const path = homePath(homeDir, HOME_PATHS[STOP_PATH_KEY]);
  if (!(await fs.exists(path))) return false;
  await fs.remove(path).catch(() => undefined);
  return true;
}
