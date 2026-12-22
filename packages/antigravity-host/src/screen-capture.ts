import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SolarisToolDefinition } from "@daughter/mcp-server";

export interface ScreenVisionState {
  enabled: boolean;
  updatedAt?: string;
}

export interface ScreenCaptureResult {
  ok: boolean;
  data?: string;
  mediaType?: "image/jpeg";
  width?: number;
  height?: number;
  bytes?: number;
  error?: string;
}

export function screenVisionConfigPath(homeDir: string): string {
  return join(homeDir, "memory", "screen-vision.json");
}

export function readScreenVisionEnabled(homeDir: string): boolean {
  const path = screenVisionConfigPath(homeDir);
  if (!existsSync(path)) return true;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as Partial<ScreenVisionState>;
    return raw.enabled !== false;
  } catch {
    return true;
  }
}

export async function setScreenVisionEnabled(homeDir: string, enabled: boolean): Promise<ScreenVisionState> {
  const path = screenVisionConfigPath(homeDir);
  const state: ScreenVisionState = { enabled, updatedAt: new Date().toISOString() };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(state, null, 2) + "\n", "utf8");
  return state;
}

/**
 * 按需截取 Windows 主屏幕并缩放为轻量 JPEG（替代 DSH 专用插件 `dsh-see-now`）。
 * 平时零后台进程、零显存占用；仅在女儿主动调用视觉工具且总开关打开时触发。
 */
export async function captureScreenJpeg(options: { maxWidth?: number; quality?: number; timeoutMs?: number } = {}): Promise<ScreenCaptureResult> {
  const maxWidth = Math.max(320, Math.min(1920, options.maxWidth ?? 1280));
  const quality = Math.max(40, Math.min(95, options.quality ?? 78));
  const timeoutMs = options.timeoutMs ?? 8_000;

  if (process.platform !== "win32") {
    return { ok: false, error: "当前按需截屏仅支持 Windows 宿主。" };
  }

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $targetW = $bounds.Width
  $targetH = $bounds.Height
  if ($targetW -gt ${maxWidth}) {
    $ratio = ${maxWidth} / [double]$targetW
    $targetW = [int][Math]::Round($targetW * $ratio)
    $targetH = [int][Math]::Round($targetH * $ratio)
  }
  $outBmp = New-Object System.Drawing.Bitmap($targetW, $targetH)
  $og = [System.Drawing.Graphics]::FromImage($outBmp)
  try {
    $og.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $og.DrawImage($bmp, 0, 0, $targetW, $targetH)
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]${quality})
    $ms = New-Object System.IO.MemoryStream
    try {
      $outBmp.Save($ms, $codec, $encParams)
      $bytes = $ms.ToArray()
      $b64 = [Convert]::ToBase64String($bytes)
      Write-Output "$targetW|$targetH|$($bytes.Length)|$b64"
    } finally { $ms.Dispose() }
  } finally {
    $og.Dispose()
    $outBmp.Dispose()
  }
} finally {
  $g.Dispose()
  $bmp.Dispose()
}
`.trim();

  return await new Promise<ScreenCaptureResult>((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: `截屏失败：${(stderr || err.message).trim().slice(0, 180)}` });
          return;
        }
        const line = stdout.trim().split(/\r?\n/).pop() ?? "";
        const parts = line.split("|");
        if (parts.length < 4 || !parts[3]) {
          resolve({ ok: false, error: "截屏输出为空或格式异常" });
          return;
        }
        resolve({
          ok: true,
          width: Number(parts[0]) || maxWidth,
          height: Number(parts[1]) || 0,
          bytes: Number(parts[2]) || 0,
          mediaType: "image/jpeg",
          data: parts[3],
        });
      },
    );
  });
}

/** 创建暴露给 MCP Server 的按需屏幕视觉工具定义。 */
export function createObserveScreenTool(
  homeDir: string,
  options: {
    capture?: () => Promise<ScreenCaptureResult>;
    onCaptured?: (result: ScreenCaptureResult) => void;
  } = {},
): SolarisToolDefinition {
  const doCapture = options.capture ?? (() => captureScreenJpeg());
  return {
    name: "observe_screen",
    description:
      "按需看一眼爸现在的电脑屏幕画面（只在你想看、且网页上的「实时视觉」总开关打开时才截这一帧，看完立刻释放，平时不常驻）。返回当前屏幕画面和简要信息。",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "可选：为什么想看一眼屏幕" },
      },
    },
    output: {
      render: (_args, value) => {
        const v = value as { text?: string; data?: string; mediaType?: string };
        const parts: Array<Record<string, unknown>> = [{ type: "text", text: v.text ?? "" }];
        if (v.data) {
          parts.push({ type: "image", data: v.data, mediaType: v.mediaType ?? "image/jpeg" });
        }
        return parts;
      },
    },
    execute: async () => {
      if (!readScreenVisionEnabled(homeDir)) {
        return { text: "实时屏幕视觉总开关当前已关闭，现在不能看屏幕。" };
      }
      const snap = await doCapture();
      options.onCaptured?.(snap);
      if (!snap.ok || !snap.data) {
        return { text: snap.error ?? "暂时没截到屏幕画面。" };
      }
      const timeStr = new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(new Date());
      return {
        text: `已按需截取当前桌面画面（${timeStr}，${snap.width ?? "?"}x${snap.height ?? "?"}）。`,
        data: snap.data,
        mediaType: snap.mediaType ?? "image/jpeg",
      };
    },
  };
}
