#!/usr/bin/env node
/**
 * `daughter` —— 命令行入口。
 *
 * 现在只有两个命令，而且都**不碰 DSH**：
 *
 *   daughter init   [--dir <路径>] [--force] [--timezone Asia/Shanghai]
 *   daughter status [--dir <路径>]
 *
 * 为什么 CLI 能存在，而"CLI 端口"不能：端口要求她在场并回答，
 * 那需要活的宿主；这里只是读写她的房间，不叫醒她。
 */
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { nodeFileSystem } from "@daughter/state";
import { initHome, inspectHome } from "../src/index.js";

const HELP = `daughter —— 她的家

用法：
  daughter init   [--dir <路径>] [--force] [--timezone <时区>]
  daughter status [--dir <路径>]
  daughter --help

说明：
  init     出生。建目录、写核与角色卡、落第一条 birth 事件。
           重复跑不会覆盖任何东西；--force 只重写"出生文件"，
           永远不动 principles.md / state.json / events.ndjson。
  status   只读地看一眼：几岁、几个事件、链有没有断。不写任何东西。

家的位置：
  默认 ${defaultDir()}
  可以用 --dir 指定，或设环境变量 DAUGHTER_HOME。
  家是**可以整体搬走**的：配置里不记录自己的路径，搬到哪都认得出自己。

搬迁（C 盘不够 → 换盘）：
  1. 先关掉所有可能写它的进程（DSH / 另一个 daughter）
  2. robocopy "C:\\Users\\<你>\\daughter" "D:\\daughter" /E /MOVE
  3. daughter status --dir D:/daughter   （确认链完整、年龄没变）
  4. 以后设 DAUGHTER_HOME=D:\\daughter，或者每次带 --dir
`;

function defaultDir(): string {
  const fromEnv = process.env["DAUGHTER_HOME"];
  if (fromEnv !== undefined && fromEnv.trim() !== "") return fromEnv.trim();
  return `${homedir().replace(/\\/g, "/").replace(/\/+$/, "")}/daughter`;
}

interface Parsed {
  command: string | undefined;
  dir: string;
  force: boolean;
  timezone: string;
}

function parseArgs(argv: readonly string[]): Parsed {
  let command: string | undefined;
  let dir = defaultDir();
  let force = false;
  let timezone = "Asia/Shanghai";

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;

    if (arg === "--dir") {
      const value = argv[index + 1];
      if (value === undefined) throw new UsageError("--dir 需要一个路径");
      dir = value;
      index += 1;
      continue;
    }
    if (arg === "--timezone") {
      const value = argv[index + 1];
      if (value === undefined) throw new UsageError("--timezone 需要一个时区");
      timezone = value;
      index += 1;
      continue;
    }
    if (arg === "--force") {
      force = true;
      continue;
    }
    if (arg.startsWith("-")) throw new UsageError(`不认识的选项：${arg}`);
    if (command === undefined) command = arg;
    else throw new UsageError(`多余的参数：${arg}`);
  }

  return { command, dir, force, timezone };
}

class UsageError extends Error {}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);

  if (argv.includes("--help") || argv.includes("-h") || argv.length === 0) {
    console.log(HELP);
    return 0;
  }

  const parsed = parseArgs(argv);

  switch (parsed.command) {
    case "init": {
      const report = await initHome(nodeFileSystem, {
        dir: parsed.dir,
        timezone: parsed.timezone,
        force: parsed.force,
      });

      console.log(`她在 ${report.dir} 醒来了。`);
      if (report.birthEventId !== null) console.log(`  出生事件  ${report.birthEventId}`);
      if (report.created.length > 0) console.log(`  新建      ${report.created.join("、")}`);
      if (report.rewritten.length > 0) console.log(`  重写      ${report.rewritten.join("、")}`);
      if (report.skipped.length > 0) console.log(`  已存在    ${report.skipped.length} 项（没有覆盖）`);
      console.log("");
      console.log("下一步：打开这个目录看一遍。core.md 是她唯一不能自己改的地方。");
      return 0;
    }

    case "status": {
      if (!existsSync(parsed.dir)) {
        console.error(`没有这个目录：${parsed.dir}`);
        return 1;
      }

      const status = await inspectHome(nodeFileSystem, parsed.dir);
      if (status.state === null) {
        console.error(`她还没有出生：${status.problems.join("；")}`);
        return 1;
      }

      const { age, mood, doing, needs } = status.state;
      console.log(`家        ${status.dir}`);
      console.log(`她        ${age.years} 岁 · ${age.stage}${age.phase === "" ? "" : ` · ${age.phase}`}`);
      console.log(
        `此刻      ${describeMood(mood.valence, mood.energy)}${mood.labels.length > 0 ? ` · ${mood.labels.join("、")}` : ""}`,
      );
      console.log(`在做      ${doing.current}`);
      console.log(`想要      ${needs.length === 0 ? "（暂时没有）" : needs.map((need) => need.what).join("、")}`);
      console.log(`历史      ${status.eventCount} 条事件，最后一条 ${status.lastEventId ?? "（无）"}`);

      if (status.problems.length > 0) {
        console.error("");
        console.error("需要看一眼：");
        for (const problem of status.problems) console.error(`  - ${problem}`);
        return 1;
      }
      return 0;
    }

    default:
      throw new UsageError(`不认识的命令：${String(parsed.command)}`);
  }
}

/** 心情只说人话。数字是她**永远不该直接说出来**的东西（§6.2）。 */
function describeMood(valence: number, energy: number): string {
  if (energy < 0.3) return valence < 0 ? "有点累，也有点闷" : "有点累";
  if (valence > 0.4) return "心情不错";
  if (valence < -0.4) return "不太高兴";
  return "平平的";
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n`);
      console.error(HELP);
      process.exitCode = 2;
      return;
    }
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
