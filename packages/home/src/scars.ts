import { MAX_SCARS, type Scar } from "@daughter/core";
import { isoZoned } from "@daughter/contracts";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * `memory/scars.json` —— 不可逆的事。
 *
 * 只有两件事能往里写：**她自己在 <疤> / <内疚> 里写的**，
 * 和系统判定"真的不可逆"的时刻（比如整天的份都饿到见底）。
 *
 * 她不写，就没有。我们不替她总结人生。
 */

export async function readScars(fs: FileSystemPort, homeDir: string): Promise<Scar[]> {
  const path = homePath(homeDir, HOME_PATHS.scars);
  if (!(await fs.exists(path))) return [];

  try {
    const parsed = JSON.parse(await fs.readFile(path)) as { scars?: Scar[] };
    return Array.isArray(parsed.scars) ? parsed.scars.slice(-MAX_SCARS) : [];
  } catch {
    return [];
  }
}

export async function addScar(
  fs: FileSystemPort,
  homeDir: string,
  what: string,
  options: { now?: Date; kind?: "scar" | "guilt" } = {},
): Promise<Scar[]> {
  const path = homePath(homeDir, HOME_PATHS.scars);
  const existing = await readScars(fs, homeDir);
  if (existing.some((scar) => scar.what === what)) return existing;

  const kind = options.kind ?? "scar";
  const at = isoZoned(options.now ?? new Date(), "Asia/Shanghai");
  const next = [...existing, { at, what, kind }].slice(-MAX_SCARS);
  await atomicWriteText(fs, path, `${JSON.stringify({ v: 1, scars: next }, null, 2)}\n`);
  return next;
}
