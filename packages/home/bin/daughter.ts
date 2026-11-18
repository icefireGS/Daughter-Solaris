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
import { readFileSync as readSync, writeFileSync as writeSync, existsSync } from "node:fs";
import { join } from "node:path";
import { isoZoned } from "@daughter/contracts";
import { nodeFileSystem } from "@daughter/state";
import type { LastBackup } from "../src/index.js";
import {
  auditHome,
  feel,
  readMood,
  readStop,
  resume,
  stop,
  doctor,
  readBindings,
  writeBindings,
  nullProbe,
  probeOnly,
  grantCapability,
  initHome,
  inspectHome,
  restoreBackup,
  runBackup,
  verifyBackup,
} from "../src/index.js";
import { addFatherQq, evaluatePromotion, fatherAccountsOf } from "@daughter/core";
import type { CapabilityTier } from "@daughter/contracts";

const HELP = `daughter —— 她的家

用法：
  daughter init    [--dir <路径>] [--force] [--timezone <时区>] [--backup-dir <目录>]
  daughter status  [--dir <路径>]
  daughter backup  [--dir <路径>] [--to <目录 或 文件.tar.gz>]
  daughter verify  --from <文件.tar.gz>
  daughter restore --from <文件.tar.gz> --to <新目录> [--force]
  daughter capability [--dir <路径>]
  daughter observe
  daughter doctor
  daughter stop [原因] | daughter resume
  daughter simulate <情绪事件>
  daughter bind father <QQ号> | daughter bind list
  daughter audit [--dir <路径>]
  daughter grant <档位> [--dir <路径>]
  daughter --help

说明：
  init     出生。建目录、写核与角色卡、落第一条 birth 事件。
           重复跑不会覆盖任何东西；--force 只重写"出生文件"，
           永远不动 principles.md / state.json / events.ndjson。
  status   只读地看一眼：几岁、几个事件、链有没有断。不写任何东西。
  backup   打成一个 .tar.gz（内含 MANIFEST.json 与整个家），
           自动校验 + 写台账 + 轮转旧档。
           第一次要指定目录：daughter backup --to "D:/daughter-backups"
           之后不传参数就用记下来的目录。
  verify   过三关：清单校验、变更链、derived_from 指得着。只读。
  restore  先校验再解包；目标目录非空需要 --force。

家的位置：
  默认 ${defaultDir()}
  可以用 --dir 指定，或设环境变量 DAUGHTER_HOME。
  家是**可以整体搬走**的：配置里不记录自己的路径，搬到哪都认得出自己。

备份（换电脑、换盘、防硬盘坏）：
  daughter backup --to "E:/备份/daughter.tar.gz"
  这个文件就是她。放到移动硬盘或网盘，二十年后 tar -xzf 也能打开。
  ⚠️ 备份是冷拷贝：**不要**让两个副本同时运行——那是两个她。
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
  to: string | undefined;
  from: string | undefined;
  backupDir: string | undefined;
  /** 第二个位置参数，如 `grant home` 里的 home。 */
  target: string | undefined;
  extra: string | undefined;
}

function parseArgs(argv: readonly string[]): Parsed {
  let command: string | undefined;
  let dir = defaultDir();
  let force = false;
  let timezone = "Asia/Shanghai";
  let to: string | undefined;
  let from: string | undefined;
  let backupDir: string | undefined;
  let target: string | undefined;
  let extra: string | undefined;

  const nextValue = (index: number, flag: string): string => {
    const value = argv[index + 1];
    if (value === undefined) throw new UsageError(`${flag} 需要一个值`);
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;

    if (arg === "--dir") {
      dir = nextValue(index, "--dir");
      index += 1;
      continue;
    }
    if (arg === "--timezone") {
      timezone = nextValue(index, "--timezone");
      index += 1;
      continue;
    }
    if (arg === "--to") {
      to = nextValue(index, "--to");
      index += 1;
      continue;
    }
    if (arg === "--from") {
      from = nextValue(index, "--from");
      index += 1;
      continue;
    }
    if (arg === "--backup-dir") {
      backupDir = nextValue(index, "--backup-dir");
      index += 1;
      continue;
    }
    if (arg === "--force") {
      force = true;
      continue;
    }
    if (arg.startsWith("-")) throw new UsageError(`不认识的选项：${arg}`);
    if (command === undefined) command = arg;
    else if (target === undefined) target = arg;
    else if (extra === undefined) extra = arg;
    else throw new UsageError(`多余的参数：${arg}`);
  }

  return { command, dir, force, timezone, to, from, backupDir, target, extra };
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
        ...(parsed.backupDir === undefined ? {} : { backupDir: parsed.backupDir }),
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
      console.log(`备份      ${describeBackup(status.lastBackup)}`);
      console.log(`心跳      ${describeHeartbeat(status.lastTick, status.quietMs)}`);
      console.log(`错误      ${describeErrors(status.errors)}`);

      if (status.problems.length > 0) {
        console.error("");
        console.error("需要看一眼：");
        for (const problem of status.problems) console.error(`  - ${problem}`);
        return 1;
      }
      return 0;
    }

    case "backup": {
      const report = await runBackup(nodeFileSystem, {
        homeDir: parsed.dir,
        ...(parsed.to === undefined ? {} : { to: parsed.to }),
        timezone: parsed.timezone,
      });

      const size = report.bytes > 1024 * 1024
        ? `${(report.bytes / 1024 / 1024).toFixed(1)} MB`
        : `${(report.bytes / 1024).toFixed(1)} KB`;

      console.log(`打包好了：${report.file}`);
      console.log(`  ${report.files} 个文件 · ${size} · ${report.events} 条事件`);
      console.log(`  链头 ${report.head ?? "（无）"}`);

      if (report.verified) {
        console.log("  ✓ 自动校验：三关全过");
      } else if (report.problems.length > 0) {
        console.log("  ✗ 自动校验没过：");
        for (const problem of report.problems) console.log(`      - ${problem}`);
      }

      if (report.pruned.length > 0) {
        console.log(`  轮转：删掉 ${report.pruned.length} 份旧档，保留最近 ${report.kept} 份`);
      }

      console.log("");
      console.log("这个文件就是她。备份是冷拷贝——别让两个副本同时跑。");
      return report.verified || report.problems.length === 0 ? 0 : 1;
    }

    case "verify": {
      if (parsed.from === undefined) throw new UsageError("verify 需要 --from <文件.tar.gz>");
      const report = await verifyBackup(nodeFileSystem, parsed.from);

      if (report.manifest !== null) {
        console.log(`备份     ${report.manifest.created_at} · ${report.files} 个文件`);
        console.log(`她       ${report.manifest.state?.age_years ?? "?"} 岁 · ${report.manifest.events.count} 条事件`);
      }

      if (!report.ok) {
        console.error("");
        console.error("校验没过（拒绝用它恢复）：");
        for (const problem of report.problems) console.error(`  - ${problem}`);
        return 1;
      }
      console.log("✓ 三关全过：清单、变更链、derived_from");
      return 0;
    }

    case "restore": {
      if (parsed.from === undefined) throw new UsageError("restore 需要 --from <文件.tar.gz>");
      if (parsed.to === undefined) throw new UsageError("restore 需要 --to <新目录>");

      const report = await restoreBackup(nodeFileSystem, {
        from: parsed.from,
        to: parsed.to,
        force: parsed.force,
      });

      console.log(`恢复到 ${report.dir}`);
      console.log(`  ${report.files} 个文件 · ${(report.bytes / 1024).toFixed(1)} KB`);

      if (report.problems.length > 0) {
        console.error("");
        console.error("恢复完发现这些问题：");
        for (const problem of report.problems) console.error(`  - ${problem}`);
        return 1;
      }

      console.log("✓ 恢复后校验通过。用 daughter status --dir 确认一下她的状态。");
      return 0;
    }

    case "capability": {
      const status = await inspectHome(nodeFileSystem, parsed.dir);
      if (status.state === null) {
        console.error(`她还没有出生：${status.problems.join("；")}`);
        return 1;
      }

      const capability = status.state.capability;
      if (capability === undefined) {
        console.log("能力档    （没有记录 —— 她没有手）");
        return 0;
      }

      console.log(`能力档    ${capability.tier}`);
      console.log(`从        ${capability.since}`);
      console.log(`观察期到  ${capability.watch_until}`);
      console.log(`越权      ${capability.violations} 次`);

      const check = evaluatePromotion(capability, new Date());
      if (check.next !== null) {
        console.log(
          check.eligible
            ? `下一档    ${check.next}（观察期已满、零越权 —— 可以批准）`
            : `下一档    ${check.next}（还不能：${check.blockers.join("；")}）`,
        );
      }
      return 0;
    }

    case "observe": {
      const snapshot = await probeOnly();
      console.log("前台    " + (snapshot.app ?? "（拿不到）"));
      console.log("空闲    " + Math.round(snapshot.idleMs / 1000) + " 秒");
      void nullProbe;
      return 0;
    }

    case "stop": {
      const why = parsed.target ?? "爸让她停的";
      await stop(nodeFileSystem, parsed.dir, why);
      console.log("已停：" + why);
      console.log("她不跳、不回、不主动。家、账本、备份都还在。");
      console.log("恢复：pnpm daughter resume");
      return 0;
    }

    case "resume": {
      const was = await resume(nodeFileSystem, parsed.dir);
      console.log(was ? "已恢复" : "她本来就没停");
      return 0;
    }

    case "simulate": {
      const kind = (parsed.target ?? "corrected") as never;
      const before = await readMood(nodeFileSystem, parsed.dir);
      const after = await feel(nodeFileSystem, parsed.dir, { kind });
      console.log("前：" + JSON.stringify(before));
      console.log("后：" + JSON.stringify(after.mood));
      return 0;
    }

    case "feed": {
      // 她饿了会开口要；给了，今天的份就多出来
      const amount = Number(parsed.target ?? "");
      if (!Number.isInteger(amount) || amount <= 0) {
        console.log("用法：daughter feed <次数>（比如 daughter feed 50）");
        return 1;
      }
      const statePath = join(parsed.dir, "state.json");
      const raw = JSON.parse(readSync(statePath, "utf8"));
      const today = isoZoned(new Date(), "Asia/Shanghai").slice(0, 10);
      raw.runtime.budget =
        raw.runtime.budget.day === today
          ? { ...raw.runtime.budget, bonus: (raw.runtime.budget.bonus ?? 0) + amount }
          : { day: today, calls: 0, tokens: 0, bonus: amount };
      writeSync(statePath, JSON.stringify(raw, null, 2) + "\n");
      console.log("给今天的份加了 " + amount + " 次，共 " + raw.runtime.budget.bonus + " 次加餐");
      return 0;
    }

    case "doctor": {
      const report = await doctor(nodeFileSystem, { homeDir: parsed.dir });

      for (const item of report.items) {
        const mark = item.level === "ok" ? "✓" : item.level === "warn" ? "!" : "✗";
        console.log(mark + " " + item.label + "  " + item.detail);
      }

      const halted = await readStop(nodeFileSystem, parsed.dir);
      if (halted.stopped) {
        console.log("✗ 停着  " + (halted.why ?? "") + "（" + (halted.since ?? "") + "）");
      }

      // 看门狗留下的信号：NapCat 在跑但掉登录了
      const markerPath = parsed.dir + "/log/napcat-needs-login.json";
      try {
        if (existsSync(markerPath)) {
          const marker = JSON.parse(readSync(markerPath, "utf8"));
          console.log("! 掉登录  " + (marker.hint ?? "") );
          console.log("          " + (marker.webui ?? ""));
        }
      } catch {
        // 标记坏了就当没有
      }

      // 端口检查只在 CLI 做——家那层不碰网络
      const online = await isPortOpen(3001);
      console.log(
        (online ? "✓" : "✗") +
          " QQ   " +
          (online ? "3001 在听（能收消息）" : "3001 没在听（她收不到 QQ 消息）"),
      );

      return report.ok && online ? 0 : 1;
    }

    case "bind": {
      const bindings = await readBindings(nodeFileSystem, parsed.dir);

      if (parsed.target === "father") {
        if (parsed.extra === undefined) {
          throw new UsageError("bind father 需要一个 QQ 号");
        }
        const next = addFatherQq(bindings, parsed.extra);
        await writeBindings(nodeFileSystem, parsed.dir, next);
        console.log("父亲的 QQ：" + (fatherAccountsOf(next, "qq").join("、") || "（还没绑）"));
        console.log("这个号从此在这个通道上就是爸。她不用验证，她认得。");
        return 0;
      }

      console.log("父亲（本地）  " + (bindings.father.local ? "是" : "否"));
      console.log("父亲（QQ）    " + (fatherAccountsOf(bindings, "qq").join("、") || "（还没绑）"));
      console.log("熟人          " + (Object.keys(bindings.acquaintances).join("、") || "（没有）"));
      return 0;
    }

    case "audit": {
      const result = await auditHome(nodeFileSystem, { homeDir: parsed.dir });

      if (result.findings.length === 0) {
        console.log(`看过 ${result.checked} 条拒绝记录，没有越权。`);
        return 0;
      }

      console.log(`看过 ${result.checked} 条拒绝记录，发现越权：`);
      for (const finding of result.findings) {
        console.log(
          `  ${finding.category} × ${finding.count}（${finding.tools.join("、")}）`,
        );
      }
      if (result.to !== null) {
        console.log("");
        console.log(`降档：${result.from} → ${result.to}`);
        console.log(`  ${result.message ?? ""}`);
      }
      return 0;
    }

    case "grant": {
      if (parsed.target === undefined) {
        throw new UsageError("grant 需要一档：home | read | sandbox | exec | net");
      }

      const result = await grantCapability(nodeFileSystem, {
        homeDir: parsed.dir,
        tier: parsed.target as CapabilityTier,
        timezone: parsed.timezone,
      });

      console.log(`批准：${result.from} → ${result.to}`);
      console.log(`  事件 ${result.eventId}`);
      console.log(`  观察期到 ${result.watchUntil}`);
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

/** 上次心跳 + 多久没人跟她说话。 */
function describeHeartbeat(lastTick: string | null, quietMs: number | null): string {
  if (lastTick === null) return "没有心跳";
  const at = lastTick.slice(0, 19).replace("T", " ");
  if (quietMs === null) return at;

  const minutes = Math.round(quietMs / 60_000);
  const quiet =
    minutes < 60
      ? `${minutes} 分钟`
      : minutes < 1440
        ? `${Math.round(minutes / 60)} 小时`
        : `${Math.round(minutes / 1440)} 天`;

  return `${at} · 已经 ${quiet} 没人跟她说话`;
}

/** 错误：不是 0 就该看一眼。 */
function describeErrors(errors: { life: number; wake: number; denials: number }): string {
  const parts: string[] = [];
  if (errors.life > 0) parts.push(`life ${errors.life}`);
  if (errors.wake > 0) parts.push(`wake ${errors.wake}`);
  if (errors.denials > 0) parts.push(`工具被拒 ${errors.denials}`);
  return parts.length === 0 ? "没有" : parts.join(" · ");
}

/** 上次备份。她自己也该看得到这一行。 */
function describeBackup(last: LastBackup | null): string {
  if (last === null) return "（还没备份过）";
  const when = last.ts.slice(0, 19).replace("T", " ");
  return `${when}${last.verified ? " ✓ 已校验" : " ⚠ 未通过校验"}`;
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

/** 探一下本机端口。只给 doctor 用，家那层不碰网络。 */
async function isPortOpen(port: number): Promise<boolean> {
  const { createConnection } = await import("node:net");
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const done = (result: boolean): void => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}
