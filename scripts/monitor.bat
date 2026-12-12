@echo off
rem --------------------------------------------------------------
rem  مانیتورینگِ سادهٔ همیار بر پایهٔ /api/health — نسخهٔ ویندوز
rem  یک بررسی:  monitor.bat  (کد خروج 0=سالم 1=قطع — مناسب Task Scheduler)
rem  پایش پیوسته:  monitor.bat --loop
rem  نشانی سلامت:  متغیر HEALTH_URL (پیش‌فرض http://localhost:8080/api/health)
rem --------------------------------------------------------------
setlocal
set SCRIPT_DIR=%~dp0
if "%HEALTH_URL%"=="" set HEALTH_URL=http://localhost:8080/api/health

if /I "%~1"=="--loop" (
  :loop
  node "%SCRIPT_DIR%monitor.mjs" --once
  timeout /t 60 /nobreak >nul
  goto loop
) else (
  node "%SCRIPT_DIR%monitor.mjs" --once
  exit /b %errorlevel%
)
