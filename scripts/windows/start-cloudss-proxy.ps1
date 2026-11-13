# Start CloudSS and make sure its local HTTP proxy (127.0.0.1:7890) is on.
# Used at logon (HKCU Run). Safe to run while already running.
$ErrorActionPreference = "Stop"
$exe = "D:\Cloudss\Cloudss.exe"

function Test-ProxyPort {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect("127.0.0.1", 7890, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(800)) { $client.Close(); return $false }
    $client.EndConnect($async)
    $client.Close()
    return $true
  } catch {
    return $false
  }
}

function Get-RealWindow([int]$procId) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $procId)
  $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
  if ($null -eq $win) { return $null }
  $rect = $win.Current.BoundingRectangle
  if ([double]::IsInfinity($rect.Width) -or $rect.Width -lt 300) { return $null }
  return $win
}

function Click-TaskbarButton {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($el in $all) {
    if ($el.Current.ControlType.ProgrammaticName -ne "ControlType.Button") { continue }
    if ($el.Current.Name -notlike "Cloudss*") { continue }
    $r = $el.Current.BoundingRectangle
    if ([double]::IsInfinity($r.Width) -or $r.Width -lt 2) { continue }
    [CsClick]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null
    Start-Sleep -Milliseconds 250
    [CsClick]::mouse_event(0x02, 0, 0, 0, [UIntPtr]::Zero)
    [CsClick]::mouse_event(0x04, 0, 0, 0, [UIntPtr]::Zero)
    return $true
  }
  return $false
}

if (Test-ProxyPort) { exit 0 }

if (-not (Get-Process -Name Cloudss -ErrorAction SilentlyContinue)) {
  Start-Process -FilePath $exe -WindowStyle Minimized
}
Start-Sleep -Seconds 7

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CsClick {
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool alt);
}
"@

for ($attempt = 1; $attempt -le 4; $attempt++) {
  if (Test-ProxyPort) { exit 0 }
  $proc = Get-Process -Name Cloudss -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $proc) { Start-Sleep -Seconds 2; continue }

  $win = Get-RealWindow $proc.Id
  if ($null -eq $win) {
    # 窗口还没真正显示：点任务栏把它叫出来
    Click-TaskbarButton | Out-Null
    Start-Sleep -Seconds 4
    $win = Get-RealWindow $proc.Id
    if ($null -eq $win) { Start-Sleep -Seconds 2; continue }
  }

  [CsClick]::SwitchToThisWindow([IntPtr]$win.Current.NativeWindowHandle, $true)
  Start-Sleep -Milliseconds 900

  $rect = $win.Current.BoundingRectangle
  # 「代理控制 → 开启」开关位置（1020x870 布局实测：x≈90.9%，y≈32.5%）
  $x = [int]($rect.X + $rect.Width * 0.909)
  $y = [int]($rect.Y + $rect.Height * 0.325)
  [CsClick]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 300
  [CsClick]::mouse_event(0x02, 0, 0, 0, [UIntPtr]::Zero)
  [CsClick]::mouse_event(0x04, 0, 0, 0, [UIntPtr]::Zero)

  for ($i = 0; $i -lt 6; $i++) {
    Start-Sleep -Seconds 1
    if (Test-ProxyPort) { exit 0 }
  }
}

exit 4
