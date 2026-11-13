# Start CloudSS and make sure its local HTTP proxy (127.0.0.1:7890) is on.
# Runs at logon; safe when already running.
$ErrorActionPreference = "Stop"
$exe = "D:\Cloudss\Cloudss.exe"

$log = "$env:TEMPcloudss-autostart.log"
function Log($msg) { Add-Content -Path $log -Value ("[" + (Get-Date -Format "HH:mm:ss") + "] " + $msg) }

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

function Get-RealWindow($procId) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $procId)
  $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
  if ($null -eq $win) { return $null }
  $rect = $win.Current.BoundingRectangle
  if ([double]::IsInfinity($rect.Width) -or $rect.Width -lt 300) { return $null }
  return $win
}

function Show-TaskbarButton($procId) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($el in $all) {
    if ($el.Current.ControlType.ProgrammaticName -ne "ControlType.Button") { continue }
    $name = $el.Current.Name
    if ($name -like "Cloudss*运行窗口*" -or $name -eq "Cloudss") {
      $r = $el.Current.BoundingRectangle
      if ([double]::IsInfinity($r.Width) -or $r.Width -lt 2) { continue }
      $x = [int]($r.X + $r.Width / 2)
      $y = [int]($r.Y + $r.Height / 2)
      [CsClick]::SetCursorPos($x, $y) | Out-Null
      Start-Sleep -Milliseconds 200
      [CsClick]::mouse_event(0x02, 0, 0, 0, [UIntPtr]::Zero)
      [CsClick]::mouse_event(0x04, 0, 0, 0, [UIntPtr]::Zero)
      return $true
    }
  }
  return $false
}

if (Test-ProxyPort) { exit 0 }

if (-not (Get-Process -Name Cloudss -ErrorAction SilentlyContinue)) {
  Start-Process -FilePath $exe -WindowStyle Minimized
}
Start-Sleep -Seconds 6

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CsClick {
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool alt);
}
"@

for ($attempt = 1; $attempt -le 5; $attempt++) {
  Log "attempt $attempt port=$(Test-ProxyPort)"
  if (Test-ProxyPort) { exit 0 }
  $proc = Get-Process -Name Cloudss -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $proc) { Start-Sleep -Seconds 2; continue }

  $win0 = Get-RealWindow $proc.Id
  if ($win0 -ne $null) {
    [CsClick]::SwitchToThisWindow([IntPtr]$win0.Current.NativeWindowHandle, $true)
  }
  Start-Sleep -Milliseconds 800

  $win = Get-RealWindow $proc.Id
  Log "pid=$($proc.Id) window=$($win -ne $null)"
  if ($null -eq $win) {
    # 窗口还没真正显示：点任务栏把它叫出来
    $clicked = Show-TaskbarButton $proc.Id
    Log "taskbar clicked=$clicked"
    Start-Sleep -Seconds 3
    $win = Get-RealWindow $proc.Id
    if ($null -eq $win) { Start-Sleep -Seconds 2; continue }
  }

  $rect = $win.Current.BoundingRectangle
  Log "rect=$($rect.X),$($rect.Y) $($rect.Width)x$($rect.Height)"
  # 「代理控制 → 开启」开关位置（1020x870 布局实测：x≈90.9%，y≈32.5%）
  $x = [int]($rect.X + $rect.Width * 0.909)
  $y = [int]($rect.Y + $rect.Height * 0.325)
  [CsClick]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 250
  [CsClick]::mouse_event(0x02, 0, 0, 0, [UIntPtr]::Zero)
  [CsClick]::mouse_event(0x04, 0, 0, 0, [UIntPtr]::Zero)

  Log "clicked toggle at $x,$y"
  for ($i = 0; $i -lt 6; $i++) {
    Start-Sleep -Seconds 1
    if (Test-ProxyPort) { exit 0 }
  }
}

Log "failed"
exit 4
