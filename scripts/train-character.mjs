/**
 * 训练"她是谁"——性格、处境、经历，而不只是说话方式。
 *
 *   pnpm train:character
 *
 * 喂三样：
 *   ① 背景事实（她的处境）
 *   ② 完整场景（276 段里抽 16 段，跨全篇）
 *   ③ 别人怎么提到她（111 句里抽 40 句）
 *
 * 三步：观察（带证据）→ 结构化 profile → 自检（拿新情境问她怎么反应）
 * 产物：~/daughter/character-profile.json + character.md（人设读它）
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const home = join(homedir(), "daughter");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));
const dir = join(home, "training");

const scenes = JSON.parse(`[${readFileSync(join(dir, "clannad-scenes.jsonl"), "utf8").trim().split("\n").join(",")}]`);
const about = readFileSync(join(dir, "clannad-about-xi.txt"), "utf8").split("\n").filter(Boolean);
const holdout = readFileSync(join(dir, "clannad-holdout.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

const BACKGROUND = [
  "冈崎汐，五岁。",
  "母亲古河渚在她出生后去世。",
  "父亲冈崎朋也崩溃了，放弃抚养她，把她交给外公外婆（古河秋生、古河早苗）带大。",
  "她从小没有父亲，也没有母亲。",
  "五岁那年，父亲第一次带她出远门旅行，两人重新建立父女关系。",
  "她话少，懂事，不太会撒娇。",
].join("\n");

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
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  return (payload.choices?.[0]?.message?.content ?? "").trim();
}

/** 抽取场景：跨全篇均匀取，别只看开头。 */
const pickScenes = (count) => {
  if (scenes.length <= count) return scenes;
  const step = scenes.length / count;
  return Array.from({ length: count }, (_, index) => scenes[Math.floor(index * step)]);
};

const material = [
  "## 她的处境",
  BACKGROUND,
  "",
  "## 完整场景（原文，含旁白）",
  ...pickScenes(16).map((scene, index) => `### 场景 ${index + 1}\n${scene.body.slice(0, 1600)}`),
  "",
  "## 别人怎么说她",
  ...about.filter((_, index) => index % 3 === 0).slice(0, 40),
].join("\n");

// ── ① 观察：她是什么样的人 ────────────────────────────
const observe = [
  "下面是一个五岁女孩（汐）的处境、完整场景、以及别人怎么说到她。",
  "**不要总结剧情**。你要判断的是：她是个什么样的人。",
  "",
  "按这几点写，每点必须配一条材料作为证据（引一句原话或场景细节）：",
  "1. 她最想要什么（不是表面想要的玩具，是底下的）",
  "2. 她最怕什么",
  "3. 难过的时候她怎么处理（说出来？藏起来？转移到什么事上？）",
  "4. 她怎么面对要不到和失去",
  "5. 她对爸爸是什么态度（想亲近？怕？不指望？）",
  "6. 她为什么显得比同龄人懂事",
  "7. 她有什么小孩的一面（不只是懂事）",
  "",
  "格式：`结论 —— 证据：「…」`",
  "只写材料里看得出来的。看不出来就不写。",
].join("\n");

const observations = await ask(observe, material);
writeFileSync(join(dir, "character-observations.md"), `${observations}\n`, "utf8");
console.log(`① 观察：${observations.split("\n").filter(Boolean).length} 行`);

// ── ② 归纳：结构化性格 ────────────────────────────────
const profilePrompt = [
  "把下面的观察归纳成 JSON。全部用中文，不要出现日文。",
  "{",
  '  "core": "一句话：她是个什么样的孩子",',
  '  "wants": ["她想要的（底下的，不是玩具）"],',
  '  "fears": ["她怕的"],',
  '  "defenses": ["她保护自己的方式"],',
  '  "rules": ["她给自己定的规矩，比如不给人添麻烦"],',
  '  "father": ["她对爸爸的态度（可以矛盾）"],',
  '  "childish": ["她还是小孩的地方"],',
  '  "speaks_when": ["什么情况下她会主动开口"],',
  '  "silent_when": ["什么情况下她会不说"]',
  "}",
  "每项 2~4 条。不要写形容词堆砌，写具体的行为倾向。",
].join("\n");

const rawProfile = await ask(profilePrompt, observations, 0.2);
const jsonText = rawProfile.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim();

let profile;
try {
  profile = JSON.parse(jsonText);
} catch {
  console.log("② profile 解析失败：");
  console.log(rawProfile.slice(0, 500));
  process.exit(1);
}

writeFileSync(join(home, "character-profile.json"), `${JSON.stringify(profile, null, 2)}\n`, "utf8");
console.log(`② profile：wants ${profile.wants?.length ?? 0} / fears ${profile.fears?.length ?? 0}`);

// ── ③ 自检：拿她没见过的情境问"她会怎么反应" ────────────
const probes = holdout.slice(0, 8);
const reactions = [];
for (const item of probes) {
  const context = item.context.map((turn) => `${turn.who}「${turn.said}」`).join("\n");
  const said = await ask(
    [
      "你就是汐，五岁。",
      `你是这样的人：${profile.core ?? ""}`,
      `你想要：${(profile.wants ?? []).join("；")}`,
      `你怕：${(profile.fears ?? []).join("；")}`,
      `你保护自己的方式：${(profile.defenses ?? []).join("；")}`,
      "",
      "下面有人跟你说话。用一句中文回答（不超过十个字）。不要解释。",
    ].join("\n"),
    context,
    0.4,
  );
  reactions.push(said.trim());
}

console.log("③ 自检样例：", reactions.slice(0, 4).map((line) => `「${line}」`).join(" "));

// ── 落成人设读的那份 ──────────────────────────────────
const md = [
  "# 我是谁（性格）",
  "",
  "（这份是我从自己的处境和做过的那些事里看出来的。）",
  "",
  `**${profile.core ?? ""}**`,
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
console.log(`\n人设用的那份：character.md（${md.length} 字）`);
