#!/usr/bin/env node
/**
 * 整家加密后直接传到百度网盘——**本机不留副本**。
 *
 *   node scripts/backup-upload.mjs
 *
 * 步骤：打包 → 加密 → 预创建 → 上传 → 确认 → 删临时文件
 * 临时文件在 %TEMP%，传完立刻删。
 */
import { execFileSync } from "node:child_process";
import { createCipheriv, randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { appendFileSync } from "node:fs";

/** 备份结果必须留痕——静默失败一整天没人看得见。 */
function record(entry) {
  try {
    appendFileSync(
      join(homedir(), "daughter", "log", "backup.ndjson"),
      JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n",
    );
  } catch {
    // 记不下来也没别的办法
  }
}
import { join } from "node:path";
import { encryptCredentials } from "./credentials.mjs";

const home = join(homedir(), "daughter");
const configPath = join(home, "standalone.json");
const config = JSON.parse(readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""));

const baidu = config.baidu ?? {};
if (!baidu.accessToken) {
  console.log("还没授权。先跑 node scripts/baidu-auth.mjs");
  process.exit(1);
}

const remoteDir = baidu.remoteDir ?? "/apps/daughter-backup";
const keyPath = join(homedir(), "daughter-backup-key.txt");
if (!existsSync(keyPath)) {
  console.log("缺密钥文件 ~/daughter-backup-key.txt");
  process.exit(1);
}
const key = Buffer.from(readFileSync(keyPath, "utf8").trim(), "hex");

// 0. 刷新凭据密文（和备份同一把密钥）
try {
  encryptCredentials();
} catch (error) {
  console.log(`凭据加密失败：${String(error).slice(0, 120)}`);
  process.exit(1);
}

// 1. 打包
const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
const zipPath = join(tmpdir(), `daughter-${stamp}.zip`);
execFileSync("powershell.exe", [
  "-NoProfile",
  "-Command",
  `Compress-Archive -Path '${home}\\*' -DestinationPath '${zipPath}' -Force`,
]);

// 2. 加密
const plain = readFileSync(zipPath);
unlinkSync(zipPath); // 明文立刻删
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", key, iv);
const body = Buffer.concat([cipher.update(plain), cipher.final()]);
const payload = Buffer.concat([Buffer.from("DGS1"), iv, cipher.getAuthTag(), body]);

const fileName = `daughter-${stamp}.enc`;
const remotePath = `${remoteDir}/${fileName}`;
const size = payload.length;
const md5 = createHash("md5").update(payload).digest("hex");

// 2.5 token 过期就自动续（access_token 30 天有效）
async function refreshToken() {
  const url =
    "https://openapi.baidu.com/oauth/2.0/token?grant_type=refresh_token" +
    `&refresh_token=${encodeURIComponent(baidu.refreshToken ?? "")}` +
    `&client_id=${encodeURIComponent(baidu.appKey)}` +
    `&client_secret=${encodeURIComponent(baidu.secretKey)}`;
  const response = await fetch(url);
  const body = await response.json();
  if (!body.access_token) return false;
  config.baidu = {
    ...baidu,
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? baidu.refreshToken,
  };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  baidu.accessToken = body.access_token;
  return true;
}

// 3. 预创建
const pre = await fetch(
  `https://pan.baidu.com/rest/2.0/xpan/file?method=precreate&access_token=${encodeURIComponent(baidu.accessToken)}`,
  {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      path: remotePath,
      size: String(size),
      isdir: "0",
      autoinit: "1",
      rtype: "3",
      block_list: JSON.stringify([md5]),
    }),
  },
).then((r) => r.json());

if (pre.errno !== 0 && pre.errno !== 3 && pre.errno !== 10) {
  record({ ok: false, stage: "precreate", errno: pre.errno, message: pre.errmsg ?? "" });
  console.log(`预创建失败：${pre.errno} ${pre.errmsg ?? ""}`);
  process.exit(1);
}
if (pre.errno === 3) {
  console.log("网盘上已经有同一时间戳的文件了，跳过这次。");
  process.exit(0);
}

const uploadId = pre.uploadid;

// 4. 上传
const form = new FormData();
form.append("file", new Blob([payload]), fileName);
const uploadResponse = await fetch(
  `https://d.pcs.baidu.com/rest/2.0/pcs/superfile2?method=upload&access_token=${encodeURIComponent(baidu.accessToken)}` +
    `&type=tmpfile&path=${encodeURIComponent(remotePath)}&uploadid=${encodeURIComponent(uploadId)}&partseq=0`,
  { method: "POST", body: form },
);
const uploaded = await uploadResponse.json();

if (uploaded.md5 === undefined) {
  record({ ok: false, stage: "upload", message: JSON.stringify(uploaded).slice(0, 160) });
  console.log(`上传失败：${JSON.stringify(uploaded).slice(0, 160)}`);
  process.exit(1);
}

// 5. 确认
const create = await fetch(
  `https://pan.baidu.com/rest/2.0/xpan/file?method=create&access_token=${encodeURIComponent(baidu.accessToken)}`,
  {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      path: remotePath,
      size: String(size),
      isdir: "0",
      rtype: "3",
      block_list: JSON.stringify([md5]),
      uploadid: uploadId,
    }),
  },
).then((r) => r.json());

if (create.errno !== 0) {
  record({ ok: false, stage: "create", errno: create.errno, message: create.errmsg ?? "" });
  console.log(`确认失败：${create.errno} ${create.errmsg ?? ""}`);
  process.exit(1);
}

record({ ok: true, file: remotePath, size });
console.log(`备份完成：${remotePath}`);
console.log(`  ${(size / 1024).toFixed(0)} KB，本机没有留任何副本。`);
