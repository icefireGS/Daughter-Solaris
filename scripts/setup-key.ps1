# Fill in her own API key. ASCII only (PowerShell 5.1 mangles UTF-8 CJK).
# Simple on purpose: no object merging, no Add-Member. Read, build, write.

$herHome = Join-Path $env:USERPROFILE 'daughter'
$configPath = Join-Path $herHome 'standalone.json'
$repo = 'D:\Daughter-Solaris'

function Fail($message) {
    Write-Host ''
    Write-Host "ERROR: $message" -ForegroundColor Red
    Write-Host ''
    Read-Host -Prompt 'Press Enter to close'
    exit 1
}

Write-Host ''
Write-Host '=== Solaris: her own API key ===' -ForegroundColor Cyan
Write-Host "File: $configPath"
Write-Host ''

if (-not (Test-Path $herHome)) { New-Item -ItemType Directory -Force -Path $herHome | Out-Null }

try {
    $plain = Read-Host -Prompt 'Paste your DeepSeek API key (sk-...) is hidden while typing? NO - it is visible here'
}
catch {
    Fail "read failed: $($_.Exception.Message)"
}

if ([string]::IsNullOrWhiteSpace($plain)) { Fail 'empty key' }

# Keep existing qq settings if a config is already there.
$qqUrl = 'ws://127.0.0.1:3001'
$qqToken = $env:SOLARIS_QQ_TOKEN
$qqSelf = $env:SOLARIS_QQ_SELF_ID
if (Test-Path $configPath) {
    try {
        $old = Get-Content $configPath -Raw | ConvertFrom-Json
        if ($old.qq.url) { $qqUrl = $old.qq.url }
        if ($old.qq.token) { $qqToken = $old.qq.token }
        if ($old.qq.selfId) { $qqSelf = $old.qq.selfId }
    } catch { }
}

if ([string]::IsNullOrWhiteSpace($qqToken) -or $qqSelf -notmatch '^[1-9][0-9]{4,11}$') {
    Fail 'Configure SOLARIS_QQ_TOKEN and SOLARIS_QQ_SELF_ID or keep a valid existing QQ configuration.'
}

$doc = [ordered]@{
    llm = [ordered]@{
        baseUrl = 'https://api.deepseek.com'
        apiKey = $plain.Trim()
        model = 'deepseek-chat'
    }
    qq = [ordered]@{
        url = $qqUrl
        token = $qqToken
        selfId = $qqSelf
    }
    observe = [ordered]@{
        enabled = $true
        apps = @('Code', 'chrome', 'msedge', 'DeepSeek Harness')
    }
    tickMinutes = 20
    idleSleepHours = 3
    timezone = 'Asia/Shanghai'
}

try {
    $json = $doc | ConvertTo-Json -Depth 6
    Set-Content -Path $configPath -Value $json -Encoding UTF8
}
catch {
    Fail "write failed: $($_.Exception.Message)"
}

Write-Host ''
Write-Host "Saved to $configPath" -ForegroundColor Green
Write-Host "Key length: $($plain.Trim().Length)" -ForegroundColor Green
Write-Host ''

$answer = Read-Host -Prompt 'Start her now? (y/n)'
if ($answer -eq 'y' -or $answer -eq 'Y') {
    $node = (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe')
    $pnpm = (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs')
    Write-Host ''
    Write-Host 'Starting. Ctrl-C lets her sleep.' -ForegroundColor Cyan
    Set-Location $repo
    & $node $pnpm serve
    Write-Host ''
    Write-Host 'She stopped.' -ForegroundColor Yellow
} else {
    Write-Host ''
    Write-Host "Later: cd $repo ; pnpm serve" -ForegroundColor Yellow
}

Read-Host -Prompt 'Press Enter to close'
