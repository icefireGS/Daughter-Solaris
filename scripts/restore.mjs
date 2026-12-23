#!/usr/bin/env node
/**
 * 从网盘上的加密备份恢复。
 *
 *   node scripts/restore.mjs                 列出有哪些备份
 *   node scripts/restore.mjs latest --to D:\tmp\restore
 *   node scripts/restore.mjs daughter-20261108-1923.enc --to D:\tmp\restore
 *   node scripts/restore.mjs latest --to C:\Users\USER\daughter --force
 *
 * **默认绝不覆盖她现在的家**：不给 --to 就解到临时目录。
 * 真要覆盖必须同时给 --to <家目录> 和 --force。
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, renameSync, mkdtempSync } from "node:fs";
import { createDecipheriv, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, resolve, relative, isAbsolute } from "node:path";
import { cloud } from "./backup-cloud.mjs";
import { homedir, tmpdir } from "node:os";

const args = process.argv.slice(2);
const want = args.find((a,i) => !a.startsWith("--") && args[i-1] !== "--to") ?? (args.length === 0 ? "" : "latest");
const toIndex = args.indexOf("--to");
const target = toIndex >= 0 ? args[toIndex + 1] : null;
const force = args.includes("--force");
/** 换电脑/换家：解到新家，写迁移记录，不改动现在的家。 */
const migrate = args.includes("--migrate");

const home = join(homedir(), "daughter");
const {dir:DIR, token:accessToken}=await cloud();
const token=encodeURIComponent(accessToken);
// 1. 列备份
const list = await (
  await fetch(
    `https://pan.baidu.com/rest/2.0/xpan/file?method=list&access_token=${token}&dir=${encodeURIComponent(DIR)}&order=time&desc=1&limit=50`,
  )
).json();
if(list.errno!==0) throw Error("list failed "+Number(list.errno));
const files = (list.list ?? []).filter((f) => f.server_filename.endsWith(".enc"));

if (want === "") {
  console.log(`网盘上有 ${files.length} 份备份：\n`);
  for (const f of files) {
    console.log(`  ${f.server_filename}  ${(f.size / 1024).toFixed(0)} KB  ${new Date(f.server_mtime * 1000).toLocaleString("zh-CN")}`);
  }
  console.log("\n选一份：node scripts/restore.mjs <文件名|latest> --to <目录>");
  process.exit(0);
}

const chosen = want === "latest" ? files[0] : files.find((f) => f.server_filename === want);
if (!chosen) {
  console.log(`没找到 ${want}。跑一次不带参数可以看列表。`);
  process.exit(1);
}

// 2. 下载
const meta = await (
  await fetch(
    `https://pan.baidu.com/rest/2.0/xpan/multimedia?method=filemetas&access_token=${token}&fsids=%5B${chosen.fs_id}%5D&dlink=1`,
  )
).json();
const dlink = meta?.list?.[0]?.dlink;
if (!dlink) {
  console.log("拿不到下载链接。");
  process.exit(1);
}

const response = await fetch(`${dlink}&access_token=${token}`, {
  headers: { "user-agent": "pan.baidu.com" },
});
if(!response.ok) throw Error("download HTTP "+response.status);
const raw = Buffer.from(await response.arrayBuffer());
if(raw.length!==Number(chosen.size))throw Error("下载长度不符");
console.log("SHA256",createHash("sha256").update(raw).digest("hex"));
console.log(`下载 ${chosen.server_filename}：${(raw.length / 1024).toFixed(0)} KB`);

// 3. 解密
const keyPath = join(homedir(), "daughter-backup-key.txt");
if (!existsSync(keyPath)) {
  console.log("找不到密钥文件 ~/daughter-backup-key.txt，解不开。");
  process.exit(1);
}
const key = Buffer.from(readFileSync(keyPath, "utf8").trim(), "hex");

if (raw.subarray(0, 4).toString() !== "DGS1") {
  console.log("文件头不对，不是这份备份。");
  process.exit(1);
}

