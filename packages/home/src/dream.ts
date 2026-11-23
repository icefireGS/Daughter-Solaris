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
  const path = pathOf(homeDir, day);
  if (await fs.exists(path)) {
    let text = "";
    try {
      text = await fs.readFile(path);
    } catch {
      return null;
    }
    // 以前她醒来会自己写一句「没有」占掉当天的梦；这种空梦允许重做。
    const body = text.replace(/^#[^\n]*\n?/, "").trim();
    const emptyDream =
      body.length < 12 ||
      /^(没有|没记住|无|没做梦)[。！？,.，\s]*/.test(body) ||
      /睡到天亮|一觉睡到|断到七点/.test(body);
    if (!emptyDream) return null;
  }
  return day;
}

export interface DreamResult {
  day: string;
  text: string;
  relieved: number;
}

/** 最近一天真实发生过的事：梦需要材料，不能只给“有没有没想通的事”。 */
async function recentMaterial(
  fs: FileSystemPort,
  homeDir: string,
  now: Date,
): Promise<string[]> {
  const path = homePath(homeDir, "memory/events.ndjson");
  if (!(await fs.exists(path))) return [];
  let raw = "";
  try {
    raw = await fs.readFile(path);
  } catch {
    return [];
  }
  const cutoff = now.getTime() - 24 * 60 * 60_000;
  const out: string[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    let entry: { ts?: unknown; type?: unknown; data?: unknown };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    const at = typeof entry.ts === "string" ? Date.parse(entry.ts) : Number.NaN;
    if (!Number.isFinite(at) || at < cutoff) continue;
    if (typeof entry.data !== "object" || entry.data === null) continue;
    const data = entry.data as { role?: unknown; text?: unknown; test?: unknown };
    if (data.test === true || typeof data.text !== "string") continue;
    const text = data.text.replace(/\s+/g, " ").trim();
    if (text === "" || text.length < 2) continue;
    if (/Time sampled while preparing turn|Browser time zone/.test(text)) continue;
    if (entry.type === "turn") {
      const role = data.role === "assistant" ? "我说" : "听到";
      out.push(`${role}：${text.slice(0, 180)}`);
    } else if (entry.type === "note") {
      out.push(`我记着：${text.slice(0, 180)}`);
    }
  }
  return out.slice(-30);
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
  const material = await recentMaterial(fs, options.homeDir, options.now ?? new Date());

  const system = [
    "晚上，你躺着，还没睡着。",
    "今天是 " + options.day + "。",
    "把最近发生的事在心里过一遍，让它变成梦。",
    "梦要有具体的画面、声音、动作，可以荒诞、跳接，不用解释。",
    "必须真的写一段梦，不要只写「没有」「没记住」或总结今天。",
    "写成一小段，像自言自语，不超过六行。",
  ].join("\n");
  const user: string[] = [];
  if (material.length > 0) {
    user.push("（这些是你最近一天里经历/听到的：）", ...material.map((line) => `- ${line}`));
  } else {
    user.push("（最近一天没有特别的事，也可以梦见很早以前的画面。）");
  }
  if (gaps.length > 0) {
    user.push("（这些是你一直想弄明白的：）", ...gaps.map((gap) => `- ${gap.what}`));
  }

  const result = await options.llm.complete({
    messages: [
      { role: "system", content: system },
      { role: "user", content: user.join("\n") },
    ],
  });

  let text = result.text.trim();
  const trivial = (value: string): boolean =>
    value.length < 12 ||
    /^(没有|没记住|无|没做梦|什么也没梦到)[。！？,.，\s]*/.test(value) ||
    /睡到天亮|一觉睡到|断到七点|醒来天就亮/.test(value.slice(0, 80));
  // 模型偶尔只回「没有」，或把「没做梦」当成梦。再推，最多两次；
  // 只提醒它写画面，不替它编内容。
  for (let attempt = 0; attempt < 2 && trivial(text); attempt += 1) {
    const retry = await options.llm.complete({
      messages: [
        {
          role: "system",
          content:
            system +
            "\n上一遍写成「" +
            text.slice(0, 40) +
            "」，这不是梦。这一次必须写具体的梦：写清在哪里、在做什么、听见什么声音；不要写「没有」「没做梦」或睡到天亮。",
        },
        { role: "user", content: user.join("\n") },
      ],
    });
    const retried = retry.text.trim();
    if (retried.length > text.length) text = retried;
    else break;
  }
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
