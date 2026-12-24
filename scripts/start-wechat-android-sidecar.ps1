$ErrorActionPreference = "SilentlyContinue"
$adb = "D:\daughter-wechat\platform-tools\adb.exe"
$python = "D:\daughter-wechat\.venv\Scripts\python.exe"
$sidecar = "D:\Daughter-Solaris\scripts\wechat-android-sidecar.py"
$log = "D:\daughter-wechat\android-sidecar.log"

& $adb start-server | Out-Null
Start-Sleep -Seconds 1

$identityHome = if ($env:SOLARIS_HOME) { $env:SOLARIS_HOME } else { Join-Path $HOME 'daughter' }
$identity = Get-Content -LiteralPath (Join-Path $identityHome 'private-identity.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (!$identity.androidUsb -or !$identity.androidWifi -or !$identity.wechatSelf -or !$identity.wechatTarget) { throw 'Missing local identity' }
$usbSerial = $identity.androidUsb
$knownWifi = @($identity.androidWifi)

function Resolve-AndroidSerial {
    & $adb start-server | Out-Null
    $devices = (& $adb devices) -join "`n"
    if ($devices -match [regex]::Escape($usbSerial)) {
        & $adb tcpip 5555 | Out-Null
        Start-Sleep -Seconds 2
    }

    # 1) Try known Wi-Fi IPs first (fast path)
    foreach ($candidate in $knownWifi) {
        & $adb connect $candidate | Out-Null
    }
    Start-Sleep -Seconds 1
    $devices = (& $adb devices) -join "`n"
    foreach ($candidate in $knownWifi) {
        if ($devices -match ([regex]::Escape($candidate) + "\s+device\b")) {
            return $candidate
        }
    }

    # 2) Auto-scan current local LAN subnet for port 5555 (handles DHCP / router switches)
    $scanScript = @'
import socket, concurrent.futures
def check(ip):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.30)
    try:
        return ip if s.connect_ex((ip, 5555)) == 0 else None
    finally:
        s.close()
s0 = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
try:
    s0.connect(("8.8.8.8", 80))
    local_ip = s0.getsockname()[0]
except Exception:
    raise SystemExit(1)
finally:
    s0.close()
prefix = ".".join(local_ip.split(".")[:3])
with concurrent.futures.ThreadPoolExecutor(max_workers=64) as ex:
    for ip in ex.map(check, [f"{prefix}.{i}" for i in range(1, 255)]):
        if ip:
            print(ip + ":5555")
            break
'@
    $discovered = ($scanScript | & $python - 2>$null | Select-Object -First 1)
    if ($discovered) {
        $discovered = $discovered.Trim()
        & $adb connect $discovered | Out-Null
        Start-Sleep -Seconds 1
        $devices = (& $adb devices) -join "`n"
        if ($devices -match ([regex]::Escape($discovered) + "\s+device\b")) {
            return $discovered
        }
    }

    if ($devices -match ([regex]::Escape($usbSerial) + "\s+device\b")) {
        return $usbSerial
    }
    return $knownWifi[0]
}

if (!$env:WECHAT_TOKEN) {
    $env:WECHAT_TOKEN = (Get-Content -LiteralPath (Join-Path $identityHome 'wechat.json') -Raw -Encoding UTF8 | ConvertFrom-Json).token
}
if (!$env:WECHAT_TOKEN) { throw 'Missing local WeChat token' }
$targetName = [char]0x7238
$env:WECHAT_TARGET_NAME = [string]$targetName
$env:WECHAT_TARGET_WXID = $identity.wechatTarget
if (!$env:WECHAT_SELF_ID) { $env:WECHAT_SELF_ID = $identity.wechatSelf }
$env:WECHAT_FORCE_TARGET = "0"
# PC 微信数据库收消息；手机只负责发送和好友审批
$env:WECHAT_DB_RECEIVE = "1"
$env:WECHAT_UI_MONITOR = "0"
# 好友审批功能先暂停轮询，避免把手机留在通讯录/好友页；恢复时改成 20
$env:WECHAT_FRIEND_POLL = "0"

while ($true) {
    $serial = Resolve-AndroidSerial
    $env:WECHAT_ANDROID_SERIAL = $serial
    Add-Content -Path $log -Value "[$(Get-Date -Format o)] start sidecar serial=$serial"
    & $python $sidecar *>> $log
    Add-Content -Path $log -Value "[$(Get-Date -Format o)] sidecar exited, retry in 10s"
    Start-Sleep -Seconds 10
}
