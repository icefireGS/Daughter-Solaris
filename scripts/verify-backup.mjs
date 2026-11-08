import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from "node:fs";
import { createDecipheriv } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";

const home = join(homedir(), "daughter");
const cfg = JSON.parse(readFileSync(join(home, "standalone.json"), "utf8").replace(/^\uFEFF/, ""));
const token = encodeURIComponent(cfg.baidu.accessToken);

// 1. 列出并找到要验证的那份
const list = await (await fetch(`https://pan.baidu.com/rest/2.0/xpan/file?method=list&access_token=${token}&dir=${encodeURIComponent("/apps/daughter-backup")}&order=time&desc=1&limit=20`)).json();
const files = list.list ?? [];
const target = files.find((f) => f.server_filename.startsWith("daughter-20261108-1923"));
const dup = files.find((f) => f.server_filename.startsWith("daughter-20261108-1920"));
if (!target) { console.log("没找到文件"); process.exit(1); }

// 2. 拿下载链接
const meta = await (await fetch(`https://pan.baidu.com/rest/2.0/xpan/multimedia?method=filemetas&access_token=${token}&fsids=%5B${target.fs_id}%5D&dlink=1`)).json();
const dlink = meta?.list?.[0]?.dlink;
if (!dlink) { console.log("拿不到下载链接:", JSON.stringify(meta).slice(0, 160)); process.exit(1); }

// 3. 下载
const response = await fetch(`${dlink}&access_token=${token}`, { headers: { "user-agent": "pan.baidu.com" } });
const raw = Buffer.from(await response.arrayBuffer());
console.log("下载:", (raw.length / 1024).toFixed(0), "KB");

// 4. 解密
const key = Buffer.from(readFileSync(join(homedir(), "daughter-backup-key.txt"), "utf8").trim(), "hex");
if (raw.subarray(0, 4).toString() !== "DGS1") { console.log("文件头不对，不是我们的备份"); process.exit(1); }
const iv = raw.subarray(4, 16);
const tag = raw.subarray(16, 32);
const body = raw.subarray(32);
const decipher = createDecipheriv("aes-256-gcm", key, iv);
decipher.setAuthTag(tag);
const zip = Buffer.concat([decipher.update(body), decipher.final()]);
console.log("解密成功:", (zip.length / 1024).toFixed(0), "KB");

// 5. 解开看内容
const out = join(tmpdir(), `verify-${Date.now()}`);
mkdirSync(out, { recursive: true });
const zipPath = join(out, "backup.zip");
writeFileSync(zipPath, zip);
execFileSync("powershell.exe", ["-NoProfile", "-Command", `Expand-Archive -Path '${zipPath}' -DestinationPath '${out}\\x' -Force`]);

const restoredEvents = join(out, "x", "memory", "events.ndjson");
const nowEvents = join(home, "memory", "events.ndjson");
const count = (p) => (existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).length : -1);

console.log("\n比对：");
console.log("  备份里的记忆条数:", count(restoredEvents));
console.log("  现在的记忆条数:  ", count(nowEvents));
console.log("  备份里的文件:", readdirSync(join(out, "x")).join(", ").slice(0, 120));
console.log("  core.md 在:", existsSync(join(out, "x", "core.md")));
console.log("  日记篇数:", existsSync(join(out, "x", "diary")) ? readdirSync(join(out, "x", "diary")).length : 0);

// 6. 删临时
rmSync(out, { recursive: true, force: true });

// 7. 删重复那份
if (dup) {
  const del = await (await fetch(`https://pan.baidu.com/rest/2.0/xpan/file?method=delete&access_token=${token}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ filelist: JSON.stringify([`/apps/daughter-backup/${dup.server_filename}`]) }),
  })).json();
  console.log(`\n删重复（${dup.server_filename}）:`, del.errno === 0 ? "成功" : `失败 ${del.errno}`);
}
