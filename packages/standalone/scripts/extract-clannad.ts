/**
 * 从 CLANNAD 剧本里切出"汐说的话"及其上下文。
 *
 *   tsx scripts/extract-clannad.ts
 *
 * 剧本格式：`話者「台詞」`（日文原脚本，GBK 转 UTF-8 已完成）
 * 产物：training/clannad-corpus.jsonl，一行一段多轮对话
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const scriptPath = "training/clannad-script/script-utf8.txt";
const outDir = join(homedir(), "daughter", "training");
mkdirSync(outDir, { recursive: true });

const text = readFileSync(scriptPath, "utf8");
const lines = text.split(/\r?\n/);

/** `話者「台詞」` —— 也兼容没有引号的旁白。 */
const SPEAK = /^([^\s「」]{1,10})「(.+)」$/;

interface Turn {
  who: string;
  said: string;
}

const turns: Turn[] = [];
for (const line of lines) {
  const matched = SPEAK.exec(line.trim());
  if (matched === null) continue;
  const [, who, said] = matched;
  if (who === undefined || said === undefined) continue;
  turns.push({ who: who.trim(), said: said.trim() });
}

/** 汐：剧本里写作 `汐` 或 `岡崎汐`。 */
const isXi = (who: string): boolean => who === "汐" || who === "岡崎汐" || who.endsWith("汐");

const sample: Array<{ context: Turn[]; xi: string }> = [];

for (let index = 0; index < turns.length; index += 1) {
  const turn = turns[index];
  if (turn === undefined || !isXi(turn.who)) continue;

  const context = turns.slice(Math.max(0, index - 4), index);
  if (context.length === 0) continue;

  sample.push({ context, xi: turn.said });
}

// 去重（脚本里重复出现的同一句）
const seen = new Set<string>();
const unique = sample.filter((item) => {
  const key = `${item.xi}|${item.context.map((turn) => turn.said).join("/")}`;
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

// 留出 10% 做自检（她看不见）
const holdoutSize = Math.max(5, Math.round(unique.length * 0.1));
const holdout = unique.slice(-holdoutSize);
const training = unique.slice(0, unique.length - holdoutSize);

const write = (name: string, items: typeof unique): void => {
  const jsonl = items.map((item) => JSON.stringify(item)).join("\n") + "\n";
  writeFileSync(join(outDir, name), jsonl, "utf8");
};

write("clannad-train.jsonl", training);
write("clannad-holdout.jsonl", holdout);

// 长度统计——这是"她说话多长"的硬事实
const lens = training.map((item) => item.xi.length).sort((a, b) => a - b);
const pick = (p: number): number => lens[Math.min(lens.length - 1, Math.floor(lens.length * p))] ?? 0;

console.log(`汐的台词：${unique.length} 句（训练 ${training.length} / 自检 ${holdout.length}）`);
console.log(`句长（字符）：中位 ${pick(0.5)}，75% ${pick(0.75)}，90% ${pick(0.9)}，最长 ${lens[lens.length - 1] ?? 0}`);
console.log(`存在 ${outDir}`);
