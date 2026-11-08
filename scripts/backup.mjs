#!/usr/bin/env node
/**
 * 把她整个家加密打包，扔进网盘同步目录。
 *
 *   node scripts/backup.mjs
 *
 * 流程：打包 → AES-256-GCM 加密 → 放进网盘同步文件夹 → 留最近 14 份
 *
 * 密钥在 ~/daughter-backup-key.txt，**这个文件丢了，备份就永远打不开**。
 * 请把它抄一份到别的地方（纸质/密码管理器）。
 *
 * 不加 --upload：网盘客户端自己会把同步目录传上去，我们不碰它的接口。
 */
import { execFileSync } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const home = join(homedir(), "daughter");
const config = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));

const target =
  config.backup?.dir ?? join(homedir(), "BaiduNetdiskWorkspace", "daughter-backup");
const keep = Number(config.backup?.keep ?? 14);
const keyPath = join(homedir(), "daughter-backup-key.txt");

mkdirSync(target, { recursive: true });

// 密钥：第一次跑就生成，之后一直用它
if (!existsSync(keyPath)) {
  writeFileSync(keyPath, `${randomBytes(32).toString("hex")}\n`, "utf8");
  console.log(`首次备份，已生成密钥：${keyPath}`);
  console.log("⚠️ 把这个文件抄到别处。它丢了，备份永远打不开。");
}

const key = Buffer.from(readFileSync(keyPath, "utf8").trim(), "hex");
if (key.length !== 32) {
  console.log("密钥文件坏了（不是 64 位十六进制）。");
  process.exit(1);
}

// 打包
const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const stamp = [
  `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
  `${pad(now.getHours())}${pad(now.getMinutes())}`,
].join("-");
const zipPath = join(tmpdir(), `daughter-${stamp}.zip`);

execFileSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-Command",
    `Compress-Archive -Path '${home}\\*' -DestinationPath '${zipPath}' -Force`,
  ],
  { stdio: "pipe" },
);

// 加密
const plain = readFileSync(zipPath);
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", key, iv);
const body = Buffer.concat([cipher.update(plain), cipher.final()]);
const tag = cipher.getAuthTag();

// 文件头：magic + iv + tag + 密文
const out = Buffer.concat([Buffer.from("DGS1"), iv, tag, body]);
const outPath = join(target, `daughter-${stamp}.enc`);
writeFileSync(outPath, out);

console.log(`备份完成：${outPath}`);
console.log(`  原始 ${(plain.length / 1024).toFixed(0)} KB → 加密后 ${(out.length / 1024).toFixed(0)} KB`);

// 只留最近 N 份
const all = readdirSync(target)
  .filter((name) => name.startsWith("daughter-") && name.endsWith(".enc"))
  .map((name) => ({ name, at: statSync(join(target, name)).mtimeMs }))
  .sort((a, b) => b.at - a.at);

for (const old of all.slice(keep)) {
  unlinkSync(join(target, old.name));
  console.log(`  清掉旧的：${old.name}`);
}

console.log(`目录里现在有 ${Math.min(all.length, keep)} 份。网盘客户端会自己同步上去。`);
