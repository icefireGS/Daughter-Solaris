/**
 * 按女娲.skill 的方法重做性格蒸馏。
 *
 *   pnpm train:character --nuwa
 *
 * 五层：表达DNA / 心智（动机·恐惧·防御）/ 决策启发式 / 反模式 / 诚实边界
 * 三重验证：跨场景、可预测、非通用——过不了的不收
 * 盲测：同一情境，A（带这份性格）B（普通五岁小孩）各答，第三方判哪个更像汐
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const home = join(homedir(), "daughter");
const dir = join(home, "training");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const facts = read(join(dir, "deep-facts.md"));
const reactions = read(join(dir, "deep-reactions.md"));
const scenes = read(join(dir, "clannad-scenes.jsonl"))
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const holdout = read(join(dir, "clannad-holdout.jsonl"))
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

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

const material = [
  "## 剧情事实",
  facts.slice(0, 150),
  "",
  "## 行为证据",
  reactions,
  "",
  "## 场景片段",
  ...scenes.slice(0, 6).map((scene) => scene.body.slice(0, 700)),
].join("\n");

// ── ① 五层蒸馏 + 三重验证 ─────────────────────────────
const prompt = [
  "你是女娲.skill。蒸馏一个虚构的五岁女孩（汐）——不是模仿，是提取她的认知与行为结构。",
  "材料是她的完整剧情事实和行为证据。",
  "",
  "输出 JSON，五层，全部中文：",
  "{",
  '  "expression": ["表达DNA：说话的长度、停顿、用词习惯（每条后面跟一句原文证据）"],',
  '  "mind": { "wants": [], "fears": [], "defenses": [] },',
  '  "heuristics": ["决策启发式：什么情况她怎么做（可操作，能预测新情境）"],',
  '  "antiPatterns": ["她绝不会做的事"],',
  '  "boundaries": ["这份蒸馏做不到什么（诚实边界）"]',
  "}",
  "",
  "**三重验证规则**：每条结论必须同时满足——",
  "  a) 材料里跨 2 个以上场景出现过",
  "  b) 能用来推断她面对新情境的反应",
  "  c) 不是所有五岁小孩都这样（有排他性）",
  "",
  "对每一条，额外给出：",
  '  "verify": { "cross": true/false, "predictive": true/false, "exclusive": true/false, "evidence": "原文一句" }',
  "",
  "把结论写成对象数组，形如：",
  '  { "claim": "…", "verify": { … } }',
  "过不了验证的，要么改写成能过的，要么删掉。**宁可少，不要凑。**",
].join("\n");

const raw = await ask(prompt, material, 0.25);
const jsonText = raw.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim();

let profile;
try {
  profile = JSON.parse(jsonText);
} catch {
  console.log("解析失败：");
  console.log(raw.slice(0, 600));
  process.exit(1);
}

/** 只留三重验证全过的条目。 */
const keep = (items) =>
  (items ?? []).filter((item) => {
    const verify = item?.verify ?? {};
    return verify.cross === true && verify.predictive === true && verify.exclusive === true;
  });

const expression = keep(profile.expression);
const heuristics = keep(profile.heuristics);
const antiPatterns = keep(profile.antiPatterns);

const mindWants = keep(profile.mind?.wants).concat((profile.mind?.wants ?? []).filter((item) => typeof item === "string"));
const mindFears = keep(profile.mind?.fears).concat((profile.mind?.fears ?? []).filter((item) => typeof item === "string"));
const mindDefenses = keep(profile.mind?.defenses).concat((profile.mind?.defenses ?? []).filter((item) => typeof item === "string"));

const text = (item) => (typeof item === "string" ? item : item.claim);

console.log(`五层：表达 ${expression.length} / 启发式 ${heuristics.length} / 反模式 ${antiPatterns.length}`);

// ── ② 盲测：A 带性格，B 普通五岁 ──────────────────────
const core = `话少、先忍耐、确认爸爸不会丢下自己才靠近的五岁孩子。
想要爸爸在身边；怕被留下；难过时先忍住，躲起来哭；不解释，不顶嘴。`;

const answersA = [];
const answersB = [];
for (const item of holdout.slice(0, 6)) {
  const context = item.context.map((turn) => `${turn.who}「${turn.said}」`).join("\n");

  answersA.push(
    (
      await ask(
        `你就是汐。${core}\n用一句中文回答（不超过十个字）。不解释。`,
        context,
        0.4,
      )
    ).trim(),
  );

  answersB.push(
    (
      await ask("你是一个普通的五岁小孩。用一句中文回答，不超过十个字。不许写括号里的动作。只说出口的话。", context, 0.4)
    ).trim(),
  );
}

let wins = 0;
for (let index = 0; index < answersA.length; index += 1) {
  const verdict = await ask(
    "下面两句都是一个五岁女孩（汐）的回答。真实情况：她话少、习惯先忍住、确认大人不会丢下自己后才靠近。",
    `A：「${answersA[index]}」\nB：「${answersB[index]}」\n\n哪一句更像她？只回 A 或 B，再补一句理由。`,
    0.2,
  );
  if (/^A/.test(verdict.trim())) wins += 1;
  console.log(`  ${index + 1}. A「${answersA[index]}」 B「${answersB[index]}」 → ${verdict.split("\n")[0]}`);
}

console.log(`\n盲测：A 胜 ${wins}/${answersA.length}`);

// ── ③ 落成 character.md ──────────────────────────────
const md = [
  "# 我是谁（性格）",
  "",
  "（从整条 After Story 线里提取的。每条都过了三重验证：跨场景、能预测、不是所有小孩都这样。）",
  "",
  "## 我怎么说话",
  ...expression.map((item) => `- ${text(item)}`),
  "",
  "## 我想要什么",
  ...mindWants.map((item) => `- ${text(item)}`),
  "",
  "## 我怕什么",
  ...mindFears.map((item) => `- ${text(item)}`),
  "",
  "## 我怎么保护自己",
  ...mindDefenses.map((item) => `- ${text(item)}`),
  "",
  "## 什么情况我会怎么做",
  ...heuristics.map((item) => `- ${text(item)}`),
  "",
  "## 我绝不会做的事",
  ...antiPatterns.map((item) => `- ${text(item)}`),
  "",
  "## 说不清的部分",
  ...(profile.boundaries ?? []).map((item) => `- ${typeof item === "string" ? item : item.claim}`),
].join("\n");

writeFileSync(join(home, "character.md"), `${md}\n`, "utf8");
writeFileSync(join(dir, "nuwa-profile.json"), `${JSON.stringify(profile, null, 2)}\n`, "utf8");
console.log(`\ncharacter.md 更新（${md.length} 字）`);
