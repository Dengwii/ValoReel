@echo off
chcp 65001 >nul
cd /d "%~dp0"

set PORT=17420
set URL=http://127.0.0.1:%PORT%

REM Check if server is already listening on port 17420
netstat -ano | findstr "127.0.0.1:%PORT%" | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (
    start "" /B node "%~dp0server.js" > "%~dp0server.log" 2>&1
    timeout /t 1 /nobreak >nul
)

set EDGE_X86=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe
set EDGE_X64=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe
set CHROME_X64=%ProgramFiles%\Google\Chrome\Application\chrome.exe
set CHROME_X86=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe
set PROFILE_DIR=%~dp0app-profile

if exist "%EDGE_X86%" (
    start "" "%EDGE_X86%" --app=%URL% --window-size=1280,820 --user-data-dir="%PROFILE_DIR%"
) else if exist "%EDGE_X64%" (
    start "" "%EDGE_X64%" --app=%URL% --window-size=1280,820 --user-data-dir="%PROFILE_DIR%"
) else if exist "%CHROME_X64%" (
    start "" "%CHROME_X64%" --app=%URL% --window-size=1280,820 --user-data-dir="%PROFILE_DIR%"
) else if exist "%CHROME_X86%" (
    start "" "%CHROME_X86%" --app=%URL% --window-size=1280,820 --user-data-dir="%PROFILE_DIR%"
) else (
    start "" "%URL%"
)
