@echo off
setlocal
echo ============================================
echo   GSTFlow Pro — Windows EXE Builder (v2.0)
echo ============================================
echo.
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js not found. Please install Node.js 20+ LTS from https://nodejs.org
  pause
  exit /b 1
)
echo [1/2] Installing Electron and electron-builder...
call npm install
if %errorlevel% neq 0 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)
echo.
echo [2/2] Building NSIS Installer and Portable .EXE...
call npm run dist:win
if %errorlevel% neq 0 (
  echo [ERROR] Build failed.
  pause
  exit /b 1
)
echo.
echo [SUCCESS] Check the "dist" folder for:
echo   - GSTFlow Pro-2.0.0-x64.exe (Installer)
echo   - GSTFlow Pro-Portable-2.0.0.exe (No-install Portable EXE)
echo.
explorer dist
pause
