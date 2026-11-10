/**
 * 演练：陌生人说"我是老王"，她记不记关系。
 *
 * 不经过 QQ（没有第二个账号），直接走 converse——
 * 跟真有人进来是同一条处理路径。
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { nodeFileSystem } from "@daughter/state";
import { createHttpLlm } from "@daughter/llm";
import { converse, ensurePerson, readEntities } from "../src/index.js";

const homeDir = join(homedir(), "daughter");
const fs = nodeFileSystem;
const config = JSON.parse(
  readFileSync(join(homeDir, "standalone.json"), "utf8").replace(/^\uFEFF/, ""),
);

const llm = createHttpLlm({
  model: config.llm.model,
  baseUrl: config.llm.baseUrl,
  apiKey: config.llm.apiKey,
  ...(config.llm.reasoningEffort === undefined ? {} : { reasoningEffort: config.llm.reasoningEffort }),
} as never);

const qq = "900000001";

// ① 一个人出现了（她只看得到昵称）
await ensurePerson(fs, homeDir, { qq, nickname: "陌生人" }, new Date());

// ② 她说：你是谁？他答：我是老王
const answer = await converse(fs, {
  homeDir,
  llm,
  input: {
    text: "我是老王",
    thread: `qq:${qq}`,
    person: { name: "陌生人", relation: "stranger" },
    source: "foreign",
  },
  persist: true,
});

console.log("她回:", JSON.stringify(answer.reply));

// ③ 看她记了什么
const people = await readEntities(fs, homeDir);
const found = people.find((item) => item.identity?.qq === qq);
console.log(
  JSON.stringify(
    {
      preferred: found?.preferred,
      saidNames: found?.identity?.saidNames ?? [],
      relations: found?.relations ?? [],
      claims: found?.claims ?? [],
    },
    null,
    2,
  ),
);
