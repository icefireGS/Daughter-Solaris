$ErrorActionPreference = "Stop"
$SidecarDir = "D:\Daughter-Solaris\services\voice-sidecar"
$Py = Join-Path $SidecarDir ".venv\Scripts\python.exe"
if (-not (Test-Path $Py)) {
  throw "Voice sidecar venv not found: $Py"
}
$env:SOLARIS_VOICE_STYLE = if ($env:SOLARIS_VOICE_STYLE) { $env:SOLARIS_VOICE_STYLE } else { "solaris" }
$env:SOLARIS_BRAIN_URL = if ($env:SOLARIS_BRAIN_URL) { $env:SOLARIS_BRAIN_URL } else { "http://127.0.0.1:7788" }
$env:SOLARIS_VOICE_PORT = if ($env:SOLARIS_VOICE_PORT) { $env:SOLARIS_VOICE_PORT } else { "7790" }
Set-Location $SidecarDir
& $Py server.py
