import { MAX_GAPS, growGaps, type Gap } from "@daughter/core";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * `memory/gaps.json` —— 她一知半解的事。
 *
 * 和疤一样是她的，但会自己变：时间过去，绷得更紧。
 * 等她真的想明白了，缺口闭合——闭合由 `closeUnderstood` 判，不是我们宣布。
 */

export async function readGaps(fs: FileSystemPort, homeDir: string): Promise<Gap[]> {
  const path = homePath(homeDir, HOME_PATHS.gaps);
  if (!(await fs.exists(path))) return [];

  try {
    const parsed = JSON.parse(await fs.readFile(path)) as { gaps?: Gap[] };
    return Array.isArray(parsed.gaps) ? parsed.gaps.slice(-MAX_GAPS) : [];
  } catch {
    return [];
  }
}

export async function writeGaps(
  fs: FileSystemPort,
  homeDir: string,
  gaps: readonly Gap[],
): Promise<void> {
  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.gaps),
    `${JSON.stringify({ v: 1, gaps: gaps.slice(-MAX_GAPS) }, null, 2)}\n`,
  );
}

/** 按时间把张力往上推，再写回去。 */
export async function ageGaps(
  fs: FileSystemPort,
  homeDir: string,
  days: number,
): Promise<Gap[]> {
  const gaps = await readGaps(fs, homeDir);
  if (gaps.length === 0) return gaps;

  const grown = growGaps(gaps, days);
  await writeGaps(fs, homeDir, grown);
  return grown;
}
