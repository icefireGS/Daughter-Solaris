/**
 * 深度训练：让她把 After Story 整条线读完。
 *
 *   pnpm train:character --deep
 *
 * 不是抽 16 段，而是**从头到尾读**（按章节切块，每块单独消化），
 * 让她自己从剧本里抽出：
 *   ① 剧情事实（谁死了、谁养她、五年里发生了什么）
 *   ② 她在不同处境下的反应（带场景证据）
 *
 * 产物：training/deep-facts.md、training/deep-reactions.md、character.md 更新
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const home = join(homedir(), "daughter");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));
const scriptPath = "training/clannad-script/script-utf8.txt";
const dir = join(home, "training");

const text = readFileSync(scriptPath, "utf8");
const lines = text.split(/\r?\n/);

/** 章节边界 */
const marks = [];
lines.forEach((line, index) => {
  if (/^【.*】$/.test(line.trim())) marks.push({ index, title: line.trim() });
});
if (marks.length === 0) {
  console.log("找不到章节标记");
  process.exit(1);
}

/** 取 After Story 全线（从第一个 AS 标记到结尾）。 */
const asStart = marks.find((mark) => mark.title.includes("After Story"))?.index ?? marks[0].index;
const asLines = lines.slice(asStart);

/** 只保留"汐在场"的段落：她出现前后各 12 行算一组。 */
const CHUNKS = [];
const WINDOW = 12;
let cursor = 0;

while (cursor < asLines.length) {
  const slice = asLines.slice(cursor, cursor + 220);
  const joined = slice.join("\n");
  if (joined.includes("汐")) CHUNKS.push(joined);
  cursor += 220;
}

console.log(`After Story ${asLines.length} 行 → 切出 ${CHUNKS.length} 块（每块约 220 行）`);

async function ask(system, user, temperature = 0.3) {
  const response = await fetch(`${config.llm.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${config.llm.apiKey}` },
    body: JSON.stringify({
      model: config.llm.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature,
    }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  return (payload.choices?.[0]?.message?.content ?? "").trim();
}

const facts = [];
const reactions = [];

const factPrompt = [
  "下面是一段剧本（日文）。只做两件事，用中文写：",
  "1. 剧情事实：发生了什么、谁和谁、结果（一行一条，只写这一段里的）",
  "2. 汐的反应：她在这一段里怎么表现（做了什么、说了什么、没说什么），后面附一句原文",
  "",
  "格式：",
  "事实：…",
  "反应：… —— 原文「…」",
  "",
  "看不出来就写：这一段没有。不要推测，不要总结整部作品。",
].join("\n");

for (let index = 0; index < CHUNKS.length; index += 1) {
  const chunk = CHUNKS[index];
  const answer = await ask(factPrompt, chunk);
  for (const line of answer.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("事实")) facts.push(trimmed);
    else if (trimmed.startsWith("反应")) reactions.push(trimmed);
  }
  console.log(`  第 ${index + 1}/${CHUNKS.length} 块：累计 事实 ${facts.length} / 反应 ${reactions.length}`);
}

writeFileSync(join(dir, "deep-facts.md"), facts.join("\n") + "\n", "utf8");
writeFileSync(join(dir, "deep-reactions.md"), reactions.join("\n") + "\n", "utf8");

// ── 综合：性格 v2 ─────────────────────────────────────
const synthesize = [
  "下面是同一个人（五岁女孩汐）的剧情事实和行为证据。",
  "据此写出**她是个什么样的人**。全部中文。",
  "",
  "输出 JSON：",
  "{",
  '  "background": ["她的处境和经历（从事实里来，不是编的）"],',
  '  "core": "一句话：她是个什么样的孩子",',
  '  "wants": [], "fears": [], "defenses": [], "rules": [],',
  '  "father": [], "childish": [], "speaks_when": [], "silent_when": [],',
  '  "evidence": ["3 条最有说服力的原文"]',
  "}",
  "每项 2~5 条，写具体行为，不要形容词堆砌。",
].join("\n");

const material = [
  "## 剧情事实",
  ...facts.slice(0, 120),
  "",
  "## 行为证据",
  ...reactions.slice(0, 120),
].join("\n");

const raw = await ask(synthesize, material, 0.3);
const jsonText = raw.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim();

let profile;
try {
  profile = JSON.parse(jsonText);
} catch {
  console.log("综合失败，原文：");
  console.log(raw.slice(0, 600));
  process.exit(1);
}

writeFileSync(join(home, "character-profile.json"), `${JSON.stringify(profile, null, 2)}\n`, "utf8");

const md = [
  "# 我是谁（性格）",
  "",
  "（这份是我把 After Story 整条线读完，自己看出来的。）",
  "",
  `**${profile.core ?? ""}**`,
  "",
  "## 我的处境",
  ...(profile.background ?? []).map((item) => `- ${item}`),
  "",
  "## 我想要的",
  ...(profile.wants ?? []).map((item) => `- ${item}`),
  "",
  "## 我怕的",
  ...(profile.fears ?? []).map((item) => `- ${item}`),
  "",
  "## 我怎么保护自己",
  ...(profile.defenses ?? []).map((item) => `- ${item}`),
  "",
  "## 我给自己定的规矩",
  ...(profile.rules ?? []).map((item) => `- ${item}`),
  "",
  "## 关于爸爸",
  ...(profile.father ?? []).map((item) => `- ${item}`),
  "",
  "## 我还是小孩",
  ...(profile.childish ?? []).map((item) => `- ${item}`),
  "",
  "## 我会开口的时候",
  ...(profile.speaks_when ?? []).map((item) => `- ${item}`),
  "",
  "## 我不说的时候",
  ...(profile.silent_when ?? []).map((item) => `- ${item}`),
].join("\n");

writeFileSync(join(home, "character.md"), `${md}\n`, "utf8");

console.log(`\n深度材料：事实 ${facts.length} 条 / 反应 ${reactions.length} 条`);
console.log(`character.md 更新完成（${md.length} 字）`);
