#!/usr/bin/env node
/**
 * 把凭据加密成 credentials.enc，和备份用同一把密钥。
 *
 *   node scripts/credentials.mjs encrypt
 *   node scripts/credentials.mjs decrypt --to D:\tmp\standalone.json --force
 *
 * 格式和远程备份一致：DGS1 + iv + tag + AES-256-GCM 密文。
 * 明文永远留在本机；备份里只放密文。
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const home = join(homedir(), "daughter");
const keyPath = join(homedir(), "daughter-backup-key.txt");

export function readKey() {
  if (!existsSync(keyPath)) throw new Error("缺密钥文件 ~/daughter-backup-key.txt");
  const key = Buffer.from(readFileSync(keyPath, "utf8").trim(), "hex");
  if (key.length !== 32) throw new Error("密钥长度不对，要 32 字节（64 位十六进制）");
  return key;
}

export function encryptBuffer(plain, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from("DGS1"), iv, cipher.getAuthTag(), body]);
}

export function decryptBuffer(raw, key) {
  if (raw.subarray(0, 4).toString() !== "DGS1") throw new Error("文件头不对");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
  decipher.setAuthTag(raw.subarray(16, 32));
  return Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]);
}

export function encryptCredentials(sourcePath = join(home, "standalone.json"), targetPath = join(home, "credentials.enc")) {
  const key = readKey();
  const payload = encryptBuffer(readFileSync(sourcePath), key);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, payload);
  return { targetPath, bytes: payload.length };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
const args = process.argv.slice(2);
const command = args[0] ?? "";
if (!isMain) {
  // 被 backup-upload.mjs import 时只导出函数
} else if (command === "encrypt") {
  const result = encryptCredentials();
  console.log(`已加密：${result.targetPath}（${result.bytes} 字节）`);
} else if (command === "decrypt") {
  const toIndex = args.indexOf("--to");
  const target = toIndex >= 0 ? args[toIndex + 1] : join(home, "standalone.json");
  const force = args.includes("--force");
  if (existsSync(target) && !force) {
    console.log(`目标已存在：${target}。真要覆盖加 --force。`);
    process.exit(1);
  }
  const raw = readFileSync(join(home, "credentials.enc"));
  const plain = decryptBuffer(raw, readKey());
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, plain);
  console.log(`已解密：${target}`);
} else {
  console.log("用法：node scripts/credentials.mjs encrypt | decrypt [--to 路径] [--force]");
}
