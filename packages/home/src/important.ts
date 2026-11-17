/**
 * `important.md` —— 她记着的重要的事。
 *
 * 和原则、习惯一样每轮都在；最多 20 条，满了要挑一条降级。
 * 原则是“我相信什么”，习惯是“我每天怎么做”，这里是“我不能忘的事”。
 */
import { MAX_IMPORTANT_IN_PROMPT } from "@daughter/core";
import { atomicWriteText, type FileSystemPort } from "@daughter/state";
import { appendEventSafe } from "./event-id.js";
import { HOME_PATHS, homePath } from "./layout.js";

export async function readImportant(fs: FileSystemPort, homeDir: string): Promise<string[]> {
  const path = homePath(homeDir, HOME_PATHS.important);
  if (!(await fs.exists(path))) return [];
  return (await fs.readFile(path))
    .split("\n")
    .map((line) => line.replace(/^[-*]\s*/, "").trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

const render = (items: readonly string[]): string =>
  ["# 我记着的重要的事", "", ...items.map((item) => `- ${item}`), ""].join("\n");

export interface AddImportantResult {
  important: string[];
  added: string[];
  full?: boolean;
}

export async function addImportant(
  fs: FileSystemPort,
  homeDir: string,
  items: readonly string[],
): Promise<AddImportantResult> {
  const current = await readImportant(fs, homeDir);
  const added: string[] = [];
  const next = [...current];
  const bare = (line: string): string => line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");

  for (const item of items) {
    const text = item.trim().slice(0, 50);
    if (text === "") continue;
    const at = next.findIndex((line) => bare(line) === bare(text));
    if (at >= 0) {
      const old = next[at] ?? "";
      const matched = /（×(\d+)）/.exec(old);
      const times = (matched === null ? 1 : Number(matched[1])) + 1;
      next[at] = `${bare(old)}（×${times}）`;
      continue;
    }
    if (next.length >= MAX_IMPORTANT_IN_PROMPT) return { important: current, added: [], full: true };
    next.push(text);
    added.push(text);
  }

  if (next.join("\n") === current.join("\n")) return { important: current, added: [] };
  await atomicWriteText(fs, homePath(homeDir, HOME_PATHS.important), render(next));
  return { important: next, added };
}

export interface UpdateImportantResult {
  updated: string | null;
  replacement: string;
  important: string[];
  candidates: string[];
}

export async function updateImportant(
  fs: FileSystemPort,
  homeDir: string,
  match: string,
  text: string,
): Promise<UpdateImportantResult> {
  const current = await readImportant(fs, homeDir);
  const bare = (line: string): string => line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");
  const wanted = match.trim();
  const nextText = text.trim().slice(0, 50);
  let index = -1;
  if (/^\d+$/.test(wanted)) {
    const at = Number(wanted) - 1;
    if (at >= 0 && at < current.length) index = at;
  }
  if (index < 0) index = current.findIndex((line) => bare(line) === bare(wanted));
  if (index < 0) index = current.findIndex((line) => bare(line).includes(bare(wanted)));
  if (index < 0 || nextText === "") {
    return { updated: null, replacement: nextText, important: current, candidates: current };
  }
  const before = current[index] ?? "";
  const next = current.map((line, at) => (at === index ? nextText : line));
  await atomicWriteText(fs, homePath(homeDir, HOME_PATHS.important), render(next));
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
      data: { kind: "important", text: before, updatedTo: nextText },
    }),
  );
  return { updated: before, replacement: nextText, important: next, candidates: next };
}

export interface DemoteImportantResult {
  demoted: string | null;
  important: string[];
  candidates: string[];
}

export async function demoteImportant(
  fs: FileSystemPort,
  homeDir: string,
  match: string,
): Promise<DemoteImportantResult> {
  const current = await readImportant(fs, homeDir);
  const bare = (line: string): string => line.replace(/（×\d+）\s*$/, "").replace(/\s+/g, "");
  const wanted = match.trim();
  let index = -1;
  if (/^\d+$/.test(wanted)) {
    const at = Number(wanted) - 1;
    if (at >= 0 && at < current.length) index = at;
  }
  if (index < 0) index = current.findIndex((line) => bare(line) === bare(wanted));
  if (index < 0) index = current.findIndex((line) => bare(line).includes(bare(wanted)));
  if (index < 0) return { demoted: null, important: current, candidates: current };

  const removed = current[index] ?? "";
  const next = current.filter((_, at) => at !== index);
  await atomicWriteText(fs, homePath(homeDir, HOME_PATHS.important), render(next));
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
      data: { kind: "important", text: removed, demoted: true },
    }),
  );
  return { demoted: removed, important: next, candidates: next };
}
