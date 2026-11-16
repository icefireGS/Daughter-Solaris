import {
  MAX_HABITS_IN_PROMPT,
  habitsForPrompt,
  parseHabits,
  renderHabits,
} from "@daughter/core";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { appendEventSafe } from "./event-id.js";
import { HOME_PATHS, homePath } from "./layout.js";

/**
 * `habits.md` —— 她养成的习惯。
 *
 * 和原则不同：原则是“我相信的事”，习惯是“我每天会怎么做”。
 * 她写日记时自己总结，最多 15 条进提示词；再多就把最旧的降级到账本。
 */

export async function readHabits(
  fs: FileSystemPort,
  homeDir: string,
): Promise<string[]> {
  const path = homePath(homeDir, HOME_PATHS.habits);
  if (!(await fs.exists(path))) return [];
  return parseHabits(await fs.readFile(path));
}

export interface AddHabitsResult {
  habits: string[];
  added: string[];
  /** 已经满 15 条，拒绝新增；要她自己挑一条降级。 */
  full?: boolean;
}

export async function addHabits(
  fs: FileSystemPort,
  homeDir: string,
  items: readonly string[],
): Promise<AddHabitsResult> {
  const current = await readHabits(fs, homeDir);
  const added: string[] = [];
  const next = [...current];
  const bare = (line: string): string =>
    line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");

  for (const item of items) {
    const text = item.trim();
    if (text === "") continue;

    const at = next.findIndex((line) => bare(line) === bare(text));
    if (at >= 0) {
      const old = next[at] ?? "";
      const matched = /（×(\d+)）/.exec(old);
      const times = (matched === null ? 1 : Number(matched[1])) + 1;
      next[at] = `${bare(old)}（×${times}）`;
      continue;
    }

    if (next.length >= MAX_HABITS_IN_PROMPT) {
      return { habits: current, added: [], full: true };
    }
    next.push(text);
    added.push(text);
  }

  if (next.join("\n") === current.join("\n")) {
    return { habits: current, added: [] };
  }

  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.habits),
    renderHabits(next),
  );

  return { habits: next, added };
}

/** 给对话回路用：取最近几条进人设。 */
export function forPrompt(habits: readonly string[]): string[] {
  return habitsForPrompt(habits, MAX_HABITS_IN_PROMPT);
}

export interface DemoteHabitResult {
  demoted: string | null;
  habits: string[];
  candidates: string[];
}

/** 她主动降级一条习惯：从 habits.md 拿掉，写进账本。 */
export async function demoteHabit(
  fs: FileSystemPort,
  homeDir: string,
  match: string,
): Promise<DemoteHabitResult> {
  const current = await readHabits(fs, homeDir);
  const bare = (line: string): string => line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");
  const wanted = match.trim();
  let index = -1;

  if (/^\d+$/.test(wanted)) {
    const at = Number(wanted) - 1;
    if (at >= 0 && at < current.length) index = at;
  }
  if (index < 0) {
    index = current.findIndex((line) => bare(line) === bare(wanted));
  }
  if (index < 0) {
    index = current.findIndex((line) => bare(line).includes(bare(wanted)));
  }
  if (index < 0) {
    return { demoted: null, habits: current, candidates: current };
  }

  const removed = current[index] ?? "";
  const next = current.filter((_, i) => i !== index);
  await atomicWriteText(
    fs,
    homePath(homeDir, HOME_PATHS.habits),
    renderHabits(next),
  );
  await appendEventSafe(
    fs,
    homePath(homeDir, HOME_PATHS.events),
    { now: new Date(), timezone: "Asia/Shanghai" },
    (id, ts) => ({
      v: 1,
      id,
      ts,
      type: "note",
      source: "self",
      data: { kind: "habit", text: removed, demoted: true },
    }),
  );

  return { demoted: removed, habits: next, candidates: next };
}

export interface UpdateHabitResult {
  updated: string | null;
  replacement: string;
  habits: string[];
  candidates: string[];
}

/** 改写一条已经记下的习惯：按原文/片段/序号找到它，换成新的说法。 */
export async function updateHabit(
  fs: FileSystemPort,
  homeDir: string,
  match: string,
  text: string,
): Promise<UpdateHabitResult> {
  const current = await readHabits(fs, homeDir);
  const bare = (line: string): string => line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");
  const wanted = match.trim();
  const nextText = text.trim().slice(0, 120);
  let index = -1;

  if (/^\d+$/.test(wanted)) {
    const at = Number(wanted) - 1;
    if (at >= 0 && at < current.length) index = at;
  }
  if (index < 0) index = current.findIndex((line) => bare(line) === bare(wanted));
  if (index < 0) index = current.findIndex((line) => bare(line).includes(bare(wanted)));
  if (index < 0 || nextText === "") {
    return { updated: null, replacement: nextText, habits: current, candidates: current };
  }

  const before = current[index] ?? "";
  const next = current.map((line, at) => (at === index ? nextText : line));
  await atomicWriteText(fs, homePath(homeDir, HOME_PATHS.habits), renderHabits(next));
  await appendEventSafe(
    fs,
    homePath(homeDir, HOME_PATHS.events),
    { now: new Date(), timezone: "Asia/Shanghai" },
    (id, ts) => ({
      v: 1,
      id,
      ts,
      type: "note",
      source: "self",
      data: { kind: "habit", text: before, updatedTo: nextText },
    }),
  );

  return { updated: before, replacement: nextText, habits: next, candidates: next };
}
