$ErrorActionPreference = "SilentlyContinue"
$adb = "D:\daughter-wechat\platform-tools\adb.exe"
$python = "D:\daughter-wechat\.venv\Scripts\python.exe"
$sidecar = "D:\Daughter-Solaris\scripts\wechat-android-sidecar.py"
$log = "D:\daughter-wechat\android-sidecar.log"

& $adb start-server | Out-Null
Start-Sleep -Seconds 1

# Prefer Wi-Fi; after phone reboot re-enable tcpip if USB is present.
$wifi = "192.0.2.1:5555"
$usbSerial = "ANDROID_USB_SERIAL"
$devices = (& $adb devices) -join "`n"
if ($devices -match [regex]::Escape($usbSerial)) {
    & $adb tcpip 5555 | Out-Null
    Start-Sleep -Seconds 2
}
& $adb connect $wifi | Out-Null
Start-Sleep -Seconds 2
$devices = (& $adb devices) -join "`n"
if ($devices -match [regex]::Escape($wifi)) {
    $serial = $wifi
} elseif ($devices -match [regex]::Escape($usbSerial)) {
    $serial = $usbSerial
} else {
    $serial = $wifi
}

$env:WECHAT_TOKEN = "REDACTED"
$env:WECHAT_ANDROID_SERIAL = $serial
$targetName = [char]0x7238
$env:WECHAT_TARGET_NAME = [string]$targetName
$env:WECHAT_TARGET_WXID = "wxid_demo_1"
$env:WECHAT_FORCE_TARGET = "0"
# PC 微信数据库收消息；手机只负责发送和好友审批
$env:WECHAT_DB_RECEIVE = "1"
$env:WECHAT_UI_MONITOR = "0"
# 好友审批功能先暂停轮询，避免把手机留在通讯录/好友页；恢复时改成 20
$env:WECHAT_FRIEND_POLL = "0"

while ($true) {
    Add-Content -Path $log -Value "[$(Get-Date -Format o)] start sidecar serial=$serial"
    & $python $sidecar *>> $log
    Add-Content -Path $log -Value "[$(Get-Date -Format o)] sidecar exited, retry in 10s"
    Start-Sleep -Seconds 10
}
