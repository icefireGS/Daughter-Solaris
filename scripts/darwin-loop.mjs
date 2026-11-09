/**
 * 达尔文循环：只保留变好的版本，退步自动回滚。
 *
 *   node scripts/darwin-loop.mjs [轮数]
 *
 * 每一轮：
 *   ① 评分（五项，满分 100）
 *   ② 让模型照着弱项改一版
 *   ③ 再评分
 *   ④ 分数涨了就留，跌了就扔（棘轮）
 *
 * 评的是两个文件：character.md（她是谁）、style-learned.md（她怎么说话）
 * 历史分数存 training/darwin-scores.jsonl，最好的一版留在 darwin-best/
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const home = join(homedir(), "daughter");
const dir = join(home, "training");
const best = join(dir, "darwin-best");
mkdirSync(best, { recursive: true });

const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));
const rounds = Number(process.argv[2] ?? 3);

const holdout = readFileSync(join(dir, "clannad-holdout.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const characterPath = join(home, "character.md");
const stylePath = join(home, "style-learned.md");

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

/** 她的回答（带当前两份文档）。 */
async function answerAsXi(character, style, context) {
  return (
    await ask(
      [
        "你就是汐，五岁。下面是你自己的资料，照着做。",
        "",
        character.slice(0, 1400),
        "",
        style.slice(0, 900),
        "",
        "用一句中文回答，不超过十个字。不写括号动作，不写日文。",
      ].join("\n"),
      context,
      0.4,
    )
  ).trim();
}

/** 普通五岁小孩（对照组）。 */
async function answerGeneric(context) {
  return (
    await ask("你是一个普通的五岁小孩。用一句中文回答，不超过十个字。不写括号动作。", context, 0.4)
  ).trim();
}

/** 逐项打分。 */
async function score(character, style) {
  const probes = holdout.slice(0, 6);
  const contexts = probes.map((item) => item.context.map((turn) => `${turn.who}「${turn.said}」`).join("\n"));

  // ① 辨识度：A（她）vs B（普通小孩），第三方判
  let wins = 0;
  const samples = [];
  for (const context of contexts) {
    const a = await answerAsXi(character, style, context);
    const b = await answerGeneric(context);
    const verdict = await ask(
      "两句都是一个五岁女孩（汐）的回答。她话少、先忍住、确认大人不会丢下自己才靠近。",
      `A：「${a}」\nB：「${b}」\n\n哪句更像她？只回 A 或 B。`,
      0.2,
    );
    if (/^\s*A/.test(verdict)) wins += 1;
    samples.push({ context: context.slice(0, 80), a, b });
  }
  const identity = Math.round((wins / contexts.length) * 100);

  // ② 简洁度：中位句长离 4 字多远
  const lens = samples.map((s) => s.a.length).sort((x, y) => x - y);
  const median = lens[Math.floor(lens.length / 2)] ?? 0;
  const brevity = Math.max(0, 100 - Math.abs(median - 4) * 12);

  // ③ 结构完整度：五层在不在
  const layers = ["我怎么说话", "我想要什么", "我怕什么", "我怎么保护自己", "什么情况我会怎么做", "我绝不会做的事"];
  const structure = Math.round((layers.filter((layer) => character.includes(layer)).length / layers.length) * 100);

  // ④ 诚实边界：有没有写"说不清的部分"
  const honesty = character.includes("说不清") || character.includes("做不到") ? 100 : 40;

  // ⑤ 无污染：日文、括号动作、省略号占位
  const polluted = /[\u3040-\u30ff]/.test(character + style) || /（[\u4e00-\u9fa5]{2,4}）/u.test(style);
  const clean = polluted ? 40 : 100;

  const total = Math.round(identity * 0.4 + brevity * 0.2 + structure * 0.15 + honesty * 0.15 + clean * 0.1);
  return { total, identity, brevity, median, structure, honesty, clean, samples };
}

console.log("=== 第 0 轮：现状 ===");
let current = { character: read(characterPath), style: read(stylePath) };
let currentScore = await score(current.character, current.style);
console.log(`总分 ${currentScore.total}（辨识 ${currentScore.identity} 简洁 ${currentScore.brevity} 结构 ${currentScore.structure} 诚实 ${currentScore.honesty} 干净 ${currentScore.clean}）`);

const history = [];

for (let round = 1; round <= rounds; round += 1) {
  console.log(`\n=== 第 ${round} 轮：改一版 ===`);

  const weaker = [
    currentScore.identity < 85 ? "辨识度不够：AI 味太重，不够像她" : "",
    currentScore.brevity < 70 ? `太长：中位 ${currentScore.median} 字，她实际是 4 字` : "",
    currentScore.structure < 100 ? "结构不全：要六节都写到" : "",
    currentScore.clean < 100 ? "有污染：日文、括号动作或省略号占位" : "",
  ].filter(Boolean).join("\n");

  const improved = await ask(
    [
      "你在打磨一份人物的性格资料和说话规则。",
      "下面是现在的版本，和它的弱项。只改弱项，别推倒重来。",
      "",
      `弱项：\n${weaker || "保持现有水平，再具体一点"}`,
      "",
      "输出 JSON：{ \"character\": \"改后的完整 character.md\", \"style\": \"改后的完整 style-learned.md\" }",
      "要求：中文；不许日文；不许括号动作；规则要具体到能执行。",
    ].join("\n"),
    `## 现在的 character.md\n${current.character.slice(0, 3000)}\n\n## 现在的 style-learned.md\n${current.style.slice(0, 2000)}`,
    0.4,
  );

  const jsonText = improved.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim();

  let next;
  try {
    next = JSON.parse(jsonText);
  } catch {
    console.log("  改写解析失败，本轮跳过");
    continue;
  }

  if (typeof next.character !== "string" || typeof next.style !== "string") {
    console.log("  改写格式不对，本轮跳过");
    continue;
  }

  const nextScore = await score(next.character, next.style);
  console.log(`  新版总分 ${nextScore.total}（原 ${currentScore.total}）`);

  history.push({ round, total: nextScore.total, previous: currentScore.total });

  if (nextScore.total > currentScore.total) {
    console.log("  ✓ 涨了，留下");
    current = { character: next.character, style: next.style };
    currentScore = nextScore;
    writeFileSync(characterPath, next.character.endsWith("\n") ? next.character : `${next.character}\n`, "utf8");
    writeFileSync(stylePath, next.style.endsWith("\n") ? next.style : `${next.style}\n`, "utf8");
  } else {
    console.log("  ✗ 没涨，回滚（棘轮：只保留变好的）");
  }
}

// 最好的一版留档
copyFileSync(characterPath, join(best, "character.md"));
copyFileSync(stylePath, join(best, "style-learned.md"));
writeFileSync(
  join(dir, "darwin-scores.jsonl"),
  `${history.map((item) => JSON.stringify(item)).join("\n")}\n`,
  "utf8",
);

console.log(`\n最终：${currentScore.total} 分`);
