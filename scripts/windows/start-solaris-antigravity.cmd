@echo off
setlocal
rem Daughter-Solaris Antigravity Host (Production) launcher with auto-restart
@set "NODE_BIN=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin"
set "PATH=%NODE_BIN%;%PATH%"
@set "LOG_DIR=%USERPROFILE%\daughter\log"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"

cd /d "D:\Daughter-Solaris"

:loop
echo [%date% %time%] Starting Solaris Antigravity Host... >> "%LOG_DIR%\antigravity-launcher.log"
"%NODE_BIN%\node.exe" --import tsx packages/antigravity-host/bin/start.ts >> "%LOG_DIR%\antigravity-launcher.log" 2>&1
set "EXIT_CODE=%ERRORLEVEL%"
echo [%date% %time%] Solaris Antigravity Host exited with code %EXIT_CODE%. Restarting in 5s... >> "%LOG_DIR%\antigravity-launcher.log"
timeout /t 5 /nobreak >nul
goto loop
