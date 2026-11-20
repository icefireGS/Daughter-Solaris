import type { LlmPort } from "@daughter/llm";
import { isoZoned } from "@daughter/contracts";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { HOME_PATHS, homePath } from "./layout.js";
import { readGaps, writeGaps } from "./gaps.js";

/**
 * 梦。
 *
 * 日记是记账，梦是**消化**：把今天没想通的事放到一起想一想，
 * 想通的松一点，想不通的留着明天。
 *
 * 一天最多一次，夜里安静了才做。一次模型调用。
 */

export const DREAM_RELIEF = 0.2;

function pathOf(homeDir: string, day: string): string {
  return homePath(homeDir, `${HOME_PATHS.dreams}/${day}.md`);
}

/** 今天还没做梦、而且天已经黑了。 */
export async function pendingDreamDay(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
  timezone = "Asia/Shanghai",
): Promise<string | null> {
  const hour = Number(isoZoned(now, timezone).slice(11, 13));
  // 夜睡 01:00–07:00；醒来后的 07–08 点仍允许补做昨晚的梦
  const quiet = hour >= 22 || hour < 8;
  if (!quiet) return null;

  const day = isoZoned(now, timezone).slice(0, 10);
  if (await fs.exists(pathOf(homeDir, day))) return null;
  return day;
}

export interface DreamResult {
  day: string;
  text: string;
  relieved: number;
}

/**
 * 做一场梦：想今天的事，顺便松一松绷着的东西。
 *
 * 输出不要求格式——梦话本来就该是散的。但只要它提到某个缺口，
 * 那个缺口的张力就松一截（不是闭合，闭合得她自己说"懂了"）。
 */
export async function writeDream(
  fs: FileSystemPort,
  options: {
    homeDir: string;
    llm: LlmPort;
    day: string;
    now?: Date;
    timezone?: string;
  },
): Promise<DreamResult> {
  const gaps = await readGaps(fs, options.homeDir);

  const result = await options.llm.complete({
    messages: [
      {
        role: "system",
        content: [
          "晚上，你躺着，还没睡着。",
          "把今天的事在心里过一遍——不用总结，也不用给人看。",
          "有什么还没想明白的，可以再想一想；想不明白也没关系。",
          "写成一小段，像自言自语。不超过六行。",
        ].join("\n"),
      },
      {
        role: "user",
        content:
          gaps.length === 0
            ? "（今天没什么一直挂着的。随便想想。）"
            : ["（这些是你一直想弄明白的：）", ...gaps.map((gap) => `- ${gap.what}`)].join("\n"),
      },
    ],
  });

  const text = result.text.trim();
  await atomicWriteText(
    fs,
    pathOf(options.homeDir, options.day),
    `# ${options.day} 梦\n\n${text}\n`,
  );

  // 梦让人松一点：绷着的降一档，不闭合
  const relieved = Math.max(0, gaps.length);
  if (relieved > 0) {
    await writeGaps(
      fs,
      options.homeDir,
      gaps.map((gap) => ({ ...gap, tension: Math.max(0, gap.tension - DREAM_RELIEF) })),
    );
  }

  return { day: options.day, text, relieved };
}
