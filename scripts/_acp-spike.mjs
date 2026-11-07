// 一次性验证：能不能用 stdio JSON-RPC 驱动 dsh --profile acp。
// 不做任何抽象，先把流程跑通。
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const EXE = "D:/DSH/DeepSeek Harness.exe";
const BIN =
  "D:/DSH/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";

const cfg = JSON.parse(
  readFileSync(join(process.env.USERPROFILE, "daughter", "standalone.json"), "utf8").replace(/^﻿/, ""),
);

const child = spawn(EXE, [BIN, "--profile", "acp"], {
  stdio: ["pipe", "pipe", "pipe"],
  // 用她自己的 key —— DSH 只是工具，不该花 DSH 的额度
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", DEEPSEEK_API_KEY: cfg.llm.apiKey },
  windowsHide: true,
});

let nextId = 1;
const pending = new Map();

const send = (payload) => {
  child.stdin.write(JSON.stringify(payload) + "\n");
};

const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, method });
    send({ jsonrpc: "2.0", id, method, params });
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`超时: ${method}`));
      }
    }, 60_000);
  });

const updates = [];

let buffer = "";
child.stdout.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line === "") continue;

    let message;
    try {
      message = JSON.parse(line);
    } catch {
      console.log("[非 JSON 输出]", line.slice(0, 120));
      continue;
    }

    if (message.id !== undefined && pending.has(message.id)) {
      const { resolve, reject, method } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${JSON.stringify(message.error)}`));
      else resolve(message.result);
      continue;
    }

    // 服务端 → 客户端的请求（比如要权限）
    if (message.method === "session/request_permission") {
      console.log("[要权限]", JSON.stringify(message.params).slice(0, 200));
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: { outcome: { outcome: "selected", optionId: message.params.options[0].optionId } },
      });
      continue;
    }

    if (message.method === "session/update") {
      updates.push(message.params);
      const update = message.params?.update ?? {};
      if (update.sessionUpdate === "agent_message_chunk") {
        const text = update.content?.text ?? "";
        if (text) process.stdout.write(text);
      } else if (update.sessionUpdate === "tool_call") {
        console.log(`\n[工具] ${update.title ?? update.toolName ?? "?"}`);
      }
      continue;
    }

    if (message.method !== undefined) {
      console.log("[其他通知]", message.method);
    }
  }
});

child.stderr.on("data", (chunk) => {
  const text = chunk.toString("utf8").trim();
  if (text !== "") console.log("[stderr]", text.slice(0, 200));
});

child.on("exit", (code) => console.log(`\n[退出] code=${code}`));

const main = async () => {
  const init = await request("initialize", {
    protocolVersion: 1,
    clientCapabilities: {},
  });
  console.log("[initialize] ok, 协议版本:", init?.protocolVersion);

  const session = await request("session/new", {
    cwd: "D:/Daughter-Solaris",
    mcpServers: [],
  });
  const sessionId = session?.sessionId;
  console.log("[session/new]", sessionId);
  console.log("[配置项]", JSON.stringify(session?.configOptions ?? null).slice(0, 300));

  console.log("\n--- 让她用工具 ---");
  const result = await request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "用你的工具列一下 D:/Daughter-Solaris 目录下有几个 packages 子目录，只回数字。" }],
  });
  console.log("\n[stopReason]", result?.stopReason);
  console.log("[updates]", updates.length);

  await request("session/close", { sessionId }).catch(() => undefined);
};

main()
  .catch((error) => console.log("[失败]", error.message))
  .finally(() => {
    child.stdin.end();
    setTimeout(() => process.exit(0), 1000);
  });
