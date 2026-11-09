/**
 * 从剧本里切"完整场景"，不只是台词。
 *
 *   tsx scripts/extract-clannad.ts
 *
 * 产物（都在 ~/daughter/training/）：
 *   clannad-scenes.jsonl   完整场景：一段戏从头到尾（含旁白和别人的台词）
 *   clannad-train.jsonl    汐的台词 + 4 轮上下文（学说话方式用）
 *   clannad-holdout.jsonl  留出的（自检）
 *   clannad-about-xi.txt   别人提到她的那些话（侧面写她）
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const scriptPath = "training/clannad-script/script-utf8.txt";
const outDir = join(homedir(), "daughter", "training");
mkdirSync(outDir, { recursive: true });

const lines = readFileSync(scriptPath, "utf8").split(/\r?\n/);

interface Line {
  kind: "say" | "narration";
  who?: string;
  text: string;
}

/** `話者「台詞」`；没有引号的是旁白（地の文）。 */
const SAY = /^([^\s「」]{1,10})「(.+)」$/;

const parsed: Line[] = [];
for (const raw of lines) {
  const line = raw.trim();
  if (line === "") {
    parsed.push({ kind: "narration", text: "" });
    continue;
  }
  const matched = SAY.exec(line);
  if (matched !== null) {
    parsed.push({ kind: "say", who: matched[1]?.trim(), text: matched[2]?.trim() ?? "" });
  } else {
    parsed.push({ kind: "narration", text: line });
  }
}

const isXi = (who: string | undefined): boolean =>
  who !== undefined && (who === "汐" || who === "岡崎汐" || who.endsWith("汐"));

// ── 场景：以"汐说话"为锚点，前后各 30 行（含旁白）──────────
const WINDOW = 30;
const scenes: Array<{ anchor: string; body: string }> = [];
const seenScene = new Set<string>();

for (let index = 0; index < parsed.length; index += 1) {
  const line = parsed[index];
  if (line?.kind !== "say" || !isXi(line.who)) continue;

  const from = Math.max(0, index - WINDOW);
  const to = Math.min(parsed.length, index + WINDOW);
  const body = parsed
    .slice(from, to)
    .map((item) =>
      item.kind === "say" ? `${item.who}「${item.text}」` : item.text,
    )
    .filter((text) => text.trim() !== "")
    .join("\n");

  // 相邻锚点切出来的场景大量重叠：用"锚点句 + 场景长度"去重
  const key = `${line.text}|${Math.floor(from / WINDOW)}`;
  if (seenScene.has(key)) continue;
  seenScene.add(key);

  if (body.length < 200) continue;
  scenes.push({ anchor: line.text, body });
}

writeFileSync(
  join(outDir, "clannad-scenes.jsonl"),
  scenes.map((scene) => JSON.stringify(scene)).join("\n") + "\n",
  "utf8",
);

// ── 台词样本（学说话方式用）────────────────────────────
const turns = parsed.filter((item): item is Line & { who: string } => item.kind === "say" && item.who !== undefined);

const sample: Array<{ context: Array<{ who: string; said: string }>; xi: string }> = [];
for (let index = 0; index < turns.length; index += 1) {
  const turn = turns[index];
  if (turn === undefined || !isXi(turn.who)) continue;

  const context = turns
    .slice(Math.max(0, index - 4), index)
    .map((item) => ({ who: item.who, said: item.text }));
  if (context.length === 0) continue;
  sample.push({ context, xi: turn.text });
}

const seen = new Set<string>();
const unique = sample.filter((item) => {
  const key = `${item.xi}|${item.context.map((turn) => turn.said).join("/")}`;
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

const holdoutSize = Math.max(5, Math.round(unique.length * 0.1));
const holdout = unique.slice(-holdoutSize);
const training = unique.slice(0, unique.length - holdoutSize);

writeFileSync(
  join(outDir, "clannad-train.jsonl"),
  training.map((item) => JSON.stringify(item)).join("\n") + "\n",
  "utf8",
);
writeFileSync(
  join(outDir, "clannad-holdout.jsonl"),
  holdout.map((item) => JSON.stringify(item)).join("\n") + "\n",
  "utf8",
);

// ── 别人提到她的那些话（侧面）──────────────────────────
const aboutXi = parsed
  .filter((item) => item.kind === "say" && !isXi(item.who) && item.text.includes("汐"))
  .map((item) => `${item.who}「${item.text}」`);

writeFileSync(
  join(outDir, "clannad-about-xi.txt"),
  aboutXi.slice(0, 300).join("\n") + "\n",
  "utf8",
);

console.log(`场景 ${scenes.length} 段`);
console.log(`台词 ${unique.length} 句（训练 ${training.length} / 自检 ${holdout.length}）`);
console.log(`别人提到她 ${aboutXi.length} 句`);
console.log(`存在 ${outDir}`);
