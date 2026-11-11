/**
 * 让运行中的 DSH 重新加载她的插件（不用重启应用）。
 *
 * 用法：pnpm reload:plugin
 * 原理：插件每 60 秒看一眼 ~/daughter/reload.request 的修改时间；
 * 变了就卸掉旧的心跳/QQ 桥/工具，再 import 一份新的自己。
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
mkdirSync(home, { recursive: true });
const file = join(home, "reload.request");
writeFileSync(file, `${new Date().toISOString()}\n`, "utf8");
console.log(`已写重载信号：${file}`);
console.log("插件会在下一次心跳（最多 60 秒）自己重载。");
