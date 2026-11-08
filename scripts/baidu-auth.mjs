#!/usr/bin/env node
/**
 * 百度网盘的授权（只做一次）。
 *
 *   node scripts/baidu-auth.mjs
 *
 * 会打一个链接和一个码。你打开链接、确认授权，脚本就把 token 存下来。
 * token 存在 ~/daughter/standalone.json 的 baidu 段——和 AppSecret 放一起，都在本机。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = join(homedir(), "daughter");
const configPath = join(home, "standalone.json");
const config = JSON.parse(readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""));

const baidu = config.baidu ?? {};
if (!baidu.appKey || !baidu.secretKey) {
  console.log("standalone.json 里缺 baidu.appKey / baidu.secretKey。");
  process.exit(1);
}

const codeResponse = await fetch(
  `https://openapi.baidu.com/oauth/2.0/device/code?response_type=device_code` +
    `&client_id=${encodeURIComponent(baidu.appKey)}` +
    `&scope=${encodeURIComponent("basic,netdisk")}`,
);
const codeBody = await codeResponse.json();

if (!codeBody.device_code) {
  console.log("申请授权码失败：", JSON.stringify(codeBody).slice(0, 200));
  process.exit(1);
}

const verify = `${codeBody.verification_url}?user_code=${encodeURIComponent(codeBody.user_code)}`;
console.log("\n用浏览器打开这个链接，确认授权：\n");
console.log(`  ${verify}\n`);
console.log(`（码：${codeBody.user_code}）`);
console.log("\n等你点确认……");

const interval = Math.max(5, Number(codeBody.interval ?? 5)) * 1000;
const deadline = Date.now() + Math.min(600, Number(codeBody.expires_in ?? 600)) * 1000;

while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, interval));

  const tokenResponse = await fetch(
    `https://openapi.baidu.com/oauth/2.0/token?grant_type=device_token` +
      `&code=${encodeURIComponent(codeBody.device_code)}` +
      `&client_id=${encodeURIComponent(baidu.appKey)}` +
      `&client_secret=${encodeURIComponent(baidu.secretKey)}`,
  );
  const tokenBody = await tokenResponse.json();

  if (tokenBody.access_token) {
    config.baidu = {
      ...baidu,
      accessToken: tokenBody.access_token,
      refreshToken: tokenBody.refresh_token,
      expiresAt: new Date(Date.now() + Number(tokenBody.expires_in ?? 2592000) * 1000).toISOString(),
    };
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    console.log(`\n授权成功，token 已存到 ${configPath}`);
    process.exit(0);
  }

  if (tokenBody.error === "authorization_pending" || tokenBody.error === "authorization_waiting") {
    continue;
  }

  console.log(`\n授权没成：${tokenBody.error_description ?? tokenBody.error ?? "未知"}`);
  process.exit(1);
}

console.log("\n等太久，超时了。重跑一次。");
