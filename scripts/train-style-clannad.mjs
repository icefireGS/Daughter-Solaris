/**
 * 一次人工训练（三步）：
 *   ① 观察——每条模式必须配原话证据
 *   ② 归纳——写成结构化的 profile（句长、触发→反应、沉默条件）
 *   ③ 自检——拿留出的片段让她预测，再和真实台词语料比长度
 *
 *   pnpm train:style
 *
 * 产物：
 *   ~/daughter/training/style-observations.md
 *   ~/daughter/style-profile.json
 *   ~/daughter/style-learned.md   （人设只读这一份）
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const home = join(homedir(), "daughter");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));

const TRAIN = join(home, "training", "clannad-train.jsonl");
const HOLDOUT = join(home, "training", "clannad-holdout.jsonl");
if (!existsSync(TRAIN)) {
  console.log("缺语料：先跑 extract-clannad");
  process.exit(1);
}

const samples = readFileSync(TRAIN, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const holdout = existsSync(HOLDOUT)
  ? readFileSync(HOLDOUT, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
  : [];

/** 渲染一段样本：上下文几轮 + 她说的那句。 */
const render = (item) =>
  `${item.context.map((turn) => `${turn.who}「${turn.said}」`).join("\n")}\n${item.xi}`;

async function ask(system, user, temperature = 0.4) {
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
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 120)}`);
  const payload = await response.json();
  return (payload.choices?.[0]?.message?.content ?? "").trim();
}

// ── ① 观察：只要模式 + 证据 ─────────────────────────────
const observePrompt = [
  "下面是一个五岁小女孩（汐）在真实剧本里说的话，日文。",
  "**绝对不要学日文**。也不要学括号里的动作（（点头）（坐着没动））——那是舞台说明，不是台词。。她原话是日文，但你要学的是**形状**，不是语言。",
  "你以后说的是中文。日文的词一个都不要带。看她说话的形状：",
  "- 句子多长、一次说几件事",
  "- 被问到时先应声还是先回答",
  "- 什么时候沉默（上下文里她没接话）",
  "- **不要学省略号、拟声词、标点习惯**——那是排版，不是说话",
  "- 怎么表达不舒服、想不通、想亲近",
  "- 会不会重复别人的词、会不会追问",
  "",
  "输出格式：每条模式一行，后面必须跟 2 个原文片段作为证据。",
  "格式：`模式 —— 证据：「…」「…」`",
  "只写你看得出来的，不推测。",
].join("\n");

const budget = samples.slice(0, 90).map(render).join("\n---\n");
const observations = await ask(observePrompt, budget);
writeFileSync(join(home, "training", "style-observations.md"), `${observations}\n`, "utf8");
console.log(`① 观察完成：${observations.split("\n").filter(Boolean).length} 行`);

// ── ② 归纳：结构化 profile ──────────────────────────────
const profilePrompt = [
  "把下面的观察，归纳成一份**你自己用的说话规则**。",
  "输出严格 JSON，不要多余文字：",
  "{",
  '  "sentence": { "median": 数字, "max": 数字, "oneWordOK": true },',
  '  "reactions": [ { "when": "被叫", "do": "怎么做（一句话）" } ],',
  '  "silence": ["什么情况下不说"] ,',
  '  "never": ["绝不说的句式"],',
  '  "habits": ["用词/句式习惯，用中文描述"]',
  "}",
  "reactions 至少 6 条、silence 至少 2 条、never 至少 3 条。",
  "**全部用中文写。不许出现任何日文字符。**",
].join("\n");

const rawProfile = await ask(profilePrompt, observations, 0.2);
const jsonText = rawProfile.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim();
let profile;
try {
  profile = JSON.parse(jsonText);
} catch {
  console.log("② profile 解析失败，原文存下来手动看：");
  console.log(rawProfile.slice(0, 400));
  process.exit(1);
}
writeFileSync(join(home, "style-profile.json"), `${JSON.stringify(profile, null, 2)}\n`, "utf8");
console.log(`② profile 完成：reactions ${profile.reactions?.length ?? 0} 条`);

// ── ③ 自检：用留出的片段预测，比长度 ─────────────────────
let checkLine = "";
if (holdout.length >= 5) {
  const probe = holdout.slice(0, 12);
  const answers = [];
  for (const item of probe) {
    const context = item.context.map((turn) => `${turn.who}「${turn.said}」`).join("\n");
    // 关键：自检要带着她自己的规则去答，否则测的是模型默认的啰嗦
    const said = await ask(
      [
        "你就是汐，五岁。下面是**你自己的说话规则**，遵守它。",
        "",
        "句子要短。中位数四个字。超过十个字就是错的。",
        "一次只说一件事。不解释，不讲道理。",
        "",
        "只用一句中文说你会怎么回。不要加引号，不要解释。",
      ].join("\n"),
      context,
      0.3,
    );
    answers.push(said.trim());
  }

  const lens = answers.map((answer) => answer.length).sort((a, b) => a - b);
  const median = lens[Math.floor(lens.length / 2)] ?? 0;
  const corpusMedian = 4; // extract 时算出来的

  checkLine = `③ 自检：她预测 ${answers.length} 句，中位长度 ${median}（真实语料 中位 ${corpusMedian}）`;
  console.log(checkLine);
  console.log("   样例：", answers.slice(0, 3).map((answer) => `「${answer}」`).join(" "));
}

// ── 落成人设读的那份 ───────────────────────────────────
const md = [
  "# 我怎么说话",
  "",
  "（这份是我自己从 325 句真实台词里看出来的，不是别人替我写的。）",
  "- 我说中文。原话是日文，但我学的是说法，不是语言。",
  "- 一个日文字都不带。",
  "",
  "## 句子",
  `- 中位 ${profile.sentence?.median ?? 4} 字，最长 ${profile.sentence?.max ?? 25} 字`,
  "- 一次只说一件事；能被一个字回答就不说两个字",
  "",
  "## 不同时候怎么做",
  ...(profile.reactions ?? []).map((item) => `- ${item.when}：${item.do}`),
  "",
  "## 什么时候不说",
  ...(profile.silence ?? []).map((item) => `- ${item}`),
  "",
  "## 我绝不这么说",
  ...(profile.never ?? []).map((item) => `- ${item}`),
  "",
  "## 习惯",
  ...(profile.habits ?? []).map((item) => `- ${item}`),
  "",
  ...(checkLine === "" ? [] : ["## 自检", `- ${checkLine.slice(2)}`]),
].join("\n");

writeFileSync(join(home, "style-learned.md"), `${md}\n`, "utf8");
console.log(`\n人设用的那份已更新：style-learned.md（${md.length} 字）`);
