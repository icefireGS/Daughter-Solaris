#!/usr/bin/env node
/**
 * 生成二维码 → 存成 PNG → 等你扫 → 存 cookie。
 *
 *   node scripts/bili-login-qr.mjs [--out <png>] [--timeout <秒>]
 *
 * 比终端二维码好扫：图可以直接打开看。
 */
import { homedir } from "node:os";
import { join } from "node:path";
import qrcode from "qrcode";
import { generateQrLogin, pollQrLogin, saveCookie } from "@daughter/senses";

const argv = process.argv.slice(2);
const outIndex = argv.indexOf("--out");
const out = outIndex >= 0 ? argv[outIndex + 1] : join(homedir(), "daughter", "bili-qr.png");
const timeoutIndex = argv.indexOf("--timeout");
const timeoutSec = timeoutIndex >= 0 ? Number(argv[timeoutIndex + 1]) : 300;

const session = await generateQrLogin();
if (session === null) {
  console.log("二维码生成失败（网络或 B站 那边）。");
  process.exit(1);
}

await qrcode.toFile(out, session.url, { width: 420, margin: 2 });
console.log(`二维码已保存: ${out}`);

const cookiePath = join(homedir(), "daughter", "bili-cookie.json");
const started = Date.now();
let last = "";

while (Date.now() - started < timeoutSec * 1000) {
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const poll = await pollQrLogin(session.key);

  if (poll.message !== "" && poll.message !== last) {
    last = poll.message;
    console.log(`  ${poll.message}`);
  }

  if (poll.code === 0 && poll.cookie !== undefined) {
    saveCookie(cookiePath, { cookie: poll.cookie, at: new Date().toISOString() });
    console.log(`登录成功，cookie 写在 ${cookiePath}`);
    process.exit(0);
  }

  if (poll.code === 86038) {
    console.log("二维码过期了，重跑一次。");
    process.exit(1);
  }
}

console.log("等太久没扫，先不登了。");
process.exit(1);
