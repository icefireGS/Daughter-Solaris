/**
 * 采样：从 B站 的短片段/台词集里取字幕和几帧画面。
 *
 *   tsx scripts/sample-clannad.ts [关键词]
 *
 * 只取**短片段和台词集**，不碰正片整集；结果存在本地 training 目录，
 * 不上传、不传播。
 */
import { loadCookie } from "../src/login.js";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  fetchVideo,
  fetchSubtitle,
  fetchFrames,
  searchVideos,
  useCookie,
  type BiliVideo,
} from "../src/bilibili.js";

// 用她自己的 cookie（B站 搜索和字幕都要登录态）
const cookie = loadCookie(join(homedir(), "daughter", "bili-cookie.json"));
if (cookie !== null) useCookie(cookie.cookie);

const keyword = process.argv[2] ?? "CLANNAD 汐 台词";
const outDir = join(homedir(), "daughter", "training", "clannad");
mkdirSync(outDir, { recursive: true });

const found = await searchVideos(keyword, { limit: 12 });
if (!found.ok) {
  console.log("搜不到：", found.why);
  process.exit(1);
}

console.log(`搜到 ${found.videos.length} 条，开始筛（只要 10 分钟以内、有字幕的）：\n`);

const picked: BiliVideo[] = [];
for (const video of found.videos) {
  const detail = await fetchVideo(video.bvid);
  if (detail === null) continue;
  if (detail.duration > 10 * 60) continue;

  const subtitle = await fetchSubtitle(video.bvid);
  if (!subtitle.ok || subtitle.lines.length < 5) continue;

  picked.push(detail);
  console.log(`✓ ${detail.title.slice(0, 36)}  ${subtitle.lines.length} 行字幕`);

  const text = subtitle.lines.map((line) => line.text).join("\n");
  writeFileSync(join(outDir, `${video.bvid}.txt`), `${detail.title}\n${video.bvid}\n\n${text}\n`, "utf8");

  const frames = await fetchFrames(video.bvid, { count: 3 });
  if (frames.ok) {
    frames.frames.forEach((frame, index) => {
      writeFileSync(join(outDir, `${video.bvid}-${index + 1}.jpg`), Buffer.from(frame, "base64"));
    });
  }

  if (picked.length >= 5) break;
}

writeFileSync(
  join(outDir, "index.json"),
  `${JSON.stringify(
    picked.map((video) => ({ bvid: video.bvid, title: video.title, duration: video.duration })),
    null,
    2,
  )}\n`,
  "utf8",
);

console.log(`\n取了 ${picked.length} 条，存在 ${outDir}`);
