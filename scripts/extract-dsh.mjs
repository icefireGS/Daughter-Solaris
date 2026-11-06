#!/usr/bin/env node
/**
 * 读 DSH 的 app.asar —— 用来核对宿主接口事实（见 docs/dsh-api-notes.md）。
 *
 * DSH 是打包过的 Electron 应用；想看源码只能把 app.asar 当只读归档解出来。
 * 本脚本零依赖，只读，绝不写回。
 *
 *   node scripts/extract-dsh.mjs list   [regex]        # 列文件
 *   node scripts/extract-dsh.mjs cat    <path>         # 打印一个文件
 *   node scripts/extract-dsh.mjs extract <prefix> [--out .dsh-src]
 *
 * 归档位置默认自动探测，也可以显式给：
 *   node scripts/extract-dsh.mjs list --asar "D:/DSH/resources/app.asar" "dsh-llm/"
 *
 * ⚠️ Windows / Git-Bash 用户：参数以 "/" 开头时会被 MSYS 改写成 Windows 路径，
 *    先 `export MSYS2_ARG_CONV_EXCL='*'`。
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync, readSync, openSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const CANDIDATES = [
  process.env.DSH_ASAR,
  "D:/DSH/resources/app.asar",
  "C:/Program Files/DeepSeek Harness/resources/app.asar",
  "/Applications/DeepSeek Harness.app/Contents/Resources/app.asar",
  "/opt/DeepSeek Harness/resources/app.asar",
].filter(Boolean);

const argv = process.argv.slice(2);
const asarIndex = argv.indexOf("--asar");
const explicitArchive = asarIndex >= 0 ? argv.splice(asarIndex, 2)[1] : undefined;
const outIndex = argv.indexOf("--out");
const outDir = outIndex >= 0 ? argv.splice(outIndex, 2)[1] : ".dsh-src";
const [mode = "list", arg] = argv;

const archive = explicitArchive ?? CANDIDATES.find((p) => existsSync(p));
if (!archive || !existsSync(archive)) {
  console.error("找不到 app.asar。用 --asar 指定，或设置 DSH_ASAR。");
  console.error("已尝试：\n  " + CANDIDATES.join("\n  "));
  process.exit(2);
}

const fd = openSync(archive, "r");
/** asar 头部：u32@0=4, u32@4=header pickle 长度, u32@8=payload 长度, u32@12=JSON 长度, JSON@16 */
function readHeader() {
  const pre = Buffer.alloc(16);
  readSync(fd, pre, 0, 16, 0);
  const headerLength = pre.readUInt32LE(4);
  const jsonLength = pre.readUInt32LE(12);
  const json = Buffer.alloc(jsonLength);
  readSync(fd, json, 0, jsonLength, 16);
  return { header: JSON.parse(json.toString("utf8")), baseOffset: 8 + headerLength };
}

const { header, baseOffset } = readHeader();

function flatten(node, prefix = "", out = []) {
  for (const [name, entry] of Object.entries(node.files ?? {})) {
    const path = `${prefix}/${name}`;
    if (entry.files) flatten(entry, path, out);
    else out.push({ path, size: entry.size, offset: Number(entry.offset), unpacked: entry.unpacked });
  }
  return out;
}

const entries = flatten(header);
const readEntry = (entry) => {
  const buf = Buffer.alloc(entry.size);
  readSync(fd, buf, 0, entry.size, baseOffset + entry.offset);
  return buf;
};

switch (mode) {
  case "list": {
    const re = arg ? new RegExp(arg) : null;
    const hits = entries.filter((e) => !re || re.test(e.path));
    for (const e of hits) console.log(`${String(e.size).padStart(9)}  ${e.path}`);
    console.error(`\n匹配 ${hits.length} / 共 ${entries.length} 个文件`);
    break;
  }
  case "cat": {
    const entry = entries.find((e) => e.path === arg);
    if (!entry) {
      console.error(`没有这个路径：${arg}`);
      process.exit(1);
    }
    process.stdout.write(readEntry(entry));
    break;
  }
  case "extract": {
    if (!arg) {
      console.error("用法：extract <前缀> [--out 目录]");
      process.exit(2);
    }
    let count = 0;
    let bytes = 0;
    for (const entry of entries) {
      if (!entry.path.startsWith(arg)) continue;
      const dest = join(resolve(outDir), entry.path.replace(/^\//, ""));
      mkdirSync(dirname(dest), { recursive: true });
      const buf = readEntry(entry);
      writeFileSync(dest, buf);
      count += 1;
      bytes += buf.length;
    }
    console.error(`解出 ${count} 个文件，${(bytes / 1e6).toFixed(1)} MB → ${resolve(outDir)}`);
    break;
  }
  default:
    console.error("模式：list | cat | extract");
    process.exit(2);
}
