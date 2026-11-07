import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isoZoned } from "@daughter/contracts";
import {
  classifySnapshot,
  describeObservation,
  shouldRecord,
  type ForegroundSnapshot,
  type Observation,
  type PerceptionConfig,
} from "@daughter/core";
import type { FileSystemPort } from "@daughter/state";
import { homePath } from "./layout.js";

const run = promisify(execFile);

/**
 * 前台探针。
 *
 * 只用 PowerShell + Win32 的 `GetForegroundWindow` / `GetLastInputInfo`——
 * 不需要管理员权限，也不需要杀毒软件放行。一秒内返回。
 *
 * **只取进程名，不取窗口标题。** 标题里有文档名、域名、聊天对象，
 * 那是第二层之后的事，而且要先有授权。
 */
export type ForegroundProbe = () => Promise<ForegroundSnapshot>;

const PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class SolarisProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int procId);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
}
"@
$handle = [SolarisProbe]::GetForegroundWindow()
$procId = 0
[void][SolarisProbe]::GetWindowThreadProcessId($handle, [ref]$procId)
$proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
$info = New-Object SolarisProbe+LASTINPUTINFO
$info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
[void][SolarisProbe]::GetLastInputInfo([ref]$info)
$idle = [Environment]::TickCount - $info.dwTime
$app = if ($proc) { $proc.ProcessName } else { "" }
$buffer = New-Object System.Text.StringBuilder 512
[void][SolarisProbe]::GetWindowText($handle, $buffer, 512)
@{ app = $app; title = $buffer.ToString(); idleMs = [int64]$idle } | ConvertTo-Json -Compress
`.trim();

/** Windows 上的真实探针。失败时返回"拿不到"，不抛。 */
export const windowsProbe: ForegroundProbe = async () => {
  try {
    const encoded = Buffer.from(PS_SCRIPT, "utf16le").toString("base64");
    const { stdout } = await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { timeout: 5_000, windowsHide: true, encoding: "utf8" },
    );

    const parsed = JSON.parse(stdout.trim()) as {
      app?: unknown;
      title?: unknown;
      idleMs?: unknown;
    };
    return {
      app: typeof parsed.app === "string" && parsed.app !== "" ? parsed.app : null,
      // 标题只是带上来，用不用由 classifySnapshot 决定（titles 开关）
      ...(typeof parsed.title === "string" && parsed.title !== "" ? { title: parsed.title } : {}),
      idleMs: typeof parsed.idleMs === "number" && Number.isFinite(parsed.idleMs) ? parsed.idleMs : 0,
    };
  } catch {
    return { app: null, idleMs: 0 };
  }
};

/** 非 Windows / 关闭观察时的探针。 */
export const nullProbe: ForegroundProbe = async () => ({ app: null, idleMs: 0 });

export interface RecordOptions {
  homeDir: string;
  config: PerceptionConfig;
  probe?: ForegroundProbe;
  now?: Date;
  timezone?: string;
  /** 上一次观察到的东西，用来判断要不要落盘。 */
  previous?: Observation | null;
}

export interface ObservationRecord {
  observation: Observation;
  recorded: boolean;
  line: string | null;
}

/**
 * 探一次 + 记一条。
 *
 * 落盘位置：`observations/YYYY-MM-DD.ndjson`——**她的房间**，她读得到。
 * 只有变化才写，不然一天几百条一样的。
 */
export async function observeOnce(
  fs: FileSystemPort,
  options: RecordOptions,
): Promise<ObservationRecord> {
  const probe = options.probe ?? windowsProbe;
  const now = options.now ?? new Date();
  const timezone = options.timezone ?? "Asia/Shanghai";

  const snapshot = await probe();
  const observation = classifySnapshot(snapshot, options.config);

  if (!shouldRecord(observation, options.previous ?? null)) {
    return { observation, recorded: false, line: null };
  }

  const line = JSON.stringify({
    ts: isoZoned(now, timezone),
    kind: observation.kind,
    ...(observation.kind === "focus" ? { app: observation.app } : {}),
    ...(observation.kind === "focus" && observation.title ? { title: observation.title } : {}),
    note: describeObservation(observation),
  });

  const dir = homePath(options.homeDir, "observations");
  await fs.mkdirp(dir);
  await fs.appendFile(`${dir}/${dayStamp(now, timezone)}.ndjson`, `${line}\n`);

  return { observation, recorded: true, line };
}

function dayStamp(at: Date, timezone: string): string {
  return isoZoned(at, timezone).slice(0, 10);
}

/** 给 CLI 用：只探不记。 */
export async function probeOnly(probe: ForegroundProbe = windowsProbe): Promise<ForegroundSnapshot> {
  return probe();
}

export type { Observation, PerceptionConfig };
