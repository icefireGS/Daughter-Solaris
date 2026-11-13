import { webSearch } from "../src/web.js";

const queries = [
  "TheShy 对韩国战队 胜率 统计",
  "NiKo 2026年 淘汰赛 数据 地图 KD",
  "卫戍协议 bilibili 视频 播放量",
];
for (const query of queries) {
  const result = await webSearch(query, 5);
  console.log("\n===", query, "ok:", result.ok, "hits:", result.hits.length, result.error ?? "");
  for (const hit of result.hits) console.log("-", hit.title, "|", hit.url, "|", hit.snippet.slice(0, 120));
}
