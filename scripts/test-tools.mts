/** 八工具全量验证（幂等）：用日志判断她到底调了没有。 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = join(homedir(), "daughter");
const read = (p: string): string => (existsSync(join(home, p)) ? readFileSync(join(home, p), "utf8") : "");

const lastCalls = (): { called: string[]; raw: string } => {
  const lines = read("log/senses.ndjson").trim().split("\n").filter((l) => l.includes("tools-turn-web"));
  const last = lines[lines.length - 1];
  if (last === undefined) return { called: [], raw: "" };
  const parsed = JSON.parse(last) as { called?: string[]; raw?: string };
  return { called: parsed.called ?? [], raw: parsed.raw ?? "" };
};

const say = async (text: string): Promise<string> => {
  const response = await fetch("http://127.0.0.1:8788/say", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, test: true }),
  });
  const data = (await response.json()) as { reply?: string; why?: string };
  return String(data.reply ?? data.why ?? "");
};

const tag = Date.now().toString().slice(-4);
const cases: Array<{ tool: string; text: string; expectCall: boolean }> = [
  { tool: "remember", text: `记住：酱油在第二层柜子（${tag}）`, expectCall: true },
  { tool: "want", text: "我想要一只会叫的小猫", expectCall: true },
  { tool: "set_call", text: `以后叫我老豆${tag}`, expectCall: true },
  { tool: "set_relation", text: "我认你是我爸", expectCall: true },
  { tool: "recall", text: "你还记得你看过影之刃零的什么视频吗？", expectCall: true },
  { tool: "look", text: "B站有什么好玩的", expectCall: true },
  { tool: "send_sticker", text: "发个表情给我看看", expectCall: true },
];

console.log(`表情库: ${readdirSync(join(home, "stickers")).join("、")}\n`);

for (const item of cases) {
  const reply = await say(item.text);
  await new Promise((r) => setTimeout(r, 1500));
  const { called, raw } = lastCalls();
  const calledOk = called.includes(item.tool);
  const skipped = called.length === 0;
  const verdict = calledOk ? "✓ 调用了" : skipped ? "✗ 没调用（她选择不用）" : `✗ 调了别的: ${called.join(",")}`;
  console.log(`${item.tool.padEnd(13)} ${verdict.padEnd(22)} 回: ${(reply || raw).slice(0, 36).replace(/\n/g, " / ")}`);
}

const senses = read("log/senses.ndjson").trim().split("\n").slice(-30).join("\n");
const seen = ["call-changed", "relation-set", "sticker-sent", "sticker-missing"].filter((k) => senses.includes(k));
console.log("\n副作用日志:", seen.join("、") || "(无)");
console.log("save_sticker: ⚠ 需要 QQ 发图验证（网页窗没有图）");
