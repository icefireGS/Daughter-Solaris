import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { zstdDecompressSync } from "node:zlib";

const dir = process.env.SOLARIS_SESSION_DIR;
if (!dir) throw new Error("Set SOLARIS_SESSION_DIR to the local session directory");
const ses = readdirSync(dir)[0]!;
const file = [dir, ses, "session.v4.jsonl.zstd"].join("\\");
const buf = readFileSync(file);

const starts: number[] = [];
for (let i = 0; i < buf.length - 4; i += 1) {
  if (buf[i] === 0x28 && buf[i + 1] === 0xb5 && buf[i + 2] === 0x2f && buf[i + 3] === 0xfd) starts.push(i);
}

let out = "";
for (let k = 0; k < starts.length; k += 1) {
  const end = k + 1 < starts.length ? starts[k + 1]! : buf.length;
  try {
    out += zstdDecompressSync(buf.subarray(starts[k]!, end)).toString("utf8");
  } catch {
    // 跳过坏帧
  }
}

const chunks: string[] = [];
for (const line of out.split("\n")) {
  if (line.trim() === "") continue;
  let event: any;
  try {
    event = JSON.parse(line);
  } catch {
    continue;
  }
  if (event.type !== "assistant/message") continue;
  const data = event.data ?? event;
  const content = data.message?.content;
  if (!Array.isArray(content)) continue;
  for (const part of content) {
    if (part?.type === "reasoning" && part.text) chunks.push(`=== turn ${data.turn} 思考 ===\n${part.text}`);
    if (part?.type === "text" && part.text) chunks.push(`>>> turn ${data.turn} 说: ${part.text}`);
  }
}

writeFileSync(String.raw`C:\temp\her-reasoning.txt`, chunks.join("\n\n"));
console.log("提取条目:", chunks.length, "字符:", chunks.join("").length);