const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
decipher.setAuthTag(raw.subarray(16, 32));
let zip;
try {
  zip = Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]);
} catch {
  console.log("解密失败——密钥不对，或者文件坏了。");
  process.exit(1);
}
console.log(`解密成功：${(zip.length / 1024).toFixed(0)} KB`);

// 4. 解到哪
const dest=resolve(target ?? join(tmpdir(),"daughter-restore-"+Date.now()));
const same=relative(home,dest)==="";
const inside=(base,path)=>{
  const rel=relative(base,path);
  return rel!=="" && !rel.startsWith("..") && !isAbsolute(rel);
};
if(inside(home,dest)||inside(dest,home)|| (same && (!force||migrate))) throw Error("禁止覆盖运行目录或其父子目录");
if(migrate&&!target)throw Error("换家需要 --to");
if(!same&&existsSync(dest)&&readdirSync(dest).length)throw Error("请使用空目录");
const temp=mkdtempSync(join(tmpdir(),"solaris-restore-"));
const zipPath=join(temp,"backup.zip");
const stage=same?home+"-staging-"+Date.now():dest;
mkdirSync(stage,{recursive:true});
try {
  writeFileSync(zipPath,zip);
  execFileSync("tar.exe",["-xf",zipPath,"-C",stage],{windowsHide:true});
  for(const f of ["core.md","memory/events.ndjson","state.json"])
    if(!existsSync(join(stage,f)))throw Error("缺少 "+f);
} finally {rmSync(temp,{recursive:true,force:true});}
// 仅离线 --force 允许换家。旧家整体保留，切换失败就回滚。
if(same){
  const aside=home+"-before-restore-"+Date.now();
  renameSync(home,aside);
  try{renameSync(stage,home);}catch(e){renameSync(aside,home);throw e;}
  console.log("原来的家备份到",aside);
}
// 6. 报告
const count = (p) => (existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).length : 0);
console.log(`\n恢复到：${dest}`);
console.log(`  记忆条数：${count(join(dest, "memory", "events.ndjson"))}`);
console.log(`  core.md： ${existsSync(join(dest, "core.md")) ? "在" : "缺"}`);
console.log(`  日记：   ${existsSync(join(dest, "memory", "diary")) ? readdirSync(join(dest, "memory", "diary")).length + " 篇" : "无"}`);
console.log(`  周记：   ${existsSync(join(dest, "memory", "weekly")) ? readdirSync(join(dest, "memory", "weekly")).length + " 篇" : "无"}`);
console.log(`  笔记：   ${existsSync(join(dest, "memory", "notes")) ? readdirSync(join(dest, "memory", "notes")).length + " 份" : "无"}`);
console.log(`  原则：   ${existsSync(join(dest, "memory", "principles.md")) ? "在" : "缺"}`);
console.log(`  习惯：   ${existsSync(join(dest, "memory", "habits.md")) ? "在" : "缺"}`);
console.log(`  重要：   ${existsSync(join(dest, "memory", "important.md")) ? "在" : "缺"}`);
// 7. 换家：写一份记录，说明这家是从哪来的
if (migrate) {
  writeFileSync(
    join(dest, "migrated.json"),
    `${JSON.stringify(
      {
        from: chosen.server_filename,
        at: new Date().toISOString(),
        memories: count(join(dest, "memory", "events.ndjson")),
        diaries: existsSync(join(dest, "memory", "diary")) ? readdirSync(join(dest, "memory", "diary")).length : 0,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  console.log("\n迁移完成。接下来两件事：");
  console.log("  1. 在新电脑上填 standalone.json 的 llm / embedding / qdrant");
  console.log("  2. 跑 pnpm memory:index --full 和 pnpm memory:index:docs --full 重建云端向量索引（原文都在本地，重算一遍就行）");
} else if (dest !== home) {
  console.log("\n没有动她现在的家。确认没问题后，再手动搬过去。");
}
