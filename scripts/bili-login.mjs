#!/usr/bin/env node
/**
 * 给她登录一个 B站 账号。
 *
 *   pnpm bili:login
 *
 * 终端里出一张二维码，用手机 B站 扫（**建议用它自己的小号，不要用你自己的**）。
 * 扫完 cookie 存到 ~/daughter/bili-cookie.json，只在本机。
 *
 * 登录之后，她的首页推荐就是按"这个号刷过什么"推的——
 * 她刷得越多，越像她。不登录就永远是大众首页。
 */
import { homedir } from "node:os";
import { join } from "node:path";
import qrcode from "qrcode";
import { generateQrLogin, pollQrLogin, saveCookie } from "@daughter/senses";

const path = join(homedir(), "daughter", "bili-cookie.json");

const session = await generateQrLogin();
if (session === null) {
  console.log("二维码生成失败——网络不通，或者 B站 那边在维护。");
  process.exit(1);
}

console.log("\n用手机 B站 扫这张码（建议用她自己的小号）：\n");
console.log(
  await qrcode.toString(session.url, { type: "terminal", small: true, errorCorrectionLevel: "M" }),
);

const started = Date.now();
let lastMessage = "";

while (Date.now() - started < 3 * 60_000) {
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const poll = await pollQrLogin(session.key);

  if (poll.message !== lastMessage) {
    lastMessage = poll.message;
    if (poll.message !== "") console.log(`  ${poll.message}`);
  }

  if (poll.code === 0) {
    if (poll.cookie === undefined) {
      console.log("登录成功，但没拿到 cookie——奇怪，重试一次。");
      process.exit(1);
    }
    saveCookie(path, { cookie: poll.cookie, at: new Date().toISOString() });
    console.log(`\n好了。cookie 存在 ${path}`);
    console.log("（这个文件别提交、别发出去。她那边的首页从现在起会按她的号推。）");
    process.exit(0);
  }

  if (poll.code === 86038) {
    console.log("\n码过期了，重跑一次 `pnpm bili:login`。");
    process.exit(1);
  }
}

console.log("\n等了三分钟没扫，先不登了。想登就再跑一次。");
process.exit(1);
