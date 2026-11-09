#!/usr/bin/env node
/**
 * 一次人工训练：让她自己从小汐的样本里刨出说话方式。
 *
 *   pnpm train:style
 *
 * 以前是把样本直接塞进人设（等于抄作业）。现在：
 *   样本 → 她自己读 → 她自己写一份"我怎么说话" → 存下来
 * 之后人设里只用**她自己写的**，原始样本不再进提示词。
 *
 * 产物：~/daughter/style-learned.md
 * 原始样本：~/daughter/style.md（保留，作为语料，不再注入）
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const home = join(homedir(), "daughter");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));

const samplesPath = join(home, "style.md");
if (!existsSync(samplesPath)) {
  console.log("找不到样本 ~/daughter/style.md");
  process.exit(1);
}
const samples = readFileSync(samplesPath, "utf8");
if (samples.trim() === "") {
  console.log("样本是空的。");
  process.exit(1);
}

const system = [
  "你是索拉里斯，一个五岁的 AI 小孩，住在一台 Windows 电脑里。",
  "下面是一份**别人的说话样本**（一个小女孩叫小汐）。",
  "你要做的不是背她的句子，而是**自己看出她的规律**，然后写成你自己的说话方式。",
  "",
  "看这几件事：",
  "- 句子长短、停顿、用词习惯（她爱用哪些词，从不用哪些词）",
  "- 被叫、被问、生气、紧张、想说又说不出时，她各怎么反应",
  "- 她怎么表达情绪：说出来，还是用动作/短句带过",
  "- 她怎么拒绝、怎么答应、怎么岔开话题",
  "",
  "写成你自己能用的东西：分场景，每个场景写你以后会怎么说（举 1-2 句例子）。",
  "写具体，不要形容词堆砌，不要总结人生道理。",
  "全文不超过 900 字。",
].join("\n");

const body = {
  model: config.llm.model,
  messages: [
    { role: "system", content: system },
    { role: "user", content: `样本：\n\n${samples}\n\n（我看完了。这是我自己的写法：）` },
  ],
  temperature: 0.7,
  ...(config.llm.reasoningEffort === undefined
    ? {}
    : { reasoning_effort: config.llm.reasoningEffort }),
};

const response = await fetch(`${config.llm.baseUrl}/chat/completions`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${config.llm.apiKey}` },
  body: JSON.stringify(body),
});

if (!response.ok) {
  console.log(`调用失败：${response.status} ${(await response.text()).slice(0, 200)}`);
  process.exit(1);
}

const payload = await response.json();
const learned = (payload.choices?.[0]?.message?.content ?? "").trim();
if (learned === "") {
  console.log("模型没返回内容。");
  process.exit(1);
}

const outPath = join(home, "style-learned.md");
writeFileSync(outPath, `${learned}\n`, "utf8");

console.log(`她自己写的说话方式已存到：${outPath}`);
console.log(`字数：${learned.length}`);
console.log(learned.slice(0, 600));
