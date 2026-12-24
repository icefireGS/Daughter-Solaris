/**
 * 量一下她现在的人设有多大（不调模型、不写盘）。
 *
 * 用真实的家：core / style / principles / state / 最近的事件。
 * 输出：按块拆分的大小 + 离 6000 还有多少。
 */
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { renderPersona, recall, toCandidates, personOf } from "../packages/core/src/index.ts";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
const read = (name: string): string =>
  existsSync(join(home, name)) ? readFileSync(join(home, name), "utf8") : "";

const core = read("core.md");
const style = read("style.md");
const principles = read("principles.md")
  .split("\n")
  .map((line) => line.replace(/^[-*]\s*/, "").trim())
  .filter((line) => line !== "")
  .slice(-4);

const state = JSON.parse(read("state.json"));

const events = read("memory/events.ndjson")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line));

const turns = events
  .filter((event) => event.type === "turn" && event.data?.text)
  .map((event) => ({
    id: event.id,
    ts: event.ts,
    role: event.data.role,
    text: event.data.text,
    thread: event.thread ?? "",
    ...(event.data.mood === undefined ? {} : { mood: event.data.mood }),
  }));

const { qqOwnerId } = JSON.parse(read("private-identity.json"));
if (!qqOwnerId) throw new Error("Missing local owner binding");
const thread = "qq:" + qqOwnerId;
const person = personOf(thread);
const mine = turns.filter((turn) => personOf(turn.thread || thread) === person);
const history = mine.slice(-6);

const recalled = recall(
  "爸今天在做什么",
  toCandidates(mine.slice(0, Math.max(0, mine.length - 6))),
  8,
  { now: new Date(), currentValence: state.mood.valence, person },
);

const persona = renderPersona({
  core,
  state,
  person: { name: "爸", relation: "father" },
  principles,
  ...(recalled.length === 0 ? {} : { memories: recalled }),
  ...(style.trim() === "" ? {} : { style }),
  warmth: state.relations_summary?.father?.warmth ?? 0.5,
});

const limit = 6000;
console.log("静态部分（字符）：");
console.log("  core.md        ", core.length);
console.log("  style.md       ", style.length);
console.log("  principles(4)  ", principles.join("").length);
console.log("  历史 6 轮      ", history.reduce((sum, turn) => sum + turn.text.length, 0));
console.log("  召回记忆       ", recalled.length, "条");
console.log("");
console.log("整份人设：", persona.length, "/", limit, `（${((persona.length / limit) * 100).toFixed(0)}%）`);
console.log("还能再长：", limit - persona.length, "字符");
console.log("");
console.log("超了会先掉什么：记忆（一条一条）→ 风格 → 场合 → 教学提示 → 关系 → 原则 → 此刻；核永不掉");
